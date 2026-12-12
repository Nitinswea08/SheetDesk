import React, { useCallback, useEffect, useState } from 'react';
import {
  Activity,
  Calendar,
  CheckCircle2,
  Lock,
  RefreshCw,
  Shield,
  User as UserIcon,
} from 'lucide-react';
import { motion } from 'motion/react';
import type { ActivityEvent, SafeUser } from '../../types/index.ts';
import { api } from '../../services/api.ts';
import { GoogleSignInButton, PWAInstallButton } from '../common/PlatformControls.tsx';

interface UserProfileViewProps {
  user: SafeUser;
  googleConnected: boolean;
  onConnectGoogle: () => Promise<void>;
}

function isoDateDaysAgo(days: number): string {
  const d = new Date(Date.now() - days * 86_400_000);
  return d.toISOString().slice(0, 10);
}

export const UserProfileView: React.FC<UserProfileViewProps> = ({
  user,
  googleConnected,
  onConnectGoogle,
}) => {
  const [fromDate, setFromDate] = useState('');
  const [toDate, setToDate] = useState('');
  const [logs, setLogs] = useState<ActivityEvent[]>([]);
  const [loadingLogs, setLoadingLogs] = useState(true);

  const loadMyLogs = useCallback(async () => {
    setLoadingLogs(true);
    try {
      const res = await api.myActivity({
        fromDate: fromDate || undefined,
        toDate: toDate || undefined,
        pageSize: 40,
      });
      setLogs(res.logs);
    } catch {
      // ignore transient error
    } finally {
      setLoadingLogs(false);
    }
  }, [fromDate, toDate]);

  useEffect(() => {
    void loadMyLogs();
  }, [loadMyLogs]);

  const applyPreset = (days: number | 'all') => {
    if (days === 'all') {
      setFromDate('');
      setToDate('');
      return;
    }
    const today = isoDateDaysAgo(0);
    setFromDate(isoDateDaysAgo(days));
    setToDate(today);
  };

  return (
    <motion.div
      initial={{ opacity: 0, y: 8 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.18, ease: [0.16, 1, 0.3, 1] }}
      className="max-w-4xl mx-auto px-4 sm:px-6 py-6 sm:py-8 space-y-6"
    >
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-3">
        <div className="space-y-1">
          <h1 className="text-2xl font-bold text-slate-900">Profile & My Audit Log</h1>
          <p className="text-sm text-slate-600">
            Account details, Google Sheets authorization, and your personal date-wise activity trail.
          </p>
        </div>
        <PWAInstallButton />
      </div>

      {/* Account Summary */}
      <section className="bg-[#f4f6f9] border border-slate-300 rounded-xl p-5 sm:p-6 space-y-5">
        <div className="flex items-center gap-4">
          <div className="w-12 h-12 rounded-xl bg-teal-50 border border-teal-600/30 flex items-center justify-center text-teal-800 shrink-0">
            <UserIcon className="w-6 h-6" />
          </div>
          <div className="min-w-0">
            <h2 className="text-base font-semibold text-slate-900 truncate">{user.name}</h2>
            <p className="text-sm text-slate-600 truncate">
              {user.email} · {user.role === 'admin' ? 'Administrator' : 'Standard User'}
            </p>
          </div>
        </div>

        <dl className="grid sm:grid-cols-2 lg:grid-cols-4 gap-4 pt-4 border-t border-slate-300/80 text-sm">
          <div>
            <dt className="text-xs text-slate-500">Account Status</dt>
            <dd className="mt-0.5 font-semibold text-emerald-700 capitalize">{user.status}</dd>
          </div>
          <div>
            <dt className="text-xs text-slate-500">Authentication</dt>
            <dd className="mt-0.5 font-medium text-slate-900">
              {user.authProvider === 'google' ? 'Google Workspace' : 'Managed Account'}
            </dd>
          </div>
          <div>
            <dt className="text-xs text-slate-500">Last Login</dt>
            <dd className="mt-0.5 font-mono text-xs tabular-nums text-slate-700">
              {user.lastLoginAt ? new Date(user.lastLoginAt).toLocaleString() : 'Current session'}
            </dd>
          </div>
          <div>
            <dt className="text-xs text-slate-500">Password Updated</dt>
            <dd className="mt-0.5 font-mono text-xs tabular-nums text-slate-700">
              {user.passwordChangedAt
                ? new Date(user.passwordChangedAt).toLocaleDateString()
                : 'Managed by provider'}
            </dd>
          </div>
        </dl>
      </section>

      {/* Google Sheets OAuth Connection & Password Policy */}
      <div className="grid md:grid-cols-2 gap-4">
        <section className="bg-[#f4f6f9] border border-slate-300 rounded-xl p-5 flex flex-col justify-between gap-4">
          <div className="space-y-1.5">
            <h2 className="text-sm font-semibold text-slate-900 flex items-center gap-2">
              <Shield className="w-4 h-4 text-teal-700" />
              Google Sheets Live Sync
            </h2>
            <p className="text-xs text-slate-600 leading-relaxed">
              {googleConnected
                ? 'Authorized in this session (in-memory OAuth token only; edits sync directly to Google Sheets).'
                : 'Authorize with Google to load private spreadsheets and enable automatic write-back sync.'}
            </p>
          </div>
          <div>
            {googleConnected ? (
              <span className="inline-flex items-center gap-1.5 text-sm font-semibold text-emerald-700">
                <CheckCircle2 className="w-4 h-4" />
                Connected
              </span>
            ) : (
              <GoogleSignInButton
                label="Connect Google Sheets"
                onClick={() => void onConnectGoogle()}
              />
            )}
          </div>
        </section>

        <section className="bg-[#f4f6f9] border border-slate-300 rounded-xl p-5 space-y-2">
          <div className="flex items-center gap-2 text-slate-900 font-semibold text-sm">
            <Lock className="w-4 h-4 text-teal-700" />
            <h2>Password Security</h2>
          </div>
          <p className="text-xs text-slate-600 leading-relaxed">
            Passwords are encrypted using salted scrypt hashing and never stored in plaintext. Self-service password changes are disabled after onboarding; contact your workspace administrator for a reset.
          </p>
        </section>
      </div>

      {/* Personal Date-Wise User Audit Log */}
      <section className="bg-[#f4f6f9] border border-slate-300 rounded-xl p-5 sm:p-6 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <Activity className="w-4 h-4 text-teal-700 shrink-0" />
            <div>
              <h2 className="text-base font-semibold text-slate-900">My Activity Audit Log (Date-Wise)</h2>
              <p className="text-xs text-slate-600">
                Your personal logins, sheet edits, Primary Sheet changes, and Follow-Up actions.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => void loadMyLogs()}
            className="inline-flex items-center justify-center gap-1.5 min-h-[38px] px-3 rounded-lg border border-slate-300 bg-white text-xs font-semibold text-slate-700 hover:bg-slate-100 whitespace-nowrap self-start sm:self-auto"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loadingLogs ? 'animate-spin' : ''}`} />
            Refresh
          </button>
        </div>

        {/* Date-Wise Filter Controls */}
        <div className="grid sm:grid-cols-12 gap-2.5 items-end pt-2 border-t border-slate-300/70">
          <div className="sm:col-span-3">
            <label htmlFor="my-log-from" className="block text-[11px] font-medium text-slate-600 mb-1">
              From Date
            </label>
            <input
              id="my-log-from"
              type="date"
              value={fromDate}
              onChange={(e) => setFromDate(e.target.value)}
              className="w-full min-h-[40px] px-2.5 rounded-lg bg-white border border-slate-300 text-xs font-mono text-slate-900"
            />
          </div>
          <div className="sm:col-span-3">
            <label htmlFor="my-log-to" className="block text-[11px] font-medium text-slate-600 mb-1">
              To Date
            </label>
            <input
              id="my-log-to"
              type="date"
              value={toDate}
              onChange={(e) => setToDate(e.target.value)}
              className="w-full min-h-[40px] px-2.5 rounded-lg bg-white border border-slate-300 text-xs font-mono text-slate-900"
            />
          </div>
          <div className="sm:col-span-6 grid grid-cols-4 gap-1.5">
            <button
              type="button"
              onClick={() => applyPreset(0)}
              className="min-h-[40px] px-2 rounded-lg border border-slate-300 bg-white hover:bg-slate-100 text-xs font-medium text-slate-700 whitespace-nowrap"
            >
              Today
            </button>
            <button
              type="button"
              onClick={() => applyPreset(7)}
              className="min-h-[40px] px-2 rounded-lg border border-slate-300 bg-white hover:bg-slate-100 text-xs font-medium text-slate-700 whitespace-nowrap"
            >
              7 Days
            </button>
            <button
              type="button"
              onClick={() => applyPreset(30)}
              className="min-h-[40px] px-2 rounded-lg border border-slate-300 bg-white hover:bg-slate-100 text-xs font-medium text-slate-700 whitespace-nowrap"
            >
              30 Days
            </button>
            <button
              type="button"
              onClick={() => applyPreset('all')}
              className="min-h-[40px] px-2 rounded-lg border border-slate-300 bg-white hover:bg-slate-100 text-xs font-medium text-slate-700 whitespace-nowrap"
            >
              All
            </button>
          </div>
        </div>

        {/* Log List */}
        {loadingLogs ? (
          <div className="py-8 text-center text-xs text-slate-500">Loading your activity trail...</div>
        ) : logs.length === 0 ? (
          <div className="py-8 text-center text-xs text-slate-500 flex flex-col items-center gap-2">
            <Calendar className="w-5 h-5 text-slate-400" />
            No activity recorded in this date range.
          </div>
        ) : (
          <div className="divide-y divide-slate-200 border border-slate-300 rounded-lg bg-white overflow-hidden">
            {logs.map((item) => (
              <div
                key={item.id}
                className="px-4 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-1.5 text-xs"
              >
                <div className="space-y-0.5 min-w-0">
                  <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
                    <span className="font-mono font-semibold text-teal-800">{item.eventType}</span>
                    <span className="text-slate-400">·</span>
                    <span className="text-slate-800">{item.details || 'Account activity'}</span>
                  </div>
                  <p className="text-[11px] text-slate-500">{item.deviceInfo}</p>
                </div>
                <span className="font-mono text-[11px] tabular-nums text-slate-500 whitespace-nowrap shrink-0">
                  {new Date(item.createdAt).toLocaleString()}
                </span>
              </div>
            ))}
          </div>
        )}
      </section>
    </motion.div>
  );
};
