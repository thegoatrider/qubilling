import React from 'react';
import { Lock, MessageCircle, RefreshCw } from 'lucide-react';
import { WHATSAPP_RENEW_URL, type SubscriptionLockReason } from '../lib/subscriptionService';

interface SubscriptionLockScreenProps {
  reason: SubscriptionLockReason;
  planName?: string | null;
  expiresAt?: string | null;
  checking: boolean;
  onRetry: () => void;
}

const MESSAGES: Record<Exclude<SubscriptionLockReason, 'active'>, { title: string; body: string }> = {
  expired: {
    title: 'Subscription Expired',
    body: 'Your QuBilling subscription has expired. Renew your plan to continue billing. All local bills and restaurant data remain safely stored on this device.',
  },
  none: {
    title: 'No Active Subscription',
    body: 'No active QuBilling subscription was found for this account. Activate a plan to continue billing. Your local bills and data are preserved.',
  },
  offline_limit_exceeded: {
    title: 'Online Verification Required',
    body: 'This device has been offline for more than 5 days since the last subscription check. Connect to the internet and tap Check Again to continue.',
  },
  clock_tamper: {
    title: 'Device Clock Verification Required',
    body: 'Your device clock appears earlier than the last verified server time. Please correct your date/time and connect to the internet to verify your subscription.',
  },
  unverified: {
    title: 'Subscription Check Required',
    body: 'Please connect to the internet so QuBilling can verify your subscription status before continuing.',
  },
};

export const SubscriptionLockScreen: React.FC<SubscriptionLockScreenProps> = ({
  reason,
  planName,
  expiresAt,
  checking,
  onRetry,
}) => {
  const copy = MESSAGES[reason === 'active' ? 'expired' : reason];
  const formattedExpiry = expiresAt
    ? new Date(expiresAt).toLocaleDateString(undefined, {
        day: 'numeric',
        month: 'short',
        year: 'numeric',
      })
    : null;

  return (
    <div className="flex min-h-[calc(100vh-80px)] items-center justify-center bg-[#F7F6F3] px-4 py-10">
      <div className="w-full max-w-md rounded-3xl border border-stone-200 bg-white p-7 text-center shadow-sm sm:p-8">
        <div className="mx-auto mb-4 flex h-14 w-14 items-center justify-center rounded-2xl bg-red-50 text-red-600 ring-1 ring-red-200">
          <Lock className="h-7 w-7" />
        </div>

        <h1 className="text-xl font-extrabold tracking-tight text-zinc-900">{copy.title}</h1>
        <p className="mt-2.5 text-sm leading-relaxed text-stone-600">{copy.body}</p>

        {(planName || formattedExpiry) && (
          <div className="mt-4 inline-flex flex-wrap items-center justify-center gap-x-3 gap-y-1 rounded-xl border border-stone-200 bg-stone-50 px-3.5 py-2 text-xs text-stone-600">
            {planName && (
              <span>
                Plan: <strong className="text-zinc-900">{planName}</strong>
              </span>
            )}
            {formattedExpiry && (
              <span>
                Expires: <strong className="text-zinc-900">{formattedExpiry}</strong>
              </span>
            )}
          </div>
        )}

        <div className="mt-6 flex flex-col gap-3 sm:flex-row sm:justify-center">
          <a
            href={WHATSAPP_RENEW_URL}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex min-h-[46px] items-center justify-center gap-2 rounded-xl bg-[#16A34A] px-5 py-2.5 text-sm font-bold text-white shadow-sm transition hover:bg-[#15803D]"
          >
            <MessageCircle className="h-4 w-4" />
            <span>{reason === 'none' ? 'Activate on WhatsApp' : 'Renew on WhatsApp'}</span>
          </a>

          <button
            type="button"
            disabled={checking}
            onClick={onRetry}
            className="inline-flex min-h-[46px] items-center justify-center gap-2 rounded-xl border border-stone-200 bg-stone-50 px-4 py-2.5 text-sm font-semibold text-zinc-800 transition hover:bg-stone-100 disabled:cursor-not-allowed disabled:opacity-60"
          >
            <RefreshCw className={`h-4 w-4 ${checking ? 'animate-spin' : ''}`} />
            <span>{checking ? 'Checking...' : 'Check Again'}</span>
          </button>
        </div>
      </div>
    </div>
  );
};
