import type { CellStyle } from '../types/index.ts';

export function colIndexToLetter(index: number): string {
  let n = index;
  let result = '';
  while (n >= 0) {
    result = String.fromCharCode((n % 26) + 65) + result;
    n = Math.floor(n / 26) - 1;
  }
  return result;
}

export function letterToColIndex(letters: string): number {
  const clean = letters.toUpperCase().replace(/[^A-Z]/g, '');
  let result = 0;
  for (let i = 0; i < clean.length; i++) {
    result = result * 26 + (clean.charCodeAt(i) - 64);
  }
  return result - 1;
}

export function formatCellAddress(row: number, col: number): string {
  return `${colIndexToLetter(col)}${row + 1}`;
}

export function parseCellRef(ref: string): { row: number; col: number } | null {
  const match = ref.trim().toUpperCase().match(/^\$?([A-Z]{1,3})\$?(\d{1,6})$/);
  if (!match) return null;
  const col = letterToColIndex(match[1]);
  const row = Number(match[2]) - 1;
  if (row < 0 || col < 0) return null;
  return { row, col };
}

export interface CellRangeBounds {
  startRow: number;
  startCol: number;
  endRow: number;
  endCol: number;
}

export function parseRangeRef(range: string): CellRangeBounds | null {
  const parts = range.trim().split(':');
  if (parts.length === 1) {
    const single = parseCellRef(parts[0]);
    if (!single) return null;
    return {
      startRow: single.row,
      startCol: single.col,
      endRow: single.row,
      endCol: single.col,
    };
  }
  if (parts.length === 2) {
    const a = parseCellRef(parts[0]);
    const b = parseCellRef(parts[1]);
    if (!a || !b) return null;
    return {
      startRow: Math.min(a.row, b.row),
      startCol: Math.min(a.col, b.col),
      endRow: Math.max(a.row, b.row),
      endCol: Math.max(a.col, b.col),
    };
  }
  return null;
}

export function formatRangeAddress(bounds: CellRangeBounds): string {
  const start = formatCellAddress(bounds.startRow, bounds.startCol);
  if (bounds.startRow === bounds.endRow && bounds.startCol === bounds.endCol) {
    return start;
  }
  return `${start}:${formatCellAddress(bounds.endRow, bounds.endCol)}`;
}

export function extractGoogleSheetIdClient(rawInput: string): {
  valid: boolean;
  spreadsheetId?: string;
  error?: string;
} {
  const trimmed = (rawInput || '').trim();
  if (!trimmed) {
    return { valid: false, error: 'Paste a Google Sheets link or spreadsheet ID.' };
  }
  if (/^[a-zA-Z0-9_-]{15,100}$/.test(trimmed)) {
    return { valid: true, spreadsheetId: trimmed };
  }
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return { valid: false, error: 'Enter a valid https://docs.google.com/spreadsheets/d/... URL.' };
  }
  if (parsed.protocol !== 'https:' || parsed.hostname !== 'docs.google.com') {
    return { valid: false, error: 'Only HTTPS docs.google.com Google Sheet URLs are supported.' };
  }
  const match = parsed.pathname.match(/^\/spreadsheets\/d\/([a-zA-Z0-9_-]{15,100})(?:\/|$)/);
  if (!match?.[1]) {
    return { valid: false, error: 'Could not find a spreadsheet ID in that URL.' };
  }
  return { valid: true, spreadsheetId: match[1] };
}

export function formatDisplayValue(rawValue: string | number | boolean | null | undefined, style?: CellStyle): string {
  if (rawValue === null || rawValue === undefined || rawValue === '') return '';
  if (typeof rawValue === 'boolean') return rawValue ? 'TRUE' : 'FALSE';

  const fmt = style?.numberFormat || 'general';
  const str = String(rawValue);
  if (fmt === 'general') return str;

  const num = typeof rawValue === 'number' ? rawValue : Number(str.replace(/[$,%\s,]/g, ''));
  const decimals = style?.decimals ?? (fmt === 'percent' ? 1 : 2);

  if (fmt === 'number' && Number.isFinite(num)) {
    return num.toLocaleString('en-US', {
      minimumFractionDigits: decimals,
      maximumFractionDigits: decimals,
    });
  }
  if (fmt === 'currency' && Number.isFinite(num)) {
    return num.toLocaleString('en-US', {
      style: 'currency',
      currency: 'USD',
      minimumFractionDigits: decimals,
      maximumFractionDigits: decimals,
    });
  }
  if (fmt === 'percent' && Number.isFinite(num)) {
    return `${(num * 100).toFixed(decimals)}%`;
  }
  if (fmt === 'date') {
    const parsed = parseExcelOrIsoDate(rawValue);
    if (parsed) {
      return parsed.toLocaleDateString('en-US', { year: 'numeric', month: 'short', day: '2-digit' });
    }
  }
  if (fmt === 'time') {
    const parsed = parseExcelOrIsoDate(rawValue);
    if (parsed) {
      return parsed.toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit' });
    }
  }
  return str;
}

function parseExcelOrIsoDate(value: string | number): Date | null {
  if (typeof value === 'number' && Number.isFinite(value) && value > 20000 && value < 80000) {
    // Excel / Sheets serial date epoch (1899-12-30)
    const utcMs = Date.UTC(1899, 11, 30) + Math.round(value * 86400 * 1000);
    return new Date(utcMs);
  }
  const d = new Date(String(value));
  return Number.isNaN(d.getTime()) ? null : d;
}
