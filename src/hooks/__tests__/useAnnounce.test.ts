import { createElement } from 'react'
import { AccessibilityInfo } from 'react-native'
import { act, create, ReactTestRenderer } from 'react-test-renderer'
import { useAnnounce } from '../useAnnounce'

const Host = ({ message }: { message?: string }) => {
  useAnnounce(message)
  return null
}

it('reads a message once, when it appears', () => {
  const announce = jest.spyOn(AccessibilityInfo, 'announceForAccessibility').mockImplementation(() => {})
  let root!: ReactTestRenderer
  const show = (message?: string) => act(() => root.update(createElement(Host, { message })))
  act(() => {
    root = create(createElement(Host, {}))
  })
  expect(announce).not.toHaveBeenCalled()
  show('error')
  show('error')
  expect(announce.mock.calls).toEqual([['error']])
  show(undefined)
  show('error')
  expect(announce).toHaveBeenCalledTimes(2)
})
