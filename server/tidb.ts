import mysql, { type Pool, type RowDataPacket } from 'mysql2/promise';
import type {
  ActivityEvent,
  AdminAuditLog,
  FollowUpRoutineConfig,
  LinkedSheet,
  PasswordResetTicket,
  SheetCellDiff,
  SheetHistoryEntry,
  WorkbookData,
  WorkspaceSettings,
} from '../src/types/index.ts';
import type { DatabaseState, StoredSession, StoredUser } from './store.ts';

export interface TiDBConfig {
  host: string;
  port: number;
  user: string;
  password: string;
  database: string;
  ssl: boolean;
}

export function getTiDBConfigFromEnv(): TiDBConfig | null {
  const host = (process.env.TIDB_HOST || '').trim();
  const user = (process.env.TIDB_USER || '').trim();
  const password = process.env.TIDB_PASSWORD || '';
  const database = (process.env.TIDB_DATABASE || 'sheetdesk').trim();
  const port = Number(process.env.TIDB_PORT || 4000);
  const ssl = String(process.env.TIDB_SSL || 'true').toLowerCase() !== 'false';

  if (!host || !user) return null;
  return {
    host,
    port: Number.isFinite(port) && port > 0 ? port : 4000,
    user,
    password,
    database,
    ssl,
  };
}

function toDateOnly(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return new Date().toISOString().slice(0, 10);
  return d.toISOString().slice(0, 10);
}

function safeJsonParse<T>(raw: unknown, fallback: T): T {
  if (raw == null) return fallback;
  if (typeof raw === 'object') return raw as T;
  if (typeof raw !== 'string') return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

export class TiDBRepository {
  private pool: Pool | null = null;
  private ready = false;
  private readonly config: TiDBConfig;

  constructor(config: TiDBConfig) {
    this.config = config;
  }

  isReady(): boolean {
    return this.ready;
  }

  async connectAndEnsureSchema(): Promise<boolean> {
    try {
      this.pool = mysql.createPool({
        host: this.config.host,
        port: this.config.port,
        user: this.config.user,
        password: this.config.password,
        database: this.config.database,
        waitForConnections: true,
        connectionLimit: 8,
        queueLimit: 0,
        enableKeepAlive: true,
        ssl: this.config.ssl
          ? { minVersion: 'TLSv1.2', rejectUnauthorized: true }
          : undefined,
      });

      const conn = await this.pool.getConnection();
      try {
        await conn.query(`
          CREATE TABLE IF NOT EXISTS sd_users (
            id VARCHAR(64) PRIMARY KEY,
            name VARCHAR(160) NOT NULL,
            email VARCHAR(255) NOT NULL UNIQUE,
            password_hash TEXT NULL,
            role VARCHAR(16) NOT NULL,
            status VARCHAR(16) NOT NULL,
            must_change_password TINYINT(1) NOT NULL DEFAULT 0,
            password_changed_at VARCHAR(40) NULL,
            auth_provider VARCHAR(32) NOT NULL DEFAULT 'managed',
            last_login_at VARCHAR(40) NULL,
            last_active_at VARCHAR(40) NULL,
            last_known_ip VARCHAR(64) NULL,
            device_info VARCHAR(255) NULL,
            created_at VARCHAR(40) NOT NULL,
            updated_at VARCHAR(40) NOT NULL,
            INDEX idx_sd_users_email (email),
            INDEX idx_sd_users_role (role)
          )
        `);

        await conn.query(`
          CREATE TABLE IF NOT EXISTS sd_sessions (
            id VARCHAR(64) PRIMARY KEY,
            user_id VARCHAR(64) NOT NULL,
            token_hash VARCHAR(128) NOT NULL UNIQUE,
            ip_address VARCHAR(64) NOT NULL,
            device_info VARCHAR(255) NOT NULL,
            status VARCHAR(16) NOT NULL,
            last_seen_at VARCHAR(40) NOT NULL,
            expires_at VARCHAR(40) NOT NULL,
            created_at VARCHAR(40) NOT NULL,
            INDEX idx_sd_sessions_user (user_id),
            INDEX idx_sd_sessions_status (status)
          )
        `);

        await conn.query(`
          CREATE TABLE IF NOT EXISTS sd_linked_sheets (
            id VARCHAR(64) PRIMARY KEY,
            owner_id VARCHAR(64) NOT NULL,
            google_sheet_id VARCHAR(160) NOT NULL,
            source_type VARCHAR(32) NOT NULL,
            original_title VARCHAR(255) NOT NULL,
            alias VARCHAR(160) NOT NULL,
            available_tabs_json LONGTEXT NOT NULL,
            selected_tab VARCHAR(120) NOT NULL,
            permission_type VARCHAR(24) NOT NULL,
            connection_status VARCHAR(32) NOT NULL,
            is_primary TINYINT(1) NOT NULL DEFAULT 0,
            auto_sync_google TINYINT(1) NOT NULL DEFAULT 1,
            follow_up_routine_json LONGTEXT NULL,
            last_synced_at VARCHAR(40) NULL,
            remote_revision_hash VARCHAR(128) NULL,
            has_unsynced_changes TINYINT(1) NOT NULL DEFAULT 0,
            workbook_data_json LONGTEXT NULL,
            created_at VARCHAR(40) NOT NULL,
            updated_at VARCHAR(40) NOT NULL,
            INDEX idx_sd_sheets_owner (owner_id),
            INDEX idx_sd_sheets_primary (owner_id, is_primary)
          )
        `);

        await conn.query(`
          CREATE TABLE IF NOT EXISTS sd_user_audit_logs (
            id VARCHAR(64) PRIMARY KEY,
            user_id VARCHAR(64) NOT NULL,
            user_name VARCHAR(160) NOT NULL,
            user_email VARCHAR(255) NOT NULL,
            event_type VARCHAR(48) NOT NULL,
            ip_address VARCHAR(64) NOT NULL,
            device_info VARCHAR(255) NOT NULL,
            details TEXT NOT NULL,
            event_date DATE NOT NULL,
            created_at VARCHAR(40) NOT NULL,
            INDEX idx_sd_user_audit_date (event_date),
            INDEX idx_sd_user_audit_user (user_id, event_date)
          )
        `);

        await conn.query(`
          CREATE TABLE IF NOT EXISTS sd_admin_audit_logs (
            id VARCHAR(64) PRIMARY KEY,
            actor_id VARCHAR(64) NOT NULL,
            actor_email VARCHAR(255) NOT NULL,
            action VARCHAR(64) NOT NULL,
            target_user_id VARCHAR(64) NULL,
            target_email VARCHAR(255) NULL,
            summary TEXT NOT NULL,
            ip_address VARCHAR(64) NOT NULL,
            event_date DATE NOT NULL,
            created_at VARCHAR(40) NOT NULL,
            INDEX idx_sd_admin_audit_date (event_date),
            INDEX idx_sd_admin_audit_actor (actor_id, event_date)
          )
        `);

        await conn.query(`
          CREATE TABLE IF NOT EXISTS sd_workspace_settings (
            id VARCHAR(32) PRIMARY KEY,
            log_retention_days INT NOT NULL DEFAULT 90,
            session_timeout_hours INT NOT NULL DEFAULT 12,
            privacy_notice TEXT NOT NULL,
            updated_at VARCHAR(40) NOT NULL
          )
        `);

        await conn.query(`
          CREATE TABLE IF NOT EXISTS sd_password_reset_tickets (
            id VARCHAR(64) PRIMARY KEY,
            user_id VARCHAR(64) NULL,
            user_name VARCHAR(160) NOT NULL,
            user_email VARCHAR(255) NOT NULL,
            message TEXT NOT NULL,
            status VARCHAR(16) NOT NULL DEFAULT 'open',
            ip_address VARCHAR(64) NOT NULL,
            created_at VARCHAR(40) NOT NULL,
            resolved_at VARCHAR(40) NULL,
            resolved_by_email VARCHAR(255) NULL,
            admin_note TEXT NULL,
            email_sent TINYINT(1) NOT NULL DEFAULT 0,
            INDEX idx_sd_tickets_status (status),
            INDEX idx_sd_tickets_email (user_email)
          )
        `);

        await conn.query(`
          CREATE TABLE IF NOT EXISTS sd_sheet_history (
            id VARCHAR(64) PRIMARY KEY,
            sheet_id VARCHAR(64) NOT NULL,
            tab_name VARCHAR(120) NOT NULL,
            action_type VARCHAR(32) NOT NULL,
            summary VARCHAR(255) NOT NULL,
            details TEXT NOT NULL,
            changed_cells_json LONGTEXT NOT NULL,
            sync_status VARCHAR(32) NOT NULL,
            sync_message TEXT NULL,
            actor_id VARCHAR(64) NOT NULL,
            actor_name VARCHAR(160) NOT NULL,
            actor_email VARCHAR(255) NOT NULL,
            created_at VARCHAR(40) NOT NULL,
            INDEX idx_sd_sheet_history_sheet (sheet_id, created_at)
          )
        `);
      } finally {
        conn.release();
      }

      this.ready = true;
      return true;
    } catch (err) {
      console.error(
        'TiDB connection failed; falling back to local persistence:',
        err instanceof Error ? err.message : String(err)
      );
      this.ready = false;
      return false;
    }
  }

  async loadFullState(defaultSettings: WorkspaceSettings): Promise<DatabaseState | null> {
    if (!this.pool || !this.ready) return null;
    try {
      const [userRows] = await this.pool.query<RowDataPacket[]>('SELECT * FROM sd_users');
      const [sessionRows] = await this.pool.query<RowDataPacket[]>('SELECT * FROM sd_sessions');
      const [sheetRows] = await this.pool.query<RowDataPacket[]>('SELECT * FROM sd_linked_sheets');
      const [activityRows] = await this.pool.query<RowDataPacket[]>(
        'SELECT * FROM sd_user_audit_logs ORDER BY created_at DESC LIMIT 2000'
      );
      const [auditRows] = await this.pool.query<RowDataPacket[]>(
        'SELECT * FROM sd_admin_audit_logs ORDER BY created_at DESC LIMIT 2000'
      );
      const [settingRows] = await this.pool.query<RowDataPacket[]>(
        'SELECT * FROM sd_workspace_settings WHERE id = ? LIMIT 1',
        ['default']
      );
      const [ticketRows] = await this.pool.query<RowDataPacket[]>(
        'SELECT * FROM sd_password_reset_tickets ORDER BY created_at DESC LIMIT 500'
      );
      const [historyRows] = await this.pool.query<RowDataPacket[]>(
        'SELECT * FROM sd_sheet_history ORDER BY created_at DESC LIMIT 2000'
      );

      const users: StoredUser[] = userRows.map((r) => ({
        id: String(r.id),
        name: String(r.name),
        email: String(r.email),
        passwordHash: r.password_hash ? String(r.password_hash) : null,
        role: r.role === 'admin' ? 'admin' : 'user',
        status: r.status === 'inactive' ? 'inactive' : 'active',
        mustChangePassword: Boolean(r.must_change_password),
        passwordChangedAt: r.password_changed_at ? String(r.password_changed_at) : null,
        authProvider: r.auth_provider === 'google' ? 'google' : 'managed',
        lastLoginAt: r.last_login_at ? String(r.last_login_at) : null,
        lastActiveAt: r.last_active_at ? String(r.last_active_at) : null,
        lastKnownIp: r.last_known_ip ? String(r.last_known_ip) : null,
        deviceInfo: r.device_info ? String(r.device_info) : null,
        createdAt: String(r.created_at),
        updatedAt: String(r.updated_at),
      }));

      const sessions: StoredSession[] = sessionRows.map((r) => ({
        id: String(r.id),
        userId: String(r.user_id),
        tokenHash: String(r.token_hash),
        ipAddress: String(r.ip_address),
        deviceInfo: String(r.device_info),
        status:
          r.status === 'revoked' ? 'revoked' : r.status === 'expired' ? 'expired' : 'active',
        lastSeenAt: String(r.last_seen_at),
        expiresAt: String(r.expires_at),
        createdAt: String(r.created_at),
      }));

      const sheets: LinkedSheet[] = sheetRows.map((r) => ({
        id: String(r.id),
        ownerId: String(r.owner_id),
        googleSheetId: String(r.google_sheet_id),
        sourceType: r.source_type === 'local_workbook' ? 'local_workbook' : 'google_sheet',
        originalTitle: String(r.original_title),
        alias: String(r.alias),
        availableTabs: safeJsonParse<string[]>(r.available_tabs_json, ['Sheet1']),
        selectedTab: String(r.selected_tab),
        permissionType: r.permission_type === 'read_only' ? 'read_only' : 'editable',
        connectionStatus: String(r.connection_status) as LinkedSheet['connectionStatus'],
        isPrimary: Boolean(r.is_primary),
        autoSyncGoogle: r.auto_sync_google === undefined ? true : Boolean(r.auto_sync_google),
        followUpRoutine: safeJsonParse<FollowUpRoutineConfig | null>(r.follow_up_routine_json, null),
        lastSyncedAt: r.last_synced_at ? String(r.last_synced_at) : null,
        remoteRevisionHash: r.remote_revision_hash ? String(r.remote_revision_hash) : null,
        hasUnsyncedChanges: Boolean(r.has_unsynced_changes),
        workbookData: safeJsonParse<WorkbookData | undefined>(r.workbook_data_json, undefined),
        createdAt: String(r.created_at),
        updatedAt: String(r.updated_at),
      }));

      const activityLogs: ActivityEvent[] = activityRows.map((r) => ({
        id: String(r.id),
        userId: String(r.user_id),
        userName: String(r.user_name),
        userEmail: String(r.user_email),
        eventType: String(r.event_type) as ActivityEvent['eventType'],
        ipAddress: String(r.ip_address),
        deviceInfo: String(r.device_info),
        details: String(r.details || ''),
        createdAt: String(r.created_at),
      }));

      const auditLogs: AdminAuditLog[] = auditRows.map((r) => ({
        id: String(r.id),
        actorId: String(r.actor_id),
        actorEmail: String(r.actor_email),
        action: String(r.action),
        targetUserId: r.target_user_id ? String(r.target_user_id) : null,
        targetEmail: r.target_email ? String(r.target_email) : null,
        summary: String(r.summary || ''),
        ipAddress: String(r.ip_address),
        createdAt: String(r.created_at),
      }));

      const sRow = settingRows[0];
      const settings: WorkspaceSettings = sRow
        ? {
            logRetentionDays: Number(sRow.log_retention_days) || defaultSettings.logRetentionDays,
            sessionTimeoutHours:
              Number(sRow.session_timeout_hours) || defaultSettings.sessionTimeoutHours,
            privacyNotice: String(sRow.privacy_notice || defaultSettings.privacyNotice),
            updatedAt: String(sRow.updated_at || defaultSettings.updatedAt),
            storageBackend: 'tidb',
          }
        : { ...defaultSettings, storageBackend: 'tidb' };

      const passwordResetTickets: PasswordResetTicket[] = ticketRows.map((r) => ({
        id: String(r.id),
        userId: r.user_id ? String(r.user_id) : null,
        userName: String(r.user_name || 'User'),
        userEmail: String(r.user_email),
        message: String(r.message || ''),
        status:
          r.status === 'resolved' ? 'resolved' : r.status === 'dismissed' ? 'dismissed' : 'open',
        ipAddress: String(r.ip_address || '127.0.0.1'),
        createdAt: String(r.created_at),
        resolvedAt: r.resolved_at ? String(r.resolved_at) : null,
        resolvedByEmail: r.resolved_by_email ? String(r.resolved_by_email) : null,
        adminNote: r.admin_note ? String(r.admin_note) : null,
        emailSent: Boolean(r.email_sent),
      }));

      const sheetHistory: SheetHistoryEntry[] = historyRows.map((r) => ({
        id: String(r.id),
        sheetId: String(r.sheet_id),
        tabName: String(r.tab_name || 'Sheet1'),
        actionType: (
          ['edit', 'sync_push', 'sync_pull', 'followup_edit'].includes(String(r.action_type))
            ? String(r.action_type)
            : 'edit'
        ) as SheetHistoryEntry['actionType'],
        summary: String(r.summary || ''),
        details: String(r.details || ''),
        changedCells: safeJsonParse<SheetCellDiff[]>(r.changed_cells_json, []),
        syncStatus: (
          ['synced_google', 'local_saved', 'auth_required', 'sync_error'].includes(
            String(r.sync_status)
          )
            ? String(r.sync_status)
            : 'local_saved'
        ) as SheetHistoryEntry['syncStatus'],
        syncMessage: r.sync_message ? String(r.sync_message) : undefined,
        actorId: String(r.actor_id || ''),
        actorName: String(r.actor_name || ''),
        actorEmail: String(r.actor_email || ''),
        createdAt: String(r.created_at),
      }));

      return {
        users,
        sessions,
        sheets,
        activityLogs,
        auditLogs,
        passwordResetTickets,
        sheetHistory,
        settings,
      };
    } catch (err) {
      console.error('TiDB initial load error:', err instanceof Error ? err.message : String(err));
      return null;
    }
  }

  async upsertUser(u: StoredUser): Promise<void> {
    if (!this.pool || !this.ready) return;
    await this.pool.execute(
      `INSERT INTO sd_users
        (id, name, email, password_hash, role, status, must_change_password, password_changed_at, auth_provider, last_login_at, last_active_at, last_known_ip, device_info, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON DUPLICATE KEY UPDATE
        name = VALUES(name),
        email = VALUES(email),
        password_hash = VALUES(password_hash),
        role = VALUES(role),
        status = VALUES(status),
        must_change_password = VALUES(must_change_password),
        password_changed_at = VALUES(password_changed_at),
        auth_provider = VALUES(auth_provider),
        last_login_at = VALUES(last_login_at),
        last_active_at = VALUES(last_active_at),
        last_known_ip = VALUES(last_known_ip),
        device_info = VALUES(device_info),
        updated_at = VALUES(updated_at)`,
      [
        u.id,
        u.name,
        u.email,
        u.passwordHash,
        u.role,
        u.status,
        u.mustChangePassword ? 1 : 0,
        u.passwordChangedAt,
        u.authProvider,
        u.lastLoginAt,
        u.lastActiveAt,
        u.lastKnownIp,
        u.deviceInfo,
        u.createdAt,
        u.updatedAt,
      ]
    );
  }

  async deleteUserCascade(userId: string): Promise<void> {
    if (!this.pool || !this.ready) return;
    await this.pool.execute('DELETE FROM sd_sessions WHERE user_id = ?', [userId]);
    await this.pool.execute('DELETE FROM sd_linked_sheets WHERE owner_id = ?', [userId]);
    await this.pool.execute('DELETE FROM sd_users WHERE id = ?', [userId]);
  }

  async upsertSession(s: StoredSession): Promise<void> {
    if (!this.pool || !this.ready) return;
    await this.pool.execute(
      `INSERT INTO sd_sessions
        (id, user_id, token_hash, ip_address, device_info, status, last_seen_at, expires_at, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON DUPLICATE KEY UPDATE
        status = VALUES(status),
        last_seen_at = VALUES(last_seen_at),
        expires_at = VALUES(expires_at),
        ip_address = VALUES(ip_address),
        device_info = VALUES(device_info)`,
      [
        s.id,
        s.userId,
        s.tokenHash,
        s.ipAddress,
        s.deviceInfo,
        s.status,
        s.lastSeenAt,
        s.expiresAt,
        s.createdAt,
      ]
    );
  }

  async revokeUserSessions(userId: string): Promise<void> {
    if (!this.pool || !this.ready) return;
    await this.pool.execute(
      "UPDATE sd_sessions SET status = 'revoked' WHERE user_id = ? AND status = 'active'",
      [userId]
    );
  }

  async upsertSheet(s: LinkedSheet): Promise<void> {
    if (!this.pool || !this.ready) return;
    await this.pool.execute(
      `INSERT INTO sd_linked_sheets
        (id, owner_id, google_sheet_id, source_type, original_title, alias, available_tabs_json, selected_tab, permission_type, connection_status, is_primary, auto_sync_google, follow_up_routine_json, last_synced_at, remote_revision_hash, has_unsynced_changes, workbook_data_json, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON DUPLICATE KEY UPDATE
        original_title = VALUES(original_title),
        alias = VALUES(alias),
        available_tabs_json = VALUES(available_tabs_json),
        selected_tab = VALUES(selected_tab),
        permission_type = VALUES(permission_type),
        connection_status = VALUES(connection_status),
        is_primary = VALUES(is_primary),
        auto_sync_google = VALUES(auto_sync_google),
        follow_up_routine_json = VALUES(follow_up_routine_json),
        last_synced_at = VALUES(last_synced_at),
        remote_revision_hash = VALUES(remote_revision_hash),
        has_unsynced_changes = VALUES(has_unsynced_changes),
        workbook_data_json = VALUES(workbook_data_json),
        updated_at = VALUES(updated_at)`,
      [
        s.id,
        s.ownerId,
        s.googleSheetId,
        s.sourceType,
        s.originalTitle,
        s.alias,
        JSON.stringify(s.availableTabs || ['Sheet1']),
        s.selectedTab,
        s.permissionType,
        s.connectionStatus,
        s.isPrimary ? 1 : 0,
        s.autoSyncGoogle === false ? 0 : 1,
        s.followUpRoutine ? JSON.stringify(s.followUpRoutine) : null,
        s.lastSyncedAt,
        s.remoteRevisionHash,
        s.hasUnsyncedChanges ? 1 : 0,
        s.workbookData ? JSON.stringify(s.workbookData) : null,
        s.createdAt,
        s.updatedAt,
      ]
    );
  }

  async setPrimarySheetForOwner(ownerId: string, sheetId: string): Promise<void> {
    if (!this.pool || !this.ready) return;
    await this.pool.execute('UPDATE sd_linked_sheets SET is_primary = 0 WHERE owner_id = ?', [
      ownerId,
    ]);
    await this.pool.execute(
      'UPDATE sd_linked_sheets SET is_primary = 1 WHERE owner_id = ? AND id = ?',
      [ownerId, sheetId]
    );
  }

  async deleteSheet(sheetId: string): Promise<void> {
    if (!this.pool || !this.ready) return;
    await this.pool.execute('DELETE FROM sd_sheet_history WHERE sheet_id = ?', [sheetId]);
    await this.pool.execute('DELETE FROM sd_linked_sheets WHERE id = ?', [sheetId]);
  }

  async insertUserAuditLog(ev: ActivityEvent): Promise<void> {
    if (!this.pool || !this.ready) return;
    await this.pool.execute(
      `INSERT IGNORE INTO sd_user_audit_logs
        (id, user_id, user_name, user_email, event_type, ip_address, device_info, details, event_date, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        ev.id,
        ev.userId,
        ev.userName,
        ev.userEmail,
        ev.eventType,
        ev.ipAddress,
        ev.deviceInfo,
        ev.details,
        toDateOnly(ev.createdAt),
        ev.createdAt,
      ]
    );
  }

  async insertAdminAuditLog(entry: AdminAuditLog): Promise<void> {
    if (!this.pool || !this.ready) return;
    await this.pool.execute(
      `INSERT IGNORE INTO sd_admin_audit_logs
        (id, actor_id, actor_email, action, target_user_id, target_email, summary, ip_address, event_date, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        entry.id,
        entry.actorId,
        entry.actorEmail,
        entry.action,
        entry.targetUserId,
        entry.targetEmail,
        entry.summary,
        entry.ipAddress,
        toDateOnly(entry.createdAt),
        entry.createdAt,
      ]
    );
  }

  async upsertSettings(s: WorkspaceSettings): Promise<void> {
    if (!this.pool || !this.ready) return;
    await this.pool.execute(
      `INSERT INTO sd_workspace_settings
        (id, log_retention_days, session_timeout_hours, privacy_notice, updated_at)
       VALUES (?, ?, ?, ?, ?)
       ON DUPLICATE KEY UPDATE
        log_retention_days = VALUES(log_retention_days),
        session_timeout_hours = VALUES(session_timeout_hours),
        privacy_notice = VALUES(privacy_notice),
        updated_at = VALUES(updated_at)`,
      ['default', s.logRetentionDays, s.sessionTimeoutHours, s.privacyNotice, s.updatedAt]
    );
  }

  async upsertPasswordResetTicket(t: PasswordResetTicket): Promise<void> {
    if (!this.pool || !this.ready) return;
    await this.pool.execute(
      `INSERT INTO sd_password_reset_tickets
        (id, user_id, user_name, user_email, message, status, ip_address, created_at, resolved_at, resolved_by_email, admin_note, email_sent)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON DUPLICATE KEY UPDATE
        user_id = VALUES(user_id),
        user_name = VALUES(user_name),
        message = VALUES(message),
        status = VALUES(status),
        resolved_at = VALUES(resolved_at),
        resolved_by_email = VALUES(resolved_by_email),
        admin_note = VALUES(admin_note),
        email_sent = VALUES(email_sent)`,
      [
        t.id,
        t.userId,
        t.userName,
        t.userEmail,
        t.message,
        t.status,
        t.ipAddress,
        t.createdAt,
        t.resolvedAt,
        t.resolvedByEmail,
        t.adminNote,
        t.emailSent ? 1 : 0,
      ]
    );
  }

  async insertSheetHistory(entry: SheetHistoryEntry): Promise<void> {
    if (!this.pool || !this.ready) return;
    await this.pool.execute(
      `INSERT IGNORE INTO sd_sheet_history
        (id, sheet_id, tab_name, action_type, summary, details, changed_cells_json, sync_status, sync_message, actor_id, actor_name, actor_email, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        entry.id,
        entry.sheetId,
        entry.tabName,
        entry.actionType,
        entry.summary,
        entry.details,
        JSON.stringify(entry.changedCells || []),
        entry.syncStatus,
        entry.syncMessage || null,
        entry.actorId,
        entry.actorName,
        entry.actorEmail,
        entry.createdAt,
      ]
    );
  }

  async pruneExpiredLogs(cutoffDate: string): Promise<void> {
    if (!this.pool || !this.ready) return;
    await this.pool.execute('DELETE FROM sd_user_audit_logs WHERE event_date < ?', [cutoffDate]);
  }
}
