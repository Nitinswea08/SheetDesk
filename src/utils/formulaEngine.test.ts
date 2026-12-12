import test from 'node:test';
import assert from 'node:assert/strict';
import type { WorksheetData } from '../types/index';
import {
  evaluateWorkbookTabs,
  detectUnsupportedGoogleFunction,
  shiftFormulaReferences,
} from './formulaEngine';

function makeTab(cells: Record<string, string>, cachedValues: Record<string, string> = {}): WorksheetData {
  return {
    id: 'tab_1',
    name: 'Sheet1',
    rowCount: 20,
    colCount: 10,
    cells,
    cachedValues,
    styles: {},
    colWidths: {},
    rowHeights: {},
    hiddenRows: [],
    hiddenCols: [],
    frozenRows: 0,
    frozenCols: 0,
    merges: [],
    conditionalRules: [],
    filters: {},
  };
}

test('HyperFormula evaluates SUM, AVERAGE, MIN, MAX, COUNT, COUNTA, IF, AND, OR, CONCAT, ROUND, TODAY, and absolute refs', () => {
  const tab = makeTab({
    '0,0': '10',
    '1,0': '20',
    '2,0': '30',
    '3,0': 'Label',
    '0,1': '=SUM(A1:A3)',
    '1,1': '=AVERAGE(A1:A3)',
    '2,1': '=MIN(A1:A3)',
    '3,1': '=MAX(A1:A3)',
    '4,1': '=COUNT(A1:A4)',
    '5,1': '=COUNTA(A1:A4)',
    '6,1': '=IF(AND(A1>5, OR(A2=20, A3=99)), "Pass", "Fail")',
    '7,1': '=CONCAT("Total: ", B1)',
    '8,1': '=ROUND(3.14159, 2)',
    '9,1': '=TODAY()',
    '10,1': '=$A$1 + A2',
  });

  const evaluated = evaluateWorkbookTabs([tab]).get('tab_1')!;
  assert.equal(evaluated.get('0,1')?.value, 60);
  assert.equal(evaluated.get('1,1')?.value, 20);
  assert.equal(evaluated.get('2,1')?.value, 10);
  assert.equal(evaluated.get('3,1')?.value, 30);
  assert.equal(evaluated.get('4,1')?.value, 3);
  assert.equal(evaluated.get('5,1')?.value, 4);
  assert.equal(evaluated.get('6,1')?.value, 'Pass');
  assert.equal(evaluated.get('7,1')?.value, 'Total: 60');
  assert.equal(evaluated.get('8,1')?.value, 3.14);
  assert.equal(typeof evaluated.get('9,1')?.value, 'number');
  assert.equal(evaluated.get('10,1')?.value, 30);
});

test('Unsupported Google Sheets formulas are preserved safely with a warning and cached value', () => {
  assert.equal(detectUnsupportedGoogleFunction('=IMPORTRANGE("abc","Sheet1!A1:B5")'), 'IMPORTRANGE');
  assert.equal(detectUnsupportedGoogleFunction('=SUM(A1:A5)'), null);

  const tab = makeTab(
    {
      '0,0': '=GOOGLEFINANCE("NASDAQ:GOOG", "price")',
      '0,1': '=A1 * 2',
    },
    { '0,0': '185.5' }
  );

  const evaluated = evaluateWorkbookTabs([tab]).get('tab_1')!;
  const cell = evaluated.get('0,0')!;
  assert.equal(cell.raw, '=GOOGLEFINANCE("NASDAQ:GOOG", "price")');
  assert.equal(cell.unsupportedFormula, true);
  assert.equal(cell.displayText, '185.5');
  assert.ok(cell.warning && cell.warning.includes('GOOGLEFINANCE'));
  assert.equal(evaluated.get('0,1')?.value, 371);
});

test('shiftFormulaReferences shifts relative references and locks absolute references', () => {
  assert.equal(shiftFormulaReferences('=SUM(A1:$B$2) + $C1 + D$4', 2, 1), '=SUM(B3:$B$2) + $C3 + E$4');
});
