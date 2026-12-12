import React from 'react';
import {
  AlertTriangle,
  ArrowRight,
  CheckCircle2,
  CloudDownload,
  CloudUpload,
  Database,
  History,
  Pencil,
  RefreshCw,
  X,
} from 'lucide-react';
import type { SheetHistoryEntry } from '../../types/index.ts';

interface SheetHistoryDrawerProps {
  open: boolean;
  sheetAlias: string;
  isGoogleSheet: boolean;
  entries: SheetHistoryEntry[];
  loading: boolean;
  onRefresh: () => void;
  onClose: () => void;
}

function formatHistoryTime(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  const now = new Date();
  const sameDay = date.toDateString() === now.toDateString();
  if (sameDay) {
    return date.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  }
  return date.toLocaleString([], {
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

function ActionBadge({ actionType }: { actionType: SheetHistoryEntry['actionType'] }) {
  if (actionType === 'sync_push') {
    return <CloudUpload className="w-4 h-4 text-teal-700 shrink-0" />;
  }
  if (actionType === 'sync_pull') {
    return <CloudDownload className="w-4 h-4 text-sky-700 shrink-0" />;
  }
  return <Pencil className="w-4 h-4 text-slate-700 shrink-0" />;
}

function SyncStatusLine({
  status,
  message,
  isGoogleSheet,
}: {
  status: SheetHistoryEntry['syncStatus'];
  message?: string;
  isGoogleSheet: boolean;
}) {
  if (status === 'synced_google') {
    return (
      <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-emerald-700">
        <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
        Synced to Google Sheets
      </span>
    );
  }
  if (status === 'auth_required') {
    return (
      <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-amber-800">
        <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
        Saved in DB · Connect Google to sync
      </span>
    );
  }
  if (status === 'sync_error') {
    return (
      <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-red-700">
        <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
        {message || 'Google sync failed (saved in DB)'}
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-slate-600">
      <Database className="w-3.5 h-3.5 shrink-0" />
      {isGoogleSheet ? 'Saved in SheetDesk DB' : 'Saved in Workbook DB'}
    </span>
  );
}

export const SheetHistoryDrawer: React.FC<SheetHistoryDrawerProps> = ({
  open,
  sheetAlias,
  isGoogleSheet,
  entries,
  loading,
  onRefresh,
  onClose,
}) => {
  if (!open) return null;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Sheet Change and Sync History"
      className="fixed inset-0 z-50 flex justify-end bg-slate-900/40 backdrop-blur-[1px]"
      onClick={onClose}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-md h-full bg-[#f4f6f9] border-l border-slate-300 shadow-2xl flex flex-col overflow-hidden"
      >
        <div className="px-4 sm:px-5 py-3.5 border-b border-slate-300 bg-white flex items-center justify-between gap-2 shrink-0">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-8 h-8 rounded-lg bg-teal-50 border border-teal-200 text-teal-700 flex items-center justify-center shrink-0">
              <History className="w-4 h-4" />
            </div>
            <div className="min-w-0">
              <h2 className="text-sm sm:text-base font-bold text-slate-900 truncate">
                Change &amp; Sync History
              </h2>
              <p className="text-xs text-slate-600 truncate">{sheetAlias}</p>
            </div>
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              onClick={onRefresh}
              disabled={loading}
              aria-label="Refresh change history"
              className="min-h-[36px] min-w-[36px] flex items-center justify-center rounded-lg border border-slate-300 bg-white text-slate-600 hover:bg-slate-100 disabled:opacity-50"
            >
              <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} />
            </button>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close change history"
              className="min-h-[36px] min-w-[36px] flex items-center justify-center rounded-lg border border-slate-300 bg-white text-slate-600 hover:bg-slate-100"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        <div className="flex-1 overflow-y-auto p-4 space-y-3">
          {loading && entries.length === 0 ? (
            <div className="space-y-3">
              {[1, 2, 3].map((idx) => (
                <div
                  key={idx}
                  className="h-24 rounded-xl bg-white border border-slate-300 animate-pulse"
                />
              ))}
            </div>
          ) : entries.length === 0 ? (
            <div className="rounded-xl bg-white border border-slate-300 p-8 text-center space-y-2">
              <History className="w-7 h-7 mx-auto text-slate-400" />
              <p className="text-sm font-semibold text-slate-900">
                No changes recorded yet
              </p>
              <p className="text-xs text-slate-600 leading-relaxed">
                Edit any cell or sync with Google Sheets to build a timestamped audit trail of every update.
              </p>
            </div>
          ) : (
            entries.map((entry) => (
              <article
                key={entry.id}
                className="rounded-xl bg-white border border-slate-300 p-3.5 space-y-2 shadow-2xs"
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="flex items-start gap-2 min-w-0">
                    <div className="mt-0.5">
                      <ActionBadge actionType={entry.actionType} />
                    </div>
                    <div className="min-w-0">
                      <h3 className="text-xs sm:text-sm font-semibold text-slate-900 leading-snug">
                        {entry.summary}
                      </h3>
                      <p className="text-[11px] text-slate-500 truncate">
                        Tab: {entry.tabName} · {entry.actorName || entry.actorEmail}
                      </p>
                    </div>
                  </div>
                  <time className="font-mono text-[11px] tabular-nums text-slate-500 whitespace-nowrap shrink-0">
                    {formatHistoryTime(entry.createdAt)}
                  </time>
                </div>

                {entry.changedCells.length > 0 ? (
                  <div className="rounded-lg bg-[#f4f6f9] border border-slate-200 divide-y divide-slate-200">
                    {entry.changedCells.slice(0, 8).map((diff, idx) => (
                      <div
                        key={`${entry.id}_${diff.cellRef}_${idx}`}
                        className="px-2.5 py-1.5 flex items-center gap-2 text-xs min-w-0"
                      >
                        <span className="font-mono font-bold text-teal-800 shrink-0 w-10">
                          {diff.cellRef}
                        </span>
                        <span className="text-slate-500 line-through truncate max-w-[38%]">
                          {diff.oldValue === '' ? 'empty' : diff.oldValue}
                        </span>
                        <ArrowRight className="w-3 h-3 text-slate-400 shrink-0" />
                        <span className="font-medium text-slate-900 truncate flex-1">
                          {diff.newValue === '' ? 'cleared' : diff.newValue}
                        </span>
                      </div>
                    ))}
                  </div>
                ) : entry.details ? (
                  <p className="text-xs text-slate-600 leading-relaxed">{entry.details}</p>
                ) : null}

                <div className="pt-1 border-t border-slate-200 flex items-center justify-between gap-2">
                  <SyncStatusLine
                    status={entry.syncStatus}
                    message={entry.syncMessage}
                    isGoogleSheet={isGoogleSheet}
                  />
                </div>
              </article>
            ))
          )}
        </div>

        <div className="px-4 py-3 border-t border-slate-300 bg-white text-[11px] text-slate-600 shrink-0">
          {isGoogleSheet
            ? 'Every cell edit saves to SheetDesk DB and syncs live to Google Sheets when connected.'
            : 'All edits are stored securely in your SheetDesk database with full history.'}
        </div>
      </div>
    </div>
  );
};
