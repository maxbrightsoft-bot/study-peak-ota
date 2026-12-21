import { Platform } from 'react-native'
import DeviceInfo from 'react-native-device-info'
import useAppStore from '@/store/useAppStore'

type HeaderTarget = { [key: string]: unknown }

/** Version/platform headers the BE MobileVersionCheckMiddleware requires on every mobile call. */
export const applyVersionHeaders = (headers: HeaderTarget) => {
  headers['x-platform'] = Platform.OS
  headers['x-app-version'] = DeviceInfo.getVersion()
  headers['x-bundle-version'] = useAppStore.getState().bundleVersion
  if (__DEV__) {
    headers['x-dev-mode'] = 'true'
  }
}
