import { createContext, useContext } from 'react'
import type { HandleSwitchAcademy } from './hooks/academySwitch'

type HeaderActions = {
  // The header's academy switch: it revokes the old refresh token and rolls the child back on failure.
  handleSwitchAcademy?: HandleSwitchAcademy
}

export const HeaderActionsContext = createContext<HeaderActions>({})

export const useHeaderActions = (): HeaderActions => useContext(HeaderActionsContext)
