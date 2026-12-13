import {
  SR_LANGUAGES,
  type SrDiagnostic,
  type SrDocumentState,
  type SrDownloadProgress,
  type SrLanguageCall,
  type SrLanguageClientMessage,
  type SrLanguageId,
  type SrLanguageServerMessage,
  type SrLanguageStatus,
  type SrServerState,
  type SrVersions,
} from '@muxus/shared';
import { LspProcess, type LspCommand } from './lsp-process.js';
import { processMemory } from './process-memory.js';
import { installSrpls, installedSrplsVersions, removeOtherSrplsVersions, srplsBinaryPath, srplsInstalled } from './install.js';
import {
  ModelCatalog,
  directoryBytes,
  installedVersions,
  modelDirectory,
  modelRoot,
  nearestVersion,
  removeModels,
  srplsHome,
} from './models.js';
import { SRPLS_VERSION, srplsAsset, type SrplsAsset } from './release.js';

/** A language server with nothing open is stopped after this long: SR OS models hold about half a gigabyte. */
const DEFAULT_IDLE_MS = 3 * 60_000;
const RESTART_WINDOW_MS = 60_000;
const MAX_RESTARTS = 3;
/** After the download of a newer srpls failed, the release before it checks this long before it is tried again. */
const UPDATE_RETRY_MS = 15 * 60_000;

export interface SrLanguageServiceOptions {
  /** Where the srpls program and the list of releases are kept. */
  dataDirectory: string;
  /** Home folder whose .srpls holds the models; the user's by default. */
  home?: string;
  /** Run this instead of the downloaded program (tests, a build of one's own). */
  command?: (language: SrLanguageId) => LspCommand | undefined;
  /** The srpls release to download instead of the pinned build for this computer (tests). */
  asset?: SrplsAsset;
  fetch?: typeof fetch;
  idleMs?: number;
  log?: { warn: (object: unknown, message?: string) => void; info: (object: unknown, message?: string) => void };
}

interface OpenDocument {
  session: SrLanguageSession;
  doc: string;
  uri: string;
  language: SrLanguageId;
  text: string;
  version: number;
  /** Sent to the running server. */
  opened: boolean;
  state: SrDocumentState;
}

interface Runtime {
  language: SrLanguageId;
  state: SrServerState;
  process?: LspProcess;
  ready?: Promise<LspProcess | undefined>;
  idleTimer?: NodeJS.Timeout;
  restarts: number[];
  /** Stopped on purpose: its exit is not a crash. */
  stopping: boolean;
}

interface ReadyProgram {
  kind: 'ready';
  command: LspCommand;
  version: string;
  /** Why it is not the release Muxus pins. */
  message?: string;
}

/** How srpls runs for a language, or why it does not. */
type Program =
  | ReadyProgram
  /** Set up before in a release Muxus no longer pins: the pinned one replaces it. */
  | { kind: 'outdated'; previous: ReadyProgram }
  | { kind: 'missing' }
  | { kind: 'unsupported' };

/** An error message as a sentence of its own. */
function sentence(text: string): string {
  const trimmed = text.trim();
  const capital = trimmed.charAt(0).toUpperCase() + trimmed.slice(1);
  return /[.!?]$/.test(capital) ? capital : `${capital}.`;
}

/** Positions and severities as the editors need them; the rest of an LSP diagnostic is dropped. */
function diagnosticsOf(raw: unknown): SrDiagnostic[] {
  if (!Array.isArray(raw)) return [];
  return raw.flatMap((entry): SrDiagnostic[] => {
    if (!entry || typeof entry !== 'object') return [];
    const value = entry as { range?: SrDiagnostic['range']; severity?: number; message?: unknown };
    if (!value.range || typeof value.message !== 'string') return [];
    return [{ range: value.range, message: value.message, ...(value.severity ? { severity: value.severity } : {}) }];
  });
}

/**
 * The srpls language servers: one program per language, started when the
 * first file of it opens in any window and stopped a while after the last
 * one closes. Nothing is downloaded until a window asks for it.
 */
export class SrLanguageService {
  readonly catalog: ModelCatalog;
  private readonly runtimes: Record<SrLanguageId, Runtime>;
  private readonly documents = new Map<string, OpenDocument>();
  private readonly sessions = new Set<SrLanguageSession>();
  private nextSession = 1;
  private closed = false;
  /** The download of the pinned srpls, shared by both languages: they run the same program. */
  private installing?: Promise<void>;
  /** When the download of a newer srpls last failed, and why. */
  private updateFailure?: { at: number; message: string };
  private removingOldReleases?: Promise<void>;
  private oldReleasesChecked = false;

  constructor(private readonly options: SrLanguageServiceOptions) {
    this.catalog = new ModelCatalog({
      cacheDirectory: options.dataDirectory,
      home: options.home,
      fetch: options.fetch,
    });
    const runtime = (language: SrLanguageId): Runtime => ({
      language,
      state: { status: 'stopped', serverVersion: SRPLS_VERSION },
      restarts: [],
      stopping: false,
    });
    this.runtimes = { sros: runtime('sros'), srlinux: runtime('srlinux') };
  }

  private get asset(): SrplsAsset | undefined {
    return this.options.asset ?? srplsAsset();
  }

  private get binary(): string {
    return srplsBinaryPath(this.options.dataDirectory, this.asset);
  }

  /** How to run srpls for a language, or why it cannot run. */
  private async program(language: SrLanguageId): Promise<Program> {
    const custom = this.options.command?.(language);
    if (custom) return { kind: 'ready', command: custom, version: SRPLS_VERSION };
    // srpls finds its models under the home folder itself.
    const env = this.options.home ? { ...process.env, HOME: this.options.home, USERPROFILE: this.options.home } : undefined;
    const run = (command: string, version: string): ReadyProgram => ({
      kind: 'ready',
      command: { command, args: ['--nos', language], ...(env ? { env } : {}) },
      version,
    });
    const override = process.env.MUXUS_SRPLS_PATH;
    if (override) return run(override, SRPLS_VERSION);
    if (!this.asset) return { kind: 'unsupported' };
    if (await srplsInstalled(this.binary)) return run(this.binary, SRPLS_VERSION);
    const previous = (await installedSrplsVersions(this.options.dataDirectory, this.asset))[0];
    if (!previous) return { kind: 'missing' };
    return { kind: 'outdated', previous: run(srplsBinaryPath(this.options.dataDirectory, this.asset, previous), previous) };
  }

  /** Download the pinned srpls once for both languages: they run the same program. */
  private install(language: SrLanguageId, updatingFrom?: string): Promise<void> {
    this.setState(language, { status: 'installing', message: undefined, ...(updatingFrom ? { updatingFrom } : {}) });
    this.installing ??= installSrpls(this.binary, {
      asset: this.asset,
      fetch: this.options.fetch,
      onProgress: (download) => {
        for (const other of SR_LANGUAGES) this.setState(other, { download });
      },
    })
      .then(() => void this.removeOldReleases())
      .finally(() => {
        this.installing = undefined;
        for (const other of SR_LANGUAGES) {
          if (this.runtimes[other].state.download?.what === 'server') this.setState(other, { download: undefined });
        }
      });
    return this.installing;
  }

  /**
   * srpls was set up before, in a release this Muxus no longer pins. The
   * user agreed to srpls then, so the pinned release is downloaded in its
   * place without asking again. While that fails, the release before it
   * keeps checking, and the download is tried again a while later or on
   * Restart.
   */
  private async update(language: SrLanguageId, previous: ReadyProgram): Promise<Exclude<Program, { kind: 'outdated' }>> {
    const fallback = (reason: string): ReadyProgram => ({
      ...previous,
      message: `srpls ${SRPLS_VERSION} could not be downloaded, so ${previous.version} checks until it can. ${sentence(reason)}`,
    });
    const failure = this.updateFailure;
    if (failure && Date.now() - failure.at < UPDATE_RETRY_MS) return fallback(failure.message);
    try {
      await this.install(language, previous.version);
    } catch (error) {
      const message = (error as Error).message;
      this.updateFailure = { at: Date.now(), message };
      this.options.log?.warn({ language, from: previous.version, to: SRPLS_VERSION, error: message }, 'srpls could not be updated');
      return fallback(message);
    }
    this.updateFailure = undefined;
    const program = await this.program(language);
    return program.kind === 'outdated' ? program.previous : program;
  }

  /**
   * Remove the srpls releases an update left behind. A language still
   * running one moves to the pinned release first: Windows cannot remove a
   * program while it runs.
   */
  private removeOldReleases(): Promise<void> {
    this.removingOldReleases ??= (async () => {
      for (const language of SR_LANGUAGES) {
        const runtime = this.runtimes[language];
        if (runtime.process?.alive && runtime.state.serverVersion !== SRPLS_VERSION) await this.restart(language);
      }
      const removed = await removeOtherSrplsVersions(this.options.dataDirectory);
      if (removed.length > 0) this.options.log?.info({ removed }, 'Removed the srpls releases an update replaced');
    })()
      .catch(() => undefined)
      .finally(() => {
        this.removingOldReleases = undefined;
      });
    return this.removingOldReleases;
  }

  openSession(send: (message: SrLanguageServerMessage) => void): SrLanguageSession {
    const session = new SrLanguageSession(this, this.nextSession++, send);
    this.sessions.add(session);
    for (const language of SR_LANGUAGES) {
      session.send({ op: 'server', language, state: this.runtimes[language].state });
    }
    return session;
  }

  /** @internal */
  dropSession(session: SrLanguageSession): void {
    this.sessions.delete(session);
    for (const document of Array.from(this.documents.values())) {
      if (document.session === session) this.closeDocument(document);
    }
  }

  private setState(language: SrLanguageId, patch: Partial<SrServerState>, replace = false): void {
    const runtime = this.runtimes[language];
    const base: SrServerState = replace
      ? { status: runtime.state.status, serverVersion: runtime.state.serverVersion, ...(runtime.state.tokenTypes ? { tokenTypes: runtime.state.tokenTypes } : {}) }
      : runtime.state;
    runtime.state = { ...base, ...patch };
    for (const key of Object.keys(runtime.state) as Array<keyof SrServerState>) {
      if (runtime.state[key] === undefined) delete runtime.state[key];
    }
    for (const session of this.sessions) session.send({ op: 'server', language, state: runtime.state });
  }

  /** @internal */
  open(session: SrLanguageSession, doc: string, language: SrLanguageId, text: string): void {
    const existing = session.documents.get(doc);
    if (existing) this.closeDocument(existing);
    const document: OpenDocument = {
      session,
      doc,
      uri: `muxus-sr://${session.id}/${session.nextDocument++}`,
      language,
      text,
      version: 1,
      opened: false,
      state: {},
    };
    session.documents.set(doc, document);
    this.documents.set(document.uri, document);
    const runtime = this.runtimes[language];
    clearTimeout(runtime.idleTimer);
    runtime.idleTimer = undefined;
    void this.ensureRunning(language).then((lsp) => {
      if (lsp && this.documents.get(document.uri) === document) this.sendOpen(lsp, document);
    });
  }

  private sendOpen(lsp: LspProcess, document: OpenDocument): void {
    if (document.opened) return;
    document.opened = true;
    lsp.notify('textDocument/didOpen', {
      textDocument: { uri: document.uri, languageId: document.language, version: document.version, text: document.text },
    });
  }

  /** @internal */
  change(document: OpenDocument, text: string): void {
    document.text = text;
    document.version++;
    const lsp = this.runtimes[document.language].process;
    if (!document.opened || !lsp?.alive) return;
    lsp.notify('textDocument/didChange', {
      textDocument: { uri: document.uri, version: document.version },
      contentChanges: [{ text }],
    });
  }

  /** @internal */
  closeDocument(document: OpenDocument): void {
    document.session.documents.delete(document.doc);
    this.documents.delete(document.uri);
    const runtime = this.runtimes[document.language];
    if (document.opened && runtime.process?.alive) {
      runtime.process.notify('textDocument/didClose', { textDocument: { uri: document.uri } });
    }
    if (![...this.documents.values()].some((other) => other.language === document.language)) {
      clearTimeout(runtime.idleTimer);
      runtime.idleTimer = setTimeout(() => {
        runtime.idleTimer = undefined;
        void this.stop(document.language);
      }, this.options.idleMs ?? DEFAULT_IDLE_MS);
      runtime.idleTimer.unref?.();
    }
  }

  private documentsOf(language: SrLanguageId): OpenDocument[] {
    return [...this.documents.values()].filter((document) => document.language === language);
  }

  /** The running server of a language, started if a file of it is open. */
  private ensureRunning(language: SrLanguageId): Promise<LspProcess | undefined> {
    const runtime = this.runtimes[language];
    if (runtime.ready) return runtime.ready;
    if (runtime.state.status === 'failed' && !this.mayRestart(runtime)) return Promise.resolve(undefined);
    runtime.ready = this.start(language).finally(() => {
      if (!runtime.process?.alive) runtime.ready = undefined;
    });
    return runtime.ready;
  }

  private mayRestart(runtime: Runtime): boolean {
    const now = Date.now();
    runtime.restarts = runtime.restarts.filter((time) => now - time < RESTART_WINDOW_MS);
    return runtime.restarts.length < MAX_RESTARTS;
  }

  private async start(language: SrLanguageId): Promise<LspProcess | undefined> {
    if (this.closed) return undefined;
    const runtime = this.runtimes[language];
    let program = await this.program(language);
    if (program.kind === 'outdated') program = await this.update(language, program.previous);
    if (program.kind === 'missing' || program.kind === 'unsupported') {
      if (runtime.state.status !== 'installing') this.setState(language, { status: program.kind }, true);
      return undefined;
    }
    if (this.closed) return undefined;
    // Releases an earlier update could not remove go once the pinned one runs.
    if (program.command.command === this.binary && !this.oldReleasesChecked) {
      this.oldReleasesChecked = true;
      void this.removeOldReleases();
    }
    this.setState(language, { status: 'starting', serverVersion: program.version }, true);
    const lsp = new LspProcess(program.command);
    runtime.process = lsp;
    runtime.stopping = false;
    lsp.onNotification = (method, params) => this.notification(language, method, params);
    lsp.onExit = (code, signal, stderr) => this.exited(language, lsp, code, signal, stderr);
    try {
      const result = await lsp.request<{ capabilities?: { semanticTokensProvider?: { legend?: { tokenTypes?: string[] } } } }>(
        'initialize',
        {
          processId: process.pid,
          clientInfo: { name: 'Muxus' },
          rootUri: null,
          capabilities: {
            textDocument: {
              synchronization: { didSave: false },
              completion: { completionItem: { snippetSupport: true } },
              hover: { contentFormat: ['markdown', 'plaintext'] },
              documentSymbol: { hierarchicalDocumentSymbolSupport: true },
              semanticTokens: { requests: { full: true }, tokenTypes: [], tokenModifiers: [], formats: ['relative'] },
            },
            workspace: { semanticTokens: { refreshSupport: true } },
          },
        },
        20_000,
      );
      lsp.notify('initialized', {});
      const tokenTypes = result?.capabilities?.semanticTokensProvider?.legend?.tokenTypes;
      this.setState(language, { status: 'running', ...(tokenTypes ? { tokenTypes } : {}), ...(program.message ? { message: program.message } : {}) }, true);
    } catch (error) {
      lsp.kill();
      this.setState(language, { status: 'failed', message: (error as Error).message }, true);
      return undefined;
    }
    // A file without a release in its header is checked against the newest
    // models on disk, or else the newest Nokia published, which is then
    // offered. srpls checks open files again when the default changes, so
    // only the list on disk is waited for.
    const setDefault = (version: string | undefined) =>
      version && lsp.alive
        ? lsp
            .request('workspace/executeCommand', { command: 'srpls.setDefaultVersion', arguments: [version] })
            .catch(() => undefined)
        : undefined;
    const installed = (await installedVersions(language, this.options.home))[0];
    await setDefault(installed);
    for (const document of this.documentsOf(language)) this.sendOpen(lsp, document);
    if (!installed) void this.catalog.available(language).then((available) => setDefault(available[0]));
    return lsp;
  }

  private exited(language: SrLanguageId, lsp: LspProcess, code: number | null, signal: NodeJS.Signals | null, stderr: string): void {
    const runtime = this.runtimes[language];
    if (runtime.process !== lsp) return;
    runtime.process = undefined;
    runtime.ready = undefined;
    for (const document of this.documentsOf(language)) {
      document.opened = false;
      document.session.send({ op: 'diagnostics', doc: document.doc, diagnostics: [] });
      // The next srpls reads the models again before it checks anything.
      if (document.state.modelsLoaded) this.updateDocument(document, { loadingModels: true });
    }
    if (runtime.stopping || this.closed) {
      this.setState(language, { status: 'stopped' }, true);
      return;
    }
    // A Go panic prints its reason first and a stack after it.
    const lines = stderr.trim().split('\n').map((line) => line.trim());
    const lastLine =
      lines.find((line) => /^(?:panic|fatal error):/.test(line)) ??
      lines.filter((line) => line && !/\bINFO\b/.test(line) && !line.startsWith('/') && !line.startsWith('goroutine')).at(-1);
    const message = `srpls stopped (${signal ?? `exit code ${code}`})${lastLine ? `: ${lastLine.slice(0, 300)}` : '.'}`;
    this.options.log?.warn({ language, code, signal }, message);
    runtime.restarts.push(Date.now());
    this.setState(language, { status: 'failed', message }, true);
    if (this.documentsOf(language).length > 0 && this.mayRestart(runtime)) {
      setTimeout(() => void this.ensureRunning(language), 1_000).unref?.();
    }
  }

  private async stop(language: SrLanguageId): Promise<void> {
    const runtime = this.runtimes[language];
    if (this.documentsOf(language).length > 0) return;
    const lsp = runtime.process;
    if (!lsp) return;
    runtime.stopping = true;
    await lsp.stop();
  }

  /** Stop the server if it runs, and start it again for the files open. */
  async restart(language: SrLanguageId): Promise<void> {
    const runtime = this.runtimes[language];
    runtime.restarts = [];
    // Restart also tries a failed download of a newer srpls again.
    this.updateFailure = undefined;
    const lsp = runtime.process;
    if (lsp?.alive) {
      runtime.stopping = true;
      await lsp.stop();
    }
    if (runtime.state.status === 'failed') this.setState(language, { status: 'stopped' }, true);
    if (this.documentsOf(language).length > 0) await this.ensureRunning(language);
  }

  private notification(language: SrLanguageId, method: string, params: unknown): void {
    if (method === 'workspace/semanticTokens/refresh') {
      for (const session of this.sessions) {
        if ([...session.documents.values()].some((document) => document.language === language)) {
          session.send({ op: 'refresh', language });
        }
      }
      return;
    }
    const value = (params ?? {}) as Record<string, unknown>;
    const document = typeof value.uri === 'string' ? this.documents.get(value.uri) : undefined;
    if (!document) return;
    switch (method) {
      case 'textDocument/publishDiagnostics':
        document.session.send({ op: 'diagnostics', doc: document.doc, diagnostics: diagnosticsOf(value.diagnostics) });
        return;
      case 'srpls/formatDetected':
        if (value.format === 'brace' || value.format === 'flat' || value.format === 'classic') {
          this.updateDocument(document, { format: value.format });
        }
        return;
      case 'srpls/versionDetected':
        this.updateDocument(document, {
          ...(value.format === 'brace' || value.format === 'flat' || value.format === 'classic' ? { format: value.format } : {}),
          version: typeof value.version === 'string' && value.version ? value.version : undefined,
          loadedVersion: typeof value.loadedVersion === 'string' && value.loadedVersion ? value.loadedVersion : undefined,
          platform: typeof value.platform === 'string' && value.platform ? value.platform : undefined,
          modelsLoaded: value.modelsLoaded === true,
          modelsMissing: false,
          downloadVersion: undefined,
          findingModels: undefined,
          loadingModels: undefined,
        });
        return;
      case 'srpls/modelsNotFound': {
        const version = typeof value.version === 'string' ? value.version : '';
        this.updateDocument(document, { modelsMissing: true, loadingModels: undefined, findingModels: version ? true : undefined });
        if (!version) return;
        void this.catalog.available(language).then((available) => {
          const downloadVersion = nearestVersion(version, available);
          if (this.documents.get(document.uri) === document && document.state.modelsMissing) {
            this.updateDocument(document, { downloadVersion, findingModels: undefined });
          }
        });
        return;
      }
      default:
        return;
    }
  }

  private updateDocument(document: OpenDocument, patch: Partial<SrDocumentState>): void {
    const next: SrDocumentState = { ...document.state, ...patch };
    for (const key of Object.keys(next) as Array<keyof SrDocumentState>) {
      if (next[key] === undefined) delete next[key];
    }
    if (JSON.stringify(next) === JSON.stringify(document.state)) return;
    document.state = next;
    document.session.send({ op: 'document', doc: document.doc, state: next });
  }

  /**
   * Download what a language needs: the program when it is missing, and
   * the models of `version`. Documents waiting for either are checked again.
   */
  async setup(language: SrLanguageId, version?: string): Promise<void> {
    const progress = (download: SrDownloadProgress) => this.setState(language, { download });
    if ((await this.program(language)).kind === 'missing') {
      const install = this.install(language);
      // The models a file needs are chosen from Nokia's releases once srpls
      // reports them missing: read the list while the program downloads.
      if (!version) void this.catalog.available(language).catch(() => undefined);
      try {
        await install;
      } catch (error) {
        this.setState(language, { status: 'missing', message: (error as Error).message, download: undefined });
        throw error;
      }
      this.setState(language, { status: 'stopped', download: undefined });
      for (const other of SR_LANGUAGES) {
        if (this.runtimes[other].state.status === 'missing') this.setState(other, { status: 'stopped', message: undefined }, true);
        if (this.documentsOf(other).length > 0) void this.ensureRunning(other);
      }
    }
    if (!version) return;
    let downloaded: string;
    try {
      downloaded = await this.catalog.download(language, version, progress);
    } catch (error) {
      this.setState(language, { download: undefined, message: `YANG models: ${(error as Error).message}` });
      throw error;
    }
    this.setState(language, { download: undefined, message: undefined });
    const lsp = await this.ensureRunning(language);
    if (!lsp) return;
    for (const document of this.documentsOf(language)) {
      if (!document.state.modelsMissing && document.state.modelsLoaded) continue;
      if (document.state.version && nearestVersion(document.state.version, [downloaded]) !== downloaded) continue;
      this.updateDocument(document, { modelsMissing: false, downloadVersion: undefined, loadingModels: true });
      await lsp
        .request('workspace/executeCommand', { command: 'srpls.reloadVersion', arguments: [document.uri] })
        .catch(() => undefined);
      // srpls reports the version before it answers; an empty file reports nothing.
      if (document.state.loadingModels) this.updateDocument(document, { loadingModels: undefined });
    }
  }

  /** @internal */
  async call(session: SrLanguageSession, call: SrLanguageCall): Promise<unknown> {
    if (call.method === 'versions') {
      const [available, installed] = await Promise.all([
        this.catalog.available(call.language),
        installedVersions(call.language, this.options.home),
      ]);
      return { available, installed } satisfies SrVersions;
    }
    if (call.method === 'platforms') {
      const lsp = await this.ensureRunning(call.language);
      if (!lsp) return [];
      return lsp.request('workspace/executeCommand', { command: 'srpls.knownPlatforms', arguments: [] });
    }
    const document = session.documents.get(call.doc);
    if (!document) throw new Error('That file is not open.');
    const lsp = await this.ensureRunning(document.language);
    if (!lsp) throw new Error('The language server is not running.');
    this.sendOpen(lsp, document);
    const textDocument = { uri: document.uri };
    const command = (name: string, args: unknown[]) =>
      lsp.request('workspace/executeCommand', { command: name, arguments: args });
    switch (call.method) {
      case 'completion':
        return lsp.request('textDocument/completion', { textDocument, position: call.position });
      case 'hover':
        return lsp.request('textDocument/hover', { textDocument, position: call.position });
      case 'symbols':
        return lsp.request('textDocument/documentSymbol', { textDocument });
      case 'folding':
        return lsp.request('textDocument/foldingRange', { textDocument });
      case 'format':
        return lsp.request('textDocument/formatting', {
          textDocument,
          options: { tabSize: call.tabSize, insertSpaces: call.insertSpaces },
        });
      case 'semanticTokens':
        return lsp.request('textDocument/semanticTokens/full', { textDocument });
      case 'convert':
        return command('srpls.convert', [document.uri, document.text, call.cursorLine]);
      case 'setVersion':
        return command('srpls.setVersion', [document.uri, call.version]);
      case 'setPlatform':
        return command('srpls.setPlatform', [document.uri, call.platform]);
      case 'gotoPath':
        return command('srpls.gotoPath', [document.uri, document.text, call.path]);
      case 'documentPaths':
        return command('srpls.documentPaths', [document.uri, document.text]);
      case 'inventory':
        return command('srpls.inventory', [document.uri, document.text, document.language]);
    }
  }

  /** The program and the models on this computer, for the settings. */
  async status(): Promise<SrLanguageStatus> {
    const program = await this.program('sros');
    const models = {} as SrLanguageStatus['models'];
    const running = {} as SrLanguageStatus['running'];
    for (const language of SR_LANGUAGES) {
      const versions = await installedVersions(language, this.options.home);
      models[language] = await Promise.all(
        versions.map(async (version) => ({
          version,
          bytes: await directoryBytes(modelDirectory(language, version, this.options.home)),
        })),
      );
      const pid = this.runtimes[language].process?.alive ? this.runtimes[language].process?.pid : undefined;
      running[language] = pid ? { pid, memoryBytes: await processMemory(pid) } : null;
    }
    return {
      serverVersion: SRPLS_VERSION,
      serverInstalled: program.kind === 'ready',
      ...(program.kind === 'outdated' ? { previousVersion: program.previous.version } : {}),
      supported: this.asset !== undefined || Boolean(process.env.MUXUS_SRPLS_PATH),
      modelsDirectory: srplsHome(this.options.home),
      models,
      running,
    };
  }

  async removeModels(language: SrLanguageId, version: string): Promise<boolean> {
    return removeModels(language, version, this.options.home);
  }

  modelRoot(language: SrLanguageId): string {
    return modelRoot(language, this.options.home);
  }

  async close(): Promise<void> {
    this.closed = true;
    await Promise.all(
      SR_LANGUAGES.map(async (language) => {
        const runtime = this.runtimes[language];
        clearTimeout(runtime.idleTimer);
        runtime.stopping = true;
        await runtime.process?.stop(300);
      }),
    );
  }
}

/** One window's socket: its documents and its questions. */
export class SrLanguageSession {
  /** @internal */
  readonly documents = new Map<string, OpenDocument>();
  /** @internal */
  nextDocument = 1;
  private closed = false;

  constructor(
    private readonly service: SrLanguageService,
    readonly id: number,
    private readonly sink: (message: SrLanguageServerMessage) => void,
  ) {}

  send(message: SrLanguageServerMessage): void {
    if (!this.closed) this.sink(message);
  }

  handle(message: SrLanguageClientMessage): void {
    if (this.closed) return;
    switch (message.op) {
      case 'open':
        this.service.open(this, message.doc, message.language, message.text);
        return;
      case 'change': {
        const document = this.documents.get(message.doc);
        if (document) this.service.change(document, message.text);
        return;
      }
      case 'close': {
        const document = this.documents.get(message.doc);
        if (document) this.service.closeDocument(document);
        return;
      }
      case 'call':
        this.service.call(this, message.call).then(
          (result) => this.send({ op: 'result', id: message.id, result: result ?? null }),
          (error: Error) => this.send({ op: 'result', id: message.id, error: error.message }),
        );
        return;
      case 'setup':
        // Failures reach every window through the language's state.
        this.service.setup(message.language, message.version).catch(() => undefined);
        return;
      case 'restart':
        void this.service.restart(message.language);
        return;
    }
  }

  close(): void {
    if (this.closed) return;
    this.closed = true;
    this.service.dropSession(this);
  }
}
