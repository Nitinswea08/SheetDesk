import React, { useState } from 'react';
import {
  ArrowLeft,
  CheckCircle2,
  FileSpreadsheet,
  Link2,
  Plus,
  SearchCheck,
} from 'lucide-react';
import { motion } from 'motion/react';
import { api, ApiError } from '../../services/api.ts';
import { extractGoogleSheetIdClient } from '../../utils/sheetUrl.ts';
import { GoogleSignInButton } from '../common/PlatformControls.tsx';

interface AddSheetViewProps {
  googleConnected: boolean;
  onConnectGoogle: () => Promise<void>;
  onSheetCreated: (sheetId: string) => Promise<void>;
  onCancel: () => void;
  onToast: (type: 'success' | 'error' | 'warning' | 'info', msg: string) => void;
}

export const AddSheetView: React.FC<AddSheetViewProps> = ({
  googleConnected,
  onConnectGoogle,
  onSheetCreated,
  onCancel,
  onToast,
}) => {
  const [mode, setMode] = useState<'google_sheet' | 'local_workbook'>('google_sheet');
  const [sheetUrl, setSheetUrl] = useState('');
  const [alias, setAlias] = useState('');
  const [originalTitle, setOriginalTitle] = useState('');
  const [availableTabs, setAvailableTabs] = useState<string[]>(['Sheet1']);
  const [selectedTab, setSelectedTab] = useState('Sheet1');
  const [previewRows, setPreviewRows] = useState<unknown[][]>([]);
  const [inspected, setInspected] = useState(false);
  const [requiresGoogleAuth, setRequiresGoogleAuth] = useState(false);
  const [inspecting, setInspecting] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  // Local workbook fields
  const [workbookName, setWorkbookName] = useState('');
  const [initialTabName, setInitialTabName] = useState('Sheet1');

  const urlCheck = sheetUrl.trim() ? extractGoogleSheetIdClient(sheetUrl) : null;

  const handleInspect = async () => {
    setError('');
    setRequiresGoogleAuth(false);
    const parsed = extractGoogleSheetIdClient(sheetUrl);
    if (!parsed.valid) {
      setError(parsed.error || 'Enter a valid Google Sheet link.');
      return;
    }

    setInspecting(true);
    try {
      const info = await api.inspectGoogleSheet(sheetUrl);
      setOriginalTitle(info.originalTitle);
      if (!alias.trim()) setAlias(info.originalTitle);
      setAvailableTabs(info.availableTabs.length > 0 ? info.availableTabs : ['Sheet1']);
      setSelectedTab(info.selectedTab || 'Sheet1');
      setPreviewRows(info.previewRows || []);
      setInspected(true);
      onToast('success', `Connected to "${info.originalTitle}" in full editing mode.`);
    } catch (err) {
      if (err instanceof ApiError) {
        setError(err.message);
        if (err.data?.requiresGoogleAuth) {
          setRequiresGoogleAuth(true);
        }
      } else {
        setError('Unable to inspect Google Sheet.');
      }
    } finally {
      setInspecting(false);
    }
  };

  const handleAddGoogleSheet = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    const parsed = extractGoogleSheetIdClient(sheetUrl);
    if (!parsed.valid) {
      setError(parsed.error || 'Enter a valid Google Sheet link.');
      return;
    }

    setSaving(true);
    try {
      const res = await api.createSheet({
        sourceType: 'google_sheet',
        url: sheetUrl.trim(),
        alias: alias.trim() || originalTitle || `Google Sheet ${parsed.spreadsheetId?.slice(0, 6)}`,
        originalTitle: originalTitle || undefined,
        selectedTab,
        permissionType: 'editable',
        allowDeferredAuth: requiresGoogleAuth && !googleConnected,
      });
      onToast('success', `Linked "${res.sheet.alias}" in full editing mode.`);
      await onSheetCreated(res.sheet.id);
    } catch (err) {
      if (err instanceof ApiError) {
        setError(err.message);
        if (err.data?.requiresGoogleAuth) setRequiresGoogleAuth(true);
      } else {
        setError('Failed to link Google Sheet.');
      }
    } finally {
      setSaving(false);
    }
  };

  const handleCreateWorkbook = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    const cleanName = workbookName.trim();
    if (!cleanName) {
      setError('Enter a name for your workbook.');
      return;
    }
    setSaving(true);
    try {
      const res = await api.createSheet({
        sourceType: 'local_workbook',
        alias: cleanName,
        originalTitle: cleanName,
        selectedTab: initialTabName.trim() || 'Sheet1',
        permissionType: 'editable',
      });
      onToast('success', `Created workbook "${res.sheet.alias}".`);
      await onSheetCreated(res.sheet.id);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Unable to create workbook.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <motion.div
      initial={{ opacity: 0, y: 8 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.18, ease: [0.16, 1, 0.3, 1] }}
      className="max-w-3xl mx-auto px-4 sm:px-6 py-6 sm:py-8 space-y-6"
    >
      <div className="flex items-center gap-3">
        <button
          type="button"
          onClick={onCancel}
          className="min-h-[42px] min-w-[42px] flex items-center justify-center rounded-lg border border-slate-300 bg-[#f4f6f9] text-slate-700 hover:bg-white shrink-0"
          aria-label="Back to dashboard"
        >
          <ArrowLeft className="w-4 h-4" />
        </button>
        <div>
          <h1 className="text-xl sm:text-2xl font-bold text-slate-900">Add Spreadsheet</h1>
          <p className="text-sm text-slate-600">
            Link a Google Sheet with full live two-way editing, or start a fresh SheetDesk workbook.
          </p>
        </div>
      </div>

      {/* Mode segmented control */}
      <div className="grid grid-cols-2 sm:inline-flex items-center gap-1 p-1 bg-[#dde4ec] border border-slate-300 rounded-lg">
        <button
          type="button"
          onClick={() => {
            setMode('google_sheet');
            setError('');
          }}
          className={`inline-flex items-center justify-center gap-2 min-h-[40px] px-4 py-2 text-xs font-semibold rounded-md transition-colors whitespace-nowrap ${
            mode === 'google_sheet'
              ? 'bg-[#f8fafc] text-slate-900 shadow-xs'
              : 'text-slate-600 hover:text-slate-900'
          }`}
        >
          <Link2 className="w-4 h-4 shrink-0" />
          Link Google Sheet
        </button>
        <button
          type="button"
          onClick={() => {
            setMode('local_workbook');
            setError('');
          }}
          className={`inline-flex items-center justify-center gap-2 min-h-[40px] px-4 py-2 text-xs font-semibold rounded-md transition-colors whitespace-nowrap ${
            mode === 'local_workbook'
              ? 'bg-[#f8fafc] text-slate-900 shadow-xs'
              : 'text-slate-600 hover:text-slate-900'
          }`}
        >
          <FileSpreadsheet className="w-4 h-4 shrink-0" />
          New Workbook
        </button>
      </div>

      {error && (
        <div
          role="alert"
          className="rounded-lg border border-red-300 bg-red-50 px-4 py-3 text-sm text-red-800 space-y-3"
        >
          <p>{error}</p>
          {requiresGoogleAuth && !googleConnected && (
            <GoogleSignInButton
              label="Authorize Google Sheets Access"
              onClick={() => void onConnectGoogle()}
            />
          )}
        </div>
      )}

      {mode === 'google_sheet' ? (
        <form
          onSubmit={handleAddGoogleSheet}
          className="bg-[#f4f6f9] border border-slate-300 rounded-xl p-5 sm:p-6 space-y-5"
        >
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-4 border-b border-slate-300/80">
            <div className="text-xs text-slate-600">
              Google Sheets Live Sync:{' '}
              <span
                className={
                  googleConnected ? 'font-semibold text-emerald-700' : 'font-semibold text-amber-800'
                }
              >
                {googleConnected
                  ? 'Connected — every edit automatically syncs back to Google Sheets'
                  : 'Connect Google to auto-sync your edits back to Google Sheets'}
              </span>
            </div>
            {!googleConnected && (
              <GoogleSignInButton
                label="Connect Google"
                onClick={() => void onConnectGoogle()}
              />
            )}
          </div>

          <div>
            <label
              htmlFor="google-sheet-url"
              className="block text-sm font-medium text-slate-800 mb-1.5"
            >
              Google Sheet URL or Spreadsheet ID
            </label>
            <div className="flex flex-col sm:flex-row gap-2">
              <input
                id="google-sheet-url"
                type="text"
                required
                value={sheetUrl}
                onChange={(e) => {
                  setSheetUrl(e.target.value);
                  setInspected(false);
                }}
                placeholder="https://docs.google.com/spreadsheets/d/1BxiMVs0XRA5nFMd.../edit"
                className="flex-1 min-h-[44px] px-3.5 py-2.5 rounded-lg bg-white border border-slate-300 text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-teal-600"
              />
              <button
                type="button"
                disabled={inspecting || !sheetUrl.trim()}
                onClick={() => void handleInspect()}
                className="inline-flex items-center justify-center gap-2 min-h-[44px] px-4 py-2.5 rounded-lg border border-slate-300 bg-white hover:bg-slate-100 text-sm font-semibold text-slate-800 transition-colors whitespace-nowrap disabled:opacity-50"
              >
                <SearchCheck className="w-4 h-4" />
                {inspecting ? 'Checking...' : 'Inspect Sheet'}
              </button>
            </div>
            {urlCheck && (
              <p
                className={`mt-1.5 text-xs ${
                  urlCheck.valid ? 'text-emerald-700 font-mono' : 'text-red-700'
                }`}
              >
                {urlCheck.valid ? `Valid Spreadsheet ID: ${urlCheck.spreadsheetId}` : urlCheck.error}
              </p>
            )}
          </div>

          {inspected && (
            <div className="rounded-lg bg-white border border-slate-300 p-4 space-y-3">
              <div className="flex items-center justify-between gap-2 text-xs">
                <span className="inline-flex items-center gap-1.5 font-semibold text-emerald-700">
                  <CheckCircle2 className="w-4 h-4" />
                  Verified: {originalTitle}
                </span>
                <span className="font-semibold text-teal-800">Full Editing Mode</span>
              </div>

              {previewRows.length > 0 && (
                <div className="overflow-x-auto border border-slate-200 rounded-md">
                  <table className="w-full text-xs text-left">
                    <tbody>
                      {previewRows.slice(0, 4).map((row, rIdx) => (
                        <tr
                          key={rIdx}
                          className="border-b last:border-b-0 border-slate-200"
                        >
                          {(Array.isArray(row) ? row : []).slice(0, 5).map((cell, cIdx) => (
                            <td
                              key={cIdx}
                              className="px-2.5 py-1.5 text-slate-700 truncate max-w-[140px]"
                            >
                              {String(cell ?? '')}
                            </td>
                          ))}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          )}

          <div className="grid sm:grid-cols-2 gap-4">
            <div>
              <label
                htmlFor="sheet-alias"
                className="block text-sm font-medium text-slate-800 mb-1.5"
              >
                App Display Name (Alias)
              </label>
              <input
                id="sheet-alias"
                type="text"
                required
                value={alias}
                onChange={(e) => setAlias(e.target.value)}
                placeholder="e.g. Daily Client Follow-Ups"
                className="w-full min-h-[44px] px-3.5 py-2.5 rounded-lg bg-white border border-slate-300 text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-teal-600"
              />
              <p className="mt-1 text-xs text-slate-600">
                Custom workspace label without renaming your original Google Sheet.
              </p>
            </div>

            <div>
              <label
                htmlFor="sheet-tab-select"
                className="block text-sm font-medium text-slate-800 mb-1.5"
              >
                Worksheet Tab
              </label>
              <select
                id="sheet-tab-select"
                value={selectedTab}
                onChange={(e) => setSelectedTab(e.target.value)}
                className="w-full min-h-[44px] px-3.5 py-2.5 rounded-lg bg-white border border-slate-300 text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-teal-600"
              >
                {availableTabs.map((tab) => (
                  <option key={tab} value={tab}>
                    {tab}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="grid grid-cols-2 sm:flex sm:items-center sm:justify-end gap-3 pt-2">
            <button
              type="button"
              onClick={onCancel}
              className="min-h-[44px] px-4 py-2 rounded-lg border border-slate-300 bg-white text-sm font-semibold text-slate-700 hover:bg-slate-100"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={saving}
              className="inline-flex items-center justify-center gap-2 min-h-[44px] px-5 py-2 rounded-lg bg-teal-700 hover:bg-teal-800 text-white text-sm font-semibold transition-colors disabled:opacity-60"
            >
              <Plus className="w-4 h-4" />
              {saving ? 'Linking Sheet...' : 'Add Editable Sheet'}
            </button>
          </div>
        </form>
      ) : (
        <form
          onSubmit={handleCreateWorkbook}
          className="bg-[#f4f6f9] border border-slate-300 rounded-xl p-5 sm:p-6 space-y-5"
        >
          <p className="text-sm text-slate-600">
            Create a persisted multi-tab workbook inside SheetDesk with full Google Sheets formulas, Follow-Up column tracking, conditional formatting, freeze panes, and CSV export.
          </p>

          <div className="grid sm:grid-cols-2 gap-4">
            <div>
              <label
                htmlFor="workbook-name"
                className="block text-sm font-medium text-slate-800 mb-1.5"
              >
                Workbook Display Name
              </label>
              <input
                id="workbook-name"
                type="text"
                required
                value={workbookName}
                onChange={(e) => setWorkbookName(e.target.value)}
                placeholder="e.g. Sales Lead Follow-Up Sheet"
                className="w-full min-h-[44px] px-3.5 py-2.5 rounded-lg bg-white border border-slate-300 text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-teal-600"
              />
            </div>

            <div>
              <label
                htmlFor="initial-tab-name"
                className="block text-sm font-medium text-slate-800 mb-1.5"
              >
                First Worksheet Name
              </label>
              <input
                id="initial-tab-name"
                type="text"
                value={initialTabName}
                onChange={(e) => setInitialTabName(e.target.value)}
                placeholder="Sheet1"
                className="w-full min-h-[44px] px-3.5 py-2.5 rounded-lg bg-white border border-slate-300 text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-teal-600"
              />
            </div>
          </div>

          <div className="grid grid-cols-2 sm:flex sm:items-center sm:justify-end gap-3 pt-2">
            <button
              type="button"
              onClick={onCancel}
              className="min-h-[44px] px-4 py-2 rounded-lg border border-slate-300 bg-white text-sm font-semibold text-slate-700 hover:bg-slate-100"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={saving}
              className="inline-flex items-center justify-center gap-2 min-h-[44px] px-5 py-2 rounded-lg bg-teal-700 hover:bg-teal-800 text-white text-sm font-semibold transition-colors disabled:opacity-60"
            >
              <Plus className="w-4 h-4" />
              {saving ? 'Creating...' : 'Create Workbook'}
            </button>
          </div>
        </form>
      )}
    </motion.div>
  );
};
