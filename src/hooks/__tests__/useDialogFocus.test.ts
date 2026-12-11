import { createElement } from 'react'
import { AccessibilityInfo, Text } from 'react-native'
import { act, create } from 'react-test-renderer'
import { useDialogFocus } from '../useDialogFocus'

it('moves the screen reader to the ref once the dialog is laid out', () => {
  jest.useFakeTimers()
  const send = jest.spyOn(AccessibilityInfo, 'sendAccessibilityEvent').mockImplementation(() => {})
  let target: { current: Text | null } = { current: null }
  const Host = ({ open }: { open: boolean }) => {
    target = useDialogFocus(open)
    return null
  }
  act(() => {
    create(createElement(Host, { open: true }))
  })
  const node = {} as Text
  target.current = node
  act(() => jest.advanceTimersByTime(299))
  expect(send).not.toHaveBeenCalled()
  act(() => jest.advanceTimersByTime(1))
  expect(send).toHaveBeenCalledWith(node, 'focus')
  jest.useRealTimers()
})
