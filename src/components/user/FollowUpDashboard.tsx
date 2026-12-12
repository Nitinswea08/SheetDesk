import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Bell,
  CalendarClock,
  CheckCircle2,
  Clock,
  ExternalLink,
  Phone,
  Plus,
  RefreshCw,
  Search,
  SlidersHorizontal,
  Star,
  X,
} from 'lucide-react';
import { motion } from 'motion/react';
import type { FollowUpItem, FollowUpRoutineConfig, FollowUpUrgency } from '../../types/index.ts';
import { api, ApiError, type FollowUpSheetSummary } from '../../services/api.ts';

interface FollowUpDashboardProps {
  onOpenSheet: (sheetId: string) => void;
  onRefreshSheets: () => Promise<void>;
  onToast: (type: 'success' | 'error' | 'warning' | 'info', msg: string) => void;
}

type UrgencyFilter = 'all' | 'action_needed' | 'overdue' | 'today' | 'upcoming' | 'completed';

function formatScheduledTime(iso: string): string {
  return new Date(iso).toLocaleString('en-US', {
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

function urgencyMeta(u: FollowUpUrgency): { label: string; colorClass: string } {
  switch (u) {
    case 'overdue':
      return { label: 'Overdue', colorClass: 'text-red-700 font-semibold' };
    case 'due_soon':
      return { label: 'Due Soon', colorClass: 'text-amber-700 font-semibold' };
    case 'today':
      return { label: 'Today', colorClass: 'text-teal-800 font-semibold' };
    case 'upcoming':
      return { label: 'Scheduled', colorClass: 'text-slate-600 font-medium' };
    case 'completed':
      return { label: 'Completed', colorClass: 'text-emerald-700 font-medium' };
  }
}

export const FollowUpDashboard: React.FC<FollowUpDashboardProps> = ({
  onOpenSheet,
  onRefreshSheets,
  onToast,
}) => {
  const [loading, setLoading] = useState(true);
  const [primarySheetId, setPrimarySheetId] = useState<string | null>(null);
  const [sheets, setSheets] = useState<FollowUpSheetSummary[]>([]);
  const [followUps, setFollowUps] = useState<FollowUpItem[]>([]);
  const [filter, setFilter] = useState<UrgencyFilter>('action_needed');
  const [sheetScope, setSheetScope] = useState<'primary' | 'all'>('primary');
  const [search, setSearch] = useState('');

  // Inline routine configuration modal
  const [configOpen, setConfigOpen] = useState(false);
  const [configSheetId, setConfigSheetId] = useState<string>('');
  const [configTabName, setConfigTabName] = useState<string>('Sheet1');
  const [contactCol, setContactCol] = useState(0);
  const [dateTimeCol, setDateTimeCol] = useState(1);
  const [statusCol, setStatusCol] = useState<number | null>(null);
  const [phoneCol, setPhoneCol] = useState<number | null>(null);
  const [notesCol, setNotesCol] = useState<number | null>(null);
  const [defaultTime, setDefaultTime] = useState('10:00');
  const [leadMinutes, setLeadMinutes] = useState(15);
  const [notificationsEnabled, setNotificationsEnabled] = useState(true);
  const [savingConfig, setSavingConfig] = useState(false);

  // Add new follow-up modal
  const [addOpen, setAddOpen] = useState(false);
  const [newContact, setNewContact] = useState('');
  const [newDateTime, setNewDateTime] = useState(() => {
    const d = new Date(Date.now() + 30 * 60 * 1000);
    const pad = (n: number) => String(n).padStart(2, '0');
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
  });
  const [newPhone, setNewPhone] = useState('');
  const [newNotes, setNewNotes] = useState('');
  const [addingRow, setAddingRow] = useState(false);

  // Reschedule modal
  const [rescheduleTarget, setRescheduleTarget] = useState<FollowUpItem | null>(null);
  const [rescheduleValue, setRescheduleValue] = useState('');
  const [busyItemId, setBusyItemId] = useState<string | null>(null);

  const [notifPerm, setNotifPerm] = useState<string>(() =>
    typeof window !== 'undefined' && 'Notification' in window
      ? window.Notification.permission
      : 'unsupported'
  );

  const loadData = useCallback(async () => {
    setLoading(true);
    try {
      const res = await api.getFollowUps();
      setPrimarySheetId(res.primarySheetId);
      setSheets(res.sheets);
      setFollowUps(res.followUps);
    } catch (err) {
      onToast('error', err instanceof ApiError ? err.message : 'Unable to load follow-up routine.');
    } finally {
      setLoading(false);
    }
  }, [onToast]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  const primarySheet = useMemo(
    () => sheets.find((s) => s.id === primarySheetId) || sheets[0] || null,
    [sheets, primarySheetId]
  );

  const openRoutineSetup = (targetSheet?: FollowUpSheetSummary | null) => {
    const sh = targetSheet || primarySheet;
    if (!sh) return;
    setConfigSheetId(sh.id);
    const existing = sh.followUpRoutine;
    const targetTab =
      sh.tabs.find((t) => t.name === (existing?.tabName || sh.selectedTab)) || sh.tabs[0];
    setConfigTabName(targetTab?.name || 'Sheet1');

    if (existing) {
      setContactCol(existing.contactCol);
      setDateTimeCol(existing.dateTimeCol);
      setStatusCol(existing.statusCol);
      setPhoneCol(existing.phoneCol);
      setNotesCol(existing.notesCol);
      setDefaultTime(existing.defaultTime || '10:00');
      setLeadMinutes(existing.leadMinutes || 15);
      setNotificationsEnabled(existing.notificationsEnabled);
    } else if (targetTab) {
      const s = targetTab.suggestedRoutine;
      setContactCol(s.contactCol);
      setDateTimeCol(s.dateTimeCol);
      setStatusCol(s.statusCol);
      setPhoneCol(s.phoneCol);
      setNotesCol(s.notesCol);
      setDefaultTime(s.defaultTime);
      setLeadMinutes(s.leadMinutes);
      setNotificationsEnabled(true);
    }
    setConfigOpen(true);
  };

  const handleSetPrimary = async (sheetId: string) => {
    try {
      await api.setPrimarySheet(sheetId);
      onToast('success', 'Primary working sheet updated.');
      await Promise.all([loadData(), onRefreshSheets()]);
    } catch (err) {
      onToast('error', err instanceof ApiError ? err.message : 'Failed to update primary sheet.');
    }
  };

  const handleSaveRoutine = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!configSheetId) return;
    setSavingConfig(true);
    try {
      const routine: FollowUpRoutineConfig = {
        enabled: true,
        tabName: configTabName,
        contactCol,
        dateTimeCol,
        statusCol,
        phoneCol,
        notesCol,
        defaultTime,
        leadMinutes,
        notificationsEnabled,
        updatedAt: new Date().toISOString(),
      };
      await api.updateSheet(configSheetId, { followUpRoutine: routine });
      setConfigOpen(false);
      onToast('success', 'Follow-up routine saved. Dashboard updated from your sheet columns.');
      await loadData();
    } catch (err) {
      onToast('error', err instanceof ApiError ? err.message : 'Unable to save routine.');
    } finally {
      setSavingConfig(false);
    }
  };

  const handleMarkDone = async (item: FollowUpItem) => {
    setBusyItemId(item.id);
    try {
      const res = await api.followUpRowAction(item.sheetId, {
        action: 'mark_done',
        rowIndex: item.rowIndex,
      });
      onToast(
        'success',
        res.googleSynced
          ? `Marked "${item.contactName}" Done & synced to Google Sheets.`
          : `Marked "${item.contactName}" as Done.`
      );
      await loadData();
    } catch (err) {
      onToast('error', err instanceof ApiError ? err.message : 'Failed to mark follow-up done.');
    } finally {
      setBusyItemId(null);
    }
  };

  const handleRescheduleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!rescheduleTarget || !rescheduleValue) return;
    setBusyItemId(rescheduleTarget.id);
    try {
      const formatted = rescheduleValue.replace('T', ' ');
      const res = await api.followUpRowAction(rescheduleTarget.sheetId, {
        action: 'reschedule',
        rowIndex: rescheduleTarget.rowIndex,
        newDateTime: formatted,
      });
      setRescheduleTarget(null);
      onToast(
        'success',
        res.googleSynced
          ? 'Follow-up rescheduled & synced to Google Sheets.'
          : 'Follow-up rescheduled.'
      );
      await loadData();
    } catch (err) {
      onToast('error', err instanceof ApiError ? err.message : 'Failed to reschedule follow-up.');
    } finally {
      setBusyItemId(null);
    }
  };

  const handleAddFollowUp = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!primarySheet) return;
    setAddingRow(true);
    try {
      // Auto-initialize routine if Primary Sheet doesn't have one yet
      if (!primarySheet.followUpRoutine?.enabled) {
        const tab = primarySheet.tabs[0];
        if (tab) {
          await api.updateSheet(primarySheet.id, {
            followUpRoutine: {
              ...tab.suggestedRoutine,
              enabled: true,
              statusCol: tab.suggestedRoutine.statusCol ?? 2,
              phoneCol: tab.suggestedRoutine.phoneCol ?? 3,
              notesCol: tab.suggestedRoutine.notesCol ?? 4,
            },
          });
        }
      }
      const res = await api.followUpRowAction(primarySheet.id, {
        action: 'add_row',
        contactName: newContact.trim(),
        newDateTime: newDateTime.replace('T', ' '),
        phone: newPhone.trim() || undefined,
        notes: newNotes.trim() || undefined,
        statusText: 'Pending',
      });
      setAddOpen(false);
      setNewContact('');
      setNewPhone('');
      setNewNotes('');
      onToast(
        'success',
        res.googleSynced
          ? 'Follow-up added to Primary Sheet & synced to Google Sheets.'
          : 'Follow-up added to your Primary Sheet.'
      );
      await loadData();
    } catch (err) {
      onToast('error', err instanceof ApiError ? err.message : 'Unable to add follow-up.');
    } finally {
      setAddingRow(false);
    }
  };

  const handleEnableBrowserNotifications = async () => {
    if (typeof window === 'undefined' || !('Notification' in window)) {
      onToast('info', 'Browser notifications are not supported on this device; in-app alerts remain active.');
      return;
    }
    const perm = await window.Notification.requestPermission();
    setNotifPerm(perm);
    if (perm === 'granted') {
      onToast('success', 'Follow-up reminders enabled on this device.');
    } else {
      onToast('warning', 'Browser notifications blocked; in-app reminder banners stay active.');
    }
  };

  const scopedFollowUps = useMemo(() => {
    return followUps.filter((item) => {
      if (sheetScope === 'primary' && primarySheet && item.sheetId !== primarySheet.id) {
        return false;
      }
      return true;
    });
  }, [followUps, sheetScope, primarySheet]);

  const counts = useMemo(() => {
    const overdue = scopedFollowUps.filter((i) => i.urgency === 'overdue').length;
    const dueSoon = scopedFollowUps.filter((i) => i.urgency === 'due_soon').length;
    const today = scopedFollowUps.filter((i) => i.urgency === 'today' || i.urgency === 'due_soon').length;
    const upcoming = scopedFollowUps.filter((i) => i.urgency === 'upcoming').length;
    const completed = scopedFollowUps.filter((i) => i.urgency === 'completed').length;
    return { overdue, dueSoon, today, upcoming, completed, total: scopedFollowUps.length };
  }, [scopedFollowUps]);

  const filteredItems = useMemo(() => {
    const q = search.trim().toLowerCase();
    return scopedFollowUps.filter((item) => {
      if (filter === 'action_needed' && item.urgency === 'completed') return false;
      if (filter === 'overdue' && item.urgency !== 'overdue') return false;
      if (filter === 'today' && item.urgency !== 'today' && item.urgency !== 'due_soon') return false;
      if (filter === 'upcoming' && item.urgency !== 'upcoming') return false;
      if (filter === 'completed' && item.urgency !== 'completed') return false;
      if (q) {
        return (
          item.contactName.toLowerCase().includes(q) ||
          item.notes.toLowerCase().includes(q) ||
          item.phone.toLowerCase().includes(q) ||
          item.sheetAlias.toLowerCase().includes(q)
        );
      }
      return true;
    });
  }, [scopedFollowUps, filter, search]);

  const configSheet = sheets.find((s) => s.id === configSheetId) || primarySheet;
  const configTab =
    configSheet?.tabs.find((t) => t.name === configTabName) || configSheet?.tabs[0];

  return (
    <motion.div
      initial={{ opacity: 0, y: 8 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.2, ease: [0.16, 1, 0.3, 1] }}
      className="max-w-7xl mx-auto px-4 sm:px-6 py-6 sm:py-8 space-y-6"
    >
      {/* Header */}
      <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4">
        <div className="space-y-1 min-w-0">
          <h1 className="text-2xl font-bold tracking-tight text-slate-900">
            Follow-Up Routine Dashboard
          </h1>
          <p className="text-sm text-slate-600">
            Track everyone you need to follow up with from your Primary Sheet, with scheduled
            reminders and one-tap sheet updates.
          </p>
        </div>

        {/* Stable, Non-Jumping Action Buttons */}
        <div className="grid grid-cols-2 sm:flex sm:flex-nowrap items-center gap-2 shrink-0">
          {notifPerm !== 'granted' && notifPerm !== 'unsupported' && (
            <button
              type="button"
              onClick={() => void handleEnableBrowserNotifications()}
              className="inline-flex items-center justify-center gap-2 min-h-[42px] px-3.5 rounded-lg border border-slate-300 bg-[#f6f8fa] text-xs sm:text-sm font-semibold text-slate-800 hover:bg-slate-200/70 transition-colors whitespace-nowrap"
            >
              <Bell className="w-4 h-4 text-teal-700 shrink-0" />
              Enable Alerts
            </button>
          )}
          <button
            type="button"
            disabled={!primarySheet}
            onClick={() => openRoutineSetup(primarySheet)}
            className="inline-flex items-center justify-center gap-2 min-h-[42px] px-3.5 rounded-lg border border-slate-300 bg-[#f6f8fa] text-xs sm:text-sm font-semibold text-slate-800 hover:bg-slate-200/70 transition-colors whitespace-nowrap disabled:opacity-50"
          >
            <SlidersHorizontal className="w-4 h-4 shrink-0" />
            Configure Columns
          </button>
          <button
            type="button"
            disabled={!primarySheet}
            onClick={() => setAddOpen(true)}
            className="col-span-2 sm:col-span-1 inline-flex items-center justify-center gap-2 min-h-[42px] px-4 rounded-lg bg-teal-700 hover:bg-teal-800 text-white text-sm font-semibold transition-colors whitespace-nowrap disabled:opacity-50"
          >
            <Plus className="w-4 h-4 shrink-0" />
            Add Follow-Up
          </button>
        </div>
      </div>

      {/* Primary Sheet Switcher Bar */}
      {sheets.length > 0 && (
        <section className="rounded-xl border border-slate-300 bg-[#f4f6f9] p-4 flex flex-col md:flex-row md:items-center justify-between gap-4">
          <div className="flex items-start gap-3 min-w-0">
            <div className="w-10 h-10 rounded-xl bg-amber-500/15 border border-amber-600/25 flex items-center justify-center text-amber-700 shrink-0">
              <Star className="w-5 h-5 fill-amber-500" />
            </div>
            <div className="min-w-0">
              <div className="text-xs font-semibold text-slate-500">Primary Working Sheet</div>
              <div className="text-base font-bold text-slate-900 truncate">
                {primarySheet?.alias || 'Select a sheet'}
              </div>
              <div className="text-xs text-slate-600">
                {primarySheet?.followUpRoutine?.enabled
                  ? `Routine active · Tab: ${primarySheet.followUpRoutine.tabName} · Default time ${primarySheet.followUpRoutine.defaultTime}`
                  : 'No follow-up columns selected yet — tap Configure Columns to map Name & Time columns.'}
              </div>
            </div>
          </div>

          <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2 shrink-0">
            <select
              aria-label="Select Primary Sheet"
              value={primarySheet?.id || ''}
              onChange={(e) => void handleSetPrimary(e.target.value)}
              className="min-h-[42px] px-3 rounded-lg bg-[#fafbfd] border border-slate-300 text-sm font-medium text-slate-800 focus:outline-none focus:ring-2 focus:ring-teal-700"
            >
              {sheets.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.isPrimary ? `★ ${s.alias}` : s.alias}
                </option>
              ))}
            </select>
            {primarySheet && (
              <button
                type="button"
                onClick={() => onOpenSheet(primarySheet.id)}
                className="inline-flex items-center justify-center gap-1.5 min-h-[42px] px-3.5 rounded-lg border border-slate-300 bg-[#fafbfd] text-xs font-semibold text-slate-800 hover:bg-slate-200/70 whitespace-nowrap"
              >
                <ExternalLink className="w-3.5 h-3.5" />
                Open Sheet
              </button>
            )}
          </div>
        </section>
      )}

      {/* KPI Metrics Strip */}
      <section className="grid grid-cols-2 lg:grid-cols-4 gap-3.5">
        <div className="rounded-xl border border-slate-300 bg-[#f4f6f9] p-4 space-y-1.5">
          <div className="text-xs font-medium text-slate-600">Overdue Follow-Ups</div>
          <div
            className={`text-2xl font-bold font-mono tabular-nums ${
              counts.overdue > 0 ? 'text-red-700' : 'text-slate-900'
            }`}
          >
            {counts.overdue}
          </div>
        </div>
        <div className="rounded-xl border border-slate-300 bg-[#f4f6f9] p-4 space-y-1.5">
          <div className="text-xs font-medium text-slate-600">Due Today / Soon</div>
          <div className="text-2xl font-bold font-mono tabular-nums text-teal-800">
            {counts.today}
          </div>
        </div>
        <div className="rounded-xl border border-slate-300 bg-[#f4f6f9] p-4 space-y-1.5">
          <div className="text-xs font-medium text-slate-600">Upcoming Scheduled</div>
          <div className="text-2xl font-bold font-mono tabular-nums text-slate-900">
            {counts.upcoming}
          </div>
        </div>
        <div className="rounded-xl border border-slate-300 bg-[#f4f6f9] p-4 space-y-1.5">
          <div className="text-xs font-medium text-slate-600">Completed</div>
          <div className="text-2xl font-bold font-mono tabular-nums text-emerald-700">
            {counts.completed}
          </div>
        </div>
      </section>

      {/* Filters & Search */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
        <div className="relative flex-1 max-w-md">
          <Search className="w-4 h-4 text-slate-500 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            type="search"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search person, phone, or notes..."
            className="w-full min-h-[42px] pl-10 pr-4 rounded-lg bg-[#f6f8fa] border border-slate-300 text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-teal-700"
          />
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="inline-flex rounded-lg bg-[#e2e7ee] p-1 border border-slate-300/70">
            <button
              type="button"
              onClick={() => setSheetScope('primary')}
              className={`min-h-[34px] px-3 rounded-md text-xs font-semibold transition-colors whitespace-nowrap ${
                sheetScope === 'primary'
                  ? 'bg-[#f8fafc] text-slate-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Primary Sheet
            </button>
            <button
              type="button"
              onClick={() => setSheetScope('all')}
              className={`min-h-[34px] px-3 rounded-md text-xs font-semibold transition-colors whitespace-nowrap ${
                sheetScope === 'all'
                  ? 'bg-[#f8fafc] text-slate-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              All Sheets
            </button>
          </div>

          <div className="flex items-center gap-1 overflow-x-auto">
            {(
              [
                ['action_needed', 'Active'],
                ['overdue', 'Overdue'],
                ['today', 'Today'],
                ['upcoming', 'Upcoming'],
                ['completed', 'Done'],
                ['all', 'All'],
              ] as Array<[UrgencyFilter, string]>
            ).map(([id, label]) => (
              <button
                key={id}
                type="button"
                onClick={() => setFilter(id)}
                className={`min-h-[38px] px-3 rounded-lg text-xs font-semibold transition-colors whitespace-nowrap shrink-0 ${
                  filter === id
                    ? 'bg-slate-800 text-white'
                    : 'bg-[#f4f6f9] border border-slate-300 text-slate-700 hover:bg-slate-200/70'
                }`}
              >
                {label}
              </button>
            ))}
          </div>

          <button
            type="button"
            onClick={() => void loadData()}
            aria-label="Refresh follow-ups"
            className="min-h-[38px] min-w-[38px] flex items-center justify-center rounded-lg border border-slate-300 bg-[#f4f6f9] text-slate-700 hover:bg-slate-200/70 shrink-0"
          >
            <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} />
          </button>
        </div>
      </div>

      {/* Follow-Up List */}
      <div className="rounded-xl border border-slate-300 bg-[#f4f6f9] overflow-hidden">
        {loading && followUps.length === 0 ? (
          <div className="p-8 text-center text-sm text-slate-600">Loading follow-up schedule...</div>
        ) : sheets.length === 0 ? (
          <div className="p-10 text-center space-y-2">
            <p className="text-base font-semibold text-slate-900">No sheets linked yet</p>
            <p className="text-sm text-slate-600">
              Link a Google Sheet or create a workbook first, then set it as your Primary Sheet to
              start tracking follow-ups.
            </p>
          </div>
        ) : filteredItems.length === 0 ? (
          <div className="p-10 text-center space-y-3">
            <CalendarClock className="w-8 h-8 text-teal-700 mx-auto" />
            <div className="space-y-1">
              <p className="text-base font-semibold text-slate-900">
                {primarySheet?.followUpRoutine?.enabled
                  ? 'No follow-ups in this view'
                  : 'Set up your follow-up columns'}
              </p>
              <p className="text-sm text-slate-600 max-w-md mx-auto">
                {primarySheet?.followUpRoutine?.enabled
                  ? 'Add a new follow-up row or switch filters to review completed and scheduled items.'
                  : 'Choose your Contact Name and Follow-Up Time columns from your Primary Sheet to populate your daily follow-up list automatically.'}
              </p>
            </div>
            <div className="flex items-center justify-center gap-2 pt-1">
              <button
                type="button"
                onClick={() => openRoutineSetup(primarySheet)}
                className="min-h-[42px] px-4 rounded-lg border border-slate-300 bg-[#fafbfd] text-sm font-semibold text-slate-800 whitespace-nowrap"
              >
                Configure Columns
              </button>
              <button
                type="button"
                onClick={() => setAddOpen(true)}
                className="min-h-[42px] px-4 rounded-lg bg-teal-700 hover:bg-teal-800 text-white text-sm font-semibold whitespace-nowrap"
              >
                Add Follow-Up
              </button>
            </div>
          </div>
        ) : (
          <div className="divide-y divide-slate-300/70">
            {filteredItems.map((item) => {
              const meta = urgencyMeta(item.urgency);
              const busy = busyItemId === item.id;
              return (
                <div
                  key={item.id}
                  className="p-4 sm:px-5 flex flex-col md:flex-row md:items-center justify-between gap-4 hover:bg-[#edf1f6] transition-colors"
                >
                  <div className="min-w-0 space-y-1">
                    <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
                      <span className="text-base font-bold text-slate-900">{item.contactName}</span>
                      <span className="text-slate-400">·</span>
                      <span className={`text-xs ${meta.colorClass}`}>{meta.label}</span>
                      {item.statusText && (
                        <>
                          <span className="text-slate-400">·</span>
                          <span className="text-xs text-slate-600">{item.statusText}</span>
                        </>
                      )}
                    </div>

                    <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-slate-600">
                      <span className="inline-flex items-center gap-1 font-mono tabular-nums text-slate-800">
                        <Clock className="w-3.5 h-3.5 text-teal-700" />
                        {formatScheduledTime(item.scheduledAt)}
                      </span>
                      {item.phone && (
                        <span className="inline-flex items-center gap-1 font-mono tabular-nums">
                          <Phone className="w-3.5 h-3.5 text-slate-500" />
                          {item.phone}
                        </span>
                      )}
                      <span>
                        {item.sheetAlias} · {item.tabName} · Row {item.rowIndex + 1}
                      </span>
                    </div>

                    {item.notes && (
                      <p className="text-xs text-slate-700 leading-relaxed pt-0.5">{item.notes}</p>
                    )}
                  </div>

                  {/* Stable Row Action Buttons */}
                  <div className="grid grid-cols-3 sm:flex items-center gap-2 shrink-0">
                    {item.urgency !== 'completed' && (
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => void handleMarkDone(item)}
                        className="inline-flex items-center justify-center gap-1.5 min-h-[40px] px-3 rounded-lg bg-teal-700 hover:bg-teal-800 text-white text-xs font-semibold whitespace-nowrap disabled:opacity-60"
                      >
                        <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                        Done
                      </button>
                    )}
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => {
                        const d = new Date(item.scheduledAt);
                        const pad = (n: number) => String(n).padStart(2, '0');
                        setRescheduleValue(
                          `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`
                        );
                        setRescheduleTarget(item);
                      }}
                      className="inline-flex items-center justify-center gap-1.5 min-h-[40px] px-3 rounded-lg border border-slate-300 bg-[#fafbfd] text-xs font-semibold text-slate-800 hover:bg-slate-200/70 whitespace-nowrap"
                    >
                      <Clock className="w-3.5 h-3.5 shrink-0" />
                      Reschedule
                    </button>
                    <button
                      type="button"
                      onClick={() => onOpenSheet(item.sheetId)}
                      className="inline-flex items-center justify-center gap-1.5 min-h-[40px] px-3 rounded-lg border border-slate-300 bg-[#fafbfd] text-xs font-semibold text-slate-800 hover:bg-slate-200/70 whitespace-nowrap"
                    >
                      <ExternalLink className="w-3.5 h-3.5 shrink-0" />
                      Sheet
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Configure Routine Modal */}
      {configOpen && configSheet && configTab && (
        <div
          role="dialog"
          aria-modal="true"
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 backdrop-blur-xs p-4"
        >
          <div className="w-full max-w-md bg-[#f4f6f9] border border-slate-300 rounded-xl shadow-xl overflow-hidden">
            <div className="px-5 py-4 border-b border-slate-300 bg-[#eaeff5] flex items-center justify-between">
              <div>
                <h2 className="text-base font-bold text-slate-900">Configure Follow-Up Columns</h2>
                <p className="text-xs text-slate-600">{configSheet.alias}</p>
              </div>
              <button
                type="button"
                onClick={() => setConfigOpen(false)}
                aria-label="Close configuration"
                className="p-1.5 rounded-lg text-slate-500 hover:text-slate-900"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleSaveRoutine} className="p-5 space-y-4 max-h-[75vh] overflow-y-auto">
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">Sheet</label>
                <select
                  value={configSheet.id}
                  onChange={(e) => {
                    const next = sheets.find((s) => s.id === e.target.value);
                    if (next) openRoutineSetup(next);
                  }}
                  className="w-full min-h-[42px] px-3 rounded-lg bg-[#fafbfd] border border-slate-300 text-sm text-slate-900"
                >
                  {sheets.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.alias}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Worksheet Tab
                </label>
                <select
                  value={configTab.name}
                  onChange={(e) => setConfigTabName(e.target.value)}
                  className="w-full min-h-[42px] px-3 rounded-lg bg-[#fafbfd] border border-slate-300 text-sm text-slate-900"
                >
                  {configSheet.tabs.map((t) => (
                    <option key={t.id} value={t.name}>
                      {t.name}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Contact / Person Column
                </label>
                <select
                  value={contactCol}
                  onChange={(e) => setContactCol(Number(e.target.value))}
                  className="w-full min-h-[42px] px-3 rounded-lg bg-[#fafbfd] border border-slate-300 text-sm text-slate-900"
                >
                  {configTab.columns.map((c) => (
                    <option key={c.index} value={c.index}>
                      {c.label}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Follow-Up Date &amp; Time Column
                </label>
                <select
                  value={dateTimeCol}
                  onChange={(e) => setDateTimeCol(Number(e.target.value))}
                  className="w-full min-h-[42px] px-3 rounded-lg bg-[#fafbfd] border border-slate-300 text-sm text-slate-900"
                >
                  {configTab.columns.map((c) => (
                    <option key={c.index} value={c.index}>
                      {c.label}
                    </option>
                  ))}
                </select>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Status Column
                  </label>
                  <select
                    value={statusCol === null ? '' : String(statusCol)}
                    onChange={(e) =>
                      setStatusCol(e.target.value === '' ? null : Number(e.target.value))
                    }
                    className="w-full min-h-[42px] px-3 rounded-lg bg-[#fafbfd] border border-slate-300 text-sm text-slate-900"
                  >
                    <option value="">None</option>
                    {configTab.columns.map((c) => (
                      <option key={c.index} value={c.index}>
                        {c.label}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Phone Column
                  </label>
                  <select
                    value={phoneCol === null ? '' : String(phoneCol)}
                    onChange={(e) =>
                      setPhoneCol(e.target.value === '' ? null : Number(e.target.value))
                    }
                    className="w-full min-h-[42px] px-3 rounded-lg bg-[#fafbfd] border border-slate-300 text-sm text-slate-900"
                  >
                    <option value="">None</option>
                    {configTab.columns.map((c) => (
                      <option key={c.index} value={c.index}>
                        {c.label}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Notes Column
                </label>
                <select
                  value={notesCol === null ? '' : String(notesCol)}
                  onChange={(e) =>
                    setNotesCol(e.target.value === '' ? null : Number(e.target.value))
                  }
                  className="w-full min-h-[42px] px-3 rounded-lg bg-[#fafbfd] border border-slate-300 text-sm text-slate-900"
                >
                  <option value="">None</option>
                  {configTab.columns.map((c) => (
                    <option key={c.index} value={c.index}>
                      {c.label}
                    </option>
                  ))}
                </select>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Default Routine Time
                  </label>
                  <input
                    type="time"
                    value={defaultTime}
                    onChange={(e) => setDefaultTime(e.target.value)}
                    className="w-full min-h-[42px] px-3 rounded-lg bg-[#fafbfd] border border-slate-300 font-mono text-sm text-slate-900"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Alert Before
                  </label>
                  <select
                    value={leadMinutes}
                    onChange={(e) => setLeadMinutes(Number(e.target.value))}
                    className="w-full min-h-[42px] px-3 rounded-lg bg-[#fafbfd] border border-slate-300 text-sm text-slate-900"
                  >
                    <option value={5}>5 min before</option>
                    <option value={15}>15 min before</option>
                    <option value={30}>30 min before</option>
                    <option value={60}>1 hour before</option>
                  </select>
                </div>
              </div>

              <label className="flex items-center justify-between gap-3 rounded-lg border border-slate-300 bg-[#fafbfd] px-3.5 py-2.5 cursor-pointer">
                <span className="text-xs font-semibold text-slate-800">
                  Enable Follow-Up Notifications
                </span>
                <input
                  type="checkbox"
                  checked={notificationsEnabled}
                  onChange={(e) => setNotificationsEnabled(e.target.checked)}
                  className="w-4 h-4 accent-teal-700"
                />
              </label>

              <div className="grid grid-cols-2 gap-2.5 pt-2">
                <button
                  type="button"
                  onClick={() => setConfigOpen(false)}
                  className="min-h-[42px] rounded-lg border border-slate-300 bg-[#fafbfd] text-sm font-semibold text-slate-700"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={savingConfig}
                  className="min-h-[42px] rounded-lg bg-teal-700 hover:bg-teal-800 text-white text-sm font-semibold disabled:opacity-60"
                >
                  {savingConfig ? 'Saving...' : 'Save Routine'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Add Follow-Up Modal */}
      {addOpen && primarySheet && (
        <div
          role="dialog"
          aria-modal="true"
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 backdrop-blur-xs p-4"
        >
          <div className="w-full max-w-md bg-[#f4f6f9] border border-slate-300 rounded-xl shadow-xl overflow-hidden">
            <div className="px-5 py-4 border-b border-slate-300 bg-[#eaeff5] flex items-center justify-between">
              <div>
                <h2 className="text-base font-bold text-slate-900">Schedule New Follow-Up</h2>
                <p className="text-xs text-slate-600">Adds row directly to {primarySheet.alias}</p>
              </div>
              <button
                type="button"
                onClick={() => setAddOpen(false)}
                aria-label="Close modal"
                className="p-1.5 rounded-lg text-slate-500 hover:text-slate-900"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleAddFollowUp} className="p-5 space-y-4">
              <div>
                <label htmlFor="add-fu-contact" className="block text-xs font-semibold text-slate-700 mb-1">
                  Person / Client Name
                </label>
                <input
                  id="add-fu-contact"
                  type="text"
                  required
                  value={newContact}
                  onChange={(e) => setNewContact(e.target.value)}
                  placeholder="e.g. Aarav Sharma"
                  className="w-full min-h-[42px] px-3 rounded-lg bg-[#fafbfd] border border-slate-300 text-sm text-slate-900"
                />
              </div>

              <div>
                <label htmlFor="add-fu-dt" className="block text-xs font-semibold text-slate-700 mb-1">
                  Follow-Up Date &amp; Time
                </label>
                <input
                  id="add-fu-dt"
                  type="datetime-local"
                  required
                  value={newDateTime}
                  onChange={(e) => setNewDateTime(e.target.value)}
                  className="w-full min-h-[42px] px-3 rounded-lg bg-[#fafbfd] border border-slate-300 font-mono text-sm text-slate-900"
                />
              </div>

              <div>
                <label htmlFor="add-fu-phone" className="block text-xs font-semibold text-slate-700 mb-1">
                  Phone / Contact (Optional)
                </label>
                <input
                  id="add-fu-phone"
                  type="text"
                  value={newPhone}
                  onChange={(e) => setNewPhone(e.target.value)}
                  placeholder="+91 98765 43210"
                  className="w-full min-h-[42px] px-3 rounded-lg bg-[#fafbfd] border border-slate-300 text-sm text-slate-900"
                />
              </div>

              <div>
                <label htmlFor="add-fu-notes" className="block text-xs font-semibold text-slate-700 mb-1">
                  Notes (Optional)
                </label>
                <textarea
                  id="add-fu-notes"
                  rows={2}
                  value={newNotes}
                  onChange={(e) => setNewNotes(e.target.value)}
                  placeholder="Call regarding proposal approval"
                  className="w-full p-3 rounded-lg bg-[#fafbfd] border border-slate-300 text-sm text-slate-900"
                />
              </div>

              <div className="grid grid-cols-2 gap-2.5 pt-2">
                <button
                  type="button"
                  onClick={() => setAddOpen(false)}
                  className="min-h-[42px] rounded-lg border border-slate-300 bg-[#fafbfd] text-sm font-semibold text-slate-700"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={addingRow}
                  className="min-h-[42px] rounded-lg bg-teal-700 hover:bg-teal-800 text-white text-sm font-semibold disabled:opacity-60"
                >
                  {addingRow ? 'Saving...' : 'Save Follow-Up'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Reschedule Modal */}
      {rescheduleTarget && (
        <div
          role="dialog"
          aria-modal="true"
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 backdrop-blur-xs p-4"
        >
          <div className="w-full max-w-sm bg-[#f4f6f9] border border-slate-300 rounded-xl p-5 shadow-xl space-y-4">
            <h2 className="text-base font-bold text-slate-900">
              Reschedule — {rescheduleTarget.contactName}
            </h2>
            <form onSubmit={handleRescheduleSubmit} className="space-y-4">
              <input
                type="datetime-local"
                required
                value={rescheduleValue}
                onChange={(e) => setRescheduleValue(e.target.value)}
                className="w-full min-h-[42px] px-3 rounded-lg bg-[#fafbfd] border border-slate-300 font-mono text-sm text-slate-900"
              />
              <div className="grid grid-cols-2 gap-2.5">
                <button
                  type="button"
                  onClick={() => setRescheduleTarget(null)}
                  className="min-h-[42px] rounded-lg border border-slate-300 bg-[#fafbfd] text-sm font-semibold text-slate-700"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="min-h-[42px] rounded-lg bg-teal-700 hover:bg-teal-800 text-white text-sm font-semibold"
                >
                  Update Time
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </motion.div>
  );
};
