import { memo } from 'react';
import Box from '@mui/material/Box';
import { loadHostMonitorViewImpl } from '../lazy-features.js';
import { lazyReady } from '../lazy-ready.js';

const HostMonitorViewImpl = lazyReady(loadHostMonitorViewImpl, (module) => module.HostMonitorViewImpl);

/** The host monitor loads only once its tab opens. */
export const HostMonitorView = memo(function HostMonitorView({ visible }: { visible: boolean }) {
  return (
    <HostMonitorViewImpl
      fallback={<Box sx={{ height: '100%', bgcolor: 'background.default' }} />}
      visible={visible}
    />
  );
});
