/**
 * Liens d'invitation au mode en ligne : https://…/?salon=ABCDE
 * Ouvrir le lien affiche l'écran « En ligne » avec l'invitation, prête à rejoindre.
 */
export const INVITE_PARAM = 'salon';
const CODE = /^[A-Z]{5}$/;

/** Lien d'invitation vers le salon `code`, sur la page `page` (sans ses autres paramètres, comme ?q= ou ?debug). */
export function inviteUrl(code: string, page: string): string {
  const u = new URL(page);
  u.search = '';
  u.hash = '';
  u.searchParams.set(INVITE_PARAM, code.toUpperCase());
  return u.href;
}

/** Code du salon porté par le lien, ou null s'il n'y en a pas (ou s'il est mal formé). */
export function readInvite(page: string): string | null {
  const c = (new URL(page).searchParams.get(INVITE_PARAM) ?? '').trim().toUpperCase();
  return CODE.test(c) ? c : null;
}

/** La même adresse sans l'invitation (les autres paramètres sont gardés). */
export function withoutInvite(page: string): string {
  const u = new URL(page);
  u.searchParams.delete(INVITE_PARAM);
  return u.href;
}
