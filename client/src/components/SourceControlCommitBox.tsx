import { useRef, useState, type KeyboardEvent, type MouseEvent } from 'react';
import Box from '@mui/material/Box';
import Button from '@mui/material/Button';
import ButtonGroup from '@mui/material/ButtonGroup';
import TextField from '@mui/material/TextField';
import Tooltip from '@mui/material/Tooltip';
import ArrowDropDownIcon from '@mui/icons-material/ArrowDropDown';
import CheckIcon from '@mui/icons-material/Check';
import CloudDownloadOutlinedIcon from '@mui/icons-material/CloudDownloadOutlined';
import CloudUploadOutlinedIcon from '@mui/icons-material/CloudUploadOutlined';
import SyncIcon from '@mui/icons-material/Sync';
import type { GitRepository, SourceControlAction } from '@muxus/shared';
import { HOTKEY_MOD_LABEL } from '../platform.js';
import { commitPlan, syncPlan } from '../source-control.js';
import { useSourceControlActivity, type PanelMenuItem } from './source-control-actions.js';
import { indentPx } from './sidebar/tree-row-style.js';

export interface CommitOptions {
  all: boolean;
  amend?: boolean;
  push?: boolean;
}

/** The commit message and the button that commits it, as an editor's source control has them. */
export function CommitBox({
  repo,
  depth,
  messageKey,
  busy,
  remote,
  onCommit,
  onAction,
  onMenu,
}: {
  repo: GitRepository;
  depth: number;
  /** Where the half-written message is kept. */
  messageKey: string;
  /** An action is running on the repository. */
  busy: boolean;
  /** The remote a new branch is published to. */
  remote: string | undefined;
  onCommit: (options: CommitOptions) => void;
  onAction: (action: SourceControlAction) => void;
  onMenu: (event: MouseEvent, items: PanelMenuItem[]) => void;
}) {
  const message = useSourceControlActivity((state) => state.messages[messageKey] ?? '');
  const setMessage = useSourceControlActivity((state) => state.setMessage);
  const input = useRef<HTMLTextAreaElement>(null);
  // Set by a commit asked for without a message; typing clears it.
  const [asked, setAsked] = useState(false);
  const plan = commitPlan(repo, message);
  const ownMessage = repo.operation === 'merge' || repo.operation === 'cherry-pick' || repo.operation === 'revert';
  const staged = repo.changes.some((change) => change.area === 'staged');
  const changed = repo.changes.some((change) => change.area !== 'conflict');
  const empty = message.trim() === '';
  const canPush = !!repo.head.branch && (!!repo.head.upstream || !!remote);
  const placeholder = ownMessage
    ? `Message (empty keeps the ${repo.operation} message)`
    : `Message (${HOTKEY_MOD_LABEL}Enter to commit${repo.head.branch ? ` on ${repo.head.branch}` : ''})`;

  const commit = (options: CommitOptions) => {
    if (busy) return;
    // Amending keeps the message there is; anything else needs one.
    if (empty && !ownMessage && !options.amend) {
      setAsked(true);
      input.current?.focus();
      return;
    }
    onCommit(options);
  };
  const onKeyDown = (event: KeyboardEvent) => {
    if (event.key !== 'Enter' || !(event.ctrlKey || event.metaKey)) return;
    event.preventDefault();
    event.stopPropagation();
    if (!plan.disabled) commit({ all: plan.all });
  };
  const menu = (event: MouseEvent) =>
    onMenu(event, [
      {
        label: 'Commit staged',
        run: () => commit({ all: false }),
        disabled: busy || !staged,
      },
      {
        label: 'Commit all',
        run: () => commit({ all: true }),
        disabled: busy || !changed || plan.disabled,
      },
      {
        label: repo.head.upstream ? 'Commit and push' : 'Commit and publish',
        run: () => commit({ all: plan.all, push: true }),
        disabled: busy || plan.disabled || !canPush,
      },
      {
        label: 'Amend last commit',
        divider: true,
        run: () => commit({ all: false, amend: true }),
        disabled: busy || !repo.head.oid,
      },
      {
        label: 'Undo last commit',
        run: () => onAction({ kind: 'undo-commit' }),
        disabled: busy || repo.commits.length < 2,
      },
    ]);

  return (
    <Box component="li" sx={{ listStyle: 'none', pl: `${indentPx(depth)}px`, pr: 1, pt: 0.5, pb: 0.75 }}>
      <TextField
        multiline
        fullWidth
        size="small"
        minRows={1}
        maxRows={10}
        value={message}
        placeholder={placeholder}
        inputRef={input}
        error={asked && empty}
        helperText={asked && empty ? 'Write a message for the commit.' : undefined}
        onChange={(event) => {
          setAsked(false);
          setMessage(messageKey, event.target.value);
        }}
        onKeyDown={onKeyDown}
        slotProps={{ htmlInput: { 'aria-label': 'Commit message', spellCheck: true } }}
        sx={{
          '& .MuiInputBase-root': { fontSize: 13, lineHeight: 1.45, py: 0.75, px: 1 },
          '& .MuiFormHelperText-root': { mx: 0.25, mt: 0.5 },
        }}
      />
      <Tooltip title={plan.hint} placement="bottom" enterDelay={500} disableInteractive>
        <ButtonGroup variant="contained" disableElevation size="small" fullWidth sx={{ mt: 0.75 }}>
          <Button
            startIcon={<CheckIcon />}
            disabled={busy || plan.disabled}
            onClick={() => commit({ all: plan.all })}
            sx={{ textTransform: 'none', fontWeight: 500 }}
          >
            {plan.label}
          </Button>
          <Button
            aria-label="More commit actions"
            onClick={menu}
            sx={{ flex: '0 0 30px', minWidth: 30, px: 0 }}
          >
            <ArrowDropDownIcon fontSize="small" />
          </Button>
        </ButtonGroup>
      </Tooltip>
    </Box>
  );
}

/** A clean repository's one button: publish its branch, or bring it and its upstream together. */
export function SyncButton({
  repo,
  depth,
  busy,
  remote,
  onAction,
}: {
  repo: GitRepository;
  depth: number;
  busy: boolean;
  remote: string | undefined;
  onAction: (action: SourceControlAction) => void;
}) {
  const plan = syncPlan(repo, remote);
  if (!plan) return null;
  return (
    <Box component="li" sx={{ listStyle: 'none', pl: `${indentPx(depth)}px`, pr: 1, pt: 0.5, pb: 0.75 }}>
      <Tooltip title={plan.hint} placement="bottom" enterDelay={500} disableInteractive>
        <span>
          <Button
            variant="contained"
            disableElevation
            size="small"
            fullWidth
            startIcon={
              plan.action.kind === 'push' ? (
                <CloudUploadOutlinedIcon />
              ) : plan.action.kind === 'pull' ? (
                <CloudDownloadOutlinedIcon />
              ) : (
                <SyncIcon />
              )
            }
            disabled={busy}
            onClick={() => onAction(plan.action)}
            sx={{ textTransform: 'none', fontWeight: 500 }}
          >
            {plan.label}
          </Button>
        </span>
      </Tooltip>
    </Box>
  );
}
