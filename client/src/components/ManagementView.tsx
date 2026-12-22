import Box from '@mui/material/Box';
import type { ManagementProfile } from '@muxus/shared';
import type { SessionTab } from '../state/tabs.js';
import { loadManagementViewImpl } from '../lazy-features.js';
import { lazyReady } from '../lazy-ready.js';

const ManagementViewImpl = lazyReady(loadManagementViewImpl, (module) => module.ManagementViewImpl);

/** The NETCONF/gNMI workbench (and Monaco) load only when such a tab opens. */
export function ManagementView({
  tab,
  profile,
  active,
}: {
  tab: SessionTab;
  profile: ManagementProfile;
  active: boolean;
}) {
  return (
    <ManagementViewImpl
      fallback={<Box sx={{ height: '100%', bgcolor: 'background.default' }} />}
      tab={tab}
      profile={profile}
      active={active}
    />
  );
}
