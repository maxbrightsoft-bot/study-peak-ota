import { classifyProbe, isExamGoneError, isJoinConflict, joinFromLobby } from '../helpers'
import { ExamStatus } from '../constants'

// The guest helpers import the app helpers (storage); only isTeacherNotJoinedError is used here
jest.mock('@/utils/helpers', () => ({ getErrorMessage: () => 'generic' }))

const httpError = (status: number, data?: unknown) => ({ response: { status, data } })
const networkError = { message: 'Network Error' }

describe('isExamGoneError', () => {
  it.each([
    [httpError(404), true],
    [httpError(420), true],
    [httpError(409), false],
    [httpError(500), false],
    [networkError, false]
  ])('%j → %s', (error, expected) => {
    expect(isExamGoneError(error)).toBe(expected)
  })
})

describe('isJoinConflict', () => {
  it('409 → true, others → false', () => {
    expect(isJoinConflict(httpError(409))).toBe(true)
    expect(isJoinConflict(httpError(420))).toBe(false)
    expect(isJoinConflict(networkError)).toBe(false)
  })
})

describe('joinFromLobby', () => {
  const joinWith = (...results: unknown[]) => {
    const join = jest.fn()
    results.forEach(result =>
      result instanceof Error || (result as any)?.response || (result as any)?.message
        ? join.mockRejectedValueOnce(result)
        : join.mockResolvedValueOnce(result)
    )
    return join
  }

  it('409 first → resolves, joins once', async () => {
    const join = joinWith(httpError(409))
    await expect(joinFromLobby(join)).resolves.toBeUndefined()
    expect(join).toHaveBeenCalledTimes(1)
  })

  it('404 → rejects, joins once', async () => {
    const join = joinWith(httpError(404))
    await expect(joinFromLobby(join)).rejects.toEqual(httpError(404))
    expect(join).toHaveBeenCalledTimes(1)
  })

  it('network error then 200 → resolves, joins twice', async () => {
    const join = joinWith(networkError, { data: {} })
    await expect(joinFromLobby(join)).resolves.toBeUndefined()
    expect(join).toHaveBeenCalledTimes(2)
  })

  it('network error then 409 → resolves', async () => {
    const join = joinWith(networkError, httpError(409))
    await expect(joinFromLobby(join)).resolves.toBeUndefined()
  })

  it('network error then 500 → rejects', async () => {
    const join = joinWith(networkError, httpError(500))
    await expect(joinFromLobby(join)).rejects.toEqual(httpError(500))
  })
})

describe('classifyProbe', () => {
  it.each([
    [{ ok: true as const, status: ExamStatus.InProgress }, 'enter'],
    [{ ok: true as const, status: ExamStatus.Completed }, 'enter'],
    [{ ok: true as const, status: ExamStatus.Pending }, 'wait'],
    [{ ok: true as const, status: ExamStatus.Pending, isLate: true }, 'enter'],
    [{ ok: false as const, error: httpError(404) }, 'gone'],
    [{ ok: false as const, error: httpError(420) }, 'gone'],
    [{ ok: false as const, error: httpError(420, { errorKey: 'TeacherNotJoined' }) }, 'wait'],
    [{ ok: false as const, error: httpError(409) }, 'wait'],
    [{ ok: false as const, error: networkError }, 'wait']
  ])('%j → %s', (result, expected) => {
    expect(classifyProbe(result)).toBe(expected)
  })
})
