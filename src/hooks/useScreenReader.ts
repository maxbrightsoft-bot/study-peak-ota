import { useEffect, useState } from 'react'
import { AccessibilityInfo } from 'react-native'

/** True while TalkBack or VoiceOver is on. */
export const useScreenReader = () => {
  const [isOn, setIsOn] = useState<boolean>(false)

  useEffect(() => {
    let isMounted = true
    AccessibilityInfo.isScreenReaderEnabled()
      .then(value => isMounted && setIsOn(!!value))
      .catch(() => {})
    const subscription = AccessibilityInfo.addEventListener('screenReaderChanged', setIsOn)
    return () => {
      isMounted = false
      subscription?.remove()
    }
  }, [])

  return isOn
}
