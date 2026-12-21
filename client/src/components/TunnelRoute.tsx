import type { ReactNode } from 'react';
import Box from '@mui/material/Box';
import InputAdornment from '@mui/material/InputAdornment';
import Stack from '@mui/material/Stack';
import TextField from '@mui/material/TextField';
import ToggleButton from '@mui/material/ToggleButton';
import ToggleButtonGroup from '@mui/material/ToggleButtonGroup';
import Typography from '@mui/material/Typography';
import { alpha } from '@mui/material/styles';
import type { ForwardType } from '@muxus/shared';
import { statusTextColor } from '../theme.js';
import { FORWARD_FLAG } from './ForwardRuleForm.js';

const mono = '"JetBrains Mono", monospace';
const types = [
  { type: 'local', label: 'Local' },
  { type: 'remote', label: 'Remote' },
  { type: 'dynamic', label: 'SOCKS proxy' },
] as const;

export function portOk(value: string): boolean {
  const port = Number(value);
  return Number.isInteger(port) && port > 0 && port < 65536;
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
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  placeholder: string;
  showRequired?: boolean;
  accessibleLabel?: string;
  listener?: boolean;
}) {
  const error = portError(value, showRequired);
  return (
    <TextField
      label={label}
      placeholder={placeholder}
      value={value}
      onChange={(event) => onChange(event.target.value.replace(/\D/g, ''))}
      autoComplete="off"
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
export function TunnelRoute({
  type,
  setType,
  server,
  bindPort,
  setBindPort,
  targetHost,
  setTargetHost,
  targetPort,
  setTargetPort,
  showErrors,
}: {
  type: ForwardType;
  setType: (type: ForwardType) => void;
  server: string;
  bindPort: string;
  setBindPort: (value: string) => void;
  targetHost: string;
  setTargetHost: (value: string) => void;
  targetPort: string;
  setTargetPort: (value: string) => void;
  showErrors: boolean;
}) {
  const remote = type === 'remote';
  const socks = type === 'dynamic';
  const missingTarget = showErrors && !targetHost.trim();
  // A single space makes MUI reserve the helper line without showing an
  // unrelated destination error while the user is configuring SOCKS.
  const socksHelper = missingTarget || portError(targetPort, showErrors) ? ' ' : undefined;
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
    <Stack spacing={1.5}>
      <ToggleButtonGroup
        aria-label="Forwarding type"
        exclusive
        fullWidth
        value={type}
        onChange={(_, value: ForwardType | null) => {
          if (value) setType(value);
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
              sx={{ fontFamily: mono, fontSize: 12, opacity: 0.85, display: { xs: 'none', sm: 'inline' } }}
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
          p: { xs: 1.75, sm: 2.25 },
          bgcolor: 'background.default',
          '& .MuiOutlinedInput-root': { bgcolor: 'background.paper' },
        }}
      >
        <Hop
          remote={remote}
          port={bindPort}
          from={remote ? 'Remote app' : 'Local app'}
          to={remote ? sshHost : 'This computer'}
        />
        <Box sx={{ display: 'grid', gridColumn: { xs: '1 / -1', sm: '1 / 6' }, gridRow: 2, mt: 2.25 }}>
          <PortField
            label={remote ? 'Server port' : socks ? 'SOCKS5 port' : 'Local port'}
            placeholder={socks ? '1080' : '8080'}
            listener
            value={bindPort}
            onChange={setBindPort}
            showRequired={showErrors}
          />
        </Box>
        <SshLink />
        <Hop
          remote={remote}
          port={socks ? undefined : targetPort}
          from={remote ? 'This computer' : sshHost}
          to={socks ? 'Any host' : 'Destination'}
          destination
        />
        <Box sx={{ gridColumn: { xs: '1 / -1', sm: '7 / -1' }, gridRow: { xs: 5, sm: 2 }, mt: 2.25, minWidth: 0 }}>
          {socks ? (
            <TextField
              fullWidth
              label="Destination"
              value="Chosen by the app"
              helperText={socksHelper}
              slotProps={{ input: { readOnly: true }, htmlInput: { tabIndex: -1 } }}
              sx={{ '& .MuiOutlinedInput-root': { bgcolor: 'transparent', color: 'text.secondary' } }}
            />
          ) : (
            <Box
              sx={{
                display: 'grid',
                gridTemplateColumns: 'minmax(0, 1fr) 92px',
                gap: 1.25,
                '@media (max-width: 350px)': { gridTemplateColumns: 'minmax(0, 1fr) 78px', gap: 1 },
              }}
            >
              <TextField
                label="Destination host"
                value={targetHost}
                onChange={(event) => setTargetHost(event.target.value)}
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
                onChange={setTargetPort}
                showRequired={showErrors}
              />
            </Box>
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

// Each machine occupies four tracks and each application two. Connectors
// overlap the nodes by half their width, so arrows meet the icon centers.
function Hop({
  from,
  to,
  remote,
  port,
  destination = false,
}: {
  from: string;
  to: string;
  remote: boolean;
  port?: string;
  destination?: boolean;
}) {
  const row = { xs: destination ? 4 : 1, sm: 1 };
  return (
    <>
      <Node label={from} row={row} column={{ xs: '1 / 7', sm: destination ? '7 / 11' : '1 / 3' }}>
        {destination ? <Machine server={!remote} /> : <Application />}
      </Node>
      <Box
        sx={{
          gridRow: row,
          gridColumn: { xs: '4 / 10', sm: destination ? '9 / 12' : '2 / 5' },
          mx: 3.75,
          mt: 2.5,
          color: 'text.disabled',
          position: 'relative',
        }}
      >
        {port && portOk(port) && (
          <Box
            sx={{
              position: 'absolute',
              bottom: '100%',
              width: '100%',
              textAlign: 'center',
              color: 'text.secondary',
              fontFamily: mono,
              fontSize: 11.5,
            }}
          >
            :{port}
          </Box>
        )}
        <Arrow />
      </Box>
      <Node label={to} row={row} column={{ xs: '7 / -1', sm: destination ? '11 / -1' : '3 / 7' }}>
        {destination ? <Globe /> : <Machine server={remote} />}
      </Node>
    </>
  );
}

function Node({
  label,
  row,
  column,
  children,
}: {
  label: string;
  row: { xs: number; sm: number };
  column: { xs: string; sm: string };
  children: ReactNode;
}) {
  return (
    <Stack sx={{ gridRow: row, gridColumn: column, alignItems: 'center', gap: 0.625, minWidth: 0 }}>
      {children}
      <Typography noWrap title={label} sx={{ maxWidth: '100%', fontSize: 12.5, fontWeight: 550 }}>
        {label}
      </Typography>
    </Stack>
  );
}

function Application() {
  return (
    <Drawing>
      <rect x="3" y="5" width="34" height="26" rx="3" />
      <path d="M3 12h34M8 8.5h.2m3 0h.2m3 0h.2" />
      <path d="M9 18h15M9 22h10M9 26h12" opacity=".65" />
      <Box
        component="path"
        d="m25 20 7 3-3 1 2 3-1.5 1-2-3-2.5 2Z"
        sx={{ color: statusTextColor('primary') }}
        fill="currentColor"
        strokeWidth="1"
      />
    </Drawing>
  );
}

function Globe() {
  return (
    <Drawing>
      <circle cx="20" cy="18" r="14" />
      <ellipse cx="20" cy="18" rx="6.5" ry="14" />
      <path d="M8 11q12 4 24 0M8 25q12-4 24 0M6 18h28" />
    </Drawing>
  );
}

function Drawing({ children }: { children: ReactNode }) {
  return (
    <Box
      component="svg"
      aria-hidden="true"
      viewBox="0 0 40 36"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.5"
      strokeLinecap="round"
      strokeLinejoin="round"
      sx={{ width: 40, height: 36, flexShrink: 0, color: 'text.secondary' }}
    >
      {children}
    </Box>
  );
}

function Machine({ server }: { server: boolean }) {
  return (
    <Drawing>
      {server ? (
        [5, 20].map((y) => (
          <g key={y} transform={`translate(3 ${y})`}>
            <rect width="34" height="11" rx="2.5" fill="currentColor" fillOpacity=".06" />
            <path d="M22 4v3m3.5-3v3M29 4v3" />
            <Box
              component="circle"
              cx="6"
              cy="5.5"
              r="1.7"
              stroke="none"
              fill="currentColor"
              sx={{ color: statusTextColor('primary') }}
            />
          </g>
        ))
      ) : (
        <>
          <path d="M5 27V7a2 2 0 0 1 2-2h26a2 2 0 0 1 2 2v20" />
          <path d="M1.5 27h14l1.5 1.5h6l1.5-1.5h14q-1 4-5 4h-27q-4 0-5-4Z" fill="currentColor" fillOpacity=".12" />
          <Box
            component="path"
            d="m12 12 4 4-4 4m8 0h6"
            sx={{ color: statusTextColor('primary') }}
            strokeWidth="2"
          />
        </>
      )}
    </Drawing>
  );
}

function SshLink() {
  return (
    <Stack
      direction="row"
      sx={{
        position: 'relative',
        alignItems: 'center',
        justifyContent: 'center',
        height: 38,
        gap: 0.5,
        gridColumn: { xs: '1 / -1', sm: '5 / 9' },
        gridRow: { xs: 3, sm: 1 },
        pb: { sm: 1.5 },
        mx: { sm: 3.75 },
        my: { xs: 1, sm: 0 },
        pl: { xs: 5, sm: 0 },
        color: statusTextColor('primary'),
        fontFamily: mono,
        fontSize: 11.5,
        fontWeight: 500,
      }}
    >
      <Box
        component="svg"
        viewBox="0 0 16 16"
        aria-hidden="true"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.5"
        sx={{ width: 14, height: 14 }}
      >
        <rect x="2.5" y="7" width="11" height="8" rx="2" />
        <path d="M5 7V4.5a3 3 0 0 1 6 0V7M8 10v2" />
      </Box>
      SSH
      <Box component="span" sx={{ display: { xs: 'none', sm: 'inline' } }}>
        tunnel
      </Box>
      <Box
        sx={{
          position: 'absolute',
          width: { xs: 32, sm: '100%' },
          top: { xs: 13, sm: 20 },
          left: { xs: 'calc(50% - 35px)', sm: 0 },
          transform: { xs: 'rotate(90deg)', sm: 'none' },
        }}
      >
        <Arrow />
      </Box>
    </Stack>
  );
}

function Arrow() {
  return (
    <svg
      aria-hidden="true"
      width="100%"
      height="12"
      style={{ display: 'block' }}
      fill="none"
      stroke="currentColor"
      strokeWidth="1.5"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d="m-6 1 5 5-5 5" style={{ transform: 'translateX(100%)' }} />
      <line x1="1" x2="100%" y1="6" y2="6" transform="translate(-1 0)" />
    </svg>
  );
}
