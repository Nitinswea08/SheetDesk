import React, { useCallback, useEffect, useState } from 'react';
import {
  CheckCircle2,
  Copy,
  Eye,
  EyeOff,
  KeyRound,
  Mail,
  RefreshCw,
  Send,
  Sparkles,
  Ticket,
  X,
  XCircle,
} from 'lucide-react';
import { motion } from 'motion/react';
import type { PasswordResetTicket } from '../../types/index.ts';
import { api, ApiError } from '../../services/api.ts';

interface AdminTicketsViewProps {
  onOpenCountChange?: (count: number) => void;
  onToast: (type: 'success' | 'error' | 'warning' | 'info', msg: string) => void;
}

type StatusTab = 'open' | 'resolved' | 'dismissed' | 'all';

interface ResolveConfirmation {
  userEmail: string;
  userName: string;
  temporaryPassword: string;
  revokedSessions: number;
  dbSynced?: boolean;
  storageBackend?: 'tidb' | 'local';
  email: {
    sent: boolean;
    provider: 'smtp' | 'manual';
    message: string;
    subject: string;
    bodyText: string;
    bodyHtml?: string;
    mailtoUrl: string;
  };
}

function generateStrongTempPassword(): string {
  const upper = 'ABCDEFGHJKLMNPQRSTUVWXYZ';
  const lower = 'abcdefghijkmnopqrstuvwxyz';
  const nums = '23456789';
  const syms = '@#$%&*!';
  const all = upper + lower + nums + syms;
  const pick = (pool: string) => pool[Math.floor(Math.random() * pool.length)];
  const chars = [pick(upper), pick(lower), pick(nums), pick(syms)];
  for (let i = 0; i < 8; i++) chars.push(pick(all));
  return chars.sort(() => Math.random() - 0.5).join('');
}

function formatDateTime(iso: string): string {
  return new Date(iso).toLocaleString('en-US', {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export const AdminTicketsView: React.FC<AdminTicketsViewProps> = ({
  onOpenCountChange,
  onToast,
}) => {
  const [statusFilter, setStatusFilter] = useState<StatusTab>('open');
  const [tickets, setTickets] = useState<PasswordResetTicket[]>([]);
  const [openCount, setOpenCount] = useState(0);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);

  // Resolve modal state
  const [activeTicket, setActiveTicket] = useState<PasswordResetTicket | null>(null);
  const [tempPassword, setTempPassword] = useState('');
  const [adminNote, setAdminNote] = useState('');
  const [showPassword, setShowPassword] = useState(true);
  const [submitting, setSubmitting] = useState(false);

  // Confirmation modal state
  const [confirmation, setConfirmation] = useState<ResolveConfirmation | null>(null);
  const [copiedPw, setCopiedPw] = useState(false);

  const loadTickets = useCallback(
    async (silent = false) => {
      if (!silent) setLoading(true);
      else setRefreshing(true);
      try {
        const res = await api.adminTickets(statusFilter);
        setTickets(res.tickets);
        setOpenCount(res.openCount);
        onOpenCountChange?.(res.openCount);
      } catch (err) {
        onToast('error', err instanceof ApiError ? err.message : 'Unable to load password reset tickets.');
      } finally {
        setLoading(false);
        setRefreshing(false);
      }
    },
    [statusFilter, onOpenCountChange, onToast]
  );

  useEffect(() => {
    void loadTickets(false);
  }, [loadTickets]);

  const openResolveModal = (ticket: PasswordResetTicket) => {
    setActiveTicket(ticket);
    setTempPassword(generateStrongTempPassword());
    setAdminNote('');
    setShowPassword(true);
  };

  const handleResolveSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeTicket) return;
    setSubmitting(true);
    try {
      const res = await api.adminResolveTicket(activeTicket.id, {
        temporaryPassword: tempPassword.trim() || undefined,
        adminNote: adminNote.trim() || undefined,
      });
      setConfirmation({
        userEmail: res.user.email,
        userName: res.user.name,
        temporaryPassword: res.temporaryPassword,
        revokedSessions: res.revokedSessions,
        dbSynced: res.dbSynced,
        storageBackend: res.storageBackend,
        email: res.email,
      });
      setCopiedPw(false);
      setActiveTicket(null);
      onToast(
        'success',
        res.email.sent
          ? `Password reset & email sent to ${res.user.email}.`
          : `Password reset for ${res.user.email}. Share or send the email below.`
      );
      await loadTickets(true);
    } catch (err) {
      onToast('error', err instanceof ApiError ? err.message : 'Unable to resolve password reset ticket.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleDismiss = async (ticket: PasswordResetTicket) => {
    try {
      await api.adminDismissTicket(ticket.id, 'Dismissed by administrator.');
      onToast('info', `Dismissed ticket for ${ticket.userEmail}.`);
      await loadTickets(true);
    } catch (err) {
      onToast('error', err instanceof ApiError ? err.message : 'Unable to dismiss ticket.');
    }
  };

  const handleCopyPassword = async (pw: string) => {
    try {
      await navigator.clipboard.writeText(pw);
      setCopiedPw(true);
      onToast('success', 'Temporary password copied to clipboard.');
    } catch {
      onToast('warning', 'Copy blocked by browser. Select and copy manually.');
    }
  };

  const tabs: { id: StatusTab; label: string; badge?: number }[] = [
    { id: 'open', label: 'Open Requests', badge: openCount },
    { id: 'resolved', label: 'Resolved' },
    { id: 'dismissed', label: 'Dismissed' },
    { id: 'all', label: 'All Tickets' },
  ];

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
            Password Reset Tickets
          </h1>
          <p className="text-sm text-slate-600">
            Review Forgot Password requests from users, issue a new temporary password, and notify them by email. Users are automatically prompted with a Set Password popup on their next login.
          </p>
        </div>

        <button
          type="button"
          disabled={refreshing}
          onClick={() => void loadTickets(true)}
          className="inline-flex items-center justify-center gap-2 min-h-[42px] px-4 rounded-lg border border-slate-300 bg-[#f4f6f9] text-sm font-semibold text-slate-700 hover:bg-white transition-colors shrink-0 whitespace-nowrap disabled:opacity-60"
        >
          <RefreshCw className={`w-4 h-4 ${refreshing ? 'animate-spin' : ''}`} />
          Refresh
        </button>
      </div>

      {/* Filter Tabs */}
      <div className="flex flex-wrap items-center gap-2 border-b border-slate-300 pb-3">
        {tabs.map((tab) => {
          const active = statusFilter === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => setStatusFilter(tab.id)}
              className={`inline-flex items-center gap-2 min-h-[38px] px-3.5 rounded-lg text-sm font-semibold transition-colors whitespace-nowrap ${
                active
                  ? 'bg-teal-700 text-white shadow-xs'
                  : 'bg-[#f4f6f9] border border-slate-300 text-slate-700 hover:bg-white'
              }`}
            >
              <span>{tab.label}</span>
              {typeof tab.badge === 'number' && tab.badge > 0 && (
                <span
                  className={`font-mono text-xs font-bold tabular-nums px-1.5 py-0.5 rounded ${
                    active ? 'bg-white/20 text-white' : 'bg-amber-100 text-amber-900'
                  }`}
                >
                  {tab.badge}
                </span>
              )}
            </button>
          );
        })}
      </div>

      {/* Tickets List */}
      {loading ? (
        <div className="space-y-3">
          {Array.from({ length: 3 }).map((_, idx) => (
            <div
              key={idx}
              className="h-28 rounded-xl bg-[#f4f6f9] border border-slate-300 animate-pulse"
            />
          ))}
        </div>
      ) : tickets.length === 0 ? (
        <div className="bg-[#f4f6f9] border border-slate-300 rounded-xl p-10 text-center space-y-3">
          <div className="w-12 h-12 mx-auto rounded-xl bg-white border border-slate-300 text-slate-500 flex items-center justify-center">
            <Ticket className="w-6 h-6" />
          </div>
          <h2 className="text-base font-semibold text-slate-900">
            {statusFilter === 'open' ? 'No Open Password Reset Tickets' : 'No Tickets Found'}
          </h2>
          <p className="text-sm text-slate-600 max-w-md mx-auto">
            When a user clicks <strong>Forgot password?</strong> on the sign-in screen and submits their email, their request appears here for administrator approval.
          </p>
        </div>
      ) : (
        <div className="space-y-3">
          {tickets.map((ticket) => (
            <div
              key={ticket.id}
              className="bg-[#f4f6f9] border border-slate-300 rounded-xl p-4 sm:p-5 flex flex-col lg:flex-row lg:items-center justify-between gap-4"
            >
              <div className="space-y-2 min-w-0">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-semibold text-slate-900 text-base">{ticket.userName}</span>
                  <span className="text-sm text-slate-600 font-mono">{ticket.userEmail}</span>
                  <span
                    className={`inline-flex items-center gap-1 px-2 py-0.5 rounded text-xs font-semibold ${
                      ticket.status === 'open'
                        ? 'bg-amber-100 text-amber-900 border border-amber-300'
                        : ticket.status === 'resolved'
                        ? 'bg-emerald-100 text-emerald-900 border border-emerald-300'
                        : 'bg-slate-200 text-slate-700 border border-slate-300'
                    }`}
                  >
                    {ticket.status === 'open'
                      ? 'Open Request'
                      : ticket.status === 'resolved'
                      ? 'Password Reset'
                      : 'Dismissed'}
                  </span>
                  {ticket.status === 'resolved' && (
                    <span className="inline-flex items-center gap-1 text-xs text-slate-600">
                      <Mail className="w-3.5 h-3.5 text-teal-700" />
                      {ticket.emailSent ? 'Email sent via SMTP' : 'Manual / Email app notification'}
                    </span>
                  )}
                </div>

                <p className="text-sm text-slate-800 bg-white border border-slate-200 rounded-lg px-3 py-2 leading-relaxed">
                  {ticket.message}
                </p>

                <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-slate-600">
                  <span>
                    Requested:{' '}
                    <strong className="font-mono text-slate-800">
                      {formatDateTime(ticket.createdAt)}
                    </strong>
                  </span>
                  <span>
                    Request IP: <strong className="font-mono text-slate-800">{ticket.ipAddress}</strong>
                  </span>
                  {ticket.resolvedAt && ticket.resolvedByEmail && (
                    <span>
                      Handled by <strong className="text-slate-800">{ticket.resolvedByEmail}</strong> on{' '}
                      <span className="font-mono">{formatDateTime(ticket.resolvedAt)}</span>
                    </span>
                  )}
                </div>

                {ticket.adminNote && (
                  <p className="text-xs text-slate-600">
                    Admin note: <span className="text-slate-800 font-medium">{ticket.adminNote}</span>
                  </p>
                )}
              </div>

              {ticket.status === 'open' && (
                <div className="flex flex-wrap sm:flex-nowrap items-center gap-2 shrink-0">
                  <button
                    type="button"
                    onClick={() => openResolveModal(ticket)}
                    className="flex-1 sm:flex-initial inline-flex items-center justify-center gap-2 min-h-[42px] px-4 rounded-lg bg-teal-700 hover:bg-teal-800 text-white text-sm font-semibold transition-colors whitespace-nowrap"
                  >
                    <KeyRound className="w-4 h-4 shrink-0" />
                    Change Password &amp; Notify
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleDismiss(ticket)}
                    className="inline-flex items-center justify-center gap-1.5 min-h-[42px] px-3.5 rounded-lg border border-slate-300 bg-white hover:bg-red-50 hover:text-red-700 hover:border-red-300 text-slate-700 text-sm font-semibold transition-colors whitespace-nowrap"
                  >
                    <XCircle className="w-4 h-4 shrink-0" />
                    Dismiss
                  </button>
                </div>
              )}
            </div>
          ))}
        </div>
      )}

      {/* Resolve Ticket Modal */}
      {activeTicket && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="resolve-ticket-title"
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/55 backdrop-blur-[2px] p-4"
        >
          <motion.div
            initial={{ opacity: 0, scale: 0.96, y: 8 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            transition={{ duration: 0.16, ease: [0.16, 1, 0.3, 1] }}
            className="w-full max-w-md bg-[#f4f6f9] border border-slate-300 rounded-2xl p-6 shadow-2xl space-y-5"
          >
            <div className="flex items-start justify-between gap-3">
              <div className="space-y-1">
                <h2 id="resolve-ticket-title" className="text-lg font-bold text-slate-900">
                  Change User Password
                </h2>
                <p className="text-xs text-slate-600">
                  Setting a temporary password for{' '}
                  <strong className="text-slate-900">{activeTicket.userEmail}</strong>. They will be
                  required to set their own password in a popup on next login.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setActiveTicket(null)}
                aria-label="Close modal"
                className="p-1.5 rounded-lg text-slate-500 hover:text-slate-900 hover:bg-slate-200"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleResolveSubmit} className="space-y-4">
              <div>
                <div className="flex items-center justify-between mb-1.5">
                  <label htmlFor="ticket-temp-pw" className="text-sm font-medium text-slate-800">
                    New Temporary Password
                  </label>
                  <button
                    type="button"
                    onClick={() => setTempPassword(generateStrongTempPassword())}
                    className="inline-flex items-center gap-1 text-xs font-semibold text-teal-800 hover:underline"
                  >
                    <Sparkles className="w-3.5 h-3.5" />
                    Generate
                  </button>
                </div>
                <div className="relative">
                  <input
                    id="ticket-temp-pw"
                    type={showPassword ? 'text' : 'password'}
                    required
                    value={tempPassword}
                    onChange={(e) => setTempPassword(e.target.value)}
                    placeholder="Min 8 chars, upper, lower, number & symbol"
                    className="w-full min-h-[44px] pl-3.5 pr-11 py-2.5 rounded-lg bg-white border border-slate-300 font-mono text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-teal-600"
                  />
                  <button
                    type="button"
                    onClick={() => setShowPassword((v) => !v)}
                    aria-label={showPassword ? 'Hide password' : 'Show password'}
                    className="absolute right-2 top-1/2 -translate-y-1/2 p-2 text-slate-500 hover:text-slate-800"
                  >
                    {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                  </button>
                </div>
              </div>

              <div>
                <label htmlFor="ticket-admin-note" className="block text-sm font-medium text-slate-800 mb-1.5">
                  Note to include in email (optional)
                </label>
                <textarea
                  id="ticket-admin-note"
                  rows={2}
                  value={adminNote}
                  onChange={(e) => setAdminNote(e.target.value)}
                  placeholder="e.g., Password reset per your request. Please log in and update it."
                  className="w-full px-3.5 py-2.5 rounded-lg bg-white border border-slate-300 text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-teal-600 resize-none"
                />
              </div>

              <div className="flex items-center justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setActiveTicket(null)}
                  className="min-h-[42px] px-4 rounded-lg border border-slate-300 bg-white text-sm font-semibold text-slate-700 hover:bg-slate-100"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={submitting || !tempPassword.trim()}
                  className="inline-flex items-center gap-2 min-h-[42px] px-4 rounded-lg bg-teal-700 hover:bg-teal-800 text-white text-sm font-semibold transition-colors disabled:opacity-60"
                >
                  <Send className="w-4 h-4" />
                  {submitting ? 'Updating & Sending...' : 'Reset Password & Notify'}
                </button>
              </div>
            </form>
          </motion.div>
        </div>
      )}

      {/* Confirmation & Email Dispatch Modal */}
      {confirmation && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="ticket-resolved-title"
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/55 backdrop-blur-[2px] p-4"
        >
          <motion.div
            initial={{ opacity: 0, scale: 0.96, y: 8 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            transition={{ duration: 0.16, ease: [0.16, 1, 0.3, 1] }}
            className="w-full max-w-md bg-[#f4f6f9] border border-slate-300 rounded-2xl p-6 shadow-2xl space-y-4"
          >
            <div className="flex items-start gap-3">
              <div className="w-10 h-10 rounded-xl bg-emerald-100 border border-emerald-300 text-emerald-800 flex items-center justify-center shrink-0">
                <CheckCircle2 className="w-5 h-5" />
              </div>
              <div className="space-y-1">
                <h2 id="ticket-resolved-title" className="text-lg font-bold text-slate-900">
                  Password Changed Successfully
                </h2>
                <p className="text-xs text-slate-600 leading-relaxed">{confirmation.email.message}</p>
              </div>
            </div>

            <div className="bg-white border border-slate-300 rounded-xl p-4 space-y-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-600">
                <span>
                  Account: <strong className="text-slate-900">{confirmation.userEmail}</strong>
                </span>
                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-emerald-50 border border-emerald-200 text-[11px] font-semibold text-emerald-800">
                  Saved immediately ({confirmation.storageBackend === 'tidb' ? 'TiDB Cloud' : 'Workspace DB'})
                </span>
              </div>
              <div className="flex items-center justify-between gap-2 bg-[#eef2f6] border border-slate-300 rounded-lg px-3 py-2">
                <span className="font-mono text-sm font-semibold text-slate-900 select-all break-all">
                  {confirmation.temporaryPassword}
                </span>
                <button
                  type="button"
                  onClick={() => void handleCopyPassword(confirmation.temporaryPassword)}
                  className="inline-flex items-center gap-1 text-xs font-semibold text-teal-800 hover:underline shrink-0"
                >
                  <Copy className="w-3.5 h-3.5" />
                  {copiedPw ? 'Copied' : 'Copy'}
                </button>
              </div>
              <p className="text-[11px] text-slate-600 leading-relaxed">
                Active sessions revoked ({confirmation.revokedSessions}). When{' '}
                <strong>{confirmation.userName}</strong> logs in using this password, the{' '}
                <strong>Set Password</strong> popup will appear automatically.
              </p>
            </div>

            {/* Safe JSX Preview of Branded Security Email */}
            <div className="bg-white border border-slate-300 rounded-xl overflow-hidden">
              <div className="bg-teal-700 px-3.5 py-2 text-white flex items-center justify-between gap-2">
                <span className="text-xs font-semibold truncate">Email Preview · {confirmation.email.subject}</span>
                <span className="text-[10px] font-mono text-teal-100 shrink-0">
                  {confirmation.email.sent ? 'SMTP Sent' : 'Ready to Send'}
                </span>
              </div>
              <div className="p-3.5 text-xs text-slate-700 space-y-1.5">
                <p>
                  Hello <strong className="text-slate-900">{confirmation.userName}</strong>, your temporary sign-in password is{' '}
                  <code className="font-mono font-semibold text-slate-900 bg-slate-100 px-1.5 py-0.5 rounded">
                    {confirmation.temporaryPassword}
                  </code>
                </p>
                <p className="text-[11px] text-slate-500">
                  Sent as responsive multipart HTML + plain text with transactional headers to avoid spam filters.
                </p>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:flex sm:flex-wrap items-center justify-end gap-2 pt-1">
              <a
                href={confirmation.email.mailtoUrl}
                className="inline-flex items-center justify-center gap-1.5 min-h-[42px] px-4 rounded-lg border border-teal-700 bg-teal-50 hover:bg-teal-100 text-teal-900 text-sm font-semibold transition-colors"
              >
                <Mail className="w-4 h-4" />
                {confirmation.email.sent ? 'Open Email Copy' : 'Send via Email App'}
              </a>
              <button
                type="button"
                onClick={() => setConfirmation(null)}
                className="min-h-[42px] px-4 rounded-lg bg-teal-700 hover:bg-teal-800 text-white text-sm font-semibold transition-colors"
              >
                Done
              </button>
            </div>
          </motion.div>
        </div>
      )}
    </motion.div>
  );
};
