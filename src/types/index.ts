export type UserRole = 'admin' | 'user';
export type UserStatus = 'active' | 'inactive';
export type SheetPermissionType = 'editable' | 'read_only';
export type SheetConnectionStatus =
  | 'connected'
  | 'sync_error'
  | 'auth_required'
  | 'conflict'
  | 'revoked'
  | 'local_workbook';

export interface SafeUser {
  id: string;
  name: string;
  email: string;
  role: UserRole;
  status: UserStatus;
  mustChangePassword: boolean;
  needsPasswordSetup?: boolean;
  passwordChangedAt: string | null;
  authProvider: 'managed' | 'google';
  lastLoginAt: string | null;
  lastActiveAt: string | null;
  lastKnownIp: string | null;
  deviceInfo: string | null;
  isOnline?: boolean;
  linkedSheetsCount?: number;
  activeSessionsCount?: number;
  createdAt: string;
  updatedAt: string;
}

export type NumberFormatType =
  | 'general'
  | 'number'
  | 'currency'
  | 'percent'
  | 'date'
  | 'time';

export type HorizontalAlign = 'left' | 'center' | 'right';
export type VerticalAlign = 'top' | 'middle' | 'bottom';
export type BorderStyle = 'none' | 'all' | 'outer' | 'bottom';

export interface CellStyle {
  fontFamily?: string;
  fontSize?: number;
  bold?: boolean;
  italic?: boolean;
  underline?: boolean;
  color?: string;
  backgroundColor?: string;
  align?: HorizontalAlign;
  vAlign?: VerticalAlign;
  wrap?: boolean;
  border?: BorderStyle;
  numberFormat?: NumberFormatType;
  decimals?: number;
}

export interface MergeRegion {
  startRow: number;
  startCol: number;
  endRow: number;
  endCol: number;
}

export type ConditionalRuleType =
  | 'greater_than'
  | 'less_than'
  | 'equal_to'
  | 'between'
  | 'contains_text'
  | 'starts_with'
  | 'duplicate_values'
  | 'is_blank'
  | 'is_not_blank'
  | 'formula'
  | 'color_scale'
  | 'data_bar';

export interface ConditionalFormatRule {
  id: string;
  name: string;
  range: string; // e.g., "A1:E20" or "B2:B50"
  applyToRow: boolean; // highlight entire row when condition matches
  type: ConditionalRuleType;
  value1?: string;
  value2?: string;
  formula?: string;
  textColor?: string;
  backgroundColor?: string;
  bold?: boolean;
  italic?: boolean;
  barColor?: string;
  scaleMinColor?: string;
  scaleMidColor?: string;
  scaleMaxColor?: string;
  priority: number;
  enabled: boolean;
}

export interface WorksheetData {
  id: string;
  name: string;
  rowCount: number;
  colCount: number;
  cells: Record<string, string>; // key "r,c" -> raw value or formula string
  cachedValues?: Record<string, string>; // cached Google Sheet display value for unsupported formulas
  styles: Record<string, CellStyle>; // key "r,c" -> style
  notes?: Record<string, string>; // key "r,c" -> cell note
  validations?: Record<number, string[]>; // colIndex -> dropdown allowed options
  colWidths: Record<number, number>;
  rowHeights: Record<number, number>;
  hiddenRows: number[];
  hiddenCols: number[];
  frozenRows: number;
  frozenCols: number;
  merges: MergeRegion[];
  conditionalRules: ConditionalFormatRule[];
  filters: Record<number, string>; // colIndex -> filter substring
}

export interface WorkbookData {
  activeTabId: string;
  tabs: WorksheetData[];
}

export interface FollowUpRoutineConfig {
  enabled: boolean;
  tabName: string;
  contactCol: number; // column index for client/lead/item name
  dateTimeCol: number; // column index for follow-up date/time
  statusCol: number | null; // optional column index for status (Done/Completed)
  notesCol: number | null; // optional column index for notes/remarks
  phoneCol: number | null; // optional column index for phone/email/contact handle
  defaultTime: string; // HH:mm applied when a date cell has no time
  leadMinutes: number; // notify N minutes before scheduled time
  notificationsEnabled: boolean;
  updatedAt: string;
}

export type FollowUpUrgency = 'overdue' | 'due_soon' | 'today' | 'upcoming' | 'completed';

export interface FollowUpItem {
  id: string;
  sheetId: string;
  sheetAlias: string;
  isPrimarySheet: boolean;
  tabId: string;
  tabName: string;
  rowIndex: number; // 0-based grid row (>= 1)
  contactName: string;
  rawDateTime: string;
  scheduledAt: string; // ISO string
  statusText: string;
  notes: string;
  phone: string;
  urgency: FollowUpUrgency;
}

export interface LinkedSheet {
  id: string;
  ownerId: string;
  ownerName?: string;
  ownerEmail?: string;
  googleSheetId: string;
  sourceType: 'google_sheet' | 'local_workbook';
  originalTitle: string;
  alias: string;
  availableTabs: string[];
  selectedTab: string;
  permissionType: SheetPermissionType;
  connectionStatus: SheetConnectionStatus;
  isPrimary?: boolean;
  autoSyncGoogle?: boolean;
  followUpRoutine?: FollowUpRoutineConfig | null;
  lastSyncedAt: string | null;
  remoteRevisionHash: string | null;
  hasUnsyncedChanges?: boolean;
  workbookData?: WorkbookData;
  createdAt: string;
  updatedAt: string;
}

export interface ActivityEvent {
  id: string;
  userId: string;
  userName: string;
  userEmail: string;
  eventType:
    | 'LOGIN'
    | 'LOGOUT'
    | 'PASSWORD_CHANGED'
    | 'PASSWORD_RESET_REQUESTED'
    | 'PASSWORD_RESET_BY_ADMIN'
    | 'SHEET_LINKED'
    | 'SHEET_EDITED'
    | 'SHEET_SYNCED'
    | 'SHEET_REMOVED'
    | 'PRIMARY_SHEET_SET'
    | 'FOLLOWUP_UPDATED'
    | 'SESSION_REVOKED';
  ipAddress: string;
  deviceInfo: string;
  details: string;
  createdAt: string;
}

export interface AdminAuditLog {
  id: string;
  actorId: string;
  actorEmail: string;
  action: string;
  targetUserId: string | null;
  targetEmail: string | null;
  summary: string;
  ipAddress: string;
  createdAt: string;
}

export interface WorkspaceSettings {
  logRetentionDays: number;
  sessionTimeoutHours: number;
  privacyNotice: string;
  updatedAt: string;
  storageBackend?: 'tidb' | 'local';
}

export type PasswordResetTicketStatus = 'open' | 'resolved' | 'dismissed';

export interface PasswordResetTicket {
  id: string;
  userId: string | null;
  userName: string;
  userEmail: string;
  message: string;
  status: PasswordResetTicketStatus;
  ipAddress: string;
  createdAt: string;
  resolvedAt: string | null;
  resolvedByEmail: string | null;
  adminNote: string | null;
  emailSent: boolean;
}

export interface AdminOverview {
  totalUsers: number;
  activeUsers: number;
  inactiveUsers: number;
  onlineUsers: number;
  totalLinkedSheets: number;
  pendingPasswordResets: number;
  openTicketsCount: number;
  storageBackend: 'tidb' | 'local';
  recentActivity: ActivityEvent[];
  settings: WorkspaceSettings;
}

export interface SheetCellDiff {
  cellRef: string;
  tabName: string;
  oldValue: string;
  newValue: string;
}

export type SheetHistoryActionType =
  | 'edit'
  | 'sync_push'
  | 'sync_pull'
  | 'followup_edit';

export type SheetHistorySyncStatus =
  | 'synced_google'
  | 'local_saved'
  | 'auth_required'
  | 'sync_error';

export interface SheetHistoryEntry {
  id: string;
  sheetId: string;
  tabName: string;
  actionType: SheetHistoryActionType;
  summary: string;
  details: string;
  changedCells: SheetCellDiff[];
  syncStatus: SheetHistorySyncStatus;
  syncMessage?: string;
  actorId: string;
  actorName: string;
  actorEmail: string;
  createdAt: string;
}

