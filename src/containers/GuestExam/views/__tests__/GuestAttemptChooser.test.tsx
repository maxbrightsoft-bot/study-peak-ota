import React from 'react'
import { ActivityIndicator, ScrollView, Text, TouchableOpacity } from 'react-native'
import { act, create } from 'react-test-renderer'
import GuestAttemptChooser from '../GuestAttemptChooser'

jest.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }))
jest.mock('@expo/vector-icons', () => ({ Ionicons: () => null }))
jest.mock('@/components/ModalBase/ModalBase', () => ({ __esModule: true, default: ({ children }: { children: unknown }) => children }))

// The renderer's types here don't cover the tree: describe only what these tests use.
type Root = { findAllByType: (type: unknown) => { props: { children?: unknown; accessibilityRole?: string; accessibilityLabel?: string; accessibilityState?: object; disabled?: boolean; onPress?: () => void } }[] }

const attempt = (id: number, isProvisional: boolean) => ({
  studentExamSessionId: id,
  attemptNumber: id,
  earned: 70,
  total: 100,
  isProvisional,
  isSelected: false
})

const onPick = jest.fn()
const onSave = jest.fn()
beforeEach(() => {
  // The focus timer must not fire after the test.
  jest.useFakeTimers()
  jest.clearAllMocks()
})

const render = (isSaving: boolean, isProvisional: boolean, pickedId?: number) => {
  let tree!: { root: Root }
  act(() => {
    tree = create(
      <GuestAttemptChooser
        open
        attempts={[attempt(2, isProvisional), attempt(1, false)]}
        isSaving={isSaving}
        pickedId={pickedId}
        onPick={onPick}
        onSave={onSave}
        onClose={jest.fn()}
      />
    ) as unknown as { root: Root }
  })
  return tree.root
}
const countText = (root: Root, text: string) => root.findAllByType(Text).filter(i => i.props.children === text).length

it.each([true, false])('shows a spinner only while saving (%s)', isSaving => {
  expect(render(isSaving, false).findAllByType(ActivityIndicator)).toHaveLength(isSaving ? 1 : 0)
})

it('announces the attempts as one radio group', () => {
  const [list] = render(false, false).findAllByType(ScrollView)
  expect(list.props.accessibilityRole).toBe('radiogroup')
  expect(list.props.accessibilityLabel).toBe('guest_choose_attempt')
})

const byRole = (root: Root, role: string, label?: string) =>
  root.findAllByType(TouchableOpacity).filter(i => i.props.accessibilityRole === role && (!label || i.props.accessibilityLabel === label))

it('picks on a tap, and saves only with Save', () => {
  const root = render(false, false, 1)
  const [second, first] = byRole(root, 'radio')
  expect(first.props.accessibilityState).toEqual({ checked: true, disabled: false })
  expect(second.props.accessibilityState).toEqual({ checked: false, disabled: false })
  act(() => second.props.onPress?.())
  expect(onPick.mock.calls).toEqual([[2]])
  expect(onSave).not.toHaveBeenCalled()
  act(() => byRole(root, 'button', 'save')[0].props.onPress?.())
  expect(onSave.mock.calls).toEqual([[1]])
})

it('cannot save with nothing picked or while saving', () => {
  expect(byRole(render(false, false), 'button', 'save')[0].props.disabled).toBe(true)
  expect(byRole(render(true, false, 1), 'button', 'save')[0].props.disabled).toBe(true)
})

it('marks the provisional attempts only', () => {
  expect(countText(render(false, true), 'score_provisional')).toBe(1)
  expect(countText(render(false, false), 'score_provisional')).toBe(0)
})
