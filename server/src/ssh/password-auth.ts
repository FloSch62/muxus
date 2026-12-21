import {
  DEFAULT_PASSWORD_VAULT_UNLOCK_POLICY,
  type AuthPromptInfo,
  type AuthPromptResponse,
  type ExternalPasswordRef,
} from '@muxus/shared';
import type { KeyboardPrompt } from './engine.js';
import type { PasswordManagers } from '../password-managers/password-managers.js';
import {
  CredentialVaultCorruptError,
  InvalidMasterPasswordError,
  InvalidMasterPasswordFormatError,
  type PasswordVault,
  VaultAlreadyConfiguredError,
  sshPasswordAccount,
  sshPasswordLabel,
} from '../security/password-vault.js';
import { VaultKeyStoreUnavailableError } from '../security/vault-key-store.js';
import type { ChainHop } from './dial-plan.js';
import type { ConnectIo, InteractionRunner } from './connection-types.js';

interface RememberedPasswordCandidate {
  account: string;
  label: string;
  password: string;
}

interface PasswordCredential {
  account: string;
  label: string;
  existing: boolean;
}

/**
 * Keyboard-interactive is also used for OTPs and arbitrary challenges. Only
 * treat an unambiguous, single hidden password field as an SSH password.
 */
function isKeyboardInteractivePasswordPrompt(prompts: readonly KeyboardPrompt[]): boolean {
  if (prompts.length !== 1 || prompts[0]?.echo !== false) return false;
  const label = prompts[0].prompt.trim().replace(/:\s*$/, '').trim();
  return (
    /^password(?:\s+for\s+.+)?$/i.test(label) ||
    /^.+(?:'s|’s)\s+password$/i.test(label)
  );
}

export class PasswordAuth {
  private lastPasswordCandidate: RememberedPasswordCandidate | undefined;
  private partialPasswordCandidate: RememberedPasswordCandidate | undefined;
  private savedPasswordAttempted = false;
  retryKeyboardInteractive = false;

  constructor(
    private readonly hop: ChainHop,
    private readonly io: ConnectIo,
    private readonly runInteraction: InteractionRunner,
    private readonly vault?: PasswordVault,
    private readonly passwordManagers?: PasswordManagers,
  ) {}

  /** Only keep a password if it contributed to this multi-step login. */
  rejected(partial: boolean): void {
    if (partial && this.lastPasswordCandidate) this.partialPasswordCandidate = this.lastPasswordCandidate;
    this.lastPasswordCandidate = undefined;
  }

  clear(): void {
    this.lastPasswordCandidate = undefined;
    this.partialPasswordCandidate = undefined;
  }

  async commitRememberedPassword(): Promise<void> {
    const candidate =
      this.lastPasswordCandidate ?? this.partialPasswordCandidate;
    if (!candidate || !this.vault) return;
    try {
      const status = this.vault.status();
      if (!status.configured) {
        if (!(await this.createVaultForSave(candidate.label))) return;
      }
      if (this.vault.status().locked) {
        const result = await this.promptForVaultOperation(
          'Unlock password vault',
          `Enter the master password to remember the password for ${candidate.label}.`,
          'Not now',
          (masterPassword) =>
            this.vault!.rememberSshPassword(
              candidate.account,
              candidate.label,
              candidate.password,
              masterPassword,
            ),
        );
        if (!result.ok) return;
      } else {
        await this.vault.rememberSshPassword(
          candidate.account,
          candidate.label,
          candidate.password,
        );
      }
      this.io.status(`Remembered the password for ${candidate.label}.`);
    } finally {
      this.clear();
    }
  }

  /** The password to offer: a saved one first, else what the user types. */
  async passwordMethod(
    attempt: number,
    promptLabel: string,
  ): Promise<string> {
    const { user } = this.hop;
    const response = await this.promptPassword({
      host: promptLabel,
      prompts: [
        {
          prompt:
            attempt === 1
              ? `${user}@${promptLabel}'s password`
              : 'Permission denied, please try again. Password',
          echo: false,
        },
      ],
    }, true);
    return response.answers[0] ?? '';
  }

  async keyboardInteractiveAnswers(
    name: string,
    instructions: string,
    promptLabel: string,
    prompts: KeyboardPrompt[],
    firstChallengeRound: boolean,
  ): Promise<string[]> {
    const mappedPrompts = prompts.map((prompt) => ({
      prompt: prompt.prompt,
      echo: prompt.echo !== false,
    }));
    if (
      !firstChallengeRound ||
      !isKeyboardInteractivePasswordPrompt(prompts)
    ) {
      // A later round makes the exchange multi-field, so a password offered
      // for saving in an earlier round is no longer a safe candidate.
      this.lastPasswordCandidate = undefined;
      this.retryKeyboardInteractive = false;
      const response = await this.runInteraction(() =>
        this.io.prompt({
          name: name || undefined,
          instructions: instructions || undefined,
          host: promptLabel,
          purpose: 'authentication',
          prompts: mappedPrompts,
        }),
      );
      return response.answers;
    }

    this.retryKeyboardInteractive = true;
    const response = await this.promptPassword({
      name: name || undefined,
      instructions: instructions || undefined,
      host: promptLabel,
      prompts: mappedPrompts,
    });
    return response.answers;
  }

  private async promptPassword(
    prompt: Pick<AuthPromptInfo, 'name' | 'instructions' | 'host' | 'prompts'>,
    cancelOnSkip = false,
  ): Promise<AuthPromptResponse> {
    const credential = this.passwordCredential();
    const saved = await this.availableSavedPassword(credential);
    if (saved !== undefined) return { answers: [saved] };

    const retry = this.savedPasswordAttempted
      ? 'The saved password was unavailable or was not accepted. Enter the current password.'
      : undefined;
    const response = await this.runInteraction(() =>
      this.io.prompt({
        ...prompt,
        purpose: 'ssh-password',
        instructions: [retry, prompt.instructions].filter(Boolean).join('\n\n') || undefined,
        ...(this.vault
          ? { rememberPassword: { label: credential.label, existing: credential.existing } }
          : {}),
      }),
    );
    if (cancelOnSkip && response.skipped) throw new Error('authentication cancelled');
    this.capturePasswordCandidate(response, credential);
    return response;
  }

  private passwordCredential(): PasswordCredential {
    const { user, resolved, port } = this.hop;
    const input = { user, host: resolved.hostname, port };
    const account = sshPasswordAccount(input);
    return {
      account,
      label: sshPasswordLabel(input),
      existing: this.vault?.hasSshPassword(account) ?? false,
    };
  }

  private async availableSavedPassword(
    credential: PasswordCredential,
  ): Promise<string | undefined> {
    if (this.savedPasswordAttempted) return undefined;
    // The host's own password wins: its linked password-manager entry, then
    // its saved vault password. Folder passwords are the shared default the
    // host falls back to, nearest folder first.
    const sources: Array<{ entry: ExternalPasswordRef } | { account: string; label: string }> = [];
    if (this.hop.passwordRef && this.passwordManagers) sources.push({ entry: this.hop.passwordRef });
    if (credential.existing) sources.push({ account: credential.account, label: credential.label });
    for (const folder of this.hop.folderPasswords ?? []) {
      if (folder.entry && this.passwordManagers) sources.push({ entry: folder.entry });
      else if (this.vault?.hasSshPassword(folder.account)) sources.push(folder);
    }

    for (const source of sources) {
      this.savedPasswordAttempted = true;
      if ('entry' in source) {
        // Reading may wait on the manager's own approval or unlock prompt.
        const password = await this.runInteraction(() =>
          this.passwordManagers!.passwordFor(source.entry, this.io),
        );
        if (password !== undefined) return password;
        // An entry that cannot be read leaves the next saved password its turn.
        continue;
      }
      const saved = await this.savedPassword(source.account, source.label);
      if (saved !== undefined) {
        this.io.status(`Using the saved password for ${source.label}.`, {
          transient: true,
        });
      }
      return saved;
    }
    return undefined;
  }

  private capturePasswordCandidate(
    response: AuthPromptResponse,
    credential: PasswordCredential,
  ): void {
    this.lastPasswordCandidate = response.rememberPassword
      ? {
          account: credential.account,
          label: credential.label,
          password: response.answers[0] ?? '',
        }
      : undefined;
  }

  private async savedPassword(
    account: string,
    label: string,
  ): Promise<string | undefined> {
    if (!this.vault) return undefined;
    try {
      if (!this.vault.status().locked) {
        return await this.vault.sshPassword(account);
      }
      const result = await this.promptForVaultOperation(
        'Unlock password vault',
        `Enter the master password to use the saved password for ${label}.`,
        'Use another password',
        (masterPassword) =>
          this.vault!.sshPassword(account, masterPassword),
      );
      return result.ok ? result.value : undefined;
    } catch (err) {
      if (err instanceof CredentialVaultCorruptError) {
        this.io.status(
          `The saved password for ${label} is damaged. Enter it again to replace the saved copy.`,
        );
        return undefined;
      }
      if (err instanceof VaultKeyStoreUnavailableError) {
        this.io.status(
          `The OS credential store is unavailable. Enter the current password for ${label}.`,
        );
        return undefined;
      }
      throw err;
    }
  }

  private async createVaultForSave(label: string): Promise<boolean> {
    if (!this.vault) return false;

    const response = await this.runInteraction(() =>
      this.io.prompt({
        name: 'Create password vault',
        purpose: 'vault-create',
        instructions:
          `Create a master password to protect viewing and editing saved SSH passwords. ` +
          `By default, Muxus stores the vault key in the operating-system credential store ` +
          `so saved passwords can be used without another master-password prompt.`,
        prompts: [
          { prompt: 'Master password', echo: false },
          { prompt: 'Confirm master password', echo: false },
        ],
        skipLabel: 'Not now',
      }),
    );
    if (response.skipped) return false;
    const [masterPassword = '', confirmation = ''] = response.answers;
    if (masterPassword !== confirmation) {
      throw new InvalidMasterPasswordFormatError(
        'The master-password confirmation did not match.',
      );
    }
    try {
      await this.vault.create(
        masterPassword,
        DEFAULT_PASSWORD_VAULT_UNLOCK_POLICY,
      );
    } catch (err) {
      if (!(err instanceof VaultAlreadyConfiguredError)) throw err;
      this.io.status(
        `The vault was created in another session; unlock it to remember the password for ${label}.`,
      );
    }
    return true;
  }

  private async promptForVaultOperation<T>(
    name: string,
    instructions: string,
    skipLabel: string,
    operation: (masterPassword: string) => Promise<T>,
  ): Promise<{ ok: true; value: T } | { ok: false }> {
    if (!this.vault) return { ok: false };
    return this.runInteraction(async () => {
      let error: string | undefined;
      for (let attempt = 0; attempt < 3; attempt++) {
        const response = await this.io.prompt({
          name,
          purpose: 'vault-unlock',
          instructions: error ? `${error}\n\n${instructions}` : instructions,
          prompts: [{ prompt: 'Master password', echo: false }],
          skipLabel,
        });
        if (response.skipped) return { ok: false };
        try {
          const value = await operation(response.answers[0] ?? '');
          return { ok: true, value };
        } catch (err) {
          if (
            err instanceof InvalidMasterPasswordError ||
            err instanceof InvalidMasterPasswordFormatError
          ) {
            error = err.message;
            continue;
          }
          throw err;
        }
      }
      this.io.status('The password vault remains locked.');
      return { ok: false };
    });
  }
}
