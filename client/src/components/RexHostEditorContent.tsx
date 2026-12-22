import { useEffect, useMemo, useRef, useState } from 'react';
import Alert from '@mui/material/Alert';
import Autocomplete from '@mui/material/Autocomplete';
import Stack from '@mui/material/Stack';
import TextField from '@mui/material/TextField';
import Typography from '@mui/material/Typography';
import TerminalOutlinedIcon from '@mui/icons-material/TerminalOutlined';
import { environmentHostForManaged, LOCAL_ENVIRONMENT_HOST } from '../environments.js';
import { addRexHost, cancelRexConnect, typedRexHost } from '../rex-sessions.js';
import type { EnvironmentHost } from '../state/environments.js';
import { recordListed, useRexHostsStore } from '../state/rex-hosts.js';
import type { HostEditorState } from '../state/ui.js';
import { useUiStore } from '../state/ui.js';
import { EditorShell, type EditorSectionDef } from './host-editor/EditorShell.js';
import { useAllManagedHosts } from './sidebar/useAllManagedHosts.js';

type EditorState = Exclude<HostEditorState, false>;
type Section = 'general';

interface Choice {
  host: EnvironmentHost;
  /** What tells two hosts of one name apart, or says what the choice is. */
  detail?: string;
}

const SECTIONS: EditorSectionDef<Section>[] = [
  { value: 'general', label: 'General', icon: <TerminalOutlinedIcon fontSize="small" /> },
];

/**
 * Add the sessions Rex or tmux keeps on a host to the sidebar, in the same
 * shell as every other kind of host. Neither is a host of its own: they run
 * on this computer or on a host reached over SSH, so the form asks for that
 * host and nothing else. Muxus connects, reads what is there, and lists its
 * sessions.
 */
export function RexHostEditorContent({
  state,
  typed,
  setTyped,
  onCancel,
}: {
  state: EditorState;
  /** What is in the host field; kept by the dialog across a change of connection type. */
  typed: string;
  setTyped: (text: string) => void;
  onCancel: () => void;
}) {
  const setState = useUiStore((s) => s.setHostEditor);
  const managed = useAllManagedHosts();
  const listed = useRexHostsStore((store) => store.hosts);
  const [value, setValue] = useState<Choice | string | null>(null);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | undefined>();

  const choices = useMemo<Choice[]>(() => {
    const hosts: Choice[] = [{ host: LOCAL_ENVIRONMENT_HOST, detail: 'What Rex or tmux keeps running on this machine' }];
    for (const entry of managed) {
      const host = environmentHostForManaged(entry);
      // A host that goes through the system's ssh gives Muxus no way to the Rex socket, or to a tmux client.
      if (!host || host.systemOpenSsh) continue;
      hosts.push({ host, detail: host.profile?.target !== host.label ? host.profile?.target : undefined });
    }
    // Hosts whose sessions are in the sidebar already have nothing to add.
    return hosts.filter(({ host }) => !recordListed(listed[host.key]));
  }, [listed, managed]);

  const chosen: EnvironmentHost | undefined =
    value && typeof value !== 'string'
      ? value.host
      : (choices.find(({ host }) => host.label === typed.trim())?.host ?? typedRexHost(typed));

  // Closing the dialog gives up on a connection it is still waiting for.
  const connecting = useRef<string | undefined>(undefined);
  useEffect(
    () => () => {
      if (connecting.current) cancelRexConnect(connecting.current);
    },
    [],
  );

  const add = async (host: EnvironmentHost | undefined = chosen) => {
    if (!host || busy) return;
    setBusy(true);
    setProblem(undefined);
    connecting.current = host.key;
    const result = await addRexHost(host);
    // Gone in the meantime: nothing left to show the result in.
    if (connecting.current !== host.key) return;
    connecting.current = undefined;
    setBusy(false);
    if (result.added) setState(false);
    else if (result.problem) setProblem(result.problem);
  };

  return (
    <EditorShell
      title="Add host"
      storage="Sessions stay on their host; Muxus lists them in the sidebar"
      typeKind={state.mode === 'new' ? 'rex' : undefined}
      onTypeChange={
        state.mode === 'new'
          ? (next) => {
              connecting.current = undefined;
              if (chosen && busy) cancelRexConnect(chosen.key);
              setState({ ...state, kind: next });
            }
          : undefined
      }
      sections={SECTIONS}
      section="general"
      onSection={() => undefined}
      problem={problem ? null : typed.trim() && !chosen ? 'This is not a host or a destination like user@host.' : null}
      loading={busy ? `Connecting to ${chosen?.label ?? 'the host'}…` : !chosen ? 'Name the host the sessions run on.' : null}
      busy={busy}
      onClose={onCancel}
      onSave={() => void add()}
      saveLabel="Add"
      connectAction={false}
    >
      <Stack spacing={2}>
        <Typography variant="body2" color="textSecondary">
          Rex and tmux keep terminals running on a host, whether or not anything is connected to it. Name the host,
          and its sessions are listed in the sidebar and open from there like local ones.
        </Typography>
        <Autocomplete<Choice, false, false, true>
          freeSolo
          autoHighlight
          openOnFocus
          disabled={busy}
          options={choices}
          value={value}
          inputValue={typed}
          getOptionLabel={(option) => (typeof option === 'string' ? option : option.host.label)}
          isOptionEqualToValue={(option, selected) => typeof selected !== 'string' && option.host.key === selected.host.key}
          onChange={(_event, next) => {
            setValue(next);
            setProblem(undefined);
            // Enter on a suggestion picks it; Enter on a typed destination adds it.
            if (typeof next === 'string') {
              void add(choices.find(({ host }) => host.label === next.trim())?.host ?? typedRexHost(next));
            }
          }}
          onInputChange={(_event, text) => {
            setTyped(text);
            setProblem(undefined);
          }}
          renderOption={({ key, ...props }, option) => (
            <li key={key} {...props}>
              <Stack sx={{ minWidth: 0 }}>
                <Typography variant="body2" noWrap>
                  {option.host.label}
                </Typography>
                {option.detail ? (
                  <Typography variant="caption" color="textSecondary" noWrap>
                    {option.detail}
                  </Typography>
                ) : null}
              </Stack>
            </li>
          )}
          renderInput={(params) => (
            <TextField
              {...params}
              required
              // oxlint-disable-next-line jsx-a11y/no-autofocus -- The form has nothing else to fill in.
              autoFocus
              label="Host"
              placeholder="This computer, a host, or user@host"
              helperText="This computer, an SSH host of the sidebar, or a destination typed as for ssh. A host that needs its own key, port or jump host is added as an SSH host first."
            />
          )}
        />
        {problem ? <Alert severity="warning">{problem}</Alert> : null}
      </Stack>
    </EditorShell>
  );
}
