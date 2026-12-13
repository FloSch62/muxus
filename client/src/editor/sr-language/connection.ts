import { create } from 'zustand';
import {
  SR_LANGUAGE_WS_PATH,
  type SrDiagnostic,
  type SrDocumentState,
  type SrLanguageCall,
  type SrLanguageClientMessage,
  type SrLanguageId,
  type SrLanguageServerMessage,
  type SrServerState,
} from '@muxus/shared';
import { wsProtocols, wsUrl } from '../../api/http.js';

/**
 * This window's socket to the srpls language servers, open while a Nokia
 * SR config file is: what the servers say about each language and each
 * file lives in the store, for the editor's status bar.
 */
interface SrLanguageStoreState {
  servers: Partial<Record<SrLanguageId, SrServerState>>;
  /** By document: the Monaco model's URI. */
  documents: Record<string, SrDocumentState>;
}

export const useSrLanguageStore = create<SrLanguageStoreState>(() => ({ servers: {}, documents: {} }));

interface OpenDoc {
  language: SrLanguageId;
  text: () => string;
}

const RECONNECT_MS = 2_000;
const CALL_TIMEOUT_MS = 30_000;

type Listener = {
  diagnostics: (doc: string, diagnostics: SrDiagnostic[]) => void;
  refresh: (language: SrLanguageId) => void;
};

class SrLanguageConnection {
  private socket: WebSocket | undefined;
  private readonly docs = new Map<string, OpenDoc>();
  private readonly pending = new Map<number, { resolve: (value: unknown) => void; reject: (error: Error) => void; timer: number }>();
  private nextId = 1;
  private reconnectTimer: number | undefined;
  private listener: Listener | undefined;

  setListener(listener: Listener): void {
    this.listener = listener;
  }

  private connect(): void {
    window.clearTimeout(this.reconnectTimer);
    this.reconnectTimer = undefined;
    if (this.socket || this.docs.size === 0) return;
    const socket = new WebSocket(wsUrl(SR_LANGUAGE_WS_PATH), wsProtocols());
    this.socket = socket;
    socket.onopen = () => {
      if (this.socket !== socket) return;
      // The backend forgets a window's files with its socket: name them again.
      for (const [doc, open] of this.docs) {
        this.raw({ op: 'open', doc, language: open.language, text: open.text() });
      }
    };
    socket.onmessage = (event) => {
      if (this.socket !== socket || typeof event.data !== 'string') return;
      let message: SrLanguageServerMessage;
      try {
        message = JSON.parse(event.data) as SrLanguageServerMessage;
      } catch {
        return;
      }
      this.receive(message);
    };
    socket.onclose = () => {
      if (this.socket !== socket) return;
      this.socket = undefined;
      for (const [id, pending] of this.pending) {
        window.clearTimeout(pending.timer);
        pending.reject(new Error('The connection to the language server closed.'));
        this.pending.delete(id);
      }
      if (this.docs.size > 0) this.reconnectTimer = window.setTimeout(() => this.connect(), RECONNECT_MS);
    };
  }

  private raw(message: SrLanguageClientMessage): void {
    if (this.socket?.readyState === WebSocket.OPEN) this.socket.send(JSON.stringify(message));
  }

  private receive(message: SrLanguageServerMessage): void {
    switch (message.op) {
      case 'result': {
        const pending = this.pending.get(message.id);
        if (!pending) return;
        this.pending.delete(message.id);
        window.clearTimeout(pending.timer);
        if (message.error !== undefined) pending.reject(new Error(message.error));
        else pending.resolve(message.result);
        return;
      }
      case 'server':
        useSrLanguageStore.setState((state) => ({ servers: { ...state.servers, [message.language]: message.state } }));
        return;
      case 'document':
        if (!this.docs.has(message.doc)) return;
        useSrLanguageStore.setState((state) => ({ documents: { ...state.documents, [message.doc]: message.state } }));
        return;
      case 'diagnostics':
        if (this.docs.has(message.doc)) this.listener?.diagnostics(message.doc, message.diagnostics);
        return;
      case 'refresh':
        this.listener?.refresh(message.language);
        return;
    }
  }

  open(doc: string, language: SrLanguageId, text: () => string): void {
    this.docs.set(doc, { language, text });
    if (this.socket?.readyState === WebSocket.OPEN) this.raw({ op: 'open', doc, language, text: text() });
    else this.connect();
  }

  change(doc: string, text: string): void {
    if (this.docs.has(doc)) this.raw({ op: 'change', doc, text });
  }

  close(doc: string): void {
    if (!this.docs.delete(doc)) return;
    this.raw({ op: 'close', doc });
    useSrLanguageStore.setState((state) => {
      const { [doc]: _closed, ...documents } = state.documents;
      return { documents };
    });
    if (this.docs.size === 0) {
      // Nothing of SR open in this window: the socket goes, and with the last
      // window the backend lets the servers stop.
      window.clearTimeout(this.reconnectTimer);
      this.reconnectTimer = undefined;
      const socket = this.socket;
      this.socket = undefined;
      socket?.close();
    }
  }

  isOpen(doc: string): boolean {
    return this.docs.has(doc);
  }

  call<T>(call: SrLanguageCall): Promise<T> {
    if (this.socket?.readyState !== WebSocket.OPEN) {
      return Promise.reject(new Error('Not connected to the language server.'));
    }
    const id = this.nextId++;
    return new Promise<T>((resolve, reject) => {
      const timer = window.setTimeout(() => {
        this.pending.delete(id);
        reject(new Error('The language server did not answer.'));
      }, CALL_TIMEOUT_MS);
      this.pending.set(id, { resolve: resolve as (value: unknown) => void, reject, timer });
      this.raw({ op: 'call', id, call });
    });
  }

  setup(language: SrLanguageId, version?: string): void {
    this.raw({ op: 'setup', language, ...(version ? { version } : {}) });
  }

  restart(language: SrLanguageId): void {
    this.raw({ op: 'restart', language });
  }
}

export const srLanguageConnection = new SrLanguageConnection();
