/**
 * What the tab menu can do in a connected RDP or VNC tab, keyed by tab id. The
 * view registers itself while its desktop takes input: not while it connects,
 * and not for a VNC host that is only watched.
 */
export interface DesktopHandle {
  sendCtrlAltDel(): void;
}

const handles = new Map<string, DesktopHandle>();

export function registerDesktop(tabId: string, handle: DesktopHandle): () => void {
  handles.set(tabId, handle);
  return () => {
    if (handles.get(tabId) === handle) handles.delete(tabId);
  };
}

export function desktopHandle(tabId: string): DesktopHandle | undefined {
  return handles.get(tabId);
}
