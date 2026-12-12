import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlignCenter,
  AlignLeft,
  AlignRight,
  AlertTriangle,
  ArrowDownAZ,
  ArrowLeft,
  ArrowUpZA,
  Bell,
  Bold,
  Check,
  CheckCircle2,
  CloudUpload,
  Columns3,
  Download,
  Eye,
  Filter,
  Grid,
  History,
  Italic,
  Lock,
  Menu,
  Merge,
  PaintBucket,
  Plus,
  Printer,
  Redo2,
  RefreshCw,
  Rows3,
  Search,
  SlidersHorizontal,
  Sparkles,
  Star,
  Trash2,
  Type,
  Underline,
  Undo2,
  WrapText,
  X,
} from 'lucide-react';
import type {
  BorderStyle,
  CellStyle,
  ConditionalFormatRule,
  FollowUpRoutineConfig,
  LinkedSheet,
  NumberFormatType,
  SheetHistoryEntry,
  WorkbookData,
  WorksheetData,
} from '../../types/index.ts';
import { api, ApiError } from '../../services/api.ts';
import { evaluateWorkbookTabs, shiftFormulaReferences } from '../../utils/formulaEngine.ts';
import { computeConditionalStyles } from '../../utils/conditionalFormatting.ts';
import {
  colIndexToLetter,
  formatCellAddress,
  formatDisplayValue,
  formatRangeAddress,
} from '../../utils/sheetUrl.ts';
import { ConfirmDialog } from '../common/DialogsAndToasts.tsx';
import { ConditionalFormattingDrawer } from './ConditionalFormattingDrawer.tsx';
import { FollowUpRoutineDrawer } from './FollowUpRoutineDrawer.tsx';
import { SheetHistoryDrawer } from './SheetHistoryDrawer.tsx';
import { FindReplaceModal, ShortcutsModal } from './SpreadsheetDialogs.tsx';

interface SpreadsheetEditorProps {
  sheetId: string;
  googleConnected: boolean;
  onConnectGoogle: () => Promise<void>;
  onBack: () => void;
  onToast: (type: 'success' | 'error' | 'warning' | 'info', msg: string) => void;
}

const DEFAULT_COL_WIDTH = 112;
const DEFAULT_ROW_HEIGHT = 30;
const ROW_HEADER_WIDTH = 48;
const COL_HEADER_HEIGHT = 30;

const FONT_FAMILIES = [
  { label: 'DM Sans', value: '"DM Sans", sans-serif' },
  { label: 'Plus Jakarta', value: '"Plus Jakarta Sans", sans-serif' },
  { label: 'JetBrains Mono', value: '"JetBrains Mono", monospace' },
  { label: 'Georgia', value: 'Georgia, serif' },
];

function cloneWorkbook(wb: WorkbookData): WorkbookData {
  return JSON.parse(JSON.stringify(wb)) as WorkbookData;
}

function createEmptyWorksheet(name: string): WorksheetData {
  return {
    id: `tab_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
    name,
    rowCount: 60,
    colCount: 26,
    cells: {},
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
  };
}

export const SpreadsheetEditor: React.FC<SpreadsheetEditorProps> = ({
  sheetId,
  googleConnected,
  onConnectGoogle,
  onBack,
  onToast,
}) => {
  const [sheet, setSheet] = useState<LinkedSheet | null>(null);
  const [workbook, setWorkbook] = useState<WorkbookData | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');

  // History stacks (50-step Undo/Redo)
  const [undoStack, setUndoStack] = useState<WorkbookData[]>([]);
  const [redoStack, setRedoStack] = useState<WorkbookData[]>([]);

  // Selection & editing state
  const [anchor, setAnchor] = useState<{ row: number; col: number }>({ row: 0, col: 0 });
  const [focusCell, setFocusCell] = useState<{ row: number; col: number }>({ row: 0, col: 0 });
  const [isDraggingSelect, setIsDraggingSelect] = useState(false);
  const [editingCell, setEditingCell] = useState<{ row: number; col: number } | null>(null);
  const [editDraft, setEditDraft] = useState('');
  const [formulaBarValue, setFormulaBarValue] = useState('');

  // UI Menus, Modals, Filters, Sync states
  const [openMenu, setOpenMenu] = useState<string | null>(null);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [cfDrawerOpen, setCfDrawerOpen] = useState(false);
  const [followUpDrawerOpen, setFollowUpDrawerOpen] = useState(false);
  const [historyDrawerOpen, setHistoryDrawerOpen] = useState(false);
  const [historyEntries, setHistoryEntries] = useState<SheetHistoryEntry[]>([]);
  const [historyLoading, setHistoryLoading] = useState(false);
  const [findModalOpen, setFindModalOpen] = useState(false);
  const [shortcutsOpen, setShortcutsOpen] = useState(false);
  const [showFilterRow, setShowFilterRow] = useState(false);
  const [contextMenu, setContextMenu] = useState<{
    x: number;
    y: number;
    row: number;
    col: number;
  } | null>(null);

  // Sync & Save states
  const [saveState, setSaveState] = useState<'saved' | 'saving' | 'synced_google' | 'unsynced' | 'error'>('saved');
  const [syncErrorNotice, setSyncErrorNotice] = useState<string>('');
  const [googleAuthExpired, setGoogleAuthExpired] = useState(false);
  const [syncConfirmOpen, setSyncConfirmOpen] = useState(false);
  const [conflictDialogOpen, setConflictDialogOpen] = useState(false);
  const [conflictMode, setConflictMode] = useState<'sync' | 'refresh'>('sync');
  const [syncing, setSyncing] = useState(false);
  const [refreshing, setRefreshing] = useState(false);

  // Tab management modals
  const [deleteTabTarget, setDeleteTabTarget] = useState<WorksheetData | null>(null);
  const [renamingTabId, setRenamingTabId] = useState<string | null>(null);
  const [tabNameDraft, setTabNameDraft] = useState('');

  // Virtualization scroll state
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const [scrollPos, setScrollPos] = useState({ top: 0, left: 0 });
  const [viewportSize, setViewportSize] = useState({ width: 1200, height: 600 });

  // Resize drag state
  const resizeRef = useRef<{
    kind: 'col' | 'row';
    index: number;
    startPos: number;
    startSize: number;
  } | null>(null);

  // Clipboard buffer for internal range copy/paste with formula shifting
  const clipboardRef = useRef<{
    startRow: number;
    startCol: number;
    cells: string[][];
  } | null>(null);

  const autoSaveTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const pendingWorkbookRef = useRef<WorkbookData | null>(null);
  const initialLoadedRef = useRef(false);
  const formulaEditTargetRef = useRef<{ row: number; col: number; dirty: boolean } | null>(null);

  // Load spreadsheet from server
  useEffect(() => {
    let active = true;
    setLoading(true);
    setLoadError('');
    api
      .getSheet(sheetId)
      .then((res) => {
        if (!active) return;
        setSheet(res.sheet);
        const wb = res.sheet.workbookData || {
          activeTabId: 'tab_default',
          tabs: [createEmptyWorksheet(res.sheet.selectedTab || 'Sheet1')],
        };
        if (wb.tabs.length === 0) wb.tabs = [createEmptyWorksheet('Sheet1')];
        if (!wb.tabs.some((t) => t.id === wb.activeTabId)) {
          wb.activeTabId = wb.tabs[0].id;
        }
        setWorkbook(wb);
        setHistoryEntries(res.history || []);
        setSaveState(res.sheet.hasUnsyncedChanges ? 'unsynced' : 'saved');
        if (
          res.sheet.sourceType === 'google_sheet' &&
          res.sheet.permissionType !== 'read_only' &&
          !googleConnected
        ) {
          setGoogleAuthExpired(true);
          setSyncErrorNotice(
            res.sheet.hasUnsyncedChanges
              ? 'Unsynced edits saved in SheetDesk. Connect Google to sync live with Google Sheets.'
              : 'Connect Google in this session so edits sync live to the linked Google Sheet.'
          );
        }
        initialLoadedRef.current = true;
      })
      .catch((err) => {
        if (!active) return;
        setLoadError(err instanceof ApiError ? err.message : 'Unable to open spreadsheet.');
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [sheetId]);

  // Measure viewport container for virtualization
  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    const measure = () => {
      setViewportSize({ width: el.clientWidth || 1000, height: el.clientHeight || 520 });
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, [loading]);

  const readOnly = sheet?.permissionType === 'read_only';

  const activeTab = useMemo(() => {
    if (!workbook) return null;
    return workbook.tabs.find((t) => t.id === workbook.activeTabId) || workbook.tabs[0] || null;
  }, [workbook]);

  // Recalculate all formulas across workbook tabs
  const evaluatedWorkbook = useMemo(() => {
    if (!workbook) return new Map();
    return evaluateWorkbookTabs(workbook.tabs);
  }, [workbook]);

  const activeEvalMap = useMemo(() => {
    if (!activeTab) return new Map();
    return evaluatedWorkbook.get(activeTab.id) || new Map();
  }, [activeTab, evaluatedWorkbook]);

  // Compute conditional formatting styles
  const conditionalStyles = useMemo(() => {
    if (!activeTab) return new Map();
    return computeConditionalStyles(
      activeTab.conditionalRules || [],
      activeEvalMap,
      activeTab.rowCount,
      activeTab.colCount
    );
  }, [activeTab, activeEvalMap]);

  // Selection range bounds
  const selectionBounds = useMemo(
    () => ({
      startRow: Math.min(anchor.row, focusCell.row),
      endRow: Math.max(anchor.row, focusCell.row),
      startCol: Math.min(anchor.col, focusCell.col),
      endCol: Math.max(anchor.col, focusCell.col),
    }),
    [anchor, focusCell]
  );

  const activeCellKey = `${anchor.row},${anchor.col}`;
  const activeCellStyle: CellStyle = activeTab?.styles[activeCellKey] || {};
  const activeCellEval = activeEvalMap.get(activeCellKey);

  useEffect(() => {
    if (!activeTab) return;
    setFormulaBarValue(activeTab.cells[activeCellKey] ?? '');
  }, [activeTab, activeCellKey]);

  // Persist & live-sync workbook to SheetDesk + linked Google Sheet
  const persistWorkbookNow = useCallback(
    async (nextWb: WorkbookData, keepalive = false) => {
      if (!sheet || readOnly) return;
      if (autoSaveTimerRef.current) {
        clearTimeout(autoSaveTimerRef.current);
        autoSaveTimerRef.current = null;
      }
      pendingWorkbookRef.current = null;
      setSaveState('saving');
      try {
        const res = await api.updateSheet(
          sheet.id,
          {
            workbookData: nextWb,
            selectedTab:
              nextWb.tabs.find((t) => t.id === nextWb.activeTabId)?.name || sheet.selectedTab,
          },
          keepalive ? { keepalive: true } : undefined
        );
        setSheet((prev) => (prev ? { ...prev, ...res.sheet } : res.sheet));
        if (res.history) setHistoryEntries(res.history);
        if (res.googleSynced) {
          setSaveState('synced_google');
          setSyncErrorNotice('');
          setGoogleAuthExpired(false);
        } else if (res.googleSyncError) {
          setSaveState('unsynced');
          setSyncErrorNotice(res.googleSyncError);
          setGoogleAuthExpired(Boolean(res.googleAuthExpired));
        } else if (sheet.sourceType === 'google_sheet') {
          setSaveState(res.sheet.hasUnsyncedChanges ? 'unsynced' : 'synced_google');
          setSyncErrorNotice('');
        } else {
          setSaveState('saved');
          setSyncErrorNotice('');
        }
      } catch {
        setSaveState('error');
        onToast('warning', 'Auto-save failed. Your edits remain active in this session.');
      }
    },
    [sheet, readOnly, onToast]
  );

  // Debounced auto-save (400ms) for timely Google Sheets write-back
  const scheduleAutoSave = useCallback(
    (nextWb: WorkbookData) => {
      if (!sheet || readOnly) return;
      pendingWorkbookRef.current = nextWb;
      setSaveState('saving');
      if (autoSaveTimerRef.current) clearTimeout(autoSaveTimerRef.current);
      autoSaveTimerRef.current = setTimeout(() => {
        void persistWorkbookNow(nextWb);
      }, 400);
    },
    [sheet, readOnly, persistWorkbookNow]
  );

  // Flush any pending unsaved edits immediately when leaving page or navigating back
  const handleBackWithFlush = useCallback(async () => {
    if (pendingWorkbookRef.current && !readOnly) {
      await persistWorkbookNow(pendingWorkbookRef.current);
    }
    onBack();
  }, [onBack, persistWorkbookNow, readOnly]);

  const loadSheetHistory = useCallback(async () => {
    if (!sheet) return;
    setHistoryLoading(true);
    try {
      const res = await api.sheetHistory(sheet.id);
      setHistoryEntries(res.history || []);
    } catch {
      // ignore transient error
    } finally {
      setHistoryLoading(false);
    }
  }, [sheet]);

  // If user connects Google while unsynced local changes exist, push them live right away
  useEffect(() => {
    if (googleConnected) {
      setGoogleAuthExpired(false);
      setSyncErrorNotice('');
    }
    if (
      googleConnected &&
      sheet?.sourceType === 'google_sheet' &&
      sheet.autoSyncGoogle !== false &&
      sheet.hasUnsyncedChanges &&
      workbook &&
      !readOnly
    ) {
      void persistWorkbookNow(workbook);
    }
  }, [googleConnected]);

  const handleToggleAutoSync = async () => {
    if (!sheet) return;
    const nextAuto = sheet.autoSyncGoogle === false ? true : false;
    try {
      const res = await api.updateSheet(sheet.id, { autoSyncGoogle: nextAuto });
      setSheet((prev) => (prev ? { ...prev, ...res.sheet } : res.sheet));
      if (nextAuto && workbook && !readOnly && sheet.hasUnsyncedChanges) {
        await persistWorkbookNow(workbook);
      }
      onToast(
        'info',
        nextAuto
          ? 'Live Google Sheets Auto-Sync enabled — edits write back automatically.'
          : 'Live Google Sheets Auto-Sync paused — use Sync Now when ready.'
      );
    } catch (err) {
      onToast('error', err instanceof ApiError ? err.message : 'Unable to update auto-sync.');
    }
  };

  const handleUnlockEditing = async () => {
    if (!sheet) return;
    try {
      const res = await api.updateSheet(sheet.id, { permissionType: 'editable' });
      setSheet((prev) => (prev ? { ...prev, ...res.sheet } : res.sheet));
      onToast('success', 'Full editing mode enabled for this sheet.');
    } catch (err) {
      onToast('error', err instanceof ApiError ? err.message : 'Unable to enable editing.');
    }
  };

  const handleSetPrimary = async () => {
    if (!sheet) return;
    const res = await api.setPrimarySheet(sheet.id);
    setSheet((prev) => (prev ? { ...prev, ...res.sheet, isPrimary: true } : res.sheet));
    onToast('success', `"${sheet.alias}" is now your Primary Working Sheet.`);
  };

  const handleSaveRoutine = async (routine: FollowUpRoutineConfig | null) => {
    if (!sheet) return;
    const res = await api.updateSheet(sheet.id, { followUpRoutine: routine });
    setSheet((prev) => (prev ? { ...prev, ...res.sheet } : res.sheet));
    onToast(
      'success',
      routine?.enabled
        ? 'Follow-Up routine saved and linked to your Follow-Up Dashboard.'
        : 'Follow-Up routine updated.'
    );
  };

  useEffect(() => {
    const handlePageHide = () => {
      if (pendingWorkbookRef.current && !readOnly) {
        void persistWorkbookNow(pendingWorkbookRef.current, true);
      }
    };
    window.addEventListener('pagehide', handlePageHide);
    return () => {
      window.removeEventListener('pagehide', handlePageHide);
      if (autoSaveTimerRef.current) clearTimeout(autoSaveTimerRef.current);
      if (pendingWorkbookRef.current && !readOnly) {
        void persistWorkbookNow(pendingWorkbookRef.current, true);
      }
    };
  }, [persistWorkbookNow, readOnly]);

  // Mutate active worksheet with Undo/Redo snapshot & debounced auto-save
  const mutateWorkbook = useCallback(
    (mutator: (draft: WorkbookData, tab: WorksheetData) => void, recordUndo = true) => {
      if (!workbook || readOnly) return;
      if (recordUndo) {
        setUndoStack((prev) => [...prev.slice(-49), cloneWorkbook(workbook)]);
        setRedoStack([]);
      }
      const next = cloneWorkbook(workbook);
      const tab = next.tabs.find((t) => t.id === next.activeTabId) || next.tabs[0];
      if (!tab) return;
      mutator(next, tab);
      setWorkbook(next);
      scheduleAutoSave(next);
    },
    [workbook, readOnly, scheduleAutoSave]
  );

  const handleUndo = useCallback(() => {
    if (!workbook || undoStack.length === 0 || readOnly) return;
    const prev = undoStack[undoStack.length - 1];
    setUndoStack((s) => s.slice(0, -1));
    setRedoStack((r) => [...r, cloneWorkbook(workbook)]);
    setWorkbook(prev);
    scheduleAutoSave(prev);
  }, [workbook, undoStack, readOnly, scheduleAutoSave]);

  const handleRedo = useCallback(() => {
    if (!workbook || redoStack.length === 0 || readOnly) return;
    const next = redoStack[redoStack.length - 1];
    setRedoStack((r) => r.slice(0, -1));
    setUndoStack((s) => [...s, cloneWorkbook(workbook)]);
    setWorkbook(next);
    scheduleAutoSave(next);
  }, [workbook, redoStack, readOnly, scheduleAutoSave]);

  // Commit cell edit
  const commitEdit = useCallback(
    (row: number, col: number, value: string) => {
      if (readOnly) return;
      mutateWorkbook((_wb, tab) => {
        const key = `${row},${col}`;
        if (value === '') {
          delete tab.cells[key];
        } else {
          tab.cells[key] = value;
        }
      });
      setEditingCell(null);
    },
    [mutateWorkbook, readOnly]
  );

  // Apply style patch to entire selected range
  const applyStyleToSelection = useCallback(
    (patch: Partial<CellStyle>) => {
      if (readOnly) return;
      mutateWorkbook((_wb, tab) => {
        for (let r = selectionBounds.startRow; r <= selectionBounds.endRow; r++) {
          for (let c = selectionBounds.startCol; c <= selectionBounds.endCol; c++) {
            const key = `${r},${c}`;
            tab.styles[key] = { ...(tab.styles[key] || {}), ...patch };
          }
        }
      });
    },
    [mutateWorkbook, selectionBounds, readOnly]
  );

  const adjustDecimals = (delta: 1 | -1) => {
    const current = activeCellStyle.decimals ?? 2;
    const next = Math.max(0, Math.min(6, current + delta));
    applyStyleToSelection({
      numberFormat:
        activeCellStyle.numberFormat && activeCellStyle.numberFormat !== 'general'
          ? activeCellStyle.numberFormat
          : 'number',
      decimals: next,
    });
  };

  // Structural operations: Insert/Delete Rows & Cols
  const insertRow = (atRow: number) => {
    mutateWorkbook((_wb, tab) => {
      tab.rowCount += 1;
      const nextCells: Record<string, string> = {};
      const nextStyles: Record<string, CellStyle> = {};
      for (const [k, v] of Object.entries(tab.cells)) {
        const [r, c] = k.split(',').map(Number);
        nextCells[`${r >= atRow ? r + 1 : r},${c}`] = v;
      }
      for (const [k, s] of Object.entries(tab.styles)) {
        const [r, c] = k.split(',').map(Number);
        nextStyles[`${r >= atRow ? r + 1 : r},${c}`] = s;
      }
      tab.cells = nextCells;
      tab.styles = nextStyles;
      tab.hiddenRows = tab.hiddenRows.map((r) => (r >= atRow ? r + 1 : r));
    });
  };

  const deleteRow = (atRow: number) => {
    mutateWorkbook((_wb, tab) => {
      if (tab.rowCount <= 5) return;
      tab.rowCount -= 1;
      const nextCells: Record<string, string> = {};
      const nextStyles: Record<string, CellStyle> = {};
      for (const [k, v] of Object.entries(tab.cells)) {
        const [r, c] = k.split(',').map(Number);
        if (r === atRow) continue;
        nextCells[`${r > atRow ? r - 1 : r},${c}`] = v;
      }
      for (const [k, s] of Object.entries(tab.styles)) {
        const [r, c] = k.split(',').map(Number);
        if (r === atRow) continue;
        nextStyles[`${r > atRow ? r - 1 : r},${c}`] = s;
      }
      tab.cells = nextCells;
      tab.styles = nextStyles;
      tab.hiddenRows = tab.hiddenRows
        .filter((r) => r !== atRow)
        .map((r) => (r > atRow ? r - 1 : r));
    });
  };

  const insertCol = (atCol: number) => {
    mutateWorkbook((_wb, tab) => {
      tab.colCount += 1;
      const nextCells: Record<string, string> = {};
      const nextStyles: Record<string, CellStyle> = {};
      for (const [k, v] of Object.entries(tab.cells)) {
        const [r, c] = k.split(',').map(Number);
        nextCells[`${r},${c >= atCol ? c + 1 : c}`] = v;
      }
      for (const [k, s] of Object.entries(tab.styles)) {
        const [r, c] = k.split(',').map(Number);
        nextStyles[`${r},${c >= atCol ? c + 1 : c}`] = s;
      }
      tab.cells = nextCells;
      tab.styles = nextStyles;
      tab.hiddenCols = tab.hiddenCols.map((c) => (c >= atCol ? c + 1 : c));
    });
  };

  const deleteCol = (atCol: number) => {
    mutateWorkbook((_wb, tab) => {
      if (tab.colCount <= 5) return;
      tab.colCount -= 1;
      const nextCells: Record<string, string> = {};
      const nextStyles: Record<string, CellStyle> = {};
      for (const [k, v] of Object.entries(tab.cells)) {
        const [r, c] = k.split(',').map(Number);
        if (c === atCol) continue;
        nextCells[`${r},${c > atCol ? c - 1 : c}`] = v;
      }
      for (const [k, s] of Object.entries(tab.styles)) {
        const [r, c] = k.split(',').map(Number);
        if (c === atCol) continue;
        nextStyles[`${r},${c > atCol ? c - 1 : c}`] = s;
      }
      tab.cells = nextCells;
      tab.styles = nextStyles;
      tab.hiddenCols = tab.hiddenCols
        .filter((c) => c !== atCol)
        .map((c) => (c > atCol ? c - 1 : c));
    });
  };

  const toggleMergeSelection = () => {
    if (!activeTab || readOnly) return;
    const { startRow, endRow, startCol, endCol } = selectionBounds;
    const existingIdx = activeTab.merges.findIndex(
      (m) =>
        m.startRow <= endRow &&
        m.endRow >= startRow &&
        m.startCol <= endCol &&
        m.endCol >= startCol
    );
    if (existingIdx !== -1) {
      mutateWorkbook((_wb, tab) => {
        tab.merges.splice(existingIdx, 1);
      });
      onToast('info', 'Unmerged selected cells.');
      return;
    }
    if (startRow === endRow && startCol === endCol) {
      onToast('info', 'Select at least two cells to merge.');
      return;
    }
    mutateWorkbook((_wb, tab) => {
      tab.merges.push({ startRow, endRow, startCol, endCol });
    });
    onToast('success', `Merged ${formatRangeAddress(selectionBounds)}.`);
  };

  // Sort active column (keeps row 0 as header if frozenRows >= 1)
  const sortByColumn = (col: number, direction: 'asc' | 'desc') => {
    if (!activeTab || readOnly) return;
    const headerRows = Math.max(0, activeTab.frozenRows);
    mutateWorkbook((_wb, tab) => {
      let maxDataRow = headerRows - 1;
      for (const k of Object.keys(tab.cells)) {
        const r = Number(k.split(',')[0]);
        if (r >= headerRows && r > maxDataRow) maxDataRow = r;
      }
      if (maxDataRow <= headerRows) return;

      const rowsData: Array<{
        sortVal: string | number;
        cells: Record<number, string>;
        styles: Record<number, CellStyle>;
      }> = [];

      for (let r = headerRows; r <= maxDataRow; r++) {
        const rowCells: Record<number, string> = {};
        const rowStyles: Record<number, CellStyle> = {};
        for (let c = 0; c < tab.colCount; c++) {
          const k = `${r},${c}`;
          if (tab.cells[k] !== undefined) rowCells[c] = tab.cells[k];
          if (tab.styles[k] !== undefined) rowStyles[c] = tab.styles[k];
        }
        const evalRes = activeEvalMap.get(`${r},${col}`);
        const rawV = evalRes?.value ?? tab.cells[`${r},${col}`] ?? '';
        const sortVal = typeof rawV === 'number' ? rawV : String(rawV).toLowerCase();
        rowsData.push({ sortVal, cells: rowCells, styles: rowStyles });
      }

      rowsData.sort((a, b) => {
        const aEmpty = a.sortVal === '';
        const bEmpty = b.sortVal === '';
        if (aEmpty && bEmpty) return 0;
        if (aEmpty) return 1;
        if (bEmpty) return -1;
        if (typeof a.sortVal === 'number' && typeof b.sortVal === 'number') {
          return direction === 'asc' ? a.sortVal - b.sortVal : b.sortVal - a.sortVal;
        }
        const cmp = String(a.sortVal).localeCompare(String(b.sortVal));
        return direction === 'asc' ? cmp : -cmp;
      });

      // Rewrite rows
      for (let r = headerRows; r <= maxDataRow; r++) {
        for (let c = 0; c < tab.colCount; c++) {
          delete tab.cells[`${r},${c}`];
          delete tab.styles[`${r},${c}`];
        }
        const item = rowsData[r - headerRows];
        for (const [cStr, val] of Object.entries(item.cells)) {
          tab.cells[`${r},${cStr}`] = val;
        }
        for (const [cStr, st] of Object.entries(item.styles)) {
          tab.styles[`${r},${cStr}`] = st;
        }
      }
    });
    onToast(
      'success',
      `Sorted column ${colIndexToLetter(col)} ${direction === 'asc' ? 'A → Z' : 'Z → A'}.`
    );
  };

  // Copy / Cut / Paste
  const copySelection = useCallback(
    async (cut = false) => {
      if (!activeTab) return;
      const matrix: string[][] = [];
      for (let r = selectionBounds.startRow; r <= selectionBounds.endRow; r++) {
        const rowVals: string[] = [];
        for (let c = selectionBounds.startCol; c <= selectionBounds.endCol; c++) {
          rowVals.push(activeTab.cells[`${r},${c}`] ?? '');
        }
        matrix.push(rowVals);
      }
      clipboardRef.current = {
        startRow: selectionBounds.startRow,
        startCol: selectionBounds.startCol,
        cells: matrix,
      };
      const tsv = matrix.map((r) => r.join('\t')).join('\n');
      try {
        await navigator.clipboard.writeText(tsv);
      } catch {
        // clipboard API may be restricted in headless contexts; internal buffer works
      }
      if (cut && !readOnly) {
        mutateWorkbook((_wb, tab) => {
          for (let r = selectionBounds.startRow; r <= selectionBounds.endRow; r++) {
            for (let c = selectionBounds.startCol; c <= selectionBounds.endCol; c++) {
              delete tab.cells[`${r},${c}`];
            }
          }
        });
      }
      onToast('info', cut ? 'Cut selection to clipboard.' : 'Copied selection to clipboard.');
    },
    [activeTab, selectionBounds, readOnly, mutateWorkbook, onToast]
  );

  const pasteAtAnchor = useCallback(async () => {
    if (readOnly) return;
    let matrix: string[][] | null = null;
    let originRow = anchor.row;
    let originCol = anchor.col;

    if (clipboardRef.current) {
      matrix = clipboardRef.current.cells;
      originRow = clipboardRef.current.startRow;
      originCol = clipboardRef.current.startCol;
    } else {
      try {
        const text = await navigator.clipboard.readText();
        if (text) {
          matrix = text.split(/\r?\n/).map((line) => line.split('\t'));
        }
      } catch {
        // ignore
      }
    }
    if (!matrix || matrix.length === 0) return;

    const deltaRow = anchor.row - originRow;
    const deltaCol = anchor.col - originCol;
    mutateWorkbook((_wb, tab) => {
      matrix!.forEach((rowVals, rOffset) => {
        rowVals.forEach((rawVal, cOffset) => {
          const r = anchor.row + rOffset;
          const c = anchor.col + cOffset;
          if (r >= tab.rowCount) tab.rowCount = r + 10;
          if (c >= tab.colCount) tab.colCount = c + 5;
          const val = rawVal.startsWith('=')
            ? shiftFormulaReferences(rawVal, deltaRow, deltaCol)
            : rawVal;
          if (val === '') delete tab.cells[`${r},${c}`];
          else tab.cells[`${r},${c}`] = val;
        });
      });
    });
  }, [anchor, readOnly, mutateWorkbook]);

  // Export CSV / JSON / Print
  const exportCsv = () => {
    if (!activeTab || !sheet) return;
    let maxRow = 0;
    let maxCol = 0;
    for (const k of Object.keys(activeTab.cells)) {
      const [r, c] = k.split(',').map(Number);
      if (r > maxRow) maxRow = r;
      if (c > maxCol) maxCol = c;
    }
    const lines: string[] = [];
    for (let r = 0; r <= maxRow; r++) {
      const cols: string[] = [];
      for (let c = 0; c <= maxCol; c++) {
        const ev = activeEvalMap.get(`${r},${c}`);
        const text = ev?.displayText ?? activeTab.cells[`${r},${c}`] ?? '';
        cols.push(`"${String(text).replace(/"/g, '""')}"`);
      }
      lines.push(cols.join(','));
    }
    const blob = new Blob([lines.join('\n')], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${sheet.alias.replace(/[^a-zA-Z0-9_-]/g, '_')}_${activeTab.name}.csv`;
    a.click();
    URL.revokeObjectURL(url);
    onToast('success', 'Exported active worksheet as CSV.');
  };

  // Google Sheets Sync & Refresh handlers
  const handleRefreshFromGoogle = async (forceReplace = false) => {
    if (!sheet) return;
    setRefreshing(true);
    try {
      const res = await api.refreshSheet(sheet.id, {
        tabName: activeTab?.name,
        forceReplace,
      });
      setSheet(res.sheet);
      if (res.sheet.workbookData) setWorkbook(res.sheet.workbookData);
      if (res.history) setHistoryEntries(res.history);
      setSaveState('synced_google');
      setSyncErrorNotice('');
      setGoogleAuthExpired(false);
      setConflictDialogOpen(false);
      onToast('success', 'Refreshed latest data from Google Sheets.');
    } catch (err) {
      if (err instanceof ApiError && err.status === 409) {
        setConflictMode('refresh');
        setConflictDialogOpen(true);
      } else {
        onToast('error', err instanceof ApiError ? err.message : 'Refresh failed. Local data preserved.');
      }
    } finally {
      setRefreshing(false);
    }
  };

  const handleSyncToGoogle = async (forceOverwrite = false) => {
    if (!sheet || !activeTab || !workbook) return;
    setSyncing(true);
    try {
      // Save latest draft first
      await api.updateSheet(sheet.id, { workbookData: workbook, selectedTab: activeTab.name });
      const res = await api.syncSheet(sheet.id, {
        tabId: activeTab.id,
        confirmedByUser: true,
        forceOverwrite,
      });
      setSheet(res.sheet);
      if (res.history) setHistoryEntries(res.history);
      setSaveState('synced_google');
      setSyncErrorNotice('');
      setGoogleAuthExpired(false);
      setSyncConfirmOpen(false);
      setConflictDialogOpen(false);
      onToast('success', `Synced "${sheet.alias}" (${activeTab.name}) back to Google Sheets.`);
    } catch (err) {
      if (err instanceof ApiError && err.status === 409) {
        setSyncConfirmOpen(false);
        setConflictMode('sync');
        setConflictDialogOpen(true);
      } else if (err instanceof ApiError && err.data?.downgradedToReadOnly) {
        setSyncConfirmOpen(false);
        setSheet((prev) => (prev ? { ...prev, permissionType: 'read_only' } : prev));
        onToast('warning', err.message);
      } else {
        onToast('error', err instanceof ApiError ? err.message : 'Sync failed. Local data preserved.');
      }
    } finally {
      setSyncing(false);
    }
  };

  // Keyboard shortcuts
  const handleGridKeyDown = (e: React.KeyboardEvent) => {
    if (!activeTab) return;
    const isMeta = e.ctrlKey || e.metaKey;

    if (editingCell) {
      if (e.key === 'Enter') {
        e.preventDefault();
        commitEdit(editingCell.row, editingCell.col, editDraft);
        setAnchor({ row: Math.min(activeTab.rowCount - 1, editingCell.row + 1), col: editingCell.col });
        setFocusCell({ row: Math.min(activeTab.rowCount - 1, editingCell.row + 1), col: editingCell.col });
      } else if (e.key === 'Tab') {
        e.preventDefault();
        commitEdit(editingCell.row, editingCell.col, editDraft);
        const nextCol = Math.min(activeTab.colCount - 1, editingCell.col + (e.shiftKey ? -1 : 1));
        setAnchor({ row: editingCell.row, col: Math.max(0, nextCol) });
        setFocusCell({ row: editingCell.row, col: Math.max(0, nextCol) });
      } else if (e.key === 'Escape') {
        e.preventDefault();
        setEditingCell(null);
      }
      return;
    }

    if (isMeta) {
      const k = e.key.toLowerCase();
      if (k === 'c') { e.preventDefault(); void copySelection(false); return; }
      if (k === 'x') { e.preventDefault(); void copySelection(true); return; }
      if (k === 'v') { e.preventDefault(); void pasteAtAnchor(); return; }
      if (k === 'z') { e.preventDefault(); handleUndo(); return; }
      if (k === 'y') { e.preventDefault(); handleRedo(); return; }
      if (k === 'b' && !readOnly) { e.preventDefault(); applyStyleToSelection({ bold: !activeCellStyle.bold }); return; }
      if (k === 'i' && !readOnly) { e.preventDefault(); applyStyleToSelection({ italic: !activeCellStyle.italic }); return; }
      if (k === 'u' && !readOnly) { e.preventDefault(); applyStyleToSelection({ underline: !activeCellStyle.underline }); return; }
      if (k === 'f' || k === 'h') { e.preventDefault(); setFindModalOpen(true); return; }
    }

    if (e.key === 'ArrowDown' || e.key === 'ArrowUp' || e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
      e.preventDefault();
      const dr = e.key === 'ArrowDown' ? 1 : e.key === 'ArrowUp' ? -1 : 0;
      const dc = e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : 0;
      const base = e.shiftKey ? focusCell : anchor;
      const next = {
        row: Math.max(0, Math.min(activeTab.rowCount - 1, base.row + dr)),
        col: Math.max(0, Math.min(activeTab.colCount - 1, base.col + dc)),
      };
      if (e.shiftKey) {
        setFocusCell(next);
      } else {
        setAnchor(next);
        setFocusCell(next);
      }
      return;
    }

    if (e.key === 'Tab') {
      e.preventDefault();
      const nextCol = Math.max(0, Math.min(activeTab.colCount - 1, anchor.col + (e.shiftKey ? -1 : 1)));
      setAnchor({ row: anchor.row, col: nextCol });
      setFocusCell({ row: anchor.row, col: nextCol });
      return;
    }

    if (e.key === 'Enter' || e.key === 'F2') {
      e.preventDefault();
      if (!readOnly) {
        setEditingCell({ row: anchor.row, col: anchor.col });
        setEditDraft(activeTab.cells[activeCellKey] ?? '');
      }
      return;
    }

    if ((e.key === 'Delete' || e.key === 'Backspace') && !readOnly) {
      e.preventDefault();
      mutateWorkbook((_wb, tab) => {
        for (let r = selectionBounds.startRow; r <= selectionBounds.endRow; r++) {
          for (let c = selectionBounds.startCol; c <= selectionBounds.endCol; c++) {
            delete tab.cells[`${r},${c}`];
          }
        }
      });
      return;
    }

    // Start typing directly into active cell
    if (e.key.length === 1 && !isMeta && !e.altKey && !readOnly) {
      e.preventDefault();
      setEditingCell({ row: anchor.row, col: anchor.col });
      setEditDraft(e.key);
    }
  };

  // Column & row resize listeners
  useEffect(() => {
    const onMove = (e: MouseEvent) => {
      const r = resizeRef.current;
      if (!r || !workbook) return;
      const delta = (r.kind === 'col' ? e.clientX : e.clientY) - r.startPos;
      const nextSize = Math.max(r.kind === 'col' ? 48 : 22, Math.min(480, r.startSize + delta));
      setWorkbook((prev) => {
        if (!prev) return prev;
        const copy = cloneWorkbook(prev);
        const tab = copy.tabs.find((t) => t.id === copy.activeTabId);
        if (!tab) return prev;
        if (r.kind === 'col') tab.colWidths[r.index] = nextSize;
        else tab.rowHeights[r.index] = nextSize;
        return copy;
      });
    };
    const onUp = () => {
      if (resizeRef.current && workbook) {
        resizeRef.current = null;
        scheduleAutoSave(workbook);
      }
      setIsDraggingSelect(false);
    };
    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
    return () => {
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', onUp);
    };
  }, [workbook, scheduleAutoSave]);

  // Visible rows & columns with filtering + hiding + virtualization math
  const { visibleRows, visibleCols, rowOffsets, colOffsets, totalHeight, totalWidth } = useMemo(() => {
    if (!activeTab) {
      return {
        visibleRows: [] as number[],
        visibleCols: [] as number[],
        rowOffsets: new Map<number, number>(),
        colOffsets: new Map<number, number>(),
        totalHeight: 0,
        totalWidth: 0,
      };
    }

    const hiddenRowSet = new Set(activeTab.hiddenRows || []);
    const hiddenColSet = new Set(activeTab.hiddenCols || []);
    const activeFilters = Object.entries(activeTab.filters || {}).filter(([, v]) => v.trim() !== '');

    const vRows: number[] = [];
    for (let r = 0; r < activeTab.rowCount; r++) {
      if (hiddenRowSet.has(r)) continue;
      if (r >= activeTab.frozenRows && activeFilters.length > 0) {
        const matchesAll = activeFilters.every(([colStr, needle]) => {
          const ev = activeEvalMap.get(`${r},${colStr}`);
          const text = (ev?.displayText ?? activeTab.cells[`${r},${colStr}`] ?? '').toLowerCase();
          return text.includes(needle.trim().toLowerCase());
        });
        if (!matchesAll) continue;
      }
      vRows.push(r);
    }

    const vCols: number[] = [];
    for (let c = 0; c < activeTab.colCount; c++) {
      if (!hiddenColSet.has(c)) vCols.push(c);
    }

    const rOff = new Map<number, number>();
    let y = 0;
    for (const r of vRows) {
      rOff.set(r, y);
      y += activeTab.rowHeights[r] || DEFAULT_ROW_HEIGHT;
    }

    const cOff = new Map<number, number>();
    let x = 0;
    for (const c of vCols) {
      cOff.set(c, x);
      x += activeTab.colWidths[c] || DEFAULT_COL_WIDTH;
    }

    return {
      visibleRows: vRows,
      visibleCols: vCols,
      rowOffsets: rOff,
      colOffsets: cOff,
      totalHeight: y,
      totalWidth: x,
    };
  }, [activeTab, activeEvalMap]);

  // Virtualized window of rows & columns to render (+ always include frozen rows/cols)
  const renderedRows = useMemo(() => {
    if (!activeTab) return [];
    const frozen = Math.max(0, activeTab.frozenRows);
    const minY = Math.max(0, scrollPos.top - 180);
    const maxY = scrollPos.top + viewportSize.height + 240;
    return visibleRows.filter((r) => {
      if (r < frozen) return true;
      const top = rowOffsets.get(r) ?? 0;
      const h = activeTab.rowHeights[r] || DEFAULT_ROW_HEIGHT;
      return top + h >= minY && top <= maxY;
    });
  }, [activeTab, visibleRows, rowOffsets, scrollPos.top, viewportSize.height]);

  const renderedCols = useMemo(() => {
    if (!activeTab) return [];
    const frozen = Math.max(0, activeTab.frozenCols);
    const minX = Math.max(0, scrollPos.left - 240);
    const maxX = scrollPos.left + viewportSize.width + 280;
    return visibleCols.filter((c) => {
      if (c < frozen) return true;
      const left = colOffsets.get(c) ?? 0;
      const w = activeTab.colWidths[c] || DEFAULT_COL_WIDTH;
      return left + w >= minX && left <= maxX;
    });
  }, [activeTab, visibleCols, colOffsets, scrollPos.left, viewportSize.width]);

  // Merge helpers
  const getMergeForCell = useCallback(
    (r: number, c: number) => {
      if (!activeTab) return null;
      return (
        activeTab.merges.find(
          (m) => r >= m.startRow && r <= m.endRow && c >= m.startCol && c <= m.endCol
        ) || null
      );
    },
    [activeTab]
  );

  // Worksheet Tab CRUD
  const addWorksheetTab = () => {
    if (!workbook || readOnly) return;
    const nextNum = workbook.tabs.length + 1;
    const newTab = createEmptyWorksheet(`Sheet${nextNum}`);
    mutateWorkbook((wb) => {
      wb.tabs.push(newTab);
      wb.activeTabId = newTab.id;
    });
    onToast('success', `Added worksheet "${newTab.name}".`);
  };

  const renameWorksheetTab = (tabId: string, nextName: string) => {
    const clean = nextName.trim();
    if (!clean) return;
    mutateWorkbook((wb) => {
      const target = wb.tabs.find((t) => t.id === tabId);
      if (target) target.name = clean;
    });
    setRenamingTabId(null);
  };

  const confirmDeleteWorksheet = () => {
    if (!deleteTabTarget || !workbook || workbook.tabs.length <= 1) return;
    mutateWorkbook((wb) => {
      wb.tabs = wb.tabs.filter((t) => t.id !== deleteTabTarget.id);
      if (wb.activeTabId === deleteTabTarget.id) {
        wb.activeTabId = wb.tabs[0].id;
      }
    });
    onToast('success', `Deleted worksheet "${deleteTabTarget.name}".`);
    setDeleteTabTarget(null);
  };

  if (loading) {
    return (
      <div className="h-[calc(100vh-56px)] flex flex-col p-6 gap-4 bg-[#e8edf2]">
        <div className="h-10 w-1/3 rounded-lg bg-slate-300 animate-pulse" />
        <div className="flex-1 rounded-xl bg-[#f4f6f9] border border-slate-300 animate-pulse" />
      </div>
    );
  }

  if (loadError || !sheet || !workbook || !activeTab) {
    return (
      <div className="max-w-lg mx-auto my-16 p-6 bg-[#f4f6f9] border border-slate-300 rounded-xl text-center space-y-4">
        <AlertTriangle className="w-8 h-8 mx-auto text-amber-600" />
        <h2 className="text-lg font-semibold text-slate-900">
          Unable to open spreadsheet
        </h2>
        <p className="text-sm text-slate-600">
          {loadError || 'Spreadsheet could not be loaded.'}
        </p>
        <button
          type="button"
          onClick={onBack}
          className="min-h-[42px] px-5 py-2 rounded-lg bg-teal-700 text-white text-sm font-medium"
        >
          Back to Dashboard
        </button>
      </div>
    );
  }

  const frozenRowHeight = visibleRows
    .filter((r) => r < activeTab.frozenRows)
    .reduce((acc, r) => acc + (activeTab.rowHeights[r] || DEFAULT_ROW_HEIGHT), 0);
  const frozenColWidth = visibleCols
    .filter((c) => c < activeTab.frozenCols)
    .reduce((acc, c) => acc + (activeTab.colWidths[c] || DEFAULT_COL_WIDTH), 0);

  // Menu definition for Desktop Menubar & Mobile Bottom Sheet
  const menus: Array<{
    id: string;
    label: string;
    items: Array<{ label: string; action: () => void; disabled?: boolean }>;
  }> = [
    {
      id: 'file',
      label: 'File',
      items: [
        { label: 'New worksheet', action: addWorksheetTab, disabled: readOnly },
        {
          label: 'Rename worksheet',
          action: () => {
            setRenamingTabId(activeTab.id);
            setTabNameDraft(activeTab.name);
          },
          disabled: readOnly,
        },
        {
          label: 'Delete worksheet',
          action: () => setDeleteTabTarget(activeTab),
          disabled: readOnly || workbook.tabs.length <= 1,
        },
        { label: 'Export CSV', action: exportCsv },
        {
          label: 'Change & Sync History',
          action: () => {
            setHistoryDrawerOpen(true);
            void loadSheetHistory();
          },
        },
        { label: 'Print sheet', action: () => window.print() },
        ...(sheet.sourceType === 'google_sheet'
          ? [
              { label: 'Refresh from Google Sheets', action: () => void handleRefreshFromGoogle(false) },
              ...(!readOnly
                ? [{ label: 'Save & Sync to Google Sheets', action: () => setSyncConfirmOpen(true) }]
                : []),
            ]
          : []),
      ],
    },
    {
      id: 'edit',
      label: 'Edit',
      items: [
        { label: 'Undo (Ctrl+Z)', action: handleUndo, disabled: readOnly || undoStack.length === 0 },
        { label: 'Redo (Ctrl+Y)', action: handleRedo, disabled: readOnly || redoStack.length === 0 },
        { label: 'Copy (Ctrl+C)', action: () => void copySelection(false) },
        { label: 'Cut (Ctrl+X)', action: () => void copySelection(true), disabled: readOnly },
        { label: 'Paste (Ctrl+V)', action: () => void pasteAtAnchor(), disabled: readOnly },
        { label: 'Find & Replace (Ctrl+H)', action: () => setFindModalOpen(true) },
      ],
    },
    {
      id: 'view',
      label: 'View',
      items: [
        {
          label: 'Freeze 1 header row',
          action: () => mutateWorkbook((_wb, tab) => { tab.frozenRows = 1; }),
          disabled: readOnly,
        },
        {
          label: 'Freeze up to active row',
          action: () => mutateWorkbook((_wb, tab) => { tab.frozenRows = anchor.row + 1; }),
          disabled: readOnly,
        },
        {
          label: 'Freeze 1st column',
          action: () => mutateWorkbook((_wb, tab) => { tab.frozenCols = 1; }),
          disabled: readOnly,
        },
        {
          label: 'Unfreeze all panes',
          action: () => mutateWorkbook((_wb, tab) => { tab.frozenRows = 0; tab.frozenCols = 0; }),
          disabled: readOnly,
        },
        {
          label: 'Unhide all rows & columns',
          action: () => mutateWorkbook((_wb, tab) => { tab.hiddenRows = []; tab.hiddenCols = []; }),
          disabled: readOnly,
        },
      ],
    },
    {
      id: 'insert',
      label: 'Insert',
      items: [
        { label: 'Insert row above', action: () => insertRow(anchor.row), disabled: readOnly },
        { label: 'Insert row below', action: () => insertRow(anchor.row + 1), disabled: readOnly },
        { label: 'Insert column left', action: () => insertCol(anchor.col), disabled: readOnly },
        { label: 'Insert column right', action: () => insertCol(anchor.col + 1), disabled: readOnly },
        { label: 'Delete active row', action: () => deleteRow(anchor.row), disabled: readOnly },
        { label: 'Delete active column', action: () => deleteCol(anchor.col), disabled: readOnly },
      ],
    },
    {
      id: 'format',
      label: 'Format',
      items: [
        { label: 'Bold (Ctrl+B)', action: () => applyStyleToSelection({ bold: !activeCellStyle.bold }), disabled: readOnly },
        { label: 'Italic (Ctrl+I)', action: () => applyStyleToSelection({ italic: !activeCellStyle.italic }), disabled: readOnly },
        { label: 'Wrap text', action: () => applyStyleToSelection({ wrap: !activeCellStyle.wrap }), disabled: readOnly },
        { label: 'Merge / Unmerge cells', action: toggleMergeSelection, disabled: readOnly },
        { label: 'Conditional formatting...', action: () => setCfDrawerOpen(true) },
      ],
    },
    {
      id: 'data',
      label: 'Data',
      items: [
        { label: `Sort col ${colIndexToLetter(anchor.col)} A → Z`, action: () => sortByColumn(anchor.col, 'asc'), disabled: readOnly },
        { label: `Sort col ${colIndexToLetter(anchor.col)} Z → A`, action: () => sortByColumn(anchor.col, 'desc'), disabled: readOnly },
        { label: showFilterRow ? 'Hide column filters' : 'Show column filters', action: () => setShowFilterRow((v) => !v) },
        {
          label: 'Clear all filters',
          action: () => mutateWorkbook((_wb, tab) => { tab.filters = {}; }),
          disabled: readOnly,
        },
      ],
    },
    {
      id: 'help',
      label: 'Help',
      items: [
        { label: 'Keyboard shortcuts', action: () => setShortcutsOpen(true) },
        {
          label: 'Supported formulas guide',
          action: () =>
            onToast(
              'info',
              'Supports SUM, AVERAGE, MIN, MAX, COUNT, COUNTA, SUMIF, SUMIFS, COUNTIF, COUNTIFS, IF, IFERROR, IFNA, AND, OR, VLOOKUP, XLOOKUP, INDEX, MATCH, CONCAT, PROPER, SUBSTITUTE, ROUND, LARGE, SMALL, DATE, TODAY.'
            ),
        },
      ],
    },
  ];

  return (
    <div
      className="flex flex-col h-full bg-[#e6ebf0] overflow-hidden"
      onClick={() => {
        setOpenMenu(null);
        setContextMenu(null);
      }}
    >
      {/* Top Editor Header */}
      <header className="no-print flex items-center justify-between gap-2 px-3 sm:px-4 h-14 border-b border-slate-300 bg-[#f4f6f9] shrink-0">
        <div className="flex items-center gap-2 sm:gap-2.5 min-w-0">
          <button
            type="button"
            onClick={() => void handleBackWithFlush()}
            aria-label="Back to sheets list"
            className="min-h-[38px] min-w-[38px] flex items-center justify-center rounded-lg border border-slate-300 bg-white text-slate-700 hover:bg-slate-100 shrink-0"
          >
            <ArrowLeft className="w-4 h-4" />
          </button>

          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <h1 className="text-sm sm:text-base font-bold text-slate-900 truncate">
                {sheet.alias}
              </h1>
              {sheet.isPrimary && (
                <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-teal-800 whitespace-nowrap">
                  <Star className="w-3 h-3 fill-teal-700 text-teal-700" />
                  <span className="hidden sm:inline">Primary</span>
                </span>
              )}
              {readOnly && (
                <button
                  type="button"
                  onClick={() => void handleUnlockEditing()}
                  className="inline-flex items-center gap-1 text-xs font-semibold text-amber-800 hover:text-teal-800 underline whitespace-nowrap"
                >
                  <Lock className="w-3 h-3" />
                  Unlock Editing
                </button>
              )}
            </div>
            <p className="text-[11px] text-slate-600 truncate">
              {sheet.originalTitle} ·{' '}
              {saveState === 'saving'
                ? 'Saving & syncing...'
                : saveState === 'synced_google'
                  ? `Live synced to Google Sheets${
                      sheet.lastSyncedAt
                        ? ` · ${new Date(sheet.lastSyncedAt).toLocaleTimeString([], {
                            hour: '2-digit',
                            minute: '2-digit',
                          })}`
                        : ''
                    }`
                  : saveState === 'unsynced'
                    ? googleConnected
                      ? 'Saved locally · Sync ready'
                      : 'Saved · Connect Google for live sync'
                    : saveState === 'error'
                      ? 'Save retry needed'
                      : 'Saved'}
              {activeTab.frozenRows > 0 || activeTab.frozenCols > 0
                ? ` · Frozen ${activeTab.frozenRows}R / ${activeTab.frozenCols}C`
                : ''}
            </p>
          </div>
        </div>

        <div className="flex items-center gap-1 sm:gap-2 shrink-0">
          <button
            type="button"
            onClick={() => {
              setHistoryDrawerOpen(true);
              void loadSheetHistory();
            }}
            aria-label="Open change and sync history"
            className="inline-flex items-center gap-1.5 min-h-[36px] px-2 sm:px-2.5 rounded-lg border border-slate-300 bg-white text-xs font-medium text-slate-700 hover:bg-slate-100 whitespace-nowrap shrink-0"
          >
            <History className="w-3.5 h-3.5 text-slate-700 shrink-0" />
            <span className="hidden md:inline">History</span>
            {historyEntries.length > 0 && (
              <span className="font-mono text-[11px] font-bold text-teal-800">
                {historyEntries.length}
              </span>
            )}
          </button>

          <button
            type="button"
            onClick={() => setFollowUpDrawerOpen(true)}
            aria-label="Configure follow-up routine"
            className={`inline-flex items-center gap-1.5 min-h-[36px] px-2 sm:px-3 rounded-lg border text-xs font-semibold transition-colors whitespace-nowrap shrink-0 ${
              sheet.followUpRoutine?.enabled
                ? 'border-teal-600 bg-teal-50 text-teal-900 hover:bg-teal-100'
                : 'border-slate-300 bg-white text-slate-700 hover:bg-slate-100'
            }`}
          >
            <Bell className="w-3.5 h-3.5 text-teal-700 shrink-0" />
            <span className="hidden sm:inline">
              {sheet.followUpRoutine?.enabled ? 'Follow-Up ON' : 'Follow-Up'}
            </span>
          </button>

          {sheet.sourceType === 'google_sheet' && (
            <>
              <button
                type="button"
                onClick={() => void handleToggleAutoSync()}
                title="Automatically push every cell edit back to Google Sheets"
                className={`hidden lg:inline-flex items-center gap-1.5 min-h-[36px] px-2.5 rounded-lg border text-xs font-medium whitespace-nowrap shrink-0 ${
                  sheet.autoSyncGoogle !== false
                    ? 'border-emerald-600/40 bg-emerald-50 text-emerald-800'
                    : 'border-slate-300 bg-white text-slate-600'
                }`}
              >
                <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                {sheet.autoSyncGoogle !== false ? 'Live Sync ON' : 'Live Sync OFF'}
              </button>
              <button
                type="button"
                disabled={refreshing}
                onClick={() => void handleRefreshFromGoogle(false)}
                aria-label="Refresh from Google Sheets"
                className="inline-flex items-center gap-1.5 min-h-[36px] px-2 sm:px-3 rounded-lg border border-slate-300 bg-white text-xs font-medium text-slate-700 hover:bg-slate-100 whitespace-nowrap shrink-0"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${refreshing ? 'animate-spin' : ''}`} />
                <span className="hidden md:inline">Refresh</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  if (!googleConnected || googleAuthExpired) {
                    void onConnectGoogle();
                    return;
                  }
                  setSyncConfirmOpen(true);
                }}
                className="inline-flex items-center gap-1.5 min-h-[36px] px-2.5 sm:px-3.5 rounded-lg bg-teal-700 hover:bg-teal-800 text-white text-xs font-semibold transition-colors whitespace-nowrap shrink-0"
              >
                <CloudUpload className="w-3.5 h-3.5" />
                <span className="hidden sm:inline">
                  {googleConnected && !googleAuthExpired ? 'Sync Now' : 'Connect Google'}
                </span>
                <span className="sm:hidden">Sync</span>
              </button>
            </>
          )}

          {sheet.sourceType !== 'google_sheet' && (
            <button
              type="button"
              onClick={exportCsv}
              aria-label="Export CSV"
              className="inline-flex items-center gap-1.5 min-h-[36px] px-2.5 sm:px-3.5 rounded-lg bg-teal-700 hover:bg-teal-800 text-white text-xs font-semibold whitespace-nowrap shrink-0"
            >
              <Download className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">Export CSV</span>
            </button>
          )}

          {/* Mobile Menu Trigger */}
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              setMobileMenuOpen(true);
            }}
            aria-label="Open spreadsheet menus"
            className="md:hidden min-h-[36px] min-w-[36px] flex items-center justify-center rounded-lg border border-slate-300 bg-white text-slate-700 shrink-0"
          >
            <Menu className="w-4 h-4" />
          </button>
        </div>
      </header>

      {/* Google Sheets Live Sync Warning / Re-auth Strip */}
      {syncErrorNotice && (
        <div
          role="status"
          className="no-print flex flex-wrap items-center justify-between gap-2 px-3 sm:px-4 py-2 bg-amber-50 border-b border-amber-300 text-xs text-amber-900 shrink-0"
        >
          <span className="flex items-center gap-2 min-w-0">
            <AlertTriangle className="w-4 h-4 text-amber-700 shrink-0" />
            <span className="truncate">{syncErrorNotice}</span>
          </span>
          <div className="flex items-center gap-2 shrink-0">
            {googleAuthExpired ? (
              <button
                type="button"
                onClick={() => void onConnectGoogle()}
                className="px-2.5 py-1 rounded bg-teal-700 text-white font-semibold hover:bg-teal-800"
              >
                Reconnect Google
              </button>
            ) : (
              <button
                type="button"
                onClick={() => {
                  if (workbook) void persistWorkbookNow(workbook);
                }}
                className="px-2.5 py-1 rounded bg-white border border-amber-400 text-amber-900 font-semibold hover:bg-amber-100"
              >
                Retry Sync
              </button>
            )}
          </div>
        </div>
      )}

      {/* Desktop Spreadsheet Menu Bar (File, Edit, View, Insert, Format, Data, Help) */}
      <div className="no-print hidden md:flex items-center gap-1 px-3 h-9 border-b border-slate-300 bg-[#f4f6f9] text-xs shrink-0 relative z-30">
        {menus.map((menu) => (
          <div key={menu.id} className="relative">
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                setOpenMenu((prev) => (prev === menu.id ? null : menu.id));
              }}
              className={`px-2.5 py-1 rounded font-medium transition-colors ${
                openMenu === menu.id
                  ? 'bg-slate-200 text-slate-900'
                  : 'text-slate-700 hover:bg-slate-200/70'
              }`}
            >
              {menu.label}
            </button>

            {openMenu === menu.id && (
              <div
                onClick={(e) => e.stopPropagation()}
                className="absolute left-0 top-full mt-1 w-56 rounded-lg bg-white border border-slate-300 shadow-xl py-1 z-40"
              >
                {menu.items.map((item) => (
                  <button
                    key={item.label}
                    type="button"
                    disabled={item.disabled}
                    onClick={() => {
                      item.action();
                      setOpenMenu(null);
                    }}
                    className="w-full text-left px-3.5 py-2 text-xs text-slate-700 hover:bg-slate-100 disabled:opacity-40 disabled:pointer-events-none"
                  >
                    {item.label}
                  </button>
                ))}
              </div>
            )}
          </div>
        ))}
      </div>

      {/* Sticky Formatting Toolbar */}
      <div className="no-print flex items-center gap-1 px-2.5 py-1.5 border-b border-slate-300 bg-white overflow-x-auto shrink-0">
        <button
          type="button"
          onClick={handleUndo}
          disabled={readOnly || undoStack.length === 0}
          aria-label="Undo"
          title="Undo (Ctrl+Z)"
          className="p-1.5 rounded hover:bg-slate-100 text-slate-700 disabled:opacity-35 shrink-0"
        >
          <Undo2 className="w-4 h-4" />
        </button>
        <button
          type="button"
          onClick={handleRedo}
          disabled={readOnly || redoStack.length === 0}
          aria-label="Redo"
          title="Redo (Ctrl+Y)"
          className="p-1.5 rounded hover:bg-slate-100 text-slate-700 disabled:opacity-35 shrink-0"
        >
          <Redo2 className="w-4 h-4" />
        </button>

        <div className="h-5 w-px bg-slate-200 mx-1 shrink-0" />

        {/* Font family & size */}
        <select
          aria-label="Font family"
          disabled={readOnly}
          value={activeCellStyle.fontFamily || FONT_FAMILIES[0].value}
          onChange={(e) => applyStyleToSelection({ fontFamily: e.target.value })}
          className="h-7 px-1.5 rounded border border-slate-300 bg-white text-xs text-slate-800 shrink-0"
        >
          {FONT_FAMILIES.map((f) => (
            <option key={f.label} value={f.value} className="bg-white">
              {f.label}
            </option>
          ))}
        </select>

        <select
          aria-label="Font size"
          disabled={readOnly}
          value={activeCellStyle.fontSize || 13}
          onChange={(e) => applyStyleToSelection({ fontSize: Number(e.target.value) })}
          className="h-7 w-14 px-1 rounded border border-slate-300 bg-white text-xs text-slate-800 shrink-0"
        >
          {[10, 11, 12, 13, 14, 16, 18, 20, 24].map((sz) => (
            <option key={sz} value={sz} className="bg-white">
              {sz}
            </option>
          ))}
        </select>

        <div className="h-5 w-px bg-slate-200 mx-1 shrink-0" />

        {/* Bold / Italic / Underline */}
        <button
          type="button"
          disabled={readOnly}
          onClick={() => applyStyleToSelection({ bold: !activeCellStyle.bold })}
          aria-label="Bold"
          className={`p-1.5 rounded shrink-0 ${
            activeCellStyle.bold
              ? 'bg-teal-100 text-teal-900'
              : 'text-slate-700 hover:bg-slate-100'
          }`}
        >
          <Bold className="w-4 h-4" />
        </button>
        <button
          type="button"
          disabled={readOnly}
          onClick={() => applyStyleToSelection({ italic: !activeCellStyle.italic })}
          aria-label="Italic"
          className={`p-1.5 rounded shrink-0 ${
            activeCellStyle.italic
              ? 'bg-teal-100 text-teal-900'
              : 'text-slate-700 hover:bg-slate-100'
          }`}
        >
          <Italic className="w-4 h-4" />
        </button>
        <button
          type="button"
          disabled={readOnly}
          onClick={() => applyStyleToSelection({ underline: !activeCellStyle.underline })}
          aria-label="Underline"
          className={`p-1.5 rounded shrink-0 ${
            activeCellStyle.underline
              ? 'bg-teal-100 text-teal-900'
              : 'text-slate-700 hover:bg-slate-100'
          }`}
        >
          <Underline className="w-4 h-4" />
        </button>

        {/* Text color & Fill color */}
        <label
          title="Text color"
          className="relative p-1.5 rounded hover:bg-slate-100 cursor-pointer text-slate-700 shrink-0"
        >
          <Type className="w-4 h-4" />
          <input
            type="color"
            disabled={readOnly}
            aria-label="Text color"
            value={activeCellStyle.color || '#0f172a'}
            onChange={(e) => applyStyleToSelection({ color: e.target.value })}
            className="sr-only"
          />
        </label>
        <label
          title="Cell background color"
          className="relative p-1.5 rounded hover:bg-slate-100 cursor-pointer text-slate-700 shrink-0"
        >
          <PaintBucket className="w-4 h-4" />
          <input
            type="color"
            disabled={readOnly}
            aria-label="Cell fill color"
            value={activeCellStyle.backgroundColor || '#ffffff'}
            onChange={(e) => applyStyleToSelection({ backgroundColor: e.target.value })}
            className="sr-only"
          />
        </label>

        {/* Borders */}
        <select
          aria-label="Border style"
          disabled={readOnly}
          value={activeCellStyle.border || 'none'}
          onChange={(e) => applyStyleToSelection({ border: e.target.value as BorderStyle })}
          className="h-7 px-1.5 rounded border border-slate-300 bg-white text-xs text-slate-800 shrink-0"
        >
          <option value="none" className="bg-white">Border: Default</option>
          <option value="all" className="bg-white">Border: Solid</option>
          <option value="bottom" className="bg-white">Border: Bottom</option>
        </select>

        <div className="h-5 w-px bg-slate-200 mx-1 shrink-0" />

        {/* Alignment & Wrap */}
        <button
          type="button"
          disabled={readOnly}
          onClick={() => applyStyleToSelection({ align: 'left' })}
          aria-label="Align left"
          className="p-1.5 rounded hover:bg-slate-100 text-slate-700 shrink-0"
        >
          <AlignLeft className="w-4 h-4" />
        </button>
        <button
          type="button"
          disabled={readOnly}
          onClick={() => applyStyleToSelection({ align: 'center' })}
          aria-label="Align center"
          className="p-1.5 rounded hover:bg-slate-100 text-slate-700 shrink-0"
        >
          <AlignCenter className="w-4 h-4" />
        </button>
        <button
          type="button"
          disabled={readOnly}
          onClick={() => applyStyleToSelection({ align: 'right' })}
          aria-label="Align right"
          className="p-1.5 rounded hover:bg-slate-100 text-slate-700 shrink-0"
        >
          <AlignRight className="w-4 h-4" />
        </button>
        <button
          type="button"
          disabled={readOnly}
          onClick={() => applyStyleToSelection({ wrap: !activeCellStyle.wrap })}
          aria-label="Wrap text"
          className={`p-1.5 rounded shrink-0 ${
            activeCellStyle.wrap
              ? 'bg-teal-100 text-teal-900'
              : 'text-slate-700 hover:bg-slate-100'
          }`}
        >
          <WrapText className="w-4 h-4" />
        </button>
        <button
          type="button"
          disabled={readOnly}
          onClick={toggleMergeSelection}
          aria-label="Merge or unmerge cells"
          title="Merge / Unmerge selected cells"
          className="p-1.5 rounded hover:bg-slate-100 text-slate-700 shrink-0"
        >
          <Merge className="w-4 h-4" />
        </button>

        <div className="h-5 w-px bg-slate-200 mx-1 shrink-0" />

        {/* Number formatting & decimals */}
        <select
          aria-label="Number format"
          disabled={readOnly}
          value={activeCellStyle.numberFormat || 'general'}
          onChange={(e) =>
            applyStyleToSelection({ numberFormat: e.target.value as NumberFormatType })
          }
          className="h-7 px-1.5 rounded border border-slate-300 bg-white text-xs text-slate-800 shrink-0"
        >
          <option value="general" className="bg-white">General</option>
          <option value="number" className="bg-white">1,234.00</option>
          <option value="currency" className="bg-white">$ Currency</option>
          <option value="percent" className="bg-white">% Percent</option>
          <option value="date" className="bg-white">Date</option>
          <option value="time" className="bg-white">Time</option>
        </select>

        <button
          type="button"
          disabled={readOnly}
          onClick={() => adjustDecimals(-1)}
          aria-label="Decrease decimals"
          title="Decrease decimals"
          className="px-1.5 h-7 rounded text-xs font-mono text-slate-700 hover:bg-slate-100 shrink-0"
        >
          .0
        </button>
        <button
          type="button"
          disabled={readOnly}
          onClick={() => adjustDecimals(1)}
          aria-label="Increase decimals"
          title="Increase decimals"
          className="px-1.5 h-7 rounded text-xs font-mono text-slate-700 hover:bg-slate-100 shrink-0"
        >
          .00
        </button>

        <div className="h-5 w-px bg-slate-200 mx-1 shrink-0" />

        {/* Freeze, Sort, Filter, Conditional Formatting, Find */}
        <button
          type="button"
          disabled={readOnly}
          onClick={() =>
            mutateWorkbook((_wb, tab) => {
              tab.frozenRows = tab.frozenRows > 0 ? 0 : Math.max(1, anchor.row + 1);
            })
          }
          aria-label="Toggle freeze rows"
          title="Freeze / Unfreeze top rows"
          className={`inline-flex items-center gap-1 px-2 h-7 rounded text-xs font-medium shrink-0 whitespace-nowrap ${
            activeTab.frozenRows > 0
              ? 'bg-teal-100 text-teal-900'
              : 'text-slate-700 hover:bg-slate-100'
          }`}
        >
          <Rows3 className="w-3.5 h-3.5" />
          <span className="hidden lg:inline">Freeze Row</span>
        </button>
        <button
          type="button"
          disabled={readOnly}
          onClick={() =>
            mutateWorkbook((_wb, tab) => {
              tab.frozenCols = tab.frozenCols > 0 ? 0 : Math.max(1, anchor.col + 1);
            })
          }
          aria-label="Toggle freeze columns"
          title="Freeze / Unfreeze left columns"
          className={`inline-flex items-center gap-1 px-2 h-7 rounded text-xs font-medium shrink-0 whitespace-nowrap ${
            activeTab.frozenCols > 0
              ? 'bg-teal-100 text-teal-900'
              : 'text-slate-700 hover:bg-slate-100'
          }`}
        >
          <Columns3 className="w-3.5 h-3.5" />
          <span className="hidden lg:inline">Freeze Col</span>
        </button>

        <button
          type="button"
          disabled={readOnly}
          onClick={() => sortByColumn(anchor.col, 'asc')}
          aria-label="Sort A to Z"
          title="Sort column A → Z"
          className="p-1.5 rounded hover:bg-slate-100 text-slate-700 shrink-0"
        >
          <ArrowDownAZ className="w-4 h-4" />
        </button>
        <button
          type="button"
          disabled={readOnly}
          onClick={() => sortByColumn(anchor.col, 'desc')}
          aria-label="Sort Z to A"
          title="Sort column Z → A"
          className="p-1.5 rounded hover:bg-slate-100 text-slate-700 shrink-0"
        >
          <ArrowUpZA className="w-4 h-4" />
        </button>
        <button
          type="button"
          onClick={() => setShowFilterRow((v) => !v)}
          aria-label="Toggle column filters"
          title="Column filters"
          className={`p-1.5 rounded shrink-0 ${
            showFilterRow
              ? 'bg-teal-100 text-teal-900'
              : 'text-slate-700 hover:bg-slate-100'
          }`}
        >
          <Filter className="w-4 h-4" />
        </button>

        <button
          type="button"
          onClick={() => setCfDrawerOpen(true)}
          className="inline-flex items-center gap-1 px-2.5 h-7 rounded border border-slate-300 bg-white text-xs font-medium text-slate-800 hover:bg-slate-50 shrink-0 whitespace-nowrap"
        >
          <SlidersHorizontal className="w-3.5 h-3.5 text-teal-700" />
          <span>Conditional ({activeTab.conditionalRules.length})</span>
        </button>

        <button
          type="button"
          onClick={() => setFindModalOpen(true)}
          aria-label="Find and replace"
          title="Find & Replace (Ctrl+H)"
          className="p-1.5 rounded hover:bg-slate-100 text-slate-700 shrink-0"
        >
          <Search className="w-4 h-4" />
        </button>
        <button
          type="button"
          onClick={() => window.print()}
          aria-label="Print sheet"
          title="Print"
          className="p-1.5 rounded hover:bg-slate-100 text-slate-700 shrink-0"
        >
          <Printer className="w-4 h-4" />
        </button>
      </div>

      {/* Formula Bar */}
      <div className="no-print flex items-center gap-2 px-3 h-10 border-b border-slate-300 bg-[#f4f6f9] shrink-0">
        <div
          data-testid="active-cell-address"
          className="w-20 h-7 px-2 rounded bg-white border border-slate-300 flex items-center justify-center font-mono text-xs font-semibold text-slate-800 shrink-0"
        >
          {formatRangeAddress(selectionBounds)}
        </div>
        <span className="font-mono text-xs italic font-semibold text-slate-500 select-none">fx</span>
        <input
          type="text"
          aria-label="Formula bar"
          readOnly={readOnly}
          value={editingCell ? editDraft : formulaBarValue}
          onFocus={() => {
            if (readOnly) return;
            formulaEditTargetRef.current = { row: anchor.row, col: anchor.col, dirty: false };
          }}
          onChange={(e) => {
            if (readOnly) return;
            if (!formulaEditTargetRef.current) {
              formulaEditTargetRef.current = { row: anchor.row, col: anchor.col, dirty: true };
            } else {
              formulaEditTargetRef.current.dirty = true;
            }
            setFormulaBarValue(e.target.value);
            if (editingCell) setEditDraft(e.target.value);
          }}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !readOnly) {
              e.preventDefault();
              const target = formulaEditTargetRef.current || { row: anchor.row, col: anchor.col };
              formulaEditTargetRef.current = null;
              commitEdit(target.row, target.col, e.currentTarget.value);
              e.currentTarget.blur();
            } else if (e.key === 'Escape') {
              e.preventDefault();
              formulaEditTargetRef.current = null;
              setFormulaBarValue(activeTab.cells[activeCellKey] ?? '');
              e.currentTarget.blur();
            }
          }}
          onBlur={(e) => {
            const target = formulaEditTargetRef.current;
            formulaEditTargetRef.current = null;
            if (!readOnly && target?.dirty) {
              const targetKey = `${target.row},${target.col}`;
              if (e.currentTarget.value !== (activeTab.cells[targetKey] ?? '')) {
                commitEdit(target.row, target.col, e.currentTarget.value);
              }
            }
          }}
          placeholder={readOnly ? 'Read-only cell' : 'Enter value or formula (e.g. =SUM(A1:A5))'}
          className="flex-1 min-w-0 h-7 px-2.5 rounded bg-white border border-slate-300 text-xs font-mono text-slate-900 focus:outline-none focus:ring-1 focus:ring-teal-600"
        />
      </div>

      {/* Unsupported Google Sheets Formula Safe Preservation Notice */}
      {activeCellEval?.unsupportedFormula && (
        <div
          role="status"
          className="no-print flex items-center gap-2 px-4 py-2 bg-amber-50 border-b border-amber-300 text-xs text-amber-900 shrink-0"
        >
          <AlertTriangle className="w-4 h-4 shrink-0" />
          <span>{activeCellEval.warning}</span>
        </div>
      )}

      {/* Optional Column Filter Bar */}
      {showFilterRow && (
        <div className="no-print flex items-center gap-2 px-3 py-2 bg-[#f4f6f9] border-b border-slate-300 overflow-x-auto shrink-0">
          <span className="text-xs font-semibold text-slate-600 whitespace-nowrap">
            Filters:
          </span>
          {visibleCols.slice(0, 12).map((c) => (
            <input
              key={c}
              type="text"
              value={activeTab.filters?.[c] || ''}
              onChange={(e) => {
                const val = e.target.value;
                setWorkbook((prev) => {
                  if (!prev) return prev;
                  const next = cloneWorkbook(prev);
                  const t = next.tabs.find((x) => x.id === next.activeTabId);
                  if (t) {
                    if (!t.filters) t.filters = {};
                    if (val) t.filters[c] = val;
                    else delete t.filters[c];
                  }
                  return next;
                });
              }}
              placeholder={`Col ${colIndexToLetter(c)}`}
              aria-label={`Filter column ${colIndexToLetter(c)}`}
              className="w-24 h-7 px-2 rounded border border-slate-300 bg-white text-xs text-slate-900 shrink-0"
            />
          ))}
        </div>
      )}

      {/* Virtualized Excel-like Grid Viewport */}
      <div
        ref={scrollRef}
        tabIndex={0}
        onKeyDown={handleGridKeyDown}
        onScroll={(e) => {
          const el = e.currentTarget;
          setScrollPos({ top: el.scrollTop, left: el.scrollLeft });
        }}
        data-testid="spreadsheet-grid"
        className="flex-1 overflow-auto sheet-scroll relative bg-[#e6ebf0] focus:outline-none select-none"
      >
        <div
          style={{
            width: ROW_HEADER_WIDTH + totalWidth,
            height: COL_HEADER_HEIGHT + totalHeight,
            position: 'relative',
          }}
        >
          {/* Top-left corner selector */}
          <button
            type="button"
            onClick={() => {
              setAnchor({ row: 0, col: 0 });
              setFocusCell({ row: activeTab.rowCount - 1, col: activeTab.colCount - 1 });
            }}
            aria-label="Select entire worksheet"
            style={{ width: ROW_HEADER_WIDTH, height: COL_HEADER_HEIGHT }}
            className="sticky top-0 left-0 z-30 bg-[#f4f6f9] border-r border-b border-slate-300 flex items-center justify-center text-slate-500"
          >
            <Grid className="w-3.5 h-3.5" />
          </button>

          {/* Column Headers (Sticky Top) */}
          {renderedCols.map((c) => {
            const left = ROW_HEADER_WIDTH + (colOffsets.get(c) ?? 0);
            const width = activeTab.colWidths[c] || DEFAULT_COL_WIDTH;
            const isFrozenCol = c < activeTab.frozenCols;
            const isColSelected = c >= selectionBounds.startCol && c <= selectionBounds.endCol;

            return (
              <div
                key={`ch_${c}`}
                onClick={() => {
                  setAnchor({ row: 0, col: c });
                  setFocusCell({ row: activeTab.rowCount - 1, col: c });
                }}
                onContextMenu={(e) => {
                  e.preventDefault();
                  setContextMenu({ x: e.clientX, y: e.clientY, row: anchor.row, col: c });
                }}
                style={{
                  position: isFrozenCol ? 'sticky' : 'absolute',
                  top: 0,
                  left: isFrozenCol ? left : left,
                  width,
                  height: COL_HEADER_HEIGHT,
                  zIndex: isFrozenCol ? 28 : 20,
                  marginTop: isFrozenCol ? -COL_HEADER_HEIGHT : 0,
                }}
                className={`border-r border-b border-slate-300 flex items-center justify-center text-xs font-semibold font-mono cursor-pointer ${
                  isColSelected
                    ? 'bg-teal-50 text-teal-800'
                    : 'bg-[#f4f6f9] text-slate-600'
                }`}
              >
                <span>{colIndexToLetter(c)}</span>
                {/* Resize column handle */}
                {!readOnly && (
                  <div
                    onMouseDown={(e) => {
                      e.stopPropagation();
                      resizeRef.current = {
                        kind: 'col',
                        index: c,
                        startPos: e.clientX,
                        startSize: width,
                      };
                    }}
                    className="absolute right-0 top-0 bottom-0 w-1.5 cursor-col-resize hover:bg-teal-500"
                  />
                )}
              </div>
            );
          })}

          {/* Row Headers (Sticky Left) */}
          {renderedRows.map((r) => {
            const top = COL_HEADER_HEIGHT + (rowOffsets.get(r) ?? 0);
            const height = activeTab.rowHeights[r] || DEFAULT_ROW_HEIGHT;
            const isFrozenRow = r < activeTab.frozenRows;
            const isRowSelected = r >= selectionBounds.startRow && r <= selectionBounds.endRow;

            return (
              <div
                key={`rh_${r}`}
                onClick={() => {
                  setAnchor({ row: r, col: 0 });
                  setFocusCell({ row: r, col: activeTab.colCount - 1 });
                }}
                onContextMenu={(e) => {
                  e.preventDefault();
                  setContextMenu({ x: e.clientX, y: e.clientY, row: r, col: anchor.col });
                }}
                style={{
                  position: 'absolute',
                  top: isFrozenRow ? scrollPos.top + top : top,
                  left: scrollPos.left,
                  width: ROW_HEADER_WIDTH,
                  height,
                  zIndex: isFrozenRow ? 26 : 19,
                }}
                className={`border-r border-b border-slate-300 flex items-center justify-center text-[11px] font-mono tabular-nums cursor-pointer ${
                  isRowSelected
                    ? 'bg-teal-50 text-teal-800 font-semibold'
                    : 'bg-[#f4f6f9] text-slate-500'
                }`}
              >
                <span>{r + 1}</span>
                {!readOnly && (
                  <div
                    onMouseDown={(e) => {
                      e.stopPropagation();
                      resizeRef.current = {
                        kind: 'row',
                        index: r,
                        startPos: e.clientY,
                        startSize: height,
                      };
                    }}
                    className="absolute left-0 right-0 bottom-0 h-1.5 cursor-row-resize hover:bg-teal-500"
                  />
                )}
              </div>
            );
          })}

          {/* Virtualized Cells */}
          {renderedRows.map((r) => {
            const baseTop = COL_HEADER_HEIGHT + (rowOffsets.get(r) ?? 0);
            const rowH = activeTab.rowHeights[r] || DEFAULT_ROW_HEIGHT;
            const isFrozenRow = r < activeTab.frozenRows;

            return renderedCols.map((c) => {
              const merge = getMergeForCell(r, c);
              if (merge && (merge.startRow !== r || merge.startCol !== c)) {
                return null; // covered by merged master cell
              }

              const baseLeft = ROW_HEADER_WIDTH + (colOffsets.get(c) ?? 0);
              let cellW = activeTab.colWidths[c] || DEFAULT_COL_WIDTH;
              let cellH = rowH;
              if (merge) {
                cellW = 0;
                for (let mc = merge.startCol; mc <= merge.endCol; mc++) {
                  cellW += activeTab.colWidths[mc] || DEFAULT_COL_WIDTH;
                }
                cellH = 0;
                for (let mr = merge.startRow; mr <= merge.endRow; mr++) {
                  cellH += activeTab.rowHeights[mr] || DEFAULT_ROW_HEIGHT;
                }
              }

              const isFrozenCol = c < activeTab.frozenCols;
              const key = `${r},${c}`;
              const style: CellStyle = activeTab.styles[key] || {};
              const cond = conditionalStyles.get(key);
              const evalRes = activeEvalMap.get(key);
              const formatted = evalRes
                ? formatDisplayValue(evalRes.value ?? evalRes.displayText, style)
                : '';

              const isAnchor = anchor.row === r && anchor.col === c;
              const isSelected =
                r >= selectionBounds.startRow &&
                r <= selectionBounds.endRow &&
                c >= selectionBounds.startCol &&
                c <= selectionBounds.endCol;
              const isEditing = editingCell?.row === r && editingCell?.col === c;

              const isNumeric = typeof evalRes?.value === 'number';
              const textAlign = style.align || (isNumeric ? 'right' : 'left');
              const bgColor = cond?.backgroundColor || style.backgroundColor;
              const txtColor = cond?.textColor || style.color;

              const computedTop = isFrozenRow ? scrollPos.top + baseTop : baseTop;
              const computedLeft = isFrozenCol ? scrollPos.left + baseLeft : baseLeft;
              const zIndex = isAnchor
                ? isFrozenRow || isFrozenCol
                  ? 25
                  : 15
                : isFrozenRow && isFrozenCol
                  ? 24
                  : isFrozenRow || isFrozenCol
                    ? 18
                    : 1;

              return (
                <div
                  key={key}
                  data-cell={`${colIndexToLetter(c)}${r + 1}`}
                  onMouseDown={(e) => {
                    if (e.button !== 0) return;
                    if (editingCell && (editingCell.row !== r || editingCell.col !== c)) {
                      commitEdit(editingCell.row, editingCell.col, editDraft);
                    }
                    if (e.shiftKey) {
                      setFocusCell({ row: r, col: c });
                    } else {
                      setAnchor({ row: r, col: c });
                      setFocusCell({ row: r, col: c });
                      setIsDraggingSelect(true);
                    }
                  }}
                  onMouseEnter={() => {
                    if (isDraggingSelect) {
                      setFocusCell({ row: r, col: c });
                    }
                  }}
                  onDoubleClick={() => {
                    if (readOnly) return;
                    setEditingCell({ row: r, col: c });
                    setEditDraft(activeTab.cells[key] ?? '');
                  }}
                  onContextMenu={(e) => {
                    e.preventDefault();
                    setAnchor({ row: r, col: c });
                    setFocusCell({ row: r, col: c });
                    setContextMenu({ x: e.clientX, y: e.clientY, row: r, col: c });
                  }}
                  style={{
                    position: 'absolute',
                    top: computedTop,
                    left: computedLeft,
                    width: cellW,
                    height: cellH,
                    zIndex,
                    backgroundColor: bgColor || undefined,
                    color: txtColor || undefined,
                    fontFamily: style.fontFamily || undefined,
                    fontSize: style.fontSize ? `${style.fontSize}px` : '13px',
                    fontWeight: cond?.bold || style.bold ? 700 : 400,
                    fontStyle: cond?.italic || style.italic ? 'italic' : 'normal',
                    textDecoration: style.underline ? 'underline' : 'none',
                    textAlign,
                    borderBottom:
                      style.border === 'bottom' || style.border === 'all'
                        ? '1.5px solid #334155'
                        : undefined,
                    borderRight:
                      style.border === 'all' ? '1.5px solid #334155' : undefined,
                  }}
                  className={`border-r border-b border-slate-200 px-2 flex items-center overflow-hidden ${
                    !bgColor ? 'bg-white' : ''
                  } ${!txtColor ? 'text-slate-900' : ''} ${
                    isSelected && !isAnchor ? 'ring-1 ring-inset ring-teal-500/40 bg-teal-50/40' : ''
                  } ${isAnchor ? 'ring-2 ring-inset ring-teal-600' : ''} ${
                    isNumeric ? 'tabular-nums' : ''
                  }`}
                >
                  {/* Conditional Data Bar */}
                  {cond?.dataBarPercent !== undefined && (
                    <div
                      aria-hidden="true"
                      style={{
                        width: `${cond.dataBarPercent}%`,
                        backgroundColor: cond.dataBarColor || 'rgba(13, 148, 136, 0.22)',
                      }}
                      className="absolute inset-y-1 left-0.5 rounded-xs pointer-events-none"
                    />
                  )}

                  {isEditing ? (
                    <input
                      type="text"
                      autoFocus
                      value={editDraft}
                      onChange={(e) => setEditDraft(e.target.value)}
                      onBlur={() => commitEdit(r, c, editDraft)}
                      className="w-full h-full bg-white text-slate-900 font-mono text-xs focus:outline-none relative z-10"
                    />
                  ) : (
                    <span
                      className={`w-full relative z-10 ${
                        style.wrap ? 'whitespace-normal break-words leading-tight' : 'truncate'
                      } ${evalRes?.error ? 'text-red-700 font-mono text-xs' : ''}`}
                      title={evalRes?.warning || formatted}
                    >
                      {formatted}
                    </span>
                  )}

                  {evalRes?.unsupportedFormula && (
                    <span
                      aria-label="Preserved Google Sheets formula"
                      className="absolute top-0 right-0 w-0 h-0 border-t-[7px] border-t-amber-500 border-l-[7px] border-l-transparent"
                    />
                  )}
                </div>
              );
            });
          })}

          {/* Frozen Pane Divider Lines */}
          {activeTab.frozenRows > 0 && (
            <div
              aria-hidden="true"
              style={{
                position: 'absolute',
                top: scrollPos.top + COL_HEADER_HEIGHT + frozenRowHeight,
                left: 0,
                width: ROW_HEADER_WIDTH + totalWidth,
                height: 2,
                zIndex: 27,
              }}
              className="bg-teal-600/50 pointer-events-none"
            />
          )}
          {activeTab.frozenCols > 0 && (
            <div
              aria-hidden="true"
              style={{
                position: 'absolute',
                top: 0,
                left: scrollPos.left + ROW_HEADER_WIDTH + frozenColWidth,
                width: 2,
                height: COL_HEADER_HEIGHT + totalHeight,
                zIndex: 27,
              }}
              className="bg-teal-600/50 pointer-events-none"
            />
          )}
        </div>
      </div>

      {/* Bottom Worksheet Tabs Bar */}
      <footer className="no-print flex items-center justify-between gap-2 px-3 h-11 border-t border-slate-300 bg-[#f4f6f9] shrink-0">
        <div className="flex items-center gap-1 overflow-x-auto py-1">
          {!readOnly && (
            <button
              type="button"
              onClick={addWorksheetTab}
              aria-label="Add new worksheet"
              title="Add new worksheet"
              className="min-h-[32px] min-w-[32px] flex items-center justify-center rounded-md hover:bg-slate-200 text-slate-600 shrink-0"
            >
              <Plus className="w-4 h-4" />
            </button>
          )}

          {workbook.tabs.map((tab) => {
            const isActive = tab.id === activeTab.id;
            const isRenaming = renamingTabId === tab.id;

            return (
              <div
                key={tab.id}
                className={`flex items-center gap-1 rounded-md px-2.5 h-8 text-xs font-medium transition-colors shrink-0 ${
                  isActive
                    ? 'bg-white text-teal-800 border border-slate-300 shadow-2xs'
                    : 'text-slate-600 hover:bg-slate-200/60'
                }`}
              >
                {isRenaming ? (
                  <div className="flex items-center gap-1">
                    <input
                      type="text"
                      autoFocus
                      value={tabNameDraft}
                      onChange={(e) => setTabNameDraft(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') renameWorksheetTab(tab.id, tabNameDraft);
                        if (e.key === 'Escape') setRenamingTabId(null);
                      }}
                      className="w-24 px-1.5 py-0.5 rounded border border-teal-600 bg-white text-xs text-slate-900"
                    />
                    <button
                      type="button"
                      onClick={() => renameWorksheetTab(tab.id, tabNameDraft)}
                      aria-label="Confirm tab rename"
                      className="text-teal-700"
                    >
                      <Check className="w-3.5 h-3.5" />
                    </button>
                  </div>
                ) : (
                  <button
                    type="button"
                    onClick={() => {
                      if (pendingWorkbookRef.current && !readOnly) {
                        void persistWorkbookNow(pendingWorkbookRef.current);
                      }
                      setWorkbook((prev) => (prev ? { ...prev, activeTabId: tab.id } : prev));
                      setAnchor({ row: 0, col: 0 });
                      setFocusCell({ row: 0, col: 0 });
                      setEditingCell(null);
                    }}
                    onDoubleClick={() => {
                      if (!readOnly) {
                        setRenamingTabId(tab.id);
                        setTabNameDraft(tab.name);
                      }
                    }}
                    className="whitespace-nowrap"
                  >
                    {tab.name}
                  </button>
                )}

                {isActive && !readOnly && workbook.tabs.length > 1 && !isRenaming && (
                  <button
                    type="button"
                    onClick={() => setDeleteTabTarget(tab)}
                    aria-label={`Delete worksheet ${tab.name}`}
                    className="ml-1 text-slate-400 hover:text-red-600"
                  >
                    <Trash2 className="w-3 h-3" />
                  </button>
                )}
              </div>
            );
          })}
        </div>

        <div className="hidden sm:flex items-center gap-3 text-[11px] font-mono tabular-nums text-slate-500 shrink-0">
          <span>
            {formatCellAddress(anchor.row, anchor.col)}
            {activeCellEval?.isFormula ? ' (fx)' : ''}
          </span>
          <span>
            {activeTab.rowCount}×{activeTab.colCount}
          </span>
        </div>
      </footer>

      {/* Context Menu */}
      {contextMenu && (
        <div
          onClick={(e) => e.stopPropagation()}
          style={{ top: Math.min(contextMenu.y, window.innerHeight - 280), left: Math.min(contextMenu.x, window.innerWidth - 210) }}
          className="fixed z-50 w-48 rounded-lg bg-white border border-slate-300 shadow-xl py-1 text-xs"
        >
          <button
            type="button"
            onClick={() => { void copySelection(false); setContextMenu(null); }}
            className="w-full text-left px-3.5 py-2 hover:bg-slate-100 text-slate-700"
          >
            Copy
          </button>
          {!readOnly && (
            <>
              <button
                type="button"
                onClick={() => { void pasteAtAnchor(); setContextMenu(null); }}
                className="w-full text-left px-3.5 py-2 hover:bg-slate-100 text-slate-700"
              >
                Paste
              </button>
              <div className="my-1 border-t border-slate-200" />
              <button
                type="button"
                onClick={() => { insertRow(contextMenu.row); setContextMenu(null); }}
                className="w-full text-left px-3.5 py-2 hover:bg-slate-100 text-slate-700"
              >
                Insert row above
              </button>
              <button
                type="button"
                onClick={() => { deleteRow(contextMenu.row); setContextMenu(null); }}
                className="w-full text-left px-3.5 py-2 hover:bg-slate-100 text-red-700"
              >
                Delete row {contextMenu.row + 1}
              </button>
              <button
                type="button"
                onClick={() => {
                  mutateWorkbook((_wb, tab) => {
                    if (!tab.hiddenRows.includes(contextMenu.row)) tab.hiddenRows.push(contextMenu.row);
                  });
                  setContextMenu(null);
                }}
                className="w-full text-left px-3.5 py-2 hover:bg-slate-100 text-slate-700"
              >
                Hide row {contextMenu.row + 1}
              </button>
              <div className="my-1 border-t border-slate-200" />
              <button
                type="button"
                onClick={() => { insertCol(contextMenu.col); setContextMenu(null); }}
                className="w-full text-left px-3.5 py-2 hover:bg-slate-100 text-slate-700"
              >
                Insert col left
              </button>
              <button
                type="button"
                onClick={() => { deleteCol(contextMenu.col); setContextMenu(null); }}
                className="w-full text-left px-3.5 py-2 hover:bg-slate-100 text-red-700"
              >
                Delete col {colIndexToLetter(contextMenu.col)}
              </button>
              <button
                type="button"
                onClick={() => {
                  mutateWorkbook((_wb, tab) => {
                    if (!tab.hiddenCols.includes(contextMenu.col)) tab.hiddenCols.push(contextMenu.col);
                  });
                  setContextMenu(null);
                }}
                className="w-full text-left px-3.5 py-2 hover:bg-slate-100 text-slate-700"
              >
                Hide col {colIndexToLetter(contextMenu.col)}
              </button>
            </>
          )}
        </div>
      )}

      {/* Mobile Bottom Sheet Menu */}
      {mobileMenuOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Spreadsheet Actions"
          className="fixed inset-0 z-50 flex items-end bg-slate-900/50 backdrop-blur-xs md:hidden"
          onClick={() => setMobileMenuOpen(false)}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-h-[80vh] overflow-y-auto rounded-t-3xl bg-[#f4f6f9] border-t border-slate-300 p-5 space-y-5 shadow-2xl"
          >
            <div className="w-10 h-1.5 rounded-full bg-slate-300 mx-auto" />
            <div className="flex items-center justify-between">
              <h2 className="text-base font-semibold text-slate-900">
                Spreadsheet Menu
              </h2>
              <button
                type="button"
                onClick={() => setMobileMenuOpen(false)}
                aria-label="Close mobile menu"
                className="p-2 text-slate-600"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            {sheet.sourceType === 'google_sheet' && (
              <div className="rounded-xl bg-white border border-slate-300 p-3 flex items-center justify-between gap-2">
                <span className="text-xs font-semibold text-slate-800">
                  Live Auto-Sync to Google Sheets
                </span>
                <button
                  type="button"
                  onClick={() => void handleToggleAutoSync()}
                  className={`px-3 py-1.5 rounded-lg text-xs font-semibold ${
                    sheet.autoSyncGoogle !== false
                      ? 'bg-emerald-100 text-emerald-900'
                      : 'bg-slate-200 text-slate-700'
                  }`}
                >
                  {sheet.autoSyncGoogle !== false ? 'ON' : 'OFF'}
                </button>
              </div>
            )}
            <div className="space-y-4">
              {menus.map((m) => (
                <div key={m.id} className="space-y-1.5">
                  <h3 className="text-xs font-semibold text-slate-500">
                    {m.label}
                  </h3>
                  <div className="grid grid-cols-2 gap-2">
                    {m.items.map((item) => (
                      <button
                        key={item.label}
                        type="button"
                        disabled={item.disabled}
                        onClick={() => {
                          item.action();
                          setMobileMenuOpen(false);
                        }}
                        className="min-h-[42px] px-3 py-2 rounded-lg border border-slate-300 bg-white text-left text-xs font-medium text-slate-800 disabled:opacity-40"
                      >
                        {item.label}
                      </button>
                    ))}
                  </div>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* Conditional Formatting Drawer */}
      <ConditionalFormattingDrawer
        open={cfDrawerOpen}
        rules={activeTab.conditionalRules || []}
        defaultRange={formatRangeAddress(selectionBounds)}
        readOnly={readOnly}
        onChangeRules={(nextRules: ConditionalFormatRule[]) => {
          mutateWorkbook((_wb, tab) => {
            tab.conditionalRules = nextRules;
          });
        }}
        onClose={() => setCfDrawerOpen(false)}
      />

      {/* Follow-Up Routine Configuration Drawer */}
      <FollowUpRoutineDrawer
        open={followUpDrawerOpen}
        sheetAlias={sheet.alias}
        isPrimary={Boolean(sheet.isPrimary)}
        tabs={workbook.tabs}
        activeTab={activeTab}
        currentRoutine={sheet.followUpRoutine ?? null}
        onSetPrimary={handleSetPrimary}
        onSaveRoutine={handleSaveRoutine}
        onClose={() => setFollowUpDrawerOpen(false)}
      />

      {/* Change & Google Sync History Drawer */}
      <SheetHistoryDrawer
        open={historyDrawerOpen}
        sheetAlias={sheet.alias}
        isGoogleSheet={sheet.sourceType === 'google_sheet'}
        entries={historyEntries}
        loading={historyLoading}
        onRefresh={() => void loadSheetHistory()}
        onClose={() => setHistoryDrawerOpen(false)}
      />

      {/* Find & Replace Modal */}
      <FindReplaceModal
        open={findModalOpen}
        readOnly={readOnly}
        onFindNext={(query) => {
          const q = query.trim().toLowerCase();
          const matches: Array<{ r: number; c: number }> = [];
          for (const [k, v] of Object.entries(activeTab.cells)) {
            const ev = activeEvalMap.get(k);
            const txt = `${v} ${ev?.displayText ?? ''}`.toLowerCase();
            if (txt.includes(q)) {
              const [r, c] = k.split(',').map(Number);
              matches.push({ r, c });
            }
          }
          if (matches.length > 0) {
            matches.sort((a, b) => (a.r !== b.r ? a.r - b.r : a.c - b.c));
            const nextMatch =
              matches.find((m) => m.r > anchor.row || (m.r === anchor.row && m.c > anchor.col)) ||
              matches[0];
            setAnchor({ row: nextMatch.r, col: nextMatch.c });
            setFocusCell({ row: nextMatch.r, col: nextMatch.c });
          }
          return matches.length;
        }}
        onReplaceOne={(query, replacement) => {
          const current = activeTab.cells[activeCellKey] ?? '';
          if (!current.toLowerCase().includes(query.toLowerCase())) return false;
          const regex = new RegExp(query.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'gi');
          commitEdit(anchor.row, anchor.col, current.replace(regex, replacement));
          return true;
        }}
        onReplaceAll={(query, replacement) => {
          const regex = new RegExp(query.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'gi');
          let count = 0;
          mutateWorkbook((_wb, tab) => {
            for (const [k, v] of Object.entries(tab.cells)) {
              if (v.toLowerCase().includes(query.toLowerCase())) {
                tab.cells[k] = v.replace(regex, replacement);
                count++;
              }
            }
          });
          return count;
        }}
        onClose={() => setFindModalOpen(false)}
      />

      <ShortcutsModal open={shortcutsOpen} onClose={() => setShortcutsOpen(false)} />

      {/* Explicit User Confirmation Dialog before mutating Google Sheets (Mandatory per workspace-integration) */}
      <ConfirmDialog
        open={syncConfirmOpen}
        title={`Write changes to Google Sheet "${sheet.originalTitle}"?`}
        description={`This will update worksheet "${activeTab.name}" in Google Sheets with your current SheetDesk edits. SheetDesk will check for external conflicts before writing.`}
        confirmLabel="Confirm & Sync"
        variant="primary"
        busy={syncing}
        onConfirm={() => void handleSyncToGoogle(false)}
        onCancel={() => setSyncConfirmOpen(false)}
      />

      {/* Conflict Warning Dialog */}
      <ConfirmDialog
        open={conflictDialogOpen}
        title="External Google Sheet Conflict Detected"
        description={
          conflictMode === 'sync'
            ? `Someone else modified "${sheet.originalTitle}" in Google Sheets since your last sync. Overwriting will replace their recent changes on "${activeTab.name}".`
            : `Your local draft has unsynced edits and "${sheet.originalTitle}" changed externally. Refreshing now will replace your local unsynced edits on "${activeTab.name}".`
        }
        confirmLabel={conflictMode === 'sync' ? 'Overwrite Google Sheet' : 'Discard Local & Refresh'}
        variant="warning"
        busy={syncing || refreshing}
        onConfirm={() =>
          conflictMode === 'sync'
            ? void handleSyncToGoogle(true)
            : void handleRefreshFromGoogle(true)
        }
        onCancel={() => setConflictDialogOpen(false)}
      />

      {/* Delete Worksheet Confirmation */}
      <ConfirmDialog
        open={Boolean(deleteTabTarget)}
        title={`Delete worksheet "${deleteTabTarget?.name}"?`}
        description="This removes the worksheet and all cells inside it from this workbook. You can use Undo immediately if needed."
        confirmLabel="Delete Worksheet"
        variant="danger"
        onConfirm={confirmDeleteWorksheet}
        onCancel={() => setDeleteTabTarget(null)}
      />
    </div>
  );
};
