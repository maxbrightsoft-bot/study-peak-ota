import axios from "axios";
import { Platform } from "react-native";
import DeviceInfo from "react-native-device-info";
import {
  AcademyHeaders,
  BASE_URL,
  LANGUAGE,
  LanguageHeaders,
  NoAcademyHeaders,
} from "@/utils/constants";
import { getDataStorage } from "@/utils/storage";
import useAppStore from "@/store/useAppStore";

const AUTH_URL = `${BASE_URL}/api/auth`;

const buildAuthClientConfig = async (
  domain?: string | null,
  isLearningSpace?: boolean,
  accessToken?: string
) => {
  const language = await getDataStorage(LANGUAGE).catch(() => null);
  const bundleVersion = useAppStore.getState().bundleVersion;

  return {
    timeout: 10000,
    headers: {
      "Content-Type": "application/json",
      "x-platform": Platform.OS,
      "x-app-version": DeviceInfo.getVersion(),
      ...(bundleVersion ? { "x-bundle-version": bundleVersion } : {}),
      // Like apiClient: lets a dev build through the store / OTA version check
      ...(__DEV__ ? { "x-dev-mode": "true" } : {}),
      ...(language ? { [LanguageHeaders]: `${language}` } : {}),
      ...(accessToken ? { Authorization: `Bearer ${accessToken}` } : {}),
      ...(domain && !isLearningSpace ? { [AcademyHeaders]: domain } : {}),
      ...(isLearningSpace ? { [NoAcademyHeaders]: "true" } : {}),
    },
  };
};

export const apiRefreshToken = async (
  accessToken: string,
  refreshToken: string,
  domain?: string | null,
  isLearningSpace?: boolean
) =>
  axios.post(
    `${AUTH_URL}/refresh-token`,
    { accessToken, refreshToken },
    await buildAuthClientConfig(domain, isLearningSpace)
  );

export const apiBootstrapRefreshToken = async (
  accessToken: string,
  domain?: string | null,
  isLearningSpace?: boolean
) =>
  axios.post(
    `${AUTH_URL}/bootstrap-refresh-token`,
    undefined,
    await buildAuthClientConfig(domain, isLearningSpace, accessToken)
  );

export const apiRevokeToken = async (
  refreshToken: string,
  domain?: string | null,
  isLearningSpace?: boolean
) =>
  axios.post(
    `${AUTH_URL}/revoke-token`,
    { refreshToken },
    await buildAuthClientConfig(domain, isLearningSpace)
  );

