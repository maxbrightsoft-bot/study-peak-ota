import { useEffect } from 'react'
import { AccessibilityInfo } from 'react-native'

/** The screen reader reads the message when it appears (Android does not read a new `alert` by itself). */
export const useAnnounce = (message?: string) => {
  useEffect(() => {
    if (message) AccessibilityInfo.announceForAccessibility(message)
  }, [message])
}
