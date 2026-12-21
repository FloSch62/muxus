import { describe, expect, it } from 'vitest';
import { forwardRule, type ForwardDraft } from '../../../client/src/forward-rule.js';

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
});
