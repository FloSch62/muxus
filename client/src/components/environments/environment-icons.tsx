import Box from '@mui/material/Box';
import { useTheme } from '@mui/material/styles';
import type { EnvironmentBadgeKind } from '../../environments.js';
import containerlabDarkLogo from './logos/containerlab-dark.svg';
import containerlabLogo from './logos/containerlab.svg';
import dockerLogo from './logos/docker.svg';
import kubernetesLogo from './logos/kubernetes.svg';
import libvirtLogo from './logos/libvirt.svg';
import podmanLogo from './logos/podman.svg';
import proxmoxLogo from './logos/proxmox.svg';
import rexDarkLogo from './logos/rex-dark.svg';
import rexLogo from './logos/rex.svg';
import tmuxDarkLogo from './logos/tmux-dark.svg';
import tmuxLogo from './logos/tmux.svg';

export interface EnvironmentKindStyle {
  /** The project's own mark. */
  logo: string;
  /** Its variant for the dark theme, where the mark has one. */
  logoDark?: string;
  label: string;
}

export const ENVIRONMENT_KINDS: Record<EnvironmentBadgeKind, EnvironmentKindStyle> = {
  docker: { logo: dockerLogo, label: 'Docker' },
  podman: { logo: podmanLogo, label: 'Podman' },
  containerlab: { logo: containerlabLogo, logoDark: containerlabDarkLogo, label: 'Containerlab' },
  kubernetes: { logo: kubernetesLogo, label: 'Kubernetes' },
  proxmox: { logo: proxmoxLogo, label: 'Proxmox VE' },
  libvirt: { logo: libvirtLogo, label: 'libvirt' },
  rex: { logo: rexLogo, logoDark: rexDarkLogo, label: 'Rex' },
  tmux: { logo: tmuxLogo, logoDark: tmuxDarkLogo, label: 'tmux' },
};

/** A tool's logo, decorative: the line or tooltip beside it names the tool. */
/**
 * How large a mark is at the end of a sidebar row. The marks of Rex and
 * tmux are tiles drawn for Muxus, told apart by their colour and by what is
 * on them, where a logo is known by its outline: they get a little more room.
 */
export function rowMarkSize(kind: EnvironmentBadgeKind): number {
  return kind === 'rex' || kind === 'tmux' ? 14 : 12;
}

export function EnvironmentLogo({ kind, size = 16 }: { kind: EnvironmentBadgeKind; size?: number }) {
  // Muxus's theme, not the system's: a mark's own media query would follow the OS.
  const dark = useTheme().palette.mode === 'dark';
  const style = ENVIRONMENT_KINDS[kind];
  return (
    <Box
      component="img"
      src={dark && style.logoDark ? style.logoDark : style.logo}
      alt=""
      aria-hidden
      draggable={false}
      sx={{ width: size, height: size, objectFit: 'contain', display: 'block', flexShrink: 0 }}
    />
  );
}
