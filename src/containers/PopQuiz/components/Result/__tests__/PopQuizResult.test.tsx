import { createElement } from 'react'
import { ScrollView, Text } from 'react-native'
import { act, create } from 'react-test-renderer'
import PopQuizResult from '../index'

jest.mock('../hooks/usePopQuizResult', () => ({
  __esModule: true,
  default: () => ({
    t: (key: string) => key,
    loading: false,
    resultData: {
      title: 'Quiz',
      score: 0,
      questions: [0, 1, 2, 3, 4].map(i => ({ id: i + 1, isCorrect: i % 2 === 0, score: 2, questionOrder: i }))
    },
    handleShare: jest.fn(),
    handleRetry: jest.fn(),
    fetchResult: jest.fn()
  })
}))
jest.mock('@react-navigation/native', () => ({ useFocusEffect: jest.fn() }))
jest.mock('@expo/vector-icons', () => ({ Ionicons: () => null }))
jest.mock('react-native-svg', () => ({ __esModule: true, default: () => null, Circle: () => null }))
jest.mock('@/navigators/RouteName', () => ({ Routes: { Auth: {} } }))
jest.mock('@/navigators/NavigationHelpers', () => ({ navigate: jest.fn() }))
jest.mock('@/containers/PopQuiz/helpers', () => ({
  getSolveTargetLabel: jest.fn(() => ''),
  navigateToPopQuizList: jest.fn()
}))
jest.mock('@/utils/helpers', () => ({
  checkIsParent: jest.fn(() => false)
}))

type TestNode = { type: unknown; props: Record<string, unknown> }
type TestRoot = { findAll: (predicate: (node: TestNode) => boolean) => TestNode[] }

describe('PopQuizResult', () => {
  it('lists every question without a horizontal scroller', () => {
    let root!: ReturnType<typeof create>
    act(() => {
      root = create(createElement(PopQuizResult))
    })
    const tree = (root as unknown as { root: TestRoot }).root
    expect(tree.findAll(n => n.type === ScrollView && Boolean(n.props.horizontal))).toHaveLength(0)
    expect(tree.findAll(n => n.type === Text && n.props.children === 'question_number')).toHaveLength(5)
  })
})
