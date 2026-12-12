import test from 'node:test';
import assert from 'node:assert/strict';
import {
  colIndexToLetter,
  letterToColIndex,
  formatCellAddress,
  parseCellRef,
  parseRangeRef,
  extractGoogleSheetIdClient,
  formatDisplayValue,
} from './sheetUrl';

test('column index <-> letter conversions work for single and double letters', () => {
  assert.equal(colIndexToLetter(0), 'A');
  assert.equal(colIndexToLetter(25), 'Z');
  assert.equal(colIndexToLetter(26), 'AA');
  assert.equal(letterToColIndex('A'), 0);
  assert.equal(letterToColIndex('Z'), 25);
  assert.equal(letterToColIndex('AA'), 26);
  assert.equal(formatCellAddress(4, 2), 'C5');
});

test('parseCellRef and parseRangeRef handle absolute and relative addresses', () => {
  assert.deepEqual(parseCellRef('$B$12'), { row: 11, col: 1 });
  assert.deepEqual(parseRangeRef('C5:A1'), { startRow: 0, startCol: 0, endRow: 4, endCol: 2 });
  assert.equal(parseCellRef('INVALID'), null);
});

test('extractGoogleSheetIdClient validates official URLs and blocks SSRF/unsafe schemes', () => {
  const valid = extractGoogleSheetIdClient(
    'https://docs.google.com/spreadsheets/d/1BxiMVs0XRA5nFMdKvBdBZjgmUUqptlbs74OgvE2upms/edit#gid=0'
  );
  assert.equal(valid.valid, true);
  assert.equal(valid.spreadsheetId, '1BxiMVs0XRA5nFMdKvBdBZjgmUUqptlbs74OgvE2upms');

  assert.equal(extractGoogleSheetIdClient('http://localhost:3000/spreadsheets/d/12345678901234567').valid, false);
  assert.equal(extractGoogleSheetIdClient('https://evil.example.com/spreadsheets/d/12345678901234567').valid, false);
  assert.equal(extractGoogleSheetIdClient('javascript:alert(1)').valid, false);
});

test('formatDisplayValue handles currency, percent, number, and decimals', () => {
  assert.equal(formatDisplayValue(1250.5, { numberFormat: 'currency', decimals: 2 }), '$1,250.50');
  assert.equal(formatDisplayValue(0.245, { numberFormat: 'percent', decimals: 1 }), '24.5%');
  assert.equal(formatDisplayValue(4200, { numberFormat: 'number', decimals: 0 }), '4,200');
});
