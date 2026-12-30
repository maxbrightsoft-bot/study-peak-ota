import { createElement } from 'react'
import { act, create, ReactTestRenderer } from 'react-test-renderer'
import { BackHandler } from 'react-native'
import { usePreventBack } from '../usePreventBack'

// Focus is driven by the test: useFocusEffect runs its effect on focus and its cleanup on blur.
const mockFocus: { effects: (() => void | (() => void))[]; cleanups: (() => void)[] } = { effects: [], cleanups: [] }
const mockSetOptions = jest.fn()
const mockAddListener = jest.fn(() => jest.fn())
jest.mock('@react-navigation/native', () => ({
  useNavigation: () => ({ setOptions: mockSetOptions, addListener: mockAddListener }),
  useFocusEffect: (effect: () => void | (() => void)) => {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const { useEffect: useMockEffect } = require('react')
    useMockEffect(() => {
      mockFocus.effects = [effect]
    }, [effect])
  }
}))

const focus = () => {
  mockFocus.effects.forEach((effect) => {
    const cleanup = effect()
    if (cleanup) mockFocus.cleanups.push(cleanup)
  })
}
const blur = () => {
  mockFocus.cleanups.splice(0).forEach((cleanup) => cleanup())
}

const removeBackHandler = jest.fn()
let backHandlers: (() => boolean | null | undefined)[] = []

beforeEach(() => {
  jest.clearAllMocks()
  mockFocus.effects = []
  mockFocus.cleanups = []
  backHandlers = []
  jest.spyOn(BackHandler, 'addEventListener').mockImplementation((_event, handler) => {
    backHandlers.push(handler)
    return {
      remove: () => {
        removeBackHandler()
        backHandlers = backHandlers.filter((item) => item !== handler)
      }
    }
  })
})

const mount = async (shouldBlock: boolean | (() => boolean), onBlocked?: () => void) => {
  let renderer: ReactTestRenderer | undefined
  await act(async () => {
    renderer = create(
      createElement(() => {
        usePreventBack({ shouldBlock, onBlocked })
        return null
      })
    )
  })
  return renderer
}

describe('usePreventBack focus scoping', () => {
  test('the hardware back is blocked only while the screen is focused', async () => {
    const onBlocked = jest.fn()
    await mount(true, onBlocked)
    // Not focused yet (e.g. mounted under another screen): no handler.
    expect(backHandlers).toHaveLength(0)

    focus()
    expect(backHandlers).toHaveLength(1)
    expect(backHandlers[0]()).toBe(true)
    expect(onBlocked).toHaveBeenCalledTimes(1)

    blur()
    // Blurred (another screen on top): the back press is that screen's.
    expect(backHandlers).toHaveLength(0)
    expect(removeBackHandler).toHaveBeenCalledTimes(1)
  })

  test('the handler reads the condition at the moment of the back press', async () => {
    let block = false
    await mount(() => block)
    focus()

    expect(backHandlers[0]()).toBe(false)
    block = true
    expect(backHandlers[0]()).toBe(true)
  })
})
