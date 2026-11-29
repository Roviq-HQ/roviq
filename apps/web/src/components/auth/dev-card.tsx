'use client';

import { Card, CardContent } from '@roviq/ui';
import { useTranslations } from 'next-intl';
import type { ReactNode } from 'react';

/** The dashed box under a sign-in form that lists the seeded accounts. */
export function DevCard({ children }: { children: ReactNode }) {
  const t = useTranslations('auth');
  return (
    <Card className="border-dashed border-muted-foreground/40 bg-muted/30">
      <CardContent className="pt-4">
        <p className="mb-2 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
          {t('devCredentials')}
        </p>
        {children}
      </CardContent>
    </Card>
  );
}
