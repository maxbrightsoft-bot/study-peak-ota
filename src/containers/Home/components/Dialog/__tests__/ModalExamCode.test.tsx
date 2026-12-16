import React from 'react'
import { act, create } from 'react-test-renderer'
import ModalExamCode from '../ModalExamCode'

jest.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }))
jest.mock('@/components/Loading', () => ({ __esModule: true, default: () => null }))
jest.mock('@/components/Input/TextField', () => ({ __esModule: true, default: () => null }))
// The dialog's own UI is not under test: only what its submit does
const mockDialog = jest.fn()
jest.mock('@/components/ModalBase/CommonDialog', () => ({
  __esModule: true,
  default: (props: { onSubmit: () => void; children?: unknown }) => {
    mockDialog(props)
    return null
  }
}))

const submitWith = (codeExam: string) => {
  const handleGetInfoExam = jest.fn()
  act(() => {
    create(<ModalExamCode open={false} codeExam={codeExam} setCodeExam={jest.fn()} onClose={jest.fn()} handleGetInfoExam={handleGetInfoExam} />)
  })
  const { onSubmit } = mockDialog.mock.calls[mockDialog.mock.calls.length - 1][0]
  act(() => onSubmit())
  return handleGetInfoExam
}

describe('ModalExamCode', () => {
  beforeEach(() => mockDialog.mockClear())

  it('does nothing for an empty or blank code', () => {
    expect(submitWith('')).not.toHaveBeenCalled()
    expect(submitWith('   ')).not.toHaveBeenCalled()
  })

  it('looks up the code without the spaces around it', () => {
    const handleGetInfoExam = submitWith(' ab12C ')
    expect(handleGetInfoExam).toHaveBeenCalledTimes(1)
    expect(handleGetInfoExam).toHaveBeenCalledWith('ab12C')
  })
})
