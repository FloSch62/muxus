import { lazy, Suspense, useEffect, useRef, useState } from 'react';
import AppBar from '@mui/material/AppBar';
import Box from '@mui/material/Box';
import Stack from '@mui/material/Stack';
import Toolbar from '@mui/material/Toolbar';
import Typography from '@mui/material/Typography';
import { LOCAL_FILES_CONNECTION, type AppWindowLaunch } from '@muxus/shared';
import { closeEditorTab, keepEditorTab, NO_EDITOR_TABS, openEditorTab } from '../editor-tabs.js';
import { requestCloseRemoteEditor } from '../editor/remote-editor-registry.js';
import { PanelResizeHandle } from '../components/PanelResizeHandle.js';
import { loadRemoteEditorWorkspace, loadSftpPanel } from '../lazy-features.js';
import { lazyReady } from '../lazy-ready.js';
import {
  clampSftpPanelWidth,
  DEFAULT_SFTP_PANEL_WIDTH,
  maxSftpPanelWidth,
  MIN_SFTP_PANEL_WIDTH,
} from '../sftp-panel-width.js';
import { holdConnection } from '../sftp-lease.js';
import { layout } from '../theme.js';

const SftpPanel = lazy(() =>
  loadSftpPanel().then((module) => ({ default: module.SftpPanel })),
);
const RemoteEditorWorkspace = lazyReady(loadRemoteEditorWorkspace, (module) => module.RemoteEditorWorkspace);

type SftpLaunch = Extract<AppWindowLaunch, { kind: 'sftp' }>;

/** Standalone file-browser window attached to the source tab's transport. */
export function SftpWindow({ launch }: { launch: SftpLaunch }) {
  const editorId = useRef(`sftp-window-${launch.connId}`);
  const [editorTabs, setEditorTabs] = useState(NO_EDITOR_TABS);
  const editorPaths = editorTabs.paths;
  const [listWidth, setListWidth] = useState(DEFAULT_SFTP_PANEL_WIDTH);
  const listRef = useRef<HTMLDivElement>(null);

  // A local session's files are this computer's: no connection to hold on to.
  const local = launch.connId === LOCAL_FILES_CONNECTION;
  const kind = local ? 'Files' : 'SFTP';

  useEffect(() => {
    document.title = `${launch.title} — ${kind} — Muxus`;
    if (local) return undefined;
    return holdConnection(launch.connId);
  }, [launch.connId, launch.title, local, kind]);

  useEffect(
    () =>
      window.muxusDesktop?.onCloseTab(() => {
        if (!requestCloseRemoteEditor(editorId.current)) window.muxusDesktop?.closeWindow();
      }),
    [],
  );

  const openFile = (path: string, preview?: boolean) =>
    setEditorTabs((current) => openEditorTab(current, path, preview));
  const closeFile = (path: string) => setEditorTabs((current) => closeEditorTab(current, path));

  return (
    <Box sx={{ height: '100%', display: 'flex', flexDirection: 'column' }}>
      <AppBar position="static" color="transparent" sx={{ borderBottom: 1, borderColor: 'divider' }}>
        <Toolbar
          variant="dense"
          sx={{
            gap: 1.25,
            minHeight: layout.topBarHeight,
            WebkitAppRegion: 'drag',
            '&&': {
              pl: 'calc(env(titlebar-area-x, 0px) + 16px)',
              pr: 'calc(100vw - env(titlebar-area-x, 0px) - env(titlebar-area-width, 100vw) + 16px)',
            },
          }}
        >
          <Box component="img" src={`${import.meta.env.BASE_URL}muxus.svg`} alt="" aria-hidden sx={{ width: 26, height: 26 }} />
          <Stack direction="row" spacing={0.75} sx={{ alignItems: 'baseline', minWidth: 0 }}>
            <Typography variant="subtitle1" noWrap sx={{ fontWeight: 700 }}>
              {launch.title}
            </Typography>
            <Typography variant="caption" color="textSecondary">
              {kind}
            </Typography>
          </Stack>
        </Toolbar>
      </AppBar>
      <Box sx={{ flex: 1, display: 'flex', minHeight: 0 }}>
        <Suspense fallback={null}>
          {/* The files take the window until one is opened; then they keep a
              column beside the editor, as wide as it was last dragged. */}
          <Box
            ref={listRef}
            sx={{
              position: 'relative',
              flexShrink: 0,
              width: editorPaths.length === 0 ? '100%' : listWidth,
              maxWidth: editorPaths.length === 0 ? 'none' : '70%',
              ...(editorPaths.length === 0 ? {} : { borderRight: 1, borderColor: 'divider' }),
            }}
          >
            <SftpPanel
              connId={launch.connId}
              hostLabel={launch.title}
              initialPath={launch.path}
              onOpenFile={openFile}
            />
            {editorPaths.length > 0 ? (
              <PanelResizeHandle
                panelRef={listRef}
                edge="right"
                width={listWidth}
                defaultWidth={DEFAULT_SFTP_PANEL_WIDTH}
                minWidth={MIN_SFTP_PANEL_WIDTH}
                maxWidth={maxSftpPanelWidth}
                clampWidth={clampSftpPanelWidth}
                onWidthChange={setListWidth}
                label="Resize file browser"
              />
            ) : null}
          </Box>
          {editorPaths.length > 0 && (
            <Box sx={{ flex: 1, minWidth: 0 }}>
              <RemoteEditorWorkspace
                tabId={editorId.current}
                sourceKind="sftp"
                connId={launch.connId}
                hostLabel={launch.title}
                paths={editorPaths}
                activePath={editorTabs.active}
                previewPath={editorTabs.preview}
                onActivate={(path) => setEditorTabs((current) => ({ ...current, active: path }))}
                onKeep={(path) => setEditorTabs((current) => keepEditorTab(current, path))}
                onClose={closeFile}
              />
            </Box>
          )}
        </Suspense>
      </Box>
    </Box>
  );
}
