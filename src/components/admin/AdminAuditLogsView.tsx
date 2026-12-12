import React, { useCallback, useEffect, useState } from 'react';
import { Download, RefreshCw, Search, ShieldCheck } from 'lucide-react';
import { motion } from 'motion/react';
import type { AdminAuditLog } from '../../types/index.ts';
import { api, ApiError } from '../../services/api.ts';

interface AdminAuditLogsViewProps {
  onToast: (type: 'success' | 'error' | 'warning' | 'info', msg: string) => void;
}

function formatDateTime(iso: string): string {
  return new Date(iso).toLocaleString('en-US', {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  });
}

function isoDateDaysAgo(days: number): string {
  return new Date(Date.now() - days * 86_400_000).toISOString().slice(0, 10);
}

export const AdminAuditLogsView: React.FC<AdminAuditLogsViewProps> = ({ onToast }) => {
  const [logs, setLogs] = useState<AdminAuditLog[]>([]);
  const [search, setSearch] = useState('');
  const [fromDate, setFromDate] = useState('');
  const [toDate, setToDate] = useState('');
  const [page, setPage] = useState(1);
  const [total, setTotal] = useState(0);
  const [totalPages, setTotalPages] = useState(1);
  const [loading, setLoading] = useState(true);
  const [exporting, setExporting] = useState(false);

  const loadLogs = useCallback(async () => {
    setLoading(true);
    try {
      const res = await api.adminAuditLogs({
        search: search.trim() || undefined,
        fromDate: fromDate || undefined,
        toDate: toDate || undefined,
        page,
        pageSize: 20,
      });
      setLogs(res.logs);
      setTotal(res.total);
      setTotalPages(res.totalPages);
    } catch (err) {
      onToast('error', err instanceof ApiError ? err.message : 'Unable to load admin audit logs.');
    } finally {
      setLoading(false);
    }
  }, [search, fromDate, toDate, page, onToast]);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      void loadLogs();
    }, 150);
    return () => window.clearTimeout(timer);
  }, [loadLogs]);

  const applyDatePreset = (days: number | 'all') => {
    setPage(1);
    if (days === 'all') {
      setFromDate('');
      setToDate('');
      return;
    }
    setFromDate(isoDateDaysAgo(days));
    setToDate(isoDateDaysAgo(0));
  };

  const handleExportCsv = async () => {
    setExporting(true);
    try {
      const csv = await api.adminExportAuditCsv({
        fromDate: fromDate || undefined,
        toDate: toDate || undefined,
      });
      const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      const suffix =
        fromDate || toDate
          ? `${fromDate || 'start'}_to_${toDate || 'today'}`
          : new Date().toISOString().slice(0, 10);
      a.download = `sheetdesk-admin-audit-${suffix}.csv`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
      onToast('success', 'Date-wise Admin Audit Log exported to CSV.');
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'Failed to export admin audit log.');
    } finally {
      setExporting(false);
    }
  };

  return (
    <motion.div
      initial={{ opacity: 0, y: 8 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.18, ease: [0.16, 1, 0.3, 1] }}
      className="max-w-7xl mx-auto px-4 sm:px-6 py-6 sm:py-8 space-y-6"
    >
      <div className="flex flex-col sm:flex-row sm:items-end sm:justify-between gap-4">
        <div className="space-y-1">
          <h1 className="text-2xl font-bold tracking-tight text-slate-900">
            Admin Audit Logs (Date-Wise)
          </h1>
          <p className="text-sm text-slate-600">
            Separate immutable log of privileged admin actions: user provisioning, password resets, revocations, and policy updates.
          </p>
        </div>

        <div className="grid grid-cols-2 sm:flex items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() => void loadLogs()}
            className="inline-flex items-center justify-center gap-2 min-h-[42px] px-3.5 rounded-lg border border-slate-300 bg-[#f4f6f9] hover:bg-white text-sm font-semibold text-slate-700 whitespace-nowrap"
          >
            <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} />
            Refresh
          </button>
          <button
            type="button"
            disabled={exporting}
            onClick={() => void handleExportCsv()}
            className="inline-flex items-center justify-center gap-2 min-h-[42px] px-4 rounded-lg bg-teal-700 hover:bg-teal-800 text-white text-sm font-semibold whitespace-nowrap disabled:opacity-60"
          >
            <Download className="w-4 h-4" />
            {exporting ? 'Exporting...' : 'Export Date CSV'}
          </button>
        </div>
      </div>

      <div className="rounded-xl bg-[#f4f6f9] border border-slate-300 px-4 py-3 flex items-center gap-3 text-xs text-slate-600">
        <ShieldCheck className="w-4 h-4 text-teal-700 shrink-0" />
        <span>
          Stored separately from User Audit Logs in the database (`sd_admin_audit_logs`) with strict date indexing and server-side RBAC.
        </span>
      </div>

      {/* Search + Date-Wise Filter Bar */}
      <div className="bg-[#f4f6f9] border border-slate-300 rounded-xl p-4">
        <div className="grid grid-cols-2 md:grid-cols-12 gap-3 items-end">
          <div className="col-span-2 md:col-span-4">
            <label htmlFor="admin-audit-search" className="block text-[11px] font-semibold text-slate-600 mb-1">
              Search Admin, Action, or Target
            </label>
            <div className="relative">
              <Search className="w-4 h-4 text-slate-500 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                id="admin-audit-search"
                type="search"
                value={search}
                onChange={(e) => {
                  setSearch(e.target.value);
                  setPage(1);
                }}
                placeholder="USER_CREATED, PASSWORD_RESET..."
                className="w-full min-h-[42px] pl-9 pr-3 rounded-lg bg-white border border-slate-300 text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-teal-600"
              />
            </div>
          </div>

          <div className="col-span-1 md:col-span-2">
            <label htmlFor="admin-audit-from" className="block text-[11px] font-semibold text-slate-600 mb-1">
              From Date
            </label>
            <input
              id="admin-audit-from"
              type="date"
              value={fromDate}
              onChange={(e) => {
                setFromDate(e.target.value);
                setPage(1);
              }}
              className="w-full min-h-[42px] px-2.5 rounded-lg bg-white border border-slate-300 text-xs font-mono text-slate-900"
            />
          </div>

          <div className="col-span-1 md:col-span-2">
            <label htmlFor="admin-audit-to" className="block text-[11px] font-semibold text-slate-600 mb-1">
              To Date
            </label>
            <input
              id="admin-audit-to"
              type="date"
              value={toDate}
              onChange={(e) => {
                setToDate(e.target.value);
                setPage(1);
              }}
              className="w-full min-h-[42px] px-2.5 rounded-lg bg-white border border-slate-300 text-xs font-mono text-slate-900"
            />
          </div>

          <div className="col-span-2 md:col-span-4 grid grid-cols-4 gap-1.5">
            <button
              type="button"
              onClick={() => applyDatePreset(0)}
              className="min-h-[42px] px-2 rounded-lg border border-slate-300 bg-white hover:bg-slate-100 text-xs font-semibold text-slate-700 whitespace-nowrap"
            >
              Today
            </button>
            <button
              type="button"
              onClick={() => applyDatePreset(7)}
              className="min-h-[42px] px-2 rounded-lg border border-slate-300 bg-white hover:bg-slate-100 text-xs font-semibold text-slate-700 whitespace-nowrap"
            >
              7 Days
            </button>
            <button
              type="button"
              onClick={() => applyDatePreset(30)}
              className="min-h-[42px] px-2 rounded-lg border border-slate-300 bg-white hover:bg-slate-100 text-xs font-semibold text-slate-700 whitespace-nowrap"
            >
              30 Days
            </button>
            <button
              type="button"
              onClick={() => applyDatePreset('all')}
              className="min-h-[42px] px-2 rounded-lg border border-slate-300 bg-white hover:bg-slate-100 text-xs font-semibold text-slate-700 whitespace-nowrap"
            >
              All
            </button>
          </div>
        </div>
      </div>

      {/* Table */}
      <div className="bg-[#f4f6f9] border border-slate-300 rounded-xl overflow-hidden">
        {loading && logs.length === 0 ? (
          <div className="p-8 text-center text-sm text-slate-600">Loading admin audit trail...</div>
        ) : logs.length === 0 ? (
          <div className="p-10 text-center text-sm text-slate-600">
            No administrative actions match this date range or search filter.
          </div>
        ) : (
          <div className="overflow-x-auto bg-white">
            <table className="w-full text-left border-collapse text-sm">
              <thead>
                <tr className="border-b border-slate-300 text-xs font-semibold text-slate-600 bg-[#e8edf2]">
                  <th className="py-3 px-4">Date &amp; Time</th>
                  <th className="py-3 px-4">Administrator</th>
                  <th className="py-3 px-4">Action</th>
                  <th className="py-3 px-4">Target</th>
                  <th className="py-3 px-4">Summary</th>
                  <th className="py-3 px-4">Last Known IP</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200">
                {logs.map((entry) => (
                  <tr key={entry.id} className="hover:bg-[#f4f6f9] transition-colors">
                    <td className="py-3 px-4 font-mono text-xs tabular-nums text-slate-600 whitespace-nowrap">
                      {formatDateTime(entry.createdAt)}
                    </td>
                    <td className="py-3 px-4 text-xs font-medium text-slate-900 whitespace-nowrap">
                      {entry.actorEmail}
                    </td>
                    <td className="py-3 px-4 font-mono text-xs font-semibold text-teal-800 whitespace-nowrap">
                      {entry.action}
                    </td>
                    <td className="py-3 px-4 text-xs text-slate-600 whitespace-nowrap">
                      {entry.targetEmail || 'Workspace'}
                    </td>
                    <td className="py-3 px-4 text-xs text-slate-700 max-w-md">{entry.summary}</td>
                    <td className="py-3 px-4 font-mono text-xs tabular-nums text-slate-600 whitespace-nowrap">
                      {entry.ipAddress}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        {total > 0 && (
          <div className="px-4 py-3 border-t border-slate-300 bg-[#f4f6f9] flex flex-wrap items-center justify-between gap-2 text-xs text-slate-600">
            <span className="font-mono tabular-nums">
              Showing {logs.length} of {total} audit record(s) · Page {page} of {totalPages}
            </span>
            <div className="flex items-center gap-2">
              <button
                type="button"
                disabled={page <= 1}
                onClick={() => setPage((p) => Math.max(1, p - 1))}
                className="min-h-[36px] px-3 rounded-lg border border-slate-300 bg-white text-slate-700 disabled:opacity-40"
              >
                Previous
              </button>
              <button
                type="button"
                disabled={page >= totalPages}
                onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                className="min-h-[36px] px-3 rounded-lg border border-slate-300 bg-white text-slate-700 disabled:opacity-40"
              >
                Next
              </button>
            </div>
          </div>
        )}
      </div>
    </motion.div>
  );
};
