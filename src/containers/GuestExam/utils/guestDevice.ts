import AsyncStorage from '@react-native-async-storage/async-storage'
import * as Crypto from 'expo-crypto'
import { GUEST_DEVICE_KEY, GUEST_RESUME_KEY } from '../configs/constants'

const DEVICE_KEY_PATTERN = /^[A-Za-z0-9-]{32,128}$/

let memoKey: string | undefined

/**
 * The persistent per-device key the BE binds guests to. Created once and kept in AsyncStorage (guest
 * cleanup never removes it); memoised so it stays stable even when storage fails.
 * Never log it, never put it in a URL.
 */
export const getGuestDeviceKey = async (): Promise<string> => {
  if (memoKey) return memoKey
  try {
    const stored = await AsyncStorage.getItem(GUEST_DEVICE_KEY)
    if (stored && DEVICE_KEY_PATTERN.test(stored)) {
      memoKey = stored
      return stored
    }
  } catch {
    // Fall through to a fresh key.
  }
  const created = Crypto.randomUUID()
  memoKey = created
  try {
    await AsyncStorage.setItem(GUEST_DEVICE_KEY, created)
  } catch {
    // Memory still holds the key for this app run.
  }
  return created
}

/** The device key if this device already has one; never creates it. Never log it. */
export const peekGuestDeviceKey = async (): Promise<string | undefined> => {
  if (memoKey) return memoKey
  try {
    const stored = await AsyncStorage.getItem(GUEST_DEVICE_KEY)
    if (stored && DEVICE_KEY_PATTERN.test(stored)) return stored
  } catch {
    // No readable key: the lookup goes without the header.
  }
  return undefined
}

/** Where to reconnect: the exam in progress on this device. Holds no token. */
export type GuestResumePointer = {
  code: string
  domain: string
  isLearningSpace: boolean
  /** The attempt's local backup scope (guestBackupScope); absent in pointers saved by older builds. */
  backupScope?: string
}

export const saveGuestResumePointer = async (pointer: GuestResumePointer) => {
  try {
    await AsyncStorage.setItem(
      GUEST_RESUME_KEY,
      JSON.stringify({
        code: pointer.code,
        domain: pointer.domain,
        isLearningSpace: pointer.isLearningSpace,
        backupScope: pointer.backupScope
      })
    )
  } catch {
    // Without the pointer the guest simply gets no one-tap resume.
  }
}

export const loadGuestResumePointer = async (): Promise<GuestResumePointer | undefined> => {
  try {
    const raw = await AsyncStorage.getItem(GUEST_RESUME_KEY)
    const parsed = raw ? (JSON.parse(raw) as Partial<GuestResumePointer> | null) : undefined
    if (!parsed || typeof parsed.code !== 'string' || !parsed.code) return undefined
    return {
      code: parsed.code,
      domain: typeof parsed.domain === 'string' ? parsed.domain : '',
      isLearningSpace: !!parsed.isLearningSpace,
      backupScope: typeof parsed.backupScope === 'string' && parsed.backupScope ? parsed.backupScope : undefined
    }
  } catch {
    return undefined
  }
}

export const clearGuestResumePointer = async () => {
  try {
    await AsyncStorage.removeItem(GUEST_RESUME_KEY)
  } catch {
    // Nothing else to drop.
  }
}
