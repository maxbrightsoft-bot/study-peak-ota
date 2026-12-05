import DeviceInfo from 'react-native-device-info';
import {
  DEMO_SESSION_BACKUP_STORAGE_KEY,
  REFRESH_TOKEN,
  SESSION_DEVICE_ID,
} from '@/utils/constants';
import { getDataStorage, removeDataStorage, setDataStorage } from '@/utils/storage';

let bindingPromise: Promise<boolean> | null = null;

const run = async (): Promise<boolean> => {
  let currentId: string;
  try {
    currentId = await DeviceInfo.getUniqueId();
  } catch {
    return false; // fail open
  }
  if (!currentId) return false;

  const storedId = await getDataStorage(SESSION_DEVICE_ID);
  if (storedId === currentId) return false;

  let dropped = false;
  if (storedId) {
    // Marker from another device: the session was restored from a backup.
    // Drop the refresh token locally; never revoke it (would kill the origin device's chain).
    await removeDataStorage(REFRESH_TOKEN);
    await removeDataStorage(DEMO_SESSION_BACKUP_STORAGE_KEY);
    dropped = true;
  }
  await setDataStorage(SESSION_DEVICE_ID, currentId);
  return dropped;
};

/** Returns true when a refresh token restored from another device was discarded. Runs once per launch. */
export const discardRefreshTokenIfRestored = (): Promise<boolean> => {
  if (!bindingPromise) {
    bindingPromise = run().catch(() => false);
  }
  return bindingPromise;
};

export const __resetDeviceBindingForTests = (): void => {
  bindingPromise = null;
};
