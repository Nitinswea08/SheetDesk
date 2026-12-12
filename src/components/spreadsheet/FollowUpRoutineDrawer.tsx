import React, { useEffect, useState } from 'react';
import { Bell, CheckCircle2, Clock, Star, X } from 'lucide-react';
import { motion } from 'motion/react';
import type { FollowUpRoutineConfig, WorksheetData } from '../../types/index.ts';
import {
  extractWorksheetColumns,
  suggestDefaultFollowUpRoutine,
} from '../../utils/followUpEngine.ts';

interface FollowUpRoutineDrawerProps {
  open: boolean;
  sheetAlias: string;
  isPrimary: boolean;
  tabs: WorksheetData[];
  activeTab: WorksheetData;
  currentRoutine: FollowUpRoutineConfig | null;
  onSetPrimary: () => Promise<void>;
  onSaveRoutine: (routine: FollowUpRoutineConfig | null) => Promise<void>;
  onClose: () => void;
}

export const FollowUpRoutineDrawer: React.FC<FollowUpRoutineDrawerProps> = ({
  open,
  sheetAlias,
  isPrimary,
  tabs,
  activeTab,
  currentRoutine,
  onSetPrimary,
  onSaveRoutine,
  onClose,
}) => {
  const [selectedTabName, setSelectedTabName] = useState(
    currentRoutine?.tabName || activeTab.name
  );
  const [enabled, setEnabled] = useState(currentRoutine?.enabled ?? true);
  const [contactCol, setContactCol] = useState(0);
  const [dateTimeCol, setDateTimeCol] = useState(1);
  const [statusCol, setStatusCol] = useState<number | null>(null);
  const [phoneCol, setPhoneCol] = useState<number | null>(null);
  const [notesCol, setNotesCol] = useState<number | null>(null);
  const [defaultTime, setDefaultTime] = useState('10:00');
  const [leadMinutes, setLeadMinutes] = useState(15);
  const [notificationsEnabled, setNotificationsEnabled] = useState(true);
  const [saving, setSaving] = useState(false);
  const [settingPrimary, setSettingPrimary] = useState(false);

  const selectedTab = tabs.find((t) => t.name === selectedTabName) || activeTab;
  const columns = extractWorksheetColumns(selectedTab);

  useEffect(() => {
    if (!open) return;
    if (currentRoutine) {
      setSelectedTabName(currentRoutine.tabName || activeTab.name);
      setEnabled(currentRoutine.enabled);
      setContactCol(currentRoutine.contactCol);
      setDateTimeCol(currentRoutine.dateTimeCol);
      setStatusCol(currentRoutine.statusCol);
      setPhoneCol(currentRoutine.phoneCol);
      setNotesCol(currentRoutine.notesCol);
      setDefaultTime(currentRoutine.defaultTime || '10:00');
      setLeadMinutes(currentRoutine.leadMinutes || 15);
      setNotificationsEnabled(currentRoutine.notificationsEnabled);
    } else {
      const suggested = suggestDefaultFollowUpRoutine(activeTab);
      setSelectedTabName(suggested.tabName);
      setEnabled(true);
      setContactCol(suggested.contactCol);
      setDateTimeCol(suggested.dateTimeCol);
      setStatusCol(suggested.statusCol);
      setPhoneCol(suggested.phoneCol);
      setNotesCol(suggested.notesCol);
      setDefaultTime(suggested.defaultTime);
      setLeadMinutes(suggested.leadMinutes);
      setNotificationsEnabled(true);
    }
  }, [open, currentRoutine, activeTab]);

  if (!open) return null;

  const handleRequestNotificationPermission = async () => {
    if (typeof window !== 'undefined' && 'Notification' in window) {
      try {
        await window.Notification.requestPermission();
      } catch {
        // ignore browser denial
      }
    }
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      if (notificationsEnabled) {
        await handleRequestNotificationPermission();
      }
      await onSaveRoutine({
        enabled,
        tabName: selectedTab.name,
        contactCol,
        dateTimeCol,
        statusCol,
        phoneCol,
        notesCol,
        defaultTime,
        leadMinutes,
        notificationsEnabled,
        updatedAt: new Date().toISOString(),
      });
      onClose();
    } finally {
      setSaving(false);
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="followup-routine-title"
      className="fixed inset-0 z-50 flex justify-end bg-slate-900/35 backdrop-blur-xs"
      onClick={onClose}
    >
      <motion.div
        initial={{ x: 40, opacity: 0 }}
        animate={{ x: 0, opacity: 1 }}
        transition={{ duration: 0.18, ease: [0.16, 1, 0.3, 1] }}
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-md h-full bg-[#f4f6f9] border-l border-slate-300 shadow-2xl flex flex-col overflow-hidden"
      >
        {/* Header */}
        <div className="px-5 py-4 border-b border-slate-300/80 flex items-center justify-between gap-3 bg-[#eef2f6]">
          <div className="min-w-0">
            <h2
              id="followup-routine-title"
              className="text-base font-bold text-slate-900 truncate"
            >
              Follow-Up Routine &amp; Alerts
            </h2>
            <p className="text-xs text-slate-600 truncate">{sheetAlias}</p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close follow-up routine"
            className="min-h-[38px] min-w-[38px] flex items-center justify-center rounded-lg border border-slate-300 bg-[#f7f9fb] text-slate-600 hover:text-slate-900 shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <form onSubmit={handleSave} className="flex-1 overflow-y-auto p-5 space-y-5">
          {/* Primary Working Sheet Banner */}
          <div className="rounded-xl border border-slate-300 bg-[#f8fafc] p-4 flex items-center justify-between gap-3">
            <div className="min-w-0 space-y-0.5">
              <div className="text-xs font-semibold text-slate-900 flex items-center gap-1.5">
                <Star
                  className={`w-3.5 h-3.5 shrink-0 ${
                    isPrimary ? 'text-amber-600 fill-amber-500' : 'text-slate-400'
                  }`}
                />
                {isPrimary ? 'Primary Working Sheet' : 'Secondary Sheet'}
              </div>
              <p className="text-[11px] text-slate-600 leading-snug">
                {isPrimary
                  ? 'Your Follow-Up Dashboard leads with this sheet’s routine.'
                  : 'Set as Primary to feature this sheet at the top of your Follow-Up Dashboard.'}
              </p>
            </div>
            {!isPrimary && (
              <button
                type="button"
                disabled={settingPrimary}
                onClick={async () => {
                  setSettingPrimary(true);
                  try {
                    await onSetPrimary();
                  } finally {
                    setSettingPrimary(false);
                  }
                }}
                className="min-h-[38px] px-3 rounded-lg border border-teal-700/40 bg-teal-700/10 text-teal-900 text-xs font-semibold hover:bg-teal-700/15 whitespace-nowrap shrink-0 disabled:opacity-60"
              >
                {settingPrimary ? 'Setting...' : 'Set Primary'}
              </button>
            )}
          </div>

          {/* Enable Toggle */}
          <label className="flex items-center justify-between gap-3 rounded-xl border border-slate-300 bg-[#f8fafc] px-4 py-3 cursor-pointer">
            <div className="space-y-0.5">
              <div className="text-sm font-semibold text-slate-900">Enable Follow-Up Routine</div>
              <div className="text-xs text-slate-600">
                Track rows from selected columns in your Follow-Up Dashboard
              </div>
            </div>
            <input
              type="checkbox"
              checked={enabled}
              onChange={(e) => setEnabled(e.target.checked)}
              className="w-5 h-5 accent-teal-700 rounded shrink-0"
            />
          </label>

          {/* Worksheet Tab */}
          <div>
            <label
              htmlFor="fu-tab"
              className="block text-xs font-semibold text-slate-700 mb-1.5"
            >
              Worksheet Tab
            </label>
            <select
              id="fu-tab"
              value={selectedTab.name}
              onChange={(e) => setSelectedTabName(e.target.value)}
              className="w-full min-h-[42px] px-3 rounded-lg bg-[#f8fafc] border border-slate-300 text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-teal-700"
            >
              {tabs.map((t) => (
                <option key={t.id} value={t.name}>
                  {t.name}
                </option>
              ))}
            </select>
          </div>

          {/* Column Mappings */}
          <div className="space-y-3.5">
            <div className="text-xs font-semibold text-slate-800">
              Select Sheet Columns (Row 1 Headers)
            </div>

            <div>
              <label htmlFor="fu-contact-col" className="block text-xs font-medium text-slate-700 mb-1">
                Person / Client Name Column
              </label>
              <select
                id="fu-contact-col"
                value={contactCol}
                onChange={(e) => setContactCol(Number(e.target.value))}
                className="w-full min-h-[42px] px-3 rounded-lg bg-[#f8fafc] border border-slate-300 text-sm text-slate-900"
              >
                {columns.map((c) => (
                  <option key={c.index} value={c.index}>
                    {c.label}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label htmlFor="fu-time-col" className="block text-xs font-medium text-slate-700 mb-1">
                Follow-Up Date / Time Column
              </label>
              <select
                id="fu-time-col"
                value={dateTimeCol}
                onChange={(e) => setDateTimeCol(Number(e.target.value))}
                className="w-full min-h-[42px] px-3 rounded-lg bg-[#f8fafc] border border-slate-300 text-sm text-slate-900"
              >
                {columns.map((c) => (
                  <option key={c.index} value={c.index}>
                    {c.label}
                  </option>
                ))}
              </select>
              <p className="text-[11px] text-slate-500 mt-1">
                Supports formats like <code className="font-mono">2026-12-12 14:30</code>,{' '}
                <code className="font-mono">2026-12-12</code>, or <code className="font-mono">3:30 PM</code>.
              </p>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label htmlFor="fu-status-col" className="block text-xs font-medium text-slate-700 mb-1">
                  Status Column (Optional)
                </label>
                <select
                  id="fu-status-col"
                  value={statusCol === null ? '' : String(statusCol)}
                  onChange={(e) => setStatusCol(e.target.value === '' ? null : Number(e.target.value))}
                  className="w-full min-h-[42px] px-3 rounded-lg bg-[#f8fafc] border border-slate-300 text-sm text-slate-900"
                >
                  <option value="">None</option>
                  {columns.map((c) => (
                    <option key={c.index} value={c.index}>
                      {c.label}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label htmlFor="fu-phone-col" className="block text-xs font-medium text-slate-700 mb-1">
                  Phone / Contact Column
                </label>
                <select
                  id="fu-phone-col"
                  value={phoneCol === null ? '' : String(phoneCol)}
                  onChange={(e) => setPhoneCol(e.target.value === '' ? null : Number(e.target.value))}
                  className="w-full min-h-[42px] px-3 rounded-lg bg-[#f8fafc] border border-slate-300 text-sm text-slate-900"
                >
                  <option value="">None</option>
                  {columns.map((c) => (
                    <option key={c.index} value={c.index}>
                      {c.label}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <div>
              <label htmlFor="fu-notes-col" className="block text-xs font-medium text-slate-700 mb-1">
                Notes / Remark Column (Optional)
              </label>
              <select
                id="fu-notes-col"
                value={notesCol === null ? '' : String(notesCol)}
                onChange={(e) => setNotesCol(e.target.value === '' ? null : Number(e.target.value))}
                className="w-full min-h-[42px] px-3 rounded-lg bg-[#f8fafc] border border-slate-300 text-sm text-slate-900"
              >
                <option value="">None</option>
                {columns.map((c) => (
                  <option key={c.index} value={c.index}>
                    {c.label}
                  </option>
                ))}
              </select>
            </div>
          </div>

          {/* Timing & Notifications */}
          <div className="grid grid-cols-2 gap-3 pt-1">
            <div>
              <label
                htmlFor="fu-default-time"
                className="flex items-center gap-1 text-xs font-medium text-slate-700 mb-1"
              >
                <Clock className="w-3.5 h-3.5 text-teal-700" />
                Default Routine Time
              </label>
              <input
                id="fu-default-time"
                type="time"
                value={defaultTime}
                onChange={(e) => setDefaultTime(e.target.value)}
                className="w-full min-h-[42px] px-3 rounded-lg bg-[#f8fafc] border border-slate-300 font-mono text-sm text-slate-900"
              />
            </div>

            <div>
              <label
                htmlFor="fu-lead-mins"
                className="flex items-center gap-1 text-xs font-medium text-slate-700 mb-1"
              >
                <Bell className="w-3.5 h-3.5 text-teal-700" />
                Notify Before
              </label>
              <select
                id="fu-lead-mins"
                value={leadMinutes}
                onChange={(e) => setLeadMinutes(Number(e.target.value))}
                className="w-full min-h-[42px] px-3 rounded-lg bg-[#f8fafc] border border-slate-300 text-sm text-slate-900"
              >
                <option value={5}>5 minutes before</option>
                <option value={15}>15 minutes before</option>
                <option value={30}>30 minutes before</option>
                <option value={60}>1 hour before</option>
              </select>
            </div>
          </div>

          <label className="flex items-center justify-between gap-3 rounded-xl border border-slate-300 bg-[#f8fafc] px-4 py-3 cursor-pointer">
            <div className="space-y-0.5">
              <div className="text-sm font-semibold text-slate-900">Push &amp; In-App Alerts</div>
              <div className="text-xs text-slate-600">
                Notify automatically when a scheduled follow-up time arrives
              </div>
            </div>
            <input
              type="checkbox"
              checked={notificationsEnabled}
              onChange={(e) => setNotificationsEnabled(e.target.checked)}
              className="w-5 h-5 accent-teal-700 rounded shrink-0"
            />
          </label>
        </form>

        {/* Footer Buttons */}
        <div className="p-4 border-t border-slate-300/80 bg-[#eef2f6] grid grid-cols-2 gap-2.5">
          <button
            type="button"
            onClick={onClose}
            className="min-h-[44px] px-4 rounded-lg border border-slate-300 bg-[#f8fafc] text-sm font-semibold text-slate-700 hover:bg-slate-200/70 transition-colors whitespace-nowrap"
          >
            Cancel
          </button>
          <button
            type="button"
            disabled={saving}
            onClick={(e) => void handleSave(e)}
            className="inline-flex items-center justify-center gap-1.5 min-h-[44px] px-4 rounded-lg bg-teal-700 hover:bg-teal-800 text-white text-sm font-semibold transition-colors whitespace-nowrap disabled:opacity-60"
          >
            <CheckCircle2 className="w-4 h-4 shrink-0" />
            {saving ? 'Saving...' : 'Save Routine'}
          </button>
        </div>
      </motion.div>
    </div>
  );
};
