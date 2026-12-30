import { createElement } from 'react'
import { ActivityIndicator, Text, TouchableOpacity } from 'react-native'
import { act, create } from 'react-test-renderer'
import Home from '../views'

jest.mock('react-i18next', () => ({ useTranslation: () => ({ t: (k: string) => `t:${k}` }) }))
jest.mock('@expo/vector-icons', () => ({ Ionicons: () => null }))
jest.mock('../views/AcademyView', () => () => null)
jest.mock('../views/StudySpaceView', () => () => null)
jest.mock('@/utils/helpers', () => ({ checkIsParent: () => true }))
jest.mock('@/layouts/hooks/academySwitch', () => ({ isAcademySwitchInFlight: jest.fn(() => false) }))
const { isAcademySwitchInFlight: mockIsAcademySwitchInFlight } = jest.requireMock('@/layouts/hooks/academySwitch')

const mockSetUserCustom = jest.fn(() => Promise.resolve())
const parent = { id: 7, roles: ['Parent'], academyDomain: 'sample' }
const mockState: Record<string, unknown> = {}
jest.mock('@/store/useAuthStore', () => {
  const useStore = (selector?: (s: Record<string, unknown>) => unknown) => (selector ? selector(mockState) : mockState)
  useStore.getState = () => mockState
  return { __esModule: true, default: useStore }
})

// react-test-renderer ships without typings in this repo; describe only what these tests use.
type Node = { props: { children?: unknown; onPress?: () => void; disabled?: boolean }; findAllByType: (type: unknown) => Node[] }
type Tree = { root: Node }

const texts = (tree: Tree) => tree.root.findAllByType(Text).map((node) => [node.props.children].flat().join(''))

const render = () => {
  let tree!: Tree
  act(() => {
    tree = create(createElement(Home)) as unknown as Tree
  })
  return tree
}

beforeEach(() => {
  jest.clearAllMocks()
  Object.assign(mockState, {
    user: parent,
    selectedAcademy: { id: 3, domain: 'sample' },
    linkedStudents: [],
    linkedStudentsLoadFailed: false,
    setUserCustom: mockSetUserCustom
  })
})

describe('Home for a parent', () => {
  test('linkedStudentsLoadFailedShowsRetry: a failed load shows the error and a Retry that reloads the parent', () => {
    mockState.linkedStudentsLoadFailed = true

    const tree = render()

    expect(texts(tree)).toContain('t:could_not_load_children')
    expect(texts(tree)).not.toContain('t:no_linked_children_in_academy')
    const retry = tree.root.findAllByType(TouchableOpacity).find((node) => node.findAllByType(Text).some((text) => text.props.children === 't:retry'))
    expect(retry).toBeDefined()
    act(() => {
      retry?.props.onPress?.()
    })
    expect(mockSetUserCustom).toHaveBeenCalledWith(parent)
  })

  test('retryInFlight: while the reload runs the Retry is disabled and shows a spinner', async () => {
    mockState.linkedStudentsLoadFailed = true
    let finish: () => void = () => {}
    mockSetUserCustom.mockImplementationOnce(() => new Promise<void>((resolve) => { finish = resolve }))
    const tree = render()
    const findRetry = () => tree.root.findAllByType(TouchableOpacity)[0]

    act(() => {
      findRetry().props.onPress?.()
    })
    expect(findRetry().props.disabled).toBe(true)
    expect(tree.root.findAllByType(ActivityIndicator)).toHaveLength(1)
    act(() => {
      findRetry().props.onPress?.()
    })
    expect(mockSetUserCustom).toHaveBeenCalledTimes(1)

    await act(async () => {
      finish()
    })
    expect(findRetry().props.disabled).toBe(false)
    expect(tree.root.findAllByType(ActivityIndicator)).toHaveLength(0)
  })

  test('retryDuringSwitch: Retry does nothing while an academy switch is in flight', () => {
    mockState.linkedStudentsLoadFailed = true
    mockIsAcademySwitchInFlight.mockReturnValueOnce(true)
    const tree = render()

    act(() => {
      tree.root.findAllByType(TouchableOpacity)[0].props.onPress?.()
    })
    expect(mockSetUserCustom).not.toHaveBeenCalled()
  })

  test('a loaded parent with no children still sees the no-children message', () => {
    const tree = render()

    expect(texts(tree)).toContain('t:no_linked_children_in_academy')
    expect(texts(tree)).not.toContain('t:could_not_load_children')
  })
})
