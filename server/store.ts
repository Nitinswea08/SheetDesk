import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type {
  ActivityEvent,
  AdminAuditLog,
  FollowUpRoutineConfig,
  LinkedSheet,
  PasswordResetTicket,
  PasswordResetTicketStatus,
  SafeUser,
  SheetHistoryEntry,
  UserRole,
  UserStatus,
  WorkbookData,
  WorkspaceSettings,
} from '../src/types/index.ts';
import { hashPassword, hashSessionToken, sanitizeEmail, sanitizeShortText } from './security.ts';
import { getTiDBConfigFromEnv, TiDBRepository } from './tidb.ts';

export interface StoredUser extends SafeUser {
  passwordHash: string | null; // scrypt hash only; NEVER plaintext
}

export interface StoredSession {
  id: string;
  userId: string;
  tokenHash: string;
  ipAddress: string;
  deviceInfo: string;
  status: 'active' | 'revoked' | 'expired';
  lastSeenAt: string;
  expiresAt: string;
  createdAt: string;
}

export interface DatabaseState {
  users: StoredUser[];
  sessions: StoredSession[];
  sheets: LinkedSheet[];
  activityLogs: ActivityEvent[];
  auditLogs: AdminAuditLog[];
  passwordResetTickets: PasswordResetTicket[];
  sheetHistory: SheetHistoryEntry[];
  settings: WorkspaceSettings;
}

export interface DateRangeFilter {
  fromDate?: string; // YYYY-MM-DD
  toDate?: string; // YYYY-MM-DD
}

const DEFAULT_PRIVACY_NOTICE =
  'SheetDesk records login events, device/browser details, and Last Known IP addresses solely for security auditing and unauthorized-access prevention. Logs are visible exclusively to workspace administrators and are automatically purged after the configured retention window.';

const ONLINE_THRESHOLD_MS = 2 * 60 * 1000;

function matchesDateRange(iso: string, filter?: DateRangeFilter): boolean {
  if (!filter || (!filter.fromDate && !filter.toDate)) return true;
  const datePart = String(iso || '').slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(datePart)) return true;
  if (filter.fromDate && /^\d{4}-\d{2}-\d{2}$/.test(filter.fromDate) && datePart < filter.fromDate) {
    return false;
  }
  if (filter.toDate && /^\d{4}-\d{2}-\d{2}$/.test(filter.toDate) && datePart > filter.toDate) {
    return false;
  }
  return true;
}

export class SheetDeskStore {
  private readonly filePath: string;
  private state: DatabaseState;
  private tidb: TiDBRepository | null = null;

  constructor(
    filePath = process.env.SHEETDESK_DATA_FILE ||
      path.resolve(process.cwd(), 'data', 'sheetdesk-store.json')
  ) {
    this.filePath = filePath;
    this.state = this.load();
    this.syncEnvAdmin();
    this.pruneExpiredLogs();
  }

  async initTiDB(): Promise<'tidb' | 'local'> {
    const cfg = getTiDBConfigFromEnv();
    if (!cfg) {
      this.state.settings.storageBackend = 'local';
      return 'local';
    }
    const repo = new TiDBRepository(cfg);
    const connected = await repo.connectAndEnsureSchema();
    if (!connected) {
      this.state.settings.storageBackend = 'local';
      return 'local';
    }
    this.tidb = repo;
    const remoteState = await repo.loadFullState(this.state.settings);
    if (remoteState) {
      // If TiDB already has data, hydrate from TiDB; otherwise seed TiDB from existing local state
      const remoteHasData =
        remoteState.users.length > 0 ||
        remoteState.sheets.length > 0 ||
        remoteState.activityLogs.length > 0 ||
        remoteState.auditLogs.length > 0;
      if (remoteHasData) {
        this.state = remoteState;
        this.syncEnvAdmin();
        this.persist();
      } else {
        this.state.settings.storageBackend = 'tidb';
        await this.syncLocalStateToTiDB();
      }
    }
    this.state.settings.storageBackend = 'tidb';
    return 'tidb';
  }

  private async syncLocalStateToTiDB(): Promise<void> {
    if (!this.tidb?.isReady()) return;
    await this.tidb.upsertSettings(this.state.settings);
    for (const u of this.state.users) await this.tidb.upsertUser(u);
    for (const s of this.state.sessions) await this.tidb.upsertSession(s);
    for (const sh of this.state.sheets) await this.tidb.upsertSheet(sh);
    for (const ev of this.state.activityLogs) await this.tidb.insertUserAuditLog(ev);
    for (const aud of this.state.auditLogs) await this.tidb.insertAdminAuditLog(aud);
    for (const t of this.state.passwordResetTickets) {
      await this.tidb.upsertPasswordResetTicket(t);
    }
    for (const h of this.state.sheetHistory) {
      await this.tidb.insertSheetHistory(h);
    }
  }

  private runTiDB(task: () => Promise<void>): void {
    if (!this.tidb?.isReady()) return;
    void task().catch((err) => {
      console.error('TiDB async write error:', err instanceof Error ? err.message : String(err));
    });
  }

  getStorageBackend(): 'tidb' | 'local' {
    return this.tidb?.isReady() ? 'tidb' : 'local';
  }

  async syncUserImmediate(user: StoredUser): Promise<'tidb' | 'local'> {
    this.persist();
    if (this.tidb?.isReady()) {
      await this.tidb.upsertUser(user);
      return 'tidb';
    }
    return 'local';
  }

  async syncTicketImmediate(ticket: PasswordResetTicket): Promise<'tidb' | 'local'> {
    this.persist();
    if (this.tidb?.isReady()) {
      await this.tidb.upsertPasswordResetTicket(ticket);
      return 'tidb';
    }
    return 'local';
  }

  async syncSheetImmediate(sheet: LinkedSheet): Promise<'tidb' | 'local'> {
    this.persist();
    if (this.tidb?.isReady()) {
      await this.tidb.upsertSheet(sheet);
      return 'tidb';
    }
    return 'local';
  }

  async syncSheetHistoryImmediate(entry: SheetHistoryEntry): Promise<'tidb' | 'local'> {
    this.persist();
    if (this.tidb?.isReady()) {
      await this.tidb.insertSheetHistory(entry);
      return 'tidb';
    }
    return 'local';
  }

  async syncLatestAuditsImmediate(activity?: ActivityEvent, audit?: AdminAuditLog): Promise<void> {
    if (!this.tidb?.isReady()) return;
    const ops: Promise<void>[] = [];
    if (activity) ops.push(this.tidb.insertUserAuditLog(activity));
    if (audit) ops.push(this.tidb.insertAdminAuditLog(audit));
    if (ops.length > 0) await Promise.all(ops);
  }

  private createDefaultState(): DatabaseState {
    const retention = Number(process.env.LOG_RETENTION_DAYS || 90);
    const timeout = Number(process.env.SESSION_TTL_HOURS || 12);
    return {
      users: [],
      sessions: [],
      sheets: [],
      activityLogs: [],
      auditLogs: [],
      passwordResetTickets: [],
      sheetHistory: [],
      settings: {
        logRetentionDays: Number.isFinite(retention) && retention >= 7 && retention <= 730 ? retention : 90,
        sessionTimeoutHours: Number.isFinite(timeout) && timeout >= 1 && timeout <= 168 ? timeout : 12,
        privacyNotice: DEFAULT_PRIVACY_NOTICE,
        updatedAt: new Date().toISOString(),
        storageBackend: 'local',
      },
    };
  }

  private load(): DatabaseState {
    try {
      if (fs.existsSync(this.filePath)) {
        const raw = fs.readFileSync(this.filePath, 'utf8');
        const parsed = JSON.parse(raw) as Partial<DatabaseState>;
        const defaults = this.createDefaultState();
        return {
          users: Array.isArray(parsed.users) ? parsed.users : [],
          sessions: Array.isArray(parsed.sessions) ? parsed.sessions : [],
          sheets: Array.isArray(parsed.sheets) ? parsed.sheets : [],
          activityLogs: Array.isArray(parsed.activityLogs) ? parsed.activityLogs : [],
          auditLogs: Array.isArray(parsed.auditLogs) ? parsed.auditLogs : [],
          passwordResetTickets: Array.isArray(parsed.passwordResetTickets)
            ? parsed.passwordResetTickets
            : [],
          sheetHistory: Array.isArray(parsed.sheetHistory) ? parsed.sheetHistory : [],
          settings: parsed.settings ? { ...defaults.settings, ...parsed.settings } : defaults.settings,
        };
      }
    } catch (err) {
      console.error('Failed to read SheetDesk store, initializing fresh store:', err);
    }
    return this.createDefaultState();
  }

  private persist(): void {
    const dir = path.dirname(this.filePath);
    if (!fs.existsSync(dir)) {
      fs.mkdirSync(dir, { recursive: true });
    }
    const tmpPath = `${this.filePath}.${process.pid}.${Date.now()}.tmp`;
    fs.writeFileSync(tmpPath, JSON.stringify(this.state, null, 2), { encoding: 'utf8', mode: 0o600 });
    fs.renameSync(tmpPath, this.filePath);
  }

  private syncEnvAdmin(): void {
    const envEmail = sanitizeEmail(process.env.ADMIN_EMAIL || '');
    const envPassword = (process.env.ADMIN_PASSWORD || '').trim();
    if (!envEmail || !envPassword) return;

    const existing = this.state.users.find((u) => u.email === envEmail);
    const now = new Date().toISOString();
    if (!existing) {
      const created: StoredUser = {
        id: `usr_${crypto.randomBytes(8).toString('hex')}`,
        name: 'Workspace Admin',
        email: envEmail,
        role: 'admin',
        status: 'active',
        passwordHash: hashPassword(envPassword),
        mustChangePassword: false,
        passwordChangedAt: now,
        authProvider: 'managed',
        lastLoginAt: null,
        lastActiveAt: null,
        lastKnownIp: null,
        deviceInfo: null,
        createdAt: now,
        updatedAt: now,
      };
      this.state.users.push(created);
      this.persist();
      this.runTiDB(() => this.tidb!.upsertUser(created));
    } else {
      existing.role = 'admin';
      existing.status = 'active';
      existing.passwordHash = hashPassword(envPassword);
      existing.updatedAt = now;
      this.persist();
      this.runTiDB(() => this.tidb!.upsertUser(existing));
    }
  }

  hasAnyAdmin(): boolean {
    return this.state.users.some((u) => u.role === 'admin');
  }

  getSettings(): WorkspaceSettings {
    return { ...this.state.settings, storageBackend: this.getStorageBackend() };
  }

  updateSettings(patch: Partial<WorkspaceSettings>): WorkspaceSettings {
    const next: WorkspaceSettings = {
      logRetentionDays:
        typeof patch.logRetentionDays === 'number'
          ? Math.max(7, Math.min(730, Math.round(patch.logRetentionDays)))
          : this.state.settings.logRetentionDays,
      sessionTimeoutHours:
        typeof patch.sessionTimeoutHours === 'number'
          ? Math.max(1, Math.min(168, Math.round(patch.sessionTimeoutHours)))
          : this.state.settings.sessionTimeoutHours,
      privacyNotice:
        typeof patch.privacyNotice === 'string' && patch.privacyNotice.trim().length >= 10
          ? sanitizeShortText(patch.privacyNotice, 1000)
          : this.state.settings.privacyNotice,
      updatedAt: new Date().toISOString(),
      storageBackend: this.getStorageBackend(),
    };
    this.state.settings = next;
    this.pruneExpiredLogs();
    this.persist();
    this.runTiDB(() => this.tidb!.upsertSettings(next));
    return { ...next };
  }

  pruneExpiredLogs(): void {
    const cutoff = Date.now() - this.state.settings.logRetentionDays * 24 * 60 * 60 * 1000;
    const before = this.state.activityLogs.length;
    this.state.activityLogs = this.state.activityLogs.filter(
      (ev) => new Date(ev.createdAt).getTime() >= cutoff
    );
    if (this.state.activityLogs.length !== before) {
      this.persist();
    }
    const cutoffDate = new Date(cutoff).toISOString().slice(0, 10);
    this.runTiDB(() => this.tidb!.pruneExpiredLogs(cutoffDate));
  }

  toSafeUser(user: StoredUser): SafeUser {
    const now = Date.now();
    const activeSessions = this.state.sessions.filter(
      (s) => s.userId === user.id && s.status === 'active' && new Date(s.expiresAt).getTime() > now
    );
    const isOnline = activeSessions.some(
      (s) => now - new Date(s.lastSeenAt).getTime() <= ONLINE_THRESHOLD_MS
    );
    const linkedSheetsCount = this.state.sheets.filter((sh) => sh.ownerId === user.id).length;
    return {
      id: user.id,
      name: user.name,
      email: user.email,
      role: user.role,
      status: user.status,
      mustChangePassword: user.mustChangePassword,
      needsPasswordSetup: !user.passwordHash,
      passwordChangedAt: user.passwordChangedAt,
      authProvider: user.authProvider,
      lastLoginAt: user.lastLoginAt,
      lastActiveAt: user.lastActiveAt,
      lastKnownIp: user.lastKnownIp,
      deviceInfo: user.deviceInfo,
      isOnline,
      linkedSheetsCount,
      activeSessionsCount: activeSessions.length,
      createdAt: user.createdAt,
      updatedAt: user.updatedAt,
    };
  }

  findUserByEmail(email: string): StoredUser | undefined {
    const clean = sanitizeEmail(email);
    return this.state.users.find((u) => u.email === clean);
  }

  findUserById(id: string): StoredUser | undefined {
    return this.state.users.find((u) => u.id === id);
  }

  listUsers(): SafeUser[] {
    return this.state.users.map((u) => this.toSafeUser(u));
  }

  createUser(params: {
    name: string;
    email: string;
    role: UserRole;
    status: UserStatus;
    password?: string;
    mustChangePassword: boolean;
    authProvider?: 'managed' | 'google';
  }): StoredUser {
    const cleanEmail = sanitizeEmail(params.email);
    if (this.findUserByEmail(cleanEmail)) {
      throw new Error('An account with this email already exists.');
    }
    const now = new Date().toISOString();
    const user: StoredUser = {
      id: `usr_${crypto.randomBytes(8).toString('hex')}`,
      name: sanitizeShortText(params.name, 120) || 'Unnamed User',
      email: cleanEmail,
      role: params.role,
      status: params.status,
      passwordHash: params.password ? hashPassword(params.password) : null,
      mustChangePassword: params.mustChangePassword,
      passwordChangedAt: params.mustChangePassword ? null : now,
      authProvider: params.authProvider || 'managed',
      lastLoginAt: null,
      lastActiveAt: null,
      lastKnownIp: null,
      deviceInfo: null,
      createdAt: now,
      updatedAt: now,
    };
    this.state.users.push(user);
    this.persist();
    this.runTiDB(() => this.tidb!.upsertUser(user));
    return user;
  }

  updateUser(id: string, updater: (user: StoredUser) => void): StoredUser | null {
    const user = this.findUserById(id);
    if (!user) return null;
    updater(user);
    user.updatedAt = new Date().toISOString();
    this.persist();
    this.runTiDB(() => this.tidb!.upsertUser(user));
    return user;
  }

  deleteUser(id: string): boolean {
    const idx = this.state.users.findIndex((u) => u.id === id);
    if (idx === -1) return false;
    this.state.users.splice(idx, 1);
    this.state.sessions = this.state.sessions.filter((s) => s.userId !== id);
    const removedSheetIds = new Set(
      this.state.sheets.filter((sh) => sh.ownerId === id).map((sh) => sh.id)
    );
    this.state.sheets = this.state.sheets.filter((sh) => sh.ownerId !== id);
    if (removedSheetIds.size > 0) {
      this.state.sheetHistory = this.state.sheetHistory.filter(
        (h) => !removedSheetIds.has(h.sheetId)
      );
    }
    this.persist();
    this.runTiDB(() => this.tidb!.deleteUserCascade(id));
    return true;
  }

  createSession(userId: string, rawToken: string, ipAddress: string, deviceInfo: string): StoredSession {
    const now = new Date();
    const expiresAt = new Date(now.getTime() + this.state.settings.sessionTimeoutHours * 3600 * 1000);
    const session: StoredSession = {
      id: `ses_${crypto.randomBytes(8).toString('hex')}`,
      userId,
      tokenHash: hashSessionToken(rawToken),
      ipAddress,
      deviceInfo,
      status: 'active',
      lastSeenAt: now.toISOString(),
      expiresAt: expiresAt.toISOString(),
      createdAt: now.toISOString(),
    };
    this.state.sessions.push(session);
    const user = this.findUserById(userId);
    if (user) {
      user.lastLoginAt = now.toISOString();
      user.lastActiveAt = now.toISOString();
      user.lastKnownIp = ipAddress;
      user.deviceInfo = deviceInfo;
      user.updatedAt = now.toISOString();
      this.runTiDB(() => this.tidb!.upsertUser(user));
    }
    this.persist();
    this.runTiDB(() => this.tidb!.upsertSession(session));
    return session;
  }

  validateSession(rawToken: string): { session: StoredSession; user: StoredUser } | null {
    if (!rawToken) return null;
    const tokenHash = hashSessionToken(rawToken);
    const session = this.state.sessions.find((s) => s.tokenHash === tokenHash);
    if (!session || session.status !== 'active') return null;

    if (new Date(session.expiresAt).getTime() <= Date.now()) {
      session.status = 'expired';
      this.persist();
      this.runTiDB(() => this.tidb!.upsertSession(session));
      return null;
    }

    const user = this.findUserById(session.userId);
    if (!user || user.status !== 'active') {
      session.status = 'revoked';
      this.persist();
      this.runTiDB(() => this.tidb!.upsertSession(session));
      return null;
    }

    return { session, user };
  }

  touchSession(sessionId: string, ipAddress: string, deviceInfo: string): void {
    const session = this.state.sessions.find((s) => s.id === sessionId);
    if (!session || session.status !== 'active') return;
    const now = new Date().toISOString();
    session.lastSeenAt = now;
    session.ipAddress = ipAddress;
    session.deviceInfo = deviceInfo;
    const user = this.findUserById(session.userId);
    if (user) {
      user.lastActiveAt = now;
      user.lastKnownIp = ipAddress;
      user.deviceInfo = deviceInfo;
      this.runTiDB(() => this.tidb!.upsertUser(user));
    }
    this.persist();
    this.runTiDB(() => this.tidb!.upsertSession(session));
  }

  revokeSessionById(sessionId: string): boolean {
    const session = this.state.sessions.find((s) => s.id === sessionId);
    if (!session) return false;
    session.status = 'revoked';
    this.persist();
    this.runTiDB(() => this.tidb!.upsertSession(session));
    return true;
  }

  revokeAllUserSessions(userId: string, exceptSessionId?: string): number {
    let count = 0;
    for (const s of this.state.sessions) {
      if (s.userId === userId && s.status === 'active' && s.id !== exceptSessionId) {
        s.status = 'revoked';
        count++;
        this.runTiDB(() => this.tidb!.upsertSession(s));
      }
    }
    if (count > 0) this.persist();
    return count;
  }

  logActivity(entry: Omit<ActivityEvent, 'id' | 'createdAt'>): ActivityEvent {
    const ev: ActivityEvent = {
      id: `act_${crypto.randomBytes(8).toString('hex')}`,
      ...entry,
      createdAt: new Date().toISOString(),
    };
    this.state.activityLogs.unshift(ev);
    if (this.state.activityLogs.length > 5000) {
      this.state.activityLogs = this.state.activityLogs.slice(0, 5000);
    }
    this.persist();
    this.runTiDB(() => this.tidb!.insertUserAuditLog(ev));
    return ev;
  }

  logAudit(entry: Omit<AdminAuditLog, 'id' | 'createdAt'>): AdminAuditLog {
    const log: AdminAuditLog = {
      id: `aud_${crypto.randomBytes(8).toString('hex')}`,
      ...entry,
      createdAt: new Date().toISOString(),
    };
    this.state.auditLogs.unshift(log);
    if (this.state.auditLogs.length > 5000) {
      this.state.auditLogs = this.state.auditLogs.slice(0, 5000);
    }
    this.persist();
    this.runTiDB(() => this.tidb!.insertAdminAuditLog(log));
    return log;
  }

  listActivityLogs(userId?: string, dateRange?: DateRangeFilter): ActivityEvent[] {
    this.pruneExpiredLogs();
    return this.state.activityLogs.filter((ev) => {
      if (userId && ev.userId !== userId) return false;
      return matchesDateRange(ev.createdAt, dateRange);
    });
  }

  listAuditLogs(dateRange?: DateRangeFilter): AdminAuditLog[] {
    return this.state.auditLogs.filter((entry) => matchesDateRange(entry.createdAt, dateRange));
  }

  // Linked Sheets (unlimited per user)
  listSheetsForUser(ownerId: string): LinkedSheet[] {
    return this.state.sheets
      .filter((s) => s.ownerId === ownerId)
      .sort((a, b) => Number(Boolean(b.isPrimary)) - Number(Boolean(a.isPrimary)))
      .map((s) => ({ ...s, workbookData: undefined }));
  }

  listSheetsWithWorkbooksForUser(ownerId: string): LinkedSheet[] {
    return this.state.sheets
      .filter((s) => s.ownerId === ownerId)
      .sort((a, b) => Number(Boolean(b.isPrimary)) - Number(Boolean(a.isPrimary)));
  }

  listAllSheetsWithOwners(): LinkedSheet[] {
    const userMap = new Map(this.state.users.map((u) => [u.id, u]));
    return this.state.sheets.map((s) => {
      const owner = userMap.get(s.ownerId);
      return {
        ...s,
        workbookData: undefined,
        ownerName: owner?.name || 'Unknown',
        ownerEmail: owner?.email || '',
      };
    });
  }

  getSheetById(id: string): LinkedSheet | undefined {
    return this.state.sheets.find((s) => s.id === id);
  }

  createSheet(params: {
    ownerId: string;
    googleSheetId: string;
    sourceType: 'google_sheet' | 'local_workbook';
    originalTitle: string;
    alias: string;
    availableTabs: string[];
    selectedTab: string;
    permissionType: 'editable' | 'read_only';
    connectionStatus: LinkedSheet['connectionStatus'];
    remoteRevisionHash: string | null;
    workbookData: WorkbookData;
    isPrimary?: boolean;
    followUpRoutine?: FollowUpRoutineConfig | null;
  }): LinkedSheet {
    const now = new Date().toISOString();
    const ownerSheets = this.state.sheets.filter((s) => s.ownerId === params.ownerId);
    const shouldBePrimary = params.isPrimary ?? !ownerSheets.some((s) => s.isPrimary);

    if (shouldBePrimary) {
      for (const existing of ownerSheets) {
        if (existing.isPrimary) {
          existing.isPrimary = false;
          this.runTiDB(() => this.tidb!.upsertSheet(existing));
        }
      }
    }

    const sheet: LinkedSheet = {
      id: `sht_${crypto.randomBytes(8).toString('hex')}`,
      ownerId: params.ownerId,
      googleSheetId: params.googleSheetId,
      sourceType: params.sourceType,
      originalTitle: sanitizeShortText(params.originalTitle, 200) || 'Untitled Spreadsheet',
      alias:
        sanitizeShortText(params.alias, 120) ||
        sanitizeShortText(params.originalTitle, 120) ||
        'Untitled Sheet',
      availableTabs: params.availableTabs.length > 0 ? params.availableTabs : ['Sheet1'],
      selectedTab: params.selectedTab || params.availableTabs[0] || 'Sheet1',
      permissionType: params.permissionType,
      connectionStatus: params.connectionStatus,
      isPrimary: shouldBePrimary,
      autoSyncGoogle: true,
      followUpRoutine: params.followUpRoutine ?? null,
      lastSyncedAt: params.sourceType === 'google_sheet' ? now : null,
      remoteRevisionHash: params.remoteRevisionHash,
      hasUnsyncedChanges: false,
      workbookData: params.workbookData,
      createdAt: now,
      updatedAt: now,
    };
    this.state.sheets.unshift(sheet);
    this.persist();
    this.runTiDB(() => this.tidb!.upsertSheet(sheet));
    return sheet;
  }

  setPrimarySheet(ownerId: string, sheetId: string): LinkedSheet | null {
    const target = this.state.sheets.find((s) => s.id === sheetId && s.ownerId === ownerId);
    if (!target) return null;
    const now = new Date().toISOString();
    for (const s of this.state.sheets) {
      if (s.ownerId === ownerId) {
        s.isPrimary = s.id === sheetId;
        if (s.id === sheetId) s.updatedAt = now;
      }
    }
    this.persist();
    this.runTiDB(() => this.tidb!.setPrimarySheetForOwner(ownerId, sheetId));
    return target;
  }

  updateSheet(id: string, updater: (sheet: LinkedSheet) => void): LinkedSheet | null {
    const sheet = this.getSheetById(id);
    if (!sheet) return null;
    updater(sheet);
    sheet.updatedAt = new Date().toISOString();
    this.persist();
    this.runTiDB(() => this.tidb!.upsertSheet(sheet));
    return sheet;
  }

  deleteSheet(id: string): boolean {
    const idx = this.state.sheets.findIndex((s) => s.id === id);
    if (idx === -1) return false;
    const removed = this.state.sheets[idx];
    this.state.sheets.splice(idx, 1);
    // If removed sheet was primary, promote next available sheet for that owner
    if (removed.isPrimary) {
      const next = this.state.sheets.find((s) => s.ownerId === removed.ownerId);
      if (next) {
        next.isPrimary = true;
        this.runTiDB(() => this.tidb!.upsertSheet(next));
      }
    }
    this.state.sheetHistory = this.state.sheetHistory.filter((h) => h.sheetId !== id);
    this.persist();
    this.runTiDB(() => this.tidb!.deleteSheet(id));
    return true;
  }

  recordSheetHistory(
    entry: Omit<SheetHistoryEntry, 'id' | 'createdAt'>
  ): SheetHistoryEntry {
    const item: SheetHistoryEntry = {
      id: `his_${crypto.randomBytes(8).toString('hex')}`,
      ...entry,
      summary: sanitizeShortText(entry.summary, 240),
      details: sanitizeShortText(entry.details, 600),
      syncMessage: entry.syncMessage ? sanitizeShortText(entry.syncMessage, 240) : undefined,
      createdAt: new Date().toISOString(),
    };
    this.state.sheetHistory.unshift(item);
    if (this.state.sheetHistory.length > 5000) {
      this.state.sheetHistory = this.state.sheetHistory.slice(0, 5000);
    }
    this.persist();
    this.runTiDB(() => this.tidb!.insertSheetHistory(item));
    return item;
  }

  listSheetHistory(sheetId: string, limit = 100): SheetHistoryEntry[] {
    return this.state.sheetHistory
      .filter((h) => h.sheetId === sheetId)
      .slice(0, Math.max(1, Math.min(250, limit)));
  }

  // Password Reset Tickets
  listPasswordResetTickets(status?: PasswordResetTicketStatus): PasswordResetTicket[] {
    return this.state.passwordResetTickets
      .filter((t) => (!status ? true : t.status === status))
      .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
  }

  countOpenTickets(): number {
    return this.state.passwordResetTickets.filter((t) => t.status === 'open').length;
  }

  getPasswordResetTicketById(id: string): PasswordResetTicket | undefined {
    return this.state.passwordResetTickets.find((t) => t.id === id);
  }

  createPasswordResetTicket(params: {
    userId: string | null;
    userName: string;
    userEmail: string;
    message: string;
    ipAddress: string;
  }): PasswordResetTicket {
    const cleanEmail = sanitizeEmail(params.userEmail);
    const now = new Date().toISOString();
    // If an open ticket already exists for this email, refresh its message and timestamp
    const existingOpen = this.state.passwordResetTickets.find(
      (t) => t.userEmail === cleanEmail && t.status === 'open'
    );
    if (existingOpen) {
      existingOpen.message = sanitizeShortText(params.message, 500) || existingOpen.message;
      existingOpen.ipAddress = params.ipAddress;
      existingOpen.createdAt = now;
      if (params.userId && !existingOpen.userId) {
        existingOpen.userId = params.userId;
        existingOpen.userName = sanitizeShortText(params.userName, 120) || existingOpen.userName;
      }
      this.persist();
      this.runTiDB(() => this.tidb!.upsertPasswordResetTicket(existingOpen));
      return existingOpen;
    }

    const ticket: PasswordResetTicket = {
      id: `tkt_${crypto.randomBytes(8).toString('hex')}`,
      userId: params.userId,
      userName: sanitizeShortText(params.userName, 120) || cleanEmail.split('@')[0] || 'User',
      userEmail: cleanEmail,
      message:
        sanitizeShortText(params.message, 500) || 'User requested a password reset from login screen.',
      status: 'open',
      ipAddress: params.ipAddress,
      createdAt: now,
      resolvedAt: null,
      resolvedByEmail: null,
      adminNote: null,
      emailSent: false,
    };
    this.state.passwordResetTickets.unshift(ticket);
    if (this.state.passwordResetTickets.length > 1000) {
      this.state.passwordResetTickets = this.state.passwordResetTickets.slice(0, 1000);
    }
    this.persist();
    this.runTiDB(() => this.tidb!.upsertPasswordResetTicket(ticket));
    return ticket;
  }

  updatePasswordResetTicket(
    id: string,
    updater: (ticket: PasswordResetTicket) => void
  ): PasswordResetTicket | null {
    const ticket = this.getPasswordResetTicketById(id);
    if (!ticket) return null;
    updater(ticket);
    this.persist();
    this.runTiDB(() => this.tidb!.upsertPasswordResetTicket(ticket));
    return ticket;
  }
}
