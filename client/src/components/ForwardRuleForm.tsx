import { useRef, useState } from 'react';
import Box from '@mui/material/Box';
import InputAdornment from '@mui/material/InputAdornment';
import Stack from '@mui/material/Stack';
import TextField from '@mui/material/TextField';
import ToggleButton from '@mui/material/ToggleButton';
import ToggleButtonGroup from '@mui/material/ToggleButtonGroup';
import Typography from '@mui/material/Typography';
import { alpha } from '@mui/material/styles';
import type { ConfigForward, ForwardType } from '@muxus/shared';
import { statusTextColor } from '../theme.js';
import { FORWARD_FLAG, forwardDraft, forwardRule, portOk, type ForwardDraft } from '../forward-rule.js';
import { ForwardHop, SshLink, wideRoute } from './ForwardDiagram.js';

const mono = '"JetBrains Mono", monospace';
const types = [
  { type: 'local', label: 'Local' },
  { type: 'remote', label: 'Remote' },
  { type: 'dynamic', label: 'SOCKS proxy' },
] as const;

/** The three editors use the same draft, validation and serialization. */
export function useForwardRule(initial?: ConfigForward) {
  const [draft, setDraft] = useState(() => forwardDraft(initial));
  return useForwardRuleDraft(draft, setDraft);
}

/** The same for an editor that keeps the draft itself. */
export function useForwardRuleDraft(draft: ForwardDraft, setDraft: (draft: ForwardDraft) => void) {
  const content = useRef<HTMLDivElement>(null);
  const [showErrors, setShowErrors] = useState(false);

  const reportErrors = () => {
    setShowErrors(true);
    requestAnimationFrame(() => content.current?.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus());
  };

  const clearPorts = () => {
    setDraft({ ...draft, bindPort: '', targetPort: '' });
    setShowErrors(false);
  };

  return { content, fields: { draft, setDraft, showErrors }, rule: forwardRule(draft), reportErrors, clearPorts };
}

function portError(value: string, showRequired: boolean) {
  if (!value) return showRequired ? 'Required' : undefined;
  return portOk(value) ? undefined : '1–65535';
}

export function PortField({
  label,
  value,
  onChange,
  placeholder,
  showRequired = false,
  listener = false,
  accessibleLabel,
  focusFirst = false,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  placeholder: string;
  showRequired?: boolean;
  accessibleLabel?: string;
  listener?: boolean;
  focusFirst?: boolean;
}) {
  const error = portError(value, showRequired);
  return (
    <TextField
      label={label}
      placeholder={placeholder}
      value={value}
      onChange={(event) => onChange(event.target.value.replace(/\D/g, ''))}
      autoComplete="off"
      // oxlint-disable-next-line jsx-a11y/no-autofocus -- Only where a dialog opens to be filled in.
      autoFocus={focusFirst}
      error={!!error}
      helperText={error}
      slotProps={{
        inputLabel: { shrink: true },
        htmlInput: { inputMode: 'numeric', 'aria-label': accessibleLabel },
        input: {
          startAdornment: listener ? (
            <InputAdornment
              position="start"
              disableTypography
              sx={{ fontFamily: mono, fontSize: 13, color: 'text.secondary' }}
            >
              127.0.0.1:
            </InputAdornment>
          ) : undefined,
        },
      }}
      sx={{ minWidth: 0, '& input': { fontFamily: mono } }}
    />
  );
}

/** Each field sits under the machine that uses it. Only the hop between them is SSH. */
export function ForwardRuleForm({
  server,
  draft,
  setDraft,
  showErrors,
  focusFirst,
}: {
  server: string;
  draft: ForwardDraft;
  setDraft: (draft: ForwardDraft) => void;
  showErrors: boolean;
  /** Opens with the cursor in the listening port. */
  focusFirst?: boolean;
}) {
  const { type, bindPort, targetHost, targetPort } = draft;
  const remote = type === 'remote';
  const socks = type === 'dynamic';
  const missingTarget = showErrors && !targetHost.trim();
  const sshHost = server || 'SSH server';
  const address = portOk(bindPort) ? `127.0.0.1:${bindPort}` : null;
  const destination = targetHost.trim();
  const loopback = ['localhost', '127.0.0.1', '::1', '[::1]'].includes(destination.toLowerCase());
  const host = server || 'the SSH server';
  const describeTarget = (via: string) =>
    loopback
      ? `${portOk(targetPort) ? `port ${targetPort}` : 'a service'} on ${via}`
      : `${destination || 'the destination'}${portOk(targetPort) ? ` on port ${targetPort}` : ''} via ${via}`;
  const summaries: Record<ForwardType, string> = {
    local: `Apps on this computer use ${address || 'the local port'} to reach ${describeTarget(host)}.`,
    remote: `Apps on ${host} use ${address || 'the server port'} to reach ${describeTarget('this computer')}.`,
    dynamic: `Set your app’s SOCKS5 proxy to ${address || 'the local port'} to reach any host through ${host}.`,
  };

  return (
    <Stack spacing={1.5} sx={{ containerType: 'inline-size' }}>
      <ToggleButtonGroup
        aria-label="Forwarding type"
        exclusive
        fullWidth
        value={type}
        onChange={(_, value: ForwardType | null) => {
          if (value) setDraft({ ...draft, type: value });
        }}
        sx={(theme) => ({
          p: '3px',
          bgcolor: alpha(theme.palette.text.primary, 0.045),
          border: 1,
          borderColor: 'divider',
          borderRadius: 1.25,
          '& .MuiToggleButton-root': {
            gap: 1,
            py: 0.75,
            px: 0.5,
            border: '1px solid transparent',
            borderRadius: 0.875,
            color: 'text.secondary',
            fontSize: 13,
            whiteSpace: 'nowrap',
            '&.Mui-selected': {
              color:
                theme.palette.mode === 'dark' ? theme.palette.primary.light : statusTextColor('primary')(theme),
              bgcolor: alpha(theme.palette.primary.main, theme.palette.mode === 'dark' ? 0.14 : 0.08),
              borderColor: alpha(theme.palette.primary.main, 0.4),
            },
            '&.Mui-focusVisible': { outline: '2px solid', outlineColor: 'primary.main' },
          },
        })}
      >
        {types.map(({ type: value, label }) => (
          <ToggleButton value={value} key={value}>
            {label}
            <Box
              component="span"
              sx={{
                fontFamily: mono,
                fontSize: 12,
                opacity: 0.85,
                display: 'none',
                [wideRoute]: { display: 'inline' },
              }}
            >
              {FORWARD_FLAG[value]}
            </Box>
          </ToggleButton>
        ))}
      </ToggleButtonGroup>
      <Box
        sx={{
          display: 'grid',
          gridTemplateColumns: 'repeat(12, minmax(0, 1fr))',
          alignItems: 'start',
          border: 1,
          borderColor: 'divider',
          borderRadius: 1.5,
          p: 1.75,
          [wideRoute]: { p: 2.25 },
          bgcolor: 'background.default',
          '& .MuiOutlinedInput-root': { bgcolor: 'background.paper' },
        }}
      >
        <ForwardHop
          remote={remote}
          port={bindPort}
          from={remote ? 'Remote app' : 'Local app'}
          to={remote ? sshHost : 'This computer'}
        />
        <Box
          sx={{ display: 'grid', gridColumn: '1 / -1', [wideRoute]: { gridColumn: '1 / 6' }, gridRow: 2, mt: 2.25 }}
        >
          <PortField
            label={remote ? 'Server port' : socks ? 'SOCKS5 port' : 'Local port'}
            placeholder={socks ? '1080' : '8080'}
            listener
            value={bindPort}
            onChange={(bindPort) => setDraft({ ...draft, bindPort })}
            showRequired={showErrors}
            focusFirst={focusFirst}
          />
        </Box>
        <SshLink />
        <ForwardHop
          remote={remote}
          port={socks ? undefined : targetPort}
          from={remote ? 'This computer' : sshHost}
          to={socks ? 'Any host' : 'Destination'}
          destination
        />
        <Box
          sx={{
            display: 'grid',
            gridColumn: '1 / -1',
            gridRow: 5,
            [wideRoute]: { gridColumn: '7 / -1', gridRow: 2 },
            mt: 2.25,
            minWidth: 0,
          }}
        >
          {/* Keep the same row height, including validation, when switching to SOCKS. */}
          <Box
            inert={socks}
            sx={{
              gridArea: '1 / 1',
              visibility: socks ? 'hidden' : 'visible',
              display: 'grid',
              gridTemplateColumns: 'minmax(0, 1fr) 92px',
              gap: 1.25,
              '@container (max-width: 300px)': { gridTemplateColumns: 'minmax(0, 1fr) 78px', gap: 1 },
            }}
          >
            <TextField
              label="Destination host"
              value={targetHost}
              onChange={(event) => setDraft({ ...draft, targetHost: event.target.value })}
              placeholder="localhost"
              slotProps={{ inputLabel: { shrink: true } }}
              error={missingTarget}
              helperText={missingTarget ? 'Enter a host' : undefined}
              sx={{ '& input': { fontFamily: mono } }}
            />
            <PortField
              label="Port"
              accessibleLabel="Destination port"
              placeholder="3000"
              value={targetPort}
              onChange={(targetPort) => setDraft({ ...draft, targetPort })}
              showRequired={showErrors}
            />
          </Box>
          {socks && (
            <Typography variant="body2" color="textSecondary" sx={{ gridArea: '1 / 1', alignSelf: 'center' }}>
              Your app chooses the host and port.
            </Typography>
          )}
        </Box>
        {/* Let the longest explanation size the row, even when a host name wraps. */}
        <Box sx={{ display: 'grid', gridColumn: '1 / -1', mt: 1.5 }}>
          {types.map(({ type: mode }) => (
            <Typography
              key={mode}
              variant="body2"
              color="textSecondary"
              sx={{ gridArea: '1 / 1', overflowWrap: 'anywhere', visibility: mode === type ? 'visible' : 'hidden' }}
            >
              {summaries[mode]}
            </Typography>
          ))}
        </Box>
      </Box>
    </Stack>
  );
}
