import useLogin from "@/containers/Login/hooks/useLogin"
import { getUserAcademies } from "@/layouts/apiClients/academyServices"
import { performAcademySwitch } from "@/layouts/hooks/academySwitch"
import { navigate } from "@/navigators/NavigationHelpers"
import { Routes } from "@/navigators/RouteName"
import useAuthStore from "@/store/useAuthStore"
import { getErrorMessage, toast } from "@/utils/helpers"
import { AcademyResponse } from "@/utils/types"
import { useEffect, useMemo, useState } from "react"
import { useTranslation } from "react-i18next"

const useSelectAcademy = () => {
  const { t } = useTranslation()
  const academies = useAuthStore(state => state.academies)
  const user = useAuthStore(state => state.user)
  const setLoading = useAuthStore(state => state.setLoading)
  const setAcademies = useAuthStore(state => state.setAcademies)
  const setHasEnteredSelectAcademy = useAuthStore(state => state.setHasEnteredSelectAcademy)
  const { handleLoginAccessToken } = useLogin()
  const [academy, setAcademy] = useState<number>()

  const getAcademies = async (isLoading: boolean = true) => {
    if (!user) return
    isLoading && setLoading(true)
    try {
      const res = await getUserAcademies()
      const items: AcademyResponse[] = res.data.items || []
      setAcademies(items)
    } catch (error) {
      toast.error(getErrorMessage(t, error))
    }
    isLoading && setLoading(false)
  }

  useEffect(() => {
    getAcademies()
  }, [user?.academyDomain, user?.email])

  const handleSelectedAcademy = (value: number) => {
    setAcademy(value)
  }

  const academyOptions = useMemo(() => {
    return [
      {
        label: t('my_study_space'),
        value: undefined
      },
      ...academies.map((i) => ({
        ...i,
        label: i.name,
        value: i.id
      })),
    ];
  }, [t, academies]);

  const handleSwitchAcademy = async (
    isLearningSpace: boolean,
    isLoading: boolean = true,
  ) => {
    isLoading && setLoading(true)

    try {
      const selectedAcademy = academies.find((i) => i.id === academy)
      // Same path as the header switch (role: the user's in an academy, Student in the study space);
      // revokes the old refresh token, epoch-guarded, rolls back on failure.
      const isSwitched = await performAcademySwitch(
        {
          isLearningSpace,
          selectedAcademy,
          targetChild: { studentSuperId: useAuthStore.getState().selectedStudentSuperId }
        },
        { handleLoginAccessToken, onError: (error) => toast.error(getErrorMessage(t, error)) }
      )
      if (isSwitched) navigate(Routes.Auth.Home)
    } finally {
      setHasEnteredSelectAcademy(true)
      isLoading && setLoading(false)
    }
  }

  return {
    user,
    academy,
    handleSwitchAcademy,
    academyOptions,
    handleSelectedAcademy,
    getAcademies
  }
}

export default useSelectAcademy
