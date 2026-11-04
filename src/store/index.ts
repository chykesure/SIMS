import { create } from "zustand";

export type PageView =
  | "login"
  | "register"
  | "pending-approval"
  | "payment-upload"
  | "admission"
  | "session-select"
  | "subscription"
  | "dashboard"
  | "students"
  | "student-add"
  | "teachers"
  | "subjects"
  | "classes"
  | "sessions"
  | "exams"
  | "results"
  | "grading"
  | "card-settings"
  | "broadsheet"
  | "remarks"
  | "signatures"
  | "class-position"
  | "subject-position"
  | "users"
  | "parents"
  | "assessment-settings"
  | "finance"
  | "budgets"
  | "inventory"
  | "vouchers"
  | "classroom"
  | "profile"
  | "school-profile"
  | "dev-dashboard"
  | "dev-schools"
  | "dev-agents"
  | "dev-school-detail"
  | "dev-plans"
  | "dev-payments"
  | "dev-sessions"
  | "dev-activity-log"
  | "dev-security"
  | "dev-settings"
  | "student-dashboard"
  | "student-results"
  | "student-fees"
  | "student-assignments"
  | "student-announcements"
  | "teacher-dashboard"
  | "teacher-classes"
  | "teacher-scores"
  | "teacher-assignments"
  | "teacher-announcements"
  | "parent-dashboard"
  | "parent-results"
  | "parent-fees"
  | "parent-announcements"
  | "admission-list"
  | "exam-score-entry"
  | "score-import"
  | "teacher-add-student"
  | "teacher-students"
  | "teacher-ai-assistant"
  | "admin-ai-assistant"
  | "teacher-subjects"
  | "teacher-profile"
  | "teacher-results"
  | "teacher-broadsheet"
  | "billing"
  | "payment-blocked"
  | "dev-monthly-dues"
  | "attendance"
  | "cbt"
  | "student-cbt"
  | "teacher-cbt"
  | "student-attendance";

const VALID_PAGES = new Set<string>([
  "login", "register", "pending-approval", "payment-upload", "admission", "session-select",
  "subscription", "dashboard", "students", "student-add", "teachers",
  "subjects", "classes", "sessions", "exams", "results", "grading",
  "card-settings", "broadsheet", "remarks", "signatures", "class-position",
  "subject-position", "users", "parents", "assessment-settings", "finance",
  "budgets", "inventory", "vouchers", "classroom", "profile",
  "dev-dashboard", "dev-schools", "dev-school-detail", "dev-plans",
  "dev-payments", "dev-sessions", "dev-activity-log", "dev-security",
  "dev-settings", "student-dashboard", "student-results", "student-fees",
  "student-assignments", "student-announcements", "teacher-dashboard",
  "teacher-classes", "teacher-scores", "teacher-assignments",
  "teacher-announcements", "parent-dashboard", "parent-results",
  "parent-fees", "parent-announcements", "admission-list", "exam-score-entry",
  "teacher-announcements", "teacher-add-student", "teacher-students",
  "teacher-subjects", "teacher-ai-assistant", "admin-ai-assistant", "teacher-profile", "teacher-results",
  "teacher-broadsheet",
  "billing", "payment-blocked",
  "parent-dashboard", "parent-results",
  "dev-monthly-dues",
  "attendance", "cbt", "student-cbt", "teacher-cbt", "student-attendance",
]);

// A38 - session persistence: the school's network drops often and the browser
// reloads the tab; without this every reload threw the user back to the login
// page and then the dashboard, abandoning whatever page they were on (e.g. the
// admin Score Entry flow). The signed-in user + tenant now survive reloads and
// tab restarts; the page itself comes back from the ?p= URL as before.
const SESSION_KEY = "chyksys.session.v1";

interface StoredSession {
  user: User | null;
  tenant: Tenant | null;
  isAuthenticated: boolean;
  isSuperAdmin: boolean;
  savedDevUser: User | null;
  isImpersonating: boolean;
  impersonatedTenantName: string | null;
}

function readStoredSession(): Partial<StoredSession> {
  if (typeof window === "undefined") return {};
  try {
    const raw = window.localStorage.getItem(SESSION_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as StoredSession;
    if (!parsed || typeof parsed !== "object") return {};
    return parsed;
  } catch {
    return {};
  }
}

interface PersistableState {
  user: User | null;
  tenant: Tenant | null;
  isAuthenticated: boolean;
  isSuperAdmin: boolean;
  savedDevUser: User | null;
  isImpersonating: boolean;
  impersonatedTenantName: string | null;
}

function writeStoredSession(state: PersistableState) {
  if (typeof window === "undefined") return;
  try {
    if (!state.isAuthenticated || !state.user) {
      window.localStorage.removeItem(SESSION_KEY);
      return;
    }
    const snapshot: StoredSession = {
      user: state.user,
      tenant: state.tenant,
      isAuthenticated: state.isAuthenticated,
      isSuperAdmin: state.isSuperAdmin,
      savedDevUser: state.savedDevUser,
      isImpersonating: state.isImpersonating,
      impersonatedTenantName: state.impersonatedTenantName,
    };
    window.localStorage.setItem(SESSION_KEY, JSON.stringify(snapshot));
  } catch {
    // private mode / storage full - the session simply will not survive a reload
  }
}

interface User {
  id: string;
  email: string;
  username: string;
  role: string;
  roles?: string[];
  imageUrl?: string;
  tenantId?: string | null;
  studentId?: string | null;
  teacherId?: string | null;
}

interface Tenant {
  id: string;
  name: string;
  slug: string;
  logo?: string;
  motto?: string;
  primaryColor?: string;
  address?: string;
  phone?: string;
  email?: string;
  website?: string;
  state?: string;
  status: string;
  plan?: string;
  maxStudents?: number;
  maxUsers?: number;
  planStart?: string;
  planEnd?: string;
}

interface RegistrationData {
  tenantId: string;
  tenantName: string;
  plan: string;
  amountNGN: number;
  amountUSD: number;
  adminEmail: string;
  studentCount: number;
  referralCode?: string; // A37-8 - present when the school registered via an agent
}

interface AppState {
  currentPage: PageView;
  isAuthenticated: boolean;
  isSuperAdmin: boolean;
  isImpersonating: boolean;
  impersonatedTenantName: string | null;
  user: User | null;
  savedDevUser: User | null;
  tenant: Tenant | null;
  sidebarOpen: boolean;
  pendingSchoolName: string | null;
  selectedSchoolId: string | null;
  selectedSession: string | null;
  selectedChildId: string | null;

  registrationData: RegistrationData | null;

  navigate: (page: PageView) => void;
  hydrateSession: () => void;
  login: (user: User) => void;
  logout: () => void;
  setTenant: (tenant: Tenant) => void;
  setSuperAdmin: (value: boolean) => void;
  toggleSidebar: () => void;
  setSidebarOpen: (open: boolean) => void;
  setPendingSchoolName: (name: string | null) => void;
  viewSchoolDetail: (schoolId: string) => void;
  setSelectedSession: (sessionId: string) => void;
  setSelectedChildId: (id: string | null) => void;
  setRegistrationData: (data: RegistrationData | null) => void;
  hydrateFromUrl: () => void;
  startImpersonation: (user: User, tenant: Tenant, sessionId?: string | null) => void;
  stopImpersonation: () => void;
}

// Read the page from URL on init
function getPageFromUrl(): PageView {
  if (typeof window === "undefined") return "login";
  const params = new URLSearchParams(window.location.search);
  const page = params.get("p");
  if (page && VALID_PAGES.has(page)) {
    return page as PageView;
  }
  return "login";
}

export const useAppStore = create<AppState>((set, get) => ({
  currentPage: getPageFromUrl(),
  isAuthenticated: false,
  isSuperAdmin: false,
  isImpersonating: false,
  impersonatedTenantName: null,
  user: null,
  savedDevUser: null,
  tenant: null,
  sidebarOpen: false,
  pendingSchoolName: null,
  selectedSchoolId: null,
  selectedSession: null,
  selectedChildId: null,
  registrationData: null,

  navigate: (page) => {
    const url = page === "login"
      ? window.location.pathname
      : `${window.location.pathname}?p=${page}`;
    window.history.pushState({}, "", url);

    set({ currentPage: page });
  },

  // A38 - restores the persisted session AFTER mount (called from an effect in
  // app/page.tsx). Restoring at module scope broke SSR hydration. When the URL
  // has no ?p= page (or points at login), the portal's default page is used so
  // a reload never dumps a signed-in user on the login screen.
  hydrateSession: () => {
    const s = readStoredSession();
    if (!s.isAuthenticated || !s.user) return;

    const patch = {
      isAuthenticated: true,
      isSuperAdmin: s.isSuperAdmin ?? false,
      isImpersonating: s.isImpersonating ?? false,
      impersonatedTenantName: s.impersonatedTenantName ?? null,
      user: s.user ?? null,
      savedDevUser: s.savedDevUser ?? null,
      tenant: s.tenant ?? null,
    } as Partial<AppState>;

    const page = getPageFromUrl();
    if (page === "login") {
      const roleLower = (s.user.role || "").toLowerCase();
      const target = roleLower === "superadmin"
        ? "dev-dashboard"
        : roleLower === "student"
          ? "student-dashboard"
          : "dashboard";
      window.history.replaceState({}, "", `${window.location.pathname}?p=${target}`);
      patch.currentPage = target as PageView;
    }

    set(patch as AppState);
    writeStoredSession(get());
  },

  login: (user) => {
    const roleLower = (user.role || "").toLowerCase();
    const targetPage = roleLower === "superadmin"
      ? "dev-dashboard"
      : roleLower === "student"
        ? "student-dashboard"
        : "session-select";
    const url = `${window.location.pathname}?p=${targetPage}`;
    window.history.pushState({}, "", url);

    set({
      user,
      isAuthenticated: true,
      currentPage: targetPage,
    });
    writeStoredSession(get());
  },

  logout: () => {
    window.history.pushState({}, "", window.location.pathname);
    set({
      user: null,
      tenant: null,
      isAuthenticated: false,
      isSuperAdmin: false,
      isImpersonating: false,
      impersonatedTenantName: null,
      savedDevUser: null,
      currentPage: "login",
      selectedSession: null,
      selectedChildId: null,
      pendingSchoolName: null,
      selectedSchoolId: null,
      registrationData: null,
    });
    writeStoredSession(get());
  },

  setTenant: (tenant) => {
    set({ tenant });
    writeStoredSession(get());
  },

  setSuperAdmin: (value) => {
    const targetPage = value ? "dev-dashboard" : "dashboard";
    const url = `${window.location.pathname}?p=${targetPage}`;
    window.history.pushState({}, "", url);
    set({ isSuperAdmin: value, currentPage: targetPage });
    writeStoredSession(get());
  },

  toggleSidebar: () => set((state) => ({ sidebarOpen: !state.sidebarOpen })),
  setSidebarOpen: (open) => set({ sidebarOpen: open }),

  setPendingSchoolName: (name) => set({ pendingSchoolName: name }),

  viewSchoolDetail: (schoolId) => {
    const url = `${window.location.pathname}?p=dev-school-detail`;
    window.history.pushState({}, "", url);
    set({ selectedSchoolId: schoolId, currentPage: "dev-school-detail" });
  },

  setSelectedSession: (sessionId) => set({ selectedSession: sessionId }),

  setSelectedChildId: (id) => set({ selectedChildId: id }),

  setRegistrationData: (data) => set({ registrationData: data }),

  startImpersonation: (user, tenant, sessionId) => {
    const url = `${window.location.pathname}?p=dashboard`;
    window.history.pushState({}, "", url);
    set((state) => ({
      savedDevUser: state.user,
      user,
      tenant,
      isImpersonating: true,
      impersonatedTenantName: tenant.name,
      isSuperAdmin: false,
      currentPage: "dashboard",
      selectedSession: sessionId || null,
    }));
    writeStoredSession(get());
  },

  stopImpersonation: () => {
    const url = `${window.location.pathname}?p=dev-dashboard`;
    window.history.pushState({}, "", url);
    set((state) => ({
      user: state.savedDevUser,
      savedDevUser: null,
      tenant: null,
      isImpersonating: false,
      impersonatedTenantName: null,
      isSuperAdmin: true,
      currentPage: "dev-dashboard",
      selectedSession: null,
    }));
    writeStoredSession(get());
  },

  hydrateFromUrl: () => {
    set({ currentPage: getPageFromUrl() });
  },
}));