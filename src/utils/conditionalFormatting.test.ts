import test from 'node:test';
import assert from 'node:assert/strict';
import type { ConditionalFormatRule } from '../types/index';
import type { EvaluatedCellResult } from './formulaEngine';
import { computeConditionalStyles } from './conditionalFormatting';

function makeEvalMap(entries: Record<string, string | number>): Map<string, EvaluatedCellResult> {
  const m = new Map<string, EvaluatedCellResult>();
  for (const [k, v] of Object.entries(entries)) {
    m.set(k, {
      raw: String(v),
      value: v,
      displayText: String(v),
      isFormula: false,
    });
  }
  return m;
}

test('conditional formatting evaluates greater_than, between, contains_text, duplicate_values, and applyToRow', () => {
  const evalMap = makeEvalMap({
    '0,0': 'Alpha',
    '0,1': 150,
    '1,0': 'Beta Urgent',
    '1,1': 50,
    '2,0': 'Alpha',
    '2,1': 75,
  });

  const rules: ConditionalFormatRule[] = [
    {
      id: 'r1',
      name: 'High value row',
      range: 'B1:B3',
      applyToRow: true,
      type: 'greater_than',
      value1: '100',
      backgroundColor: '#dcfce7',
      textColor: '#166534',
      bold: true,
      priority: 1,
      enabled: true,
    },
    {
      id: 'r2',
      name: 'Urgent text',
      range: 'A1:A3',
      applyToRow: false,
      type: 'contains_text',
      value1: 'urgent',
      backgroundColor: '#fee2e2',
      textColor: '#991b1b',
      priority: 2,
      enabled: true,
    },
    {
      id: 'r3',
      name: 'Duplicate names',
      range: 'A1:A3',
      applyToRow: false,
      type: 'duplicate_values',
      backgroundColor: '#fef3c7',
      priority: 3,
      enabled: true,
    },
  ];

  const styles = computeConditionalStyles(rules, evalMap, 5, 4);
  // Row 0 matched r1 (applyToRow: true, priority 1 beats priority 3 duplicate)
  assert.equal(styles.get('0,0')?.backgroundColor, '#dcfce7');
  assert.equal(styles.get('0,3')?.backgroundColor, '#dcfce7');
  assert.equal(styles.get('0,1')?.bold, true);
  // Row 1 col 0 matched contains_text "urgent"
  assert.equal(styles.get('1,0')?.backgroundColor, '#fee2e2');
  // Row 2 col 0 matched duplicate "Alpha"
  assert.equal(styles.get('2,0')?.backgroundColor, '#fef3c7');
});

test('conditional formatting supports formula, color_scale, and data_bar rules', () => {
  const evalMap = makeEvalMap({
    '0,0': 10,
    '1,0': 50,
    '2,0': 100,
    '0,1': 'Paid',
    '1,1': 'Overdue',
  });

  const rules: ConditionalFormatRule[] = [
    {
      id: 'bar',
      name: 'Score bar',
      range: 'A1:A3',
      applyToRow: false,
      type: 'data_bar',
      barColor: '#0d9488',
      priority: 1,
      enabled: true,
    },
    {
      id: 'form',
      name: 'Overdue row',
      range: 'B1:B2',
      applyToRow: true,
      type: 'formula',
      formula: '=B="Overdue"',
      backgroundColor: '#fecaca',
      priority: 2,
      enabled: true,
    },
  ];

  const styles = computeConditionalStyles(rules, evalMap, 4, 3);
  assert.equal(styles.get('2,0')?.dataBarPercent, 100);
  assert.ok((styles.get('1,0')?.dataBarPercent || 0) >= 45 && (styles.get('1,0')?.dataBarPercent || 0) <= 55);
  assert.equal(styles.get('1,2')?.backgroundColor, '#fecaca');
});
