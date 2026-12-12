import assert from 'node:assert/strict';
import test from 'node:test';
import {
  buildGoogleTabClearUrl,
  buildGoogleTabUpdateUrl,
  colIndexToA1Letter,
  diffWorkbookCells,
  keyToA1Ref,
} from './sheetHistory.ts';
import type { WorkbookData } from '../src/types/index.ts';

function makeWorkbook(cells: Record<string, string>, tabName = 'Leads'): WorkbookData {
  return {
    activeTabId: 'tab_1',
    tabs: [
      {
        id: 'tab_1',
        name: tabName,
        rowCount: 60,
        colCount: 26,
        cells,
        cachedValues: {},
        styles: {},
        colWidths: {},
        rowHeights: {},
        hiddenRows: [],
        hiddenCols: [],
        frozenRows: 1,
        frozenCols: 0,
        merges: [],
        conditionalRules: [],
        filters: {},
      },
    ],
  };
}

test('colIndexToA1Letter and keyToA1Ref convert grid indices to A1 notation', () => {
  assert.equal(colIndexToA1Letter(0), 'A');
  assert.equal(colIndexToA1Letter(25), 'Z');
  assert.equal(colIndexToA1Letter(26), 'AA');
  assert.equal(keyToA1Ref('0,0'), 'A1');
  assert.equal(keyToA1Ref('4,2'), 'C5');
});

test('buildGoogleTabClearUrl uses unbounded sheet tab range to avoid Google grid-limit errors', () => {
  const clearUrl = buildGoogleTabClearUrl('sheet_abc123', "Sales '26");
  assert.equal(
    clearUrl,
    "https://sheets.googleapis.com/v4/spreadsheets/sheet_abc123/values/'Sales%20''26':clear"
  );
  // Confirm no fixed !A1:Z500 range is appended
  assert.equal(clearUrl.includes('Z500'), false);

  const putUrl = buildGoogleTabUpdateUrl('sheet_abc123', 'Sales');
  assert.equal(
    putUrl,
    'https://sheets.googleapis.com/v4/spreadsheets/sheet_abc123/values/\'Sales\'!A1?valueInputOption=USER_ENTERED'
  );
});

test('diffWorkbookCells summarizes single, multiple, and cleared cell edits cleanly', () => {
  const prev = makeWorkbook({ '0,0': 'Client', '1,0': 'Acme', '1,1': '1000' });
  const next = makeWorkbook({ '0,0': 'Client', '1,0': 'Acme Corp', '1,2': 'Warm' });

  const diff = diffWorkbookCells(prev, next);
  assert.equal(diff.totalChanges, 3);
  assert.equal(diff.primaryTabName, 'Leads');
  assert.deepEqual(diff.changedCells, [
    { cellRef: 'A2', tabName: 'Leads', oldValue: 'Acme', newValue: 'Acme Corp' },
    { cellRef: 'B2', tabName: 'Leads', oldValue: '1000', newValue: '' },
    { cellRef: 'C2', tabName: 'Leads', oldValue: '', newValue: 'Warm' },
  ]);
  assert.equal(diff.summary, 'Edited A2, B2, C2 (3 cells)');
  assert.ok(diff.details.includes('A2: "Acme" → "Acme Corp"'));
  assert.ok(diff.details.includes('B2: "1000" → (empty)'));
});
