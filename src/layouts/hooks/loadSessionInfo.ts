import { getInfo, getSuperAdminInfoFromWeb } from '@/containers/Login/apiClients/accountService'
import { getSessionEpoch } from '@/services/auth/sessionEpoch'
import { getAcademyDomain, getAccessToken, getLearningSpace } from '@/utils/helpers'
import { Role } from '@/utils/enums'
import type { UserResponse } from '@/utils/types'

export type LoadSessionInfoDeps = {
  /** The user id the caller sees; the info is loaded only when there is none yet. */
  userId?: number | string | null
  logout: () => Promise<void>
  setUserCustom: (user: UserResponse | null) => Promise<void>
  setLoadingWithoutOverlay: (isLoading: boolean) => void
}

/** Loads the signed-in user's info when the app has a token but no user yet (start-up, back from background). */
export const loadSessionInfo = async ({ userId, logout, setUserCustom, setLoadingWithoutOverlay }: LoadSessionInfoDeps) => {
  const token = await getAccessToken()
  if (!token) {
    await logout()
    return
  }

  if (userId) return

  // A switch or logout while this loads owns the session: never log it out or overwrite it from here.
  const epoch = getSessionEpoch()
  setLoadingWithoutOverlay(true)
  try {
    const isLearningSpace = await getLearningSpace()
    const isAcademy = !!(await getAcademyDomain())

    const info =
      isAcademy || isLearningSpace ? await getInfo(Role.Student, isLearningSpace) : await getSuperAdminInfoFromWeb()
    if (getSessionEpoch() !== epoch) return
    if (!info.data) {
      await logout()
      return
    }

    await setUserCustom(info.data)
  } catch (err: unknown) {
    if (getSessionEpoch() !== epoch) return
    if ((err as { response?: { status?: number } })?.response?.status === 401) {
      await logout()
    } else {
      // Status or message only: the axios error carries the request headers (Authorization).
      const e = err as { response?: { status?: number }; message?: string }
      console.warn('loadInfo failed without 401, preserving session:', e?.response?.status ?? e?.message)
    }
  } finally {
    // After a switch or logout the overlay belongs to that flow: do not hide it under it.
    if (getSessionEpoch() === epoch) setLoadingWithoutOverlay(false)
  }
}
