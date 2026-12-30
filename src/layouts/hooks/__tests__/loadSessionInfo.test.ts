import { bumpSessionEpoch } from '@/services/auth/sessionEpoch'
import { loadSessionInfo } from '../loadSessionInfo'

jest.mock('@/containers/Login/apiClients/accountService', () => ({
  getInfo: jest.fn(),
  getSuperAdminInfoFromWeb: jest.fn()
}))
const { getInfo: mockGetInfo } = jest.requireMock('@/containers/Login/apiClients/accountService') as Record<string, jest.Mock>
jest.mock('@/utils/helpers', () => ({
  getAccessToken: jest.fn(() => Promise.resolve('token')),
  getAcademyDomain: jest.fn(() => Promise.resolve('academy-a')),
  getLearningSpace: jest.fn(() => Promise.resolve(false))
}))

const logout = jest.fn(() => Promise.resolve())
const setUserCustom = jest.fn(() => Promise.resolve())
const setLoadingWithoutOverlay = jest.fn()
const deps = { userId: null, logout, setUserCustom, setLoadingWithoutOverlay }

const flush = () => new Promise((r) => setImmediate(r))

beforeEach(() => {
  jest.clearAllMocks()
})

describe('loadSessionInfo', () => {
  test('a stale getInfo 401 after a switch neither logs out nor touches the overlay', async () => {
    let fail: (e: unknown) => void = () => {}
    mockGetInfo.mockImplementation(() => new Promise((_r, reject) => { fail = reject }))

    const pending = loadSessionInfo(deps)
    await flush()
    // The switch starts a new session (and owns the loading overlay from now on).
    bumpSessionEpoch()
    setLoadingWithoutOverlay.mockClear()
    fail({ response: { status: 401 } })
    await pending

    expect(logout).not.toHaveBeenCalled()
    expect(setLoadingWithoutOverlay).not.toHaveBeenCalled()
  })

  test('a stale getInfo success after a switch writes no user', async () => {
    let succeed: (v: unknown) => void = () => {}
    mockGetInfo.mockImplementation(() => new Promise((r) => { succeed = r }))

    const pending = loadSessionInfo(deps)
    await flush()
    bumpSessionEpoch()
    setLoadingWithoutOverlay.mockClear()
    succeed({ data: { id: 1 } })
    await pending

    expect(setUserCustom).not.toHaveBeenCalled()
    expect(setLoadingWithoutOverlay).not.toHaveBeenCalled()
  })

  test('a current 401 still logs out and clears the overlay', async () => {
    mockGetInfo.mockRejectedValue({ response: { status: 401 } })

    await loadSessionInfo(deps)

    expect(logout).toHaveBeenCalledTimes(1)
    expect(setLoadingWithoutOverlay).toHaveBeenLastCalledWith(false)
  })
})
