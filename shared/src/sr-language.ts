/**
 * Nokia SR OS and SR Linux configuration files. The backend runs the srpls
 * language server (github.com/srl-labs/srpls) for them, one program per
 * language shared by every window, and the editors talk to it over one
 * socket per window. Documents are named by the window: the backend gives
 * the server names of its own, so two windows never see each other's files.
 */

export const SR_LANGUAGE_WS_PATH = '/ws/sr-language';

export const SR_LANGUAGES = ['sros', 'srlinux'] as const;
export type SrLanguageId = (typeof SR_LANGUAGES)[number];

export function isSrLanguage(value: unknown): value is SrLanguageId {
  return value === 'sros' || value === 'srlinux';
}

export const SR_LANGUAGE_LABELS: Readonly<Record<SrLanguageId, string>> = {
  sros: 'SR OS',
  srlinux: 'SR Linux',
};

/** Zero-based, as the language server counts. */
export interface SrPosition {
  line: number;
  character: number;
}

export interface SrRange {
  start: SrPosition;
  end: SrPosition;
}

export interface SrDiagnostic {
  range: SrRange;
  /** 1 error, 2 warning, 3 information, 4 hint. */
  severity?: number;
  message: string;
}

/** A question for the language server about one document or one language. */
export type SrLanguageCall =
  | { method: 'completion'; doc: string; position: SrPosition }
  | { method: 'hover'; doc: string; position: SrPosition }
  | { method: 'symbols'; doc: string }
  | { method: 'folding'; doc: string }
  | { method: 'format'; doc: string; tabSize: number; insertSpaces: boolean }
  | { method: 'semanticTokens'; doc: string }
  /** Flat to braces or braces to flat; the line the cursor's path lands on. */
  | { method: 'convert'; doc: string; cursorLine: number }
  /** The text with its `# version=` directive set. */
  | { method: 'setVersion'; doc: string; version: string }
  /** The text with its `# platform=` directive set (SR Linux). */
  | { method: 'setPlatform'; doc: string; platform: string }
  /** The line a flat path such as `/configure router "Base"` is on. */
  | { method: 'gotoPath'; doc: string; path: string }
  /** Every configured path of the document, with its line. */
  | { method: 'documentPaths'; doc: string }
  /** The SR Tree of an SR OS document: hardware, LAGs, routers, services. */
  | { method: 'inventory'; doc: string }
  /** Platforms the server knows interfaces and front panels of (SR Linux). */
  | { method: 'platforms'; language: SrLanguageId }
  /** Releases with YANG models to download, newest first, and those on disk. */
  | { method: 'versions'; language: SrLanguageId };

export type SrLanguageClientMessage =
  | { op: 'open'; doc: string; language: SrLanguageId; text: string }
  | { op: 'change'; doc: string; text: string }
  | { op: 'close'; doc: string }
  | { op: 'call'; id: number; call: SrLanguageCall }
  /**
   * Download what a language still needs: the language server, and the YANG
   * models of `version` when one is given. Nothing is downloaded otherwise.
   */
  | { op: 'setup'; language: SrLanguageId; version?: string }
  /** Start the language server again after it failed. */
  | { op: 'restart'; language: SrLanguageId };

export type SrConfigFormat = 'brace' | 'flat' | 'classic';

/** What the language server found in a document. */
export interface SrDocumentState {
  format?: SrConfigFormat;
  /** The release the document is written for: its header, or the default. */
  version?: string;
  /** The release whose models check it, when not `version` itself. */
  loadedVersion?: string;
  platform?: string;
  modelsLoaded?: boolean;
  /** No models of `version` on this computer. */
  modelsMissing?: boolean;
  /** The release whose models setup would download for it, when Nokia published one. */
  downloadVersion?: string;
  /** Nokia's releases are being read to choose `downloadVersion`. */
  findingModels?: boolean;
  /** Models were just downloaded for it and srpls is reading them. */
  loadingModels?: boolean;
}

export type SrServerStatus =
  /** Not downloaded yet: setup downloads it. */
  | 'missing'
  /** No build of the language server for this computer. */
  | 'unsupported'
  | 'installing'
  | 'starting'
  | 'running'
  /** Not running: nothing of this language is open. */
  | 'stopped'
  | 'failed';

export interface SrDownloadProgress {
  what: 'server' | 'models';
  version?: string;
  /** Bytes received so far (compressed). */
  received: number;
  total?: number;
}

export interface SrServerState {
  status: SrServerStatus;
  /** Why it failed, or what a download stopped on. */
  message?: string;
  download?: SrDownloadProgress;
  /** The release of srpls Muxus runs: the one it pins, or the one before while that cannot be downloaded. */
  serverVersion: string;
  /** srpls was set up in this release before; the one Muxus pins is downloading in its place. */
  updatingFrom?: string;
  /** Names of the semantic token types, by index, once running. */
  tokenTypes?: string[];
}

export type SrLanguageServerMessage =
  | { op: 'result'; id: number; result?: unknown; error?: string }
  | { op: 'diagnostics'; doc: string; diagnostics: SrDiagnostic[] }
  | { op: 'document'; doc: string; state: SrDocumentState }
  | { op: 'server'; language: SrLanguageId; state: SrServerState }
  /** Highlighting changed without an edit (models loaded): ask for tokens again. */
  | { op: 'refresh'; language: SrLanguageId };

/** One node of the SR Tree, as srpls gives it. */
export interface SrInventoryNode {
  label: string;
  /** Zero-based; -1 for groups and for hardware only implied by a port. */
  line: number;
  detail?: string;
  kind?: string;
  state?: 'up' | 'down';
  attrs?: Record<string, string>;
  children?: SrInventoryNode[];
}

export interface SrVersions {
  /** Releases Nokia published models for, newest first; empty when offline. */
  available: string[];
  /** Releases with models on this computer, newest first. */
  installed: string[];
}

/** What the settings show: the server program and the models on disk. */
export interface SrLanguageStatus {
  serverVersion: string;
  serverInstalled: boolean;
  /** An older srpls on this computer: it checks until `serverVersion` is downloaded in its place. */
  previousVersion?: string;
  supported: boolean;
  /** Where the models are kept, shared with the VS Code extension. */
  modelsDirectory: string;
  models: Record<SrLanguageId, Array<{ version: string; bytes: number }>>;
  running: Record<SrLanguageId, { pid: number; memoryBytes?: number } | null>;
}
