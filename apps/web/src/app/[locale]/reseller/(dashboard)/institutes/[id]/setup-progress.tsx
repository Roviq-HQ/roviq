'use client';

import type { SetupStatus } from '@roviq/graphql/generated';
import { Alert, AlertDescription, AlertTitle, Progress } from '@roviq/ui';
import { testIds } from '@roviq/ui/testing/testid-registry';
import { CheckCircle2, CircleAlert, Loader2 } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useResellerSetupProgress } from '../use-institute-events';

const { resellerInstituteDetail } = testIds;

interface SetupProgressProps {
  instituteId: string;
  setupStatus: SetupStatus;
  /** Reads the institute again: its stored setup status changed. */
  onEnd: () => void;
}

/** Where the setup of a waiting institute stands, step by step while it runs. */
export function SetupProgress({ instituteId, setupStatus, onEnd }: SetupProgressProps) {
  const t = useTranslations('resellerInstitutes.setup');
  const event = useResellerSetupProgress(instituteId, (step) => {
    if (step.status === 'FAILED' || step.step === 'complete') onEnd();
  });

  if (setupStatus === 'COMPLETED') {
    return (
      <Alert data-testid={resellerInstituteDetail.setupProgress}>
        <CheckCircle2 />
        <AlertTitle>{t('completed')}</AlertTitle>
        <AlertDescription>{t('completedHint')}</AlertDescription>
      </Alert>
    );
  }
  if (setupStatus === 'FAILED' || event?.status === 'FAILED') {
    return (
      <Alert variant="destructive" data-testid={resellerInstituteDetail.setupProgress}>
        <CircleAlert />
        <AlertTitle>{t('failed')}</AlertTitle>
        <AlertDescription>{t('failedHint')}</AlertDescription>
      </Alert>
    );
  }

  const percent = event ? Math.round((event.completedSteps / event.totalSteps) * 100) : 0;
  const step = event?.step;
  return (
    <Alert data-testid={resellerInstituteDetail.setupProgress}>
      <Loader2 className="animate-spin" />
      <AlertTitle>{t('running')}</AlertTitle>
      <AlertDescription className="space-y-2">
        {event ? (
          <>
            <p aria-live="polite">
              {t('stepsDone', { done: event.completedSteps, total: event.totalSteps })}
              {step && t.has(`steps.${step}`) && `: ${t(`steps.${step}`)}`}
            </p>
            <Progress value={percent} aria-label={t('running')} />
          </>
        ) : (
          <p>{t('waiting')}</p>
        )}
      </AlertDescription>
    </Alert>
  );
}
