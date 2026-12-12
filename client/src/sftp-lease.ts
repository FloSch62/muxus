import { wsProtocols, wsUrl } from './api/http.js';

/**
 * Hold a connection whose files are on show, so closing the tab it belongs to
 * does not close it. `onLost` runs when it goes away by itself; the returned
 * function lets go of it.
 */
export function holdConnection(connId: string, onLost?: () => void): () => void {
  const socket = new WebSocket(wsUrl(`/ws/sftp/${encodeURIComponent(connId)}/lease`), wsProtocols());
  let released = false;
  socket.addEventListener('close', () => {
    if (!released) onLost?.();
  });
  return () => {
    released = true;
    socket.close();
  };
}
