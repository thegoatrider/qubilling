import React, { useEffect, useState } from 'react';
import { AlertCircle, ArrowLeft, CheckCircle2, Eye, EyeOff, Lock, Mail, UtensilsCrossed } from 'lucide-react';
import { useAuth } from '../store/authStore';
import { QUBILL_SIGNUP_URL } from '../lib/qubillApi';

type AuthViewMode = 'login' | 'forgot' | 'recovery';

export const LoginPage: React.FC<{ initialMode?: AuthViewMode }> = ({ initialMode = 'login' }) => {
  const {
    signIn,
    sendPasswordReset,
    updatePassword,
    isPasswordRecovery,
    authUrlError,
    clearAuthUrlError,
    cancelPasswordRecovery,
  } = useAuth();

  const [mode, setMode] = useState<AuthViewMode>(
    isPasswordRecovery ? 'recovery' : initialMode
  );
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [info, setInfo] = useState<string | null>(null);

  useEffect(() => {
    if (isPasswordRecovery) {
      setMode('recovery');
      setError(null);
      setInfo(null);
    }
  }, [isPasswordRecovery]);

  useEffect(() => {
    if (authUrlError) {
      setError(authUrlError);
      clearAuthUrlError();
    }
  }, [authUrlError, clearAuthUrlError]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setInfo(null);
    if (!email.trim() || !password) {
      setError('Please enter both your email and password.');
      return;
    }

    setSubmitting(true);
    const res = await signIn(email, password);
    setSubmitting(false);
    if (res.error) {
      setError(res.error);
    }
  };

  const handleSendResetEmail = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setInfo(null);
    if (!email.trim()) {
      setError('Please enter your account email address.');
      return;
    }
    setSubmitting(true);
    const res = await sendPasswordReset(email);
    setSubmitting(false);
    if (res.error) {
      setError(res.error);
    } else {
      setInfo(`Password reset link sent to ${email.trim()}. Check your inbox and spam folder.`);
    }
  };

  const handleUpdatePassword = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setInfo(null);
    if (newPassword.length < 6) {
      setError('New password must be at least 6 characters.');
      return;
    }
    if (newPassword !== confirmPassword) {
      setError('Passwords do not match.');
      return;
    }
    setSubmitting(true);
    const res = await updatePassword(newPassword);
    setSubmitting(false);
    if (res.error) {
      setError(res.error);
    } else {
      setNewPassword('');
      setConfirmPassword('');
      setMode('login');
      setInfo('Password updated successfully. You are now signed in.');
    }
  };

  const switchMode = (nextMode: AuthViewMode) => {
    setError(null);
    setInfo(null);
    setMode(nextMode);
  };

  return (
    <div className="flex min-h-screen items-center justify-center bg-[#F7F6F3] px-4 py-10">
      <div className="w-full max-w-md rounded-2xl border border-stone-200 bg-white p-6 shadow-sm sm:p-8">
        {/* Brand */}
        <div className="mb-6 text-center">
          <div className="mx-auto mb-3 flex h-12 w-12 items-center justify-center rounded-2xl bg-[#C2410C] text-white shadow-sm">
            <UtensilsCrossed className="h-6 w-6" />
          </div>
          <h1 className="text-xl font-extrabold tracking-tight text-zinc-900">
            {mode === 'forgot'
              ? 'Reset Password'
              : mode === 'recovery'
                ? 'Set New Password'
                : 'QUBilling POS'}
          </h1>
          <p className="mt-1 text-xs text-stone-500">
            {mode === 'forgot'
              ? 'Enter your account email and we will send you a password reset link'
              : mode === 'recovery'
                ? 'Choose a new password for your QUBilling account'
                : "Sign in with your account credentials to access your restaurant's billing, kitchen & reports"}
          </p>
        </div>

        {error && (
          <div className="mb-4 flex items-start gap-2 rounded-xl border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs font-medium text-red-800">
            <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-red-600" />
            <span>{error}</span>
          </div>
        )}

        {info && (
          <div className="mb-4 flex items-start gap-2 rounded-xl border border-emerald-200 bg-emerald-50 px-3.5 py-2.5 text-xs font-medium text-emerald-800">
            <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-600" />
            <span>{info}</span>
          </div>
        )}

        {mode === 'login' && (
          <form onSubmit={handleSubmit} className="space-y-4">
            <div>
              <label
                htmlFor="login-email"
                className="mb-1 block text-xs font-semibold text-stone-600"
              >
                Email Address
              </label>
              <div className="relative">
                <Mail className="pointer-events-none absolute top-1/2 left-3.5 h-4 w-4 -translate-y-1/2 text-stone-400" />
                <input
                  id="login-email"
                  type="email"
                  autoComplete="email"
                  required
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="you@restaurant.com"
                  className="h-11 w-full rounded-xl border border-stone-200 bg-stone-50/50 pr-3.5 pl-10 text-sm font-medium text-zinc-900 outline-none transition focus:border-[#C2410C] focus:bg-white"
                />
              </div>
            </div>

            <div>
              <div className="mb-1 flex items-center justify-between">
                <label
                  htmlFor="login-password"
                  className="text-xs font-semibold text-stone-600"
                >
                  Password
                </label>
                <button
                  type="button"
                  onClick={() => switchMode('forgot')}
                  disabled={submitting}
                  className="text-[11px] font-semibold text-[#C2410C] hover:underline disabled:opacity-50"
                >
                  Forgot password?
                </button>
              </div>
              <div className="relative">
                <Lock className="pointer-events-none absolute top-1/2 left-3.5 h-4 w-4 -translate-y-1/2 text-stone-400" />
                <input
                  id="login-password"
                  type={showPassword ? 'text' : 'password'}
                  autoComplete="current-password"
                  required
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="Enter your password"
                  className="h-11 w-full rounded-xl border border-stone-200 bg-stone-50/50 pr-10 pl-10 text-sm font-medium text-zinc-900 outline-none transition focus:border-[#C2410C] focus:bg-white"
                />
                <button
                  type="button"
                  onClick={() => setShowPassword((s) => !s)}
                  aria-label={showPassword ? 'Hide password' : 'Show password'}
                  className="absolute top-1/2 right-3 -translate-y-1/2 text-stone-400 hover:text-zinc-700"
                >
                  {showPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                </button>
              </div>
            </div>

            <button
              type="submit"
              disabled={submitting}
              className="mt-1 flex min-h-[46px] w-full items-center justify-center rounded-xl bg-[#C2410C] px-4 text-sm font-bold text-white shadow-xs transition hover:bg-[#9A3412] disabled:cursor-not-allowed disabled:opacity-60"
            >
              {submitting ? 'Signing in...' : 'Sign In to POS'}
            </button>
          </form>
        )}

        {mode === 'forgot' && (
          <form onSubmit={handleSendResetEmail} className="space-y-4">
            <div>
              <label
                htmlFor="reset-email"
                className="mb-1 block text-xs font-semibold text-stone-600"
              >
                Email Address
              </label>
              <div className="relative">
                <Mail className="pointer-events-none absolute top-1/2 left-3.5 h-4 w-4 -translate-y-1/2 text-stone-400" />
                <input
                  id="reset-email"
                  type="email"
                  autoComplete="email"
                  required
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="you@restaurant.com"
                  className="h-11 w-full rounded-xl border border-stone-200 bg-stone-50/50 pr-3.5 pl-10 text-sm font-medium text-zinc-900 outline-none transition focus:border-[#C2410C] focus:bg-white"
                />
              </div>
            </div>

            <button
              type="submit"
              disabled={submitting}
              className="mt-1 flex min-h-[46px] w-full items-center justify-center rounded-xl bg-[#C2410C] px-4 text-sm font-bold text-white shadow-xs transition hover:bg-[#9A3412] disabled:cursor-not-allowed disabled:opacity-60"
            >
              {submitting ? 'Sending reset link...' : 'Send Reset Link'}
            </button>

            <button
              type="button"
              onClick={() => switchMode('login')}
              disabled={submitting}
              className="flex min-h-[40px] w-full items-center justify-center gap-1.5 rounded-xl border border-stone-200 bg-white px-4 text-xs font-semibold text-stone-600 transition hover:bg-stone-50"
            >
              <ArrowLeft className="h-3.5 w-3.5" />
              <span>Back to Sign In</span>
            </button>
          </form>
        )}

        {mode === 'recovery' && (
          <form onSubmit={handleUpdatePassword} className="space-y-4">
            <div>
              <label
                htmlFor="new-password"
                className="mb-1 block text-xs font-semibold text-stone-600"
              >
                New Password
              </label>
              <div className="relative">
                <Lock className="pointer-events-none absolute top-1/2 left-3.5 h-4 w-4 -translate-y-1/2 text-stone-400" />
                <input
                  id="new-password"
                  type={showPassword ? 'text' : 'password'}
                  autoComplete="new-password"
                  required
                  minLength={6}
                  value={newPassword}
                  onChange={(e) => setNewPassword(e.target.value)}
                  placeholder="At least 6 characters"
                  className="h-11 w-full rounded-xl border border-stone-200 bg-stone-50/50 pr-10 pl-10 text-sm font-medium text-zinc-900 outline-none transition focus:border-[#C2410C] focus:bg-white"
                />
                <button
                  type="button"
                  onClick={() => setShowPassword((s) => !s)}
                  aria-label={showPassword ? 'Hide password' : 'Show password'}
                  className="absolute top-1/2 right-3 -translate-y-1/2 text-stone-400 hover:text-zinc-700"
                >
                  {showPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                </button>
              </div>
            </div>

            <div>
              <label
                htmlFor="confirm-password"
                className="mb-1 block text-xs font-semibold text-stone-600"
              >
                Confirm New Password
              </label>
              <div className="relative">
                <Lock className="pointer-events-none absolute top-1/2 left-3.5 h-4 w-4 -translate-y-1/2 text-stone-400" />
                <input
                  id="confirm-password"
                  type={showPassword ? 'text' : 'password'}
                  autoComplete="new-password"
                  required
                  minLength={6}
                  value={confirmPassword}
                  onChange={(e) => setConfirmPassword(e.target.value)}
                  placeholder="Re-enter new password"
                  className="h-11 w-full rounded-xl border border-stone-200 bg-stone-50/50 pr-3.5 pl-10 text-sm font-medium text-zinc-900 outline-none transition focus:border-[#C2410C] focus:bg-white"
                />
              </div>
            </div>

            <button
              type="submit"
              disabled={submitting}
              className="mt-1 flex min-h-[46px] w-full items-center justify-center rounded-xl bg-[#C2410C] px-4 text-sm font-bold text-white shadow-xs transition hover:bg-[#9A3412] disabled:cursor-not-allowed disabled:opacity-60"
            >
              {submitting ? 'Updating password...' : 'Update Password'}
            </button>

            <button
              type="button"
              onClick={() => {
                cancelPasswordRecovery();
                switchMode('login');
              }}
              disabled={submitting}
              className="flex min-h-[40px] w-full items-center justify-center gap-1.5 rounded-xl border border-stone-200 bg-white px-4 text-xs font-semibold text-stone-600 transition hover:bg-stone-50"
            >
              <ArrowLeft className="h-3.5 w-3.5" />
              <span>Cancel</span>
            </button>
          </form>
        )}

        <div className="mt-5 border-t border-stone-100 pt-4 text-center text-xs text-stone-500">
          Don&apos;t have a Qubill account yet?{' '}
          <a
            href={QUBILL_SIGNUP_URL}
            className="font-bold text-[#C2410C] hover:underline"
          >
            Create Account
          </a>
        </div>
      </div>
    </div>
  );
};
