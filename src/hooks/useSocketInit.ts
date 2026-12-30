import { useEffect } from 'react'
import { getAccessToken, getAcademyDomain, getLearningSpace, checkIsParent } from '@/utils/helpers'
import { initSocket, updateSocketToken, disconnectSocket } from '@/services'
import { ensureValidToken } from '@/services/api/apiClient'
import useAuthStore from '@/store/useAuthStore'

export const useSocketInit = () => {
  const user = useAuthStore(state => state.user)
  const isParent = checkIsParent(user?.roles ?? [])

  useEffect(() => {
    if (!user?.id || isParent) {
      disconnectSocket()
      return
    }

    let socketInstance: any = null
    let authRetryCount = 0
    let retryTimer: ReturnType<typeof setTimeout> | null = null
    let cancelled = false

    const handleConnect = () => {
      authRetryCount = 0
      console.log('[SocketInit] SOCKET CONNECTED', socketInstance?.id)
    }

    const handleConnectError = async (err: any) => {
      console.log('[SocketInit] CONNECT ERROR', err?.message)
      const msg = err?.message?.toLowerCase() || ''
      if (
        !cancelled &&
        authRetryCount < 3 &&
        (msg.includes('auth') || msg.includes('token') || msg.includes('unauthorized'))
      ) {
        authRetryCount += 1
        const attempt = authRetryCount
        const freshToken = await ensureValidToken(0)
        if (cancelled) return
        const currentAuthToken = (socketInstance?.auth as any)?.token
        if (freshToken && freshToken !== currentAuthToken) {
          if (retryTimer) clearTimeout(retryTimer)
          retryTimer = setTimeout(() => {
            if (!cancelled) {
              updateSocketToken(freshToken)
            }
          }, 1000 * attempt)
        }
      }
    }

    const startSocket = async () => {
      const socket = await initSocket()
      if (cancelled) return
      socketInstance = socket

      const token = await getAccessToken()
      if (cancelled) return
      if (!token) {
        console.log('[SocketInit] No token found, skipping socket connect')
        return
      }

      const storeUser = useAuthStore.getState().user
      const storedAcademyDomain = await getAcademyDomain()
      if (cancelled) return
      const academyDomain = storeUser?.academyDomain || storedAcademyDomain || ''
      const isLearningSpace = storeUser?.isLearningSpace ?? (await getLearningSpace())
      if (cancelled) return

      socket.auth = {
        token,
        academyDomain,
        super: `${!isLearningSpace && !academyDomain}`
      }

      socket.off('connect', handleConnect)
      socket.off('connect_error', handleConnectError)
      socket.on('connect', handleConnect)
      socket.on('connect_error', handleConnectError)

      if (socket.connected) {
        socket.disconnect()
      }
      socket.connect()
    }

    startSocket()

    return () => {
      cancelled = true
      if (retryTimer) clearTimeout(retryTimer)
      if (socketInstance) {
        socketInstance.off('connect', handleConnect)
        socketInstance.off('connect_error', handleConnectError)
      }
    }
  }, [user?.id, user?.academyDomain, isParent])
}
