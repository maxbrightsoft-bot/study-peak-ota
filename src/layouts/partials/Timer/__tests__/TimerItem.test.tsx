import React from 'react'
import { Pressable } from 'react-native'
import { act, create } from 'react-test-renderer'
import { TimerStatus } from '@/utils/enums'
import TimerItem from '../TimerItem'

jest.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }))
jest.mock('@/hooks/useServerTime', () => ({ getServerNow: () => Date.now() }))
jest.mock('@/utils/helpers', () => jest.requireActual('@/utils/helpers/times'))
jest.mock('../../../configs/fn', () => ({ getDisplayTime: () => '10m' }))
jest.mock('@/components/ModalBase/ConfirmDialog', () => ({ ConfirmDialog: () => null }))
jest.mock('@expo/vector-icons', () => ({ Ionicons: () => null, MaterialCommunityIcons: () => null }))
jest.mock('react-native-paper', () => ({ Menu: Object.assign(() => null, { Item: () => null }), Button: () => null }))

// react-test-renderer ships without typings in this repo.
type Tree = { root: { findAllByType: (type: unknown) => { props: { onPress: () => void } }[] }; unmount: () => void }

afterEach(() => void jest.useRealTimers())

it('starts from 0 when the list stayed open past midnight', async () => {
  const pausedAt = new Date(2026, 11, 23, 23, 50)
  jest.useFakeTimers({ now: pausedAt })
  const data = { id: 7, timerId: 70, name: 'Math', status: TimerStatus.Paused, lastPauseTime: pausedAt.toISOString() }
  const onStart = jest.fn()
  let tree!: Tree
  await act(async () => void (tree = create(
    <TimerItem data={data as never} loading={false} onStartOrPauseTimer={onStart} onStopTimer={jest.fn()} onEditTimer={jest.fn()} />
  ) as unknown as Tree))
  const press = () => act(async () => tree.root.findAllByType(Pressable)[0].props.onPress())
  await press()
  expect(onStart).toHaveBeenLastCalledWith(data, false)
  jest.setSystemTime(new Date(2026, 11, 24, 0, 10))
  await press()
  expect(onStart).toHaveBeenLastCalledWith(data, true)
  await act(async () => tree.unmount())
})
