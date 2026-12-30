import { describe, expect, jest, test } from '@jest/globals'
import { Routes } from '@/navigators/RouteName'
import { canOpenReceivedPopQuiz, openReceivedPopQuiz } from '../helpers'

jest.mock('@/store/useAuthStore', () => ({ __esModule: true, default: { getState: jest.fn() } }))
jest.mock('@/navigators/NavigationHelpers', () => ({ navigate: jest.fn() }))
jest.mock('@/containers/Textbook/configs/constants', () => ({ TEXTBOOK_TABS: { POP_QUIZ: 'POP_QUIZ' } }))

test('a parent only gets the quizzes the child has finished; a student gets all', () => {
  expect(canOpenReceivedPopQuiz({ isFinished: false }, true)).toBe(false)
  expect(canOpenReceivedPopQuiz({}, true)).toBe(false)
  expect(canOpenReceivedPopQuiz({ isFinished: true }, true)).toBe(true)
  expect(canOpenReceivedPopQuiz({ isFinished: false }, false)).toBe(true)
})

describe('openReceivedPopQuiz', () => {
  test('opens PopQuizResult directly for parent when child finished the quiz', () => {
    const nav = jest.fn()
    openReceivedPopQuiz(nav, { code: 'PQ123', isFinished: true, solveTarget: 0 }, true)
    expect(nav).toHaveBeenCalledWith(Routes.Auth.PopQuizResult, { code: 'PQ123' })
  })

  test('opens PopQuizIntro when parent opens an unfinished quiz', () => {
    const nav = jest.fn()
    openReceivedPopQuiz(nav, { code: 'PQ123', isFinished: false, popQuizStatus: 1 }, true)
    expect(nav).toHaveBeenCalledWith(Routes.Auth.PopQuizIntro, { code: 'PQ123', popQuizStatus: 1 })
  })

  test('opens PopQuizIntro for student even when finished', () => {
    const nav = jest.fn()
    openReceivedPopQuiz(nav, { code: 'PQ123', isFinished: true, solveTarget: 3 }, false)
    expect(nav).toHaveBeenCalledWith(Routes.Auth.PopQuizIntro, { code: 'PQ123', solveTarget: 3 })
  })
})
