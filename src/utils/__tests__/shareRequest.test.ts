import { shareRequest } from '../shareRequest'

it('sends one request for equal calls that wait at the same time, and a new one after it', async () => {
  const send = jest.fn(async () => 'answer')
  expect(await Promise.all([shareRequest('a', send), shareRequest('a', send)])).toEqual(['answer', 'answer'])
  expect(send).toHaveBeenCalledTimes(1)
  await shareRequest('a', send)
  expect(send).toHaveBeenCalledTimes(2)
})

it('sends again after a failure', async () => {
  const send = jest.fn().mockRejectedValueOnce(new Error('Network Error')).mockResolvedValueOnce('answer')
  await expect(shareRequest('a', send)).rejects.toThrow('Network Error')
  await expect(shareRequest('a', send)).resolves.toBe('answer')
})

it('gives up a request that never ends, so the next call sends a new one', async () => {
  jest.useFakeTimers()
  const send = jest.fn().mockReturnValueOnce(new Promise(() => {})).mockResolvedValueOnce('answer')
  const first = shareRequest('a', send).catch((error: Error) => error.message)
  await jest.advanceTimersByTimeAsync(15_000)
  await expect(Promise.race([first, 'still waiting'])).resolves.toMatch(/timeout/)
  await expect(shareRequest('a', send)).resolves.toBe('answer')
  jest.useRealTimers()
})

it('keeps requests with different keys apart', async () => {
  const send = jest.fn(async () => 'answer')
  await Promise.all([shareRequest('a', send), shareRequest('b', send)])
  expect(send).toHaveBeenCalledTimes(2)
})
