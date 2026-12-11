'use client';

import type { InstituteStatus, InstituteSuspensionSource } from '@roviq/common-types';
import { Button, Can } from '@roviq/ui';
import { testIds } from '@roviq/ui/testing/testid-registry';
import { Ban, Pause, Play } from 'lucide-react';
import Link from 'next/link';
import { useTranslations } from 'next-intl';

interface InstituteState {
  status: InstituteStatus;
  suspensionSource: InstituteSuspensionSource | null;
}

/** The reseller may lift only a suspension it set; the server refuses any other. */
function isOwnSuspension({ status, suspensionSource }: InstituteState): boolean {
  return status === 'SUSPENDED' && suspensionSource === 'RESELLER';
}

/** Suspend an active institute, or reactivate one the reseller itself suspended. */
export function StatusActions({
  onAction,
  ...state
}: InstituteState & { onAction: (action: 'suspend' | 'reactivate') => void }) {
  const ta = useTranslations('resellerInstitutes.actions');

  return (
    <div className="flex gap-2">
      {state.status === 'ACTIVE' && (
        <Can I="suspend" a="Institute">
          <Button variant="outline" size="sm" onClick={() => onAction('suspend')}>
            <Pause className="size-4" />
            {ta('suspend')}
          </Button>
        </Can>
      )}
      {(state.status === 'INACTIVE' || isOwnSuspension(state)) && (
        <Can I="activate" a="Institute">
          <Button
            variant="outline"
            size="sm"
            onClick={() => onAction('reactivate')}
            data-testid={testIds.resellerInstituteDetail.reactivateBtn}
          >
            <Play className="size-4" />
            {ta('reactivate')}
          </Button>
        </Can>
      )}
    </div>
  );
}

/**
 * Who holds a suspension the reseller cannot lift, and how it ends. A suspension with no
 * recorded source is shown as the platform's: only Campilot can lift it.
 */
export function SuspensionNotice(state: InstituteState) {
  const t = useTranslations('resellerInstitutes.detail');
  const ids = testIds.resellerInstituteDetail;
  if (state.status !== 'SUSPENDED' || isOwnSuspension(state)) return null;
  const byBilling = state.suspensionSource === 'BILLING';

  return (
    <div
      className="flex flex-col gap-3 rounded-lg border border-red-200 bg-red-50 p-4 text-sm text-red-900 sm:flex-row sm:items-start dark:border-red-900 dark:bg-red-950 dark:text-red-100"
      data-testid={ids.suspension}
    >
      <Ban className="size-5 shrink-0 text-red-600 dark:text-red-400" aria-hidden />
      <p className="min-w-0 flex-1">
        {byBilling ? t('suspendedByBilling') : t('suspendedByPlatform')}
      </p>
      {byBilling && (
        <Button asChild variant="outline" size="sm">
          <Link href="/billing/subscriptions" data-testid={ids.suspensionAssignPlan}>
            {t('suspendedAssignPlan')}
          </Link>
        </Button>
      )}
    </div>
  );
}
