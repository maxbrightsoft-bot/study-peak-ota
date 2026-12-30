import { getLinkedStudentsForParentApi } from '@/containers/AccountLinking/apiClients'
import { UserResponse } from '@/utils/types'
import { bumpSessionEpoch } from '@/services/auth/sessionEpoch'
import useAuthStore from '../useAuthStore'

// jest-expo does not transform immer's ESM build; a shallow draft is enough for these setters.
jest.mock('zustand/middleware/immer', () => ({
  immer:
    (initializer: (set: unknown, get: unknown, api: unknown) => unknown) =>
    (set: (fn: (s: object) => object) => void, get: unknown, api: unknown) =>
      initializer(
        (partial: unknown) =>
          set((state: object) => {
            if (typeof partial !== 'function') return { ...state, ...(partial as object) }
            const draft: Record<string, unknown> = { ...state }
            const result: unknown = Reflect.apply(partial, undefined, [draft])
            return (result as object | undefined) ?? draft
          }),
        get,
        api
      )
}))

jest.mock('@react-native-async-storage/async-storage', () =>
  jest.requireActual('@react-native-async-storage/async-storage/jest/async-storage-mock')
)
jest.mock('@pusher/pusher-websocket-react-native', () => ({ Pusher: { getInstance: jest.fn() } }))
jest.mock('@react-native-google-signin/google-signin', () => ({ GoogleSignin: { signOut: jest.fn() } }))
jest.mock('@react-native-firebase/crashlytics', () => () => ({ setUserId: jest.fn(), setAttributes: jest.fn() }))
jest.mock('@/services/socket', () => ({ disconnectSocket: jest.fn() }))
jest.mock('@/services/api/apiClient', () => ({ api: { post: jest.fn() } }))
jest.mock('@/services/auth/deviceBinding', () => ({ discardRefreshTokenIfRestored: jest.fn() }))
jest.mock('@/containers/Login/apiClients/authTokenService', () => ({ apiRevokeToken: jest.fn() }))
jest.mock('@/utils/helpers/pusher', () => ({
  autoReconnectPusher: jest.fn(),
  setPusherDisconnectRequested: jest.fn()
}))
jest.mock('@/utils/helpers', () => ({
  getRefreshToken: jest.fn(),
  toast: { error: jest.fn(), dismiss: jest.fn() }
}))
jest.mock('@/utils/storage', () => ({ getDataStorage: jest.fn() }))
jest.mock('@/containers/AccountLinking/apiClients', () => ({ getLinkedStudentsForParentApi: jest.fn() }))

const getLinked = getLinkedStudentsForParentApi as jest.Mock

const parent = { id: 7, roles: ['Parent'], academyDomain: 'sample' } as unknown as UserResponse

beforeEach(() => {
  jest.clearAllMocks()
  jest.spyOn(console, 'error').mockImplementation(() => {})
  useAuthStore.setState({
    user: null,
    linkedStudents: [],
    parentViewMode: null,
    isUserCustomLoaded: false,
    linkedStudentsLoadFailed: false
  })
})

describe('setUserCustom', () => {
  test('parent with linked-students failing still finishes loading', async () => {
    getLinked.mockRejectedValue(Object.assign(new Error('Network Error'), { config: { headers: { Authorization: 'x' } } }))

    await useAuthStore.getState().setUserCustom(parent)

    const s = useAuthStore.getState()
    expect(s.isUserCustomLoaded).toBe(true)
    expect(s.user).toEqual(parent)
    expect(s.linkedStudents).toEqual([])
    expect(s.parentViewMode).toBeNull()
    expect(s.linkedStudentsLoadFailed).toBe(true)
  })

  test('a later success clears linkedStudentsLoadFailed', async () => {
    useAuthStore.setState({ linkedStudentsLoadFailed: true })
    getLinked.mockResolvedValue({ data: { data: [{ id: 11, studentSuperId: 21, studentName: 'A' }] } })

    await useAuthStore.getState().setUserCustom(parent)

    const s = useAuthStore.getState()
    expect(s.linkedStudentsLoadFailed).toBe(false)
    expect(s.isUserCustomLoaded).toBe(true)
    expect(s.parentViewMode?.linkId).toBe(11)
  })

  test('refreshFailureKeepsList: a loaded parent whose refresh fails keeps the list and the child, and only sets the flag', async () => {
    getLinked.mockResolvedValueOnce({ data: { data: [{ id: 11, studentSuperId: 21, studentName: 'A' }, { id: 12, studentSuperId: 22, studentName: 'B' }] } })
    useAuthStore.setState({ selectedStudentSuperId: 22 })
    await useAuthStore.getState().setUserCustom(parent)
    const loaded = useAuthStore.getState()
    expect(loaded.parentViewMode?.linkId).toBe(12)

    getLinked.mockRejectedValueOnce(new Error('Network Error'))
    await useAuthStore.getState().setUserCustom(parent)

    const s = useAuthStore.getState()
    expect(s.linkedStudentsLoadFailed).toBe(true)
    expect(s.linkedStudents).toEqual(loaded.linkedStudents)
    expect(s.parentViewMode).toEqual(loaded.parentViewMode)
    expect(s.selectedStudentSuperId).toBe(22)
  })

  test('switchFailureDropsOldList: a failed load after an academy switch does not keep the other academy list', async () => {
    getLinked.mockResolvedValueOnce({ data: { data: [{ id: 11, studentSuperId: 21, studentName: 'A' }] } })
    await useAuthStore.getState().setUserCustom(parent)

    getLinked.mockRejectedValueOnce(new Error('Network Error'))
    await useAuthStore.getState().setUserCustom({ ...parent, academyDomain: 'other' } as UserResponse)

    const s = useAuthStore.getState()
    expect(s.linkedStudents).toEqual([])
    expect(s.parentViewMode).toBeNull()
    expect(s.linkedStudentsLoadFailed).toBe(true)
  })

  test('a failed load after moving to the study space does not keep the academy list', async () => {
    getLinked.mockResolvedValueOnce({ data: { data: [{ id: 11, studentSuperId: 21, studentName: 'A' }] } })
    await useAuthStore.getState().setUserCustom(parent)

    getLinked.mockRejectedValueOnce(new Error('Network Error'))
    await useAuthStore.getState().setUserCustom({ ...parent, academyDomain: '', isLearningSpace: true } as UserResponse)

    expect(useAuthStore.getState().linkedStudents).toEqual([])
  })

  test('dropSelectsFirstRemaining: dropping the selected child selects the first child left', async () => {
    getLinked.mockResolvedValueOnce({ data: { data: [{ id: 11, studentSuperId: 21 }, { id: 12, studentSuperId: 22 }] } })
    useAuthStore.setState({ selectedStudentSuperId: 22 })
    await useAuthStore.getState().setUserCustom(parent)

    useAuthStore.getState().dropLinkedStudent(12)

    const s = useAuthStore.getState()
    expect(s.linkedStudents.map((item) => item.id)).toEqual([11])
    expect(s.parentViewMode?.linkId).toBe(11)
    expect(s.parentViewMode?.studentAcademyDomain).toBe('sample')
    expect(s.selectedStudentSuperId).toBe(21)
  })

  test('dropLinkedStudent removing the only child clears the selection that pointed at it', async () => {
    getLinked.mockResolvedValueOnce({ data: { data: [{ id: 12, studentSuperId: 22 }] } })
    await useAuthStore.getState().setUserCustom(parent)

    useAuthStore.getState().dropLinkedStudent(12)

    const s = useAuthStore.getState()
    expect(s.linkedStudents).toEqual([])
    expect(s.parentViewMode).toBeNull()
    expect(s.selectedStudentSuperId).toBeNull()
  })

  test('dropLinkedStudent of another child keeps the selection', async () => {
    getLinked.mockResolvedValueOnce({ data: { data: [{ id: 11, studentSuperId: 21 }, { id: 12, studentSuperId: 22 }] } })
    useAuthStore.setState({ selectedStudentSuperId: 22 })
    await useAuthStore.getState().setUserCustom(parent)

    useAuthStore.getState().dropLinkedStudent(11)

    const s = useAuthStore.getState()
    expect(s.parentViewMode?.linkId).toBe(12)
    expect(s.selectedStudentSuperId).toBe(22)
  })

  test('childSwitchFailedListViewMode: a same-academy child switch with a failed list shows the new child', async () => {
    getLinked.mockResolvedValueOnce({ data: { data: [{ id: 11, studentSuperId: 21, studentName: 'A' }, { id: 12, studentSuperId: 22, studentName: 'B' }] } })
    useAuthStore.setState({ selectedStudentSuperId: 21 })
    await useAuthStore.getState().setUserCustom(parent)
    expect(useAuthStore.getState().parentViewMode?.linkId).toBe(11)

    // The switch picks child B, then its login's setUserCustom cannot load the list.
    useAuthStore.getState().setSelectedStudentSuperId(22)
    getLinked.mockRejectedValueOnce(new Error('Network Error'))
    await useAuthStore.getState().setUserCustom(parent)

    const s = useAuthStore.getState()
    expect(s.linkedStudentsLoadFailed).toBe(true)
    expect(s.selectedStudentSuperId).toBe(22)
    expect(s.parentViewMode?.linkId).toBe(12)
    expect(s.parentViewMode?.studentSuperId).toBe(22)
    expect(s.parentViewMode?.studentName).toBe('B')
  })

  test('first load fails and the retry fails too: parentViewMode stays null', async () => {
    useAuthStore.setState({ selectedStudentSuperId: 22 })
    getLinked.mockRejectedValue(new Error('Network Error'))

    await useAuthStore.getState().setUserCustom(parent)
    await useAuthStore.getState().setUserCustom(parent)

    const s = useAuthStore.getState()
    expect(s.linkedStudentsLoadFailed).toBe(true)
    expect(s.linkedStudents).toEqual([])
    expect(s.parentViewMode).toBeNull()
  })

  test('a failed load that ends after logout does not restore the old user', async () => {
    let fail: (e: Error) => void = () => {}
    getLinked.mockImplementation(() => new Promise((_resolve, reject) => { fail = reject }))

    const pending = useAuthStore.getState().setUserCustom(parent)
    // logout: new session epoch, user cleared
    bumpSessionEpoch()
    useAuthStore.setState({ user: null, isUserCustomLoaded: false })
    fail(new Error('Network Error'))
    await pending

    const s = useAuthStore.getState()
    expect(s.user).toBeNull()
    expect(s.isUserCustomLoaded).toBe(false)
    expect(s.linkedStudentsLoadFailed).toBe(false)
  })

  test('a successful load that ends after logout does not restore the old user', async () => {
    let succeed: (v: unknown) => void = () => {}
    getLinked.mockImplementation(() => new Promise((resolve) => { succeed = resolve }))

    const pending = useAuthStore.getState().setUserCustom(parent)
    bumpSessionEpoch()
    useAuthStore.setState({ user: null, isUserCustomLoaded: false })
    succeed({ data: { data: [{ id: 11, studentSuperId: 21, studentName: 'A' }] } })
    await pending

    const s = useAuthStore.getState()
    expect(s.user).toBeNull()
    expect(s.parentViewMode).toBeNull()
    expect(s.linkedStudents).toEqual([])
  })

  test('the failure log never carries the request headers', async () => {
    getLinked.mockRejectedValue(
      Object.assign(new Error('Request failed'), { response: { status: 500 }, config: { headers: { Authorization: 'Bearer secret' } } })
    )

    await useAuthStore.getState().setUserCustom(parent)

    const logged = JSON.stringify((console.error as jest.Mock).mock.calls)
    expect(logged).not.toContain('secret')
  })
})
