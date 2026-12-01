'use client';

import { useFormatDate } from '@roviq/i18n';
import { XCircle } from 'lucide-react';
import { useTranslations } from 'next-intl';
import type * as React from 'react';

/** Why and when the platform rejected the request for an institute. */
export function RejectionNotice({
  rejection,
  nextStep,
  action,
  testId,
}: {
  rejection: { reason: string; rejectedAt: string | Date };
  /** What the reader can do about it. */
  nextStep: string;
  action?: React.ReactNode;
  testId: string;
}) {
  const t = useTranslations('common.instituteRejection');
  const { format } = useFormatDate();

  return (
    <div
      className="flex flex-col gap-3 rounded-lg border border-red-200 bg-red-50 p-4 text-sm text-red-900 sm:flex-row sm:items-start dark:border-red-900 dark:bg-red-950 dark:text-red-100"
      data-testid={testId}
    >
      <XCircle className="size-5 shrink-0 text-red-600 dark:text-red-400" aria-hidden />
      <div className="min-w-0 flex-1 space-y-1">
        <p className="font-medium">
          {t('title', { date: format(new Date(rejection.rejectedAt), 'dd/MM/yyyy') })}
        </p>
        <p className="whitespace-pre-line break-words">
          {t('reason', { reason: rejection.reason })}
        </p>
        <p>{nextStep}</p>
      </div>
      {action}
    </div>
  );
}
