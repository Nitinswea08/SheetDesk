import type { ConditionalFormatRule } from '../types/index.ts';
import type { EvaluatedCellResult } from './formulaEngine.ts';
import { parseRangeRef } from './sheetUrl.ts';

export interface ResolvedConditionalStyle {
  textColor?: string;
  backgroundColor?: string;
  bold?: boolean;
  italic?: boolean;
  dataBarPercent?: number;
  dataBarColor?: string;
}

function toNumeric(val: string | number | boolean | null | undefined): number | null {
  if (typeof val === 'number' && Number.isFinite(val)) return val;
  if (typeof val === 'string') {
    const cleaned = val.trim().replace(/[$,%\s,]/g, '');
    if (cleaned === '') return null;
    const n = Number(cleaned);
    return Number.isFinite(n) ? n : null;
  }
  return null;
}

function interpolateHexColor(hexA: string, hexB: string, t: number): string {
  const clamped = Math.max(0, Math.min(1, t));
  const parse = (hex: string) => {
    const h = hex.replace('#', '');
    const full = h.length === 3 ? h.split('').map((c) => c + c).join('') : h;
    return [
      parseInt(full.slice(0, 2), 16) || 0,
      parseInt(full.slice(2, 4), 16) || 0,
      parseInt(full.slice(4, 6), 16) || 0,
    ];
  };
  const [r1, g1, b1] = parse(hexA);
  const [r2, g2, b2] = parse(hexB);
  const r = Math.round(r1 + (r2 - r1) * clamped);
  const g = Math.round(g1 + (g2 - g1) * clamped);
  const b = Math.round(b1 + (b2 - b1) * clamped);
  return `#${[r, g, b].map((x) => x.toString(16).padStart(2, '0')).join('')}`;
}

/**
 * Evaluates simple conditional formulas against a cell or row context, e.g.
 * `>100`, `=VALUE>50`, `=C>1000`, `=B="Paid"`, `=A!="Closed"`.
 */
function evaluateConditionFormula(
  formula: string,
  cellVal: string | number | boolean | null,
  row: number,
  evaluatedCells: Map<string, EvaluatedCellResult>,
  maxCol: number
): boolean {
  const expr = formula.trim().replace(/^=/, '');
  if (!expr) return false;

  // Match column letter comparison e.g. C>100, B="Active", D<=50, A!=0
  const colCmp = expr.match(/^([A-Z]{1,2})\s*(>=|<=|!=|<>|=|>|<)\s*(.+)$/i);
  if (colCmp) {
    const colLetters = colCmp[1].toUpperCase();
    let colIdx = 0;
    for (let i = 0; i < colLetters.length; i++) {
      colIdx = colIdx * 26 + (colLetters.charCodeAt(i) - 64);
    }
    colIdx -= 1;
    if (colIdx >= 0 && colIdx <= Math.max(maxCol, 50)) {
      const targetCell = evaluatedCells.get(`${row},${colIdx}`);
      const leftVal = targetCell?.value ?? '';
      return compareOperator(leftVal, colCmp[2], colCmp[3].trim());
    }
  }

  // Match self VALUE comparison e.g. VALUE>100 or >100
  const selfCmp = expr.match(/^(?:VALUE\s*)?(>=|<=|!=|<>|=|>|<)\s*(.+)$/i);
  if (selfCmp) {
    return compareOperator(cellVal, selfCmp[1], selfCmp[2].trim());
  }

  return false;
}

function compareOperator(
  left: string | number | boolean | null,
  op: string,
  rawRight: string
): boolean {
  const unquoted = rawRight.replace(/^["']|["']$/g, '');
  const leftNum = toNumeric(left);
  const rightNum = toNumeric(unquoted);

  if (leftNum !== null && rightNum !== null) {
    switch (op) {
      case '>': return leftNum > rightNum;
      case '>=': return leftNum >= rightNum;
      case '<': return leftNum < rightNum;
      case '<=': return leftNum <= rightNum;
      case '=': return leftNum === rightNum;
      case '!=':
      case '<>': return leftNum !== rightNum;
    }
  }

  const leftStr = String(left ?? '').trim().toLowerCase();
  const rightStr = unquoted.trim().toLowerCase();
  switch (op) {
    case '=': return leftStr === rightStr;
    case '!=':
    case '<>': return leftStr !== rightStr;
    case '>': return leftStr > rightStr;
    case '>=': return leftStr >= rightStr;
    case '<': return leftStr < rightStr;
    case '<=': return leftStr <= rightStr;
    default: return false;
  }
}

/**
 * Evaluates all enabled conditional formatting rules (sorted by priority ascending, so lower
 * priority number = higher precedence) across a worksheet and returns a lookup map `"r,c" -> style`.
 */
export function computeConditionalStyles(
  rules: ConditionalFormatRule[],
  evaluatedCells: Map<string, EvaluatedCellResult>,
  rowCount: number,
  colCount: number
): Map<string, ResolvedConditionalStyle> {
  const result = new Map<string, ResolvedConditionalStyle>();
  if (!rules || rules.length === 0) return result;

  // Higher priority number applied first so priority 1 wins on conflicts
  const sorted = [...rules]
    .filter((r) => r.enabled)
    .sort((a, b) => b.priority - a.priority);

  for (const rule of sorted) {
    const bounds = parseRangeRef(rule.range);
    if (!bounds) continue;

    const startRow = Math.max(0, bounds.startRow);
    const endRow = Math.min(rowCount - 1, bounds.endRow);
    const startCol = Math.max(0, bounds.startCol);
    const endCol = Math.min(colCount - 1, bounds.endCol);

    // Precompute frequency map for duplicate_values and min/max for color_scale & data_bar
    const freq = new Map<string, number>();
    let minVal = Infinity;
    let maxVal = -Infinity;

    if (
      rule.type === 'duplicate_values' ||
      rule.type === 'color_scale' ||
      rule.type === 'data_bar'
    ) {
      for (let r = startRow; r <= endRow; r++) {
        for (let c = startCol; c <= endCol; c++) {
          const cell = evaluatedCells.get(`${r},${c}`);
          const text = (cell?.displayText ?? '').trim();
          if (rule.type === 'duplicate_values' && text !== '') {
            const norm = text.toLowerCase();
            freq.set(norm, (freq.get(norm) || 0) + 1);
          }
          if (rule.type === 'color_scale' || rule.type === 'data_bar') {
            const num = toNumeric(cell?.value ?? cell?.displayText);
            if (num !== null) {
              if (num < minVal) minVal = num;
              if (num > maxVal) maxVal = num;
            }
          }
        }
      }
    }

    for (let r = startRow; r <= endRow; r++) {
      let rowMatched = false;

      for (let c = startCol; c <= endCol; c++) {
        const key = `${r},${c}`;
        const cell = evaluatedCells.get(key);
        const val = cell?.value ?? null;
        const text = (cell?.displayText ?? '').trim();
        const num = toNumeric(val ?? text);

        if (rule.type === 'color_scale') {
          if (num !== null && Number.isFinite(minVal) && Number.isFinite(maxVal)) {
            const ratio = maxVal === minVal ? 0.5 : (num - minVal) / (maxVal - minVal);
            const minColor = rule.scaleMinColor || '#fecaca';
            const midColor = rule.scaleMidColor || '#fef08a';
            const maxColor = rule.scaleMaxColor || '#bbf7d0';
            const bg =
              ratio <= 0.5
                ? interpolateHexColor(minColor, midColor, ratio * 2)
                : interpolateHexColor(midColor, maxColor, (ratio - 0.5) * 2);
            result.set(key, {
              ...result.get(key),
              backgroundColor: bg,
              textColor: '#0f172a',
            });
          }
          continue;
        }

        if (rule.type === 'data_bar') {
          if (num !== null && Number.isFinite(minVal) && Number.isFinite(maxVal)) {
            const floor = Math.min(0, minVal);
            const span = maxVal - floor;
            const pct = span <= 0 ? 100 : Math.max(4, Math.min(100, ((num - floor) / span) * 100));
            result.set(key, {
              ...result.get(key),
              dataBarPercent: Math.round(pct),
              dataBarColor: rule.barColor || 'rgba(13, 148, 136, 0.25)',
            });
          }
          continue;
        }

        const matched = matchesRule(rule, val, text, num, freq, r, evaluatedCells, colCount);
        if (matched) {
          rowMatched = true;
          if (!rule.applyToRow) {
            applyRuleStyle(result, key, rule);
          }
        }
      }

      if (rule.applyToRow && rowMatched) {
        for (let c = 0; c < colCount; c++) {
          applyRuleStyle(result, `${r},${c}`, rule);
        }
      }
    }
  }

  return result;
}

function applyRuleStyle(
  map: Map<string, ResolvedConditionalStyle>,
  key: string,
  rule: ConditionalFormatRule
): void {
  const prev = map.get(key) || {};
  map.set(key, {
    ...prev,
    textColor: rule.textColor || prev.textColor,
    backgroundColor: rule.backgroundColor || prev.backgroundColor,
    bold: rule.bold ? true : prev.bold,
    italic: rule.italic ? true : prev.italic,
  });
}

function matchesRule(
  rule: ConditionalFormatRule,
  val: string | number | boolean | null,
  text: string,
  num: number | null,
  freq: Map<string, number>,
  row: number,
  evaluatedCells: Map<string, EvaluatedCellResult>,
  colCount: number
): boolean {
  const v1 = (rule.value1 ?? '').trim();
  const v2 = (rule.value2 ?? '').trim();
  const n1 = toNumeric(v1);
  const n2 = toNumeric(v2);

  switch (rule.type) {
    case 'greater_than':
      return num !== null && n1 !== null && num > n1;
    case 'less_than':
      return num !== null && n1 !== null && num < n1;
    case 'equal_to':
      if (num !== null && n1 !== null) return num === n1;
      return text !== '' && text.toLowerCase() === v1.toLowerCase();
    case 'between': {
      if (num === null || n1 === null || n2 === null) return false;
      const lo = Math.min(n1, n2);
      const hi = Math.max(n1, n2);
      return num >= lo && num <= hi;
    }
    case 'contains_text':
      return v1 !== '' && text.toLowerCase().includes(v1.toLowerCase());
    case 'starts_with':
      return v1 !== '' && text.toLowerCase().startsWith(v1.toLowerCase());
    case 'duplicate_values':
      return text !== '' && (freq.get(text.toLowerCase()) || 0) > 1;
    case 'is_blank':
      return text === '';
    case 'is_not_blank':
      return text !== '';
    case 'formula':
      return evaluateConditionFormula(rule.formula || v1, val, row, evaluatedCells, colCount);
    default:
      return false;
  }
}
