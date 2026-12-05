// Characters that input formatters (phone numbers, codes) insert or remove on their own.
const SEPARATOR = /[\s\-().+/]/;

const isSignificant = (char: string) => !SEPARATOR.test(char);

/** Caret position right after the user's edit, derived from the text before and after it. */
export const getCaretAfterEdit = (prev: string, next: string): number => {
  let prefix = 0;
  while (
    prefix < prev.length &&
    prefix < next.length &&
    prev[prefix] === next[prefix]
  )
    prefix++;

  const maxSuffix = Math.min(prev.length, next.length) - prefix;
  let suffix = 0;
  while (
    suffix < maxSuffix &&
    prev[prev.length - 1 - suffix] === next[next.length - 1 - suffix]
  )
    suffix++;

  return next.length - suffix;
};

/** Keeps the caret after the same number of non-separator characters once the text has been reformatted. */
export const mapCaretToFormatted = (
  typed: string,
  caret: number,
  formatted: string,
): number => {
  let remaining = 0;
  for (let i = 0; i < caret && i < typed.length; i++) {
    if (isSignificant(typed[i])) remaining++;
  }
  if (remaining === 0) return 0;

  for (let i = 0; i < formatted.length; i++) {
    if (isSignificant(formatted[i])) remaining--;
    if (remaining === 0) return i + 1;
  }
  return formatted.length;
};
