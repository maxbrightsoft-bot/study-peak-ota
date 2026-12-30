import { getSessionEpoch } from './sessionEpoch'

// The tokens the token refreshes stored, and the refresh token each chain started from. An academy switch that fails
// puts back the session it started from: when a refresh rotated that session's tokens meanwhile, the rotated ones (the
// old refresh token is revoked). Kept per session epoch: a rotation from an earlier session (before a logout or a
// switch bumped the epoch) is never reported, so the switch's own bump hides older rotations without erasing any
// rotation recorded after it. Imports only sessionEpoch (which imports nothing).
//
// `replacedRefreshToken` is the first refresh token of the chain in this epoch: a rotation of a token an earlier
// rotation stored continues that chain (A -> A2 -> A3 still reports A), so it still counts as the session A was.
export type RotatedTokens = { accessToken: string | null; refreshToken: string; replacedRefreshToken: string | null }

let rotations: RotatedTokens[] = []
let rotationsEpoch: number | null = null
// The rotations of the epoch before rotationsEpoch: a switch reads the bootstrap chains of the session it left.
let previousRotations: { epoch: number; list: RotatedTokens[] } | null = null

// A long session refreshes many times in one epoch: only the newest are kept (each record carries its chain's start,
// so a chain continues from its latest record).
const MAX_ROTATIONS_PER_EPOCH = 50

const currentRotations = (): RotatedTokens[] => (rotationsEpoch === getSessionEpoch() ? rotations : [])

export const recordTokenRotation = (tokens: RotatedTokens): void => {
  const epoch = getSessionEpoch()
  if (rotationsEpoch !== epoch) {
    previousRotations = rotationsEpoch !== null && rotations.length ? { epoch: rotationsEpoch, list: rotations } : null
    rotations = []
    rotationsEpoch = epoch
  }
  const chained = tokens.replacedRefreshToken
    ? [...rotations].reverse().find((item) => item.refreshToken === tokens.replacedRefreshToken)
    : undefined
  // A new object per rotation: callers compare the one they captured with the latest by identity.
  // A chain started by a bootstrap (no replaced token) starts from the token that rotation stored.
  const replacedRefreshToken = chained ? chained.replacedRefreshToken ?? chained.refreshToken : tokens.replacedRefreshToken
  rotations = [...rotations, { ...tokens, replacedRefreshToken }].slice(-MAX_ROTATIONS_PER_EPOCH)
}

export const getLastTokenRotation = (): RotatedTokens | null => {
  const list = currentRotations()
  return list.length ? list[list.length - 1] : null
}

/** Every rotation recorded in the current epoch, oldest first. */
export const getTokenRotations = (): RotatedTokens[] => [...currentRotations()]

/** The rotations recorded in `epoch`, oldest first: only the latest epoch with rotations and the one before it are kept. */
export const getTokenRotationsOfEpoch = (epoch: number): RotatedTokens[] => {
  if (rotationsEpoch === epoch) return [...rotations]
  if (previousRotations?.epoch === epoch) return [...previousRotations.list]
  return []
}

export const clearTokenRotation = (): void => {
  rotations = []
  rotationsEpoch = null
  previousRotations = null
}

/**
 * Drops the rotations of every epoch before `epoch` and keeps the rest: a logout clears the session it ended without
 * losing what a session signed in since has recorded.
 */
export const clearTokenRotationBefore = (epoch: number): void => {
  if (rotationsEpoch !== null && rotationsEpoch < epoch) {
    rotations = []
    rotationsEpoch = null
  }
  if (previousRotations && previousRotations.epoch < epoch) previousRotations = null
}
