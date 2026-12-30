/**
 * What may be logged of an error: its HTTP status, else its message. Never the whole error: an axios error carries the
 * request config and headers (Authorization), a sign-in error can carry account details.
 */
export const errorSummary = (error: unknown): number | string | undefined => {
  const e = error as { response?: { status?: number }; message?: string } | null | undefined
  return e?.response?.status ?? e?.message
}
