import { describe, expect, it } from 'vitest';
import { inviteUrl, readInvite, withoutInvite } from '../src/net/invite';

describe('lien d’invitation', () => {
  it('porte le code du salon, sans les paramètres de la page d’origine', () => {
    const url = inviteUrl('fghjk', 'https://ludo.example/jeu/?q=low&debug#x');
    expect(url).toBe('https://ludo.example/jeu/?salon=FGHJK');
    expect(readInvite(url)).toBe('FGHJK');
  });

  it('lit le code quelle que soit la casse, et refuse un code mal formé', () => {
    expect(readInvite('https://ludo.example/?salon=abcde')).toBe('ABCDE');
    expect(readInvite('https://ludo.example/?salon=%20ABCDE%20')).toBe('ABCDE');
    expect(readInvite('https://ludo.example/?salon=ABC')).toBeNull();
    expect(readInvite('https://ludo.example/?salon=ABCD1')).toBeNull();
    expect(readInvite('https://ludo.example/')).toBeNull();
  });

  it('retire l’invitation de l’adresse en gardant le reste', () => {
    expect(withoutInvite('https://ludo.example/?salon=ABCDE&q=low')).toBe('https://ludo.example/?q=low');
    expect(withoutInvite('https://ludo.example/?salon=ABCDE')).toBe('https://ludo.example/');
  });
});
