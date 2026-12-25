const WORD_JOINER = '\u2060'

/**
 * Android breaks Korean lines between any two syllables. Joins the characters of each word, so a line breaks at a space;
 * a word longer than the line still breaks. Only for text on screen: give screen readers the original.
 */
export const keepWords = (text: string) =>
  text.replace(/[\uAC00-\uD7A3](?=\S)|\S(?=[\uAC00-\uD7A3])/g, `$&${WORD_JOINER}`)
