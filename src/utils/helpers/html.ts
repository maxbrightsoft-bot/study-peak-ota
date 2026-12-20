// Pure (no native modules), so it can be imported from pure helpers and their jest tests.
export const stripHtml = (html?: string): string => {
  if (!html) return ''
  return html
    .replace(/<\/(p|div|h[1-6]|li|tr|table|blockquote)>|<(br|hr)\s*\/?>/gi, ' ')
    .replace(/<[^>]+>/g, '')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&#(\d+);/g, (_, code) => String.fromCharCode(Number(code)))
    .replace(/\s+/g, ' ')
    .trim()
}

const BLANK_TAG = /<\/?[a-zA-Z!][^>]*>/g
const BLANK_ENTITY = /&nbsp;|&#160;|&#xA0;|&#8203;|&#x200B;|&#65279;|&#xFEFF;/gi
const MATH_CONTENT = /<math|data-latex|math-chip|<img/i

/** A text answer box is blank when no text and no math/image is left after removing tags, &nbsp;, \u00A0, \u200B, \uFEFF and spaces. */
export const isBlankTextAnswer = (html?: string): boolean => {
  if (!html) return true
  if (MATH_CONTENT.test(html)) return false
  // Same steps as web (textAnswer.ts) and BE (QuestionAnswerHelper.cs): tags, then invisible entities and characters.
  return html.replace(BLANK_TAG, '').replace(BLANK_ENTITY, '').replace(/[\s\u00A0\u200B\uFEFF]/g, '').length === 0
}
