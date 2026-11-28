import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { recordedExtension, SAMPLE_NAMES } from '../src/audio/audio';

describe('sons enregistrés', () => {
  it('le manifeste couvre exactement les sons du jeu', () => {
    const manifest: string[] = JSON.parse(readFileSync(new URL('../public/audio/manifest.json', import.meta.url), 'utf8'));
    expect([...manifest].sort()).toEqual([...SAMPLE_NAMES].sort());
  });

  it('choisit Ogg si le navigateur le lit, sinon AAC (Safari)', () => {
    expect(recordedExtension(() => 'probably')).toBe('.ogg');
    expect(recordedExtension(() => '')).toBe('.m4a');
  });
});
