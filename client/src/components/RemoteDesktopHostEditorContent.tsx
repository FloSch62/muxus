import { useState } from 'react';
import Alert from '@mui/material/Alert';
import Box from '@mui/material/Box';
import FormControlLabel from '@mui/material/FormControlLabel';
import Stack from '@mui/material/Stack';
import Switch from '@mui/material/Switch';
import TextField from '@mui/material/TextField';
import Typography from '@mui/material/Typography';
import AltRouteIcon from '@mui/icons-material/AltRoute';
import DesktopWindowsOutlinedIcon from '@mui/icons-material/DesktopWindowsOutlined';
import KeyOutlinedIcon from '@mui/icons-material/KeyOutlined';
import ScreenShareOutlinedIcon from '@mui/icons-material/ScreenShareOutlined';
import TuneOutlinedIcon from '@mui/icons-material/TuneOutlined';
import { useProfileEditor, type ProfileEditorProps } from './host-editor/useProfileEditor.js';
import { ProfileMetadataFields } from './host-editor/ProfileMetadataFields.js';
import { EditorShell, type EditorSectionDef } from './host-editor/EditorShell.js';
import { SshGatewayRouteField } from './host-editor/SshGatewayRouteField.js';
import { PasswordEntryField } from './password-managers/PasswordEntryField.js';
import {
  DEFAULT_DESKTOP_PORTS,
  desktopDraftMetadataPatch,
  desktopDraftProblem,
  desktopDraftToInput,
  type DesktopHostDraft,
  type DesktopKind,
} from './host-editor/desktop-draft.js';

type Section = 'general' | 'logon' | 'route' | 'options';

/**
 * RDP/VNC editor rendered into the shared host-editor shell, so switching the
 * connection type keeps the dialog's anatomy: same header, section rail and
 * action row as the SSH, Telnet and serial editors.
 */
export function RemoteDesktopHostEditorContent({
  state,
  kind,
  draft,
  setDraft,
  onCancel,
}: ProfileEditorProps<DesktopHostDraft> & { kind: DesktopKind }) {
  const [section, setSection] = useState<Section>('general');
  const { shell, set } = useProfileEditor({
    state,
    kind,
    draft,
    setDraft,
    onCancel,
    problem: desktopDraftProblem(draft, kind),
    toInput: (id) => desktopDraftToInput(draft, kind, id),
    metadata: desktopDraftMetadataPatch,
  });

  const sections: EditorSectionDef<Section>[] = [
    {
      value: 'general',
      label: 'General',
      icon:
        kind === 'rdp' ? (
          <DesktopWindowsOutlinedIcon fontSize="small" />
        ) : (
          <ScreenShareOutlinedIcon fontSize="small" />
        ),
    },
    { value: 'logon', label: 'Logon', icon: <KeyOutlinedIcon fontSize="small" /> },
    {
      value: 'route',
      label: 'Connection route',
      icon: <AltRouteIcon fontSize="small" />,
      count: draft.sshGateway ? 1 : undefined,
    },
    { value: 'options', label: 'Options', icon: <TuneOutlinedIcon fontSize="small" /> },
  ];

  return (
    <EditorShell
      {...shell}
      sections={sections}
      section={section}
      onSection={setSection}
    >
      {section === 'general' && <GeneralSection key={kind} kind={kind} draft={draft} set={set} isNew={state.mode === 'new'} />}
      {section === 'logon' && <LogonSection kind={kind} draft={draft} set={set} />}
      {section === 'route' && <RouteSection kind={kind} draft={draft} set={set} />}
      {section === 'options' && <OptionsSection kind={kind} draft={draft} set={set} />}
    </EditorShell>
  );
}

interface SectionProps {
  kind: DesktopKind;
  draft: DesktopHostDraft;
  set: (patch: Partial<DesktopHostDraft>) => void;
}

function GeneralSection({ kind, draft, set, isNew }: SectionProps & { isNew: boolean }) {
  return (
    <Stack spacing={2}>
      <TextField
        fullWidth
        required
        // oxlint-disable-next-line jsx-a11y/no-autofocus -- A new host is filled in from the top.
        autoFocus={isNew}
        label="Name"
        placeholder={kind === 'rdp' ? 'Build server' : 'Lab console'}
        helperText="How this host appears in the host list"
        value={draft.name}
        onChange={(event) => set({ name: event.target.value })}
      />
      <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1.5}>
        <TextField
          fullWidth
          label="Host"
          placeholder={kind === 'rdp' ? 'win-build.example.com' : 'lab-vm.example.com'}
          helperText={draft.sshGateway ? `Resolved by ${draft.sshGateway.target}` : undefined}
          value={draft.host}
          onChange={(event) => set({ host: event.target.value })}
        />
        <TextField
          label="Port"
          placeholder={String(DEFAULT_DESKTOP_PORTS[kind])}
          value={draft.port}
          onChange={(event) => set({ port: event.target.value.replace(/[^\d]/g, '') })}
          slotProps={{ htmlInput: { inputMode: 'numeric' } }}
          sx={{ width: { sm: 130 } }}
        />
      </Stack>
      <UserNameField kind={kind} draft={draft} set={set} />
      {kind === 'vnc' && !draft.sshGateway && (
        <Alert severity="warning">
          Most VNC servers do not encrypt their traffic. Outside a trusted network, reach the host through an SSH
          gateway (Connection route).
        </Alert>
      )}
      <ProfileMetadataFields kind={kind} draft={draft} set={set} example="Lab/Windows" />
    </Stack>
  );
}

function UserNameField({ kind, draft, set }: SectionProps) {
  return (
    <TextField
      fullWidth
      label="User name"
      placeholder={kind === 'rdp' ? 'Administrator' : 'Only when the server asks for one'}
      helperText={
        kind === 'rdp'
          ? 'Leave empty to be asked when connecting. DOMAIN\\user and user@domain work too.'
          : 'VNC servers usually ask for a password only; some (macOS, VeNCrypt) also want a user name.'
      }
      value={draft.username}
      onChange={(event) => set({ username: event.target.value })}
    />
  );
}

function LogonSection({ kind, draft, set }: SectionProps) {
  return (
    <Stack spacing={2}>
      <UserNameField kind={kind} draft={draft} set={set} />
      {kind === 'rdp' && (
        <TextField
          fullWidth
          label="Domain"
          placeholder="Optional"
          value={draft.domain}
          onChange={(event) => set({ domain: event.target.value })}
        />
      )}
      <Typography variant="body2" color="textSecondary">
        Muxus asks for the password when it connects. Tick “Remember this password” there to keep it in the
        encrypted password vault, or take it from a password manager:
      </Typography>
      <PasswordEntryField
        value={draft.passwordRef}
        onChange={(passwordRef) => set({ passwordRef })}
        suggestion={draft.host || draft.name}
        helperText={
          kind === 'rdp' && draft.passwordRef && !draft.username.trim()
            ? 'Enter the user name above as well: the entry supplies only the password.'
            : undefined
        }
      />
    </Stack>
  );
}

function RouteSection({ kind, draft, set }: SectionProps) {
  return (
    <Stack spacing={2}>
      <Box>
        <Typography variant="subtitle2" sx={{ fontWeight: 700 }}>
          SSH gateway
        </Typography>
        <Typography variant="body2" color="textSecondary">
          Reach the {kind === 'rdp' ? 'Remote Desktop' : 'VNC'} server through an SSH host, like{' '}
          <code>ssh -L</code>: the host and port above are resolved and connected on the gateway's side. Useful for
          servers behind a bastion or listening only on localhost.
        </Typography>
      </Box>
      <SshGatewayRouteField
        gateway={draft.sshGateway}
        fallbacks={draft.sshGatewayFallbacks}
        onChange={set}
      />
    </Stack>
  );
}

function OptionsSection({ kind, draft, set }: SectionProps) {
  return (
    <Stack spacing={1}>
      <FormControlLabel
        control={
          <Switch checked={draft.shareClipboard} onChange={(event) => set({ shareClipboard: event.target.checked })} />
        }
        label={
          <Stack spacing={0}>
            <Typography variant="body2">Share the clipboard</Typography>
            <Typography variant="caption" color="textSecondary">
              Copy and paste text between this computer and the remote desktop. The server can read what you copy
              while its tab has focus.
            </Typography>
          </Stack>
        }
      />
      {kind === 'vnc' && (
        <>
          <FormControlLabel
            control={
              <Switch checked={draft.resizeRemote} onChange={(event) => set({ resizeRemote: event.target.checked })} />
            }
            label={
              <Stack spacing={0}>
                <Typography variant="body2">Resize the remote desktop to fit</Typography>
                <Typography variant="caption" color="textSecondary">
                  Ask the server to change its resolution to match the pane instead of scaling the picture. Servers
                  such as TigerVNC support this; shared physical screens usually do not.
                </Typography>
              </Stack>
            }
          />
          <FormControlLabel
            control={<Switch checked={draft.viewOnly} onChange={(event) => set({ viewOnly: event.target.checked })} />}
            label={
              <Stack spacing={0}>
                <Typography variant="body2">View only</Typography>
                <Typography variant="caption" color="textSecondary">
                  Watch the screen without sending keyboard or mouse input.
                </Typography>
              </Stack>
            }
          />
        </>
      )}
      {kind === 'rdp' && (
        <Typography variant="body2" color="textSecondary" sx={{ pt: 1 }}>
          The remote desktop follows the size of its pane when the server supports resizing (Windows 8.1 / Server
          2012 R2 and later, xrdp); otherwise the picture is scaled to fit.
        </Typography>
      )}
    </Stack>
  );
}
