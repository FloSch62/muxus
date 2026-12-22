import { useState } from 'react';
import Accordion from '@mui/material/Accordion';
import AccordionDetails from '@mui/material/AccordionDetails';
import AccordionSummary from '@mui/material/AccordionSummary';
import Autocomplete from '@mui/material/Autocomplete';
import Box from '@mui/material/Box';
import Button from '@mui/material/Button';
import FormControlLabel from '@mui/material/FormControlLabel';
import Stack from '@mui/material/Stack';
import Switch from '@mui/material/Switch';
import TextField from '@mui/material/TextField';
import Typography from '@mui/material/Typography';
import AltRouteOutlinedIcon from '@mui/icons-material/AltRouteOutlined';
import DnsOutlinedIcon from '@mui/icons-material/DnsOutlined';
import ExpandMoreIcon from '@mui/icons-material/ExpandMore';
import KeyOutlinedIcon from '@mui/icons-material/KeyOutlined';
import PlayArrowRoundedIcon from '@mui/icons-material/PlayArrowRounded';
import TuneOutlinedIcon from '@mui/icons-material/TuneOutlined';
import { useMutation } from '@tanstack/react-query';
import type { ConfigForward, SshHostEntry, TunnelRecord, TunnelSshOptions } from '@muxus/shared';
import { saveTunnel } from '../api/tunnels.js';
import { useSshConfig, useSshKeys } from '../api/queries.js';
import { confirmDiscard } from '../state/dialogs.js';
import { showErrorToast } from '../state/toast.js';
import { portOk, type ForwardDraft } from '../forward-rule.js';
import { ForwardDialog } from './ForwardDialog.js';
import { ForwardRuleForm, PortField, useForwardRule } from './ForwardRuleForm.js';
import { AuthSection } from './host-editor/AuthSection.js';
import { draftChanged, hostDraftChanged } from './host-editor/draft-changes.js';
import { blankDraft, type HostDraft } from './host-editor/draft.js';
import { RouteSection } from './host-editor/RouteSection.js';
import { SYSTEM_OPENSSH_UNAVAILABLE, tunnelUsesSystemOpenSsh } from '../system-openssh.js';

export interface TunnelEditorState {
  /** Present when editing an existing tunnel. */
  tunnel?: TunnelRecord;
  /** Preselected SSH target for new tunnels. */
  prefillTarget?: string;
}

type ConnectionMode = 'host' | 'custom';

/** What the tunnel editor holds, for telling whether closing it loses something. */
export interface TunnelDraft {
  rule: ForwardDraft;
  name: string;
  mode: ConnectionMode;
  hostTarget: string;
  custom: HostDraft;
  autoStart: boolean;
  autoReconnect: boolean;
}

/** Of the two connections, only the one that is chosen counts. */
export function tunnelDraftChanged(draft: TunnelDraft, opened: TunnelDraft): boolean {
  const { custom, hostTarget, ...rest } = draft;
  const { custom: openedCustom, hostTarget: openedTarget, ...openedRest } = opened;
  if (draftChanged(rest, openedRest)) return true;
  return draft.mode === 'custom' ? hostDraftChanged(custom, openedCustom) : hostTarget.trim() !== openedTarget;
}

/** Create/edit a persistent tunnel and the SSH transport it should use. */
export function TunnelEditorDialog({
  state,
  onClose,
  onSaved,
}: {
  state: TunnelEditorState | null;
  onClose: () => void;
  onSaved: (record: TunnelRecord, start: boolean) => void;
}) {
  return state ? <TunnelEditorForm state={state} onClose={onClose} onSaved={onSaved} /> : null;
}

function TunnelEditorForm({
  state,
  onClose,
  onSaved,
}: {
  state: TunnelEditorState;
  onClose: () => void;
  onSaved: (record: TunnelRecord, start: boolean) => void;
}) {
  const editing = state.tunnel;
  const { content, fields, rule, reportErrors } = useForwardRule(editing);
  const [name, setName] = useState(editing?.name ?? '');
  const [mode, setMode] = useState<ConnectionMode>(editing?.sshOptions === undefined ? 'host' : 'custom');
  const { data: config } = useSshConfig();
  const { data: keys } = useSshKeys(mode === 'custom');
  const [hostTarget, setHostTarget] = useState(
    editing?.sshOptions === undefined ? (editing?.target ?? state.prefillTarget ?? '') : '',
  );
  const [custom, setCustomState] = useState<HostDraft>(() => customDraft(editing, state.prefillTarget));
  const [autoStart, setAutoStart] = useState(editing?.autoStart ?? false);
  const [autoReconnect, setAutoReconnect] = useState(editing?.autoReconnect ?? false);

  const aliases = (config?.hosts ?? []).flatMap((host) => host.aliases);
  const selectedHost = (config?.hosts ?? []).find((host) => host.aliases.includes(hostTarget.trim()));
  const hostNeedsSystemOpenSsh = tunnelUsesSystemOpenSsh({ target: hostTarget.trim() }, config?.hosts ?? []);
  const invalidHostname = /\s/.test(custom.aliasText.trim());
  const keyProblem = tunnelKeyProblem(custom);
  const jumpProblem = tunnelJumpProblem(custom);
  const connectionOk =
    mode === 'host'
      ? !!hostTarget.trim() && !hostNeedsSystemOpenSsh
      : !!custom.aliasText.trim() && !invalidHostname && (!custom.port || portOk(custom.port)) && !keyProblem && !jumpProblem;
  const draft: TunnelDraft = { rule: fields.draft, name, mode, hostTarget, custom, autoStart, autoReconnect };
  const [opened] = useState(draft);
  const cancel = async () => {
    if (save.isPending) return;
    if (tunnelDraftChanged(draft, opened) && !(await confirmDiscard('The tunnel has unsaved changes.'))) return;
    onClose();
  };
  const save = useMutation({
    mutationFn: ({ start, forward }: { start: boolean; forward: ConfigForward }) =>
      saveTunnel({
        id: editing?.id,
        name: name.trim() || undefined,
        target: mode === 'host' ? hostTarget.trim() : custom.aliasText.trim(),
        sshOptions: mode === 'custom' ? customSshOptions(custom) : undefined,
        ...forward,
        autoStart,
        autoReconnect,
      }).then((record) => ({ record, start })),
    onSuccess: ({ record, start }) => {
      onClose();
      onSaved(record, start);
    },
    onError: showErrorToast,
  });

  const patchCustom = (patch: Partial<HostDraft>) => setCustomState((draft) => ({ ...draft, ...patch }));

  const submit = (start: boolean) => {
    if (!connectionOk || !rule) return reportErrors();
    save.mutate({ start, forward: rule });
  };

  const missingHost = fields.showErrors && !hostTarget.trim();
  const missingHostname = fields.showErrors && !custom.aliasText.trim();

  return (
    <ForwardDialog
      title={editing ? 'Edit tunnel' : 'Add tunnel'}
      description="Saved locally. Runs without an open terminal."
      contentRef={content}
      onClose={() => void cancel()}
      actions={
        <>
          <Button
            variant="outlined"
            color="inherit"
            disabled={save.isPending}
            onClick={() => submit(false)}
            sx={{ borderColor: 'divider', px: { xs: 1, sm: 2 }, py: 0.75 }}
          >
            Save
          </Button>
          <Button
            variant="contained"
            disableElevation
            startIcon={<PlayArrowRoundedIcon />}
            disabled={save.isPending}
            onClick={() => submit(true)}
            sx={{ px: { xs: 1.25, sm: 2 }, py: 0.875, whiteSpace: 'nowrap' }}
          >
            {editing ? 'Save & restart' : 'Save & start'}
          </Button>
        </>
      }
    >
      <Stack spacing={2.5}>
        <Box
          sx={{
            display: 'grid',
            gridTemplateColumns: { xs: 'minmax(0, 1fr)', sm: 'minmax(0, 2fr) minmax(0, 3fr)' },
            gap: 2,
          }}
        >
          <Box>
            <Typography
              component="label"
              htmlFor="tunnel-name"
              variant="subtitle2"
              sx={{ ...fieldLabel, display: 'block' }}
            >
              Tunnel name
              <Box component="span" sx={{ color: 'text.secondary', fontWeight: 400, fontSize: 12 }}>
                {' '}
                (optional)
              </Box>
            </Typography>
            <TextField
              id="tunnel-name"
              placeholder="Production database"
              // oxlint-disable-next-line jsx-a11y/no-autofocus -- A new tunnel is filled in from the top.
              autoFocus={!editing}
              value={name}
              onChange={(event) => setName(event.target.value)}
              slotProps={{ htmlInput: { maxLength: 200 } }}
              fullWidth
            />
          </Box>

          <Box sx={{ minWidth: 0 }}>
            <Stack direction="row" sx={{ alignItems: 'center', justifyContent: 'space-between', ...fieldLabel }}>
              <Typography component="label" id="tunnel-host-label" htmlFor="tunnel-host" variant="subtitle2">
                {mode === 'host' ? 'SSH host' : 'SSH hostname'}
              </Typography>
              <Button
                startIcon={mode === 'host' ? <TuneOutlinedIcon /> : <DnsOutlinedIcon />}
                onClick={() => setMode(mode === 'host' ? 'custom' : 'host')}
                sx={{ fontSize: 12, mr: -0.5, '& .MuiButton-startIcon': { mr: 0.5 } }}
              >
                {mode === 'host' ? 'Custom SSH' : 'Configured host'}
              </Button>
            </Stack>
            {mode === 'host' ? (
              <>
                <Autocomplete
                  id="tunnel-host"
                  freeSolo
                  forcePopupIcon
                  options={aliases}
                  getOptionDisabled={(alias) => tunnelUsesSystemOpenSsh({ target: alias }, config?.hosts ?? [])}
                  inputValue={hostTarget}
                  onInputChange={(_event, value) => setHostTarget(value)}
                  renderInput={(params) => (
                    <TextField
                      {...params}
                      placeholder="Select a host or type an address"
                      error={hostNeedsSystemOpenSsh || missingHost}
                      helperText={
                        hostNeedsSystemOpenSsh
                          ? `${SYSTEM_OPENSSH_UNAVAILABLE}. Use this host’s forwarding settings.`
                          : missingHost
                            ? 'Choose or enter an SSH host'
                            : undefined
                      }
                    />
                  )}
                />
                {!missingHost &&
                  !hostNeedsSystemOpenSsh &&
                  (selectedHost ? (
                    <HostSummary host={selectedHost} />
                  ) : (
                    <Typography sx={{ mt: 0.75, fontSize: 12, color: 'text.secondary' }}>
                      Uses keys and jump hosts from your SSH config.
                    </Typography>
                  ))}
              </>
            ) : (
              <TextField
                id="tunnel-host"
                placeholder="Hostname or IP address"
                value={custom.aliasText}
                onChange={(event) => patchCustom({ aliasText: event.target.value })}
                fullWidth
                error={missingHostname || invalidHostname}
                helperText={
                  invalidHostname
                    ? 'Remove spaces from the hostname'
                    : missingHostname
                      ? 'Enter a hostname'
                      : undefined
                }
              />
            )}
          </Box>
        </Box>

        {mode === 'custom' && (
          <Stack spacing={1.5}>
            <Box sx={{ display: 'grid', gridTemplateColumns: 'minmax(0, 1fr) 100px', gap: 1.5 }}>
              <TextField
                label="User"
                placeholder="Current user"
                value={custom.user}
                onChange={(event) => patchCustom({ user: event.target.value })}
                slotProps={{ inputLabel: { shrink: true } }}
              />
              <PortField
                label="SSH port"
                placeholder="22"
                value={custom.port}
                onChange={(port) => patchCustom({ port })}
              />
            </Box>
            <ProfileAccordion
              icon={<KeyOutlinedIcon fontSize="small" />}
              title="Authentication"
              summary={keyProblem ?? authSummary(custom)}
              invalid={!!keyProblem}
            >
              <AuthSection draft={custom} set={patchCustom} keys={keys} />
              <Typography variant="caption" color="textSecondary" sx={{ display: 'block', mt: 1.5 }}>
                When the tunnel starts, you can save your SSH password in the vault. Passphrases and 2FA codes are
                never saved.
              </Typography>
            </ProfileAccordion>
            <ProfileAccordion
              icon={<AltRouteOutlinedIcon fontSize="small" />}
              title="Jump hosts"
              summary={
                jumpProblem ?? (custom.routeMode === 'jump' ? `${custom.proxyJump.length} configured` : 'Direct connection')
              }
              invalid={!!jumpProblem}
            >
              <RouteSection draft={custom} set={patchCustom} config={config} tunnel />
            </ProfileAccordion>
          </Stack>
        )}

        <ForwardRuleForm {...fields} server={(mode === 'host' ? hostTarget : custom.aliasText).trim()} />

        <Box>
          <Stack direction="row" sx={{ flexWrap: 'wrap', rowGap: 1, columnGap: 4 }}>
            <FormControlLabel
              sx={{ m: 0, gap: 0.75 }}
              control={
                <Switch size="small" checked={autoStart} onChange={(event) => setAutoStart(event.target.checked)} />
              }
              label={<Typography variant="body2">Start when Muxus starts</Typography>}
            />
            <FormControlLabel
              sx={{ m: 0, gap: 0.75 }}
              control={
                <Switch
                  size="small"
                  checked={autoReconnect}
                  onChange={(event) => setAutoReconnect(event.target.checked)}
                />
              }
              label={<Typography variant="body2">Reconnect automatically</Typography>}
            />
          </Stack>
          {(autoStart || autoReconnect) && (
            <Typography variant="body2" color="textSecondary" sx={{ mt: 1 }}>
              Start the tunnel manually if sign-in requires a passphrase, 2FA or host key confirmation.
            </Typography>
          )}
        </Box>
      </Stack>
    </ForwardDialog>
  );
}

const fieldLabel = { height: 24, lineHeight: '24px', mb: 0.75 };

export function customDraft(tunnel: TunnelRecord | undefined, prefillTarget: string | undefined): HostDraft {
  const options = tunnel?.sshOptions;
  const draft = blankDraft(options === undefined ? (prefillTarget ?? tunnel?.target ?? '') : tunnel?.target);
  if (options === undefined) return draft;
  return {
    ...draft,
    aliasText: tunnel?.target ?? '',
    user: options.user ?? '',
    port: options.port?.toString() ?? '',
    authMode: options.passwordOnly ? 'password' : options.identityFiles?.length ? 'key' : 'default',
    identityFiles: options.identityFiles ?? [],
    identitiesOnly: options.identitiesOnly ?? false,
    forwardAgent: options.forwardAgent ?? false,
    routeMode: options.proxyJump?.length ? 'jump' : 'direct',
    proxyJump: options.proxyJump ?? [],
  };
}

/** What keeps the chosen key files from being saved with the tunnel. */
export function tunnelKeyProblem(draft: HostDraft): string | undefined {
  if (draft.authMode !== 'key') return undefined;
  if (draft.pendingKey.trim()) return 'Add or clear the key file you typed';
  return draft.identityFiles.some((file) => file.trim()) ? undefined : 'Select a key file';
}

/** What keeps the chosen jump hosts from being saved with the tunnel. */
export function tunnelJumpProblem({ routeMode, pendingJump, proxyJump }: HostDraft): string | undefined {
  if (routeMode !== 'jump') return undefined;
  if (pendingJump.trim()) return 'Add or clear the jump host you typed';
  return proxyJump.length ? undefined : 'Add a jump host';
}

export function customSshOptions(draft: HostDraft): TunnelSshOptions {
  const value = (text: string) => text.trim() || undefined;
  return {
    user: value(draft.user),
    port: draft.port ? Number(draft.port) : undefined,
    identityFiles:
      draft.authMode === 'key' ? draft.identityFiles.map((file) => file.trim()).filter(Boolean) : undefined,
    identitiesOnly: draft.authMode === 'key' && draft.identitiesOnly ? true : undefined,
    forwardAgent: draft.forwardAgent ? true : undefined,
    proxyJump: draft.routeMode === 'jump' && draft.proxyJump.length ? draft.proxyJump : undefined,
    passwordOnly: draft.authMode === 'password' ? true : undefined,
  };
}

function authSummary(draft: HostDraft): string {
  if (draft.authMode === 'password') return 'Password / interactive';
  if (draft.authMode === 'key') {
    const count = draft.identityFiles.length;
    return `${count} key file${count === 1 ? '' : 's'}`;
  }
  return 'Agent & default keys';
}

function HostSummary({ host }: { host: SshHostEntry }) {
  const resolved = host.resolved;
  const auth = resolved.passwordOnly
    ? 'Password'
    : resolved.identityFiles.length
      ? `${resolved.identityFiles.length} key${resolved.identityFiles.length === 1 ? '' : 's'}`
      : 'Agent & default keys';
  const address = `${resolved.user ? `${resolved.user}@` : ''}${resolved.hostname}:${resolved.port}`;
  const hops = resolved.proxyJump.length;
  return (
    <Typography
      title="Linked to your SSH configuration"
      sx={{ mt: 0.75, color: 'text.secondary', fontSize: 12, overflowWrap: 'anywhere' }}
    >
      <Box component="span" sx={{ fontFamily: '"JetBrains Mono", monospace', fontSize: 11.5 }}>
        {address}
      </Box>
      &ensp;·&ensp;{auth}
      {hops > 0 && (
        <>
          &ensp;·&ensp;{hops} jump{hops === 1 ? '' : 's'}
        </>
      )}
    </Typography>
  );
}

function ProfileAccordion({
  icon,
  title,
  summary,
  invalid,
  children,
}: {
  icon: React.ReactNode;
  title: string;
  summary: string;
  invalid?: boolean;
  children: React.ReactNode;
}) {
  return (
    <Accordion
      disableGutters
      variant="outlined"
      sx={{
        '&:before': { display: 'none' },
        borderRadius: '8px !important',
        overflow: 'hidden',
      }}
    >
      <AccordionSummary
        aria-invalid={invalid}
        expandIcon={<ExpandMoreIcon />}
        sx={{ minHeight: 44, '& .MuiAccordionSummary-content': { my: 0.75 } }}
      >
        <Stack direction="row" spacing={1} sx={{ alignItems: 'center', minWidth: 0 }}>
          <Box sx={{ color: 'text.secondary', display: 'flex' }}>{icon}</Box>
          <Typography variant="body2" sx={{ fontWeight: 600 }}>
            {title}
          </Typography>
          <Typography variant="caption" color={invalid ? 'error' : 'textSecondary'} noWrap>
            · {summary}
          </Typography>
        </Stack>
      </AccordionSummary>
      <AccordionDetails sx={{ pt: 0.5 }}>{children}</AccordionDetails>
    </Accordion>
  );
}
