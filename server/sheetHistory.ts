import type { SheetCellDiff, WorkbookData } from '../src/types/index.ts';
import { sanitizeShortText } from './security.ts';

export function colIndexToA1Letter(index: number): string {
  let n = index;
  let out = '';
  while (n >= 0) {
    out = String.fromCharCode((n % 26) + 65) + out;
    n = Math.floor(n / 26) - 1;
  }
  return out || 'A';
}

export function keyToA1Ref(key: string): string {
  const [rStr, cStr] = key.split(',');
  const r = Number(rStr);
  const c = Number(cStr);
  if (!Number.isInteger(r) || !Number.isInteger(c) || r < 0 || c < 0) {
    return key;
  }
  return `${colIndexToA1Letter(c)}${r + 1}`;
}

export interface WorkbookDiffResult {
  totalChanges: number;
  primaryTabName: string;
  changedCells: SheetCellDiff[];
  summary: string;
  details: string;
}

/**
 * Computes deterministic, sanitized cell-level diffs between two WorkbookData snapshots.
 */
export function diffWorkbookCells(
  prevWorkbook: WorkbookData | undefined,
  nextWorkbook: WorkbookData | undefined,
  fallbackTabName = 'Sheet1'
): WorkbookDiffResult {
  const nextTabs = nextWorkbook?.tabs || [];
  const prevTabs = prevWorkbook?.tabs || [];
  const activeTab =
    nextTabs.find((t) => t.id === nextWorkbook?.activeTabId) || nextTabs[0];
  const primaryTabName = activeTab?.name || fallbackTabName;

  const allDiffs: SheetCellDiff[] = [];

  for (const nextTab of nextTabs) {
    const prevTab =
      prevTabs.find((t) => t.id === nextTab.id) ||
      prevTabs.find((t) => t.name === nextTab.name);
    const prevCells = prevTab?.cells || {};
    const nextCells = nextTab.cells || {};

    const keySet = new Set([...Object.keys(prevCells), ...Object.keys(nextCells)]);
    const sortedKeys = Array.from(keySet).sort((a, b) => {
      const [ar, ac] = a.split(',').map(Number);
      const [br, bc] = b.split(',').map(Number);
      if (ar !== br) return ar - br;
      return ac - bc;
    });

    for (const key of sortedKeys) {
      const oldRaw = prevCells[key] ?? '';
      const newRaw = nextCells[key] ?? '';
      if (oldRaw === newRaw) continue;

      allDiffs.push({
        cellRef: keyToA1Ref(key),
        tabName: nextTab.name,
        oldValue: sanitizeShortText(oldRaw, 120),
        newValue: sanitizeShortText(newRaw, 120),
      });
    }
  }

  const totalChanges = allDiffs.length;
  const changedCells = allDiffs.slice(0, 25);

  if (totalChanges === 0) {
    return {
      totalChanges: 0,
      primaryTabName,
      changedCells: [],
      summary: `Updated "${primaryTabName}" properties`,
      details: `Workbook structure updated on tab "${primaryTabName}".`,
    };
  }

  const topRefs = changedCells
    .slice(0, 3)
    .map((d) => d.cellRef)
    .join(', ');
  const summary =
    totalChanges === 1
      ? `${changedCells[0].newValue === '' ? 'Cleared' : 'Edited'} ${changedCells[0].cellRef} in ${changedCells[0].tabName}`
      : totalChanges <= 3
        ? `Edited ${topRefs} (${totalChanges} cells)`
        : `Edited ${topRefs} (+${totalChanges - 3} more)`;

  const details = changedCells
    .slice(0, 4)
    .map((d) => {
      const fromText = d.oldValue === '' ? '(empty)' : `"${d.oldValue}"`;
      const toText = d.newValue === '' ? '(empty)' : `"${d.newValue}"`;
      return `${d.cellRef}: ${fromText} → ${toText}`;
    })
    .join(' · ');

  return {
    totalChanges,
    primaryTabName: changedCells[0]?.tabName || primaryTabName,
    changedCells,
    summary,
    details,
  };
}

/**
 * Builds the unbounded Google Sheets tab :clear endpoint URL so smaller Google Sheets
 * (e.g., < 500 rows or < 26 columns) never fail with 400 "Range exceeds grid limits".
 */
export function buildGoogleTabClearUrl(googleSheetId: string, tabName: string): string {
  const escapedTab = tabName.replace(/'/g, "''");
  const clearRange = encodeURIComponent(`'${escapedTab}'`);
  return `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(
    googleSheetId
  )}/values/${clearRange}:clear`;
}

export function buildGoogleTabUpdateUrl(googleSheetId: string, tabName: string): string {
  const escapedTab = tabName.replace(/'/g, "''");
  const range = encodeURIComponent(`'${escapedTab}'!A1`);
  return `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(
    googleSheetId
  )}/values/${range}?valueInputOption=USER_ENTERED`;
}
