import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Box from '@mui/material/Box';
import IconButton from '@mui/material/IconButton';
import Tooltip from '@mui/material/Tooltip';
import CloseFullscreenIcon from '@mui/icons-material/CloseFullscreen';
import FolderOpenOutlinedIcon from '@mui/icons-material/FolderOpenOutlined';
import OpenInFullIcon from '@mui/icons-material/OpenInFull';
import OpenInNewOutlinedIcon from '@mui/icons-material/OpenInNewOutlined';
import VerticalSplitOutlinedIcon from '@mui/icons-material/VerticalSplitOutlined';
import { fileBrowserConnection } from '../file-browser.js';
import { isLocalSide } from '../sftp-copy.js';
import type { SftpPlace } from '../sftp-panel-state.js';
import {
  fileSideSessionKey,
  reconnectFileSide,
  showHostFileSide,
  showLocalFileSide,
  showSessionFileSide,
  useFileSideStore,
  type FileSideHost,
  type FileSideSession,
} from '../state/file-side.js';
import { usePrefsStore } from '../state/prefs.js';
import { useTabsStore } from '../state/tabs.js';
import {
  FilePane,
  STACKED_SIDES,
  type FilePaneHandle,
  type FilePanePeer,
} from './files/FilePane.js';
import { FileSidePicker } from './files/FileSidePicker.js';
import { FileSideStatus } from './files/FileSideStatus.js';
import { PanelHeader } from './sidebar/PanelHeader.js';

const THIS_COMPUTER = 'This computer';

/** Where the second side was left in each source's files, for the window, whichever session it is beside. */
const sidePlaces = new Map<string, SftpPlace>();

/**
 * The file browser of a session: the files of its SSH connection, or of this
 * computer for a local session. On request a second side is shown beside them,
 * as in a two-sided file transfer program: this computer's files, another
 * folder of the same host, or another host's. They are side by side where there
 * is room, one above the other in a narrow sidebar.
 */
export function SftpPanel({
  connId,
  onOpenFile,
  initialPath = '.',
  place,
  onPlaceChange,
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
  /** Open a file in the editor; as a `preview` where it is only being looked at. */
  onOpenFile: (path: string, preview?: boolean) => void;
  initialPath?: string;
  /** Where the browser was left in the files of `tabId`, to open there again. */
  place?: SftpPlace;
  /** Told where the browser is as that changes; stable for as long as `tabId` is. */
  onPlaceChange?: (place: SftpPlace) => void;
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

  const side = useFileSideStore((state) => state.side);
  const sideConnId = side.status === 'connected' ? side.connId : undefined;
  /** Both sides show one connection's files, so only their folders tell them apart. */
  const sameFiles = sideConnId === connId;
  // How messages name each side.
  const sessionName = local ? 'this computer' : sessionLabel;
  const sideName = sideConnId && isLocalSide(sideConnId) ? 'this computer' : side.label;
  const [pickerAnchor, setPickerAnchor] = useState<HTMLElement | null>(null);

  // Out of sight, the second side holds on to no connection.
  useEffect(() => {
    if (!beside) showLocalFileSide();
  }, [beside]);
  // A session the side shares comes back with another connection: the side goes along.
  const sideTabId = side.status === 'lost' ? side.tabId : undefined;
  const nextConnId = useTabsStore((state) =>
    sideTabId ? fileBrowserConnection(state.tabs.find((tab) => tab.id === sideTabId)) : undefined,
  );
  useEffect(() => {
    if (nextConnId && nextConnId !== side.connId) {
      showSessionFileSide({ label: side.label, profile: side.profile, tabId: side.tabId, connId: nextConnId });
    }
  }, [nextConnId, side]);

  const keepSidePlace = useCallback((left: SftpPlace) => void sidePlaces.set(side.key, left), [side.key]);

  const showBeside = () => {
    if (beside) return;
    setPrefs({ fileBrowserLocalSide: true });
    // Two sides want room: the sidebar's browser takes the window for them.
    if (!full) onFullChange?.(true);
  };
  const pickLocal = () => {
    showLocalFileSide();
    showBeside();
  };
  const pickSession = (session: FileSideSession) => {
    const key = fileSideSessionKey(session);
    // A second look at the session's own files starts from the folder on show.
    const here = session.connId === connId ? sessionRef.current?.path() : undefined;
    if (here && !sidePlaces.has(key)) sidePlaces.set(key, { path: here });
    showSessionFileSide(session);
    showBeside();
  };
  const pickHost = (host: FileSideHost) => {
    void showHostFileSide(host);
    showBeside();
  };

  // Each side hands what it copies to the other, which is the one that takes it in.
  const sidePeer = useMemo<FilePanePeer>(
    () => ({
      label: sameFiles ? 'the other side' : sessionName,
      position: 'after',
      send: (targets) => {
        if (sideConnId) sessionRef.current?.receive({ connId: sideConnId, label: sideName }, targets);
      },
    }),
    [sameFiles, sessionName, sideConnId, sideName],
  );
  const sessionPeer = useMemo<FilePanePeer>(
    () => ({
      label: sameFiles ? 'the other side' : sideName,
      position: 'before',
      send: (targets) => sideRef.current?.receive({ connId, label: sessionName }, targets),
    }),
    [connId, sameFiles, sessionName, sideName],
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
        <Tooltip title={beside ? 'Hide the second side' : 'Show other files beside'}>
          <IconButton
            size="small"
            aria-label="Show other files beside"
            aria-pressed={beside}
            aria-haspopup={beside ? undefined : 'dialog'}
            color={beside ? 'primary' : 'default'}
            onClick={(event) => {
              if (beside) setPrefs({ fileBrowserLocalSide: false });
              else setPickerAnchor(event.currentTarget);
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
      <FileSidePicker
        anchorEl={pickerAnchor}
        onClose={() => setPickerAnchor(null)}
        session={local ? undefined : { connId, label: sessionLabel, ...(tabId === undefined ? {} : { tabId }) }}
        current={beside ? side.key : undefined}
        onPickLocal={pickLocal}
        onPickSession={pickSession}
        onPickHost={pickHost}
      />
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
            {sideConnId ? (
              <FilePane
                key={`${side.key} ${sideConnId}`}
                ref={sideRef}
                connId={sideConnId}
                label={side.label}
                tabId={tabId}
                place={sidePlaces.get(side.key)}
                onPlaceChange={keepSidePlace}
                inSidebar={inSidebar}
                shown={shown}
                titled
                onChangeSource={setPickerAnchor}
                // The session's side reports them already.
                terminalUploads={!sameFiles}
                peer={sidePeer}
                // The editor in reach edits the session's files.
                onOpenFile={sameFiles ? onOpenFile : undefined}
              />
            ) : (
              <FileSideStatus
                side={side}
                inSidebar={inSidebar}
                onChangeSource={setPickerAnchor}
                onReconnect={reconnectFileSide}
              />
            )}
            <Box aria-hidden sx={{ flex: '0 0 1px', bgcolor: 'divider' }} />
          </>
        ) : null}
        <FilePane
          // Other files start with nothing selected, and tabs that share a connection
          // share the pane, so a transfer outlasts a switch between them.
          key={connId}
          ref={sessionRef}
          connId={connId}
          label={sessionLabel}
          tabId={tabId}
          initialPath={initialPath}
          placeId={tabId}
          place={place}
          onPlaceChange={onPlaceChange}
          terminalPath={terminalPath}
          followTerminalFolder={followTerminalFolder}
          followTerminalFolderUnavailable={followTerminalFolderUnavailable}
          onFollowTerminalFolderChange={onFollowTerminalFolderChange}
          inSidebar={inSidebar}
          shown={shown}
          titled={beside}
          peer={beside && sideConnId ? sessionPeer : undefined}
          onOpenFile={onOpenFile}
        />
      </Box>
    </Box>
  );
}
