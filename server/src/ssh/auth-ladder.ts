import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { FastifyBaseLogger } from 'fastify';
import {
  certificateAlgorithms,
  certificateMatchesKey,
  certificateRsaHash,
  isEncryptedKeyError,
  parseOpenSshCertificate,
  parseSshKey,
  type OpenSshCertificate,
} from './certificates.js';
import { isSshError, SshError, type SshTransport, type AuthOutcome, type SshPrivateKey } from './engine.js';
import { orderAgentIdentities, type SshAgent, type SshIdentity } from './identity.js';
import { fingerprintSha256 } from './known-hosts.js';
import type { PasswordManagers } from '../password-managers/password-managers.js';
import { listAgentKeys, resolveAgentSocket } from './key-scan.js';
import { ResponsiveAgent, type ResponsiveAgentOptions } from './responsive-agent.js';
import {
  describeSecurityKeyError,
  plainKeyBlob,
  securityKeyCertificate,
  SecurityKeyError,
  securityKeyFile,
  securityKeyProvider,
  type SecurityKeyQuestion,
} from './security-keys.js';
import { SecurityKeyFileAgent } from './security-key-agent.js';
import type { PasswordVault } from '../security/password-vault.js';
import type { ChainHop } from './dial-plan.js';
import type { ConnectIo, AuthMethodName, InteractionRunner } from './connection-types.js';
import { PasswordAuth } from './password-auth.js';

const MAX_KEYBOARD_INTERACTIVE_ATTEMPTS = 3;
const MAX_PASSWORD_ATTEMPTS = 3;
const MAX_PASSPHRASE_ATTEMPTS = 3;
const DEFAULT_IDENTITY_NAMES = ['id_ed25519', 'id_ecdsa', 'id_rsa', 'id_ed25519_sk', 'id_ecdsa_sk'];

interface AuthAttempt {
  type: AuthMethodName;
  /** Offer the method to the server; undefined when there is nothing to offer. */
  run(transport: SshTransport): Promise<AuthOutcome | undefined>;
}

type LoadedCertificate =
  | { file: string; certificate: OpenSshCertificate }
  | { file: string; securityKey: SshIdentity };

/** The server's own word for a method: agents and key files both log in as publickey. */
function wireMethod(type: AuthMethodName): string {
  return type === 'agent' ? 'publickey' : type;
}

/**
 * OpenSSH's client auth order: none → agent (unless IdentitiesOnly) →
 * configured certificates with their matching private keys → identity files
 * (config ones first, else the default id_* files) with passphrase prompts →
 * keyboard-interactive → password.
 * That order is a preference, not a single pass: each reply from the server
 * picks the first untried attempt it currently accepts, so a multi-step login
 * can ask for a method it did not advertise until an earlier one succeeded.
 * Every attempt happens inside one TCP connection, like the real client.
 */
export class AuthLadder {
  private readonly attempts: AuthAttempt[];
  /** Attempts already offered, or found to have nothing to offer. */
  private readonly tried = new Set<AuthAttempt>();
  private readonly privateKeys = new Map<string, Promise<SshPrivateKey | undefined>>();
  private readonly certificateKeys = new Map<
    OpenSshCertificate,
    Promise<SshPrivateKey | undefined>
  >();
  private agentIdentityPrints: Promise<Set<string>> | undefined;
  private readonly passwords: PasswordAuth;
  /** The method last offered to the server, and those it partially accepted. */
  private lastMethod: AuthMethodName | undefined;
  private readonly partialMethods: AuthMethodName[] = [];
  /** Signature algorithm of the key in the attempt in flight, and of a partially accepted one. */
  private keyAlgorithm: string | undefined;
  private partialKeyAlgorithm: string | undefined;
  private readonly securityKeyAgents: SecurityKeyFileAgent[] = [];
  private lastSecurityKeyProblem: string | undefined;
  cancelled = false;

  constructor(
    private readonly hop: ChainHop,
    private readonly io: ConnectIo,
    vault?: PasswordVault,
    private readonly runInteraction: InteractionRunner = (interaction) =>
      interaction(),
    private readonly agent?: ResponsiveAgent,
    private readonly log?: FastifyBaseLogger,
    /** Deadline and touch-prompt hooks for agents signing on this hop. */
    private readonly agentHooks: ResponsiveAgentOptions = {},
    passwordManagers?: PasswordManagers,
  ) {
    this.passwords = new PasswordAuth(hop, io, runInteraction, vault, passwordManagers);
    this.attempts = this.build();
  }

  /**
   * Log in, or throw: `authentication cancelled` when the user dismissed a
   * prompt, `All configured authentication methods failed` when the server
   * took none of them, or the engine's own error when the connection broke.
   */
  async login(transport: SshTransport): Promise<void> {
    const host = this.hop.resolved.hostname;
    /** Methods the server said can still succeed; unknown before its first reply. */
    let authsLeft: string[] | undefined;
    for (;;) {
      // The server told us which methods can still succeed; pass over the rest
      // without spending them, since a later step may start accepting them.
      const attempt = this.cancelled
        ? undefined
        : this.attempts.find(
            (candidate) =>
              !this.tried.has(candidate) &&
              (!authsLeft || candidate.type === 'none' || authsLeft.includes(wireMethod(candidate.type))),
          );
      if (!attempt) {
        this.log?.debug({ host, cancelled: this.cancelled, authsLeft }, 'ssh auth ladder exhausted');
        throw new Error(
          this.cancelled ? 'authentication cancelled' : 'All configured authentication methods failed',
        );
      }
      this.tried.add(attempt);
      this.lastMethod = undefined;
      this.keyAlgorithm = undefined;
      let outcome: AuthOutcome | undefined;
      try {
        outcome = await attempt.run(transport);
      } catch (err) {
        // The connection itself failed; nothing is left to try on it.
        if (err instanceof SshError) throw err;
        // A dismissed prompt gives the login up.
        this.cancelled = true;
        continue;
      }
      if (!outcome) {
        this.log?.debug({ host, method: attempt.type }, 'ssh auth method unavailable; skipping');
        continue;
      }
      this.lastMethod = attempt.type;
      if (outcome.success) return;
      this.passwords.rejected(outcome.partial);
      if (outcome.partial) {
        this.partialMethods.push(attempt.type);
        if (this.keyAlgorithm) this.partialKeyAlgorithm = this.keyAlgorithm;
      }
      authsLeft = outcome.remaining;
    }
  }

  /** Once the connection is ready: the methods that logged in, in order. */
  acceptedMethods(): AuthMethodName[] {
    return this.lastMethod ? [...this.partialMethods, this.lastMethod] : [...this.partialMethods];
  }

  /** Once the connection is ready: the signature algorithm of the key that logged in. */
  acceptedKeyAlgorithm(): string | undefined {
    return this.keyAlgorithm ?? this.partialKeyAlgorithm;
  }

  /** An agent signed for the attempt in flight. */
  noteSignature(algorithm: string): void {
    this.keyAlgorithm = algorithm;
  }

  /** Why a security key could not log in, for the error when nothing else did. */
  securityKeyProblem(): string | undefined {
    return this.lastSecurityKeyProblem;
  }

  /**
   * Offer the identities an agent holds, one after the other, certificates
   * first as OpenSSH does. An identity the agent cannot sign with costs that
   * identity, not the login; an agent that is not there ends the round.
   * Undefined when nothing was offered.
   */
  private async offerAgentIdentities(
    transport: SshTransport,
    agent: SshAgent,
  ): Promise<AuthOutcome | undefined> {
    const host = this.hop.resolved.hostname;
    const hopName = this.hop.hopLabel ?? this.hop.spec.host;
    let identities: SshIdentity[];
    try {
      identities = orderAgentIdentities(await agent.identities());
    } catch (err) {
      this.agentUnavailable(err);
      return undefined;
    }
    let last: AuthOutcome | undefined;
    for (const identity of identities) {
      if (this.cancelled) break;
      if (last && !last.remaining.includes('publickey')) break;
      const rsa = identity.type === 'ssh-rsa' || identity.type.startsWith('ssh-rsa-cert-');
      const hash = rsa ? await transport.rsaHash() : undefined;
      let signFailure: unknown;
      let outcome: AuthOutcome;
      try {
        outcome = await transport.authSigner(
          this.hop.user,
          identity.blob,
          hash,
          async (data) => {
            try {
              return await agent.sign(identity, data, hash === 'sha1' ? {} : { hash });
            } catch (err) {
              signFailure = err ?? new Error('the agent did not sign');
              throw err;
            }
          },
        );
      } catch (err) {
        // An identity of a type the engine does not know is passed over, like one the server refuses.
        if (isSshError(err, 'KEY_INVALID')) continue;
        if (!isSshError(err, 'SIGN_FAILED')) throw err;
        if (this.cancelled) break;
        if (signFailure instanceof SecurityKeyError) {
          const message = describeSecurityKeyError(signFailure, hopName);
          this.log?.warn({ err: signFailure, host }, 'security key did not sign');
          this.lastSecurityKeyProblem = message;
          this.io.status(`${message} — trying other authentication methods`);
          continue;
        }
        this.agentUnavailable(signFailure);
        // An agent that is gone will not sign with its other keys either.
        if (agent instanceof ResponsiveAgent && agent.unavailable) break;
        continue;
      }
      last = outcome;
      if (outcome.success || outcome.partial) return outcome;
      this.keyAlgorithm = undefined;
    }
    return last;
  }

  /** Say that the agent could not help, unless it simply is not running. */
  private agentUnavailable(err: unknown): void {
    const host = this.hop.resolved.hostname;
    // An unreachable agent is an expected fallback when a stale agent socket
    // is inherited, so keep it out of user-facing status.
    if (isSshError(err, 'AGENT_UNAVAILABLE')) {
      this.log?.debug({ err, host }, 'ssh-agent unavailable; trying other authentication methods');
      return;
    }
    if (err instanceof SecurityKeyError) {
      const message = describeSecurityKeyError(err, this.hop.hopLabel ?? this.hop.spec.host);
      this.log?.warn({ err, host }, 'security key did not sign');
      this.lastSecurityKeyProblem = message;
      this.io.status(`${message} — trying other authentication methods`);
      return;
    }
    const message = err instanceof Error ? err.message : String(err);
    this.log?.warn({ err, host }, 'ssh-agent unavailable; trying other authentication methods');
    this.io.status(`ssh-agent unavailable (${message}) — trying other authentication methods`);
  }

  commitRememberedPassword(): Promise<void> {
    return this.passwords.commitRememberedPassword();
  }

  dispose(): void {
    this.passwords.clear();
    this.privateKeys.clear();
    this.certificateKeys.clear();
    this.agentIdentityPrints = undefined;
    for (const agent of this.securityKeyAgents.splice(0)) agent.dispose();
  }

  private build(): AuthAttempt[] {
    const { resolved, user, hopLabel } = this.hop;
    const label = hopLabel ?? this.hop.spec.host;
    const attempts: AuthAttempt[] = [{ type: 'none', run: (transport) => transport.authNone(user) }];
    const agentSocket = resolveAgentSocket(resolved.identityAgent);

    if (!resolved.passwordOnly) {
      const agent = this.agent;
      if (agentSocket && agent && !resolved.identitiesOnly) {
        attempts.push({ type: 'agent', run: (transport) => this.offerAgentIdentities(transport, agent) });
      }
      const explicit = resolved.identityFiles.length > 0;
      const files = explicit ? resolved.identityFiles : defaultIdentityFiles();
      const certificates = resolved.certificateFiles
        .map((file) => this.loadCertificate(file))
        .filter((item): item is LoadedCertificate => !!item);
      for (const loaded of certificates) {
        const { file } = loaded;
        if ('securityKey' in loaded) {
          attempts.push({
            type: 'publickey',
            run: async (transport) => {
              const signer = await this.securityKeyCertificateAgent(file, loaded.securityKey, files, agentSocket, label);
              return signer && this.offerAgentIdentities(transport, signer);
            },
          });
          continue;
        }
        const { certificate } = loaded;
        for (const algorithm of certificateAlgorithms(certificate)) {
          attempts.push({
            type: 'publickey',
            run: async (transport) => {
              const privateKey = await this.findCertificateKey(
                file,
                certificate,
                files,
                explicit || resolved.certificateFiles.length > 0,
                agentSocket,
                label,
              );
              if (!privateKey) return undefined;
              this.keyAlgorithm = algorithm;
              return transport.authCertificate(user, privateKey, certificate.publicBlob, certificateRsaHash(algorithm));
            },
          });
        }
      }
      for (const file of files) {
        attempts.push({
          type: 'publickey',
          run: async (transport) => {
            const securityKey = await this.securityKeyAgent(file, agentSocket, label);
            if (securityKey !== null) return securityKey && this.offerAgentIdentities(transport, securityKey);
            const key = await this.loadPrivateKey(
              file,
              explicit,
              agentSocket,
              label,
            );
            if (!key) return undefined;
            if (key.keyType !== 'ssh-rsa') {
              this.keyAlgorithm = key.keyType;
              return transport.authPublicKey(user, key);
            }
            const hash = await transport.rsaHash();
            this.keyAlgorithm = hash === 'sha1' ? 'ssh-rsa' : `rsa-sha2-${hash.slice(3)}`;
            return transport.authPublicKey(user, key, hash);
          },
        });
      }
    }

    if (resolved.kbdInteractiveAuthentication !== false) {
      for (let attempt = 0; attempt < MAX_KEYBOARD_INTERACTIVE_ATTEMPTS; attempt++) {
        attempts.push({
          type: 'keyboard-interactive',
          run: (transport) => {
            // Arbitrary challenges get one attempt; only a recognized password
            // flow may retry for stale-password replacement.
            if (attempt > 0 && !this.passwords.retryKeyboardInteractive) {
              return Promise.resolve(undefined);
            }
            this.passwords.retryKeyboardInteractive = false;
            let challengeRound = 0;
            return transport.authKeyboardInteractive(user, async (name, instructions, prompts) => {
              challengeRound += 1;
              try {
                return await this.passwords.keyboardInteractiveAnswers(
                  name,
                  instructions,
                  label,
                  prompts,
                  challengeRound === 1,
                );
              } catch {
                // The exchange still has to be answered; the login ends after it.
                this.cancelled = true;
                return prompts.map(() => '');
              }
            });
          },
        });
      }
    }

    if (resolved.passwordAuthentication !== false) {
      for (let attempt = 1; attempt <= MAX_PASSWORD_ATTEMPTS; attempt++) {
        attempts.push({
          type: 'password',
          run: async (transport) => transport.authPassword(user, await this.passwords.passwordMethod(attempt, label)),
        });
      }
    }
    return attempts;
  }

  private loadCertificate(file: string): LoadedCertificate | undefined {
    let content: Buffer;
    try {
      content = fs.readFileSync(file);
    } catch {
      this.io.status(`certificate file ${file} not found — skipping`);
      return undefined;
    }
    const securityKey = securityKeyCertificate(content);
    if (securityKey) return { file, securityKey };
    const certificate = parseOpenSshCertificate(content);
    if (certificate instanceof Error) {
      this.io.status(
        `could not load ${path.basename(file)}: ${certificate.message}`,
      );
      return undefined;
    }
    return { file, certificate };
  }

  private findCertificateKey(
    certificateFile: string,
    certificate: OpenSshCertificate,
    identityFiles: string[],
    explicit: boolean,
    agent: string | undefined,
    label: string,
  ): Promise<SshPrivateKey | undefined> {
    const cached = this.certificateKeys.get(certificate);
    if (cached) return cached;
    const pending = (async () => {
      for (const file of identityFiles) {
        const key = await this.loadPrivateKey(
          file,
          explicit,
          agent,
          label,
        );
        if (key && certificateMatchesKey(certificate, key)) {
          return key;
        }
      }
      this.io.status(
        `certificate ${certificateFile} has no matching identity file — skipping`,
      );
      return undefined;
    })();
    this.certificateKeys.set(certificate, pending);
    return pending;
  }

  /** Read + parse one identity file, prompting for its passphrase when needed. */
  private loadPrivateKey(
    file: string,
    explicit: boolean,
    agent: string | undefined,
    label: string,
  ): Promise<SshPrivateKey | undefined> {
    const cached = this.privateKeys.get(file);
    if (cached) return cached;
    const pending = this.readPrivateKey(file, explicit, agent, label);
    this.privateKeys.set(file, pending);
    return pending;
  }

  private async readPrivateKey(
    file: string,
    explicit: boolean,
    agent: string | undefined,
    label: string,
  ): Promise<SshPrivateKey | undefined> {
    let content: Buffer;
    try {
      content = fs.readFileSync(file);
    } catch {
      if (explicit) this.io.status(`identity file ${file} not found — skipping`);
      return undefined;
    }
    // Security key files are signed through an agent, never parsed here.
    if (securityKeyFile(content)) return undefined;
    let parsed = parseSshKey(content);
    if (isEncryptedKeyError(parsed)) {
      // Encrypted. A default (unconfigured) key the agent already holds was
      // covered by the agent attempt — skip it silently. Anything else
      // prompts for its passphrase, like ssh(1).
      if (
        !explicit &&
        agent &&
        this.agent &&
        (await this.agentHoldsKey(file, agent, this.agent))
      ) {
        return undefined;
      }
      for (let i = 0; i < MAX_PASSPHRASE_ATTEMPTS && parsed instanceof Error; i++) {
        const response = await this.runInteraction(() =>
          this.io.prompt({
            host: label,
            purpose: 'authentication',
            prompts: [{ prompt: `${i > 0 ? 'Bad passphrase, try again. ' : ''}Passphrase for ${path.basename(file)}`, echo: false }],
          }),
        );
        const [passphrase] = response.answers;
        if (!passphrase) return undefined; // empty answer = skip this key
        parsed = parseSshKey(content, passphrase);
      }
    }
    if (parsed instanceof Error) {
      this.io.status(`could not load ${path.basename(file)}: ${parsed.message}`);
      return undefined;
    }
    return parsed;
  }

  /** True when the key's .pub sibling names an identity the agent holds. */
  private async agentHoldsKey(
    file: string,
    agentSocket: string,
    agent: SshAgent,
  ): Promise<boolean> {
    let fingerprint: string;
    try {
      const blob = fs.readFileSync(`${file}.pub`, 'utf8').trim().split(/\s+/)[1];
      if (!blob) return false;
      fingerprint = fingerprintSha256(Buffer.from(blob, 'base64'));
    } catch {
      return false; // no readable .pub — prompt rather than guess
    }
    return this.agentHoldsFingerprint(fingerprint, agentSocket, agent);
  }

  private async agentHoldsFingerprint(
    fingerprint: string,
    agentSocket: string,
    agent: SshAgent,
  ): Promise<boolean> {
    this.agentIdentityPrints ??= listAgentKeys(agentSocket, agent).then(
      (keys) => new Set(keys.map((k) => k.fingerprint)),
    );
    return (await this.agentIdentityPrints).has(fingerprint);
  }

  /**
   * A security key IdentityFile signs through a private ssh-agent (see
   * SecurityKeyFileAgent). null when the file is not a security key, and
   * undefined when the login agent has already offered it.
   */
  private async securityKeyAgent(
    file: string,
    agentSocket: string | undefined,
    label: string,
  ): Promise<SecurityKeyFileAgent | undefined | null> {
    let content: Buffer;
    try {
      content = fs.readFileSync(file);
    } catch {
      return null;
    }
    const publicKey = securityKeyFile(content);
    if (!publicKey) return null;
    return this.securityKeyFileAgent(file, publicKey, undefined, agentSocket, label);
  }

  /** A security key CertificateFile, signed by its matching IdentityFile. */
  private async securityKeyCertificateAgent(
    certificateFile: string,
    certificate: SshIdentity,
    identityFiles: string[],
    agentSocket: string | undefined,
    label: string,
  ): Promise<SecurityKeyFileAgent | undefined> {
    const keyBlob = plainKeyBlob(certificate.blob);
    for (const file of identityFiles) {
      let content: Buffer;
      try {
        content = fs.readFileSync(file);
      } catch {
        continue;
      }
      const publicKey = securityKeyFile(content);
      if (publicKey?.blob.equals(keyBlob)) {
        return this.securityKeyFileAgent(file, publicKey, certificate, agentSocket, label);
      }
    }
    this.io.status(`certificate ${certificateFile} has no matching identity file — skipping`);
    return undefined;
  }

  private async securityKeyFileAgent(
    file: string,
    publicKey: SshIdentity,
    certificate: SshIdentity | undefined,
    agentSocket: string | undefined,
    label: string,
  ): Promise<SecurityKeyFileAgent | undefined> {
    // The login agent already offered this identity, and signs it the same way.
    const fingerprint = fingerprintSha256((certificate ?? publicKey).blob);
    if (agentSocket && this.agent && (await this.agentHoldsFingerprint(fingerprint, agentSocket, this.agent))) {
      return undefined;
    }
    const agent = new SecurityKeyFileAgent({
      file,
      publicKey,
      identity: certificate,
      provider: securityKeyProvider(this.hop.resolved.securityKeyProvider),
      ask: (question) => this.securityKeyAnswer(question, file, label),
      agentOptions: this.agentHooks,
    });
    this.securityKeyAgents.push(agent);
    return agent;
  }

  /** OpenSSH asks for the key file's passphrase or the security key's PIN. */
  private async securityKeyAnswer(
    question: SecurityKeyQuestion,
    file: string,
    label: string,
  ): Promise<string | undefined> {
    const name = path.basename(file);
    const prompt =
      question.kind === 'passphrase'
        ? `${question.retry ? 'Bad passphrase, try again. ' : ''}Passphrase for ${name}`
        : question.kind === 'pin'
          ? `PIN for the security key ${name}`
          : question.text;
    try {
      const response = await this.runInteraction(() =>
        this.io.prompt({
          host: label,
          purpose: 'authentication',
          instructions:
            question.kind === 'pin' && question.presence
              ? 'Touch the security key after entering its PIN.'
              : undefined,
          prompts: [{ prompt, echo: false }],
        }),
      );
      return response.answers[0] || undefined;
    } catch (err) {
      this.cancelled = true;
      throw err;
    }
  }
}

function defaultIdentityFiles(): string[] {
  const dir = path.join(os.homedir(), '.ssh');
  return DEFAULT_IDENTITY_NAMES.map((name) => path.join(dir, name)).filter((p) => fs.existsSync(p));
}
