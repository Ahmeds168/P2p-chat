import { describe, expect, it } from 'vitest';
import { installedVersion, isNewer, releaseVersion } from './UpdateBanner';

describe('Android update check', () => {
  it('reads the installed version from the user agent (1.1 had none)', () => {
    expect(installedVersion('Mozilla/5.0 (Linux; Android 14) Chrome/131 Mobile P2PChat/1.2')).toBe('1.2');
    expect(installedVersion('Mozilla/5.0 (Linux; Android 14) Chrome/131 Mobile')).toBe('1.1');
  });
  it('reads the version from the release name', () => {
    expect(releaseVersion('P2P Chat for Android 1.2')).toBe('1.2');
    expect(releaseVersion('P2P Chat for Android')).toBeNull();
    expect(releaseVersion(undefined)).toBeNull();
  });
  it('compares versions number by number', () => {
    expect(isNewer('1.2', '1.1')).toBe(true);
    expect(isNewer('1.10', '1.9')).toBe(true);
    expect(isNewer('1.2', '1.2')).toBe(false);
    expect(isNewer('1.1', '1.2')).toBe(false);
  });
});
