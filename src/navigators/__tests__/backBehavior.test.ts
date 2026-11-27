import {
  CommonActions,
  ParamListBase,
  TabNavigationState,
  TabRouter,
} from '@react-navigation/native'
import { Routes } from '../RouteName'

const ROUTE_NAMES = [
  Routes.Auth.Home,
  Routes.Auth.ExamList,
  Routes.Auth.DoExam,
  Routes.Auth.ExamResult,
  Routes.Auth.Profile,
]

const createRouterOptions = () => ({
  routeNames: ROUTE_NAMES,
  routeParamList: {} as Record<string, object | undefined>,
  routeGetIdList: {},
})

const applyAction = (
  router: ReturnType<typeof TabRouter>,
  state: TabNavigationState<ParamListBase>,
  action: Parameters<ReturnType<typeof TabRouter>['getStateForAction']>[1],
  options: ReturnType<typeof createRouterOptions>
): TabNavigationState<ParamListBase> => {
  const next = router.getStateForAction(state, action, options)
  if (!next || next.stale !== false) {
    throw new Error('Expected concrete TabNavigationState after navigation action')
  }
  return next
}

describe('Authorized TabRouter backBehavior="fullHistory"', () => {
  test('should_return_to_previous_screen_step_by_step_when_going_back', () => {
    const router = TabRouter({ backBehavior: 'fullHistory' })
    const options = createRouterOptions()

    let state = router.getInitialState(options)
    expect(state.routes[state.index].name).toBe(Routes.Auth.Home)

    state = applyAction(router, state, CommonActions.navigate(Routes.Auth.ExamList), options)
    state = applyAction(
      router,
      state,
      CommonActions.navigate(Routes.Auth.DoExam, { examCode: 'EX1' }),
      options
    )
    state = applyAction(
      router,
      state,
      CommonActions.navigate(Routes.Auth.ExamResult, { examCode: 'EX1' }),
      options
    )
    expect(state.routes[state.index].name).toBe(Routes.Auth.ExamResult)

    state = applyAction(router, state, CommonActions.goBack(), options)
    expect(state.routes[state.index].name).toBe(Routes.Auth.DoExam)

    state = applyAction(router, state, CommonActions.goBack(), options)
    expect(state.routes[state.index].name).toBe(Routes.Auth.ExamList)

    state = applyAction(router, state, CommonActions.goBack(), options)
    expect(state.routes[state.index].name).toBe(Routes.Auth.Home)

    const atRoot = router.getStateForAction(state, CommonActions.goBack(), options)
    expect(atRoot).toBeNull()
  })

  test('should_preserve_duplicate_routes_and_params_when_revisiting_a_screen', () => {
    const router = TabRouter({ backBehavior: 'fullHistory' })
    const options = createRouterOptions()

    let state = router.getInitialState(options)
    state = applyAction(
      router,
      state,
      CommonActions.navigate(Routes.Auth.ExamResult, { examCode: 'EX1' }),
      options
    )
    state = applyAction(router, state, CommonActions.navigate(Routes.Auth.ExamList), options)
    state = applyAction(
      router,
      state,
      CommonActions.navigate(Routes.Auth.ExamResult, { examCode: 'EX2' }),
      options
    )

    expect(state.routes[state.index].params).toEqual({ examCode: 'EX2' })

    state = applyAction(router, state, CommonActions.goBack(), options)
    expect(state.routes[state.index].name).toBe(Routes.Auth.ExamList)

    state = applyAction(router, state, CommonActions.goBack(), options)
    expect(state.routes[state.index].name).toBe(Routes.Auth.ExamResult)
    expect(state.routes[state.index].params).toEqual({ examCode: 'EX1' })
  })
})
