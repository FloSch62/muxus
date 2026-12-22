import { describe, expect, it } from 'vitest';
import { hostNameParts } from '../../../client/src/host-name-parts.js';

const ends = (name: string) => hostNameParts(name)?.end;

describe('the end of a long host name', () => {
  it('starts at a separator near the end', () => {
    expect(hostNameParts('customer-east-prod-web-01')).toEqual({ start: 'customer-east-prod', end: '-web-01' });
    expect(ends('customer.east.prod.db_primary')).toBe('_primary');
    expect(ends('rack 12 top of rack switch')).toBe(' switch');
  });

  it('is the last six characters of a name without a separator there', () => {
    expect(ends('averylongnamewithoutseparators')).toBe('rators');
    expect(ends('web-averylongnamewithoutany')).toBe('outany');
  });

  it('is more than the separator a name ends with', () => {
    expect(ends('averylongnamewithoutany-')).toBe('utany-');
  });

  it('does not cut a character in two', () => {
    expect(ends('averylongnamewithout🚀🚀🚀🚀🚀🚀')).toBe('🚀🚀🚀🚀🚀🚀');
  });

  it('is left out of short names and of names read from the right', () => {
    expect(hostNameParts('customer-web-1')).toBeUndefined();
    expect(hostNameParts('שרת-הייצור-הראשי-01')).toBeUndefined();
    expect(hostNameParts('خادم-الإنتاج-الرئيسي')).toBeUndefined();
  });

  it('gives back the whole name with its start', () => {
    for (const name of ['customer-east-prod-web-01', 'averylongnamewithoutseparators']) {
      const parts = hostNameParts(name)!;
      expect(parts.start + parts.end).toBe(name);
    }
  });
});
