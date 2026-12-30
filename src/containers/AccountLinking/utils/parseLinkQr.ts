// The student's link QR encodes `touchstudy-link:<key>` (one-time key from generate-code).
// The feature has not shipped yet, so the old `<email>_<code>` format is not accepted.
export const LINK_QR_PREFIX = 'touchstudy-link:'

export function parseLinkQr(data: string): { key: string } | null {
  const text = (data || '').trim()
  if (!text.startsWith(LINK_QR_PREFIX)) return null
  const key = text.slice(LINK_QR_PREFIX.length).trim()
  return key ? { key } : null
}
