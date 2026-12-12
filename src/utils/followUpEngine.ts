import type {
  FollowUpItem,
  FollowUpRoutineConfig,
  FollowUpUrgency,
  LinkedSheet,
  WorksheetData,
} from '../types/index.ts';
import { colIndexToLetter } from './sheetUrl.ts';

export interface ColumnOption {
  index: number;
  letter: string;
  label: string;
}

const COMPLETED_KEYWORDS = new Set([
  'done',
  'completed',
  'complete',
  'closed',
  'resolved',
  'converted',
  'cancelled',
  'canceled',
  'skip',
  'skipped',
]);

/**
 * Extract readable column headers from Row 1 (index 0) of a worksheet.
 */
export function extractWorksheetColumns(tab: WorksheetData): ColumnOption[] {
  const cols: ColumnOption[] = [];
  const limit = Math.max(tab.colCount, 12);
  let lastPopulated = 7;

  for (const key of Object.keys(tab.cells)) {
    const [, cStr] = key.split(',');
    const c = Number(cStr);
    if (Number.isInteger(c) && c > lastPopulated) lastPopulated = c;
  }

  const maxCol = Math.min(limit, lastPopulated + 2);
  for (let c = 0; c < maxCol; c++) {
    const header = (tab.cells[`0,${c}`] || '').trim();
    const letter = colIndexToLetter(c);
    cols.push({
      index: c,
      letter,
      label: header ? `${letter} — ${header}` : `Column ${letter}`,
    });
  }
  return cols;
}

/**
 * Parse flexible date/time cell inputs into a Date:
 * - ISO date-time: "2026-12-12T14:30", "2026-12-12 14:30"
 * - ISO date only: "2026-12-12" (combines with defaultTime e.g. "10:00")
 * - Slash dates: "12/15/2026 2:30 PM", "15-12-2026 14:00"
 * - Time only: "14:30" or "2:30 PM" (uses today's date in reference now)
 */
export function parseFollowUpDateTime(
  raw: string,
  defaultTime = '10:00',
  now: Date = new Date()
): Date | null {
  const value = raw.trim();
  if (!value) return null;

  const [defH, defM] = parseTimeParts(defaultTime) || [10, 0];

  // 1. Time only ("14:30" or "2:30 PM")
  const timeOnly = parseTimeParts(value);
  if (timeOnly && !/[\/\-]/.test(value) && value.length <= 10) {
    const d = new Date(
      now.getFullYear(),
      now.getMonth(),
      now.getDate(),
      timeOnly[0],
      timeOnly[1],
      0,
      0
    );
    return Number.isNaN(d.getTime()) ? null : d;
  }

  // 2. Date only YYYY-MM-DD
  const isoDateOnly = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(value);
  if (isoDateOnly) {
    const d = new Date(
      Number(isoDateOnly[1]),
      Number(isoDateOnly[2]) - 1,
      Number(isoDateOnly[3]),
      defH,
      defM,
      0,
      0
    );
    return Number.isNaN(d.getTime()) ? null : d;
  }

  // 3. YYYY-MM-DD HH:mm (optional AM/PM)
  const isoDateTime = /^(\d{4})-(\d{1,2})-(\d{1,2})[T\s]+(.+)$/.exec(value);
  if (isoDateTime) {
    const tp = parseTimeParts(isoDateTime[4]);
    const h = tp ? tp[0] : defH;
    const m = tp ? tp[1] : defM;
    const d = new Date(
      Number(isoDateTime[1]),
      Number(isoDateTime[2]) - 1,
      Number(isoDateTime[3]),
      h,
      m,
      0,
      0
    );
    return Number.isNaN(d.getTime()) ? null : d;
  }

  // 4. DD-MM-YYYY or DD/MM/YYYY with optional time when day > 12
  const dmy = /^(\d{1,2})[\/\-](\d{1,2})[\/\-](\d{4})(?:\s+(.+))?$/.exec(value);
  if (dmy) {
    const p1 = Number(dmy[1]);
    const p2 = Number(dmy[2]);
    const year = Number(dmy[3]);
    // Treat as DD/MM/YYYY if first number > 12, else MM/DD/YYYY
    const month = p1 > 12 ? p2 : p1;
    const day = p1 > 12 ? p1 : p2;
    const tp = dmy[4] ? parseTimeParts(dmy[4]) : null;
    const d = new Date(year, month - 1, day, tp ? tp[0] : defH, tp ? tp[1] : defM, 0, 0);
    return Number.isNaN(d.getTime()) ? null : d;
  }

  // 5. Fallback native Date parser
  const parsed = new Date(value);
  if (!Number.isNaN(parsed.getTime())) {
    return parsed;
  }
  return null;
}

function parseTimeParts(str: string): [number, number] | null {
  const m = /^\s*(\d{1,2}):(\d{2})(?::\d{2})?\s*(am|pm)?\s*$/i.exec(str);
  if (!m) return null;
  let hours = Number(m[1]);
  const minutes = Number(m[2]);
  const meridiem = m[3]?.toLowerCase();
  if (minutes < 0 || minutes > 59) return null;
  if (meridiem) {
    if (hours < 1 || hours > 12) return null;
    if (meridiem === 'pm' && hours !== 12) hours += 12;
    if (meridiem === 'am' && hours === 12) hours = 0;
  } else if (hours < 0 || hours > 23) {
    return null;
  }
  return [hours, minutes];
}

export function classifyFollowUpUrgency(
  scheduledAt: Date,
  statusText: string,
  leadMinutes: number,
  now: Date = new Date()
): FollowUpUrgency {
  const normStatus = statusText.trim().toLowerCase();
  if (normStatus && COMPLETED_KEYWORDS.has(normStatus)) {
    return 'completed';
  }

  const diffMs = scheduledAt.getTime() - now.getTime();
  if (diffMs < 0) return 'overdue';

  const leadMs = Math.max(5, leadMinutes) * 60 * 1000;
  if (diffMs <= leadMs) return 'due_soon';

  const sameDay =
    scheduledAt.getFullYear() === now.getFullYear() &&
    scheduledAt.getMonth() === now.getMonth() &&
    scheduledAt.getDate() === now.getDate();

  if (sameDay) return 'today';
  return 'upcoming';
}

export function extractSheetFollowUps(
  sheet: LinkedSheet,
  now: Date = new Date()
): FollowUpItem[] {
  const routine = sheet.followUpRoutine;
  if (!routine || !routine.enabled || !sheet.workbookData) return [];

  const tab =
    sheet.workbookData.tabs.find((t) => t.name === routine.tabName) ||
    sheet.workbookData.tabs[0];
  if (!tab) return [];

  // Collect all populated row indices >= 1
  const rowSet = new Set<number>();
  for (const key of Object.keys(tab.cells)) {
    const [rStr] = key.split(',');
    const r = Number(rStr);
    if (Number.isInteger(r) && r >= 1) rowSet.add(r);
  }

  const items: FollowUpItem[] = [];
  const sortedRows = Array.from(rowSet).sort((a, b) => a - b);

  for (const r of sortedRows) {
    const rawDate = (tab.cells[`${r},${routine.dateTimeCol}`] || '').trim();
    if (!rawDate) continue;

    const scheduled = parseFollowUpDateTime(rawDate, routine.defaultTime || '10:00', now);
    if (!scheduled) continue;

    const contactName =
      (tab.cells[`${r},${routine.contactCol}`] || '').trim() || `Row ${r + 1}`;
    const statusText =
      routine.statusCol !== null ? (tab.cells[`${r},${routine.statusCol}`] || '').trim() : '';
    const notes =
      routine.notesCol !== null ? (tab.cells[`${r},${routine.notesCol}`] || '').trim() : '';
    const phone =
      routine.phoneCol !== null ? (tab.cells[`${r},${routine.phoneCol}`] || '').trim() : '';

    const urgency = classifyFollowUpUrgency(
      scheduled,
      statusText,
      routine.leadMinutes || 15,
      now
    );

    items.push({
      id: `${sheet.id}:${tab.id}:${r}`,
      sheetId: sheet.id,
      sheetAlias: sheet.alias,
      isPrimarySheet: Boolean(sheet.isPrimary),
      tabId: tab.id,
      tabName: tab.name,
      rowIndex: r,
      contactName,
      rawDateTime: rawDate,
      scheduledAt: scheduled.toISOString(),
      statusText,
      notes,
      phone,
      urgency,
    });
  }

  const order: Record<FollowUpUrgency, number> = {
    overdue: 0,
    due_soon: 1,
    today: 2,
    upcoming: 3,
    completed: 4,
  };

  return items.sort((a, b) => {
    if (order[a.urgency] !== order[b.urgency]) return order[a.urgency] - order[b.urgency];
    return new Date(a.scheduledAt).getTime() - new Date(b.scheduledAt).getTime();
  });
}

export function suggestDefaultFollowUpRoutine(tab: WorksheetData): FollowUpRoutineConfig {
  const cols = extractWorksheetColumns(tab);
  let contactCol = 0;
  let dateTimeCol = Math.min(1, Math.max(0, cols.length - 1));
  let statusCol: number | null = null;
  let notesCol: number | null = null;
  let phoneCol: number | null = null;

  for (const col of cols) {
    const h = (tab.cells[`0,${col.index}`] || '').toLowerCase();
    if (!h) continue;
    if (/name|client|customer|lead|person|company/.test(h)) contactCol = col.index;
    if (/follow|date|time|remind|call|due|next/.test(h)) dateTimeCol = col.index;
    if (/status|stage|done|state/.test(h)) statusCol = col.index;
    if (/note|remark|comment|detail/.test(h)) notesCol = col.index;
    if (/phone|mobile|email|contact|whatsapp/.test(h)) phoneCol = col.index;
  }

  return {
    enabled: true,
    tabName: tab.name,
    contactCol,
    dateTimeCol,
    statusCol,
    notesCol,
    phoneCol,
    defaultTime: '10:00',
    leadMinutes: 15,
    notificationsEnabled: true,
    updatedAt: new Date().toISOString(),
  };
}
