import { expect, it } from 'vitest';
import { isAllergyNote } from './allergy.ts';

it.each([
  'Allergic to nuts',
  'NUT ALLERGY!!',
  'alergi kacang',
  'saya ada alahan telur',
  '我对花生过敏',
  'no peanuts please',
  'No dairy',
  "can't have milk",
  'can’t eat eggs',
  'tak boleh makan kacang',
  'lactose intolerant',
  'coeliac',
  'gluten free please',
  'tanpa kacang'
])('%s stands out', (n) => expect(isAllergyNote(n)).toBe(true));

it.each([
  null,
  undefined,
  '',
  'Less ice please',
  'extra hot',
  'no sugar',
  'kurang manis',
  'no straw',
  '少冰'
])('%s stays plain', (n) => expect(isAllergyNote(n)).toBe(false));
