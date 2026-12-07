import React from 'react';
import { Link } from 'react-router-dom';
import { BarChart3, CreditCard, ExternalLink, Lock, RefreshCw } from 'lucide-react';
import { useAuth } from '../store/authStore';
import { QUBILL_BILLING_URL } from '../lib/qubillApi';

export const PaywallScreen: React.FC = () => {
  const { activeOrg, rolePermissions, refreshBootstrap, bootstrapLoading } = useAuth();

  const license = activeOrg?.license ?? null;
  const subscription = activeOrg?.subscription ?? null;
  const trialNotClaimed = subscription?.trial_claimed === false;
  const paymentUrl = license?.payment_url || QUBILL_BILLING_URL;
  const allowDataExport = license?.allow_data_export !== false;

  const title = trialNotClaimed ? 'Start Your 45-Day Free Trial' : '45-Day Free Trial Ended';
  const description = trialNotClaimed
    ? 'Claim your 45-day free trial or choose a plan on Qubill to start billing.'
    : 'Your 45-day free trial is up — payment is required to continue using Qubilling.';

  return (
    <div className="mx-auto flex min-h-[calc(100vh-120px)] max-w-xl items-center justify-center px-4 py-10">
      <div className="w-full rounded-3xl border border-stone-200 bg-white p-7 text-center shadow-sm sm:p-9">
        <div className="mx-auto mb-4 flex h-14 w-14 items-center justify-center rounded-2xl bg-red-50 text-red-600 ring-1 ring-red-200">
          <Lock className="h-7 w-7" />
        </div>

        <h1 className="text-xl font-extrabold tracking-tight text-zinc-900 sm:text-2xl">
          {title}
        </h1>

        <p className="mx-auto mt-2.5 max-w-md text-sm leading-relaxed text-stone-600">
          {description}
        </p>

        {activeOrg?.name && (
          <p className="mt-3 text-xs font-semibold text-stone-500">
            Organization: <span className="text-zinc-800">{activeOrg.name}</span>
          </p>
        )}

        <div className="mt-6 flex flex-col items-center justify-center gap-3 sm:flex-row">
          <a
            href={paymentUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex min-h-[46px] w-full items-center justify-center gap-2 rounded-xl bg-[#C2410C] px-5 py-2.5 text-sm font-bold text-white shadow-sm transition hover:bg-[#9A3412] sm:w-auto"
          >
            <CreditCard className="h-4 w-4" />
            <span>{trialNotClaimed ? 'Claim Free Trial / Choose Plan' : 'Choose a Plan on Qubill'}</span>
            <ExternalLink className="h-4 w-4" />
          </a>

          <button
            type="button"
            disabled={bootstrapLoading}
            onClick={() => void refreshBootstrap()}
            className="inline-flex min-h-[46px] w-full items-center justify-center gap-2 rounded-xl border border-stone-200 bg-stone-50 px-4 py-2.5 text-sm font-semibold text-zinc-800 transition hover:bg-stone-100 disabled:cursor-not-allowed disabled:opacity-60 sm:w-auto"
          >
            <RefreshCw className={`h-4 w-4 ${bootstrapLoading ? 'animate-spin' : ''}`} />
            <span>{bootstrapLoading ? 'Checking...' : 'Refresh Status'}</span>
          </button>
        </div>

        {allowDataExport && rolePermissions.canAccessReports && (
          <div className="mt-6 border-t border-stone-100 pt-5">
            <p className="mb-2.5 text-xs text-stone-500">
              Your historical order records and GST data remain available for export.
            </p>
            <Link
              to="/reports"
              className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl border border-stone-200 bg-white px-4 py-2 text-xs font-bold text-zinc-800 transition hover:border-stone-300 hover:bg-stone-50"
            >
              <BarChart3 className="h-4 w-4 text-[#C2410C]" />
              <span>View &amp; Export Historical GST Data</span>
            </Link>
          </div>
        )}
      </div>
    </div>
  );
};
