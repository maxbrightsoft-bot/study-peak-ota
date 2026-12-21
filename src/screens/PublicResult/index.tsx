import React, { useCallback } from 'react'
import type { NativeStackScreenProps } from '@react-navigation/native-stack'
import type { ParamListBase } from '@react-navigation/native'
import PublicResult from '@/containers/PublicResult/views/PublicResult'
import { MainRoutes, Routes } from '@/navigators/RouteName'
import useAuthStore from '@/store/useAuthStore'
import type { PublicResultLink } from '@/navigators/publicResultLink'

type Props = NativeStackScreenProps<ParamListBase>

const PublicResultScreen = ({ route, navigation }: Props) => {
  const params = route.params as Partial<PublicResultLink> | undefined
  const isSignedIn = useAuthStore(state => !!state.user?.id)
  const canGoBack = navigation.canGoBack()

  // Back to the previous screen; on a cold start, the home of the current state (app home or Login).
  const handleClose = useCallback(() => {
    if (navigation.canGoBack()) {
      navigation.goBack()
      return
    }
    navigation.reset({ index: 0, routes: [{ name: isSignedIn ? MainRoutes.AuthStack : MainRoutes.UnAuthStack }] })
  }, [navigation, isSignedIn])

  const handleStudentLogin = useCallback(
    (domain: string) => {
      navigation.navigate(MainRoutes.UnAuthStack, { screen: Routes.UnAuth.Login, params: { domain } })
    },
    [navigation]
  )

  return (
    <PublicResult
      key={`${params?.domain ?? ''}/${params?.token ?? ''}`}
      domain={params?.domain ?? ''}
      token={params?.token ?? ''}
      canGoBack={canGoBack}
      onClose={handleClose}
      onStudentLogin={handleStudentLogin}
    />
  )
}

export default PublicResultScreen
