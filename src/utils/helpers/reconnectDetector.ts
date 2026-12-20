import type { NetInfoState } from '@react-native-community/netinfo'

/** Reachability false for at least this long counts as an outage (a shorter flicker is not a reconnect on return). */
const NET_OUTAGE_MS = 1500

/**
 * Takes the NetInfo events of one subscription and calls onReconnect on a real offline to online change: not for the
 * first event, nor for a repeat while online. No connection at all is an outage; "no internet" only after NET_OUTAGE_MS.
 */
export const createReconnectDetector = (onReconnect: () => void): ((state: NetInfoState) => void) => {
  let wasOffline = false
  let unreachableSince: number | null = null
  return state => {
    if (state.isConnected === false) {
      wasOffline = true
      unreachableSince = null
      return
    }
    if (state.isInternetReachable === false) {
      if (unreachableSince === null) unreachableSince = Date.now()
      else if (Date.now() - unreachableSince >= NET_OUTAGE_MS) wasOffline = true
      return
    }
    if (unreachableSince !== null && Date.now() - unreachableSince >= NET_OUTAGE_MS) wasOffline = true
    unreachableSince = null
    if (wasOffline && state.isConnected && state.isInternetReachable) {
      wasOffline = false
      onReconnect()
    }
  }
}
