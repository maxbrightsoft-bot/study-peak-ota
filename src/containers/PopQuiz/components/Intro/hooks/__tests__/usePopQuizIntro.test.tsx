import { createElement } from 'react'
import { act, create } from 'react-test-renderer'
import { getExamInfoByCodeApi } from '@/services'
import usePopQuizIntro from '../usePopQuizIntro'

jest.mock('react-i18next', () => ({ useTranslation: () => ({ t: (k: string) => `t:${k}` }) }))
let mockParams: Record<string, unknown> = {}
jest.mock('@react-navigation/native', () => ({
  useNavigation: () => ({ navigate: jest.fn() }),
  useRoute: () => ({ params: mockParams }),
  useFocusEffect: (effect: () => void) => {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const { useEffect: useMockEffect } = require('react')
    useMockEffect(effect, [effect])
  }
}))
jest.mock('@/services', () => ({ getExamInfoByCodeApi: jest.fn(), joinExamByCodeApi: jest.fn() }))
jest.mock('@/services/api/popQuizApi', () => ({ getExamByIdApi: jest.fn() }))
let mockIsPureParent = false
jest.mock('@/utils/helpers', () => ({
  checkIsPureParent: () => mockIsPureParent,
  getMessageFromError: (_t: unknown, _e: unknown, fallback: string) => fallback
}))

let last: ReturnType<typeof usePopQuizIntro> | null = null
const Probe = () => {
  last = usePopQuizIntro()
  return null
}

const mount = async () => {
  await act(async () => {
    create(createElement(Probe))
  })
}

beforeEach(() => {
  jest.clearAllMocks()
  last = null
  mockIsPureParent = false
  mockParams = { code: 'ABCDE' }
  ;(getExamInfoByCodeApi as jest.Mock).mockResolvedValue({ data: { data: { title: 'Quiz', isPopQuiz: true } } })
})

describe('usePopQuizIntro by code', () => {
  test('parentCannotTakeQuiz: a pure Parent gets the message and no ExamSession info call', async () => {
    mockIsPureParent = true

    await mount()

    expect(getExamInfoByCodeApi).not.toHaveBeenCalled()
    expect(last?.error).toBe('t:parent_cannot_take_quiz')
    expect(last?.loading).toBe(false)
  })

  test('a student loads the quiz info', async () => {
    await mount()

    expect(getExamInfoByCodeApi).toHaveBeenCalledWith('ABCDE')
    expect(last?.error).toBeNull()
    expect(last?.quizInfo?.title).toBe('Quiz')
  })
})
