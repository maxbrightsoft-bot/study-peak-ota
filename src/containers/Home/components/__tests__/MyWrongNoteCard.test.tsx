import React from 'react'
import { StyleSheet, Text } from 'react-native'
import renderer, { act } from 'react-test-renderer'
import MyWrongNoteCard from '../MyWrongNoteCard'

type Tree = {
  root: {
    find: (predicate: (node: { type: unknown; props: Record<string, unknown>; parent?: TreeNode | null }) => boolean) => TreeNode
  }
  update: (element: React.ReactElement) => void
}
type TreeNode = {
  type: unknown
  props: Record<string, unknown>
  parent?: TreeNode | null
}

const mockGetSummary = jest.fn()
const mockAuthState = {
  selectedAcademy: { domain: 'alpha.studypeak.io' },
  user: { academyDomain: 'alpha.studypeak.io' }
}

jest.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string, params?: Record<string, unknown>) =>
      params && 'n' in params ? `${key}:${params.n}` : key
  })
}))

jest.mock('@react-navigation/native', () => {
  const ReactActual = require('react')
  return {
    useFocusEffect: (cb: () => void | (() => void)) => {
      ReactActual.useEffect(() => cb(), [cb])
    }
  }
})

jest.mock('@expo/vector-icons', () => ({
  Ionicons: 'Ionicons'
}))

jest.mock('@/components/Card/CustomCard', () => {
  const ReactActual = require('react')
  const { View: RNView } = require('react-native')
  return ({ children }: { children: React.ReactNode }) => ReactActual.createElement(RNView, null, children)
})

jest.mock('@/store/useAuthStore', () => ({
  __esModule: true,
  default: (selector: (s: typeof mockAuthState) => unknown) => selector(mockAuthState)
}))

jest.mock('@/navigators/NavigationHelpers', () => ({
  navigate: jest.fn()
}))

jest.mock('@/containers/MyWrongNote/apiClients', () => ({
  getMyWrongNoteSummaryApi: () => mockGetSummary()
}))

describe('MyWrongNoteCard', () => {
  beforeEach(() => {
    mockGetSummary.mockReset()
    mockAuthState.selectedAcademy = { domain: 'alpha.studypeak.io' }
    mockAuthState.user = { academyDomain: 'alpha.studypeak.io' }
  })

  it('renders count chips wrapped in Views without borderRadius or overflow:hidden on Text', async () => {
    mockGetSummary.mockResolvedValueOnce({
      data: {
        todoCount: 97,
        rejectedCount: 0,
        pendingCount: 1,
        approvedCount: 0,
        nextDeadline: null
      }
    })

    let tree!: Tree
    await act(async () => {
      tree = renderer.create(<MyWrongNoteCard />) as unknown as Tree
    })

    const chipLabels = [
      'mywrongnote_chip_todo:97',
      'mywrongnote_chip_rejected:0',
      'mywrongnote_chip_pending:1',
      'mywrongnote_chip_approved:0'
    ]

    for (const label of chipLabels) {
      const textNode = tree.root.find((node) => node.type === Text && node.props.children === label)
      const textStyle = StyleSheet.flatten(textNode.props.style as any)
      expect(textStyle.overflow).toBeUndefined()
      expect(textStyle.borderRadius).toBeUndefined()
      expect(textStyle.backgroundColor).toBeUndefined()

      const wrapperView = textNode.parent
      expect(wrapperView?.type).toBe('View')
      const wrapperStyle = StyleSheet.flatten(wrapperView?.props.style as any)
      expect(wrapperStyle.backgroundColor).toBeTruthy()
      expect(wrapperStyle.borderRadius).toBeGreaterThan(0)
    }
  })

  it('clears and refetches summary when academyDomain changes', async () => {
    mockGetSummary
      .mockResolvedValueOnce({
        data: { todoCount: 5, rejectedCount: 1, pendingCount: 2, approvedCount: 3, nextDeadline: null }
      })
      .mockResolvedValueOnce({
        data: { todoCount: 12, rejectedCount: 0, pendingCount: 0, approvedCount: 4, nextDeadline: null }
      })

    let tree!: Tree
    await act(async () => {
      tree = renderer.create(<MyWrongNoteCard />) as unknown as Tree
    })

    expect(tree.root.find((n) => n.type === Text && n.props.children === 'mywrongnote_chip_todo:5')).toBeTruthy()

    mockAuthState.selectedAcademy = { domain: 'beta.studypeak.io' }
    await act(async () => {
      tree.update(<MyWrongNoteCard />)
    })

    expect(mockGetSummary).toHaveBeenCalledTimes(2)
    expect(tree.root.find((n) => n.type === Text && n.props.children === 'mywrongnote_chip_todo:12')).toBeTruthy()
  })
})
