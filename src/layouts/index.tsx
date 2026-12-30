import { useMemo } from 'react'
import { StatusBar, StyleSheet, View } from 'react-native'

import Header from './Header'
import { HeaderActionsContext } from './HeaderActionsContext'
import { noLayoutScreens } from '@/navigators/RouteName'
import { currentScreen } from '@/navigators/NavigationHelpers'
import { palette } from '@/theme'
import { ScaledSheet } from 'react-native-size-matters'
import { SafeAreaView } from 'react-native-safe-area-context'
import Watermark from '@/components/Watermark'

import { useNavigationState } from '@react-navigation/native'

interface Props {
  children?: React.ReactNode
  headerProps?: any
  hideHeader?: boolean
}

const LayoutApp = ({ children, headerProps, hideHeader = false }: Props) => {
  const currentRouteName = useNavigationState((state) => {
    if (!state) return undefined
    let route: any = state.routes[state.index]
    while (route?.state) {
      route = route.state.routes[route.state.index]
    }
    while (route?.params?.screen) {
      route = { name: route.params.screen, params: route.params.params }
    }
    return route?.name
  })

  const headerActions = useMemo(
    () => ({ handleSwitchAcademy: headerProps?.handleSwitchAcademy }),
    [headerProps?.handleSwitchAcademy]
  )

  const isNoLayout = hideHeader || noLayoutScreens.includes(currentRouteName || currentScreen())

  return (
    <SafeAreaView
      style={[
        styles.container,
        { backgroundColor: isNoLayout ? '#FFF' : palette.main[600] }
      ]}
      edges={['top']}
    >
      <StatusBar
        barStyle={isNoLayout ? 'dark-content' : 'light-content'}
        backgroundColor={isNoLayout ? '#FFF' : palette.main[600]}
      />
      {!isNoLayout && <Header headerProps={headerProps} />}
      <HeaderActionsContext.Provider value={headerActions}>{children}</HeaderActionsContext.Provider>
      <Watermark />
    </SafeAreaView>
  )
}

export default LayoutApp

const styles = ScaledSheet.create({
  container: {
    flex: 1,
    backgroundColor: '#FFF',
    position: 'relative',
  }
})
