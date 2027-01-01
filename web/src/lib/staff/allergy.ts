/**
 * Does a customer's note speak of an allergy? It must never look like "less ice" on the
 * board. English, Malay and Chinese words; a wrong "yes" only makes a note stand out.
 */
const WORDS =
  /allerg|alergi|alahan|alergik|anaphyla|intoleran|c(o)?eliac|epi-?pen|过敏|過敏|敏感|不能吃|不能喝|\b(no|without|tiada|tanpa|tak ?nak|jangan)\s+(pea|hazel|al|wal)?(nuts?|monds?|kacang|dairy|lactose|gluten|eggs?|telur)\b|(can'?t|cannot|tak boleh|tidak boleh)\s+(eat|have|drink|makan|minum|ambil)|(pea|hazel|tree )?nut[- ]free|dairy[- ]free|gluten[- ]free/i;

export function isAllergyNote(note: string | null | undefined): boolean {
  return !!note && WORDS.test(note.replace(/[’‘]/g, "'"));
}
