import React, { useState } from 'react';
import { Check, Eye, EyeOff, KeyRound, Lock, LogOut, ShieldAlert } from 'lucide-react';
import { motion } from 'motion/react';
import type { SafeUser } from '../../types/index.ts';
import { api, ApiError } from '../../services/api.ts';

interface ForcePasswordChangeScreenProps {
  user: SafeUser;
  mode?: 'admin_reset' | 'google_initial';
  onPasswordChanged: (updatedUser: SafeUser) => void;
  onLogout: () => void;
}

export const ForcePasswordChangeScreen: React.FC<ForcePasswordChangeScreenProps> = ({
  user,
  mode = 'admin_reset',
  onPasswordChanged,
  onLogout,
}) => {
  const isGoogleInitial = mode === 'google_initial';
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showPasswords, setShowPasswords] = useState(false);
  const [error, setError] = useState('');
  const [submitting, setSubmitting] = useState(false);

  const rules = [
    { label: 'At least 8 characters', ok: newPassword.length >= 8 },
    { label: 'One uppercase letter', ok: /[A-Z]/.test(newPassword) },
    { label: 'One lowercase letter', ok: /[a-z]/.test(newPassword) },
    { label: 'One number', ok: /[0-9]/.test(newPassword) },
    { label: 'One special character', ok: /[^A-Za-z0-9]/.test(newPassword) },
  ];
  const allValid =
    rules.every((r) => r.ok) &&
    newPassword === confirmPassword &&
    (isGoogleInitial || currentPassword.length > 0);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    if (newPassword !== confirmPassword) {
      setError('Password and Confirm Password do not match.');
      return;
    }
    setSubmitting(true);
    try {
      const res = isGoogleInitial
        ? await api.setInitialPassword({ newPassword, confirmPassword })
        : await api.changeInitialPassword({
            currentPassword,
            newPassword,
            confirmPassword,
          });
      onPasswordChanged(res.user);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Unable to save password.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="set-password-popup-title"
      className="fixed inset-0 z-50 bg-slate-900/55 backdrop-blur-[3px] flex items-center justify-center p-4 sm:p-6 overflow-y-auto"
    >
      <motion.div
        initial={{ opacity: 0, scale: 0.96, y: 12 }}
        animate={{ opacity: 1, scale: 1, y: 0 }}
        transition={{ duration: 0.18, ease: [0.16, 1, 0.3, 1] }}
        className="w-full max-w-md bg-[#f4f6f9] border border-slate-300 rounded-2xl p-6 sm:p-8 space-y-6 shadow-2xl my-auto"
      >
        <div className="space-y-2">
          <div
            className={`w-11 h-11 rounded-xl border flex items-center justify-center ${
              isGoogleInitial
                ? 'bg-teal-50 border-teal-300 text-teal-800'
                : 'bg-amber-50 border-amber-300 text-amber-800'
            }`}
          >
            {isGoogleInitial ? <Lock className="w-5 h-5" /> : <KeyRound className="w-5 h-5" />}
          </div>
          <h1 id="set-password-popup-title" className="text-xl font-bold text-slate-900">
            {isGoogleInitial ? 'Set Your Account Password' : 'Set Your New Password'}
          </h1>
          <p className="text-sm text-slate-600 leading-relaxed">
            {isGoogleInitial ? (
              <>
                Welcome, <strong className="text-slate-900">{user.name}</strong>. Set a password now
                so you can also sign in anytime with <strong className="text-slate-900">{user.email}</strong>{' '}
                and your password.
              </>
            ) : (
              <>
                Welcome back, <strong className="text-slate-900">{user.name}</strong>. Your
                administrator issued a temporary password. Set your own personal password below to
                continue to SheetDesk.
              </>
            )}
          </p>
        </div>

        {error && (
          <div
            role="alert"
            className="rounded-lg border border-red-300 bg-red-50 px-4 py-3 text-sm text-red-800"
          >
            {error}
          </div>
        )}

        <form onSubmit={handleSubmit} className="space-y-4">
          {!isGoogleInitial && (
            <div>
              <label htmlFor="old-temp-password" className="block text-sm font-medium text-slate-800 mb-1.5">
                Temporary Password (from Admin)
              </label>
              <input
                id="old-temp-password"
                type={showPasswords ? 'text' : 'password'}
                required
                autoComplete="current-password"
                value={currentPassword}
                onChange={(e) => setCurrentPassword(e.target.value)}
                placeholder="Enter temporary password"
                className="w-full min-h-[44px] px-3.5 py-2.5 rounded-lg bg-white border border-slate-300 text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-teal-600"
              />
            </div>
          )}

          <div>
            <label htmlFor="new-password" className="block text-sm font-medium text-slate-800 mb-1.5">
              {isGoogleInitial ? 'Enter Password' : 'Enter New Password'}
            </label>
            <div className="relative">
              <input
                id="new-password"
                type={showPasswords ? 'text' : 'password'}
                required
                autoComplete="new-password"
                value={newPassword}
                onChange={(e) => setNewPassword(e.target.value)}
                placeholder="Create a strong password"
                className="w-full min-h-[44px] pl-3.5 pr-11 py-2.5 rounded-lg bg-white border border-slate-300 text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-teal-600"
              />
              <button
                type="button"
                onClick={() => setShowPasswords((v) => !v)}
                aria-label={showPasswords ? 'Hide passwords' : 'Show passwords'}
                className="absolute right-2 top-1/2 -translate-y-1/2 p-2 text-slate-500 hover:text-slate-800"
              >
                {showPasswords ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
              </button>
            </div>
          </div>

          <div>
            <label
              htmlFor="confirm-new-password"
              className="block text-sm font-medium text-slate-800 mb-1.5"
            >
              Confirm Password
            </label>
            <input
              id="confirm-new-password"
              type={showPasswords ? 'text' : 'password'}
              required
              autoComplete="new-password"
              value={confirmPassword}
              onChange={(e) => setConfirmPassword(e.target.value)}
              placeholder="Re-enter your password"
              className="w-full min-h-[44px] px-3.5 py-2.5 rounded-lg bg-white border border-slate-300 text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-teal-600"
            />
          </div>

          <ul className="space-y-1.5 pt-1">
            {rules.map((rule) => (
              <li
                key={rule.label}
                className={`flex items-center gap-2 text-xs ${
                  rule.ok ? 'text-emerald-700 font-medium' : 'text-slate-500'
                }`}
              >
                <Check className={`w-3.5 h-3.5 ${rule.ok ? 'opacity-100' : 'opacity-30'}`} />
                <span>{rule.label}</span>
              </li>
            ))}
          </ul>

          <button
            type="submit"
            disabled={submitting || !allValid}
            className="w-full min-h-[44px] px-4 py-2.5 rounded-lg bg-teal-700 hover:bg-teal-800 text-white text-sm font-semibold transition-colors disabled:opacity-50"
          >
            {submitting
              ? 'Saving Password...'
              : isGoogleInitial
              ? 'Set Password & Continue'
              : 'Save New Password & Enter Workspace'}
          </button>
        </form>

        <div className="pt-3 border-t border-slate-300 flex items-center justify-between text-xs text-slate-600">
          <span className="truncate">{user.email}</span>
          <button
            type="button"
            onClick={onLogout}
            className="inline-flex items-center gap-1.5 font-semibold text-slate-700 hover:text-red-700 shrink-0"
          >
            <LogOut className="w-3.5 h-3.5" />
            Sign Out
          </button>
        </div>
      </motion.div>
    </div>
  );
};

export const AccessDeniedScreen: React.FC<{
  title?: string;
  message?: string;
  onBack: () => void;
}> = ({
  title = 'Permission Denied',
  message = 'You do not have administrator permissions to view this section. Standard users can manage only their own linked spreadsheets.',
  onBack,
}) => (
  <div className="flex-1 flex items-center justify-center p-6">
    <div className="max-w-md w-full bg-[#f4f6f9] border border-slate-300 rounded-xl p-6 text-center space-y-4">
      <div className="w-12 h-12 mx-auto rounded-xl bg-red-50 border border-red-200 text-red-700 flex items-center justify-center">
        <ShieldAlert className="w-6 h-6" />
      </div>
      <h1 className="text-lg font-bold text-slate-900">{title}</h1>
      <p className="text-sm text-slate-600 leading-relaxed">{message}</p>
      <button
        type="button"
        onClick={onBack}
        className="inline-flex items-center justify-center min-h-[42px] px-5 py-2 rounded-lg bg-teal-700 hover:bg-teal-800 text-white text-sm font-semibold transition-colors"
      >
        Return to Dashboard
      </button>
    </div>
  </div>
);
