import React, { useCallback, useEffect, useState } from 'react';
import {
  Check,
  Copy,
  FileSpreadsheet,
  KeyRound,
  LogOut,
  Mail,
  Plus,
  RefreshCw,
  Search,
  ShieldAlert,
  Trash2,
  UserCheck,
  UserMinus,
  X,
} from 'lucide-react';
import { motion } from 'motion/react';
import type { LinkedSheet, SafeUser } from '../../types/index.ts';
import { api, ApiError } from '../../services/api.ts';
import { ConfirmDialog } from '../common/DialogsAndToasts.tsx';

interface AdminUsersViewProps {
  currentUserId: string;
  onToast: (type: 'success' | 'error' | 'warning' | 'info', msg: string) => void;
}

type StatusFilter = 'all' | 'active' | 'inactive' | 'online' | 'pending_reset';

function formatShortTime(iso: string | null): string {
  if (!iso) return 'Never';
  return new Date(iso).toLocaleString('en-US', {
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export const AdminUsersView: React.FC<AdminUsersViewProps> = ({ currentUserId, onToast }) => {
  const [users, setUsers] = useState<SafeUser[]>([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('all');
  const [page, setPage] = useState(1);
  const [total, setTotal] = useState(0);
  const [totalPages, setTotalPages] = useState(1);

  const [createOpen, setCreateOpen] = useState(false);
  const [newName, setNewName] = useState('');
  const [newEmail, setNewEmail] = useState('');
  const [newRole, setNewRole] = useState<'user' | 'admin'>('user');
  const [newStatus, setNewStatus] = useState<'active' | 'inactive'>('active');
  const [customTempPassword, setCustomTempPassword] = useState('');
  const [creating, setCreating] = useState(false);
  const [createError, setCreateError] = useState('');

  const [oneTimeSecret, setOneTimeSecret] = useState<{
    title: string;
    email: string;
    password: string;
    note: string;
    storageBackend?: 'tidb' | 'local';
    mailtoUrl?: string;
    emailSent?: boolean;
  } | null>(null);
  const [copiedSecret, setCopiedSecret] = useState(false);

  const [inspectUser, setInspectUser] = useState<SafeUser | null>(null);
  const [userSheets, setUserSheets] = useState<LinkedSheet[]>([]);
  const [loadingSheets, setLoadingSheets] = useState(false);

  const [confirmState, setConfirmState] = useState<{
    title: string;
    description: string;
    confirmLabel: string;
    variant: 'danger' | 'primary' | 'warning';
    onConfirm: () => Promise<void>;
  } | null>(null);
  const [confirmBusy, setConfirmBusy] = useState(false);

  const loadUsers = useCallback(async () => {
    setLoading(true);
    try {
      const res = await api.adminUsers({
        search: search.trim() || undefined,
        status: statusFilter,
        page,
        pageSize: 12,
      });
      setUsers(res.users);
      setTotal(res.total);
      setTotalPages(res.totalPages);
    } catch (err) {
      onToast('error', err instanceof ApiError ? err.message : 'Unable to load users.');
    } finally {
      setLoading(false);
    }
  }, [search, statusFilter, page, onToast]);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      void loadUsers();
    }, 150);
    return () => window.clearTimeout(timer);
  }, [loadUsers]);

  const openUserSheets = async (u: SafeUser) => {
    setInspectUser(u);
    setLoadingSheets(true);
    try {
      const res = await api.adminListSheets(u.id);
      setUserSheets(res.sheets);
    } catch (err) {
      onToast('error', err instanceof ApiError ? err.message : 'Failed to load user sheets.');
    } finally {
      setLoadingSheets(false);
    }
  };

  const handleCreateUser = async (e: React.FormEvent) => {
    e.preventDefault();
    setCreateError('');
    setCreating(true);
    try {
      const res = await api.adminCreateUser({
        name: newName.trim(),
        email: newEmail.trim(),
        role: newRole,
        status: newStatus,
        temporaryPassword: customTempPassword.trim() || undefined,
      });
      setCreateOpen(false);
      setNewName('');
      setNewEmail('');
      setNewRole('user');
      setNewStatus('active');
      setCustomTempPassword('');
      setCopiedSecret(false);
      setOneTimeSecret({
        title: 'User Created — Copy Temporary Password',
        email: res.user.email,
        password: res.temporaryPassword,
        note: 'This temporary password is stored only as a salted scrypt hash in the database and cannot be viewed again. The user will be forced to set a personal password on first sign-in.',
      });
      onToast('success', `Created account for ${res.user.email}.`);
      await loadUsers();
    } catch (err) {
      setCreateError(err instanceof ApiError ? err.message : 'Unable to create user.');
    } finally {
      setCreating(false);
    }
  };

  const handleToggleStatus = (u: SafeUser) => {
    const nextStatus = u.status === 'active' ? 'inactive' : 'active';
    setConfirmState({
      title: nextStatus === 'inactive' ? 'Deactivate User Account?' : 'Activate User Account?',
      description:
        nextStatus === 'inactive'
          ? `Deactivating ${u.email} immediately revokes all active sessions and prevents sign-in.`
          : `Activating ${u.email} restores sign-in access to SheetDesk.`,
      confirmLabel: nextStatus === 'inactive' ? 'Deactivate' : 'Activate',
      variant: nextStatus === 'inactive' ? 'warning' : 'primary',
      onConfirm: async () => {
        await api.adminSetUserStatus(u.id, nextStatus);
        onToast('success', `${u.email} is now ${nextStatus}.`);
        await loadUsers();
      },
    });
  };

  const handleResetPassword = (u: SafeUser) => {
    setConfirmState({
      title: 'Reset User Password?',
      description: `A new one-time temporary password will be generated for ${u.email}, all active sessions will be revoked, and the user will be forced to set a new password upon next sign-in.`,
      confirmLabel: 'Generate New Password',
      variant: 'warning',
      onConfirm: async () => {
        const res = await api.adminResetPassword(u.id);
        setCopiedSecret(false);
        setOneTimeSecret({
          title: 'Password Reset — One-Time Temporary Password',
          email: res.user.email,
          password: res.temporaryPassword,
          storageBackend: res.storageBackend,
          mailtoUrl: res.email?.mailtoUrl,
          emailSent: res.email?.sent,
          note: `${res.email?.message || `Revoked ${res.revokedSessions} active session(s).`} Copy this temporary password now—it will never be shown again.`,
        });
        await loadUsers();
      },
    });
  };

  const handleForcePasswordChange = (u: SafeUser) => {
    setConfirmState({
      title: 'Force Password Change?',
      description: `${u.email} will be signed out of all sessions and required to change their password before accessing SheetDesk.`,
      confirmLabel: 'Force Password Change',
      variant: 'warning',
      onConfirm: async () => {
        const res = await api.adminForcePasswordChange(u.id);
        onToast(
          'success',
          `Mandatory password change enabled for ${u.email} (${res.revokedSessions} session(s) revoked).`
        );
        await loadUsers();
      },
    });
  };

  const handleRevokeSessions = (u: SafeUser) => {
    setConfirmState({
      title: 'Revoke All Active Sessions?',
      description: `All active devices signed in as ${u.email} will be immediately logged out.`,
      confirmLabel: 'Revoke Sessions',
      variant: 'warning',
      onConfirm: async () => {
        const res = await api.adminRevokeSessions(u.id);
        onToast('success', `Revoked ${res.revokedSessions} session(s) for ${u.email}.`);
        await loadUsers();
      },
    });
  };

  const handleDeleteUser = (u: SafeUser) => {
    setConfirmState({
      title: 'Delete User Account Permanently?',
      description: `Permanently delete ${u.email}, revoke all sessions, and remove all linked sheet references from SheetDesk? Original Google Sheets remain untouched in Google Drive.`,
      confirmLabel: 'Delete User',
      variant: 'danger',
      onConfirm: async () => {
        await api.adminDeleteUser(u.id);
        onToast('success', `Deleted user ${u.email}.`);
        await loadUsers();
      },
    });
  };

  const handleRevokeOrRemoveSheet = (sheet: LinkedSheet, remove: boolean) => {
    setConfirmState({
      title: remove ? 'Remove Linked Sheet?' : 'Revoke Linked Sheet Access?',
      description: remove
        ? `Remove "${sheet.alias}" from ${inspectUser?.email}'s SheetDesk workspace? The original Google Sheet will not be deleted.`
        : `Mark "${sheet.alias}" as revoked in ${inspectUser?.email}'s workspace? Syncing will be blocked until re-linked.`,
      confirmLabel: remove ? 'Remove Sheet' : 'Revoke Access',
      variant: remove ? 'danger' : 'warning',
      onConfirm: async () => {
        await api.adminRevokeSheet(sheet.id, remove);
        onToast(
          'success',
          remove ? `Removed "${sheet.alias}".` : `Revoked access for "${sheet.alias}".`
        );
        if (inspectUser) {
          const updated = await api.adminListSheets(inspectUser.id);
          setUserSheets(updated.sheets);
        }
        await loadUsers();
      },
    });
  };

  const handleCopyTempPassword = async () => {
    if (!oneTimeSecret) return;
    try {
      await navigator.clipboard.writeText(oneTimeSecret.password);
      setCopiedSecret(true);
      onToast('success', 'Temporary password copied to clipboard.');
    } catch {
      onToast('warning', 'Copy failed—select and copy the password manually.');
    }
  };

  const filterTabs: { id: StatusFilter; label: string }[] = [
    { id: 'all', label: 'All' },
    { id: 'active', label: 'Active' },
    { id: 'inactive', label: 'Inactive' },
    { id: 'online', label: 'Online' },
    { id: 'pending_reset', label: 'Pending Reset' },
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
          <h1 className="text-2xl font-bold tracking-tight text-slate-900">User Management</h1>
          <p className="text-sm text-slate-600">
            Create accounts stored securely in the database, monitor Last Known IP, and enforce password resets.
          </p>
        </div>

        <div className="grid grid-cols-2 sm:flex items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() => void loadUsers()}
            className="inline-flex items-center justify-center gap-2 min-h-[42px] px-3.5 rounded-lg border border-slate-300 bg-[#f4f6f9] hover:bg-white text-sm font-semibold text-slate-700 whitespace-nowrap"
          >
            <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} />
            Refresh
          </button>
          <button
            type="button"
            onClick={() => {
              setCreateError('');
              setCreateOpen(true);
            }}
            className="inline-flex items-center justify-center gap-2 min-h-[42px] px-4 rounded-lg bg-teal-700 hover:bg-teal-800 text-white text-sm font-semibold transition-colors whitespace-nowrap"
          >
            <Plus className="w-4 h-4" />
            Create User
          </button>
        </div>
      </div>

      {/* Search & Filter Controls */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
        <div className="relative flex-1 max-w-md">
          <Search className="w-4 h-4 text-slate-500 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            type="search"
            value={search}
            onChange={(e) => {
              setSearch(e.target.value);
              setPage(1);
            }}
            placeholder="Search by name, email, or Last Known IP..."
            className="w-full min-h-[42px] pl-10 pr-4 rounded-lg bg-[#f4f6f9] border border-slate-300 text-sm text-slate-900 focus:bg-white focus:outline-none focus:ring-2 focus:ring-teal-600"
          />
        </div>

        <div className="flex items-center gap-1 p-1 bg-[#dde4ec] border border-slate-300 rounded-lg overflow-x-auto">
          {filterTabs.map((tab) => {
            const active = statusFilter === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => {
                  setStatusFilter(tab.id);
                  setPage(1);
                }}
                className={`min-h-[36px] px-3 rounded-md text-xs font-semibold transition-colors whitespace-nowrap shrink-0 ${
                  active ? 'bg-[#f8fafc] text-slate-900 shadow-xs' : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {tab.label}
              </button>
            );
          })}
        </div>
      </div>

      {/* Users Table (Desktop) + Cards (Mobile) */}
      <div className="bg-[#f4f6f9] border border-slate-300 rounded-xl overflow-hidden">
        {loading && users.length === 0 ? (
          <div className="p-8 text-center text-sm text-slate-600">Loading user directory...</div>
        ) : users.length === 0 ? (
          <div className="p-10 text-center space-y-2">
            <p className="text-sm font-medium text-slate-800">No users match the current filter.</p>
            <p className="text-xs text-slate-600">
              Adjust your search or create a new managed user account.
            </p>
          </div>
        ) : (
          <>
            {/* Desktop Table */}
            <div className="hidden lg:block overflow-x-auto bg-white">
              <table className="w-full text-left border-collapse text-sm">
                <thead>
                  <tr className="border-b border-slate-300 text-xs font-semibold text-slate-600 bg-[#e8edf2]">
                    <th className="py-3 px-4">User</th>
                    <th className="py-3 px-4">Status &amp; Presence</th>
                    <th className="py-3 px-4">Password State</th>
                    <th className="py-3 px-4">Last Known IP</th>
                    <th className="py-3 px-4">Last Login / Active</th>
                    <th className="py-3 px-4">Sheets</th>
                    <th className="py-3 px-4 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200">
                  {users.map((u) => {
                    const isSelf = u.id === currentUserId;
                    return (
                      <tr key={u.id} className="hover:bg-[#f4f6f9] transition-colors align-top">
                        <td className="py-3.5 px-4">
                          <div className="font-semibold text-slate-900">{u.name}</div>
                          <div className="text-xs text-slate-600">
                            {u.email} · {u.role === 'admin' ? 'Admin' : 'User'}
                          </div>
                          {u.deviceInfo && (
                            <div className="text-[11px] text-slate-500 mt-0.5">{u.deviceInfo}</div>
                          )}
                        </td>
                        <td className="py-3.5 px-4 whitespace-nowrap">
                          <div className="flex items-center gap-2 text-xs font-medium">
                            <span
                              className={`w-2 h-2 rounded-full ${
                                u.isOnline
                                  ? 'bg-emerald-600'
                                  : u.status === 'active'
                                    ? 'bg-slate-400'
                                    : 'bg-red-600'
                              }`}
                            />
                            <span
                              className={
                                u.status === 'active' ? 'text-slate-900' : 'text-red-700'
                              }
                            >
                              {u.status === 'active' ? 'Active' : 'Inactive'}
                            </span>
                            <span className="text-slate-400">·</span>
                            <span className={u.isOnline ? 'text-emerald-700' : 'text-slate-500'}>
                              {u.isOnline ? 'Online' : 'Offline'}
                            </span>
                          </div>
                          <div className="text-[11px] font-mono tabular-nums text-slate-500 mt-1">
                            {u.activeSessionsCount || 0} active session(s)
                          </div>
                        </td>
                        <td className="py-3.5 px-4 whitespace-nowrap">
                          {u.mustChangePassword ? (
                            <span className="text-xs font-semibold text-amber-800">
                              Change Required
                            </span>
                          ) : (
                            <span className="text-xs font-semibold text-emerald-700">
                              Personal Set
                            </span>
                          )}
                          <div className="text-[11px] text-slate-500 mt-0.5">
                            {u.authProvider === 'google' ? 'Google Auth' : 'Managed'}
                          </div>
                        </td>
                        <td className="py-3.5 px-4 font-mono text-xs tabular-nums text-slate-700 whitespace-nowrap">
                          {u.lastKnownIp || '—'}
                        </td>
                        <td className="py-3.5 px-4 font-mono text-[11px] tabular-nums text-slate-600 whitespace-nowrap">
                          <div>Login: {formatShortTime(u.lastLoginAt)}</div>
                          <div className="mt-0.5">Active: {formatShortTime(u.lastActiveAt)}</div>
                        </td>
                        <td className="py-3.5 px-4 whitespace-nowrap">
                          <button
                            type="button"
                            onClick={() => void openUserSheets(u)}
                            className="inline-flex items-center gap-1.5 text-xs font-semibold text-teal-800 hover:underline font-mono tabular-nums"
                          >
                            <FileSpreadsheet className="w-3.5 h-3.5" />
                            {u.linkedSheetsCount || 0}
                          </button>
                        </td>
                        <td className="py-3.5 px-4">
                          <div className="flex items-center justify-end gap-1">
                            <button
                              type="button"
                              onClick={() => handleResetPassword(u)}
                              title="Reset Password"
                              className="p-2 rounded-lg text-slate-600 hover:bg-[#e8edf2] hover:text-teal-800 transition-colors"
                            >
                              <KeyRound className="w-4 h-4" />
                            </button>
                            <button
                              type="button"
                              onClick={() => handleForcePasswordChange(u)}
                              title="Force Password Change"
                              className="p-2 rounded-lg text-slate-600 hover:bg-[#e8edf2] hover:text-amber-800 transition-colors"
                            >
                              <ShieldAlert className="w-4 h-4" />
                            </button>
                            <button
                              type="button"
                              onClick={() => handleRevokeSessions(u)}
                              title="Revoke All Sessions"
                              className="p-2 rounded-lg text-slate-600 hover:bg-[#e8edf2] hover:text-amber-800 transition-colors"
                            >
                              <LogOut className="w-4 h-4" />
                            </button>
                            {!isSelf && (
                              <>
                                <button
                                  type="button"
                                  onClick={() => handleToggleStatus(u)}
                                  title={u.status === 'active' ? 'Deactivate User' : 'Activate User'}
                                  className="p-2 rounded-lg text-slate-600 hover:bg-[#e8edf2] transition-colors"
                                >
                                  {u.status === 'active' ? (
                                    <UserMinus className="w-4 h-4 text-amber-700" />
                                  ) : (
                                    <UserCheck className="w-4 h-4 text-emerald-700" />
                                  )}
                                </button>
                                <button
                                  type="button"
                                  onClick={() => handleDeleteUser(u)}
                                  title="Delete User"
                                  className="p-2 rounded-lg text-slate-500 hover:bg-red-50 hover:text-red-700 transition-colors"
                                >
                                  <Trash2 className="w-4 h-4" />
                                </button>
                              </>
                            )}
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>

            {/* Mobile Card List with Strictly Aligned Button Grid */}
            <div className="lg:hidden divide-y divide-slate-300 bg-[#f4f6f9]">
              {users.map((u) => {
                const isSelf = u.id === currentUserId;
                return (
                  <div key={u.id} className="p-4 space-y-3">
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <div className="font-semibold text-slate-900 truncate">{u.name}</div>
                        <div className="text-xs text-slate-600 truncate">
                          {u.email} · {u.role === 'admin' ? 'Admin' : 'User'}
                        </div>
                      </div>
                      <div className="flex items-center gap-1.5 text-xs font-semibold shrink-0">
                        <span
                          className={`w-2 h-2 rounded-full ${
                            u.isOnline
                              ? 'bg-emerald-600'
                              : u.status === 'active'
                                ? 'bg-slate-400'
                                : 'bg-red-600'
                          }`}
                        />
                        <span className="text-slate-700">
                          {u.isOnline ? 'Online' : u.status === 'active' ? 'Active' : 'Inactive'}
                        </span>
                      </div>
                    </div>

                    <dl className="grid grid-cols-2 gap-2 text-xs">
                      <div>
                        <dt className="text-slate-500">Last Known IP</dt>
                        <dd className="font-mono tabular-nums text-slate-800 mt-0.5">
                          {u.lastKnownIp || '—'}
                        </dd>
                      </div>
                      <div>
                        <dt className="text-slate-500">Password State</dt>
                        <dd
                          className={`font-semibold mt-0.5 ${
                            u.mustChangePassword ? 'text-amber-800' : 'text-emerald-700'
                          }`}
                        >
                          {u.mustChangePassword ? 'Change Required' : 'Personal Set'}
                        </dd>
                      </div>
                      <div>
                        <dt className="text-slate-500">Last Active</dt>
                        <dd className="font-mono tabular-nums text-slate-700 mt-0.5">
                          {formatShortTime(u.lastActiveAt)}
                        </dd>
                      </div>
                      <div>
                        <dt className="text-slate-500">Linked Sheets</dt>
                        <dd className="mt-0.5">
                          <button
                            type="button"
                            onClick={() => void openUserSheets(u)}
                            className="font-semibold text-teal-800 underline font-mono tabular-nums"
                          >
                            {u.linkedSheetsCount || 0} sheet(s)
                          </button>
                        </dd>
                      </div>
                    </dl>

                    <div className="grid grid-cols-2 sm:grid-cols-3 gap-2 pt-1">
                      <button
                        type="button"
                        onClick={() => handleResetPassword(u)}
                        className="min-h-[40px] px-3 rounded-lg border border-slate-300 bg-white text-xs font-semibold text-slate-800"
                      >
                        Reset Password
                      </button>
                      <button
                        type="button"
                        onClick={() => handleForcePasswordChange(u)}
                        className="min-h-[40px] px-3 rounded-lg border border-slate-300 bg-white text-xs font-semibold text-slate-800"
                      >
                        Force Change
                      </button>
                      <button
                        type="button"
                        onClick={() => handleRevokeSessions(u)}
                        className="min-h-[40px] px-3 rounded-lg border border-slate-300 bg-white text-xs font-semibold text-slate-800"
                      >
                        Revoke Sessions
                      </button>
                      {!isSelf && (
                        <>
                          <button
                            type="button"
                            onClick={() => handleToggleStatus(u)}
                            className="min-h-[40px] px-3 rounded-lg border border-slate-300 bg-white text-xs font-semibold text-slate-800"
                          >
                            {u.status === 'active' ? 'Deactivate' : 'Activate'}
                          </button>
                          <button
                            type="button"
                            onClick={() => handleDeleteUser(u)}
                            className="min-h-[40px] px-3 rounded-lg border border-red-300 bg-white text-xs font-semibold text-red-700"
                          >
                            Delete
                          </button>
                        </>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          </>
        )}

        {/* Pagination */}
        {total > 0 && (
          <div className="px-4 py-3 border-t border-slate-300 bg-[#f4f6f9] flex items-center justify-between text-xs text-slate-600">
            <span className="font-mono tabular-nums">
              Showing {users.length} of {total} user(s) · Page {page} of {totalPages}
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

      {/* Create User Modal */}
      {createOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="create-user-title"
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 backdrop-blur-xs p-4"
        >
          <div className="w-full max-w-md bg-[#f4f6f9] border border-slate-300 rounded-xl shadow-xl overflow-hidden">
            <div className="px-6 py-4 border-b border-slate-300 flex items-center justify-between">
              <h2 id="create-user-title" className="text-base font-semibold text-slate-900">
                Create Managed User
              </h2>
              <button
                type="button"
                onClick={() => setCreateOpen(false)}
                aria-label="Close modal"
                className="p-1.5 rounded-lg text-slate-500 hover:text-slate-900"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleCreateUser} className="p-6 space-y-4">
              {createError && (
                <div
                  role="alert"
                  className="rounded-lg border border-red-300 bg-red-50 px-3.5 py-2.5 text-xs text-red-800"
                >
                  {createError}
                </div>
              )}

              <div>
                <label htmlFor="new-user-name" className="block text-xs font-medium text-slate-800 mb-1">
                  Full Name
                </label>
                <input
                  id="new-user-name"
                  type="text"
                  required
                  value={newName}
                  onChange={(e) => setNewName(e.target.value)}
                  placeholder="Jordan Patel"
                  className="w-full min-h-[42px] px-3 rounded-lg bg-white border border-slate-300 text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-teal-600"
                />
              </div>

              <div>
                <label htmlFor="new-user-email" className="block text-xs font-medium text-slate-800 mb-1">
                  Email / Username
                </label>
                <input
                  id="new-user-email"
                  type="email"
                  required
                  value={newEmail}
                  onChange={(e) => setNewEmail(e.target.value)}
                  placeholder="jordan@company.com"
                  className="w-full min-h-[42px] px-3 rounded-lg bg-white border border-slate-300 text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-teal-600"
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label htmlFor="new-user-role" className="block text-xs font-medium text-slate-800 mb-1">
                    Role
                  </label>
                  <select
                    id="new-user-role"
                    value={newRole}
                    onChange={(e) => setNewRole(e.target.value as 'user' | 'admin')}
                    className="w-full min-h-[42px] px-3 rounded-lg bg-white border border-slate-300 text-sm text-slate-900"
                  >
                    <option value="user">Standard User</option>
                    <option value="admin">Administrator</option>
                  </select>
                </div>

                <div>
                  <label htmlFor="new-user-status" className="block text-xs font-medium text-slate-800 mb-1">
                    Initial Status
                  </label>
                  <select
                    id="new-user-status"
                    value={newStatus}
                    onChange={(e) => setNewStatus(e.target.value as 'active' | 'inactive')}
                    className="w-full min-h-[42px] px-3 rounded-lg bg-white border border-slate-300 text-sm text-slate-900"
                  >
                    <option value="active">Active</option>
                    <option value="inactive">Inactive</option>
                  </select>
                </div>
              </div>

              <div>
                <label
                  htmlFor="new-user-temp-pass"
                  className="block text-xs font-medium text-slate-800 mb-1"
                >
                  Temporary Password (Optional)
                </label>
                <input
                  id="new-user-temp-pass"
                  type="text"
                  value={customTempPassword}
                  onChange={(e) => setCustomTempPassword(e.target.value)}
                  placeholder="Leave blank to auto-generate securely"
                  className="w-full min-h-[42px] px-3 rounded-lg bg-white border border-slate-300 text-sm font-mono text-slate-900 focus:outline-none focus:ring-2 focus:ring-teal-600"
                />
                <p className="text-[11px] text-slate-600 mt-1">
                  Hashed immediately with scrypt. User must change password on first login.
                </p>
              </div>

              <div className="grid grid-cols-2 sm:flex items-center justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setCreateOpen(false)}
                  className="min-h-[42px] px-4 rounded-lg border border-slate-300 bg-white text-sm font-semibold text-slate-700"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={creating}
                  className="min-h-[42px] px-4 rounded-lg bg-teal-700 hover:bg-teal-800 text-white text-sm font-semibold disabled:opacity-60"
                >
                  {creating ? 'Creating...' : 'Create User'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* One-Time Temporary Password Modal */}
      {oneTimeSecret && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="temp-secret-title"
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/55 backdrop-blur-xs p-4"
        >
          <div className="w-full max-w-md bg-[#f4f6f9] border border-slate-300 rounded-xl p-6 shadow-xl space-y-4">
            <div className="flex items-start gap-3">
              <div className="w-10 h-10 rounded-xl bg-amber-50 border border-amber-300 flex items-center justify-center text-amber-800 shrink-0">
                <KeyRound className="w-5 h-5" />
              </div>
              <div>
                <h2 id="temp-secret-title" className="text-base font-semibold text-slate-900">
                  {oneTimeSecret.title}
                </h2>
                <p className="text-xs text-slate-600 mt-0.5">Account: {oneTimeSecret.email}</p>
                {oneTimeSecret.storageBackend && (
                  <span className="inline-block mt-1 px-2 py-0.5 rounded bg-emerald-50 border border-emerald-200 text-[11px] font-semibold text-emerald-800">
                    Saved immediately ({oneTimeSecret.storageBackend === 'tidb' ? 'TiDB Cloud' : 'Workspace DB'})
                  </span>
                )}
              </div>
            </div>

            <div className="rounded-lg bg-white border border-slate-300 p-3.5 flex items-center justify-between gap-2">
              <code
                data-testid="one-time-temp-password"
                className="font-mono text-base font-semibold tracking-wide text-slate-900 select-all break-all"
              >
                {oneTimeSecret.password}
              </code>
              <button
                type="button"
                onClick={() => void handleCopyTempPassword()}
                className="inline-flex items-center gap-1.5 min-h-[38px] px-3 rounded-lg bg-[#f4f6f9] border border-slate-300 text-xs font-semibold text-slate-700 shrink-0"
              >
                {copiedSecret ? <Check className="w-3.5 h-3.5 text-emerald-700" /> : <Copy className="w-3.5 h-3.5" />}
                {copiedSecret ? 'Copied' : 'Copy'}
              </button>
            </div>

            <p className="text-xs text-slate-600 leading-relaxed">{oneTimeSecret.note}</p>

            <div className="grid grid-cols-1 sm:flex items-center justify-end gap-2">
              {oneTimeSecret.mailtoUrl && (
                <a
                  href={oneTimeSecret.mailtoUrl}
                  className="inline-flex items-center justify-center gap-1.5 min-h-[42px] px-4 rounded-lg border border-teal-700 bg-teal-50 hover:bg-teal-100 text-teal-900 text-sm font-semibold whitespace-nowrap"
                >
                  <Mail className="w-4 h-4" />
                  {oneTimeSecret.emailSent ? 'Open Email Copy' : 'Send via Email App'}
                </a>
              )}
              <button
                type="button"
                onClick={() => setOneTimeSecret(null)}
                className="flex-1 sm:flex-initial min-h-[42px] px-4 rounded-lg bg-slate-900 text-white text-sm font-semibold"
              >
                I Have Saved This Password
              </button>
            </div>
          </div>
        </div>
      )}

      {/* User Linked Sheets Inspection Modal */}
      {inspectUser && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="inspect-sheets-title"
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 backdrop-blur-xs p-4"
        >
          <div className="w-full max-w-2xl bg-[#f4f6f9] border border-slate-300 rounded-xl shadow-xl overflow-hidden flex flex-col max-h-[85vh]">
            <div className="px-6 py-4 border-b border-slate-300 flex items-center justify-between">
              <div>
                <h2 id="inspect-sheets-title" className="text-base font-semibold text-slate-900">
                  Linked Sheets — {inspectUser.name}
                </h2>
                <p className="text-xs text-slate-600">{inspectUser.email}</p>
              </div>
              <button
                type="button"
                onClick={() => setInspectUser(null)}
                aria-label="Close linked sheets"
                className="p-1.5 rounded-lg text-slate-500 hover:text-slate-900"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-6 overflow-y-auto space-y-3">
              {loadingSheets ? (
                <p className="text-sm text-slate-600">Loading linked sheets...</p>
              ) : userSheets.length === 0 ? (
                <p className="text-sm text-slate-600">This user has no linked spreadsheets.</p>
              ) : (
                userSheets.map((s) => (
                  <div
                    key={s.id}
                    className="rounded-xl bg-white border border-slate-300 p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                  >
                    <div className="min-w-0 space-y-1">
                      <div className="font-semibold text-sm text-slate-900 truncate">
                        {s.alias} {s.isPrimary ? '· Primary' : ''}
                      </div>
                      <div className="text-xs text-slate-600 truncate">
                        Original: {s.originalTitle} · Tab: {s.selectedTab}
                      </div>
                      <div className="text-[11px] font-mono text-slate-500">
                        {s.permissionType === 'editable' ? 'Editable' : 'Read-Only'} · Status:{' '}
                        {s.connectionStatus} · Synced: {formatShortTime(s.lastSyncedAt)}
                      </div>
                    </div>

                    <div className="flex items-center gap-2 shrink-0">
                      {s.connectionStatus !== 'revoked' && (
                        <button
                          type="button"
                          onClick={() => handleRevokeOrRemoveSheet(s, false)}
                          className="min-h-[38px] px-3 rounded-lg border border-amber-300 bg-amber-50 text-xs font-semibold text-amber-800 hover:bg-amber-100 whitespace-nowrap"
                        >
                          Revoke
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => handleRevokeOrRemoveSheet(s, true)}
                        className="min-h-[38px] px-3 rounded-lg border border-red-300 bg-red-50 text-xs font-semibold text-red-700 hover:bg-red-100 whitespace-nowrap"
                      >
                        Remove
                      </button>
                    </div>
                  </div>
                ))
              )}
            </div>
          </div>
        </div>
      )}

      <ConfirmDialog
        open={Boolean(confirmState)}
        title={confirmState?.title || ''}
        description={confirmState?.description || ''}
        confirmLabel={confirmState?.confirmLabel || 'Confirm'}
        variant={confirmState?.variant || 'primary'}
        busy={confirmBusy}
        onCancel={() => setConfirmState(null)}
        onConfirm={async () => {
          if (!confirmState) return;
          setConfirmBusy(true);
          try {
            await confirmState.onConfirm();
            setConfirmState(null);
          } catch (err) {
            onToast('error', err instanceof ApiError ? err.message : 'Action failed.');
          } finally {
            setConfirmBusy(false);
          }
        }}
      />
    </motion.div>
  );
};
