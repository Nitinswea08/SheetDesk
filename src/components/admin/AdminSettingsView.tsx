import React, { useEffect, useState } from 'react';
import { CheckCircle2, Database, Save, Shield } from 'lucide-react';
import { motion } from 'motion/react';
import type { WorkspaceSettings } from '../../types/index.ts';
import { api, ApiError } from '../../services/api.ts';
import { PWAInstallButton } from '../common/PlatformControls.tsx';

interface AdminSettingsViewProps {
  settings: WorkspaceSettings | null;
  onSettingsUpdated: (settings: WorkspaceSettings) => void;
  onToast: (type: 'success' | 'error' | 'warning' | 'info', msg: string) => void;
}

export const AdminSettingsView: React.FC<AdminSettingsViewProps> = ({
  settings,
  onSettingsUpdated,
  onToast,
}) => {
  const [logRetentionDays, setLogRetentionDays] = useState(settings?.logRetentionDays ?? 90);
  const [sessionTimeoutHours, setSessionTimeoutHours] = useState(
    settings?.sessionTimeoutHours ?? 24
  );
  const [privacyNotice, setPrivacyNotice] = useState(settings?.privacyNotice ?? '');
  const [storageBackend, setStorageBackend] = useState<'tidb' | 'local'>('local');
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (settings) {
      setLogRetentionDays(settings.logRetentionDays);
      setSessionTimeoutHours(settings.sessionTimeoutHours);
      setPrivacyNotice(settings.privacyNotice);
    }
  }, [settings]);

  useEffect(() => {
    void api
      .adminOverview()
      .then((res) => {
        if (res.storageBackend) setStorageBackend(res.storageBackend);
      })
      .catch(() => {
        // ignore
      });
  }, []);

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      const res = await api.adminUpdateSettings({
        logRetentionDays: Number(logRetentionDays),
        sessionTimeoutHours: Number(sessionTimeoutHours),
        privacyNotice: privacyNotice.trim(),
      });
      onSettingsUpdated(res.settings);
      onToast('success', 'Workspace retention and security settings updated.');
    } catch (err) {
      onToast('error', err instanceof ApiError ? err.message : 'Unable to save settings.');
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
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-3">
        <div className="space-y-1">
          <h1 className="text-2xl font-bold tracking-tight text-slate-900">
            Workspace Governance &amp; Database
          </h1>
          <p className="text-sm text-slate-600">
            Configure audit retention, session expiration, and verify TiDB Cloud persistence status.
          </p>
        </div>
        <PWAInstallButton />
      </div>

      {/* TiDB Cloud Persistence Status */}
      <section className="bg-[#f4f6f9] border border-slate-300 rounded-xl p-5 sm:p-6 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2 text-slate-900 font-semibold text-sm">
            <Database className="w-4 h-4 text-teal-700" />
            TiDB Cloud Persistence (MySQL-Compatible)
          </div>
          <span
            className={`inline-flex items-center gap-1.5 text-xs font-semibold ${
              storageBackend === 'tidb' ? 'text-emerald-700' : 'text-teal-800'
            }`}
          >
            <CheckCircle2 className="w-3.5 h-3.5" />
            {storageBackend === 'tidb' ? 'Connected to TiDB Cloud' : 'Local Store Active (TiDB Ready)'}
          </span>
        </div>

        <p className="text-xs text-slate-600 leading-relaxed">
          SheetDesk automatically persists users, scrypt-hashed login credentials, sessions, linked Google Sheets, Follow-Up routines, and separate date-indexed tables for{' '}
          <span className="font-mono text-slate-800">sd_user_audit_logs</span> and{' '}
          <span className="font-mono text-slate-800">sd_admin_audit_logs</span> to TiDB Cloud over TLS whenever server secrets are set:
        </p>

        <div className="rounded-lg bg-white border border-slate-300 px-3.5 py-2.5 font-mono text-[11px] text-slate-700 flex flex-wrap gap-x-4 gap-y-1">
          <span>TIDB_HOST</span>
          <span>TIDB_PORT=4000</span>
          <span>TIDB_USER</span>
          <span>TIDB_PASSWORD</span>
          <span>TIDB_DATABASE</span>
        </div>
      </section>

      {/* Policy Form */}
      <form
        onSubmit={handleSave}
        className="bg-[#f4f6f9] border border-slate-300 rounded-xl p-5 sm:p-6 space-y-5"
      >
        <div className="flex items-center gap-2.5 text-slate-900 font-semibold text-sm">
          <Shield className="w-4 h-4 text-teal-700" />
          Security &amp; Retention Policy
        </div>

        <div className="grid sm:grid-cols-2 gap-4">
          <div>
            <label htmlFor="retention-days" className="block text-xs font-medium text-slate-800 mb-1.5">
              Activity &amp; IP Log Retention (Days)
            </label>
            <input
              id="retention-days"
              type="number"
              min={7}
              max={730}
              required
              value={logRetentionDays}
              onChange={(e) => setLogRetentionDays(Number(e.target.value))}
              className="w-full min-h-[42px] px-3 rounded-lg bg-white border border-slate-300 font-mono text-sm tabular-nums text-slate-900 focus:outline-none focus:ring-2 focus:ring-teal-600"
            />
            <p className="text-[11px] text-slate-600 mt-1">
              Allowed range: 7 to 730 days. Older logs are pruned automatically.
            </p>
          </div>

          <div>
            <label htmlFor="session-timeout" className="block text-xs font-medium text-slate-800 mb-1.5">
              Session Expiration Window (Hours)
            </label>
            <input
              id="session-timeout"
              type="number"
              min={1}
              max={168}
              required
              value={sessionTimeoutHours}
              onChange={(e) => setSessionTimeoutHours(Number(e.target.value))}
              className="w-full min-h-[42px] px-3 rounded-lg bg-white border border-slate-300 font-mono text-sm tabular-nums text-slate-900 focus:outline-none focus:ring-2 focus:ring-teal-600"
            />
            <p className="text-[11px] text-slate-600 mt-1">
              Allowed range: 1 to 168 hours (7 days). Applies to newly issued sessions.
            </p>
          </div>
        </div>

        <div>
          <label htmlFor="privacy-notice" className="block text-xs font-medium text-slate-800 mb-1.5">
            User Privacy &amp; Security Notice
          </label>
          <textarea
            id="privacy-notice"
            rows={4}
            required
            value={privacyNotice}
            onChange={(e) => setPrivacyNotice(e.target.value)}
            className="w-full p-3 rounded-lg bg-white border border-slate-300 text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-teal-600"
          />
          <p className="text-[11px] text-slate-600 mt-1">
            Displayed on the sign-in screen and inside the administrator audit console.
          </p>
        </div>

        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pt-2">
          <span className="text-xs text-slate-600 font-mono tabular-nums">
            {settings?.updatedAt ? `Last updated ${new Date(settings.updatedAt).toLocaleString()}` : ''}
          </span>
          <button
            type="submit"
            disabled={saving}
            className="inline-flex items-center justify-center gap-2 min-h-[42px] px-4 rounded-lg bg-teal-700 hover:bg-teal-800 text-white text-sm font-semibold disabled:opacity-60 whitespace-nowrap"
          >
            <Save className="w-4 h-4" />
            {saving ? 'Saving...' : 'Save Policy'}
          </button>
        </div>
      </form>
    </motion.div>
  );
};
