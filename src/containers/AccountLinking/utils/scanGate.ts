// Synchronous re-entry guard for the QR scanner: CameraView fires onBarcodeScanned many times per second,
// faster than React re-renders with `scanned = true`, and a key may be verified only once.
export const createScanGate = () => {
  let isBusy = false
  return {
    tryEnter: (): boolean => {
      if (isBusy) return false
      isBusy = true
      return true
    },
    leave: (): void => {
      isBusy = false
    }
  }
}
