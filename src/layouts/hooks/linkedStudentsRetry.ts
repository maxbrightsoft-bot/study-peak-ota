import type { AppStateStatus } from 'react-native'
import useAuthStore from '@/store/useAuthStore'
import { isAcademySwitchInFlight } from '@/services/auth/academySwitchState'
import type { UserResponse } from '@/utils/types'

type SetUserCustom = (user: UserResponse | null) => Promise<void>

/**
 * AppState listener: the parent finished loading without children because `linked-students` failed, so retry when the
 * app is back. One retry at a time: iOS toggles inactive -> active (Face ID, Control Center) while the first is loading.
 */
export const createLinkedStudentsRetry = (setUserCustom: SetUserCustom) => {
  let isRetrying = false
  return (nextAppState: AppStateStatus) => {
    // An academy switch loads the next session's children itself; reloading the current user now would race it.
    if (nextAppState !== 'active' || isRetrying || isAcademySwitchInFlight()) return
    const { linkedStudentsLoadFailed, user } = useAuthStore.getState()
    if (!linkedStudentsLoadFailed || !user) return
    isRetrying = true
    setUserCustom(user)
      .catch(() => {})
      .finally(() => {
        isRetrying = false
      })
  }
}
