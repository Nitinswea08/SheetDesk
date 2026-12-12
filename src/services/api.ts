import type {
  ActivityEvent,
  AdminAuditLog,
  AdminOverview,
  FollowUpItem,
  FollowUpRoutineConfig,
  LinkedSheet,
  PasswordResetTicket,
  SafeUser,
  SheetHistoryEntry,
  WorkbookData,
  WorkspaceSettings,
} from '../types/index.ts';
import { getGoogleAccessToken } from '../firebase.ts';

// Strictly in-memory session token (NEVER stored in localStorage or sessionStorage)
let sessionToken: string | null = null;
let onUnauthorizedCallback: (() => void) | null = null;

export function setSessionToken(token: string | null): void {
  sessionToken = token;
}

export function getSessionToken(): string | null {
  return sessionToken;
}

export function setOnUnauthorized(cb: (() => void) | null): void {
  onUnauthorizedCallback = cb;
}

export class ApiError extends Error {
  status: number;
  code?: string;
  data?: Record<string, unknown>;

  constructor(message: string, status: number, code?: string, data?: Record<string, unknown>) {
    super(message);
    this.status = status;
    this.code = code;
    this.data = data;
  }
}

export interface FollowUpSheetSummary {
  id: string;
  alias: string;
  originalTitle: string;
  sourceType: 'google_sheet' | 'local_workbook';
  isPrimary: boolean;
  selectedTab: string;
  followUpRoutine: FollowUpRoutineConfig | null;
  tabs: Array<{
    id: string;
    name: string;
    columns: Array<{ index: number; letter: string; label: string }>;
    suggestedRoutine: FollowUpRoutineConfig;
  }>;
}

async function request<T>(
  url: string,
  options: RequestInit & { includeGoogleToken?: boolean } = {}
): Promise<T> {
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    ...(options.headers as Record<string, string>),
  };

  if (sessionToken) {
    headers['Authorization'] = `Bearer ${sessionToken}`;
  }

  if (options.includeGoogleToken) {
    const gToken = getGoogleAccessToken();
    if (gToken) {
      headers['X-Google-Access-Token'] = gToken;
    }
  }

  const res = await fetch(url, {
    ...options,
    headers,
  });

  const text = await res.text();
  let json: Record<string, unknown> = {};
  try {
    json = text ? JSON.parse(text) : {};
  } catch {
    json = { error: text || 'Unexpected server response.' };
  }

  if (!res.ok) {
    if (res.status === 401 && json.code === 'SESSION_INVALID') {
      sessionToken = null;
      onUnauthorizedCallback?.();
    }
    throw new ApiError(
      String(json.error || `Request failed (${res.status})`),
      res.status,
      typeof json.code === 'string' ? json.code : undefined,
      json
    );
  }

  return json as T;
}

export const api = {
  // Auth
  bootstrapStatus: () =>
    request<{ needsAdminSetup: boolean; privacyNotice: string }>('/api/auth/bootstrap-status'),

  bootstrapAdmin: (payload: { name: string; email: string; password: string }) =>
    request<{ token: string; sessionId: string; expiresAt: string; user: SafeUser }>(
      '/api/auth/bootstrap-admin',
      { method: 'POST', body: JSON.stringify(payload) }
    ),

  login: (payload: { email: string; password: string }) =>
    request<{ token: string; sessionId: string; expiresAt: string; user: SafeUser }>(
      '/api/auth/login',
      { method: 'POST', body: JSON.stringify(payload) }
    ),

  googleSession: (googleAccessToken: string) =>
    request<{ token: string; sessionId: string; expiresAt: string; user: SafeUser }>(
      '/api/auth/google-session',
      { method: 'POST', body: JSON.stringify({ googleAccessToken }) }
    ),

  me: () =>
    request<{
      user: SafeUser;
      sessionId: string;
      expiresAt: string;
      settings: WorkspaceSettings;
    }>('/api/auth/me'),

  myActivity: (params: { fromDate?: string; toDate?: string; page?: number; pageSize?: number } = {}) => {
    const qs = new URLSearchParams();
    if (params.fromDate) qs.set('fromDate', params.fromDate);
    if (params.toDate) qs.set('toDate', params.toDate);
    if (params.page) qs.set('page', String(params.page));
    if (params.pageSize) qs.set('pageSize', String(params.pageSize));
    return request<{
      logs: ActivityEvent[];
      total: number;
      page: number;
      pageSize: number;
      totalPages: number;
    }>(`/api/auth/my-activity?${qs.toString()}`);
  },

  heartbeat: () => request<{ ok: boolean }>('/api/auth/heartbeat', { method: 'POST' }),

  changeInitialPassword: (payload: {
    currentPassword: string;
    newPassword: string;
    confirmPassword: string;
  }) =>
    request<{ ok: boolean; dbSynced?: boolean; storageBackend?: 'tidb' | 'local'; user: SafeUser }>(
      '/api/auth/change-initial-password',
      {
        method: 'POST',
        body: JSON.stringify(payload),
      }
    ),

  setInitialPassword: (payload: { newPassword: string; confirmPassword: string }) =>
    request<{ ok: boolean; dbSynced?: boolean; storageBackend?: 'tidb' | 'local'; user: SafeUser }>(
      '/api/auth/set-initial-password',
      {
        method: 'POST',
        body: JSON.stringify(payload),
      }
    ),

  forgotPasswordRequest: (payload: { email: string; message?: string }) =>
    request<{ ok: boolean; dbSynced?: boolean; storageBackend?: 'tidb' | 'local'; message: string }>(
      '/api/auth/forgot-password-request',
      {
        method: 'POST',
        body: JSON.stringify(payload),
      }
    ),

  logout: () => request<{ ok: boolean }>('/api/auth/logout', { method: 'POST' }),

  // Sheets
  listSheets: () => request<{ sheets: LinkedSheet[] }>('/api/sheets'),

  inspectGoogleSheet: (url: string) =>
    request<{
      spreadsheetId: string;
      originalTitle: string;
      availableTabs: string[];
      selectedTab: string;
      permissionType: 'editable' | 'read_only';
      connectionStatus: string;
      requiresGoogleAuth: boolean;
      previewRows: unknown[][];
    }>('/api/sheets/inspect', {
      method: 'POST',
      body: JSON.stringify({ url }),
      includeGoogleToken: true,
    }),

  createSheet: (payload: {
    sourceType: 'google_sheet' | 'local_workbook';
    url?: string;
    alias: string;
    selectedTab?: string;
    originalTitle?: string;
    permissionType?: 'editable' | 'read_only';
    allowDeferredAuth?: boolean;
  }) =>
    request<{ sheet: LinkedSheet }>('/api/sheets', {
      method: 'POST',
      body: JSON.stringify(payload),
      includeGoogleToken: true,
    }),

  getSheet: (id: string) =>
    request<{ sheet: LinkedSheet; history?: SheetHistoryEntry[] }>(
      `/api/sheets/${encodeURIComponent(id)}`
    ),

  sheetHistory: (id: string) =>
    request<{ history: SheetHistoryEntry[] }>(`/api/sheets/${encodeURIComponent(id)}/history`),

  updateSheet: (
    id: string,
    payload: {
      alias?: string;
      selectedTab?: string;
      workbookData?: WorkbookData;
      autoSyncGoogle?: boolean;
      followUpRoutine?: FollowUpRoutineConfig | null;
      permissionType?: 'editable' | 'read_only';
    },
    extraOptions?: { keepalive?: boolean }
  ) =>
    request<{
      sheet: LinkedSheet;
      googleSynced?: boolean;
      googleSyncError?: string;
      googleAuthExpired?: boolean;
      history?: SheetHistoryEntry[];
    }>(`/api/sheets/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      body: JSON.stringify(payload),
      includeGoogleToken: true,
      keepalive: extraOptions?.keepalive,
    }),

  setPrimarySheet: (id: string) =>
    request<{ sheet: LinkedSheet }>(`/api/sheets/${encodeURIComponent(id)}/primary`, {
      method: 'POST',
    }),

  refreshSheet: (id: string, payload?: { tabName?: string; forceReplace?: boolean }) =>
    request<{ sheet: LinkedSheet; conflict: boolean; history?: SheetHistoryEntry[] }>(
      `/api/sheets/${encodeURIComponent(id)}/refresh`,
      {
        method: 'POST',
        body: JSON.stringify(payload || {}),
        includeGoogleToken: true,
      }
    ),

  syncSheet: (
    id: string,
    payload: { tabId: string; confirmedByUser: boolean; forceOverwrite?: boolean }
  ) =>
    request<{
      ok: boolean;
      lastSyncedAt: string;
      sheet: LinkedSheet;
      history?: SheetHistoryEntry[];
    }>(
      `/api/sheets/${encodeURIComponent(id)}/sync`,
      {
        method: 'POST',
        body: JSON.stringify(payload),
        includeGoogleToken: true,
      }
    ),

  deleteSheet: (id: string) =>
    request<{ ok: boolean }>(`/api/sheets/${encodeURIComponent(id)}`, { method: 'DELETE' }),

  // Follow-Ups
  getFollowUps: () =>
    request<{
      primarySheetId: string | null;
      sheets: FollowUpSheetSummary[];
      followUps: FollowUpItem[];
    }>('/api/followups'),

  followUpRowAction: (
    sheetId: string,
    payload: {
      action: 'mark_done' | 'reschedule' | 'add_row';
      rowIndex?: number;
      newDateTime?: string;
      contactName?: string;
      phone?: string;
      notes?: string;
      statusText?: string;
    }
  ) =>
    request<{ ok: boolean; googleSynced: boolean }>(
      `/api/followups/${encodeURIComponent(sheetId)}/row-action`,
      {
        method: 'POST',
        body: JSON.stringify(payload),
        includeGoogleToken: true,
      }
    ),

  // Admin
  adminOverview: () => request<AdminOverview>('/api/admin/overview'),

  adminUsers: (params: { search?: string; status?: string; page?: number; pageSize?: number }) => {
    const qs = new URLSearchParams();
    if (params.search) qs.set('search', params.search);
    if (params.status) qs.set('status', params.status);
    if (params.page) qs.set('page', String(params.page));
    if (params.pageSize) qs.set('pageSize', String(params.pageSize));
    return request<{
      users: SafeUser[];
      total: number;
      page: number;
      pageSize: number;
      totalPages: number;
    }>(`/api/admin/users?${qs.toString()}`);
  },

  adminCreateUser: (payload: {
    name: string;
    email: string;
    role: 'admin' | 'user';
    status: 'active' | 'inactive';
    temporaryPassword?: string;
  }) =>
    request<{ user: SafeUser; temporaryPassword: string }>('/api/admin/users', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  adminSetUserStatus: (id: string, status: 'active' | 'inactive') =>
    request<{ user: SafeUser }>(`/api/admin/users/${encodeURIComponent(id)}/status`, {
      method: 'PATCH',
      body: JSON.stringify({ status }),
    }),

  adminResetPassword: (id: string, temporaryPassword?: string) =>
    request<{
      user: SafeUser;
      temporaryPassword: string;
      revokedSessions: number;
      dbSynced?: boolean;
      storageBackend?: 'tidb' | 'local';
      email?: {
        sent: boolean;
        provider: 'smtp' | 'manual';
        message: string;
        subject: string;
        bodyText: string;
        bodyHtml?: string;
        mailtoUrl: string;
      };
    }>(`/api/admin/users/${encodeURIComponent(id)}/reset-password`, {
      method: 'POST',
      body: JSON.stringify({ temporaryPassword }),
    }),

  adminForcePasswordChange: (id: string) =>
    request<{ user: SafeUser; revokedSessions: number }>(
      `/api/admin/users/${encodeURIComponent(id)}/force-password-change`,
      { method: 'POST' }
    ),

  adminRevokeSessions: (id: string) =>
    request<{ ok: boolean; revokedSessions: number }>(
      `/api/admin/users/${encodeURIComponent(id)}/revoke-sessions`,
      { method: 'POST' }
    ),

  adminDeleteUser: (id: string) =>
    request<{ ok: boolean }>(`/api/admin/users/${encodeURIComponent(id)}`, { method: 'DELETE' }),

  adminListSheets: (userId?: string) => {
    const qs = userId ? `?userId=${encodeURIComponent(userId)}` : '';
    return request<{ sheets: LinkedSheet[] }>(`/api/admin/sheets${qs}`);
  },

  adminRevokeSheet: (sheetId: string, remove = false) =>
    request<{ ok: boolean }>(`/api/admin/sheets/${encodeURIComponent(sheetId)}/revoke`, {
      method: 'POST',
      body: JSON.stringify({ remove }),
    }),

  adminActivity: (params: {
    userId?: string;
    search?: string;
    fromDate?: string;
    toDate?: string;
    page?: number;
    pageSize?: number;
  }) => {
    const qs = new URLSearchParams();
    if (params.userId) qs.set('userId', params.userId);
    if (params.search) qs.set('search', params.search);
    if (params.fromDate) qs.set('fromDate', params.fromDate);
    if (params.toDate) qs.set('toDate', params.toDate);
    if (params.page) qs.set('page', String(params.page));
    if (params.pageSize) qs.set('pageSize', String(params.pageSize));
    return request<{
      logs: ActivityEvent[];
      total: number;
      page: number;
      pageSize: number;
      totalPages: number;
      settings: WorkspaceSettings;
    }>(`/api/admin/activity?${qs.toString()}`);
  },

  adminExportActivityCsv: async (params?: {
    userId?: string;
    fromDate?: string;
    toDate?: string;
  }): Promise<string> => {
    const qs = new URLSearchParams();
    if (params?.userId) qs.set('userId', params.userId);
    if (params?.fromDate) qs.set('fromDate', params.fromDate);
    if (params?.toDate) qs.set('toDate', params.toDate);
    const suffix = qs.toString() ? `?${qs.toString()}` : '';
    const res = await fetch(`/api/admin/activity/export.csv${suffix}`, {
      headers: sessionToken ? { Authorization: `Bearer ${sessionToken}` } : {},
    });
    if (!res.ok) throw new Error('Failed to export user audit report.');
    return res.text();
  },

  adminAuditLogs: (params: {
    search?: string;
    fromDate?: string;
    toDate?: string;
    page?: number;
    pageSize?: number;
  } = {}) => {
    const qs = new URLSearchParams();
    if (params.search) qs.set('search', params.search);
    if (params.fromDate) qs.set('fromDate', params.fromDate);
    if (params.toDate) qs.set('toDate', params.toDate);
    if (params.page) qs.set('page', String(params.page));
    if (params.pageSize) qs.set('pageSize', String(params.pageSize));
    return request<{
      logs: AdminAuditLog[];
      total: number;
      page: number;
      pageSize: number;
      totalPages: number;
    }>(`/api/admin/audit-logs?${qs.toString()}`);
  },

  adminExportAuditCsv: async (params?: { fromDate?: string; toDate?: string }): Promise<string> => {
    const qs = new URLSearchParams();
    if (params?.fromDate) qs.set('fromDate', params.fromDate);
    if (params?.toDate) qs.set('toDate', params.toDate);
    const suffix = qs.toString() ? `?${qs.toString()}` : '';
    const res = await fetch(`/api/admin/audit-logs/export.csv${suffix}`, {
      headers: sessionToken ? { Authorization: `Bearer ${sessionToken}` } : {},
    });
    if (!res.ok) throw new Error('Failed to export admin audit report.');
    return res.text();
  },

  adminUpdateSettings: (payload: {
    logRetentionDays?: number;
    sessionTimeoutHours?: number;
    privacyNotice?: string;
  }) =>
    request<{ settings: WorkspaceSettings }>('/api/admin/settings', {
      method: 'PATCH',
      body: JSON.stringify(payload),
    }),

  // Admin Password Reset Tickets
  adminTickets: (status: 'all' | 'open' | 'resolved' | 'dismissed' = 'all') =>
    request<{ tickets: PasswordResetTicket[]; openCount: number }>(
      `/api/admin/tickets?status=${encodeURIComponent(status)}`
    ),

  adminResolveTicket: (
    ticketId: string,
    payload: { temporaryPassword?: string; adminNote?: string } = {}
  ) =>
    request<{
      ticket: PasswordResetTicket;
      user: SafeUser;
      temporaryPassword: string;
      revokedSessions: number;
      dbSynced?: boolean;
      storageBackend?: 'tidb' | 'local';
      email: {
        sent: boolean;
        provider: 'smtp' | 'manual';
        message: string;
        subject: string;
        bodyText: string;
        bodyHtml?: string;
        mailtoUrl: string;
      };
    }>(`/api/admin/tickets/${encodeURIComponent(ticketId)}/resolve`, {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  adminDismissTicket: (ticketId: string, adminNote?: string) =>
    request<{ ticket: PasswordResetTicket }>(
      `/api/admin/tickets/${encodeURIComponent(ticketId)}/dismiss`,
      {
        method: 'POST',
        body: JSON.stringify({ adminNote }),
      }
    ),
};
