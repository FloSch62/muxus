import { useCallback, useEffect, useRef, useState } from 'react';
import Divider from '@mui/material/Divider';
import ListItemText from '@mui/material/ListItemText';
import ListSubheader from '@mui/material/ListSubheader';
import Menu from '@mui/material/Menu';
import MenuItem from '@mui/material/MenuItem';
import type * as Monaco from 'monaco-editor/editor/editor.api';
import {
  SR_LANGUAGE_LABELS,
  type SrDocumentState,
  type SrLanguageId,
  type SrServerState,
  type SrVersions,
} from '@muxus/shared';
import { srLanguageConnection, useSrLanguageStore } from '../../editor/sr-language/connection.js';
import { usePrefsStore } from '../../state/prefs.js';
import { useUiStore } from '../../state/ui.js';
import { replaceEditorText } from './sr-edits.js';
import { SrGoToPathDialog } from './SrGoToPathDialog.js';

/** About what one release's models cost to download, for the offer. */
const MODEL_DOWNLOAD: Readonly<Record<SrLanguageId, string>> = { sros: '6 MB', srlinux: '1.5 MB' };

/** Languages whose setup the user asked for in this window: their missing models follow without asking again. */
const setupRequested = new Set<SrLanguageId>();

function megabytes(bytes: number): string {
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

function downloadText(server: SrServerState): string | undefined {
  const download = server.download;
  if (!download) return undefined;
  const amount = download.total
    ? `${Math.round((download.received / download.total) * 100)} %`
    : megabytes(download.received);
  if (download.what === 'server') return `${server.updatingFrom ? 'Updating' : 'Downloading'} srpls ${amount}`;
  return `Downloading ${download.version ?? ''} models ${amount}`;
}

interface Summary {
  text: string;
  detail: string;
  tone: 'normal' | 'ok' | 'warn' | 'busy';
}

function summarize(
  language: SrLanguageId,
  enabled: boolean,
  server: SrServerState | undefined,
  document: SrDocumentState | undefined,
): Summary {
  const label = SR_LANGUAGE_LABELS[language];
  if (!enabled) {
    return { text: label, detail: 'Checking SR configs is off in Settings.', tone: 'normal' };
  }
  if (!server) return { text: label, detail: 'Connecting to the language server…', tone: 'busy' };
  const downloading = downloadText(server);
  if (downloading) return { text: `${label} · ${downloading}`, detail: downloading, tone: 'busy' };
  switch (server.status) {
    case 'unsupported':
      return { text: label, detail: 'srpls has no build for this computer.', tone: 'normal' };
    case 'missing':
      return {
        text: `${label} · Set up checking`,
        detail: server.message ?? `Completions and checks against the YANG models of each ${label} release need the srpls language server.`,
        tone: server.message ? 'warn' : 'normal',
      };
    case 'installing':
      return server.updatingFrom
        ? {
            text: `${label} · Updating srpls…`,
            detail: `Downloading the srpls release this Muxus uses, in place of ${server.updatingFrom}.`,
            tone: 'busy',
          }
        : { text: `${label} · Downloading srpls…`, detail: 'Downloading srpls…', tone: 'busy' };
    case 'starting':
      return { text: `${label} · Starting…`, detail: 'Starting srpls…', tone: 'busy' };
    case 'failed':
      return { text: `${label} · Checker stopped`, detail: server.message ?? 'srpls stopped.', tone: 'warn' };
    default:
      break;
  }
  if (!document) return { text: label, detail: 'Waiting for srpls…', tone: 'busy' };
  if (document.format === 'classic') {
    return {
      text: `${label} classic CLI`,
      detail: 'Classic CLI: outline, folding and highlighting only, no checks against YANG models.',
      tone: 'normal',
    };
  }
  const version = document.version ?? '';
  if (document.loadingModels) {
    return { text: `${label} · Loading ${version} models…`, detail: `srpls is reading the ${version} YANG models.`, tone: 'busy' };
  }
  if (document.findingModels && !document.modelsLoaded) {
    return { text: `${label} · Finding ${version} models…`, detail: `Reading the releases Nokia published models for.`, tone: 'busy' };
  }
  if (!document.modelsLoaded) {
    if (!version) return { text: label, detail: 'No release to check against: pick one.', tone: 'warn' };
    return {
      text: `${label} ${version} · No models`,
      detail: document.downloadVersion
        ? `The YANG models of ${version} are not on this computer.`
        : `Nokia published no YANG models for ${version}, or the list could not be read.`,
      tone: 'warn',
    };
  }
  if (document.loadedVersion && document.loadedVersion !== version) {
    return {
      text: `${label} ${version} (${document.loadedVersion} models)`,
      detail: `Checked with the models of ${document.loadedVersion}: those of ${version} are not on this computer.`,
      tone: 'warn',
    };
  }
  const message = server.message ? ` ${server.message}` : '';
  return { text: `${label} ${version}`, detail: `Checked against the ${version} YANG models.${message}`, tone: 'ok' };
}

export function SrLanguageStatus({
  language,
  doc,
  editor,
  readOnly,
  treeOpen,
  onToggleTree,
}: {
  language: SrLanguageId;
  /** The Monaco model's URI. */
  doc: string;
  editor: () => Monaco.editor.ICodeEditor | null;
  readOnly: boolean;
  treeOpen: boolean;
  onToggleTree: () => void;
}) {
  const enabled = usePrefsStore((state) => state.srLanguageServer);
  const server = useSrLanguageStore((state) => state.servers[language]);
  const document = useSrLanguageStore((state) => state.documents[doc]);
  const openSettings = useUiStore((state) => state.openSettings);
  const anchorRef = useRef<HTMLButtonElement | null>(null);
  const [menu, setMenu] = useState<'main' | 'versions' | 'platforms' | null>(null);
  const [versions, setVersions] = useState<SrVersions | null>(null);
  const [platforms, setPlatforms] = useState<string[] | null>(null);
  const [goToPath, setGoToPath] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // After "Set up", the models the file needs come down without a second click.
  const wantedVersion = document?.modelsMissing ? document.downloadVersion : undefined;
  useEffect(() => {
    if (wantedVersion && setupRequested.has(language) && server?.status === 'running' && !server.download) {
      setupRequested.delete(language);
      srLanguageConnection.setup(language, wantedVersion);
    }
  }, [language, server?.download, server?.status, wantedVersion]);

  const close = useCallback(() => {
    setMenu(null);
    setError(null);
  }, []);

  const run = useCallback(
    async (action: () => Promise<void>) => {
      try {
        await action();
        close();
      } catch (failure) {
        setError((failure as Error).message);
      }
    },
    [close],
  );

  const summary = summarize(language, enabled, server, document);
  const running = enabled && server?.status === 'running' && document !== undefined;
  const editable = running && !readOnly;
  const format = document?.format;

  const openVersions = () => {
    setMenu('versions');
    setVersions(null);
    srLanguageConnection
      .call<SrVersions>({ method: 'versions', language })
      .then(setVersions, () => setVersions({ available: [], installed: [] }));
  };

  const openPlatforms = () => {
    setMenu('platforms');
    setPlatforms(null);
    srLanguageConnection.call<string[]>({ method: 'platforms', language }).then(
      (list) => setPlatforms(Array.isArray(list) ? list : []),
      () => setPlatforms([]),
    );
  };

  const setDirective = (method: 'setVersion' | 'setPlatform', value: string) =>
    run(async () => {
      const target = editor();
      if (!target) return;
      const text = await srLanguageConnection.call<string>(
        method === 'setVersion' ? { method, doc, version: value } : { method, doc, platform: value },
      );
      if (typeof text === 'string') replaceEditorText(target, text);
      // A release picked by hand is wanted: its models follow.
      if (method === 'setVersion' && versions && !versions.installed.includes(value)) {
        srLanguageConnection.setup(language, value);
      }
    });

  const convert = () =>
    run(async () => {
      const target = editor();
      if (!target) return;
      const cursorLine = (target.getPosition()?.lineNumber ?? 1) - 1;
      const result = await srLanguageConnection.call<{ content: string; cursorLine?: number } | string>({
        method: 'convert',
        doc,
        cursorLine,
      });
      if (typeof result === 'string') replaceEditorText(target, result);
      else if (result && typeof result.content === 'string') replaceEditorText(target, result.content, result.cursorLine);
    });

  const setup = (version?: string) => {
    if (!version) setupRequested.add(language);
    srLanguageConnection.setup(language, version);
    close();
  };

  const toneClass = summary.tone === 'normal' ? '' : ` muxus-monaco__sr-${summary.tone}`;
  return (
    <>
      <button
        ref={anchorRef}
        type="button"
        className={`muxus-monaco__status-button muxus-monaco__sr-status${toneClass}`}
        title={summary.detail}
        aria-haspopup="menu"
        onClick={() => setMenu('main')}
      >
        {summary.tone === 'ok' ? <span aria-hidden>✓</span> : summary.tone === 'warn' ? <span aria-hidden>⚠</span> : null}
        {summary.text}
      </button>
      <Menu
        open={menu === 'main'}
        anchorEl={anchorRef.current}
        onClose={close}
        anchorOrigin={{ vertical: 'top', horizontal: 'left' }}
        transformOrigin={{ vertical: 'bottom', horizontal: 'left' }}
        slotProps={{ list: { dense: true, sx: { minWidth: 280, maxWidth: 380 } } }}
      >
        <ListSubheader sx={{ lineHeight: 1.4, py: 1, whiteSpace: 'normal' }}>{summary.detail}</ListSubheader>
        {error ? (
          <ListSubheader sx={{ lineHeight: 1.4, pb: 1, whiteSpace: 'normal', color: 'error.main' }}>{error}</ListSubheader>
        ) : null}
        {enabled && server?.status === 'missing' ? (
          <MenuItem onClick={() => setup()}>
            <ListItemText
              primary="Set up checking"
              secondary={`Download srpls ${server.serverVersion} (8 MB) from GitHub, then the YANG models this file needs (about ${MODEL_DOWNLOAD[language]}).`}
              slotProps={{ secondary: { sx: { whiteSpace: 'normal' } } }}
            />
          </MenuItem>
        ) : null}
        {enabled && server?.status === 'running' && document?.modelsMissing && document.downloadVersion ? (
          <MenuItem onClick={() => setup(document.downloadVersion)}>
            <ListItemText
              primary={`Download the ${document.downloadVersion} YANG models`}
              secondary={`About ${MODEL_DOWNLOAD[language]} from Nokia's repository on GitHub.`}
            />
          </MenuItem>
        ) : null}
        {running && format !== 'classic' ? (
          <MenuItem disabled={!editable} onClick={openVersions}>
            <ListItemText primary="Check against release…" secondary={document?.version ?? 'none'} />
          </MenuItem>
        ) : null}
        {running && language === 'srlinux' ? (
          <MenuItem disabled={!editable} onClick={openPlatforms}>
            <ListItemText primary="Platform…" secondary={document?.platform ?? 'none'} />
          </MenuItem>
        ) : null}
        {running && (format === 'brace' || format === 'flat') ? (
          <MenuItem disabled={!editable} onClick={() => void convert()}>
            {format === 'brace' ? 'Convert to flat paths' : 'Convert to braces'}
          </MenuItem>
        ) : null}
        {running && format !== 'classic' ? (
          <MenuItem
            onClick={() => {
              close();
              setGoToPath(true);
            }}
          >
            Go to path…
          </MenuItem>
        ) : null}
        {running && language === 'sros' ? (
          <MenuItem
            onClick={() => {
              close();
              onToggleTree();
            }}
          >
            {treeOpen ? 'Hide SR Tree' : 'Show SR Tree'}
          </MenuItem>
        ) : null}
        <Divider />
        {enabled && (server?.status === 'failed' || server?.status === 'running') ? (
          <MenuItem
            onClick={() => {
              srLanguageConnection.restart(language);
              close();
            }}
          >
            Restart srpls
          </MenuItem>
        ) : null}
        <MenuItem
          onClick={() => {
            close();
            openSettings({ section: 'sidebar', item: 'sr-language' });
          }}
        >
          Settings…
        </MenuItem>
      </Menu>
      <Menu
        open={menu === 'versions'}
        anchorEl={anchorRef.current}
        onClose={close}
        anchorOrigin={{ vertical: 'top', horizontal: 'left' }}
        transformOrigin={{ vertical: 'bottom', horizontal: 'left' }}
        slotProps={{ list: { dense: true, sx: { minWidth: 220 } }, paper: { sx: { maxHeight: 420 } } }}
      >
        <ListSubheader sx={{ lineHeight: 1.4, py: 1, whiteSpace: 'normal' }}>
          Writes the release into the first line; releases without models on this computer download when picked.
        </ListSubheader>
        {error ? (
          <ListSubheader sx={{ lineHeight: 1.4, pb: 1, whiteSpace: 'normal', color: 'error.main' }}>{error}</ListSubheader>
        ) : null}
        {versions === null ? <MenuItem disabled>Reading releases…</MenuItem> : null}
        {versions !== null && versions.available.length === 0 && versions.installed.length === 0 ? (
          <MenuItem disabled>No releases known: offline?</MenuItem>
        ) : null}
        {versions
          ? [...new Set([...versions.installed, ...versions.available])]
              .sort((left, right) => right.localeCompare(left, undefined, { numeric: true }))
              .map((version) => (
                <MenuItem
                  key={version}
                  selected={version === document?.version}
                  onClick={() => void setDirective('setVersion', version)}
                >
                  <ListItemText
                    primary={version}
                    secondary={versions.installed.includes(version) ? 'on this computer' : undefined}
                  />
                </MenuItem>
              ))
          : null}
      </Menu>
      <Menu
        open={menu === 'platforms'}
        anchorEl={anchorRef.current}
        onClose={close}
        anchorOrigin={{ vertical: 'top', horizontal: 'left' }}
        transformOrigin={{ vertical: 'bottom', horizontal: 'left' }}
        slotProps={{ list: { dense: true, sx: { minWidth: 220 } }, paper: { sx: { maxHeight: 420 } } }}
      >
        {platforms === null ? <MenuItem disabled>Reading platforms…</MenuItem> : null}
        {platforms?.length === 0 ? <MenuItem disabled>No platforms known</MenuItem> : null}
        {platforms?.map((platform) => (
          <MenuItem
            key={platform}
            selected={platform.toLowerCase() === document?.platform?.toLowerCase()}
            onClick={() => void setDirective('setPlatform', platform)}
          >
            {platform}
          </MenuItem>
        ))}
      </Menu>
      {goToPath ? (
        <SrGoToPathDialog doc={doc} editor={editor} onClose={() => setGoToPath(false)} />
      ) : null}
    </>
  );
}
