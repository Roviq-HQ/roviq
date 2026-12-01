'use client';

import { Button, Card, CardContent } from '@roviq/ui';
import { testIds } from '@roviq/ui/testing/testid-registry';
import { useTranslations } from 'next-intl';

/** A tab whose data did not load: what happened, and the way to load it again. */
export function TabProblem({ text, onRetry }: { text: string; onRetry: () => void }) {
  const t = useTranslations('resellerInstitutes.detail');
  return (
    <Card>
      <CardContent
        role="alert"
        className="flex flex-col items-center gap-3 py-8 text-center text-sm"
        data-testid={testIds.resellerInstituteDetail.tabProblem}
      >
        <p>{text}</p>
        <Button
          type="button"
          variant="outline"
          size="sm"
          title={t('retry')}
          onClick={onRetry}
          data-testid={testIds.resellerInstituteDetail.tabRetryBtn}
        >
          {t('retry')}
        </Button>
      </CardContent>
    </Card>
  );
}
