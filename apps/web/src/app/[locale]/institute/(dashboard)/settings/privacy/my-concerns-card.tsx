'use client';

import { useAuth } from '@roviq/auth';
import { GRIEVANCE_OPEN_LIMIT } from '@roviq/common-types';
import { useQuery } from '@roviq/graphql';
import {
  Button,
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
  Skeleton,
} from '@roviq/ui';
import { testIds } from '@roviq/ui/testing/testid-registry';
import { MessageSquarePlus, RefreshCw } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { ConcernStatus, ConcernText, useConcernFormat } from './concern-parts';
import { MY_GRIEVANCES, type MyConcern } from './privacy-concern-queries';
import type { MyGrievancesQuery } from './privacy-concern-queries.generated';
import { RaiseConcernForm } from './raise-concern-form';

const { institutePrivacy } = testIds;

/** The concerns the signed-in member raised, and the form to raise one. */
export function MyConcernsCard() {
  const t = useTranslations('privacyConcerns');
  // The server refuses concerns in an impersonation session.
  const { isImpersonated } = useAuth();
  const [raising, setRaising] = useState(false);
  const { data, loading, refetch } = useQuery<MyGrievancesQuery>(MY_GRIEVANCES, {
    skip: isImpersonated,
    fetchPolicy: 'cache-and-network',
  });
  const concerns = data?.myGrievances ?? [];
  const unanswered = concerns.filter((concern) => concern.status !== 'RESOLVED').length;
  const atLimit = unanswered >= GRIEVANCE_OPEN_LIMIT;

  return (
    <Card data-testid={institutePrivacy.myConcerns}>
      <CardHeader>
        <CardTitle>{t('mine.title')}</CardTitle>
        <CardDescription>{t('mine.description')}</CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        {isImpersonated ? (
          <p className="text-sm" data-testid={institutePrivacy.myConcernsImpersonated}>
            {t('mine.impersonated')}
          </p>
        ) : !data && loading ? (
          <Skeleton className="h-24 w-full" />
        ) : !data ? (
          <div className="space-y-2" data-testid={institutePrivacy.myConcernsError}>
            <p className="text-sm">{t('mine.loadError')}</p>
            <Button variant="outline" size="sm" title={t('retry')} onClick={() => void refetch()}>
              <RefreshCw className="me-2 size-4" aria-hidden="true" />
              {t('retry')}
            </Button>
          </div>
        ) : (
          <>
            {raising ? (
              <RaiseConcernForm onClose={() => setRaising(false)} />
            ) : atLimit ? (
              <p className="text-sm" data-testid={institutePrivacy.concernLimit}>
                {t('mine.limit', { count: GRIEVANCE_OPEN_LIMIT })}
              </p>
            ) : (
              <Button
                title={t('mine.raise')}
                onClick={() => setRaising(true)}
                data-testid={institutePrivacy.raiseBtn}
              >
                <MessageSquarePlus className="me-2 size-4" aria-hidden="true" />
                {t('mine.raise')}
              </Button>
            )}
            {concerns.length === 0 ? (
              <p className="text-sm text-muted-foreground" data-testid={institutePrivacy.myEmpty}>
                {t('mine.empty')}
              </p>
            ) : (
              <ul className="space-y-3">
                {concerns.map((concern) => (
                  <MyConcernItem key={concern.id} concern={concern} />
                ))}
              </ul>
            )}
          </>
        )}
      </CardContent>
    </Card>
  );
}

function MyConcernItem({ concern }: { concern: MyConcern }) {
  const t = useTranslations('privacyConcerns');
  const { day, person } = useConcernFormat();
  return (
    <li
      className="space-y-2 rounded-md border p-4"
      data-testid={institutePrivacy.myConcern(concern.id)}
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="font-medium">
          {concern.grievanceNumber} · {t(`categories.${concern.category}`)}
        </span>
        <ConcernStatus status={concern.status} overdue={concern.overdue} />
      </div>
      <p className="text-xs text-muted-foreground">
        {t('raisedOn', { date: day(concern.raisedAt) })}
        {concern.student && ` · ${t('about', { name: person(concern.student) })}`}
        {concern.studentNoLongerLinked && ` · ${t('aboutUnlinked')}`}
        {concern.status !== 'RESOLVED' && ` · ${t('answerBy', { date: day(concern.dueAt) })}`}
      </p>
      <ConcernText>{concern.description}</ConcernText>
      {concern.response && concern.resolvedAt && (
        <div className="space-y-1 rounded-md bg-muted p-3">
          <p className="text-xs font-semibold">
            {t('answerOn', { date: day(concern.resolvedAt) })}
          </p>
          <ConcernText>{concern.response}</ConcernText>
        </div>
      )}
    </li>
  );
}
