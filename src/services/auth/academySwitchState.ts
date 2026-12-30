// Academy switches in flight, from the switch's epoch bump until performAcademySwitch returns. Until the switch's
// setUserCustom is done the app still shows the previous session under the new epoch: background recovery must not
// run then. Imports nothing, so apiClient can read it (academySwitch.ts imports apiClient).
let inFlight = 0

export const beginAcademySwitch = (): void => {
  inFlight += 1
}

export const endAcademySwitch = (): void => {
  inFlight = Math.max(0, inFlight - 1)
}

export const isAcademySwitchInFlight = (): boolean => inFlight > 0
