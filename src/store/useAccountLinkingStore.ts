import { create } from "zustand";
import { immer } from "zustand/middleware/immer";
import { Role, AccountLinkMethod, AccountLinkStatus } from "@/utils/enums";
import {
  AccountLinkResponse,
  getWaitingApprovalLinkRequestsApi,
  checkUnsyncedAccountLinksApi,
  ParentLinkResponse,
  getLinkedStudentsForParentApi,
} from "@/containers/AccountLinking/apiClients";
import { toast, getMessageFromError, checkIsStudent } from "@/utils/helpers";
import i18n from "@/languages/i18n";
import { getSessionEpoch } from "@/services/auth/sessionEpoch";
import useAuthStore from "@/store/useAuthStore";
import { PusherMember } from "@pusher/pusher-websocket-react-native";

export interface ParentRequestLink {
  id: number;
  linkId?: number;
  parentName: string;
  parentEmail?: string;
  parentAvatar?: string;
  createdAt?: string;
  expiredTime?: string;
  status?: AccountLinkStatus;
}

interface AccountLinkingState {
  linkKey: string | null;
  linkCode: string | null;
  qrImage: string | null;
  expiredTime: string | null;
  studentEmail: string | null;
  methodLink: AccountLinkMethod | null;
  selectedRole: Role | null;
  parentRequestLink: ParentRequestLink | null;
  acceptedLinkData: AccountLinkResponse | null;
  acceptedLinkId: number | null;
  linkedAccounts: AccountLinkResponse[];
  pendingRequests: AccountLinkResponse[];
  subscribedChannel: string | null;
  isCancelledByStudent: boolean;
  isManualCancelling: boolean;
  isFromShareLink: boolean;
  hasUnsyncedLinks: boolean;
  isStudentAccepted: boolean;
  targetDomain: string | null;
  studySpaceSelectedStudent: ParentLinkResponse | null;
  studySpaceLinkedStudents: ParentLinkResponse[];
  studySpaceLastSelectedStudent: ParentLinkResponse | null;
}

interface AccountLinkingActions {
  setLinkKey: (key: string | null) => void;
  setStudentEmail: (email: string | null, methodLink?: AccountLinkMethod) => void;
  setSelectedRole: (role: Role | null) => void;
  setParentRequestLink: (request: ParentRequestLink | null) => void;
  setAcceptedLinkData: (data: AccountLinkResponse | null) => void;
  setAcceptedLinkId: (id: number | null) => void;
  setLinkedAccounts: (accounts: AccountLinkResponse[]) => void;
  fetchWaitingApprovalRequestsApi: () => Promise<AccountLinkResponse[]>;
  setSubscribedChannel: (channelName: string | null) => void;
  setLinkData: (data: { key: string; code: string; image: string; expiredTime: string }, studentEmail?: string) => void;
  clearLinkData: () => void;
  setIsCancelledByStudent: (val: boolean) => void;
  setIsManualCancelling: (val: boolean) => void;
  setIsStudentAccepted: (val: boolean) => void;
  setIsFromShareLink: (val: boolean) => void;
  setTargetDomain: (domain: string | null) => void;
  setHasUnsyncedLinks: (val: boolean) => void;
  checkUnsyncedLinksApi: () => Promise<boolean>;
  setStudySpaceSelectedStudent: (student: ParentLinkResponse | null) => void;
  setStudySpaceLastSelectedStudent: (student: ParentLinkResponse | null) => void;
  setStudySpaceLinkedStudents: (students: ParentLinkResponse[]) => void;
  /** The fresh list, or null when it could not be loaded (or belongs to a session or screen that is gone). */
  syncStudySpaceLinkedStudents: (signal?: AbortSignal) => Promise<ParentLinkResponse[] | null>;
  resetStudySpaceState: (clearSaved?: boolean) => void;
  reset: () => void;
}

type AccountLinkingStore = AccountLinkingState & AccountLinkingActions;

let pendingRequestsAbortController: AbortController | null = null;

export const buildAccountLinkingChannelName = (
  email: string,
  method: AccountLinkMethod,
  isParent: boolean,
  superId?: string | number | null,
) => {
  const normalizedEmail = email ? email.trim().toLowerCase() : '';
  let channelName = `presence-account-linking-${normalizedEmail}-${method}`;
  if (method === AccountLinkMethod.ShareLink && isParent && superId) {
    channelName += `-${superId}`;
  }
  return channelName;
};

const initialAccountLinkingState: AccountLinkingState = {
  linkKey: null,
  linkCode: null,
  qrImage: null,
  expiredTime: null,
  studentEmail: null,
  methodLink: null,
  selectedRole: null,
  parentRequestLink: null,
  acceptedLinkData: null,
  acceptedLinkId: null,
  linkedAccounts: [],
  pendingRequests: [],
  isCancelledByStudent: false,
  isManualCancelling: false,
  subscribedChannel: null,
  isFromShareLink: false,
  hasUnsyncedLinks: false,
  isStudentAccepted: false,
  targetDomain: null,
  studySpaceSelectedStudent: null,
  studySpaceLinkedStudents: [],
  studySpaceLastSelectedStudent: null,
};

const useAccountLinkingStore = create<AccountLinkingStore>()(
  immer((set, get) => ({
    ...initialAccountLinkingState,

    setTargetDomain: (domain) => {
      set((state) => {
        state.targetDomain = domain;
      });
    },

    setIsStudentAccepted: (val) => {
      set((state) => {
        state.isStudentAccepted = val;
      });
    },

    setIsManualCancelling: (val) => {
      set((state) => {
        state.isManualCancelling = val;
      });
    },

    setHasUnsyncedLinks: (val) => {
      set((state) => {
        state.hasUnsyncedLinks = val;
      });
    },

    checkUnsyncedLinksApi: async () => {
      const epoch = getSessionEpoch();
      try {
        const res = await checkUnsyncedAccountLinksApi();
        // Logout or switch during the request: no "!" from the previous session.
        if (epoch !== getSessionEpoch()) return false;
        const hasUnsynced = Boolean(res?.data?.data);
        set((state) => {
          state.hasUnsyncedLinks = hasUnsynced;
        });
        return hasUnsynced;
      } catch {
        return false;
      }
    },

    setIsFromShareLink: (val) => {
      set((state) => {
        state.isFromShareLink = val;
      });
    },

    setSubscribedChannel: (channelName) => {
      set((state) => {
        state.subscribedChannel = channelName;
      });
    },

    setLinkKey: (key) => {
      set((state) => {
        state.linkKey = key;
      });
    },

    setStudentEmail: (email, methodLink = AccountLinkMethod.Code) => {
      set((state) => {
        state.studentEmail = email ? email.trim().toLowerCase() : null;
        if (email) {
          state.methodLink = methodLink;
        } else {
          state.methodLink = null;
        }
        state.subscribedChannel = null;
      });
    },

    setSelectedRole: (role) => {
      set((state) => {
        state.selectedRole = role;
      });
    },

    setParentRequestLink: (request) => {
      set((state) => {
        state.parentRequestLink = request;
      });
    },

    setAcceptedLinkData: (data) => {
      set((state) => {
        state.acceptedLinkData = data;
      });
    },

    setLinkedAccounts: (accounts) => {
      set((state) => {
        state.linkedAccounts = accounts;
      });
    },

    setAcceptedLinkId: (id) => {
      set((state) => {
        state.acceptedLinkId = id;
      });
    },

    setIsCancelledByStudent: (val) => {
      set((state) => {
        state.isCancelledByStudent = val;
      });
    },


    setLinkData: (data, studentEmail) => {
      set((state) => {
        state.linkKey = data.key;
        state.linkCode = data.code;
        state.qrImage = data.image;
        state.expiredTime = data.expiredTime;
        if (studentEmail) {
          state.studentEmail = studentEmail.trim().toLowerCase();
          state.methodLink = AccountLinkMethod.Code;
        }
      });
    },

    fetchWaitingApprovalRequestsApi: async () => {
      if (!checkIsStudent()) {
        set((state) => {
          state.pendingRequests = [];
        });
        return [];
      }

      if (pendingRequestsAbortController) {
        pendingRequestsAbortController.abort();
      }
      pendingRequestsAbortController = new AbortController();
      const currentController = pendingRequestsAbortController;

      const epoch = getSessionEpoch();
      try {
        const response = await getWaitingApprovalLinkRequestsApi(currentController.signal);
        const data = response.data?.data || [];
        // Logout during the request: do not write the previous user's data back
        if (epoch !== getSessionEpoch()) return [];
        set((state) => {
          state.pendingRequests = data;
        });
        return data;
      } catch (error: any) {
        if (epoch !== getSessionEpoch()) return [];
        if (error?.name !== 'CanceledError' && error?.message !== 'canceled') {
          toast.error(getMessageFromError(i18n.t, error));
        }
        return [];
      } finally {
        if (pendingRequestsAbortController === currentController) {
          pendingRequestsAbortController = null;
        }
      }
    },

    clearLinkData: () => {
      set((state) => {
        state.linkKey = null;
        state.linkCode = null;
        state.qrImage = null;
        state.expiredTime = null;
        state.studentEmail = null;
        state.methodLink = null;
        state.parentRequestLink = null;
        state.acceptedLinkData = null;
        state.acceptedLinkId = null;
        state.linkedAccounts = [];
        state.isCancelledByStudent = false;
        state.isManualCancelling = false;
        state.isStudentAccepted = false;
        state.targetDomain = null;
      });
    },

    setStudySpaceSelectedStudent: (student) => {
      set((state) => {
        state.studySpaceSelectedStudent = student;
        state.studySpaceLastSelectedStudent = student;
      });
    },

    setStudySpaceLastSelectedStudent: (student) => {
      set((state) => {
        state.studySpaceLastSelectedStudent = student;
      });
    },

    setStudySpaceLinkedStudents: (students) => {
      set((state) => {
        state.studySpaceLinkedStudents = students;
        if (state.studySpaceSelectedStudent && !students.some((s) => s.id === state.studySpaceSelectedStudent?.id)) {
          state.studySpaceSelectedStudent = null;
          state.studySpaceLastSelectedStudent = null;
        }
      });
    },

    syncStudySpaceLinkedStudents: async (signal?: AbortSignal) => {
      const epoch = getSessionEpoch();
      try {
        const response = await getLinkedStudentsForParentApi(signal);
        const studentsList = response.data?.data || [];
        if (epoch !== getSessionEpoch() || signal?.aborted) return null;
        get().setStudySpaceLinkedStudents(studentsList);
        return studentsList;
      } catch (error) {
        if (epoch !== getSessionEpoch() || signal?.aborted) return null;
        // Status or message only: the axios error carries the request headers (Authorization).
        const e = error as { response?: { status?: number }; message?: string };
        console.error("Failed to fetch Study Space linked students:", e?.response?.status ?? e?.message);
        get().setStudySpaceLinkedStudents([]);
        return null;
      }
    },

    reset: () => {
      pendingRequestsAbortController?.abort();
      pendingRequestsAbortController = null;
      set((state) => {
        Object.assign(state, initialAccountLinkingState);
      });
    },

    resetStudySpaceState: (clearSaved = false) => {
      set((state) => {
        state.studySpaceSelectedStudent = null;
        state.studySpaceLinkedStudents = [];
        if (clearSaved) {
          state.studySpaceLastSelectedStudent = null;
        }
      });
    },
  }))
);

/**
 * Resolves true once the given presence channel is subscribed, false on timeout or abort.
 */
export const waitForPusherSubscribed = (
  channelName: string,
  timeoutMs = 8000,
  signal?: AbortSignal
): Promise<boolean> =>
  new Promise((resolve) => {
    if (!channelName) {
      resolve(false);
      return;
    }
    if (signal?.aborted) {
      resolve(false);
      return;
    }

    const target = channelName.toLowerCase();
    const isMatch = (name: string | null) => name?.toLowerCase() === target;
    if (isMatch(useAccountLinkingStore.getState().subscribedChannel)) {
      resolve(true);
      return;
    }

    let isResolved = false;
    let timer: NodeJS.Timeout | null = null;
    let stopListening: () => void = () => {};

    const finish = (result: boolean) => {
      if (isResolved) return;
      isResolved = true;
      cleanup();
      resolve(result);
    };

    const cleanup = () => {
      if (timer) {
        clearTimeout(timer);
        timer = null;
      }
      try {
        stopListening();
      } catch {
        // ignore
      }
      if (signal) {
        signal.removeEventListener('abort', handleAbort);
      }
    };

    const handleAbort = () => finish(false);

    if (signal) {
      signal.addEventListener('abort', handleAbort);
    }

    timer = setTimeout(handleAbort, timeoutMs);

    // Zustand store listener (not the Pusher channel); stopListening() only removes this listener
    stopListening = useAccountLinkingStore.subscribe((state) => {
      if (isMatch(state.subscribedChannel)) {
        finish(true);
      }
    });
  });

/**
 * Checks if the presence channel currently has a student subscribed with studentEmail.
 * Returns false if the channel has no members, or only has the current user (Parent).
 */
export const isStudentSubscribedToChannel = (
  channelName: string,
  studentEmail: string
): boolean => {
  const pusher = useAuthStore.getState().pusher;
  if (!pusher) return false;

  const channel = pusher.getChannel?.(channelName);
  if (!channel || !channel.members) return false;

  const targetEmail = studentEmail.trim().toLowerCase();
  const currentUser = useAuthStore.getState().user;
  const currentUserId = currentUser?.id != null ? String(currentUser.id) : null;
  const currentUserEmail = currentUser?.email?.trim().toLowerCase();

  const membersList: PusherMember[] = channel.members instanceof Map
    ? Array.from(channel.members.values())
    : [];

  if (__DEV__) {
    console.log('[Pusher] Channel members count:', channel.members instanceof Map ? channel.members.size : 0);
    console.log('[Pusher] Members list:', membersList.map((m) => ({ userId: m.userId, userInfo: m.userInfo })));
  }

  // Filter out the current user (Parent)
  const otherMembers = membersList.filter((m: PusherMember) => {
    if (channel.me && m.userId === channel.me.userId) return false;
    if (currentUserId && m.userId === currentUserId) return false;
    const memberEmail = (m.userInfo?.email || m.userInfo?.Email || '').trim().toLowerCase();
    if (currentUserEmail && memberEmail === currentUserEmail) return false;
    return true;
  });

  if (otherMembers.length === 0) {
    return false;
  }

  // Check if any other member has student's email
  return otherMembers.some((m: PusherMember) => {
    const memberEmail = (m.userInfo?.email || m.userInfo?.Email || '').trim().toLowerCase();
    return memberEmail === targetEmail;
  });
};

export default useAccountLinkingStore;
