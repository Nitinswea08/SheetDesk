import React, { useState } from 'react';
import {
  Bell,
  CheckCircle2,
  Database,
  ExternalLink,
  Eye,
  EyeOff,
  Lock,
  Mail,
  Send,
  ShieldCheck,
  Table2,
  X,
} from 'lucide-react';
import { motion } from 'motion/react';
import type { SafeUser } from '../../types/index.ts';
import { api, ApiError } from '../../services/api.ts';
import {
  classifyGoogleAuthError,
  googleSignInBasic,
  syncFirebaseUserProfile,
} from '../../firebase.ts';
import { GoogleSignInButton, PWAInstallButton } from '../common/PlatformControls.tsx';

interface LoginScreenProps {
  needsAdminSetup: boolean;
  privacyNotice: string;
  onAuthenticated: (token: string, user: SafeUser, googleConnected?: boolean) => void;
}

export const LoginScreen: React.FC<LoginScreenProps> = ({
  needsAdminSetup,
  privacyNotice,
  onAuthenticated,
}) => {
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [error, setError] = useState('');
  const [popupHelp, setPopupHelp] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [googleLoading, setGoogleLoading] = useState(false);

  // Forgot Password modal state
  const [forgotOpen, setForgotOpen] = useState(false);
  const [forgotEmail, setForgotEmail] = useState('');
  const [forgotMessage, setForgotMessage] = useState('');
  const [forgotLoading, setForgotLoading] = useState(false);
  const [forgotError, setForgotError] = useState('');
  const [forgotSuccess, setForgotSuccess] = useState<string | null>(null);

  const openForgotModal = () => {
    setForgotEmail(email.trim());
    setForgotMessage('');
    setForgotError('');
    setForgotSuccess(null);
    setForgotOpen(true);
  };

  const handleForgotSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setForgotError('');
    setForgotLoading(true);
    try {
      const res = await api.forgotPasswordRequest({
        email: forgotEmail.trim(),
        message: forgotMessage.trim() || undefined,
      });
      setForgotSuccess(res.message);
    } catch (err) {
      setForgotError(err instanceof ApiError ? err.message : 'Unable to send password reset request.');
    } finally {
      setForgotLoading(false);
    }
  };

  const handleBootstrapSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setPopupHelp(null);
    if (password !== confirmPassword) {
      setError('Passwords do not match.');
      return;
    }
    setLoading(true);
    try {
      const res = await api.bootstrapAdmin({ name, email, password });
      onAuthenticated(res.token, res.user, false);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Unable to initialize administrator.');
    } finally {
      setLoading(false);
    }
  };

  const handleLoginSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setPopupHelp(null);
    setLoading(true);
    try {
      const res = await api.login({ email, password });
      onAuthenticated(res.token, res.user, false);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Unable to sign in.');
    } finally {
      setLoading(false);
    }
  };

  const handleGoogleSignIn = async () => {
    setError('');
    setPopupHelp(null);
    setGoogleLoading(true);
    try {
      const gResult = await googleSignInBasic();
      if (!gResult) return;
      const res = await api.googleSession(gResult.accessToken);
      void syncFirebaseUserProfile(res.user.role);
      onAuthenticated(res.token, res.user, false);
    } catch (err) {
      const classified = classifyGoogleAuthError(err);
      if (classified.suggestNewTab) {
        setPopupHelp(classified.message);
      } else {
        setError(classified.message);
      }
    } finally {
      setGoogleLoading(false);
    }
  };

  return (
    <div className="min-h-screen bg-[#e6ebf0] grid lg:grid-cols-12">
      {/* Left architectural brand panel (Desktop) */}
      <aside className="hidden lg:flex lg:col-span-5 lg:sticky lg:top-0 lg:h-dvh bg-[#243242] text-slate-100 p-12 flex-col justify-between border-r border-slate-700">
        <div className="flex items-center gap-3">
          <div className="w-10 h-10 rounded-xl bg-teal-600 flex items-center justify-center text-white">
            <Table2 className="w-5 h-5" />
          </div>
          <span className="text-xl font-bold tracking-tight font-display">SheetDesk</span>
        </div>

        <div className="space-y-6 max-w-md">
          <h1 className="text-3xl font-bold tracking-tight leading-tight text-white">
            Live Google Sheets workspace with Follow-Up routines & audit security.
          </h1>
          <p className="text-sm text-slate-300 leading-relaxed">
            Edit linked Google Sheets with full spreadsheet formulas and live write-back sync, automate column-based follow-up reminders, and track date-wise User and Admin audit logs.
          </p>
          <div className="pt-4 border-t border-slate-700/80 space-y-3 text-sm text-slate-200">
            <div className="flex items-start gap-3">
              <ShieldCheck className="w-4 h-4 text-teal-400 mt-0.5 shrink-0" />
              <span>Encrypted passwords (scrypt) and mandatory first-login rotation</span>
            </div>
            <div className="flex items-start gap-3">
              <Bell className="w-4 h-4 text-teal-400 mt-0.5 shrink-0" />
              <span>Primary Sheet pinning with automated Follow-Up alerts</span>
            </div>
            <div className="flex items-start gap-3">
              <Database className="w-4 h-4 text-teal-400 mt-0.5 shrink-0" />
              <span>TiDB Cloud ready persistence with separate User & Admin date-wise logs</span>
            </div>
          </div>
        </div>

        <p className="text-xs text-slate-400 leading-relaxed max-w-md">{privacyNotice}</p>
      </aside>

      {/* Right form panel */}
      <main className="lg:col-span-7 flex flex-col justify-between p-5 sm:p-10 lg:p-16">
        <div className="flex items-center justify-between">
          <div className="flex lg:hidden items-center gap-2.5">
            <div className="w-9 h-9 rounded-lg bg-teal-700 flex items-center justify-center text-white">
              <Table2 className="w-5 h-5" />
            </div>
            <span className="text-lg font-bold tracking-tight text-slate-900 font-display">
              SheetDesk
            </span>
          </div>
          <div className="ml-auto">
            <PWAInstallButton compact />
          </div>
        </div>

        <motion.div
          initial={{ opacity: 0, y: 10 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.2, ease: [0.16, 1, 0.3, 1] }}
          className="w-full max-w-md mx-auto my-8 bg-[#f4f6f9] border border-slate-300 rounded-2xl p-6 sm:p-8 space-y-6 shadow-xs"
        >
          <div className="space-y-1.5">
            <h2 className="text-2xl font-bold tracking-tight text-slate-900">
              {needsAdminSetup ? 'Initialize Workspace Admin' : 'Sign in to SheetDesk'}
            </h2>
            <p className="text-sm text-slate-600">
              {needsAdminSetup
                ? 'Create the primary administrator account to secure this workspace.'
                : 'Use your managed credentials or connect securely with Google.'}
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

          {popupHelp && (
            <div
              role="status"
              className="rounded-lg border border-amber-300 bg-amber-50 px-4 py-3 text-sm text-amber-950 space-y-2.5"
            >
              <p className="leading-snug">{popupHelp}</p>
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => void handleGoogleSignIn()}
                  disabled={googleLoading}
                  className="inline-flex items-center justify-center min-h-[34px] px-3 rounded-md bg-amber-900 hover:bg-amber-950 text-white text-xs font-semibold transition-colors disabled:opacity-60"
                >
                  Try again
                </button>
                <a
                  href={typeof window !== 'undefined' ? window.location.href : '/'}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1.5 min-h-[34px] px-3 rounded-md border border-amber-400 bg-white hover:bg-amber-100/70 text-amber-950 text-xs font-semibold transition-colors"
                >
                  Open in new tab
                  <ExternalLink className="w-3.5 h-3.5 shrink-0" />
                </a>
              </div>
            </div>
          )}

          {needsAdminSetup ? (
            <form onSubmit={handleBootstrapSubmit} className="space-y-4">
              <div>
                <label htmlFor="admin-name" className="block text-sm font-medium text-slate-800 mb-1.5">
                  Administrator Name
                </label>
                <input
                  id="admin-name"
                  type="text"
                  required
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="Alex Rivera"
                  className="w-full min-h-[44px] px-3.5 py-2.5 rounded-lg bg-white border border-slate-300 text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-teal-600"
                />
              </div>

              <div>
                <label htmlFor="admin-email" className="block text-sm font-medium text-slate-800 mb-1.5">
                  Work Email
                </label>
                <input
                  id="admin-email"
                  type="email"
                  required
                  autoComplete="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="admin@company.com"
                  className="w-full min-h-[44px] px-3.5 py-2.5 rounded-lg bg-white border border-slate-300 text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-teal-600"
                />
              </div>

              <div>
                <label htmlFor="admin-password" className="block text-sm font-medium text-slate-800 mb-1.5">
                  Password
                </label>
                <div className="relative">
                  <input
                    id="admin-password"
                    type={showPassword ? 'text' : 'password'}
                    required
                    autoComplete="new-password"
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder="Min 8 chars, upper, lower, number & symbol"
                    className="w-full min-h-[44px] pl-3.5 pr-11 py-2.5 rounded-lg bg-white border border-slate-300 text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-teal-600"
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
                <label
                  htmlFor="admin-confirm-password"
                  className="block text-sm font-medium text-slate-800 mb-1.5"
                >
                  Confirm Password
                </label>
                <input
                  id="admin-confirm-password"
                  type={showPassword ? 'text' : 'password'}
                  required
                  autoComplete="new-password"
                  value={confirmPassword}
                  onChange={(e) => setConfirmPassword(e.target.value)}
                  placeholder="Re-enter password"
                  className="w-full min-h-[44px] px-3.5 py-2.5 rounded-lg bg-white border border-slate-300 text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-teal-600"
                />
              </div>

              <button
                type="submit"
                disabled={loading}
                className="w-full min-h-[44px] px-4 py-2.5 rounded-lg bg-teal-700 hover:bg-teal-800 text-white text-sm font-semibold transition-colors disabled:opacity-60"
              >
                {loading ? 'Creating Administrator...' : 'Create Administrator & Continue'}
              </button>
            </form>
          ) : (
            <form onSubmit={handleLoginSubmit} className="space-y-4">
              <div>
                <label htmlFor="login-email" className="block text-sm font-medium text-slate-800 mb-1.5">
                  Email Address
                </label>
                <input
                  id="login-email"
                  type="email"
                  required
                  autoComplete="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="you@company.com"
                  className="w-full min-h-[44px] px-3.5 py-2.5 rounded-lg bg-white border border-slate-300 text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-teal-600"
                />
              </div>

              <div>
                <div className="flex items-center justify-between mb-1.5">
                  <label htmlFor="login-password" className="block text-sm font-medium text-slate-800">
                    Password
                  </label>
                  <button
                    type="button"
                    onClick={openForgotModal}
                    className="text-xs font-semibold text-teal-800 hover:text-teal-900 hover:underline"
                  >
                    Forgot password?
                  </button>
                </div>
                <div className="relative">
                  <input
                    id="login-password"
                    type={showPassword ? 'text' : 'password'}
                    required
                    autoComplete="current-password"
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder="Enter your password"
                    className="w-full min-h-[44px] pl-3.5 pr-11 py-2.5 rounded-lg bg-white border border-slate-300 text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-teal-600"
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

              <button
                type="submit"
                disabled={loading}
                className="w-full min-h-[44px] px-4 py-2.5 rounded-lg bg-teal-700 hover:bg-teal-800 text-white text-sm font-semibold transition-colors disabled:opacity-60"
              >
                {loading ? 'Signing in...' : 'Sign In'}
              </button>
            </form>
          )}

          <div className="relative flex items-center py-1">
            <div className="flex-grow border-t border-slate-300" />
            <span className="mx-3 text-xs text-slate-500">or</span>
            <div className="flex-grow border-t border-slate-300" />
          </div>

          <GoogleSignInButton
            label={googleLoading ? 'Connecting Google...' : 'Sign in with Google'}
            disabled={googleLoading}
            onClick={handleGoogleSignIn}
            className="w-full"
          />

          <p className="flex items-center justify-center gap-1.5 text-[11px] text-slate-500 pt-1">
            <Lock className="w-3 h-3 shrink-0" />
            Secured login & encrypted credentials
          </p>
        </motion.div>

        <footer className="text-xs text-slate-600 text-center lg:text-left">
          Protected workspace · Sessions expire automatically on inactivity or revocation.
        </footer>
      </main>

      {/* Forgot Password Ticket Modal */}
      {forgotOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="forgot-password-title"
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/55 backdrop-blur-[2px] p-4"
        >
          <motion.div
            initial={{ opacity: 0, scale: 0.96, y: 10 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            transition={{ duration: 0.16, ease: [0.16, 1, 0.3, 1] }}
            className="w-full max-w-md bg-[#f4f6f9] border border-slate-300 rounded-2xl p-6 shadow-2xl space-y-5"
          >
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-start gap-3">
                <div className="w-10 h-10 rounded-xl bg-teal-50 border border-teal-300 text-teal-800 flex items-center justify-center shrink-0">
                  <Mail className="w-5 h-5" />
                </div>
                <div className="space-y-1">
                  <h2 id="forgot-password-title" className="text-lg font-bold text-slate-900">
                    Request Password Reset
                  </h2>
                  <p className="text-xs text-slate-600 leading-relaxed">
                    Enter your account email to send a password reset ticket to your workspace
                    administrator.
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setForgotOpen(false)}
                aria-label="Close modal"
                className="p-1.5 rounded-lg text-slate-500 hover:text-slate-900 hover:bg-slate-200"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {forgotSuccess ? (
              <div className="space-y-4">
                <div
                  role="status"
                  className="rounded-xl border border-emerald-300 bg-emerald-50 p-4 flex items-start gap-3 text-sm text-emerald-900"
                >
                  <CheckCircle2 className="w-5 h-5 text-emerald-700 shrink-0 mt-0.5" />
                  <p className="leading-relaxed">{forgotSuccess}</p>
                </div>
                <button
                  type="button"
                  onClick={() => setForgotOpen(false)}
                  className="w-full min-h-[42px] px-4 rounded-lg bg-teal-700 hover:bg-teal-800 text-white text-sm font-semibold transition-colors"
                >
                  Back to Sign In
                </button>
              </div>
            ) : (
              <form onSubmit={handleForgotSubmit} className="space-y-4">
                {forgotError && (
                  <div
                    role="alert"
                    className="rounded-lg border border-red-300 bg-red-50 px-3.5 py-2.5 text-sm text-red-800"
                  >
                    {forgotError}
                  </div>
                )}

                <div>
                  <label
                    htmlFor="forgot-email"
                    className="block text-sm font-medium text-slate-800 mb-1.5"
                  >
                    Email Address
                  </label>
                  <input
                    id="forgot-email"
                    type="email"
                    required
                    value={forgotEmail}
                    onChange={(e) => setForgotEmail(e.target.value)}
                    placeholder="you@company.com"
                    className="w-full min-h-[44px] px-3.5 py-2.5 rounded-lg bg-white border border-slate-300 text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-teal-600"
                  />
                </div>

                <div>
                  <label
                    htmlFor="forgot-note"
                    className="block text-sm font-medium text-slate-800 mb-1.5"
                  >
                    Message for Admin (optional)
                  </label>
                  <textarea
                    id="forgot-note"
                    rows={2}
                    value={forgotMessage}
                    onChange={(e) => setForgotMessage(e.target.value)}
                    placeholder="e.g., Forgot my password, please reset my login."
                    className="w-full px-3.5 py-2.5 rounded-lg bg-white border border-slate-300 text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-teal-600 resize-none"
                  />
                </div>

                <div className="flex items-center justify-end gap-2 pt-1">
                  <button
                    type="button"
                    onClick={() => setForgotOpen(false)}
                    className="min-h-[42px] px-4 rounded-lg border border-slate-300 bg-white text-sm font-semibold text-slate-700 hover:bg-slate-100"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    disabled={forgotLoading || !forgotEmail.trim()}
                    className="inline-flex items-center gap-2 min-h-[42px] px-4 rounded-lg bg-teal-700 hover:bg-teal-800 text-white text-sm font-semibold transition-colors disabled:opacity-60"
                  >
                    <Send className="w-4 h-4" />
                    {forgotLoading ? 'Sending Request...' : 'Send Request to Admin'}
                  </button>
                </div>
              </form>
            )}
          </motion.div>
        </div>
      )}
    </div>
  );
};
