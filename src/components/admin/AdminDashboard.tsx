import React, { useEffect, useState } from 'react';
import {
  Activity,
  ArrowRight,
  Database,
  FileSpreadsheet,
  KeyRound,
  RefreshCw,
  Shield,
  SlidersHorizontal,
  Ticket,
  UserCheck,
  UserMinus,
  Users,
  Wifi,
} from 'lucide-react';
import { motion } from 'motion/react';
import type { AdminOverview } from '../../types/index.ts';
import { api, ApiError } from '../../services/api.ts';

interface AdminDashboardProps {
  onNavigate: (
    view: 'admin_users' | 'admin_tickets' | 'admin_activity' | 'admin_audit' | 'admin_settings'
  ) => void;
  onToast: (type: 'success' | 'error' | 'warning' | 'info', msg: string) => void;
}

function formatDateTime(iso: string): string {
  return new Date(iso).toLocaleString('en-US', {
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

function formatEventLabel(eventType: string): string {
  switch (eventType) {
    case 'LOGIN':
      return 'Sign In';
    case 'LOGOUT':
      return 'Sign Out';
    case 'PASSWORD_CHANGED':
      return 'Password Changed';
    case 'PASSWORD_RESET_REQUESTED':
      return 'Reset Ticket Sent';
    case 'PASSWORD_RESET_BY_ADMIN':
      return 'Admin Reset Password';
    case 'SHEET_LINKED':
      return 'Sheet Linked';
    case 'SHEET_EDITED':
      return 'Sheet Edited';
    case 'SHEET_SYNCED':
      return 'Sheet Synced';
    case 'SHEET_REMOVED':
      return 'Sheet Removed';
    case 'PRIMARY_SHEET_SET':
      return 'Primary Sheet Set';
    case 'FOLLOWUP_UPDATED':
      return 'Follow-Up Updated';
    case 'SESSION_REVOKED':
      return 'Session Revoked';
    default:
      return eventType;
  }
}

export const AdminDashboard: React.FC<AdminDashboardProps> = ({ onNavigate, onToast }) => {
  const [overview, setOverview] = useState<AdminOverview | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);

  const loadOverview = async (silent = false) => {
    if (!silent) setLoading(true);
    else setRefreshing(true);
    try {
      const data = await api.adminOverview();
      setOverview(data);
    } catch (err) {
      onToast('error', err instanceof ApiError ? err.message : 'Unable to load admin overview.');
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  };

  useEffect(() => {
    void loadOverview(false);
    const interval = window.setInterval(() => {
      void loadOverview(true);
    }, 30_000);
    return () => window.clearInterval(interval);
  }, []);

  if (loading && !overview) {
    return (
      <div className="max-w-7xl mx-auto px-4 sm:px-6 py-6 sm:py-8 space-y-6">
        <div className="h-8 w-56 rounded-lg bg-slate-300 animate-pulse" />
        <div className="grid grid-cols-2 lg:grid-cols-6 gap-4">
          {Array.from({ length: 6 }).map((_, idx) => (
            <div
              key={idx}
              className="h-28 rounded-xl bg-[#f4f6f9] border border-slate-300 animate-pulse"
            />
          ))}
        </div>
        <div className="h-64 rounded-xl bg-[#f4f6f9] border border-slate-300 animate-pulse" />
      </div>
    );
  }

  if (!overview) return null;

  const metrics = [
    { label: 'Total Users', value: overview.totalUsers, icon: Users, accent: 'text-slate-700' },
    { label: 'Active Users', value: overview.activeUsers, icon: UserCheck, accent: 'text-emerald-700' },
    { label: 'Inactive Users', value: overview.inactiveUsers, icon: UserMinus, accent: 'text-slate-500' },
    { label: 'Online Now', value: overview.onlineUsers, icon: Wifi, accent: 'text-teal-700' },
    { label: 'Linked Sheets', value: overview.totalLinkedSheets, icon: FileSpreadsheet, accent: 'text-teal-700' },
    {
      label: 'Pending Resets',
      value: overview.pendingPasswordResets,
      icon: KeyRound,
      accent: overview.pendingPasswordResets > 0 ? 'text-amber-700' : 'text-slate-500',
    },
  ];

  const isTiDB = overview.storageBackend === 'tidb';

  return (
    <motion.div
      initial={{ opacity: 0, y: 8 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.18, ease: [0.16, 1, 0.3, 1] }}
      className="max-w-7xl mx-auto px-4 sm:px-6 py-6 sm:py-8 space-y-6"
    >
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-end sm:justify-between gap-4">
        <div className="space-y-1">
          <h1 className="text-2xl font-bold tracking-tight text-slate-900">
            Administration Overview
          </h1>
          <p className="text-sm text-slate-600">
            Manage users, review separate User &amp; Admin date-wise audit logs, and monitor database storage.
          </p>
        </div>

        <div className="grid grid-cols-2 sm:flex items-center gap-2 shrink-0">
          <button
            type="button"
            disabled={refreshing}
            onClick={() => void loadOverview(true)}
            className="inline-flex items-center justify-center gap-2 min-h-[42px] px-3.5 rounded-lg border border-slate-300 bg-[#f4f6f9] text-sm font-semibold text-slate-700 hover:bg-white transition-colors whitespace-nowrap disabled:opacity-60"
          >
            <RefreshCw className={`w-4 h-4 ${refreshing ? 'animate-spin' : ''}`} />
            Refresh
          </button>
          <button
            type="button"
            onClick={() => onNavigate('admin_users')}
            className="inline-flex items-center justify-center gap-2 min-h-[42px] px-4 rounded-lg bg-teal-700 hover:bg-teal-800 text-white text-sm font-semibold transition-colors whitespace-nowrap"
          >
            Manage Users
            <ArrowRight className="w-4 h-4" />
          </button>
        </div>
      </div>

      {/* KPI Grid */}
      <section
        aria-label="Workspace metrics"
        className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-6 gap-3.5"
      >
        {metrics.map((item, idx) => {
          const Icon = item.icon;
          return (
            <motion.div
              key={item.label}
              initial={{ opacity: 0, y: 8 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.16, delay: idx * 0.025, ease: [0.16, 1, 0.3, 1] }}
              className="bg-[#f4f6f9] border border-slate-300 rounded-xl p-4 space-y-2.5"
            >
              <div className="flex items-center justify-between text-slate-600">
                <span className="text-xs font-medium">{item.label}</span>
                <Icon className={`w-4 h-4 ${item.accent}`} />
              </div>
              <div className="text-2xl font-bold font-mono tabular-nums text-slate-900">
                {item.value}
              </div>
            </motion.div>
          );
        })}
      </section>

      {/* Policy & TiDB Storage Notice */}
      <section className="bg-[#f4f6f9] border border-slate-300 rounded-xl p-4 sm:p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div className="flex items-start gap-3">
          <Database className="w-5 h-5 text-teal-700 shrink-0 mt-0.5" />
          <div className="space-y-1 text-sm">
            <p className="font-semibold text-slate-900">
              Data Persistence &amp; Retention Policy ·{' '}
              <span className={isTiDB ? 'text-emerald-700' : 'text-teal-800'}>
                {isTiDB ? 'TiDB Cloud Connected' : 'Local Store (TiDB Ready)'}
              </span>
            </p>
            <p className="text-slate-600 leading-relaxed text-xs sm:text-sm">
              {overview.settings.privacyNotice} Retention:{' '}
              <strong className="font-mono tabular-nums text-slate-900">
                {overview.settings.logRetentionDays} days
              </strong>{' '}
              · Session expiry:{' '}
              <strong className="font-mono tabular-nums text-slate-900">
                {overview.settings.sessionTimeoutHours}h
              </strong>
              .
            </p>
          </div>
        </div>
        <button
          type="button"
          onClick={() => onNavigate('admin_settings')}
          className="inline-flex items-center justify-center gap-1.5 min-h-[40px] px-3.5 rounded-lg border border-slate-300 bg-white text-xs font-semibold text-slate-700 hover:bg-slate-100 transition-colors shrink-0 whitespace-nowrap"
        >
          <SlidersHorizontal className="w-3.5 h-3.5" />
          Governance &amp; DB
        </button>
      </section>

      {/* Quick Navigation Tiles */}
      <section className="grid sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <button
          type="button"
          onClick={() => onNavigate('admin_users')}
          className="text-left bg-[#f4f6f9] border border-slate-300 hover:border-teal-600 rounded-xl p-5 transition-colors space-y-2"
        >
          <div className="flex items-center justify-between">
            <Users className="w-5 h-5 text-teal-700" />
            <ArrowRight className="w-4 h-4 text-slate-500" />
          </div>
          <h2 className="text-sm font-semibold text-slate-900">User Directory</h2>
          <p className="text-xs text-slate-600 leading-relaxed">
            Create accounts, issue encrypted one-time passwords, revoke sessions, and inspect linked Google Sheets.
          </p>
        </button>

        <button
          type="button"
          onClick={() => onNavigate('admin_tickets')}
          className="text-left bg-[#f4f6f9] border border-slate-300 hover:border-teal-600 rounded-xl p-5 transition-colors space-y-2"
        >
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              <Ticket className="w-5 h-5 text-amber-700" />
              {overview.openTicketsCount > 0 && (
                <span className="font-mono text-xs font-bold px-1.5 py-0.5 rounded bg-amber-100 text-amber-900">
                  {overview.openTicketsCount} Open
                </span>
              )}
            </div>
            <ArrowRight className="w-4 h-4 text-slate-500" />
          </div>
          <h2 className="text-sm font-semibold text-slate-900">Password Reset Tickets</h2>
          <p className="text-xs text-slate-600 leading-relaxed">
            Review Forgot Password requests, change user passwords, and notify them by email.
          </p>
        </button>

        <button
          type="button"
          onClick={() => onNavigate('admin_activity')}
          className="text-left bg-[#f4f6f9] border border-slate-300 hover:border-teal-600 rounded-xl p-5 transition-colors space-y-2"
        >
          <div className="flex items-center justify-between">
            <Activity className="w-5 h-5 text-teal-700" />
            <ArrowRight className="w-4 h-4 text-slate-500" />
          </div>
          <h2 className="text-sm font-semibold text-slate-900">User Audit Logs (Date-Wise)</h2>
          <p className="text-xs text-slate-600 leading-relaxed">
            Filter user logins, sheet edits, Follow-Up updates, and IP logs by date range and export CSV.
          </p>
        </button>

        <button
          type="button"
          onClick={() => onNavigate('admin_audit')}
          className="text-left bg-[#f4f6f9] border border-slate-300 hover:border-teal-600 rounded-xl p-5 transition-colors space-y-2"
        >
          <div className="flex items-center justify-between">
            <Shield className="w-5 h-5 text-teal-700" />
            <ArrowRight className="w-4 h-4 text-slate-500" />
          </div>
          <h2 className="text-sm font-semibold text-slate-900">Admin Audit Logs (Date-Wise)</h2>
          <p className="text-xs text-slate-600 leading-relaxed">
            Separate immutable log of admin actions: user provisioning, password resets, and policy edits.
          </p>
        </button>
      </section>

      {/* Recent Activity */}
      <section className="bg-[#f4f6f9] border border-slate-300 rounded-xl overflow-hidden">
        <div className="px-5 py-4 border-b border-slate-300 flex items-center justify-between gap-4">
          <div>
            <h2 className="text-base font-semibold text-slate-900">
              Recent User &amp; Sheet Activity
            </h2>
            <p className="text-xs text-slate-600 mt-0.5">
              Latest authentication, spreadsheet edit, and follow-up events across all accounts
            </p>
          </div>
          <button
            type="button"
            onClick={() => onNavigate('admin_activity')}
            className="text-xs font-semibold text-teal-800 hover:underline whitespace-nowrap"
          >
            View Date-Wise Logs
          </button>
        </div>

        {overview.recentActivity.length === 0 ? (
          <div className="p-8 text-center text-sm text-slate-600">
            No user activity recorded yet.
          </div>
        ) : (
          <div className="overflow-x-auto bg-white">
            <table className="w-full text-left border-collapse text-sm">
              <thead>
                <tr className="border-b border-slate-300 text-xs font-semibold text-slate-600 bg-[#e8edf2]">
                  <th className="py-3 px-4">User</th>
                  <th className="py-3 px-4">Event</th>
                  <th className="py-3 px-4">Last Known IP</th>
                  <th className="py-3 px-4 hidden md:table-cell">Device / Browser</th>
                  <th className="py-3 px-4 text-right">Time</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200">
                {overview.recentActivity.map((event) => (
                  <tr key={event.id} className="hover:bg-[#f4f6f9] transition-colors">
                    <td className="py-3 px-4">
                      <div className="font-medium text-slate-900">{event.userName}</div>
                      <div className="text-xs text-slate-500">{event.userEmail}</div>
                    </td>
                    <td className="py-3 px-4">
                      <div className="font-medium text-slate-800">
                        {formatEventLabel(event.eventType)}
                      </div>
                      {event.details && (
                        <div className="text-xs text-slate-500 max-w-xs truncate">
                          {event.details}
                        </div>
                      )}
                    </td>
                    <td className="py-3 px-4 font-mono text-xs tabular-nums text-slate-700 whitespace-nowrap">
                      {event.ipAddress}
                    </td>
                    <td className="py-3 px-4 text-xs text-slate-600 hidden md:table-cell">
                      {event.deviceInfo}
                    </td>
                    <td className="py-3 px-4 text-right font-mono text-xs tabular-nums text-slate-600 whitespace-nowrap">
                      {formatDateTime(event.createdAt)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </motion.div>
  );
};
