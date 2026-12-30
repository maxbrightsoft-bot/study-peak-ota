import { createScanGate } from '../utils/scanGate'

describe('createScanGate', () => {
  test('a second scan while the first is in flight is refused synchronously', () => {
    const gate = createScanGate()

    expect(gate.tryEnter()).toBe(true)
    // CameraView fires again before React re-renders with scanned = true.
    expect(gate.tryEnter()).toBe(false)
    expect(gate.tryEnter()).toBe(false)
  })

  test('the next scan is allowed once the first one finished', () => {
    const gate = createScanGate()

    gate.tryEnter()
    gate.leave()

    expect(gate.tryEnter()).toBe(true)
  })
})
