// Short-lived memo of a successful biometric prompt so Settings -> gated screen does not prompt twice.
const RECENT_AUTH_MS = 30000
let lastAuth: { key: string; at: number } | null = null

export const markBiometricAuth = (key: string) => {
  lastAuth = { key, at: Date.now() }
}

export const hasRecentBiometricAuth = (key: string): boolean =>
  lastAuth !== null && lastAuth.key === key && Date.now() - lastAuth.at < RECENT_AUTH_MS

export const clearRecentBiometricAuth = () => {
  lastAuth = null
}
