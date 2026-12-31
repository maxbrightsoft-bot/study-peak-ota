import { useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { GRADE_OPTIONS } from "../configs/constants";
import { navigate } from "@/navigators/NavigationHelpers";
import { getErrorMessage, toast } from "@/utils/helpers";
import useAuthStore from "@/store/useAuthStore";
import { checkEmailApi, checkPhoneNumberApi, updateInfoLogin } from "../apiClients/authService";
import { Routes } from "@/navigators/RouteName";
import { APPLE_USER_KEY } from "@/utils/constants";
import { getDataStorage } from "@/utils/storage";

const defaultSteps = [
  "fullName",
  "phoneNumber",
  "parentName",
  "parentPhoneNumber",
  "parentEmail",
  "schoolName",
  "grade",
];

const appleSteps = [
  "fullName",
  "email",
  "phoneNumber",
  "parentName",
  "parentPhoneNumber",
  "parentEmail",
  "schoolName",
  "grade",
];

type Props = {
  values: any
  errors: any
  setFieldTouched: any
}

const useStepItem = ({ values, errors, setFieldTouched }: Props) => {
  const [step, setStep] = useState(0);
  const user = useAuthStore(state => state.user)
  const setLoading = useAuthStore(state => state.setLoading)
  const setUser = useAuthStore(state => state.setUser)
  const setHasEnteredSelectAcademy = useAuthStore(state => state.setHasEnteredSelectAcademy)
  const { t } = useTranslation();
  const [isCheckPhoneNumber, setIsCheckPhoneNumber] = useState<boolean>(false)
  const [isCheckEmail, setIsCheckEmail] = useState<boolean>(false)
  const steps = useMemo(
    () => (user?.loginMethod === "Apple" ? appleSteps : defaultSteps),
    [user?.loginMethod]
  )
  const stepKey = steps[step]

  const formatPhone = (text?: string) => {
    if (!text || typeof text !== 'string') return ''
    const cleaned = text.replace(/\D/g, "");

    const match = cleaned.match(/^(\d{0,3})(\d{0,3})(\d{0,4})$/);

    if (!match) return text;

    return [match[1], match[2], match[3]]
      .filter(Boolean)
      .join("-");
  };

  const onNext = async (num: number) => {
    const stepKey = steps[num];
    setFieldTouched(stepKey, true)
    const isOptionalStep = stepKey === "phoneNumber" || stepKey === "parentEmail";
    const value = values[stepKey];
    const isEmpty = typeof value === "string" ? !value.trim() : !value;
    if ((!isOptionalStep && isEmpty) || errors[stepKey]) return;
    if (num < steps.length - 1) {
      setStep((prev) => prev + 1);
    } else {
      await handleUpdateInfo()
    }
  };

  const handleCheckPhoneNumber = async () => {
    setFieldTouched('phoneNumber', true)
    if (!values.phoneNumber?.trim() || errors.phoneNumber) return
    try {
      setLoading(true)
      await checkPhoneNumberApi({ phoneNumber: values.phoneNumber })
      toast.success(t('phone_number_is_available'))
      setIsCheckPhoneNumber(true)
    } catch (error: any) {
      toast.error(getErrorMessage(t, error))
    }
    setLoading(false)
  }

  const handleCheckEmail = async () => {
    setFieldTouched('email', true)
    if (!values.email?.trim() || errors.email) return
    try {
      setLoading(true)
      await checkEmailApi(values.email.trim())
      toast.success(t('email_available'))
      setIsCheckEmail(true)
    } catch (error: any) {
      toast.error(getErrorMessage(t, error))
    }
    setLoading(false)
  }

  const onPrev = () => {
    if (step > 0) {
      setStep((prev) => prev - 1);
    }
  };

  const handleUpdateInfo = async () => {
    setLoading(true)
    try {
      const isAppleLogin = !!(await getDataStorage(APPLE_USER_KEY))
      const payload = {
        ...values,
        parentEmail: values.parentEmail?.trim() || "",
        ...(user?.loginMethod === "Apple" ? { email: values.email?.trim() } : {}),
        isAppleLogin,
      }

      const res = await updateInfoLogin(payload);

      if (res.data?.academyDomain) {
        setHasEnteredSelectAcademy(true)
      }

      setUser({ ...res.data, isNotEnoughStatements: false })

      setTimeout(() => {
        navigate(Routes.Auth.Home)
      }, 100)

    } catch (error: any) {
      toast.error(getErrorMessage(t, error))
    }
    setLoading(false)
  }

  const subjectOptions = useMemo(() => {
    return [
      {
        label: t("none"),
        value: '',
      },
      {
        label: t("liberal_arts"),
        value: t("liberal_arts"),
      },
      {
        label: t("science"),
        value: t("science"),
      },
    ];
  }, [t]);

  const gradeOptions = useMemo(() => {
    return [
      ...GRADE_OPTIONS.map((i) => ({
        ...i,
        label: typeof i.label === "string" ? t(i.label) : i.label,
      })),
    ];
  }, [t, values.schoolName]);

  return {
    t,
    step,
    stepKey,
    onNext,
    onPrev,
    user,
    setIsCheckPhoneNumber,
    isCheckPhoneNumber,
    handleCheckPhoneNumber,
    setIsCheckEmail,
    isCheckEmail,
    handleCheckEmail,
    formatPhone,
    subjectOptions,
    gradeOptions,
    stepCount: steps.length
  }
}

export default useStepItem