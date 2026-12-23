/**
 * Bahasa Malaysia: so far only the chrome around the policy pages (the policies are
 * markdown in ../legal/content). Missing keys fall back to English.
 */
import type { Messages } from './en.ts';

export const ms: Partial<Messages> = {
  'app.retry': 'Cuba lagi',
  'menu.backToMenu': 'Kembali ke menu',
  'legal.nav': 'Polisi',
  'legal.terms': 'Terma',
  'legal.refunds': 'Bayaran balik',
  'legal.privacy': 'Privasi',
  'legal.language': 'Bahasa',
  'legal.draft': 'DRAF — belum disemak',
  'legal.tbp': 'Akan dimaklumkan',
  'legal.loadError': 'Butiran perniagaan tidak dapat dimuatkan. Semak sambungan anda.'
};
