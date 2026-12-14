import type { ReactNode } from 'react';
import { LOCAL_FILES_CONNECTION } from '@muxus/shared';
import Box from '@mui/material/Box';
import Stack from '@mui/material/Stack';
import Typography from '@mui/material/Typography';
import { useHostStats } from '../api/host-stats.js';
import {
  describeUsers,
  formatBytes,
  formatPercent,
  formatRate,
  formatUptime,
  memoryUsed,
  type HostStatsView,
} from '../host-stats.js';
import { PaneNotice } from './PaneNotice.js';
import { UsageMeter } from './usage-meter.js';

/** One reading: its name, its value, a meter where it is a share of something, and the figures behind it. */
function Reading({
  label,
  value,
  meter,
  detail,
}: {
  label: string;
  value: ReactNode;
  meter?: number;
  detail?: string;
}) {
  return (
    <Box component="li" sx={{ display: 'flex', flexDirection: 'column', gap: 0.5 }}>
      <Stack direction="row" useFlexGap sx={{ alignItems: 'baseline', gap: 1.5 }}>
        <Typography variant="body2" color="textSecondary" sx={{ flex: 1, letterSpacing: -0.1 }}>
          {label}
        </Typography>
        <Typography variant="body2" sx={{ color: 'sidebarInk', fontVariantNumeric: 'tabular-nums' }}>
          {value}
        </Typography>
      </Stack>
      {meter !== undefined && <UsageMeter fraction={meter} sx={{ width: '100%' }} />}
      {detail && (
        <Typography variant="caption" color="textSecondary" sx={{ overflowWrap: 'anywhere' }}>
          {detail}
        </Typography>
      )}
    </Box>
  );
}

/** Parts that exist, on one line. */
function details(...parts: Array<string | undefined | false>): string | undefined {
  return parts.filter(Boolean).join(' · ') || undefined;
}

function Readings({ view }: { view: HostStatsView }) {
  const { sample, cpu, receiveRate, sendRate } = view;
  const { memory, disk, network, loadAverage, cores, users } = sample;
  const load = loadAverage && `Load ${loadAverage.map((value) => value.toFixed(2)).join(' ')}`;
  const coreCount = cores ? `${cores} ${cores === 1 ? 'core' : 'cores'}` : undefined;
  // Like df: the share of the space users can have, so root's reserve counts as full.
  const usable = disk ? disk.usedBytes + disk.availableBytes : 0;
  const swap =
    memory?.swapTotalBytes && memory.swapFreeBytes !== undefined
      ? `Swap ${formatBytes(memory.swapTotalBytes - memory.swapFreeBytes)} of ${formatBytes(memory.swapTotalBytes)}`
      : undefined;
  return (
    <Stack component="ul" useFlexGap sx={{ m: 0, p: 0, gap: 1.75, listStyle: 'none' }}>
      {sample.cpuTime ? (
        <Reading
          label="CPU"
          value={cpu === undefined ? '…' : formatPercent(cpu)}
          meter={cpu ?? 0}
          detail={details(coreCount, load)}
        />
      ) : (
        // No CPU counters (macOS and BSD hosts): the load average stands in.
        loadAverage && <Reading label="Load" value={loadAverage[0].toFixed(2)} detail={details(coreCount, load)} />
      )}
      {memory?.totalBytes ? (
        <Reading
          label="Memory"
          value={`${formatBytes(memoryUsed(memory))} of ${formatBytes(memory.totalBytes)}`}
          meter={memoryUsed(memory) / memory.totalBytes}
          detail={details(`${formatBytes(memory.availableBytes)} available`, swap)}
        />
      ) : null}
      {disk?.totalBytes ? (
        <Reading
          label={`Disk ${disk.mount}`}
          value={`${formatBytes(disk.usedBytes)} of ${formatBytes(disk.totalBytes)}`}
          meter={usable > 0 ? disk.usedBytes / usable : 0}
          detail={`${formatBytes(disk.availableBytes)} free`}
        />
      ) : null}
      {network && (
        <Reading
          label="Network"
          value={
            <>
              <Box component="span" sx={{ color: 'text.secondary' }}>↓</Box>{' '}
              {receiveRate === undefined ? '…' : formatRate(receiveRate)}
              <Box component="span" sx={{ color: 'text.secondary', ml: 1.25 }}>↑</Box>{' '}
              {sendRate === undefined ? '…' : formatRate(sendRate)}
            </>
          }
          detail={network.interface}
        />
      )}
      {sample.uptimeSeconds !== undefined && <Reading label="Uptime" value={formatUptime(sample.uptimeSeconds)} />}
      {users && (
        <Reading label="Logged in" value={users.length} detail={users.length ? describeUsers(users) : undefined} />
      )}
    </Stack>
  );
}

/** The statistics of one host, as a pane beside its terminals. */
export function HostStatsPane({ connId, visible }: { connId: string; visible: boolean }) {
  const stats = useHostStats(
    !visible ? undefined : connId === LOCAL_FILES_CONNECTION ? { kind: 'local' } : { kind: 'ssh', connId },
  );
  if (stats?.status !== 'ok') {
    return (
      <PaneNotice>
        {stats?.status === 'unsupported'
          ? 'This host gives no statistics'
          : stats?.status === 'error'
            ? stats.message
            : 'Reading statistics…'}
      </PaneNotice>
    );
  }
  const { sample } = stats.view;
  return (
    <Box sx={{ p: 2, maxWidth: 420 }}>
      {(sample.hostname || sample.os) && (
        <Box sx={{ mb: 2 }}>
          <Typography variant="subtitle2" noWrap>
            {sample.hostname ?? sample.os}
          </Typography>
          <Typography variant="caption" color="textSecondary" sx={{ display: 'block', overflowWrap: 'anywhere' }}>
            {details(sample.hostname ? sample.os : undefined, sample.kernel)}
          </Typography>
        </Box>
      )}
      <Readings view={stats.view} />
    </Box>
  );
}
