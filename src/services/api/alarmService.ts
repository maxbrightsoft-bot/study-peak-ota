import { AlarmResumeOrPauseRequest, StartAlarmRequest, ToggleAlarmSpeakerRequest } from "@/utils/types/alarm";
import { api } from "./apiClient";
import { BASE_URL, NO_CACHE_HEADERS, SUPER_ADMIN_BASE_URL } from "@/utils/constants";

const ADMIN_ALARM_URL = `${SUPER_ADMIN_BASE_URL}/api/users/alarm`;
const ALARM_URL = `${BASE_URL}/api/user/alarm`;

export const getSuperAdminAlarmApi = async (config?: { timeout: number }) =>
  api.get(`${ADMIN_ALARM_URL}`, { ...config, headers: NO_CACHE_HEADERS });

export const getAlarmApi = async (config?: { timeout: number }) =>
  api.get(`${ALARM_URL}`, { ...config, headers: NO_CACHE_HEADERS });

export const startStudentAlarmApi = async (data: StartAlarmRequest, config?: { timeout: number }) =>
  api.post(`${ALARM_URL}`, data, config);

export const pauseStudentAlarmApi = async (data: AlarmResumeOrPauseRequest, config?: { timeout: number }) =>
  api.put(`${ALARM_URL}`, data, config);

export const startSuperStudentAlarmApi = async (data: StartAlarmRequest, config?: { timeout: number }) =>
  api.post(`${ADMIN_ALARM_URL}`, data, config);

export const pauseSuperStudentAlarmApi = async (data: AlarmResumeOrPauseRequest, config?: { timeout: number }) =>
  api.put(`${ADMIN_ALARM_URL}`, data, config);

export const toggleAlarmSpeakerApi = async (data: ToggleAlarmSpeakerRequest, config?: { timeout: number }) =>
  api.post(`${ALARM_URL}/speaker`, data, config);
export const toggleSuperAlarmSpeakerApi = async (data: ToggleAlarmSpeakerRequest, config?: { timeout: number }) =>
  api.post(`${ADMIN_ALARM_URL}/speaker`, data, config);
