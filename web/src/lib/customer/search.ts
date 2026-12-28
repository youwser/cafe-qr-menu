/**
 * Menu search the way people order (outside review L4): "ice latte", "teh ais", "kopi
 * peng", 冰拿铁. Hot and iced are options, not names, so they are matched against what
 * the item can be served as; drink words also match their English / Malay / Chinese forms.
 */

export interface SearchTerm {
  word: string;
  /** Set for "iced" / "hot" words. */
  temp?: 'iced' | 'hot';
  /** Other ways to say it: matched at the start of a word ("tea" is not in "steamed"). */
  also?: string[];
}

const ICED = ['iced', 'ice', 'ais', 'peng', 'sejuk', 'cold', '冰', '冻'];
const HOT = ['hot', 'panas', '热', '烫'];
const SAME = [
  ['coffee', 'kopi', '咖啡'],
  ['tea', 'teh', '茶'],
  ['milk', 'susu', '奶'],
  ['chocolate', 'coklat', '巧克力']
];
/** Chinese is written without spaces: 冰拿铁 is two terms. */
const CJK_TEMP = /[冰冻热烫]/g;

/** @param query already normalised (lower case, single spaces). */
export function searchTerms(query: string): SearchTerm[] {
  return query
    .replace(CJK_TEMP, ' $& ')
    .split(' ')
    .filter(Boolean)
    .map((word) => {
      if (ICED.includes(word)) return { word, temp: 'iced' };
      if (HOT.includes(word)) return { word, temp: 'hot' };
      const also = SAME.find((g) => g.includes(word));
      return also ? { word, also } : { word };
    });
}

const starts = (hay: string, word: string) =>
  /^[a-z]/.test(word) ? ` ${hay}`.includes(` ${word}`) : hay.includes(word);

export function matchesTerm(
  term: SearchTerm,
  item: { has_temp?: boolean; iced_only?: boolean },
  names: string,
  all: string
): boolean {
  if (term.temp) {
    const served =
      term.temp === 'iced' ? item.has_temp || item.iced_only : item.has_temp && !item.iced_only;
    // or the word is in the name itself ("Cold Brew")
    return !!served || starts(names, term.word);
  }
  return term.also ? term.also.some((w) => starts(all, w)) : all.includes(term.word);
}
