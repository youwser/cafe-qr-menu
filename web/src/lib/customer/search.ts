/**
 * Menu search the way people order (outside review L4): "ice latte", "teh ais", "kopi
 * peng", 冰拿铁. Hot and iced are options, not names, so they are matched against what
 * the item can be served as ("kosong" the same: no sugar); drink words also match their English / Malay / Chinese forms.
 */

export interface SearchTerm {
  word: string;
  /** Set for "iced" / "hot" words. */
  temp?: 'iced' | 'hot';
  /** "kosong" / 无糖: the drink can be made without sugar. */
  noSugar?: boolean;
  /** Other ways to say it: matched at the start of a word ("tea" is not in "steamed"). */
  also?: string[];
}

const ICED = ['iced', 'ice', 'ais', 'peng', 'sejuk', 'cold', '冰', '冻'];
const HOT = ['hot', 'panas', '热', '烫'];
const NO_SUGAR = ['kosong', '无糖', '不加糖', '走糖'];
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
      if (NO_SUGAR.includes(word)) return { word, noSugar: true };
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
  item: { has_temp?: boolean; iced_only?: boolean; has_sugar?: boolean },
  names: string,
  all: string
): boolean {
  if (term.noSugar) return !!item.has_sugar || all.includes(term.word);
  if (term.temp) {
    const served =
      term.temp === 'iced' ? item.has_temp || item.iced_only : item.has_temp && !item.iced_only;
    // or the word is in the name itself ("Cold Brew")
    return !!served || starts(names, term.word);
  }
  if (term.also) return term.also.some((w) => starts(all, w));
  // one letter ("kopi o") is the start of a word, or it would match nearly everything
  return term.word.length === 1 ? starts(all, term.word) : all.includes(term.word);
}

/** Best first: the name itself, then a name with the words in it, then everything else. */
export function nameRank(query: string, names: readonly string[]): number {
  if (names.includes(query)) return 0;
  if (names.some((n) => n.startsWith(query))) return 1;
  if (names.some((n) => starts(n, query))) return 2;
  return query.split(' ').every((w) => names.some((n) => starts(n, w))) ? 3 : 4;
}
