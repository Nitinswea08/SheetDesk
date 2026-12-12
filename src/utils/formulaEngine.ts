import type { WorksheetData } from '../types/index.ts';
import { colIndexToLetter, letterToColIndex, parseCellRef } from './sheetUrl.ts';

/**
 * Google Sheets-specific functions that cannot be evaluated locally without Google's servers.
 * We detect and preserve them intact with a clear warning instead of corrupting values.
 */
const GOOGLE_SHEETS_ONLY_FUNCTIONS = new Set([
  'IMPORTRANGE',
  'GOOGLEFINANCE',
  'GOOGLETRANSLATE',
  'QUERY',
  'SPARKLINE',
  'ARRAYFORMULA',
  'IMAGE',
  'IMPORTHTML',
  'IMPORTXML',
  'IMPORTDATA',
  'IMPORTFEED',
  'DETECTLANGUAGE',
  'FLATTEN',
  'TOCOL',
  'TOROW',
  'UNIQUE',
  'SORT',
  'FILTER',
  'REGEXMATCH',
  'REGEXEXTRACT',
  'REGEXREPLACE',
]);

export type CellScalar = string | number | boolean | null;

export interface EvaluatedCellResult {
  raw: string;
  value: CellScalar;
  displayText: string;
  isFormula: boolean;
  unsupportedFormula?: boolean;
  warning?: string;
  error?: string;
}

class FormulaEvalError extends Error {
  code: string;
  unsupportedFn?: string;
  constructor(code: string, message?: string, unsupportedFn?: string) {
    super(message || code);
    this.code = code;
    this.unsupportedFn = unsupportedFn;
  }
}

export function detectUnsupportedGoogleFunction(formula: string): string | null {
  if (!formula || !formula.startsWith('=')) return null;
  const regex = /\b([A-Z][A-Z0-9_.]+)\s*\(/gi;
  let match: RegExpExecArray | null;
  while ((match = regex.exec(formula)) !== null) {
    const fnName = match[1].toUpperCase();
    if (GOOGLE_SHEETS_ONLY_FUNCTIONS.has(fnName)) {
      return fnName;
    }
  }
  return null;
}

type TokenType =
  | 'NUMBER'
  | 'STRING'
  | 'IDENT'
  | 'CELL'
  | 'OP'
  | 'LPAREN'
  | 'RPAREN'
  | 'COMMA'
  | 'COLON'
  | 'BANG'
  | 'PERCENT'
  | 'EOF';

interface Token {
  type: TokenType;
  value: string;
}

function tokenize(expr: string): Token[] {
  const tokens: Token[] = [];
  let i = 0;
  const len = expr.length;

  while (i < len) {
    const ch = expr[i];
    if (/\s/.test(ch)) {
      i++;
      continue;
    }
    if (ch === '"') {
      let str = '';
      i++;
      while (i < len) {
        if (expr[i] === '"' && expr[i + 1] === '"') {
          str += '"';
          i += 2;
        } else if (expr[i] === '"') {
          i++;
          break;
        } else {
          str += expr[i++];
        }
      }
      tokens.push({ type: 'STRING', value: str });
      continue;
    }
    if (ch === "'") {
      // Quoted sheet name e.g. 'Q1 Sales'!A1
      let str = '';
      i++;
      while (i < len) {
        if (expr[i] === "'" && expr[i + 1] === "'") {
          str += "'";
          i += 2;
        } else if (expr[i] === "'") {
          i++;
          break;
        } else {
          str += expr[i++];
        }
      }
      tokens.push({ type: 'IDENT', value: str });
      continue;
    }
    if (/\d/.test(ch) || (ch === '.' && i + 1 < len && /\d/.test(expr[i + 1]))) {
      let num = '';
      while (i < len && /[\d.]/.test(expr[i])) num += expr[i++];
      if (i < len && (expr[i] === 'e' || expr[i] === 'E')) {
        num += expr[i++];
        if (i < len && (expr[i] === '+' || expr[i] === '-')) num += expr[i++];
        while (i < len && /\d/.test(expr[i])) num += expr[i++];
      }
      tokens.push({ type: 'NUMBER', value: num });
      continue;
    }
    const two = expr.slice(i, i + 2);
    if (two === '>=' || two === '<=' || two === '<>' || two === '!=') {
      tokens.push({ type: 'OP', value: two });
      i += 2;
      continue;
    }
    if ('+-*/^=&<>'.includes(ch)) {
      tokens.push({ type: 'OP', value: ch });
      i++;
      continue;
    }
    if (ch === '(') { tokens.push({ type: 'LPAREN', value: ch }); i++; continue; }
    if (ch === ')') { tokens.push({ type: 'RPAREN', value: ch }); i++; continue; }
    if (ch === ',' || ch === ';') { tokens.push({ type: 'COMMA', value: ',' }); i++; continue; }
    if (ch === ':') { tokens.push({ type: 'COLON', value: ch }); i++; continue; }
    if (ch === '!') { tokens.push({ type: 'BANG', value: ch }); i++; continue; }
    if (ch === '%') { tokens.push({ type: 'PERCENT', value: ch }); i++; continue; }

    if (/[A-Za-z_$]/.test(ch)) {
      let ident = '';
      while (i < len && /[A-Za-z0-9_$.]/.test(expr[i])) ident += expr[i++];
      // Distinguish cell refs ($A$1, B12) from function/boolean/sheet names
      const nextNonSpace = expr.slice(i).trimStart()[0];
      if (nextNonSpace !== '(' && nextNonSpace !== '!' && /^\$?[A-Za-z]{1,3}\$?\d{1,6}$/.test(ident)) {
        tokens.push({ type: 'CELL', value: ident });
      } else {
        tokens.push({ type: 'IDENT', value: ident });
      }
      continue;
    }

    throw new FormulaEvalError('#ERROR!', `Unexpected character "${ch}"`);
  }

  tokens.push({ type: 'EOF', value: '' });
  return tokens;
}

interface RangeArg {
  kind: 'range';
  sheetName: string;
  startRow: number;
  startCol: number;
  endRow: number;
  endCol: number;
}

type EvalArg = CellScalar | RangeArg;

function isRangeArg(x: EvalArg): x is RangeArg {
  return typeof x === 'object' && x !== null && 'kind' in x && x.kind === 'range';
}

function toNum(v: CellScalar): number {
  if (typeof v === 'number') return v;
  if (typeof v === 'boolean') return v ? 1 : 0;
  if (v === null || v === '') return 0;
  const n = Number(String(v).replace(/[$,\s]/g, ''));
  if (!Number.isFinite(n)) throw new FormulaEvalError('#VALUE!');
  return n;
}

function toBool(v: CellScalar): boolean {
  if (typeof v === 'boolean') return v;
  if (typeof v === 'number') return v !== 0;
  if (typeof v === 'string') {
    const up = v.trim().toUpperCase();
    if (up === 'TRUE') return true;
    if (up === 'FALSE' || up === '') return false;
  }
  return Boolean(v);
}

function toStr(v: CellScalar): string {
  if (v === null || v === undefined) return '';
  if (typeof v === 'boolean') return v ? 'TRUE' : 'FALSE';
  return String(v);
}

function excelSerialToday(): number {
  const now = new Date();
  const utcToday = Date.UTC(now.getFullYear(), now.getMonth(), now.getDate());
  const epoch = Date.UTC(1899, 11, 30);
  return Math.floor((utcToday - epoch) / 86400000);
}

function parseRawScalar(raw: string): CellScalar {
  const trimmed = raw.trim();
  if (trimmed === '') return null;
  if (/^[-+]?\d*(\.\d+)?$/.test(trimmed) && trimmed !== '.' && trimmed !== '-' && trimmed !== '+') {
    return Number(trimmed);
  }
  if (/^[-+]?\d+(\.\d+)?%$/.test(trimmed)) {
    return Number(trimmed.slice(0, -1)) / 100;
  }
  if (trimmed.toUpperCase() === 'TRUE') return true;
  if (trimmed.toUpperCase() === 'FALSE') return false;
  return raw;
}

function matchesCriteria(value: CellScalar, criteriaRaw: CellScalar): boolean {
  const crit = toStr(criteriaRaw).trim();
  const m = crit.match(/^(>=|<=|<>|!=|=|>|<)\s*(.+)$/);
  if (m) {
    const op = m[1];
    const rhs = m[2].trim();
    const ln = typeof value === 'number' ? value : Number(String(value ?? ''));
    const rn = Number(rhs);
    if (value !== null && value !== '' && Number.isFinite(ln) && Number.isFinite(rn)) {
      if (op === '>') return ln > rn;
      if (op === '>=') return ln >= rn;
      if (op === '<') return ln < rn;
      if (op === '<=') return ln <= rn;
      if (op === '=') return ln === rn;
      return ln !== rn;
    }
    const ls = toStr(value).toLowerCase();
    const rs = rhs.toLowerCase();
    if (op === '=') return ls === rs;
    if (op === '<>' || op === '!=') return ls !== rs;
    if (op === '>') return ls > rs;
    if (op === '>=') return ls >= rs;
    if (op === '<') return ls < rs;
    return ls <= rs;
  }
  if (typeof value === 'number' && Number.isFinite(Number(crit)) && crit !== '') {
    return value === Number(crit);
  }
  return toStr(value).toLowerCase() === crit.toLowerCase();
}

/**
 * Evaluates all worksheets in a workbook using a fast recursive-descent Excel/Sheets
 * formula evaluator with cycle detection, cross-sheet references, and safe preservation
 * of unsupported Google Sheets functions.
 */
export function evaluateWorkbookTabs(
  tabs: WorksheetData[]
): Map<string, Map<string, EvaluatedCellResult>> {
  const tabByName = new Map<string, WorksheetData>();
  for (const tab of tabs) {
    tabByName.set(tab.name.toLowerCase(), tab);
  }

  const memo = new Map<string, EvaluatedCellResult>();
  const visiting = new Set<string>();

  const evalCell = (tab: WorksheetData, row: number, col: number): EvaluatedCellResult => {
    const key = `${row},${col}`;
    const memoKey = `${tab.id}!${key}`;
    const existing = memo.get(memoKey);
    if (existing) return existing;

    const raw = tab.cells[key];
    if (raw === undefined || raw === '') {
      const empty: EvaluatedCellResult = { raw: '', value: null, displayText: '', isFormula: false };
      memo.set(memoKey, empty);
      return empty;
    }

    if (!raw.startsWith('=')) {
      const val = parseRawScalar(raw);
      const res: EvaluatedCellResult = {
        raw,
        value: val,
        displayText: typeof val === 'boolean' ? (val ? 'TRUE' : 'FALSE') : raw,
        isFormula: false,
      };
      memo.set(memoKey, res);
      return res;
    }

    const unsupportedFn = detectUnsupportedGoogleFunction(raw);
    if (unsupportedFn) {
      const cached = tab.cachedValues?.[key];
      const val = cached !== undefined && cached !== '' ? parseRawScalar(cached) : null;
      const res: EvaluatedCellResult = {
        raw,
        value: val,
        displayText: cached ?? raw,
        isFormula: true,
        unsupportedFormula: true,
        warning: `${unsupportedFn}() is evaluated by Google Sheets. Original formula preserved safely.`,
      };
      memo.set(memoKey, res);
      return res;
    }

    if (visiting.has(memoKey)) {
      return {
        raw,
        value: '#REF!',
        displayText: '#REF!',
        isFormula: true,
        error: 'Circular reference detected',
      };
    }

    visiting.add(memoKey);
    try {
      const tokens = tokenize(raw.slice(1));
      const evaluated = parseAndEval(tokens, tab);
      const scalar: CellScalar = isRangeArg(evaluated)
        ? evalCell(tabByName.get(evaluated.sheetName.toLowerCase()) || tab, evaluated.startRow, evaluated.startCol).value
        : evaluated;

      let displayText = '';
      if (typeof scalar === 'number') {
        displayText = Number.isInteger(scalar) ? String(scalar) : String(Number(scalar.toFixed(10)));
      } else if (typeof scalar === 'boolean') {
        displayText = scalar ? 'TRUE' : 'FALSE';
      } else if (scalar !== null) {
        displayText = String(scalar);
      }

      const res: EvaluatedCellResult = {
        raw,
        value: scalar,
        displayText,
        isFormula: true,
      };
      memo.set(memoKey, res);
      return res;
    } catch (err) {
      if (err instanceof FormulaEvalError) {
        if (err.unsupportedFn) {
          const cached = tab.cachedValues?.[key];
          const res: EvaluatedCellResult = {
            raw,
            value: cached !== undefined ? parseRawScalar(cached) : err.code,
            displayText: cached ?? err.code,
            isFormula: true,
            unsupportedFormula: true,
            warning: `${err.unsupportedFn}() is not supported locally. Original formula preserved safely.`,
            error: err.code,
          };
          memo.set(memoKey, res);
          return res;
        }
        const res: EvaluatedCellResult = {
          raw,
          value: err.code,
          displayText: err.code,
          isFormula: true,
          error: err.message,
        };
        memo.set(memoKey, res);
        return res;
      }
      const res: EvaluatedCellResult = {
        raw,
        value: '#ERROR!',
        displayText: '#ERROR!',
        isFormula: true,
        error: err instanceof Error ? err.message : 'Formula error',
      };
      memo.set(memoKey, res);
      return res;
    } finally {
      visiting.delete(memoKey);
    }
  };

  const flattenRange = (arg: EvalArg, currentTab: WorksheetData): CellScalar[] => {
    if (!isRangeArg(arg)) return [arg];
    const targetTab = tabByName.get(arg.sheetName.toLowerCase()) || currentTab;
    const values: CellScalar[] = [];
    for (let r = arg.startRow; r <= arg.endRow; r++) {
      for (let c = arg.startCol; c <= arg.endCol; c++) {
        values.push(evalCell(targetTab, r, c).value);
      }
    }
    return values;
  };

  const collectNumbers = (args: EvalArg[], currentTab: WorksheetData): number[] => {
    const nums: number[] = [];
    for (const arg of args) {
      if (isRangeArg(arg)) {
        for (const v of flattenRange(arg, currentTab)) {
          if (typeof v === 'number' && Number.isFinite(v)) nums.push(v);
        }
      } else if (typeof arg === 'number' && Number.isFinite(arg)) {
        nums.push(arg);
      } else if (typeof arg === 'string' && arg.trim() !== '' && Number.isFinite(Number(arg))) {
        nums.push(Number(arg));
      } else if (typeof arg === 'boolean') {
        nums.push(arg ? 1 : 0);
      }
    }
    return nums;
  };

  const invokeFunction = (fn: string, rawArgs: EvalArg[], currentTab: WorksheetData): CellScalar => {
    const name = fn.toUpperCase();
    const scalarAt = (idx: number): CellScalar => {
      const a = rawArgs[idx];
      if (a === undefined) return null;
      if (isRangeArg(a)) return flattenRange(a, currentTab)[0] ?? null;
      return a;
    };

    switch (name) {
      case 'SUM': {
        return collectNumbers(rawArgs, currentTab).reduce((s, n) => s + n, 0);
      }
      case 'AVERAGE':
      case 'AVG': {
        const nums = collectNumbers(rawArgs, currentTab);
        if (nums.length === 0) throw new FormulaEvalError('#DIV/0!');
        return nums.reduce((s, n) => s + n, 0) / nums.length;
      }
      case 'MIN': {
        const nums = collectNumbers(rawArgs, currentTab);
        return nums.length === 0 ? 0 : Math.min(...nums);
      }
      case 'MAX': {
        const nums = collectNumbers(rawArgs, currentTab);
        return nums.length === 0 ? 0 : Math.max(...nums);
      }
      case 'MEDIAN': {
        const nums = collectNumbers(rawArgs, currentTab).sort((a, b) => a - b);
        if (nums.length === 0) return 0;
        const mid = Math.floor(nums.length / 2);
        return nums.length % 2 === 0 ? (nums[mid - 1] + nums[mid]) / 2 : nums[mid];
      }
      case 'PRODUCT': {
        const nums = collectNumbers(rawArgs, currentTab);
        return nums.length === 0 ? 0 : nums.reduce((p, n) => p * n, 1);
      }
      case 'COUNT': {
        return collectNumbers(rawArgs, currentTab).length;
      }
      case 'COUNTA': {
        let count = 0;
        for (const a of rawArgs) {
          for (const v of flattenRange(a, currentTab)) {
            if (v !== null && v !== '') count++;
          }
        }
        return count;
      }
      case 'COUNTBLANK': {
        let count = 0;
        for (const a of rawArgs) {
          for (const v of flattenRange(a, currentTab)) {
            if (v === null || v === '') count++;
          }
        }
        return count;
      }
      case 'COUNTIF': {
        if (rawArgs.length < 2) throw new FormulaEvalError('#VALUE!');
        const rangeVals = flattenRange(rawArgs[0], currentTab);
        const crit = scalarAt(1);
        return rangeVals.filter((v) => matchesCriteria(v, crit)).length;
      }
      case 'SUMIF': {
        if (rawArgs.length < 2) throw new FormulaEvalError('#VALUE!');
        const rangeVals = flattenRange(rawArgs[0], currentTab);
        const crit = scalarAt(1);
        const sumVals = rawArgs[2] ? flattenRange(rawArgs[2], currentTab) : rangeVals;
        let total = 0;
        for (let i = 0; i < rangeVals.length; i++) {
          if (matchesCriteria(rangeVals[i], crit)) {
            const v = sumVals[i];
            if (typeof v === 'number' && Number.isFinite(v)) total += v;
          }
        }
        return total;
      }
      case 'AVERAGEIF': {
        if (rawArgs.length < 2) throw new FormulaEvalError('#VALUE!');
        const rangeVals = flattenRange(rawArgs[0], currentTab);
        const crit = scalarAt(1);
        const avgVals = rawArgs[2] ? flattenRange(rawArgs[2], currentTab) : rangeVals;
        let total = 0;
        let count = 0;
        for (let i = 0; i < rangeVals.length; i++) {
          if (matchesCriteria(rangeVals[i], crit)) {
            const v = avgVals[i];
            if (typeof v === 'number' && Number.isFinite(v)) {
              total += v;
              count++;
            }
          }
        }
        if (count === 0) throw new FormulaEvalError('#DIV/0!');
        return total / count;
      }
      case 'IF': {
        const cond = toBool(scalarAt(0));
        return cond ? (rawArgs.length >= 2 ? scalarAt(1) : true) : rawArgs.length >= 3 ? scalarAt(2) : false;
      }
      case 'IFS': {
        for (let i = 0; i < rawArgs.length - 1; i += 2) {
          if (toBool(scalarAt(i))) return scalarAt(i + 1);
        }
        throw new FormulaEvalError('#N/A');
      }
      case 'AND': {
        const vals = rawArgs.flatMap((a) => flattenRange(a, currentTab)).filter((v) => v !== null && v !== '');
        if (vals.length === 0) throw new FormulaEvalError('#VALUE!');
        return vals.every((v) => toBool(v));
      }
      case 'OR': {
        const vals = rawArgs.flatMap((a) => flattenRange(a, currentTab)).filter((v) => v !== null && v !== '');
        if (vals.length === 0) throw new FormulaEvalError('#VALUE!');
        return vals.some((v) => toBool(v));
      }
      case 'NOT':
        return !toBool(scalarAt(0));
      case 'CONCAT':
      case 'CONCATENATE': {
        return rawArgs.flatMap((a) => flattenRange(a, currentTab)).map(toStr).join('');
      }
      case 'TEXTJOIN': {
        const delim = toStr(scalarAt(0));
        const ignoreEmpty = toBool(scalarAt(1));
        const items = rawArgs
          .slice(2)
          .flatMap((a) => flattenRange(a, currentTab))
          .map(toStr)
          .filter((s) => (!ignoreEmpty ? true : s !== ''));
        return items.join(delim);
      }
      case 'LEFT': {
        const s = toStr(scalarAt(0));
        const n = rawArgs.length >= 2 ? toNum(scalarAt(1)) : 1;
        return s.slice(0, Math.max(0, Math.floor(n)));
      }
      case 'RIGHT': {
        const s = toStr(scalarAt(0));
        const n = rawArgs.length >= 2 ? toNum(scalarAt(1)) : 1;
        return n <= 0 ? '' : s.slice(-Math.floor(n));
      }
      case 'MID': {
        const s = toStr(scalarAt(0));
        const start = Math.max(1, Math.floor(toNum(scalarAt(1))));
        const count = Math.max(0, Math.floor(toNum(scalarAt(2))));
        return s.slice(start - 1, start - 1 + count);
      }
      case 'LEN':
        return toStr(scalarAt(0)).length;
      case 'UPPER':
        return toStr(scalarAt(0)).toUpperCase();
      case 'LOWER':
        return toStr(scalarAt(0)).toLowerCase();
      case 'TRIM':
        return toStr(scalarAt(0)).trim().replace(/\s+/g, ' ');
      case 'ROUND': {
        const n = toNum(scalarAt(0));
        const digits = rawArgs.length >= 2 ? Math.floor(toNum(scalarAt(1))) : 0;
        const factor = Math.pow(10, digits);
        return Math.round((n + Number.EPSILON) * factor) / factor;
      }
      case 'ROUNDUP': {
        const n = toNum(scalarAt(0));
        const digits = rawArgs.length >= 2 ? Math.floor(toNum(scalarAt(1))) : 0;
        const factor = Math.pow(10, digits);
        return (n >= 0 ? Math.ceil(n * factor) : Math.floor(n * factor)) / factor;
      }
      case 'ROUNDDOWN': {
        const n = toNum(scalarAt(0));
        const digits = rawArgs.length >= 2 ? Math.floor(toNum(scalarAt(1))) : 0;
        const factor = Math.pow(10, digits);
        return Math.trunc(n * factor) / factor;
      }
      case 'ABS':
        return Math.abs(toNum(scalarAt(0)));
      case 'SQRT': {
        const n = toNum(scalarAt(0));
        if (n < 0) throw new FormulaEvalError('#NUM!');
        return Math.sqrt(n);
      }
      case 'POWER':
        return Math.pow(toNum(scalarAt(0)), toNum(scalarAt(1)));
      case 'MOD': {
        const div = toNum(scalarAt(1));
        if (div === 0) throw new FormulaEvalError('#DIV/0!');
        return toNum(scalarAt(0)) % div;
      }
      case 'FLOOR': {
        const n = toNum(scalarAt(0));
        const sig = rawArgs.length >= 2 ? toNum(scalarAt(1)) : 1;
        if (sig === 0) throw new FormulaEvalError('#DIV/0!');
        return Math.floor(n / sig) * sig;
      }
      case 'CEILING': {
        const n = toNum(scalarAt(0));
        const sig = rawArgs.length >= 2 ? toNum(scalarAt(1)) : 1;
        if (sig === 0) throw new FormulaEvalError('#DIV/0!');
        return Math.ceil(n / sig) * sig;
      }
      case 'TODAY':
        return excelSerialToday();
      case 'NOW':
        return excelSerialToday() + (Date.now() % 86400000) / 86400000;
      case 'YEAR': {
        const d = new Date(Date.UTC(1899, 11, 30) + toNum(scalarAt(0)) * 86400000);
        return d.getUTCFullYear();
      }
      case 'MONTH': {
        const d = new Date(Date.UTC(1899, 11, 30) + toNum(scalarAt(0)) * 86400000);
        return d.getUTCMonth() + 1;
      }
      case 'DAY': {
        const d = new Date(Date.UTC(1899, 11, 30) + toNum(scalarAt(0)) * 86400000);
        return d.getUTCDate();
      }
      case 'VLOOKUP': {
        if (rawArgs.length < 3 || !isRangeArg(rawArgs[1])) throw new FormulaEvalError('#VALUE!');
        const needle = scalarAt(0);
        const range = rawArgs[1];
        const colIdx = Math.floor(toNum(scalarAt(2)));
        const targetTab = tabByName.get(range.sheetName.toLowerCase()) || currentTab;
        if (colIdx < 1 || range.startCol + colIdx - 1 > range.endCol) throw new FormulaEvalError('#REF!');
        for (let r = range.startRow; r <= range.endRow; r++) {
          const keyVal = evalCell(targetTab, r, range.startCol).value;
          if (toStr(keyVal).toLowerCase() === toStr(needle).toLowerCase()) {
            return evalCell(targetTab, r, range.startCol + colIdx - 1).value;
          }
        }
        throw new FormulaEvalError('#N/A');
      }
      case 'XLOOKUP': {
        if (rawArgs.length < 3) throw new FormulaEvalError('#VALUE!');
        const needle = toStr(scalarAt(0)).toLowerCase();
        const lookupVals = flattenRange(rawArgs[1], currentTab);
        const returnVals = flattenRange(rawArgs[2], currentTab);
        for (let i = 0; i < lookupVals.length; i++) {
          if (toStr(lookupVals[i]).toLowerCase() === needle) {
            return returnVals[i] ?? '';
          }
        }
        if (rawArgs.length >= 4) return scalarAt(3);
        throw new FormulaEvalError('#N/A');
      }
      case 'INDEX': {
        if (rawArgs.length < 2 || !isRangeArg(rawArgs[0])) throw new FormulaEvalError('#VALUE!');
        const range = rawArgs[0];
        const rowNum = Math.floor(toNum(scalarAt(1)));
        const colNum = rawArgs.length >= 3 ? Math.floor(toNum(scalarAt(2))) : 1;
        const targetTab = tabByName.get(range.sheetName.toLowerCase()) || currentTab;
        const r = range.startRow + rowNum - 1;
        const c = range.startCol + colNum - 1;
        if (r < range.startRow || r > range.endRow || c < range.startCol || c > range.endCol) {
          throw new FormulaEvalError('#REF!');
        }
        return evalCell(targetTab, r, c).value;
      }
      case 'MATCH': {
        if (rawArgs.length < 2) throw new FormulaEvalError('#VALUE!');
        const needle = toStr(scalarAt(0)).toLowerCase();
        const vals = flattenRange(rawArgs[1], currentTab);
        for (let i = 0; i < vals.length; i++) {
          if (toStr(vals[i]).toLowerCase() === needle) return i + 1;
        }
        throw new FormulaEvalError('#N/A');
      }
      case 'SUMIFS': {
        if (rawArgs.length < 3 || (rawArgs.length - 1) % 2 !== 0) throw new FormulaEvalError('#VALUE!');
        const sumVals = flattenRange(rawArgs[0], currentTab);
        const pairs: Array<{ vals: CellScalar[]; crit: CellScalar }> = [];
        for (let i = 1; i < rawArgs.length; i += 2) {
          pairs.push({ vals: flattenRange(rawArgs[i], currentTab), crit: scalarAt(i + 1) });
        }
        let total = 0;
        for (let idx = 0; idx < sumVals.length; idx++) {
          if (pairs.every((p) => matchesCriteria(p.vals[idx] ?? null, p.crit))) {
            const v = sumVals[idx];
            if (typeof v === 'number' && Number.isFinite(v)) total += v;
          }
        }
        return total;
      }
      case 'COUNTIFS': {
        if (rawArgs.length < 2 || rawArgs.length % 2 !== 0) throw new FormulaEvalError('#VALUE!');
        const pairs: Array<{ vals: CellScalar[]; crit: CellScalar }> = [];
        for (let i = 0; i < rawArgs.length; i += 2) {
          pairs.push({ vals: flattenRange(rawArgs[i], currentTab), crit: scalarAt(i + 1) });
        }
        const len = pairs[0]?.vals.length ?? 0;
        let count = 0;
        for (let idx = 0; idx < len; idx++) {
          if (pairs.every((p) => matchesCriteria(p.vals[idx] ?? null, p.crit))) count++;
        }
        return count;
      }
      case 'IFNA': {
        const val = scalarAt(0);
        if (val === '#N/A') return rawArgs.length >= 2 ? scalarAt(1) : '';
        return val;
      }
      case 'PROPER': {
        return toStr(scalarAt(0)).replace(/\w\S*/g, (w) => w.charAt(0).toUpperCase() + w.slice(1).toLowerCase());
      }
      case 'SUBSTITUTE': {
        const text = toStr(scalarAt(0));
        const oldStr = toStr(scalarAt(1));
        const newStr = toStr(scalarAt(2));
        if (!oldStr) return text;
        return text.split(oldStr).join(newStr);
      }
      case 'LARGE': {
        if (rawArgs.length < 2) throw new FormulaEvalError('#VALUE!');
        const nums = collectNumbers([rawArgs[0]], currentTab).sort((a, b) => b - a);
        const k = Math.floor(toNum(scalarAt(1)));
        if (k < 1 || k > nums.length) throw new FormulaEvalError('#NUM!');
        return nums[k - 1];
      }
      case 'SMALL': {
        if (rawArgs.length < 2) throw new FormulaEvalError('#VALUE!');
        const nums = collectNumbers([rawArgs[0]], currentTab).sort((a, b) => a - b);
        const k = Math.floor(toNum(scalarAt(1)));
        if (k < 1 || k > nums.length) throw new FormulaEvalError('#NUM!');
        return nums[k - 1];
      }
      case 'DATE': {
        const y = Math.floor(toNum(scalarAt(0)));
        const m = Math.floor(toNum(scalarAt(1)));
        const d = Math.floor(toNum(scalarAt(2)));
        const dt = Date.UTC(y, m - 1, d);
        const epoch = Date.UTC(1899, 11, 30);
        return Math.round((dt - epoch) / 86400000);
      }
      default:
        throw new FormulaEvalError('#NAME?', `Unsupported function ${name}`, name);
    }
  };

  const parseAndEval = (tokens: Token[], currentTab: WorksheetData): EvalArg => {
    let pos = 0;
    const peek = () => tokens[pos] || { type: 'EOF', value: '' };
    const consume = () => tokens[pos++];

    const asScalar = (val: EvalArg): CellScalar => {
      if (!isRangeArg(val)) return val;
      const targetTab = tabByName.get(val.sheetName.toLowerCase()) || currentTab;
      return evalCell(targetTab, val.startRow, val.startCol).value;
    };

    const parseComparison = (): EvalArg => {
      let left = parseConcat();
      while (peek().type === 'OP' && ['=', '<>', '!=', '<', '<=', '>', '>='].includes(peek().value)) {
        const op = consume().value;
        const right = parseConcat();
        const ls = asScalar(left);
        const rs = asScalar(right);
        const bothNum = typeof ls === 'number' && typeof rs === 'number';
        const lCmp = bothNum ? ls : toStr(ls).toLowerCase();
        const rCmp = bothNum ? rs : toStr(rs).toLowerCase();
        switch (op) {
          case '=': left = lCmp === rCmp; break;
          case '<>':
          case '!=': left = lCmp !== rCmp; break;
          case '<': left = lCmp < rCmp; break;
          case '<=': left = lCmp <= rCmp; break;
          case '>': left = lCmp > rCmp; break;
          case '>=': left = lCmp >= rCmp; break;
        }
      }
      return left;
    };

    const parseConcat = (): EvalArg => {
      let left = parseAddSub();
      while (peek().type === 'OP' && peek().value === '&') {
        consume();
        const right = parseAddSub();
        left = toStr(asScalar(left)) + toStr(asScalar(right));
      }
      return left;
    };

    const parseAddSub = (): EvalArg => {
      let left = parseMulDiv();
      while (peek().type === 'OP' && (peek().value === '+' || peek().value === '-')) {
        const op = consume().value;
        const right = parseMulDiv();
        const l = toNum(asScalar(left));
        const r = toNum(asScalar(right));
        left = op === '+' ? l + r : l - r;
      }
      return left;
    };

    const parseMulDiv = (): EvalArg => {
      let left = parsePower();
      while (peek().type === 'OP' && (peek().value === '*' || peek().value === '/')) {
        const op = consume().value;
        const right = parsePower();
        const l = toNum(asScalar(left));
        const r = toNum(asScalar(right));
        if (op === '/' && r === 0) throw new FormulaEvalError('#DIV/0!');
        left = op === '*' ? l * r : l / r;
      }
      return left;
    };

    const parsePower = (): EvalArg => {
      let left = parseUnary();
      while (peek().type === 'OP' && peek().value === '^') {
        consume();
        const right = parseUnary();
        left = Math.pow(toNum(asScalar(left)), toNum(asScalar(right)));
      }
      return left;
    };

    const parseUnary = (): EvalArg => {
      if (peek().type === 'OP' && (peek().value === '+' || peek().value === '-')) {
        const op = consume().value;
        const val = parseUnary();
        const n = toNum(asScalar(val));
        return op === '-' ? -n : n;
      }
      let val = parsePrimary();
      if (peek().type === 'PERCENT') {
        consume();
        val = toNum(asScalar(val)) / 100;
      }
      return val;
    };

    const parsePrimary = (): EvalArg => {
      const tok = peek();
      if (tok.type === 'NUMBER') {
        consume();
        return Number(tok.value);
      }
      if (tok.type === 'STRING') {
        consume();
        return tok.value;
      }
      if (tok.type === 'LPAREN') {
        consume();
        const inner = parseComparison();
        if (peek().type === 'RPAREN') consume();
        return inner;
      }
      if (tok.type === 'CELL') {
        return parseCellOrRange(currentTab.name);
      }
      if (tok.type === 'IDENT') {
        consume();
        // Sheet reference: Sheet2!A1 or 'Q1'!A1:B5
        if (peek().type === 'BANG') {
          consume();
          return parseCellOrRange(tok.value);
        }
        // Function call
        if (peek().type === 'LPAREN') {
          consume();
          const fnName = tok.value.toUpperCase();
          // Lazy evaluation for IFERROR
          if (fnName === 'IFERROR') {
            let primaryVal: CellScalar = null;
            let errored = false;
            try {
              primaryVal = asScalar(parseComparison());
            } catch {
              errored = true;
              // skip until comma or rparen at depth 0
              let depth = 0;
              while (peek().type !== 'EOF') {
                if (peek().type === 'LPAREN') depth++;
                else if (peek().type === 'RPAREN') {
                  if (depth === 0) break;
                  depth--;
                } else if (peek().type === 'COMMA' && depth === 0) break;
                consume();
              }
            }
            let fallbackVal: CellScalar = '';
            if (peek().type === 'COMMA') {
              consume();
              fallbackVal = asScalar(parseComparison());
            }
            if (peek().type === 'RPAREN') consume();
            return errored ? fallbackVal : primaryVal;
          }

          const args: EvalArg[] = [];
          if (peek().type !== 'RPAREN') {
            args.push(parseComparison());
            while (peek().type === 'COMMA') {
              consume();
              args.push(parseComparison());
            }
          }
          if (peek().type === 'RPAREN') consume();
          return invokeFunction(fnName, args, currentTab);
        }

        const upper = tok.value.toUpperCase();
        if (upper === 'TRUE') return true;
        if (upper === 'FALSE') return false;
        throw new FormulaEvalError('#NAME?', `Unknown identifier ${tok.value}`);
      }
      throw new FormulaEvalError('#ERROR!', 'Invalid formula expression');
    };

    const parseCellOrRange = (sheetName: string): EvalArg => {
      const startTok = consume();
      const startPos = parseCellRef(startTok.value);
      if (!startPos) throw new FormulaEvalError('#REF!');

      if (peek().type === 'COLON') {
        consume();
        const endTok = consume();
        const endPos = parseCellRef(endTok.value);
        if (!endPos) throw new FormulaEvalError('#REF!');
        return {
          kind: 'range',
          sheetName,
          startRow: Math.min(startPos.row, endPos.row),
          startCol: Math.min(startPos.col, endPos.col),
          endRow: Math.max(startPos.row, endPos.row),
          endCol: Math.max(startPos.col, endPos.col),
        };
      }

      const targetTab = tabByName.get(sheetName.toLowerCase()) || currentTab;
      return evalCell(targetTab, startPos.row, startPos.col).value;
    };

    return parseComparison();
  };

  const output = new Map<string, Map<string, EvaluatedCellResult>>();
  for (const tab of tabs) {
    const map = new Map<string, EvaluatedCellResult>();
    for (const key of Object.keys(tab.cells)) {
      const [r, c] = key.split(',').map(Number);
      if (Number.isFinite(r) && Number.isFinite(c)) {
        map.set(key, evalCell(tab, r, c));
      }
    }
    output.set(tab.id, map);
  }
  return output;
}

/**
 * Translates relative A1 cell references in a formula when copying/pasting by (deltaRow, deltaCol).
 * Preserves absolute $A$1, $A1, and A$1 references accurately.
 */
export function shiftFormulaReferences(formula: string, deltaRow: number, deltaCol: number): string {
  if (!formula.startsWith('=')) return formula;
  return formula.replace(/(\$?)([A-Z]{1,3})(\$?)(\d{1,6})/gi, (match, colAbs, colLetters, rowAbs, rowDigits) => {
    const upperCol = colLetters.toUpperCase();
    const colIdx = letterToColIndex(upperCol);
    const rowIdx = Number(rowDigits) - 1;
    if (colIdx < 0 || rowIdx < 0) return match;

    const nextCol = colAbs === '$' ? colIdx : Math.max(0, colIdx + deltaCol);
    const nextRow = rowAbs === '$' ? rowIdx : Math.max(0, rowIdx + deltaRow);
    return `${colAbs}${colIndexToLetter(nextCol)}${rowAbs}${nextRow + 1}`;
  });
}
