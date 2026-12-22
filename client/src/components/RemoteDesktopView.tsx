import Box from '@mui/material/Box';
import type { DesktopProfile } from '@muxus/shared';
import type { SessionTab } from '../state/tabs.js';
import { loadRemoteDesktopViewImpl } from '../lazy-features.js';
import { lazyReady } from '../lazy-ready.js';

const RemoteDesktopViewImpl = lazyReady(loadRemoteDesktopViewImpl, (module) => module.RemoteDesktopViewImpl);

/** The RDP/VNC clients load only when a desktop tab opens. */
export function RemoteDesktopView({
  tab,
  profile,
  active,
}: {
  tab: SessionTab;
  profile: DesktopProfile;
  active: boolean;
}) {
  return (
    <RemoteDesktopViewImpl
      fallback={<Box sx={{ height: '100%', bgcolor: '#101014' }} />}
      tab={tab}
      profile={profile}
      active={active}
    />
  );
}
