import { useState, useEffect } from "react";
import { useTranslation } from "react-i18next";
import { useRoute, useNavigation } from "@react-navigation/native";
import { Role } from "@/utils/enums";
import { LoginAccessTokenRequest } from "@/utils/types";
import { getErrorMessage, getAccessToken, getAcademyDomain, getLearningSpace } from "@/utils/helpers";
import { Routes } from "@/navigators/RouteName";
import useLogin from "@/containers/Login/hooks/useLogin";
import { runSessionReplacement } from "@/layouts/hooks/academySwitch";
import { acceptEmailInvitations, getAcademyByDomainApi } from "@/services/api/academyService";

const useAcademyInvitation = () => {
  const { t } = useTranslation();
  const navigation = useNavigation<any>();
  const route = useRoute<any>();
  const params = route.params || {};
  
  const domain = params.domain;
  const token = params.token;

  const [academy, setAcademy] = useState<any>();
  const [isLoading, setIsLoading] = useState<boolean>(false);
  const [isLoadingAcademy, setLoadingAcademy] = useState<boolean>(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const { handleLoginAccessToken } = useLogin();

  const acceptInvitation = async () => {
    if (!domain || !token) return;
    setErrorMessage(null);
    setIsLoading(true);
    try {
      const res = await acceptEmailInvitations(domain, token);
      const data = res.data;
      const requestBody: LoginAccessTokenRequest = {
        accessToken: data.accessToken,
        email: data.email,
        role: Role.Student,
        isMobile: true
      };
      // Same guarantees as an academy switch (epoch bump, 401 bracket, put-back on failure, old refresh token revoked).
      // A failed login has already shown its error.
      await runSessionReplacement(
        (isCurrent) =>
          handleLoginAccessToken(requestBody, false, domain, false, Routes.Auth.Home, false, { isCurrent }),
        { domain, isLearningSpace: false }
      );
    } catch (error) {
      const msg = getErrorMessage(t, error);
      setErrorMessage(msg);
    } finally {
      setIsLoading(false);
    }
  };

  useEffect(() => {
    const getAcademyByDomain = async () => {
      if (!domain) return;
      setLoadingAcademy(true);
      try {
        const res = await getAcademyByDomainApi(domain);
        const academyData = res.data?.data || res.data;
        setAcademy(academyData);
      } catch (error) {
        // Status or message only: the axios error carries the request headers.
        if (__DEV__) {
          const e = error as { response?: { status?: number }; message?: string };
          console.log("[AcademyInvitation] academy load failed:", e?.response?.status ?? e?.message);
        }
      }
      setLoadingAcademy(false);
    };

    const init = async () => {
      const accessToken = await getAccessToken();
      const academyDomain = await getAcademyDomain();
      const isLearningSpace = await getLearningSpace();

      if (!accessToken || (!academyDomain && !isLearningSpace)) {
        getAcademyByDomain();
      } else {
        alert(t("you_need_to_log_out_of_your_current_academy_to_use_the_invite_link"));
        navigation.navigate(Routes.Auth.Home);
      }
    };

    init();
  }, [domain]);

  useEffect(() => {
    if (academy?.id && token) {
      acceptInvitation();
    }
  }, [token, academy?.id]);

  // Only whether a session exists: the token itself never sits in component state.
  const [hasSession, setHasSession] = useState<boolean>(false);
  useEffect(() => {
    getAccessToken().then((accessToken) => setHasSession(!!accessToken));
  }, []);

  return {
    t,
    token,
    academy,
    domain,
    isLoading,
    isLoadingAcademy,
    errorMessage,
    navigation,
    hasSession
  };
};

export default useAcademyInvitation;
