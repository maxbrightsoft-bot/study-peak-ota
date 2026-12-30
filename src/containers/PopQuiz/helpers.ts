import { PopQuizSolveTarget } from '@/utils/enums';
import useAuthStore from '@/store/useAuthStore';
import { navigate } from '@/navigators/NavigationHelpers';
import { Routes } from '@/navigators/RouteName';
import { TEXTBOOK_TABS } from '@/containers/Textbook/configs/constants';

export const getSolveTargetLabel = (
  target?: PopQuizSolveTarget | number | string | null,
  t?: (key: string) => string
): string => {
  if (target === undefined || target === null || !t) return '';
  const numTarget = typeof target === 'string' ? Number(target) : target;
  if (target === PopQuizSolveTarget.Child || target === 'Child' || numTarget === 0) {
    return t('my_child');
  }
  if (target === PopQuizSolveTarget.Friend || target === 'Friend' || numTarget === 1) {
    return t('friend');
  }
  if (target === PopQuizSolveTarget.Group || target === 'Group' || numTarget === 2) {
    return t('study_group');
  }
  if (target === PopQuizSolveTarget.Myself || target === 'Myself' || numTarget === 3) {
    return t('myself');
  }
  return '';
};

export const navigateToPopQuizList = () => {
  const { user, selectedAcademy } = useAuthStore.getState();
  const hasAcademy = Boolean(selectedAcademy?.domain || user?.academyDomain);
  if (hasAcademy) {
    navigate(Routes.Auth.Textbook as any, { tab: TEXTBOOK_TABS.POP_QUIZ });
  } else {
    navigate(Routes.Auth.PopQuiz as any);
  }
};

/** A parent only views results: a received quiz can be opened once the child has finished it. */
export const canOpenReceivedPopQuiz = (item: { isFinished?: boolean }, isParent: boolean): boolean =>
  !isParent || !!item?.isFinished;

/**
 * Navigates to the child's PopQuiz result directly when viewing as a parent and the child already finished it;
 * otherwise opens PopQuizIntro (where pure Parents remain blocked from taking unfinished quizzes).
 */
export const openReceivedPopQuiz = (
  navigateFn: (route: any, params?: Record<string, any>) => void,
  item: { code?: string; isFinished?: boolean; popQuizStatus?: any; solveTarget?: any },
  isParentMode: boolean
) => {
  if (isParentMode && item?.isFinished && item?.code) {
    navigateFn(Routes.Auth.PopQuizResult, { code: item.code });
    return;
  }
  navigateFn(Routes.Auth.PopQuizIntro, {
    code: item?.code,
    ...(item?.popQuizStatus !== undefined ? { popQuizStatus: item.popQuizStatus } : {}),
    ...(item?.solveTarget !== undefined ? { solveTarget: item.solveTarget } : {}),
  });
};

