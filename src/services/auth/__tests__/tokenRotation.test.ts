import { bumpSessionEpoch } from '../sessionEpoch'
import { clearTokenRotation, getLastTokenRotation, getTokenRotations, getTokenRotationsOfEpoch, recordTokenRotation } from '../tokenRotation'

const tokens = { accessToken: 'a2', refreshToken: 'r2', replacedRefreshToken: 'r1' }

describe('tokenRotation', () => {
  test('reports the last rotation of the current session', () => {
    recordTokenRotation(tokens)
    expect(getLastTokenRotation()).toEqual(tokens)
  })

  test('rotationIgnoredAfterEpochBump: a logout or switch hides the earlier session rotation', () => {
    recordTokenRotation(tokens)
    bumpSessionEpoch()
    expect(getLastTokenRotation()).toBeNull()
  })

  test('clearTokenRotation forgets it', () => {
    recordTokenRotation(tokens)
    clearTokenRotation()
    expect(getLastTokenRotation()).toBeNull()
  })

  test('rotationChain: A to A2 to A3 in one epoch keeps A as the replaced refresh token', () => {
    clearTokenRotation()
    recordTokenRotation({ accessToken: 'a2', refreshToken: 'r2', replacedRefreshToken: 'r1' })
    recordTokenRotation({ accessToken: 'a3', refreshToken: 'r3', replacedRefreshToken: 'r2' })
    expect(getLastTokenRotation()).toEqual({ accessToken: 'a3', refreshToken: 'r3', replacedRefreshToken: 'r1' })
  })

  test('rotationChain: a rotation of another token starts a new chain', () => {
    clearTokenRotation()
    recordTokenRotation({ accessToken: 'a2', refreshToken: 'r2', replacedRefreshToken: 'r1' })
    recordTokenRotation({ accessToken: 'b2', refreshToken: 'b-r2', replacedRefreshToken: 'b-r1' })
    expect(getLastTokenRotation()).toEqual({ accessToken: 'b2', refreshToken: 'b-r2', replacedRefreshToken: 'b-r1' })
    expect(getTokenRotations().map((r) => r.refreshToken)).toEqual(['r2', 'b-r2'])
  })

  test('rotationChain: a chain does not continue across an epoch bump', () => {
    clearTokenRotation()
    recordTokenRotation({ accessToken: 'a2', refreshToken: 'r2', replacedRefreshToken: 'r1' })
    bumpSessionEpoch()
    recordTokenRotation({ accessToken: 'a3', refreshToken: 'r3', replacedRefreshToken: 'r2' })
    expect(getLastTokenRotation()).toEqual({ accessToken: 'a3', refreshToken: 'r3', replacedRefreshToken: 'r2' })
    expect(getTokenRotations()).toHaveLength(1)
  })
})

describe('tokenRotation (previous epoch)', () => {
  test('previousEpochRotations: the rotations of the epoch before the current one stay readable by epoch', () => {
    clearTokenRotation()
    const before = bumpSessionEpoch()
    recordTokenRotation({ accessToken: 'a1', refreshToken: 'boot', replacedRefreshToken: null })
    const after = bumpSessionEpoch()
    expect(getTokenRotationsOfEpoch(before).map((r) => r.refreshToken)).toEqual(['boot'])
    recordTokenRotation({ accessToken: 'b1', refreshToken: 'rb1', replacedRefreshToken: 'rb0' })
    expect(getTokenRotationsOfEpoch(before).map((r) => r.refreshToken)).toEqual(['boot'])
    expect(getTokenRotationsOfEpoch(after).map((r) => r.refreshToken)).toEqual(['rb1'])
    expect(getTokenRotations().map((r) => r.refreshToken)).toEqual(['rb1'])
    bumpSessionEpoch()
    recordTokenRotation({ accessToken: 'c1', refreshToken: 'rc1', replacedRefreshToken: 'rc0' })
    expect(getTokenRotationsOfEpoch(before)).toEqual([])
    clearTokenRotation()
    expect(getTokenRotationsOfEpoch(after)).toEqual([])
  })
})

describe('tokenRotation (bounded)', () => {
  test('rotationsBounded: one epoch keeps only the newest rotations and a chain still continues', () => {
    clearTokenRotation()
    bumpSessionEpoch()
    recordTokenRotation({ accessToken: 'a1', refreshToken: 'r1', replacedRefreshToken: 'r0' })
    for (let i = 2; i <= 80; i++) {
      recordTokenRotation({ accessToken: `a${i}`, refreshToken: `r${i}`, replacedRefreshToken: `r${i - 1}` })
    }
    expect(getTokenRotations()).toHaveLength(50)
    expect(getLastTokenRotation()).toEqual({ accessToken: 'a80', refreshToken: 'r80', replacedRefreshToken: 'r0' })
  })
})
