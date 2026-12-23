const TIMEOUT_MS = 15 * 1000
const pending = new Map<string, Promise<unknown>>()

/**
 * Several screens ask for the same thing at once: while a request with this key waits, they all get its answer.
 * The api client has no timeout, so a request that hangs is given up here: it must not hold back every later one.
 */
export const shareRequest = <T>(key: string, send: () => Promise<T>): Promise<T> => {
  const waiting = pending.get(key) as Promise<T> | undefined
  if (waiting) return waiting
  let timer: ReturnType<typeof setTimeout>
  const request = Promise.race([
    send(),
    new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new Error('timeout')), TIMEOUT_MS)
    })
  ])
  pending.set(key, request)
  // Registered before the callers wait: when their code goes on, the key is free for a new request.
  const clear = () => {
    clearTimeout(timer)
    pending.delete(key)
  }
  request.then(clear, clear)
  return request
}
