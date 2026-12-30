import { restoreStudySpaceChild } from '../studySpaceChild'

type Child = { id: number; studentSuperId: number }
const mockLinking: {
  studySpaceLastSelectedStudent: Child | null
  setStudySpaceSelectedStudent: jest.Mock
  setStudySpaceLastSelectedStudent: jest.Mock
} = {
  studySpaceLastSelectedStudent: null,
  setStudySpaceSelectedStudent: jest.fn(),
  setStudySpaceLastSelectedStudent: jest.fn()
}
jest.mock('@/store/useAccountLinkingStore', () => ({ __esModule: true, default: { getState: () => mockLinking } }))

const remembered = { id: 3, studentSuperId: 21 }

beforeEach(() => {
  jest.clearAllMocks()
  mockLinking.studySpaceLastSelectedStudent = remembered
})

describe('restoreStudySpaceChild', () => {
  test('rememberedChildRestored: the remembered child still linked is selected again', () => {
    restoreStudySpaceChild([{ id: 5, studentSuperId: 22 }, { id: 3, studentSuperId: 21 }])

    expect(mockLinking.setStudySpaceSelectedStudent).toHaveBeenCalledWith(remembered)
    expect(mockLinking.setStudySpaceLastSelectedStudent).not.toHaveBeenCalled()
  })

  test('rememberedChildCleared: a remembered child no longer linked is forgotten', () => {
    restoreStudySpaceChild([{ id: 5, studentSuperId: 22 }])

    expect(mockLinking.setStudySpaceSelectedStudent).not.toHaveBeenCalled()
    expect(mockLinking.setStudySpaceLastSelectedStudent).toHaveBeenCalledWith(null)
  })

  test('rememberedChildKeptOnFailedLoad: a list that did not load keeps the remembered child', () => {
    restoreStudySpaceChild(null)

    expect(mockLinking.setStudySpaceSelectedStudent).not.toHaveBeenCalled()
    expect(mockLinking.setStudySpaceLastSelectedStudent).not.toHaveBeenCalled()
  })

  test('nothing remembered: nothing selected', () => {
    mockLinking.studySpaceLastSelectedStudent = null
    restoreStudySpaceChild([{ id: 3, studentSuperId: 21 }])

    expect(mockLinking.setStudySpaceSelectedStudent).not.toHaveBeenCalled()
  })
})
