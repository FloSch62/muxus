import { useMemo, useRef } from 'react';
import Box from '@mui/material/Box';
import IconButton from '@mui/material/IconButton';
import Tooltip from '@mui/material/Tooltip';
import CloseFullscreenIcon from '@mui/icons-material/CloseFullscreen';
import FolderOpenOutlinedIcon from '@mui/icons-material/FolderOpenOutlined';
import OpenInFullIcon from '@mui/icons-material/OpenInFull';
import OpenInNewOutlinedIcon from '@mui/icons-material/OpenInNewOutlined';
import VerticalSplitOutlinedIcon from '@mui/icons-material/VerticalSplitOutlined';
import { LOCAL_FILES_CONNECTION } from '@muxus/shared';
import { isLocalSide } from '../sftp-copy.js';
import { usePrefsStore } from '../state/prefs.js';
import {
  FilePane,
  STACKED_SIDES,
  type FilePaneHandle,
  type FilePanePeer,
} from './files/FilePane.js';
import { PanelHeader } from './sidebar/PanelHeader.js';

const THIS_COMPUTER = 'This computer';

/**
 * The file browser of a session: the files of its SSH connection, or of this
 * computer for a local session. On request this computer's files are shown
 * beside them, as in a two-sided file transfer program: side by side where
 * there is room, one above the other in a narrow sidebar.
 */
export function SftpPanel({
  connId,
  onOpenFile,
  initialPath = '.',
  terminalPath,
  followTerminalFolder = false,
  followTerminalFolderUnavailable = false,
  onFollowTerminalFolderChange,
  inSidebar = false,
  full = false,
  onFullChange,
  onOpenInNewWindow,
  hostLabel,
  shown = true,
  tabId,
}: {
  /** The connection whose files are shown; `local` for a local session. */
  connId: string;
  onOpenFile: (path: string) => void;
  initialPath?: string;
  /** Latest working directory reported by the terminal sharing this connection. */
  terminalPath?: string;
  /** Whether the attached browser follows terminal working-directory reports. */
  followTerminalFolder?: boolean;
  /** The terminal has no shell integration to report its folder with. */
  followTerminalFolderUnavailable?: boolean;
  onFollowTerminalFolderChange?: (follow: boolean) => void;
  /** A panel of the window sidebar rather than a window of its own: titled with its session. */
  inSidebar?: boolean;
  /** Spread over the panes instead of keeping to the sidebar's width. */
  full?: boolean;
  /** Offers the control that spreads the browser over the panes and back. */
  onFullChange?: (full: boolean) => void;
  onOpenInNewWindow?: (path: string) => void;
  /** The session's name, for titles and for messages about its files. */
  hostLabel?: string;
  /** False while kept mounted out of sight, as in the sidebar behind the hosts. */
  shown?: boolean;
  /** The tab whose session the browser shows, so a transfer cut by its lost connection says so. */
  tabId?: string;
}) {
  const local = isLocalSide(connId);
  const beside = usePrefsStore((state) => state.fileBrowserLocalSide);
  const setPrefs = usePrefsStore((state) => state.set);
  const sideRef = useRef<FilePaneHandle>(null);
  const sessionRef = useRef<FilePaneHandle>(null);
  const sessionLabel = hostLabel ?? (local ? THIS_COMPUTER : 'Remote host');

  // Each side hands what it copies to the other, which is the one that takes it in.
  const sidePeer = useMemo<FilePanePeer>(
    () => ({
      label: local ? 'the other side' : sessionLabel,
      position: 'after',
      send: (targets) =>
        sessionRef.current?.receive({ connId: LOCAL_FILES_CONNECTION, label: 'this computer' }, targets),
    }),
    [local, sessionLabel],
  );
  const sessionPeer = useMemo<FilePanePeer>(
    () => ({
      label: local ? 'the other side' : 'this computer',
      position: 'before',
      send: (targets) =>
        sideRef.current?.receive({ connId, label: local ? 'this computer' : sessionLabel }, targets),
    }),
    [connId, local, sessionLabel],
  );

  return (
    <Box
      data-file-browser
      data-sides={beside ? 2 : 1}
      sx={{
        // Whatever holds it, the sidebar's card or a window, sets its size.
        width: '100%',
        flexShrink: 0,
        height: '100%',
        display: 'flex',
        flexDirection: 'column',
        bgcolor: inSidebar ? 'sidebar' : 'background.paper',
        containerType: 'inline-size',
        containerName: 'file-browser',
      }}
    >
      <PanelHeader
        icon={<FolderOpenOutlinedIcon />}
        // Away from its terminal, the browser says whose files these are.
        title={inSidebar && hostLabel ? hostLabel : 'File browser'}
        caption={local ? THIS_COMPUTER : 'SFTP'}
      >
        <Tooltip title={beside ? "Hide this computer's files" : "Show this computer's files beside"}>
          <IconButton
            size="small"
            aria-label="Show this computer's files beside"
            aria-pressed={beside}
            color={beside ? 'primary' : 'default'}
            onClick={() => {
              setPrefs({ fileBrowserLocalSide: !beside });
              // Two sides want room: the sidebar's browser takes the window for them.
              if (!beside && !full) onFullChange?.(true);
            }}
          >
            <VerticalSplitOutlinedIcon />
          </IconButton>
        </Tooltip>
        {onFullChange && (
          <Tooltip title={full ? 'Back to the sidebar (Esc)' : 'Fill the window'}>
            <IconButton
              size="small"
              aria-label={full ? 'Shrink file browser back to the sidebar' : 'Fill the window with the file browser'}
              aria-pressed={full}
              onClick={() => onFullChange(!full)}
            >
              {full ? <CloseFullscreenIcon /> : <OpenInFullIcon />}
            </IconButton>
          </Tooltip>
        )}
        {onOpenInNewWindow && (
          <Tooltip title="Open file browser in new window">
            <IconButton
              size="small"
              aria-label="Open file browser in new window"
              onClick={() => onOpenInNewWindow(sessionRef.current?.path() ?? initialPath)}
            >
              <OpenInNewOutlinedIcon />
            </IconButton>
          </Tooltip>
        )}
      </PanelHeader>
      <Box
        sx={{
          flex: 1,
          minHeight: 0,
          display: 'flex',
          flexDirection: 'row',
          [STACKED_SIDES]: { flexDirection: 'column' },
        }}
      >
        {beside ? (
          <>
            <FilePane
              ref={sideRef}
              connId={LOCAL_FILES_CONNECTION}
              label={THIS_COMPUTER}
              tabId={tabId}
              inSidebar={inSidebar}
              shown={shown}
              titled
              peer={sidePeer}
              // The editor in reach edits the session's files; they are this computer's only for a local session.
              onOpenFile={local ? onOpenFile : undefined}
            />
            <Box aria-hidden sx={{ flex: '0 0 1px', bgcolor: 'divider' }} />
          </>
        ) : null}
        <FilePane
          // Another session starts in its own folder, with nothing selected.
          key={connId}
          ref={sessionRef}
          connId={connId}
          label={sessionLabel}
          tabId={tabId}
          initialPath={initialPath}
          terminalPath={terminalPath}
          followTerminalFolder={followTerminalFolder}
          followTerminalFolderUnavailable={followTerminalFolderUnavailable}
          onFollowTerminalFolderChange={onFollowTerminalFolderChange}
          inSidebar={inSidebar}
          shown={shown}
          titled={beside}
          peer={beside ? sessionPeer : undefined}
          onOpenFile={onOpenFile}
        />
      </Box>
    </Box>
  );
}
