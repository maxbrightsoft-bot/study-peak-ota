import { useEffect, useRef } from 'react'
import { AppState } from 'react-native'
import NetInfo from '@react-native-community/netinfo'

/** Calls `onReconnect` when the network goes from lost to back, and when the app returns to the foreground. */
const useOnReconnect = (onReconnect: () => void, enabled: boolean) => {
  const callbackRef = useRef(onReconnect)
  callbackRef.current = onReconnect

  useEffect(() => {
    if (!enabled) return
    let wasOnline: boolean | undefined
    const unsubscribeNet = NetInfo.addEventListener(state => {
      const isOnline = !!state.isConnected && state.isInternetReachable !== false
      // The first report is the state on subscribing, not a change.
      if (wasOnline === false && isOnline) callbackRef.current()
      wasOnline = isOnline
    })
    const appStateSub = AppState.addEventListener('change', next => {
      if (next === 'active') callbackRef.current()
    })
    return () => {
      unsubscribeNet()
      appStateSub.remove()
    }
  }, [enabled])
}

export default useOnReconnect
