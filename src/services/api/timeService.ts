import { getGuestSession } from "@/containers/GuestExam/utils/guestSession";
import useAuthStore from "@/store/useAuthStore";
import { ACADEMY_DOMAIN, BASE_URL, NoAcademyHeaders } from "@/utils/constants";
import { getDataStorage } from "@/utils/storage";
import { api } from "./apiClient";

const TIME_API = `${BASE_URL}/api/auth/time`;

export const getTimeServerApi = async (timeout = 5000) => {
  const { user } = useAuthStore.getState();
  const academyDomain = user ? user.academyDomain : await getDataStorage(ACADEMY_DOMAIN);
  // Without an academy or this header the server answers 400.
  const isOutsideAcademy = !academyDomain && !getGuestSession();
  return api.get(TIME_API, {
    headers: {
      'Cache-Control': 'no-cache',
      ...(isOutsideAcademy ? { [NoAcademyHeaders]: 'true' } : {}),
    },
    timeout,
  });
};
