import type { ReactNode } from 'react';
import Box from '@mui/material/Box';
import Stack from '@mui/material/Stack';
import Typography from '@mui/material/Typography';
import { portOk } from '../forward-rule.js';
import { statusTextColor } from '../theme.js';

const mono = '"JetBrains Mono", monospace';
// The host editor shares its width with a navigation rail.
export const wideRoute = '@container (min-width: 520px)';

// Each machine occupies four tracks and each application two. Connectors
// overlap the nodes by half their width, so arrows meet the icon centers.
export function ForwardHop({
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
  const row = destination ? 4 : 1;
  return (
    <>
      <Node label={from} row={row} column={destination ? '7 / 11' : '1 / 3'}>
        {destination ? <Machine server={!remote} /> : <Application />}
      </Node>
      <Box
        sx={{
          gridRow: row,
          gridColumn: '4 / 10',
          [wideRoute]: { gridRow: 1, gridColumn: destination ? '9 / 12' : '2 / 5' },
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
      <Node label={to} row={row} column={destination ? '11 / -1' : '3 / 7'} end>
        {destination ? <Globe /> : <Machine server={remote} />}
      </Node>
    </>
  );
}

function Node({
  label,
  row,
  column,
  end,
  children,
}: {
  label: string;
  row: number;
  column: string;
  end?: boolean;
  children: ReactNode;
}) {
  return (
    <Stack
      sx={{
        gridRow: row,
        gridColumn: end ? '7 / -1' : '1 / 7',
        [wideRoute]: { gridRow: 1, gridColumn: column },
        alignItems: 'center',
        gap: 0.625,
        minWidth: 0,
      }}
    >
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

export function SshLink() {
  return (
    <Stack
      direction="row"
      sx={{
        position: 'relative',
        alignItems: 'center',
        justifyContent: 'center',
        height: 38,
        gap: 0.5,
        gridColumn: '1 / -1',
        gridRow: 3,
        my: 1,
        pl: 5,
        [wideRoute]: { gridColumn: '5 / 9', gridRow: 1, pb: 1.5, mx: 3.75, my: 0, pl: 0 },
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
      <Box component="span" sx={{ display: 'none', [wideRoute]: { display: 'inline' } }}>
        tunnel
      </Box>
      <Box
        sx={{
          position: 'absolute',
          width: 32,
          top: 13,
          left: 'calc(50% - 35px)',
          transform: 'rotate(90deg)',
          [wideRoute]: { width: '100%', top: 20, left: 0, transform: 'none' },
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
