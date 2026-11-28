import { describe, expect, it } from 'vitest';
import { ALL_EFFECTS, forDevice, isIOS, TIERS, withEffects } from '../src/render/quality';

describe('paliers de qualité', () => {
  it('plafonne le plateau à 2048 px sur iPhone et iPad, pas ailleurs', () => {
    expect(forDevice(TIERS.high, true).boardTexture).toBe(2048);
    expect(forDevice(TIERS.high, false).boardTexture).toBe(4096);
    expect(forDevice(TIERS.low, true).boardTexture).toBe(1024);
    expect(isIOS({ userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X)' })).toBe(true);
    expect(isIOS({ userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)', platform: 'MacIntel', maxTouchPoints: 5 })).toBe(true);
    expect(isIOS({ userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)', platform: 'MacIntel', maxTouchPoints: 0 })).toBe(false);
    expect(isIOS({ userAgent: 'Mozilla/5.0 (Linux; Android 14; Pixel 7)' })).toBe(false);
  });

  it('laisse couper chaque effet du palier haut sans en ajouter aux autres paliers', () => {
    const off = withEffects(TIERS.high, { ao: false, smaa: false, softShadows: false });
    expect([off.ao, off.smaa, off.shadows]).toEqual([false, false, 'pcf']);
    expect(withEffects(TIERS.medium, ALL_EFFECTS)).toEqual(TIERS.medium);
  });
});
