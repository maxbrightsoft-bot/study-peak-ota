import AsyncStorage from '@react-native-async-storage/async-storage';
import DeviceInfo from 'react-native-device-info';
import {
  ACCESS_TOKEN,
  DEMO_SESSION_BACKUP_STORAGE_KEY,
  REFRESH_TOKEN,
  SESSION_DEVICE_ID,
} from '@/utils/constants';
import { __resetDeviceBindingForTests, discardRefreshTokenIfRestored } from '../deviceBinding';

jest.mock('@react-native-async-storage/async-storage', () =>
  require('@react-native-async-storage/async-storage/jest/async-storage-mock'),
);
jest.mock('react-native-device-info', () => ({
  __esModule: true,
  default: { getUniqueId: jest.fn() },
}));

const getUniqueId = DeviceInfo.getUniqueId as jest.Mock;

describe('deviceBinding', () => {
  beforeEach(async () => {
    await AsyncStorage.clear();
    __resetDeviceBindingForTests();
    getUniqueId.mockReset();
    getUniqueId.mockResolvedValue('dev-A');
  });

  it('binds current device when no marker', async () => {
    expect(await discardRefreshTokenIfRestored()).toBe(false);
    expect(await AsyncStorage.getItem(SESSION_DEVICE_ID)).toBe('dev-A');
  });

  it('keeps token on same device', async () => {
    await AsyncStorage.setItem(SESSION_DEVICE_ID, 'dev-A');
    await AsyncStorage.setItem(REFRESH_TOKEN, 'rt');
    expect(await discardRefreshTokenIfRestored()).toBe(false);
    expect(await AsyncStorage.getItem(REFRESH_TOKEN)).toBe('rt');
  });

  it('drops token restored from another device', async () => {
    await AsyncStorage.setItem(SESSION_DEVICE_ID, 'dev-B');
    await AsyncStorage.setItem(REFRESH_TOKEN, 'rt');
    await AsyncStorage.setItem(DEMO_SESSION_BACKUP_STORAGE_KEY, 'demo');
    await AsyncStorage.setItem(ACCESS_TOKEN, 'at');
    expect(await discardRefreshTokenIfRestored()).toBe(true);
    expect(await AsyncStorage.getItem(REFRESH_TOKEN)).toBeNull();
    expect(await AsyncStorage.getItem(DEMO_SESSION_BACKUP_STORAGE_KEY)).toBeNull();
    expect(await AsyncStorage.getItem(ACCESS_TOKEN)).toBe('at');
    expect(await AsyncStorage.getItem(SESSION_DEVICE_ID)).toBe('dev-A');
  });

  it('fails open when device id unavailable', async () => {
    getUniqueId.mockRejectedValue(new Error('no id'));
    await AsyncStorage.setItem(SESSION_DEVICE_ID, 'dev-B');
    await AsyncStorage.setItem(REFRESH_TOKEN, 'rt');
    expect(await discardRefreshTokenIfRestored()).toBe(false);
    expect(await AsyncStorage.getItem(REFRESH_TOKEN)).toBe('rt');
    expect(await AsyncStorage.getItem(SESSION_DEVICE_ID)).toBe('dev-B');
  });

  it('runs once per launch', async () => {
    await discardRefreshTokenIfRestored();
    await discardRefreshTokenIfRestored();
    expect(getUniqueId).toHaveBeenCalledTimes(1);
  });

  it('caches fail-open result for the launch', async () => {
    getUniqueId.mockRejectedValueOnce(new Error('no id'));
    expect(await discardRefreshTokenIfRestored()).toBe(false);
    expect(await discardRefreshTokenIfRestored()).toBe(false);
    expect(getUniqueId).toHaveBeenCalledTimes(1);
  });
});
