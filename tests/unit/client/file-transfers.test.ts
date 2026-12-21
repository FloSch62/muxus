import type {} from '../../../client/src/desktop.js';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { LOCAL_FILES_CONNECTION } from '@muxus/shared';
import {
  paneSlot,
  startFileTransfer,
  terminalSlot,
  useFileTransfersStore,
} from '../../../client/src/state/file-transfers.js';
import {
  CONNECTION_LOST,
  TRANSFER_CANCELLED,
  type TransferProgressState,
} from '../../../client/src/transfer-progress.js';

declare global {
  interface ImportMeta {
    readonly env: { readonly DEV: boolean };
  }
}

const slot = paneSlot('conn-1', 'session');
const shown = () => useFileTransfersStore.getState().transfers;

function progress(patch: Partial<TransferProgressState> = {}): TransferProgressState {
  return { direction: 'upload', name: 'a.bin', loaded: 0, total: 100, bytesPerSecond: 0, phase: 'preparing', ...patch };
}

/** Connections held, each with what lets go of it and what reports it lost. */
function leases() {
  const held: Array<{ connId: string; lose: () => void; release: ReturnType<typeof vi.fn> }> = [];
  const hold = (connId: string, onLost?: () => void) => {
    const release = vi.fn();
    held.push({ connId, lose: () => onLost?.(), release });
    return release;
  };
  return { held, hold };
}

describe('transfers of a window', () => {
  beforeEach(() => {
    useFileTransfersStore.setState({ transfers: {}, shown: {} });
  });

  it('tells a session\'s pane, the second side and a terminal\'s drops apart', () => {
    const slots = [paneSlot('conn-1', 'session'), paneSlot('conn-1', 'beside'), terminalSlot('conn-1')];
    expect(new Set(slots).size).toBe(3);
    expect(paneSlot('conn-2', 'session')).not.toBe(paneSlot('conn-1', 'session'));
  });

  it('counts the file browsers showing a slot', () => {
    const { attach } = useFileTransfersStore.getState();
    const first = attach(slot);
    const second = attach(slot);
    expect(useFileTransfersStore.getState().shown).toEqual({ [slot]: 2 });
    first();
    first();
    expect(useFileTransfersStore.getState().shown).toEqual({ [slot]: 1 });
    second();
    expect(useFileTransfersStore.getState().shown).toEqual({});
  });

  it('shows a transfer with no file browser there to show it, until it ends', async () => {
    const { hold } = leases();
    const run = startFileTransfer(slot, { ...progress(), host: 'web-01' }, ['conn-1'], { hold, settleMs: 0 });
    // No pane is mounted: the transfer is the window's.
    expect(useFileTransfersStore.getState().shown).toEqual({});
    expect(shown()[slot]).toMatchObject({ name: 'a.bin', phase: 'preparing', host: 'web-01' });

    run.show(progress({ loaded: 40, bytesPerSecond: 10, phase: 'transferring' }));
    expect(shown()[slot]).toMatchObject({ loaded: 40, phase: 'transferring', host: 'web-01' });
    expect(run.signal.aborted).toBe(false);

    run.show(progress({ loaded: 100, phase: 'complete' }));
    run.end(true);
    // Finished, it stays for a moment as complete.
    expect(shown()[slot]).toMatchObject({ phase: 'complete' });
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(shown()).toEqual({});
  });

  it('holds on to each connection it uses until it ends, but not to this computer', () => {
    const { held, hold } = leases();
    const run = startFileTransfer(slot, progress({ direction: 'copy' }), ['conn-1', 'conn-2', 'conn-1', LOCAL_FILES_CONNECTION], {
      hold,
    });
    expect(held.map((lease) => lease.connId)).toEqual(['conn-1', 'conn-2']);
    for (const lease of held) expect(lease.release).not.toHaveBeenCalled();

    run.end(false);
    for (const lease of held) expect(lease.release).toHaveBeenCalledTimes(1);
    // One that did not finish is gone at once.
    expect(shown()).toEqual({});
  });

  it('stops when a connection it uses is lost, and says which way it stopped', () => {
    const { held, hold } = leases();
    const run = startFileTransfer(slot, progress(), ['conn-1', 'conn-2'], { hold });
    held[1]!.lose();
    expect(run.signal.aborted).toBe(true);
    expect(run.signal.reason).toBe(CONNECTION_LOST);
  });

  it('is cancelled from wherever it shows, and reads as cancelling until it has stopped', () => {
    const { held, hold } = leases();
    const run = startFileTransfer(slot, progress(), ['conn-1'], { hold });
    run.show(progress({ loaded: 40, bytesPerSecond: 10, phase: 'transferring' }));

    shown()[slot]!.cancel();
    expect(run.signal.reason).toBe(TRANSFER_CANCELLED);
    expect(shown()[slot]).toMatchObject({ phase: 'cancelling', bytesPerSecond: 0, loaded: 40 });

    // Progress still on its way does not bring the bar back.
    run.show(progress({ loaded: 60, bytesPerSecond: 10, phase: 'transferring' }));
    expect(shown()[slot]).toMatchObject({ phase: 'cancelling', loaded: 40 });

    // A connection lost after Cancel does not change why it stopped.
    held[0]!.lose();
    expect(run.signal.reason).toBe(TRANSFER_CANCELLED);
    run.end(false);
    expect(shown()).toEqual({});
  });

  it('leaves the slot to the transfer that took it over', async () => {
    const { hold } = leases();
    const first = startFileTransfer(slot, progress({ name: 'first.bin', phase: 'complete' }), ['conn-1'], {
      hold,
      settleMs: 0,
    });
    first.end(true);
    const cancelFirst = shown()[slot]!.cancel;
    // The first only lingers as complete when the next one starts.
    const second = startFileTransfer(slot, progress({ name: 'second.bin' }), ['conn-1'], { hold });
    first.show(progress({ name: 'first.bin', loaded: 100, phase: 'complete' }));
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(shown()[slot]).toMatchObject({ name: 'second.bin', phase: 'preparing' });

    // Neither does a Cancel of the one that is gone reach the one on show.
    cancelFirst();
    expect(shown()[slot]).toMatchObject({ name: 'second.bin', phase: 'preparing' });
    expect(second.signal.aborted).toBe(false);
    second.end(false);
    expect(shown()).toEqual({});
  });

  it('runs one transfer per slot, each slot by itself', () => {
    const { hold } = leases();
    const beside = paneSlot('conn-1', 'beside');
    const one = startFileTransfer(slot, progress({ name: 'one.bin' }), ['conn-1'], { hold });
    const two = startFileTransfer(beside, progress({ name: 'two.bin' }), ['conn-1'], { hold });
    shown()[slot]!.cancel();
    expect(one.signal.aborted).toBe(true);
    expect(two.signal.aborted).toBe(false);
    one.end(false);
    expect(Object.keys(shown())).toEqual([beside]);
    two.end(false);
  });
});
