import React, { useEffect, useMemo, useState } from 'react';
import {
  Bell,
  Check,
  ExternalLink,
  FileSpreadsheet,
  FolderOpen,
  Lock,
  Pencil,
  Plus,
  RefreshCw,
  Search,
  Star,
  Trash2,
  X,
} from 'lucide-react';
import { motion } from 'motion/react';
import type { LinkedSheet, SafeUser } from '../../types/index.ts';
import { api, ApiError } from '../../services/api.ts';
import { ConfirmDialog } from '../common/DialogsAndToasts.tsx';
import { GoogleSignInButton } from '../common/PlatformControls.tsx';

interface UserDashboardProps {
  user: SafeUser;
  sheets: LinkedSheet[];
  loading: boolean;
  googleConnected: boolean;
  onConnectGoogle: () => Promise<void>;
  onRefreshList: () => Promise<void>;
  onOpenAddSheet: () => void;
  onOpenFollowUps: () => void;
  onOpenSheet: (sheetId: string) => void;
  onToast: (type: 'success' | 'error' | 'warning' | 'info', msg: string) => void;
}

function formatRelativeTime(iso: string | null): string {
  if (!iso) return 'Not synced yet';
  const diffMs = Date.now() - new Date(iso).getTime();
  if (diffMs < 60_000) return 'Just now';
  if (diffMs < 3_600_000) return `${Math.floor(diffMs / 60_000)}m ago`;
  if (diffMs < 86_400_000) return `${Math.floor(diffMs / 3_600_000)}h ago`;
  return new Date(iso).toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
}

function statusText(sheet: LinkedSheet): { label: string; colorClass: string } {
  switch (sheet.connectionStatus) {
    case 'connected':
      return { label: 'Live Connected', colorClass: 'text-emerald-700' };
    case 'local_workbook':
      return { label: 'Workbook', colorClass: 'text-teal-800' };
    case 'auth_required':
      return { label: 'Google Auth Needed', colorClass: 'text-amber-700' };
    case 'conflict':
      return { label: 'Sync Conflict', colorClass: 'text-amber-700' };
    case 'sync_error':
      return { label: 'Sync Error', colorClass: 'text-red-700' };
    case 'revoked':
      return { label: 'Access Revoked', colorClass: 'text-red-700' };
  }
}

export const UserDashboard: React.FC<UserDashboardProps> = ({
  user,
  sheets,
  loading,
  googleConnected,
  onConnectGoogle,
  onRefreshList,
  onOpenAddSheet,
  onOpenFollowUps,
  onOpenSheet,
  onToast,
}) => {
  const [searchInput, setSearchInput] = useState('');
  const [debouncedSearch, setDebouncedSearch] = useState('');
  const [filterMode, setFilterMode] = useState<'all' | 'editable' | 'followup'>('all');
  const [editingAliasId, setEditingAliasId] = useState<string | null>(null);
  const [aliasDraft, setAliasDraft] = useState('');
  const [syncingId, setSyncingId] = useState<string | null>(null);
  const [settingPrimaryId, setSettingPrimaryId] = useState<string | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<LinkedSheet | null>(null);
  const [deleting, setDeleting] = useState(false);

  useEffect(() => {
    const t = setTimeout(() => setDebouncedSearch(searchInput.trim().toLowerCase()), 180);
    return () => clearTimeout(t);
  }, [searchInput]);

  const primarySheet = useMemo(
    () => sheets.find((s) => s.isPrimary) || sheets[0] || null,
    [sheets]
  );

  const filtered = useMemo(() => {
    const list = sheets.filter((s) => {
      if (filterMode === 'editable' && s.permissionType !== 'editable') return false;
      if (filterMode === 'followup' && !s.followUpRoutine?.enabled) return false;
      if (!debouncedSearch) return true;
      return (
        s.alias.toLowerCase().includes(debouncedSearch) ||
        s.originalTitle.toLowerCase().includes(debouncedSearch) ||
        s.selectedTab.toLowerCase().includes(debouncedSearch) ||
        s.googleSheetId.toLowerCase().includes(debouncedSearch)
      );
    });
    // Keep Primary Sheet first so the user's main sheet is immediately accessible
    return [...list].sort((a, b) => Number(Boolean(b.isPrimary)) - Number(Boolean(a.isPrimary)));
  }, [sheets, debouncedSearch, filterMode]);

  const handleRenameSubmit = async (sheet: LinkedSheet) => {
    const trimmed = aliasDraft.trim();
    if (!trimmed) {
      onToast('error', 'Display name cannot be empty.');
      return;
    }
    try {
      await api.updateSheet(sheet.id, { alias: trimmed });
      setEditingAliasId(null);
      onToast('success', `Renamed display alias to "${trimmed}". Original sheet title unchanged.`);
      await onRefreshList();
    } catch (err) {
      onToast('error', err instanceof ApiError ? err.message : 'Unable to rename sheet.');
    }
  };

  const handleSetPrimary = async (sheet: LinkedSheet) => {
    setSettingPrimaryId(sheet.id);
    try {
      await api.setPrimarySheet(sheet.id);
      onToast('success', `"${sheet.alias}" is now your Primary Working Sheet.`);
      await onRefreshList();
    } catch (err) {
      onToast('error', err instanceof ApiError ? err.message : 'Unable to set Primary Sheet.');
    } finally {
      setSettingPrimaryId(null);
    }
  };

  const handleRefreshSheet = async (sheet: LinkedSheet) => {
    setSyncingId(sheet.id);
    try {
      await api.refreshSheet(sheet.id, { tabName: sheet.selectedTab });
      onToast('success', `Synced "${sheet.alias}" from Google Sheets.`);
      await onRefreshList();
    } catch (err) {
      onToast('error', err instanceof ApiError ? err.message : 'Sync failed. Local data preserved.');
    } finally {
      setSyncingId(null);
    }
  };

  const handleConfirmDelete = async () => {
    if (!deleteTarget) return;
    setDeleting(true);
    try {
      await api.deleteSheet(deleteTarget.id);
      onToast('success', `Removed "${deleteTarget.alias}" from your SheetDesk workspace.`);
      setDeleteTarget(null);
      await onRefreshList();
    } catch (err) {
      onToast('error', err instanceof ApiError ? err.message : 'Unable to remove sheet.');
    } finally {
      setDeleting(false);
    }
  };

  return (
    <motion.div
      initial={{ opacity: 0, y: 8 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.18, ease: [0.16, 1, 0.3, 1] }}
      className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-6 sm:py-8 space-y-6"
    >
      {/* Header & Stable Action Row */}
      <section className="flex flex-col lg:flex-row lg:items-end justify-between gap-4 pb-6 border-b border-slate-300">
        <div className="space-y-1 min-w-0">
          <p className="text-xs font-medium text-slate-600">
            Workspace · {sheets.length} linked {sheets.length === 1 ? 'spreadsheet' : 'spreadsheets'}
            {primarySheet ? ` · Primary: ${primarySheet.alias}` : ''}
          </p>
          <h1 className="text-2xl sm:text-3xl font-bold tracking-tight text-slate-900">
            Welcome back, {user.name.split(' ')[0]}
          </h1>
          <p className="text-sm text-slate-600 max-w-2xl">
            Edit Google Sheets directly with live write-back sync, pin a Primary Working Sheet, and run automated Follow-Up routines.
          </p>
        </div>

        <div className="grid grid-cols-2 sm:flex sm:items-center gap-2.5 shrink-0">
          {!googleConnected && (
            <div className="col-span-2 sm:col-span-1">
              <GoogleSignInButton
                label="Connect Google"
                onClick={() => void onConnectGoogle()}
                className="w-full sm:w-auto"
              />
            </div>
          )}
          <button
            type="button"
            onClick={onOpenFollowUps}
            className="inline-flex items-center justify-center gap-2 min-h-[44px] px-4 py-2 rounded-lg border border-slate-300 bg-[#f4f6f9] hover:bg-white text-slate-800 text-sm font-semibold transition-colors whitespace-nowrap"
          >
            <Bell className="w-4 h-4 text-teal-700 shrink-0" />
            Follow-Ups
          </button>
          <button
            type="button"
            onClick={onOpenAddSheet}
            className="inline-flex items-center justify-center gap-2 min-h-[44px] px-4 sm:px-5 py-2 rounded-lg bg-teal-700 hover:bg-teal-800 text-white text-sm font-semibold transition-colors whitespace-nowrap"
          >
            <Plus className="w-4 h-4 shrink-0" />
            Add Sheet
          </button>
        </div>
      </section>

      {/* Search & Segmented Filter */}
      <section className="flex flex-col md:flex-row md:items-center justify-between gap-3">
        <div className="relative flex-1 max-w-md">
          <Search className="w-4 h-4 text-slate-500 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            type="search"
            value={searchInput}
            onChange={(e) => setSearchInput(e.target.value)}
            placeholder="Search by alias, title, tab, or Sheet ID..."
            aria-label="Search linked sheets"
            className="w-full min-h-[44px] pl-10 pr-4 py-2 rounded-lg bg-[#f4f6f9] border border-slate-300 text-sm text-slate-900 placeholder:text-slate-500 focus:bg-white focus:outline-none focus:ring-2 focus:ring-teal-600"
          />
        </div>

        <div className="grid grid-cols-3 sm:inline-flex items-center gap-1 p-1 bg-[#dde4ec] border border-slate-300 rounded-lg">
          {(
            [
              { id: 'all', label: `All (${sheets.length})` },
              {
                id: 'editable',
                label: `Editable (${sheets.filter((s) => s.permissionType === 'editable').length})`,
              },
              {
                id: 'followup',
                label: `Follow-Up (${sheets.filter((s) => s.followUpRoutine?.enabled).length})`,
              },
            ] as const
          ).map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => setFilterMode(tab.id)}
              className={`min-h-[38px] px-2 sm:px-3 py-1.5 text-[11px] sm:text-xs font-semibold rounded-md transition-colors whitespace-nowrap text-center truncate ${
                filterMode === tab.id
                  ? 'bg-[#f8fafc] text-slate-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>
      </section>

      {/* Sheets Grid */}
      {loading ? (
        <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-4">
          {[1, 2, 3].map((i) => (
            <div
              key={i}
              className="h-52 rounded-xl bg-[#f4f6f9] border border-slate-300 p-5 animate-pulse space-y-3"
            >
              <div className="h-5 w-2/3 bg-slate-300 rounded" />
              <div className="h-3.5 w-1/2 bg-slate-200 rounded" />
              <div className="h-3.5 w-3/4 bg-slate-200 rounded" />
            </div>
          ))}
        </div>
      ) : filtered.length === 0 ? (
        <div className="rounded-xl bg-[#f4f6f9] border border-slate-300 p-10 text-center space-y-4">
          <div className="w-12 h-12 mx-auto rounded-xl bg-[#dde4ec] flex items-center justify-center text-slate-600">
            <FileSpreadsheet className="w-6 h-6" />
          </div>
          <div className="space-y-1 max-w-sm mx-auto">
            <h2 className="text-base font-semibold text-slate-900">
              {sheets.length === 0 ? 'No spreadsheets linked yet' : 'No matching spreadsheets'}
            </h2>
            <p className="text-sm text-slate-600">
              {sheets.length === 0
                ? 'Link a Google Sheet URL or create a SheetDesk workbook to start editing and tracking follow-ups.'
                : 'Try clearing your search or selecting All sheets.'}
            </p>
          </div>
          {sheets.length === 0 && (
            <button
              type="button"
              onClick={onOpenAddSheet}
              className="inline-flex items-center justify-center gap-2 min-h-[44px] px-5 py-2.5 rounded-lg bg-teal-700 hover:bg-teal-800 text-white text-sm font-semibold transition-colors"
            >
              <Plus className="w-4 h-4" />
              Add Your First Sheet
            </button>
          )}
        </div>
      ) : (
        <div
          data-testid="linked-sheets-grid"
          className="grid sm:grid-cols-2 lg:grid-cols-3 gap-4"
        >
          {filtered.map((sheet, idx) => {
            const st = statusText(sheet);
            const isEditingAlias = editingAliasId === sheet.id;
            const isRevoked = sheet.connectionStatus === 'revoked';

            return (
              <motion.article
                key={sheet.id}
                initial={{ opacity: 0, y: 10 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{
                  duration: 0.16,
                  delay: Math.min(idx * 0.03, 0.15),
                  ease: [0.16, 1, 0.3, 1],
                }}
                className={`flex flex-col justify-between bg-[#f4f6f9] border rounded-xl p-5 space-y-4 transition-colors ${
                  sheet.isPrimary
                    ? 'border-teal-600 ring-1 ring-teal-600/20'
                    : 'border-slate-300 hover:border-slate-400'
                }`}
              >
                <div className="space-y-2.5">
                  <div className="flex items-start justify-between gap-2">
                    {isEditingAlias ? (
                      <div className="flex items-center gap-1.5 flex-1">
                        <input
                          type="text"
                          value={aliasDraft}
                          onChange={(e) => setAliasDraft(e.target.value)}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter') void handleRenameSubmit(sheet);
                            if (e.key === 'Escape') setEditingAliasId(null);
                          }}
                          aria-label={`Rename alias for ${sheet.alias}`}
                          autoFocus
                          className="flex-1 min-h-[38px] px-2.5 py-1 rounded-md border border-teal-600 bg-white text-sm font-semibold text-slate-900 focus:outline-none"
                        />
                        <button
                          type="button"
                          onClick={() => void handleRenameSubmit(sheet)}
                          aria-label={`Save rename for ${sheet.alias}`}
                          className="min-h-[38px] min-w-[38px] flex items-center justify-center rounded-md bg-teal-700 text-white hover:bg-teal-800 shrink-0"
                        >
                          <Check className="w-4 h-4" />
                        </button>
                        <button
                          type="button"
                          onClick={() => setEditingAliasId(null)}
                          aria-label="Cancel rename"
                          className="min-h-[38px] min-w-[38px] flex items-center justify-center rounded-md border border-slate-300 bg-white text-slate-600 shrink-0"
                        >
                          <X className="w-4 h-4" />
                        </button>
                      </div>
                    ) : (
                      <div className="min-w-0 flex-1 space-y-0.5">
                        <div className="flex items-center gap-1.5">
                          {sheet.isPrimary && (
                            <Star className="w-4 h-4 text-teal-700 fill-teal-700 shrink-0" />
                          )}
                          <h2 className="text-base font-semibold text-slate-900 leading-snug truncate">
                            {sheet.alias}
                          </h2>
                        </div>
                        {sheet.isPrimary && (
                          <p className="text-[11px] font-semibold text-teal-800">
                            Primary Working Sheet
                          </p>
                        )}
                      </div>
                    )}

                    {!isEditingAlias && !isRevoked && (
                      <button
                        type="button"
                        onClick={() => {
                          setEditingAliasId(sheet.id);
                          setAliasDraft(sheet.alias);
                        }}
                        aria-label={`Rename "${sheet.alias}"`}
                        title="Rename app display alias"
                        className="min-h-[36px] min-w-[36px] -mr-1.5 -mt-1 flex items-center justify-center text-slate-500 hover:text-slate-900 rounded-md shrink-0"
                      >
                        <Pencil className="w-4 h-4" />
                      </button>
                    )}
                  </div>

                  {/* Clean unboxed metadata (zero pill badges) */}
                  <div className="space-y-1 text-xs text-slate-600">
                    <p className="truncate" title={sheet.originalTitle}>
                      Original: <span className="text-slate-800 font-medium">{sheet.originalTitle}</span>
                    </p>
                    <div className="flex flex-wrap items-center gap-x-1.5 gap-y-0.5">
                      <span className={`font-semibold ${st.colorClass}`}>{st.label}</span>
                      <span aria-hidden="true">·</span>
                      <span className="inline-flex items-center gap-1 font-medium text-slate-800">
                        {sheet.permissionType === 'read_only' && <Lock className="w-3 h-3" />}
                        {sheet.permissionType === 'read_only' ? 'Read Only' : 'Full Edit'}
                      </span>
                      <span aria-hidden="true">·</span>
                      <span>Tab: {sheet.selectedTab}</span>
                    </div>
                    <p className="font-mono text-[11px] tabular-nums text-slate-500">
                      {sheet.sourceType === 'local_workbook'
                        ? `Updated: ${formatRelativeTime(sheet.updatedAt)}`
                        : `Synced: ${formatRelativeTime(sheet.lastSyncedAt)}`}
                      {sheet.followUpRoutine?.enabled ? ' · Follow-Up Active' : ''}
                    </p>
                  </div>
                </div>

                {/* Rock-Solid Aligned Card Actions (No Jumping on Any Viewport) */}
                <div className="pt-3 border-t border-slate-300/80 space-y-2">
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      disabled={isRevoked}
                      onClick={() => onOpenSheet(sheet.id)}
                      className="flex-1 inline-flex items-center justify-center gap-2 min-h-[42px] px-3.5 py-2 rounded-lg bg-slate-900 hover:bg-slate-800 text-white text-xs font-semibold transition-colors disabled:opacity-40 whitespace-nowrap"
                    >
                      <FolderOpen className="w-3.5 h-3.5 shrink-0" />
                      Open & Edit
                    </button>

                    {!sheet.isPrimary && (
                      <button
                        type="button"
                        disabled={settingPrimaryId === sheet.id}
                        onClick={() => void handleSetPrimary(sheet)}
                        aria-label={`Set "${sheet.alias}" as Primary Sheet`}
                        title="Set as Primary Working Sheet"
                        className="inline-flex items-center justify-center gap-1 min-h-[42px] px-3 rounded-lg border border-slate-300 bg-white hover:bg-teal-50 hover:border-teal-600 text-slate-700 hover:text-teal-900 text-xs font-semibold transition-colors whitespace-nowrap shrink-0"
                      >
                        <Star className="w-3.5 h-3.5 shrink-0" />
                        <span>Primary</span>
                      </button>
                    )}
                  </div>

                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      {sheet.sourceType === 'google_sheet' && !isRevoked && (
                        <>
                          <button
                            type="button"
                            disabled={syncingId === sheet.id}
                            onClick={() => void handleRefreshSheet(sheet)}
                            aria-label={`Sync "${sheet.alias}"`}
                            title="Refresh from Google Sheets"
                            className="inline-flex items-center gap-1.5 min-h-[38px] px-2.5 rounded-lg border border-slate-300 bg-white text-xs font-medium text-slate-700 hover:bg-slate-100 transition-colors whitespace-nowrap"
                          >
                            <RefreshCw
                              className={`w-3.5 h-3.5 ${syncingId === sheet.id ? 'animate-spin' : ''}`}
                            />
                            Sync
                          </button>
                          <a
                            href={`https://docs.google.com/spreadsheets/d/${encodeURIComponent(sheet.googleSheetId)}/edit`}
                            target="_blank"
                            rel="noopener noreferrer"
                            aria-label={`Open "${sheet.alias}" in Google Sheets`}
                            title="Open source in Google Sheets"
                            className="inline-flex items-center gap-1.5 min-h-[38px] px-2.5 rounded-lg border border-slate-300 bg-white text-xs font-medium text-slate-700 hover:bg-slate-100 transition-colors whitespace-nowrap"
                          >
                            <ExternalLink className="w-3.5 h-3.5" />
                            Google
                          </a>
                        </>
                      )}
                      {sheet.sourceType === 'local_workbook' && (
                        <button
                          type="button"
                          onClick={onOpenFollowUps}
                          className="inline-flex items-center gap-1.5 min-h-[38px] px-2.5 rounded-lg border border-slate-300 bg-white text-xs font-medium text-slate-700 hover:bg-slate-100 transition-colors whitespace-nowrap"
                        >
                          <Bell className="w-3.5 h-3.5 text-teal-700" />
                          Follow-Up
                        </button>
                      )}
                    </div>

                    <button
                      type="button"
                      onClick={() => setDeleteTarget(sheet)}
                      aria-label={`Remove "${sheet.alias}"`}
                      title="Remove sheet from workspace"
                      className="min-h-[38px] min-w-[38px] flex items-center justify-center rounded-lg border border-slate-300 bg-white text-slate-500 hover:text-red-700 hover:border-red-300 transition-colors shrink-0"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>
                </div>
              </motion.article>
            );
          })}
        </div>
      )}

      <ConfirmDialog
        open={Boolean(deleteTarget)}
        title={`Remove "${deleteTarget?.alias}"?`}
        description="This removes the spreadsheet link from your SheetDesk workspace. Your original Google Sheet in Google Drive will not be deleted."
        confirmLabel="Remove Sheet"
        variant="danger"
        busy={deleting}
        onConfirm={() => void handleConfirmDelete()}
        onCancel={() => setDeleteTarget(null)}
      />
    </motion.div>
  );
};
