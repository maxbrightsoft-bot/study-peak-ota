import { useCallback, useEffect, useRef } from 'react'

const RETRY_DELAYS_MS = [3000, 10 * 1000]

/**
 * For a reload the screen needs after a failed action: the server may have done it. The same bad network can fail the
 * reload too, and one already on its way may be older than the action, so it is tried again a few times.
 * `reload` answers whether it brought the server's state. `keepAfterUnmount`: go on although the screen closes, for an
 * action sent just before leaving it.
 */
const useReloadUntilDone = (reload: () => Promise<boolean>) => {
  const reloadRef = useRef(reload)
  reloadRef.current = reload
  const runRef = useRef(0)
  const keepRef = useRef(false)
  const timerRef = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)

  useEffect(
    () => () => {
      if (keepRef.current) return
      runRef.current++
      clearTimeout(timerRef.current)
    },
    []
  )

  return useCallback(async (keepAfterUnmount = false) => {
    const run = ++runRef.current
    // A kept run that is not finished stays kept when another failed action asks too.
    keepRef.current ||= keepAfterUnmount
    clearTimeout(timerRef.current)
    const attempt = async (index: number): Promise<void> => {
      const isDone = await reloadRef.current()
      if (run !== runRef.current) return
      if (isDone || index >= RETRY_DELAYS_MS.length) keepRef.current = false
      else
        timerRef.current = setTimeout(
          () => void attempt(index + 1),
          RETRY_DELAYS_MS[index]
        )
    }
    await attempt(0)
  }, [])
}

export default useReloadUntilDone
