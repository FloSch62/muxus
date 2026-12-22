import Autocomplete from '@mui/material/Autocomplete';
import Box from '@mui/material/Box';
import Button from '@mui/material/Button';
import Chip from '@mui/material/Chip';
import Divider from '@mui/material/Divider';
import FormControlLabel from '@mui/material/FormControlLabel';
import IconButton from '@mui/material/IconButton';
import MenuItem from '@mui/material/MenuItem';
import Radio from '@mui/material/Radio';
import RadioGroup from '@mui/material/RadioGroup';
import Stack from '@mui/material/Stack';
import Switch from '@mui/material/Switch';
import TextField from '@mui/material/TextField';
import Tooltip from '@mui/material/Tooltip';
import Typography from '@mui/material/Typography';
import CheckCircleOutlinedIcon from '@mui/icons-material/CheckCircleOutlined';
import AddIcon from '@mui/icons-material/Add';
import DeleteOutlineIcon from '@mui/icons-material/DeleteOutlined';
import FolderOpenOutlinedIcon from '@mui/icons-material/FolderOpenOutlined';
import KeyOutlinedIcon from '@mui/icons-material/KeyOutlined';
import LockOutlinedIcon from '@mui/icons-material/LockOutlined';
import VerifiedUserOutlinedIcon from '@mui/icons-material/VerifiedUserOutlined';
import type { SshKeysResponse } from '@muxus/shared';
import { PasswordEntryField } from '../password-managers/PasswordEntryField.js';
import {
  authChoice,
  keyFilesCaption,
  keyModeHelp,
  type HostDraft,
  type IdentityAgentMode,
  type StrictHostKeyCheckingMode,
} from './draft.js';

/**
 * How to authenticate: OpenSSH default order (agent, then id_* keys), a
 * specific IdentityFile picked from the keys found in ~/.ssh, or password.
 * The picker badges keys that are loaded in the agent or passphrase-protected.
 */
export function AuthSection({
  draft,
  set,
  keys,
  passwordEntry = false,
}: {
  draft: HostDraft;
  set: (patch: Partial<HostDraft>) => void;
  keys: SshKeysResponse | undefined;
  /** Offer to log in with a password-manager entry; only saved hosts keep one. */
  passwordEntry?: boolean;
}) {
  const { pendingCertificate } = draft;
  const addCertificate = () => {
    const file = pendingCertificate.trim();
    if (!file) return;
    const known = draft.certificateFiles.includes(file);
    set({
      ...(known ? {} : authChoice({ certificateFiles: [...draft.certificateFiles, file] })),
      pendingCertificate: '',
    });
  };

  return (
    <Stack spacing={2}>
      <RadioGroup value={draft.authMode} onChange={(e) => set(authChoice({ authMode: e.target.value as HostDraft['authMode'] }))}>
        <FormControlLabel
          value="default"
          control={<Radio size="small" />}
          label={
            <Labeled title="Agent & default keys" sub="OpenSSH order: SSH agent first, then ~/.ssh/id_* files" />
          }
        />
        <FormControlLabel
          value="key"
          control={<Radio size="small" />}
          label={<Labeled title="Specific key file" sub={keyModeHelp(draft)} />}
        />
        <FormControlLabel
          value="password"
          control={<Radio size="small" />}
          label={<Labeled title="Password / interactive" sub="Skips public keys (PubkeyAuthentication no); you are prompted on connect" />}
        />
      </RadioGroup>

      {draft.authMode === 'key' && (
        <Stack spacing={1} sx={{ pl: 1, borderLeft: 2, borderColor: 'divider' }}>
          <KeyFilesField draft={draft} set={set} keys={keys} />
          <Stack spacing={1} sx={{ pt: 1 }}>
            <Box>
              <Typography variant="body2">User certificates</Typography>
              <Typography variant="caption" color="textSecondary">
                {draft.storage === 'openssh'
                  ? 'Writes CertificateFile. '
                  : 'Each saved certificate is used with this Muxus connection. '}
                Each certificate is matched to its private key above.
              </Typography>
            </Box>
            {draft.certificateFiles.map((file, i) => (
              <Stack key={`${file}-${i}`} direction="row" spacing={1} sx={{ alignItems: 'center' }}>
                <VerifiedUserOutlinedIcon sx={{ fontSize: 16, color: 'text.secondary' }} />
                <Typography sx={{ flex: 1, fontFamily: '"JetBrains Mono", monospace', fontSize: 12, overflowWrap: 'anywhere' }}>
                  {file}
                </Typography>
                <IconButton
                  size="small"
                  aria-label={`Remove certificate ${file}`}
                  onClick={() => set(authChoice({ certificateFiles: draft.certificateFiles.filter((_, j) => j !== i) }))}
                >
                  <DeleteOutlineIcon fontSize="small" />
                </IconButton>
              </Stack>
            ))}
            <Stack direction="row" spacing={1} sx={{ alignItems: 'flex-start' }}>
              <TextField
                fullWidth
                label="Add certificate"
                placeholder="~/.ssh/id_ed25519-cert.pub"
                value={pendingCertificate}
                onChange={(e) => set({ pendingCertificate: e.target.value })}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    addCertificate();
                  }
                }}
              />
              <IconButton
                aria-label="Add certificate"
                disabled={!pendingCertificate.trim()}
                onClick={addCertificate}
                sx={{ mt: 0.5 }}
              >
                <AddIcon />
              </IconButton>
            </Stack>
          </Stack>
          <Typography variant="caption" color="textSecondary">
            {keyFilesCaption(draft)}
          </Typography>
        </Stack>
      )}

      {passwordEntry ? (
        <>
          <Divider />
          <Stack spacing={1.5}>
            <Box>
              <Typography variant="subtitle2">Password from a password manager</Typography>
              <Typography variant="caption" color="textSecondary">
                When this host asks for a password, Muxus reads it from the entry you choose
                instead of prompting. Keys and the agent are still tried first unless you picked
                password login above.
              </Typography>
            </Box>
            <HostPasswordEntry draft={draft} set={set} />
          </Stack>
        </>
      ) : null}

      <Divider />

      <Stack spacing={1.5}>
        <Box>
          <Typography variant="subtitle2">SSH agent</Typography>
          <Typography variant="caption" color="textSecondary">
            {draft.authMode === 'key' && draft.identitiesOnly
              ? 'Specific-key login does not use the agent. This source is still available for forwarding.'
              : 'Choose which local agent supplies keys for this host.'}
          </Typography>
        </Box>
        <TextField
          select
          label="Agent source"
          value={draft.identityAgentMode}
          onChange={(e) => {
            const identityAgentMode = e.target.value as IdentityAgentMode;
            set({
              identityAgentMode,
              ...(identityAgentMode === 'none' ? { forwardAgent: false } : {}),
            });
          }}
          helperText={agentSourceHelp(draft.identityAgentMode, draft.storage === 'openssh')}
          fullWidth
        >
          <MenuItem value="default">
            {draft.storage === 'openssh' ? 'Use SSH configuration' : 'Default environment agent'}
          </MenuItem>
          <MenuItem value="environment">SSH_AUTH_SOCK environment agent</MenuItem>
          <MenuItem value="custom">Custom socket or environment variable</MenuItem>
          <MenuItem value="none">Do not use an agent</MenuItem>
        </TextField>
        {draft.identityAgentMode === 'custom' ? (
          <TextField
            label="Agent socket"
            value={draft.identityAgent}
            onChange={(e) => set({ identityAgent: e.target.value })}
            placeholder="~/.1password/agent.sock or ${CUSTOM_SOCK}"
            helperText="Accepts a socket path, $VAR, or ${VAR}."
            fullWidth
          />
        ) : null}
        <FormControlLabel
          control={
            <Switch
              size="small"
              checked={draft.forwardAgent}
              disabled={draft.identityAgentMode === 'none'}
              onChange={(e) => set({ forwardAgent: e.target.checked })}
            />
          }
          label={<Labeled title="Forward agent" sub="Lets the remote host use your selected local SSH agent" />}
        />

        <Typography variant="caption" color="textSecondary">
          {agentDetectionStatus(draft, keys)}
        </Typography>
      </Stack>

      <Divider />

      <Stack spacing={1.5}>
        <Box>
          <Typography variant="subtitle2">Host-key security</Typography>
          <Typography variant="caption" color="textSecondary">
            Control what happens when a server has not been seen before.
          </Typography>
        </Box>
        <TextField
          select
          label="Host verification"
          value={draft.strictHostKeyChecking}
          onChange={(e) =>
            set({
              strictHostKeyChecking: e.target.value as StrictHostKeyCheckingMode,
            })
          }
          helperText={hostVerificationHelp(
            draft.strictHostKeyChecking,
            draft.storage === 'openssh',
          )}
          fullWidth
        >
          <MenuItem value="inherit">
            {draft.storage === 'openssh' ? 'Use SSH configuration' : 'Ask before trusting'}
          </MenuItem>
          {draft.storage === 'openssh' ? (
            <MenuItem value="ask">Ask before trusting a new host</MenuItem>
          ) : null}
          <MenuItem value="accept-new">Trust new hosts automatically</MenuItem>
          <MenuItem value="yes">Require a saved host key</MenuItem>
          <MenuItem value="no">Disable strict checking (no)</MenuItem>
        </TextField>
      </Stack>
    </Stack>
  );
}

/** The key files a host offers, and the field that adds one: from ~/.ssh, a typed path or a file dialog. */
export function KeyFilesField({
  draft,
  set,
  keys,
}: {
  draft: HostDraft;
  set: (patch: Partial<HostDraft>) => void;
  keys: SshKeysResponse | undefined;
}) {
  const { pendingKey } = draft;
  const available = (keys?.keys ?? []).filter((k) => !draft.identityFiles.includes(k.path) && !draft.identityFiles.includes(`~/.ssh/${k.name}`));

  const addKey = (value: string) => {
    const file = value.trim();
    if (!file) return;
    const known = draft.identityFiles.includes(file);
    set({ ...(known ? {} : authChoice({ identityFiles: [...draft.identityFiles, file] })), pendingKey: '' });
  };

  const keyMeta = (file: string) => keys?.keys.find((k) => k.path === file || `~/.ssh/${k.name}` === file || k.name === file.split(/[\\/]/).pop());

  return (
    <>
      {draft.identityFiles.map((file, i) => {
        const meta = keyMeta(file);
        return (
          <Stack key={`${file}-${i}`} direction="row" spacing={1} sx={{ alignItems: 'center' }}>
            <KeyOutlinedIcon sx={{ fontSize: 16, color: 'text.secondary' }} />
            <Typography sx={{ flex: 1, fontFamily: '"JetBrains Mono", monospace', fontSize: 12, overflowWrap: 'anywhere' }}>{file}</Typography>
            {meta?.inAgent && (
              <Tooltip title="Loaded in the SSH agent">
                <Chip size="small" icon={<CheckCircleOutlinedIcon />} label="agent" color="success" variant="outlined" sx={{ height: 20 }} />
              </Tooltip>
            )}
            {meta?.encrypted && (
              <Tooltip title="Passphrase-protected — you may be prompted on connect">
                <LockOutlinedIcon sx={{ fontSize: 14, color: 'text.disabled' }} />
              </Tooltip>
            )}
            <IconButton size="small" aria-label={`Remove ${file}`} onClick={() => set(authChoice({ identityFiles: draft.identityFiles.filter((_, j) => j !== i) }))}>
              <DeleteOutlineIcon fontSize="small" />
            </IconButton>
          </Stack>
        );
      })}
      <Autocomplete
        freeSolo
        // Holds no value, so MUI never writes the added key back into the input.
        value={null}
        options={available}
        getOptionLabel={(o) => (typeof o === 'string' ? o : o.path)}
        inputValue={pendingKey}
        onInputChange={(_e, v) => set({ pendingKey: v })}
        onChange={(_e, v) => {
          if (v) addKey(typeof v === 'string' ? v : v.path);
        }}
        renderOption={(props, o) => (
          <Box component="li" {...props} key={o.path}>
            <Stack direction="row" spacing={1} sx={{ alignItems: 'center', width: '100%' }}>
              <KeyOutlinedIcon sx={{ fontSize: 16, color: 'text.secondary' }} />
              <Box sx={{ flex: 1, minWidth: 0 }}>
                <Typography variant="body2">{o.name}</Typography>
                <Typography variant="caption" color="textSecondary" sx={{ display: 'block', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                  {[o.type, o.comment].filter(Boolean).join(' · ') || o.path}
                </Typography>
              </Box>
              {o.inAgent && <Chip size="small" label="agent" color="success" variant="outlined" sx={{ height: 18 }} />}
              {o.encrypted && <LockOutlinedIcon sx={{ fontSize: 14, color: 'text.disabled' }} />}
            </Stack>
          </Box>
        )}
        renderInput={(params) => (
          <TextField
            {...params}
            label="Add key"
            placeholder="pick from ~/.ssh or type a path"
            onKeyDown={(e) => {
              if (e.key === 'Enter' && pendingKey.trim()) {
                e.preventDefault();
                addKey(pendingKey);
              }
            }}
          />
        )}
      />
      {window.muxusDesktop && (
        <Stack direction="row" spacing={1} sx={{ alignItems: 'center', justifyContent: 'space-between' }}>
          <Typography variant="caption" color="textSecondary">
            Key stored elsewhere?
          </Typography>
          <Button
            variant="outlined"
            startIcon={<FolderOpenOutlinedIcon />}
            onClick={() => {
              void window.muxusDesktop?.selectPrivateKey().then((path) => {
                if (path) addKey(path);
              });
            }}
          >
            Browse files…
          </Button>
        </Stack>
      )}
    </>
  );
}

/** The password-manager entry a host logs in with. */
export function HostPasswordEntry({
  draft,
  set,
}: {
  draft: HostDraft;
  set: (patch: Partial<HostDraft>) => void;
}) {
  return (
    <PasswordEntryField
      value={draft.passwordRef}
      onChange={(passwordRef) => set({ passwordRef, pendingEntry: false })}
      suggestion={draft.hostname || draft.aliasText}
      helperText={
        draft.systemOpenSsh
          ? 'Not used while this host connects with the system OpenSSH program, which asks for the password itself.'
          : undefined
      }
    />
  );
}

function hostVerificationHelp(
  value: StrictHostKeyCheckingMode,
  configBacked: boolean,
): string {
  switch (value) {
    case 'yes':
      return 'Refuses hosts whose key is not already saved.';
    case 'accept-new':
      return 'Saves first-contact keys silently, but still warns if a saved key changes.';
    case 'no':
      return 'Accepts first-contact keys. Muxus still warns if a saved key changes.';
    case 'ask':
      return 'Prompts before saving a first-contact key and whenever a saved key changes.';
    default:
      return configBacked
        ? 'Inherits StrictHostKeyChecking; the normal default is to ask.'
        : 'Prompts before saving a first-contact key and whenever a saved key changes.';
  }
}

function agentSourceHelp(mode: IdentityAgentMode, configBacked: boolean): string {
  switch (mode) {
    case 'environment':
      return 'Overrides inherited agent settings and reads SSH_AUTH_SOCK when connecting.';
    case 'custom':
      return 'Use a 1Password, Secretive, or other agent socket for this host.';
    case 'none':
      return 'Disables agent authentication and agent forwarding for this host.';
    default:
      return configBacked
        ? 'Inherits the normal SSH configuration and environment.'
        : 'Uses the agent from SSH_AUTH_SOCK and the normal default key files.';
  }
}

function agentDetectionStatus(draft: HostDraft, keys: SshKeysResponse | undefined): string {
  if (draft.identityAgentMode === 'custom' && !draft.identityAgent.trim()) return '';
  if (draft.identityAgentMode === 'none') return 'Agent disabled for this host.';
  if (!keys) return '';
  if (keys.agentAvailable) {
    return `Agent detected — ${keys.agentKeys.length} key${keys.agentKeys.length === 1 ? '' : 's'} loaded.`;
  }
  if (draft.identityAgentMode === 'environment') return 'No agent detected in SSH_AUTH_SOCK.';
  if (draft.identityAgentMode === 'custom') return 'No agent detected at the selected socket.';
  return 'No agent detected for this host.';
}

function Labeled({ title, sub }: { title: string; sub: string }) {
  return (
    <Box sx={{ py: 0.25 }}>
      <Typography variant="body2">{title}</Typography>
      <Typography variant="caption" color="textSecondary">
        {sub}
      </Typography>
    </Box>
  );
}
