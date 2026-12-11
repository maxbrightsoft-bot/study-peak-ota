import { useEffect, useRef } from 'react'
import { AccessibilityInfo, Text } from 'react-native'

// After the dialog has been laid out, or the screen reader ignores the request.
const FOCUS_DELAY_MS = 300

/** Put the returned ref on a dialog's title (or its text when it has none): the screen reader moves to it when the dialog opens (ModalBase is not a native modal). */
export const useDialogFocus = (isOpen: boolean) => {
  const titleRef = useRef<Text>(null)

  useEffect(() => {
    if (!isOpen) return
    const timer = setTimeout(() => {
      titleRef.current && AccessibilityInfo.sendAccessibilityEvent(titleRef.current, 'focus')
    }, FOCUS_DELAY_MS)
    return () => clearTimeout(timer)
  }, [isOpen])

  return titleRef
}
