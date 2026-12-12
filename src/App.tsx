import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  Activity,
  Bell,
  ChevronLeft,
  ChevronRight,
  FileSpreadsheet,
  LayoutDashboard,
  LogOut,
  Menu,
  Plus,
  Shield,
  SlidersHorizontal,
  Table2,
  Ticket,
  User as UserIcon,
  Users,
  X,
} from 'lucide-react';
import type { LinkedSheet, SafeUser, WorkspaceSettings } from './types/index.ts';
import { api, ApiError, setOnUnauthorized, setSessionToken } from './services/api.ts';
import {
  classifyGoogleAuthError,
  getGoogleAccessToken,
  googleSignInForSheets,
  googleSignOut,
  syncFirebaseUserProfile,
} from './firebase.ts';
import { ToastContainer, type ToastItem } from './components/common/DialogsAndToasts.tsx';
import { OfflineIndicator, PWAInstallButton } from './components/common/PlatformControls.tsx';
import { LoginScreen } from './components/auth/LoginScreen.tsx';
import {
  AccessDeniedScreen,
  ForcePasswordChangeScreen,
} from './components/auth/ForcePasswordChangeScreen.tsx';
import { UserDashboard } from './components/user/UserDashboard.tsx';
import { FollowUpDashboard } from './components/user/FollowUpDashboard.tsx';
import { AddSheetView } from './components/user/AddSheetView.tsx';
import { UserProfileView } from './components/user/UserProfileView.tsx';
import { SpreadsheetEditor } from './components/spreadsheet/SpreadsheetEditor.tsx';
import { AdminDashboard } from './components/admin/AdminDashboard.tsx';
import { AdminUsersView } from './components/admin/AdminUsersView.tsx';
import { AdminActivityView } from './components/admin/AdminActivityView.tsx';
import { AdminAuditLogsView } from './components/admin/AdminAuditLogsView.tsx';
import { AdminSettingsView } from './components/admin/AdminSettingsView.tsx';
import { AdminTicketsView } from './components/admin/AdminTicketsView.tsx';

type AppView =
  | 'user_dashboard'
  | 'followups'
  | 'add_sheet'
  | 'editor'
  | 'profile'
  | 'admin_dashboard'
  | 'admin_users'
  | 'admin_tickets'
  | 'admin_activity'
  | 'admin_audit'
  | 'admin_settings'
  | 'access_denied';

function resolveRouteFromPath(
  pathname: string,
  user: SafeUser
): { view: AppView; sheetId: string | null } {
  const clean = pathname.replace(/\/+$/, '') || '/';

  if (clean === '/admin' || clean.startsWith('/admin/')) {
    if (user.role !== 'admin') {
      return { view: 'access_denied', sheetId: null };
    }
    if (clean === '/admin/users') return { view: 'admin_users', sheetId: null };
    if (clean === '/admin/tickets') return { view: 'admin_tickets', sheetId: null };
    if (clean === '/admin/activity') return { view: 'admin_activity', sheetId: null };
    if (clean === '/admin/audit') return { view: 'admin_audit', sheetId: null };
    if (clean === '/admin/settings') return { view: 'admin_settings', sheetId: null };
    return { view: 'admin_dashboard', sheetId: null };
  }

  if (clean === '/followups') return { view: 'followups', sheetId: null };
  if (clean === '/sheets/add') return { view: 'add_sheet', sheetId: null };
  if (clean.startsWith('/sheets/')) {
    const id = decodeURIComponent(clean.slice('/sheets/'.length));
    if (id) return { view: 'editor', sheetId: id };
  }
  if (clean === '/profile') return { view: 'profile', sheetId: null };
  if (clean === '/sheets') return { view: 'user_dashboard', sheetId: null };

  return {
    view: user.role === 'admin' ? 'admin_dashboard' : 'user_dashboard',
    sheetId: null,
  };
}

function viewToPath(view: AppView, sheetId: string | null): string {
  switch (view) {
    case 'user_dashboard':
      return '/sheets';
    case 'followups':
      return '/followups';
    case 'add_sheet':
      return '/sheets/add';
    case 'editor':
      return sheetId ? `/sheets/${encodeURIComponent(sheetId)}` : '/sheets';
    case 'profile':
      return '/profile';
    case 'admin_dashboard':
      return '/admin';
    case 'admin_users':
      return '/admin/users';
    case 'admin_tickets':
      return '/admin/tickets';
    case 'admin_activity':
      return '/admin/activity';
    case 'admin_audit':
      return '/admin/audit';
    case 'admin_settings':
      return '/admin/settings';
    case 'access_denied':
      return '/admin';
  }
}

export default function App() {
  const [initializing, setInitializing] = useState(true);
  const [needsAdminSetup, setNeedsAdminSetup] = useState(false);
  const [privacyNotice, setPrivacyNotice] = useState(
    'SheetDesk records login events, device/browser details, and Last Known IP addresses solely for security auditing.'
  );
  const [user, setUser] = useState<SafeUser | null>(null);
  const [settings, setSettings] = useState<WorkspaceSettings | null>(null);
  const [googleConnected, setGoogleConnected] = useState(false);

  const [view, setView] = useState<AppView>('user_dashboard');
  const [activeSheetId, setActiveSheetId] = useState<string | null>(null);
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const [mobileMoreOpen, setMobileMoreOpen] = useState(false);

  const [sheets, setSheets] = useState<LinkedSheet[]>([]);
  const [sheetsLoading, setSheetsLoading] = useState(false);
  const [dueFollowUpCount, setDueFollowUpCount] = useState(0);
  const [openTicketsCount, setOpenTicketsCount] = useState(0);

  const [toasts, setToasts] = useState<ToastItem[]>([]);
  const toastTimersRef = useRef<Record<string, number>>({});
  const notifiedFollowUpIdsRef = useRef<Set<string>>(new Set());
  const mainScrollRef = useRef<HTMLElement | null>(null);

  // Enforce unified calm Medium Mode (never apply .dark class)
  useEffect(() => {
    document.documentElement.classList.remove('dark');
  }, []);

  const addToast = useCallback((type: ToastItem['type'], message: string) => {
    const id = `toast_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
    setToasts((prev) => [...prev.slice(-3), { id, type, message }]);
    toastTimersRef.current[id] = window.setTimeout(() => {
      setToasts((prev) => prev.filter((t) => t.id !== id));
      delete toastTimersRef.current[id];
    }, 4800);
  }, []);

  const dismissToast = useCallback((id: string) => {
    setToasts((prev) => prev.filter((t) => t.id !== id));
    if (toastTimersRef.current[id]) {
      window.clearTimeout(toastTimersRef.current[id]);
      delete toastTimersRef.current[id];
    }
  }, []);

  const loadBootstrap = useCallback(async () => {
    try {
      const status = await api.bootstrapStatus();
      setNeedsAdminSetup(status.needsAdminSetup);
      if (status.privacyNotice) setPrivacyNotice(status.privacyNotice);
    } catch {
      // ignore transient startup network error
    } finally {
      setInitializing(false);
    }
  }, []);

  useEffect(() => {
    void loadBootstrap();
  }, [loadBootstrap]);

  const refreshSheets = useCallback(async () => {
    setSheetsLoading(true);
    try {
      const res = await api.listSheets();
      setSheets(res.sheets);
    } catch (err) {
      if (err instanceof ApiError && err.code === 'PASSWORD_CHANGE_REQUIRED') {
        return;
      }
      addToast('error', err instanceof ApiError ? err.message : 'Unable to load linked sheets.');
    } finally {
      setSheetsLoading(false);
    }
  }, [addToast]);

  const checkFollowUpReminders = useCallback(async () => {
    try {
      const res = await api.getFollowUps();
      const urgent = res.followUps.filter(
        (item) => item.urgency === 'overdue' || item.urgency === 'due_soon'
      );
      setDueFollowUpCount(urgent.length);

      for (const item of urgent) {
        if (notifiedFollowUpIdsRef.current.has(item.id)) continue;
        notifiedFollowUpIdsRef.current.add(item.id);

        const label =
          item.urgency === 'overdue'
            ? `Follow-Up Overdue: ${item.contactName} (${item.sheetAlias})`
            : `Follow-Up Due Soon: ${item.contactName} (${item.sheetAlias})`;
        addToast('warning', label);

        if (
          typeof window !== 'undefined' &&
          'Notification' in window &&
          window.Notification.permission === 'granted'
        ) {
          try {
            new window.Notification('SheetDesk Follow-Up Reminder', {
              body: `${item.contactName} — ${new Date(item.scheduledAt).toLocaleTimeString([], {
                hour: '2-digit',
                minute: '2-digit',
              })}${item.notes ? ` · ${item.notes}` : ''}`,
              tag: item.id,
            });
          } catch {
            // ignore Notification constructor errors in restricted iframes
          }
        }
      }
    } catch {
      // ignore background poll errors
    }
  }, [addToast]);

  const navigateTo = useCallback(
    (nextView: AppView, sheetId: string | null = null, replaceHistory = false) => {
      if (
        user &&
        user.role !== 'admin' &&
        (nextView === 'admin_dashboard' ||
          nextView === 'admin_users' ||
          nextView === 'admin_tickets' ||
          nextView === 'admin_activity' ||
          nextView === 'admin_audit' ||
          nextView === 'admin_settings')
      ) {
        setView('access_denied');
        setActiveSheetId(null);
        return;
      }
      setView(nextView);
      setActiveSheetId(sheetId);
      mainScrollRef.current?.scrollTo({ top: 0 });
      const nextPath = viewToPath(nextView, sheetId);
      if (window.location.pathname !== nextPath) {
        if (replaceHistory) {
          window.history.replaceState({}, '', nextPath);
        } else {
          window.history.pushState({}, '', nextPath);
        }
      }
    },
    [user]
  );

  const refreshOpenTicketsCount = useCallback(async () => {
    try {
      const res = await api.adminTickets('open');
      setOpenTicketsCount(res.openCount);
    } catch {
      // ignore if non-admin or transient error
    }
  }, []);

  useEffect(() => {
    if (!user || user.mustChangePassword || user.needsPasswordSetup) return;
    const handlePopState = () => {
      const resolved = resolveRouteFromPath(window.location.pathname, user);
      setView(resolved.view);
      setActiveSheetId(resolved.sheetId);
    };
    window.addEventListener('popstate', handlePopState);
    return () => window.removeEventListener('popstate', handlePopState);
  }, [user]);

  useEffect(() => {
    setOnUnauthorized(() => {
      setUser(null);
      setSheets([]);
      setDueFollowUpCount(0);
      setOpenTicketsCount(0);
      setActiveSheetId(null);
      void googleSignOut();
      setGoogleConnected(false);
      addToast('warning', 'Your session has expired or was revoked. Please sign in again.');
      void loadBootstrap();
    });
    return () => setOnUnauthorized(null);
  }, [addToast, loadBootstrap]);

  // Presence heartbeat every 30s + Follow-Up alert checker every 60s
  useEffect(() => {
    if (!user || user.mustChangePassword || user.needsPasswordSetup) return;
    void checkFollowUpReminders();
    if (user.role === 'admin') {
      void refreshOpenTicketsCount();
    }
    const hbTimer = window.setInterval(() => {
      void api.heartbeat().catch(() => {});
    }, 30_000);
    const fuTimer = window.setInterval(() => {
      void checkFollowUpReminders();
      if (user.role === 'admin') {
        void refreshOpenTicketsCount();
      }
    }, 60_000);
    return () => {
      window.clearInterval(hbTimer);
      window.clearInterval(fuTimer);
    };
  }, [user, checkFollowUpReminders, refreshOpenTicketsCount]);

  const handleAuthenticated = async (
    token: string,
    loggedInUser: SafeUser,
    isGoogle = false
  ) => {
    setSessionToken(token);
    setUser(loggedInUser);
    setNeedsAdminSetup(false);
    setGoogleConnected(isGoogle || Boolean(getGoogleAccessToken()));

    if (loggedInUser.mustChangePassword || loggedInUser.needsPasswordSetup) {
      return;
    }

    try {
      const meRes = await api.me();
      setUser(meRes.user);
      setSettings(meRes.settings);
    } catch {
      // proceed with returned user
    }

    const resolved = resolveRouteFromPath(window.location.pathname, loggedInUser);
    setView(resolved.view);
    setActiveSheetId(resolved.sheetId);
    const nextPath = viewToPath(resolved.view, resolved.sheetId);
    window.history.replaceState({}, '', nextPath);

    await refreshSheets();
    void checkFollowUpReminders();
    if (loggedInUser.role === 'admin') {
      void refreshOpenTicketsCount();
    }
  };

  const handlePasswordChanged = async (updatedUser: SafeUser) => {
    const wasGoogleSetup = Boolean(user?.needsPasswordSetup);
    setUser(updatedUser);
    addToast(
      'success',
      wasGoogleSetup
        ? 'Password saved to database! You can now sign in with your email and password.'
        : 'Password updated in database. Welcome to SheetDesk.'
    );
    void syncFirebaseUserProfile(updatedUser.role);
    try {
      const meRes = await api.me();
      setUser(meRes.user);
      setSettings(meRes.settings);
    } catch {
      // ignore
    }
    const defaultView: AppView =
      updatedUser.role === 'admin' ? 'admin_dashboard' : 'user_dashboard';
    navigateTo(defaultView, null, true);
    await refreshSheets();
    void checkFollowUpReminders();
    if (updatedUser.role === 'admin') {
      void refreshOpenTicketsCount();
    }
  };

  const handleLogout = async () => {
    try {
      await api.logout();
    } catch {
      // continue local cleanup
    }
    setSessionToken(null);
    await googleSignOut();
    setGoogleConnected(false);
    setUser(null);
    setSheets([]);
    setDueFollowUpCount(0);
    notifiedFollowUpIdsRef.current.clear();
    setActiveSheetId(null);
    window.history.replaceState({}, '', '/');
    addToast('info', 'Signed out cleanly.');
    await loadBootstrap();
  };

  const handleConnectGoogle = async () => {
    try {
      const res = await googleSignInForSheets();
      if (res) {
        setGoogleConnected(true);
        addToast('success', `Connected Google Sheets account (${res.user.email || 'Google'}).`);
      }
    } catch (err) {
      const classified = classifyGoogleAuthError(err);
      addToast(classified.isCancellation ? 'info' : 'error', classified.message);
    }
  };

  if (initializing) {
    return (
      <div className="min-h-screen bg-[#e6ebf0] flex items-center justify-center p-6">
        <div className="flex items-center gap-3 text-slate-700 text-sm font-medium">
          <div className="w-8 h-8 rounded-lg bg-teal-700 text-white flex items-center justify-center">
            <Table2 className="w-4 h-4" />
          </div>
          Loading SheetDesk...
        </div>
      </div>
    );
  }

  if (!user) {
    return (
      <>
        <LoginScreen
          needsAdminSetup={needsAdminSetup}
          privacyNotice={privacyNotice}
          onAuthenticated={(token, u, g) => void handleAuthenticated(token, u, g)}
        />
        <ToastContainer toasts={toasts} onDismiss={dismissToast} />
        <OfflineIndicator />
      </>
    );
  }

  if (user.mustChangePassword || user.needsPasswordSetup) {
    return (
      <div className="min-h-screen bg-[#e6ebf0]">
        <ForcePasswordChangeScreen
          user={user}
          mode={user.needsPasswordSetup ? 'google_initial' : 'admin_reset'}
          onPasswordChanged={(u) => void handlePasswordChanged(u)}
          onLogout={() => void handleLogout()}
        />
        <ToastContainer toasts={toasts} onDismiss={dismissToast} />
        <OfflineIndicator />
      </div>
    );
  }

  const isAdmin = user.role === 'admin';
  const isEditorView = view === 'editor' && Boolean(activeSheetId);

  const userNavItems: {
    id: AppView;
    label: string;
    icon: React.ComponentType<{ className?: string }>;
    count?: number;
  }[] = [
    { id: 'user_dashboard', label: 'My Sheets', icon: FileSpreadsheet },
    { id: 'followups', label: 'Follow-Ups', icon: Bell, count: dueFollowUpCount },
    { id: 'add_sheet', label: 'Add Sheet', icon: Plus },
    { id: 'profile', label: 'Profile & Logs', icon: UserIcon },
  ];

  const adminNavItems: {
    id: AppView;
    label: string;
    icon: React.ComponentType<{ className?: string }>;
    count?: number;
  }[] = [
    { id: 'admin_dashboard', label: 'Overview', icon: LayoutDashboard },
    { id: 'admin_users', label: 'Users', icon: Users },
    { id: 'admin_tickets', label: 'Tickets', icon: Ticket, count: openTicketsCount },
    { id: 'admin_activity', label: 'User Audits', icon: Activity },
    { id: 'admin_audit', label: 'Admin Audits', icon: Shield },
    { id: 'admin_settings', label: 'Governance', icon: SlidersHorizontal },
  ];

  const currentViewLabel =
    [...adminNavItems, ...userNavItems].find((item) => item.id === view)?.label || 'SheetDesk';

  if (isEditorView && activeSheetId) {
    return (
      <div className="h-dvh w-screen overflow-hidden flex flex-col bg-[#e6ebf0]">
        <SpreadsheetEditor
          sheetId={activeSheetId}
          googleConnected={googleConnected}
          onConnectGoogle={handleConnectGoogle}
          onBack={() => {
            navigateTo('user_dashboard');
            void refreshSheets();
            void checkFollowUpReminders();
          }}
          onToast={addToast}
        />
        <ToastContainer toasts={toasts} onDismiss={dismissToast} />
        <OfflineIndicator />
      </div>
    );
  }

  return (
    <div className="h-dvh w-full overflow-hidden bg-[#e6ebf0] text-slate-900 flex">
      {/* Desktop & Tablet Fixed Left Sidebar (Never scrolls with right-hand content) */}
      <aside
        aria-label="Primary navigation"
        className={`hidden md:flex h-full flex-col shrink-0 bg-[#f4f6f9] border-r border-slate-300 transition-all duration-200 z-30 overflow-hidden ${
          sidebarCollapsed ? 'md:w-[72px]' : 'md:w-56 lg:w-60'
        }`}
      >
        <div className="h-14 px-3 lg:px-4 border-b border-slate-300 flex items-center justify-between gap-2 shrink-0">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-8 h-8 rounded-lg bg-teal-700 text-white flex items-center justify-center shrink-0">
              <Table2 className="w-4 h-4" />
            </div>
            {!sidebarCollapsed && (
              <span className="font-bold text-base tracking-tight font-display truncate text-slate-900">
                SheetDesk
              </span>
            )}
          </div>
          <button
            type="button"
            onClick={() => setSidebarCollapsed((c) => !c)}
            aria-label={sidebarCollapsed ? 'Expand sidebar' : 'Collapse sidebar'}
            className="inline-flex p-1.5 rounded-lg text-slate-500 hover:text-slate-900 hover:bg-[#e1e7ef]"
          >
            {sidebarCollapsed ? (
              <ChevronRight className="w-4 h-4" />
            ) : (
              <ChevronLeft className="w-4 h-4" />
            )}
          </button>
        </div>

        <nav className="flex-1 p-2.5 lg:p-3 space-y-5 overflow-y-auto overflow-x-hidden">
          {isAdmin && (
            <div className="space-y-1">
              {!sidebarCollapsed && (
                <div className="px-2.5 pb-1 text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                  Admin Panel
                </div>
              )}
              {adminNavItems.map((item) => {
                const Icon = item.icon;
                const active = view === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => navigateTo(item.id)}
                    aria-label={item.label}
                    title={item.label}
                    className={`relative w-full flex items-center ${
                      sidebarCollapsed ? 'justify-center' : 'justify-between'
                    } gap-2 min-h-[40px] px-2.5 rounded-lg text-sm font-medium transition-colors whitespace-nowrap ${
                      active
                        ? 'bg-teal-700 text-white shadow-xs'
                        : 'text-slate-700 hover:bg-[#e1e7ef]'
                    }`}
                  >
                    <span className="flex items-center gap-3 min-w-0">
                      <Icon className="w-4 h-4 shrink-0" />
                      {!sidebarCollapsed && <span className="truncate">{item.label}</span>}
                    </span>
                    {Boolean(item.count && item.count > 0) && !sidebarCollapsed && (
                      <span
                        className={`font-mono text-xs font-bold tabular-nums ${
                          active ? 'text-white' : 'text-amber-800'
                        }`}
                      >
                        {item.count}
                      </span>
                    )}
                  </button>
                );
              })}
            </div>
          )}

          <div className="space-y-1">
            {!sidebarCollapsed && (
              <div className="px-2.5 pb-1 text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                Workspace
              </div>
            )}
            {userNavItems.map((item) => {
              const Icon = item.icon;
              const active = view === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => navigateTo(item.id)}
                  aria-label={item.label}
                  title={item.label}
                  className={`relative w-full flex items-center ${
                    sidebarCollapsed ? 'justify-center' : 'justify-between'
                  } gap-2 min-h-[40px] px-2.5 rounded-lg text-sm font-medium transition-colors whitespace-nowrap ${
                    active
                      ? 'bg-teal-700 text-white shadow-xs'
                      : 'text-slate-700 hover:bg-[#e1e7ef]'
                  }`}
                >
                  <span className="flex items-center gap-3 min-w-0">
                    <Icon className="w-4 h-4 shrink-0" />
                    {!sidebarCollapsed && <span className="truncate">{item.label}</span>}
                  </span>
                  {Boolean(item.count && item.count > 0) && !sidebarCollapsed && (
                    <span
                      className={`font-mono text-xs font-bold tabular-nums ${
                        active ? 'text-white' : 'text-red-700'
                      }`}
                    >
                      {item.count}
                    </span>
                  )}
                </button>
              );
            })}
          </div>
        </nav>

        {/* Sidebar Footer (Pinned at bottom of left sidebar) */}
        <div className="p-3 border-t border-slate-300 space-y-2 shrink-0">
          {!sidebarCollapsed && (
            <div className="px-2 py-1">
              <div className="text-xs font-semibold text-slate-900 truncate">{user.name}</div>
              <div className="text-[11px] text-slate-600 truncate">{user.email}</div>
            </div>
          )}
          <button
            type="button"
            onClick={() => void handleLogout()}
            aria-label="Sign out"
            title="Sign out"
            className="w-full inline-flex items-center justify-center gap-2 min-h-[40px] px-3 rounded-lg border border-slate-300 bg-white text-xs font-semibold text-slate-700 hover:text-red-700 hover:border-red-300 hover:bg-red-50 transition-colors"
          >
            <LogOut className="w-4 h-4 shrink-0" />
            {!sidebarCollapsed && <span>Sign Out</span>}
          </button>
        </div>
      </aside>

      {/* Right Content Area (Fixed Mobile Hamburger Bar + Sole Independently Scrolling Content Pane) */}
      <div className="flex-1 min-w-0 h-full flex flex-col overflow-hidden">
        {/* Mobile Fixed Top Bar with Hamburger Menu (only right content below scrolls) */}
        <header className="md:hidden shrink-0 h-14 px-3.5 bg-[#f4f6f9] border-b border-slate-300 flex items-center justify-between gap-2 z-20">
          <div className="flex items-center gap-2.5 min-w-0">
            <button
              type="button"
              onClick={() => setMobileMoreOpen(true)}
              aria-label="Open navigation menu"
              className="min-w-[40px] min-h-[40px] flex items-center justify-center rounded-lg border border-slate-300 bg-white text-slate-800 hover:bg-[#e1e7ef] transition-colors shrink-0"
            >
              <Menu className="w-5 h-5" />
            </button>
            <div className="w-7 h-7 rounded-lg bg-teal-700 text-white flex items-center justify-center shrink-0">
              <Table2 className="w-3.5 h-3.5" />
            </div>
            <div className="min-w-0">
              <div className="font-bold text-sm tracking-tight font-display truncate text-slate-900 leading-tight">
                {currentViewLabel}
              </div>
              <div className="text-[11px] text-slate-500 truncate leading-tight">
                SheetDesk {isAdmin ? 'Admin' : 'Workspace'}
              </div>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            {(openTicketsCount > 0 && isAdmin) || dueFollowUpCount > 0 ? (
              <button
                type="button"
                onClick={() =>
                  navigateTo(
                    isAdmin && openTicketsCount > 0 ? 'admin_tickets' : 'followups'
                  )
                }
                aria-label="Jump to pending alerts"
                className="min-h-[34px] px-2.5 rounded-lg border border-amber-300 bg-amber-50 text-[11px] font-mono font-bold text-amber-900 whitespace-nowrap"
              >
                {isAdmin && openTicketsCount > 0
                  ? `${openTicketsCount} Ticket${openTicketsCount === 1 ? '' : 's'}`
                  : `${dueFollowUpCount} Due`}
              </button>
            ) : null}
            <PWAInstallButton compact />
          </div>
        </header>

        {/* Active Screen — ONLY this right-side content pane scrolls */}
        <main
          ref={mainScrollRef}
          data-testid="main-scroll-container"
          className="flex-1 min-w-0 overflow-y-auto overflow-x-hidden pb-6"
        >
          {view === 'access_denied' && (
            <AccessDeniedScreen onBack={() => navigateTo('user_dashboard', null, true)} />
          )}

          {view === 'user_dashboard' && (
            <UserDashboard
              user={user}
              sheets={sheets}
              loading={sheetsLoading}
              googleConnected={googleConnected}
              onConnectGoogle={handleConnectGoogle}
              onRefreshList={refreshSheets}
              onOpenAddSheet={() => navigateTo('add_sheet')}
              onOpenFollowUps={() => navigateTo('followups')}
              onOpenSheet={(id) => navigateTo('editor', id)}
              onToast={addToast}
            />
          )}

          {view === 'followups' && (
            <FollowUpDashboard
              onOpenSheet={(id) => navigateTo('editor', id)}
              onRefreshSheets={async () => {
                await refreshSheets();
                await checkFollowUpReminders();
              }}
              onToast={addToast}
            />
          )}

          {view === 'add_sheet' && (
            <AddSheetView
              googleConnected={googleConnected}
              onConnectGoogle={handleConnectGoogle}
              onSheetCreated={async (sheetId) => {
                await refreshSheets();
                navigateTo('editor', sheetId);
              }}
              onCancel={() => navigateTo('user_dashboard')}
              onToast={addToast}
            />
          )}

          {view === 'profile' && (
            <UserProfileView
              user={user}
              googleConnected={googleConnected}
              onConnectGoogle={handleConnectGoogle}
            />
          )}

          {isAdmin && view === 'admin_dashboard' && (
            <AdminDashboard onNavigate={(v) => navigateTo(v)} onToast={addToast} />
          )}

          {isAdmin && view === 'admin_users' && (
            <AdminUsersView currentUserId={user.id} onToast={addToast} />
          )}

          {isAdmin && view === 'admin_tickets' && (
            <AdminTicketsView
              onOpenCountChange={(c) => setOpenTicketsCount(c)}
              onToast={addToast}
            />
          )}

          {isAdmin && view === 'admin_activity' && <AdminActivityView onToast={addToast} />}

          {isAdmin && view === 'admin_audit' && <AdminAuditLogsView onToast={addToast} />}

          {isAdmin && view === 'admin_settings' && (
            <AdminSettingsView
              settings={settings}
              onSettingsUpdated={(updated) => {
                setSettings(updated);
                setPrivacyNotice(updated.privacyNotice);
              }}
              onToast={addToast}
            />
          )}
        </main>

        {/* Mobile Left-Side Hamburger Navigation Drawer */}
        {mobileMoreOpen && (
          <div
            role="dialog"
            aria-modal="true"
            aria-label="Navigation Menu"
            className="md:hidden fixed inset-0 z-50 flex bg-slate-900/50 backdrop-blur-[2px]"
            onClick={() => setMobileMoreOpen(false)}
          >
            <div
              onClick={(e) => e.stopPropagation()}
              className="w-72 max-w-[85vw] h-full flex flex-col bg-[#f4f6f9] border-r border-slate-300 shadow-2xl overflow-hidden"
            >
              <div className="h-14 px-4 border-b border-slate-300 bg-white flex items-center justify-between gap-2 shrink-0">
                <div className="flex items-center gap-2.5 min-w-0">
                  <div className="w-8 h-8 rounded-lg bg-teal-700 text-white flex items-center justify-center shrink-0">
                    <Table2 className="w-4 h-4" />
                  </div>
                  <div className="min-w-0">
                    <span className="block font-bold text-base tracking-tight font-display truncate text-slate-900 leading-tight">
                      SheetDesk
                    </span>
                    <span className="block text-[11px] text-slate-500 truncate leading-tight">
                      {isAdmin ? 'Admin & Workspace' : 'Workspace Menu'}
                    </span>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setMobileMoreOpen(false)}
                  aria-label="Close navigation menu"
                  className="min-w-[38px] min-h-[38px] flex items-center justify-center rounded-lg border border-slate-300 bg-white text-slate-700 hover:bg-slate-100"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              <nav className="flex-1 overflow-y-auto p-3.5 space-y-5">
                {isAdmin && (
                  <div className="space-y-1">
                    <div className="px-2.5 pb-1 text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                      Admin Panel
                    </div>
                    {adminNavItems.map((item) => {
                      const Icon = item.icon;
                      const active = view === item.id;
                      return (
                        <button
                          key={item.id}
                          type="button"
                          onClick={() => {
                            setMobileMoreOpen(false);
                            navigateTo(item.id);
                          }}
                          className={`w-full min-h-[44px] px-3 rounded-lg text-left text-sm font-medium flex items-center justify-between gap-2 transition-colors ${
                            active
                              ? 'bg-teal-700 text-white shadow-xs'
                              : 'text-slate-700 hover:bg-[#e1e7ef]'
                          }`}
                        >
                          <span className="flex items-center gap-3 min-w-0">
                            <Icon className="w-4 h-4 shrink-0" />
                            <span className="truncate">{item.label}</span>
                          </span>
                          {Boolean(item.count && item.count > 0) && (
                            <span
                              className={`font-mono text-xs font-bold tabular-nums px-1.5 py-0.5 rounded ${
                                active
                                  ? 'bg-white/20 text-white'
                                  : 'bg-amber-100 text-amber-900'
                              }`}
                            >
                              {item.count}
                            </span>
                          )}
                        </button>
                      );
                    })}
                  </div>
                )}

                <div className="space-y-1">
                  <div className="px-2.5 pb-1 text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                    Workspace
                  </div>
                  {userNavItems.map((item) => {
                    const Icon = item.icon;
                    const active = view === item.id;
                    return (
                      <button
                        key={item.id}
                        type="button"
                        onClick={() => {
                          setMobileMoreOpen(false);
                          navigateTo(item.id);
                        }}
                        className={`w-full min-h-[44px] px-3 rounded-lg text-left text-sm font-medium flex items-center justify-between gap-2 transition-colors ${
                          active
                            ? 'bg-teal-700 text-white shadow-xs'
                            : 'text-slate-700 hover:bg-[#e1e7ef]'
                        }`}
                      >
                        <span className="flex items-center gap-3 min-w-0">
                          <Icon className="w-4 h-4 shrink-0" />
                          <span className="truncate">{item.label}</span>
                        </span>
                        {Boolean(item.count && item.count > 0) && (
                          <span
                            className={`font-mono text-xs font-bold tabular-nums px-1.5 py-0.5 rounded ${
                              active ? 'bg-white/20 text-white' : 'bg-red-100 text-red-800'
                            }`}
                          >
                            {item.count}
                          </span>
                        )}
                      </button>
                    );
                  })}
                </div>
              </nav>

              <div className="p-3.5 border-t border-slate-300 bg-white space-y-2.5 shrink-0">
                <div className="px-1.5">
                  <div className="text-xs font-semibold text-slate-900 truncate">{user.name}</div>
                  <div className="text-[11px] text-slate-600 truncate">{user.email}</div>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    setMobileMoreOpen(false);
                    void handleLogout();
                  }}
                  className="w-full inline-flex items-center justify-center gap-2 min-h-[42px] px-3 rounded-lg border border-slate-300 bg-[#f4f6f9] text-xs font-semibold text-slate-700 hover:text-red-700 hover:border-red-300 hover:bg-red-50 transition-colors"
                >
                  <LogOut className="w-4 h-4 shrink-0" />
                  <span>Sign Out</span>
                </button>
              </div>
            </div>
          </div>
        )}
      </div>

      <ToastContainer toasts={toasts} onDismiss={dismissToast} />
      <OfflineIndicator />
    </div>
  );
}
