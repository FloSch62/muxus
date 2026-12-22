import { describe, expect, it } from 'vitest';
import { forwardUrl } from '../../../client/src/environment-sessions.js';
import {
  describeForward,
  forwardAddress,
  forwardDraft,
  forwardRule,
  forwardTyped,
  type ForwardDraft,
} from '../../../client/src/forward-rule.js';

const draft: ForwardDraft = { type: 'local', bindPort: '8888', targetHost: ' db.test ', targetPort: '5432' };

describe('forwarding rules', () => {
  it.each(['local', 'remote'] as const)('keeps the listener and destination distinct for %s forwards', (type) => {
    expect(forwardRule({ ...draft, type })).toEqual({
      type,
      bindPort: 8888,
      targetHost: 'db.test',
      targetPort: 5432,
    });
    expect(forwardRule({ ...draft, type, targetHost: ' ' })).toBeNull();
    expect(forwardRule({ ...draft, type, targetPort: '' })).toBeNull();
  });

  it('omits a previous destination when switching to SOCKS, even if it is incomplete', () => {
    for (const targetPort of ['5432', '', '65536']) {
      expect(forwardRule({ ...draft, type: 'dynamic', targetPort })).toStrictEqual({
        type: 'dynamic',
        bindPort: 8888,
      });
    }
  });

  it('accepts only usable ports on each end', () => {
    expect(forwardRule({ ...draft, bindPort: '1', targetPort: '65535' })).toMatchObject({
      bindPort: 1,
      targetPort: 65535,
    });
    for (const port of ['', '0', '-1', '1.5', '65536']) {
      expect(forwardRule({ ...draft, bindPort: port })).toBeNull();
      expect(forwardRule({ ...draft, type: 'dynamic', bindPort: port })).toBeNull();
      expect(forwardRule({ ...draft, targetPort: port })).toBeNull();
    }
  });

  it('opens a local forward at the port it listens on, as the page behind it asks for', () => {
    const local = { type: 'local', bindPort: 43117, targetHost: 'localhost', targetPort: 3000 } as const;
    expect(forwardUrl(local)).toBe('http://127.0.0.1:43117/');
    expect(forwardUrl({ ...local, targetPort: 8443 })).toBe('https://127.0.0.1:43117/');
    expect(forwardUrl({ ...local, type: 'remote' })).toBeUndefined();
    expect(forwardUrl({ type: 'dynamic', bindPort: 1080 })).toBeUndefined();
  });

  it('starts the text of a local forward with the address to type', () => {
    const local = { type: 'local', bindPort: 3000, targetHost: 'db.test', targetPort: 5432 } as const;
    expect(forwardAddress(local)).toBe('127.0.0.1:3000');
    expect(describeForward(local)).toBe('127.0.0.1:3000 → db.test:5432');
  });

  it('counts a form as typed once it has a port that shows', () => {
    expect(forwardTyped(forwardDraft())).toBe(false);
    expect(forwardTyped({ ...forwardDraft(), targetHost: 'db.test' })).toBe(false);
    expect(forwardTyped({ ...forwardDraft(), bindPort: '8888' })).toBe(true);
    expect(forwardTyped({ ...forwardDraft(), targetPort: '5432' })).toBe(true);
    expect(forwardTyped({ ...forwardDraft(), type: 'dynamic', targetPort: '5432' })).toBe(false);
  });
});
