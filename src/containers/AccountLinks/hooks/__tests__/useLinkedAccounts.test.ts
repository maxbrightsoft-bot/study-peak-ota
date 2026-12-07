import { createElement, useEffect } from 'react'
import { toast } from '@/utils/helpers'
import { act, create } from 'react-test-renderer'
import useLinkedAccounts from '../useLinkedAccounts'

const mockT = (k: string) => k
jest.mock('react-i18next', () => ({ useTranslation: () => ({ t: mockT }) }))
jest.mock('@react-navigation/native', () => {
  const { useEffect: useEffectMock } = jest.requireActual('react')
  return {
    useNavigation: () => ({ goBack: jest.fn() }),
    useFocusEffect: (cb: () => void) => useEffectMock(cb, [cb])
  }
})
jest.mock('@react-native-google-signin/google-signin', () => ({
  GoogleSignin: {},
  isErrorWithCode: () => false,
  isSuccessResponse: () => false,
  statusCodes: {}
}))
jest.mock('@invertase/react-native-apple-authentication', () => ({ __esModule: true, default: {} }))
jest.mock('@/utils/helpers', () => ({
  decodeJwtPayload: jest.fn(),
  getErrorMessage: () => 'error',
  toast: { error: jest.fn(), success: jest.fn() }
}))

const mockGetAccountLinks = jest.fn()
jest.mock('../../apiClients', () => ({
  getAccountLinksApi: () => mockGetAccountLinks(),
  linkAppleAccountApi: jest.fn(),
  linkGoogleAccountApi: jest.fn(),
  sendUnlinkGoogleCodeApi: jest.fn(),
  unlinkAccountApi: jest.fn(),
  unlinkGoogleAccountApi: jest.fn()
}))

const mockAuthState: { user: { id: number } } = { user: { id: 1 } }
jest.mock('@/store/useAuthStore', () => ({
  __esModule: true,
  default: (selector: (s: unknown) => unknown) => selector(mockAuthState)
}))

const LINKS_A = { hasPassword: true, links: [{ provider: 'Google', email: 'a@x.com' }] }
const LINKS_B = { hasPassword: false, links: [] }

type Hook = ReturnType<typeof useLinkedAccounts>

const setup = () => {
  const ref: { current?: Hook } = {}
  const Host = () => {
    ref.current = useLinkedAccounts()
    useEffect(() => undefined)
    return null
  }
  let renderer: ReturnType<typeof create>
  act(() => {
    renderer = create(createElement(Host))
  })
  return {
    hook: () => ref.current as Hook,
    unmount: () =>
      act(() => {
        renderer.unmount()
      }),
    rerender: () =>
      act(() => {
        renderer.update(createElement(Host))
      })
  }
}

const flush = () => act(async () => { await Promise.resolve() })

beforeEach(() => {
  jest.clearAllMocks()
  mockAuthState.user = { id: 1 }
})

describe('useLinkedAccounts', () => {
  test('reloads when the user id changes and drops the previous links', async () => {
    mockGetAccountLinks.mockResolvedValueOnce({ data: LINKS_A })
    const { hook, rerender } = setup()
    await flush()
    expect(hook().links).toEqual(LINKS_A)

    mockAuthState.user = { id: 2 }
    mockGetAccountLinks.mockResolvedValueOnce({ data: LINKS_B })
    rerender()
    expect(hook().links).toBeUndefined()
    await flush()
    expect(mockGetAccountLinks).toHaveBeenCalledTimes(2)
    expect(hook().links).toEqual(LINKS_B)
  })

  test('reports loadError on a failed load and clears it when load() succeeds', async () => {
    mockGetAccountLinks.mockRejectedValueOnce(new Error('x'))
    const { hook } = setup()
    await flush()
    expect(hook().loadError).toBe(true)
    expect(hook().links).toBeUndefined()

    mockGetAccountLinks.mockResolvedValueOnce({ data: LINKS_A })
    await act(async () => {
      await hook().load()
    })
    expect(hook().loadError).toBe(false)
    expect(hook().links).toEqual(LINKS_A)
  })

  test('a stale response resolving after the newer one does not overwrite links', async () => {
    let resolveA: (v: unknown) => void = () => undefined
    mockGetAccountLinks.mockReturnValueOnce(new Promise(r => (resolveA = r)))
    const { hook, rerender } = setup()

    mockAuthState.user = { id: 2 }
    mockGetAccountLinks.mockResolvedValueOnce({ data: LINKS_B })
    rerender()
    await flush()
    expect(hook().links).toEqual(LINKS_B)

    await act(async () => {
      resolveA({ data: LINKS_A })
    })
    expect(hook().links).toEqual(LINKS_B)
  })

  test('a stale rejection does not set loadError or toast over the newer state', async () => {
    let rejectA: (e: unknown) => void = () => undefined
    mockGetAccountLinks.mockReturnValueOnce(new Promise((_, rej) => (rejectA = rej)))
    const { hook, rerender } = setup()

    mockAuthState.user = { id: 2 }
    mockGetAccountLinks.mockResolvedValueOnce({ data: LINKS_B })
    rerender()
    await flush()

    await act(async () => {
      rejectA(new Error('x'))
    })
    expect(hook().loadError).toBe(false)
    expect(hook().links).toEqual(LINKS_B)
    expect(toast.error).not.toHaveBeenCalled()
  })

  test('a response arriving after unmount does nothing', async () => {
    let resolveA: (v: unknown) => void = () => undefined
    mockGetAccountLinks.mockReturnValueOnce(new Promise(r => (resolveA = r)))
    const { hook, unmount } = setup()
    unmount()
    await act(async () => {
      resolveA({ data: LINKS_A })
    })
    expect(hook().links).toBeUndefined()
  })
})
