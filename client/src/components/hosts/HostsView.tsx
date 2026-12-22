import { memo } from 'react';
import Box from '@mui/material/Box';
import { loadHostsViewImpl } from '../../lazy-features.js';
import { lazyReady } from '../../lazy-ready.js';

const HostsViewImpl = lazyReady(loadHostsViewImpl, (module) => module.HostsViewImpl);

/**
 * The hosts tab loads only once it is opened. Memoized: what changes in the
 * panes around it is no reason to go through every host again.
 */
export const HostsView = memo(function HostsView({ visible }: { visible: boolean }) {
  return (
    <HostsViewImpl fallback={<Box sx={{ height: '100%', bgcolor: 'background.default' }} />} visible={visible} />
  );
});
