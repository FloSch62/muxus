import { memo, useEffect, useState, type MouseEvent, type ReactNode } from 'react';
import Box from '@mui/material/Box';
import CircularProgress from '@mui/material/CircularProgress';
import IconButton from '@mui/material/IconButton';
import Tooltip from '@mui/material/Tooltip';
import ErrorOutlineIcon from '@mui/icons-material/ErrorOutlineOutlined';
import LinkOffOutlinedIcon from '@mui/icons-material/LinkOffOutlined';
import { cancelRexConnect, connectRexHost, keptServersLabel, rexAct } from '../../rex-sessions.js';
import { readAgo, type RexListing } from '../../sidebar-sessions.js';
import { recordHasServer } from '../../state/rex-hosts.js';
import { statusTextColor } from '../../theme.js';
import { RowEndNote, RowEndNotes, rowNoteTextSx } from './session-row-parts.js';

/** How often "read 5 min ago" is written again while it shows. */
const AGO_TICK_MS = 30_000;

/** When something was read, kept current while it is on screen. */
export function useReadAgo(at: number): string {
  const [, setTick] = useState(0);
  useEffect(() => {
    const timer = setInterval(() => setTick((value) => value + 1), AGO_TICK_MS);
    return () => clearInterval(timer);
  }, []);
  return readAgo(at, Date.now());
}

/** "read 5 min ago": how old the sessions listed beneath a host are. */
function RexReadAgo({ at }: { at: number }) {
  return <>read {useReadAgo(at)}</>;
}

/** Whether what is listed of a host's kept sessions is what was last seen, not what is there now. */
export function rexListingStale(rex: RexListing | undefined): rex is RexListing {
  return !!rex && rex.link.state !== 'live' && rex.link.state !== 'connecting';
}

function unreachable(rex: RexListing): boolean {
  return rex.link.state === 'offline' && rex.link.reason === 'unreachable';
}

/**
 * What a row says of its host's Rex server in the room its name leaves, ahead
 * of a terse `RexHostMark`: that the host cannot be reached, and how old the
 * sessions listed beneath it are. A narrow row drops the age first and then
 * the rest, and keeps the mark.
 */
export const RexHostNotes = memo(function RexHostNotes({ rex }: { rex: RexListing }) {
  return (
    <RowEndNotes>
      {unreachable(rex) ? <RowEndNote warning>Unreachable ·</RowEndNote> : null}
      {rexListingStale(rex) ? (
        <RowEndNote>
          <RexReadAgo at={rex.record.seenAt} />
        </RowEndNote>
      ) : null}
    </RowEndNotes>
  );
});

const stop = (event: MouseEvent) => event.stopPropagation();

/** The gap the rows keep between their parts, and the space between two of a note's words. */
const ROW_GAP = 6;
const WORD_SPACE = 3;

/** A word on the row that is also the way out of the state it names. */
export function MarkLink({
  tooltip,
  label,
  warning = false,
  joined = false,
  endInset = 0,
  onClick,
  children,
}: {
  tooltip: string;
  label: string;
  warning?: boolean;
  /** It ends a sentence the row began in a note: a space after that, not the row's gap. */
  joined?: boolean;
  /** Room to leave after it, in a row whose last button reaches past the row's padding. */
  endInset?: number;
  onClick: () => void;
  children: ReactNode;
}) {
  return (
    <Tooltip title={tooltip} disableInteractive>
      <Box
        component="button"
        type="button"
        tabIndex={-1}
        aria-label={label}
        onMouseDown={stop}
        onDoubleClick={stop}
        onClick={(event: MouseEvent) => {
          event.stopPropagation();
          onClick();
        }}
        sx={{
          all: 'unset',
          ...rowNoteTextSx,
          flexShrink: 0,
          marginLeft: joined ? `${WORD_SPACE - ROW_GAP}px` : 0,
          marginRight: `${endInset}px`,
          cursor: 'pointer',
          color: warning ? statusTextColor('warning') : 'primary.main',
          '&:hover, &:focus-visible': { textDecoration: 'underline' },
        }}
      >
        {children}
      </Box>
    </Tooltip>
  );
}

/** Whether a host's Rex server is there and known not to run: something its mark offers to start. */
function rexStopped(rex: RexListing): boolean {
  return recordHasServer(rex.record, 'rex') && !rex.record.running;
}

/** Whether the mark of a host's kept sessions is spelled out in words, which take the room of a row. */
export function rexHostMarkSpeaks(rex: RexListing): boolean {
  const { link } = rex;
  if (link.state === 'connecting') return false;
  if (link.state === 'live') return !link.problem && rexStopped(rex);
  return link.reason === 'login' || link.reason === 'unreachable';
}

/**
 * Beside a host whose Rex or tmux sessions are listed: nothing while they are read as
 * they are, and otherwise why they are not, with one click to do something
 * about it. A login that needs the person and a host that cannot be reached
 * say so in words; a host that is merely not connected keeps to a small mark,
 * since that is how every host starts before Muxus has looked at it.
 */
export const RexHostMark = memo(function RexHostMark({
  rex,
  terse = false,
  endInset = 0,
}: {
  rex: RexListing;
  /** The row says the rest in `RexHostNotes`, which a narrow row can do without. */
  terse?: boolean;
  /** Room to leave after a mark that is spelled out; see `MarkLink`. */
  endInset?: number;
}) {
  const { host, record, link } = rex;
  const ago = useReadAgo(record.seenAt);

  if (link.state === 'connecting') {
    return (
      <Tooltip title="Connecting… Click to stop." disableInteractive>
        <IconButton
          size="small"
          tabIndex={-1}
          aria-label={`Stop connecting to ${host.label}`}
          sx={{ p: 0.25, flexShrink: 0 }}
          onMouseDown={stop}
          onDoubleClick={stop}
          onClick={(event) => {
            event.stopPropagation();
            cancelRexConnect(host.key);
          }}
        >
          <CircularProgress size={11} thickness={5} sx={{ color: 'text.secondary' }} />
        </IconButton>
      </Tooltip>
    );
  }

  if (link.state === 'live') {
    if (link.problem) {
      return (
        <Tooltip title={link.problem} disableInteractive>
          <ErrorOutlineIcon
            aria-label={link.problem}
            sx={{ fontSize: 14, flexShrink: 0, color: statusTextColor('warning') }}
          />
        </Tooltip>
      );
    }
    if (rexStopped(rex)) {
      return (
        <MarkLink
          endInset={endInset}
          label={`Start the Rex server on ${host.label}`}
          tooltip="The Rex server is not running. Start it, as rex server start would."
          onClick={() => void rexAct(host, { kind: 'rex', action: 'start-server' })}
        >
          Start Rex
        </MarkLink>
      );
    }
    return null;
  }

  const kept = keptServersLabel(record);
  const read = `Its ${kept} sessions are shown as read ${ago}.`;
  if (link.reason === 'login') {
    return (
      <MarkLink
        endInset={endInset}
        label={`Sign in to ${host.label}`}
        tooltip={`Its login needs you, so Muxus does not connect in the background. ${read}`}
        onClick={() => void connectRexHost(host)}
      >
        Sign in
      </MarkLink>
    );
  }
  if (link.reason === 'unreachable') {
    const said = link.problem?.replace(/[.\s]+$/, '');
    return (
      <MarkLink
        endInset={endInset}
        warning
        joined={terse}
        label={`Try ${host.label} again`}
        tooltip={`${host.label} cannot be reached${said ? `: ${said}` : ''}. ${read} Muxus tries again by itself; click to try now.`}
        onClick={() => void connectRexHost(host)}
      >
        {terse ? 'retry' : 'Unreachable · retry'}
      </MarkLink>
    );
  }
  return (
    <Tooltip title={`Not connected. ${read} Click to connect.`} disableInteractive>
      <IconButton
        size="small"
        tabIndex={-1}
        aria-label={`Read the ${kept} sessions on ${host.label}`}
        sx={{ p: 0.125, flexShrink: 0 }}
        onMouseDown={stop}
        onDoubleClick={stop}
        onClick={(event) => {
          event.stopPropagation();
          void connectRexHost(host);
        }}
      >
        <LinkOffOutlinedIcon sx={{ fontSize: 14, color: 'text.disabled' }} />
      </IconButton>
    </Tooltip>
  );
});
