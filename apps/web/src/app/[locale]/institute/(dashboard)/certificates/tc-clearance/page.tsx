'use client';

import { useFormatDate, useI18nField } from '@roviq/i18n';
import {
  Button,
  Can,
  Card,
  CardContent,
  CardHeader,
  CardTitle,
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
  Skeleton,
  useAbility,
} from '@roviq/ui';
import { testIds } from '@roviq/ui/testing/testid-registry';
import { usePersonName } from '@web/hooks/use-person-name';
import { AlertCircle, ExternalLink, Inbox, ShieldOff } from 'lucide-react';
import Link from 'next/link';
import { useLocale, useTranslations } from 'next-intl';
import { TcClearances } from '../tc-clearances';
import { type TcClearanceRequestNode, useTcClearanceRequests } from '../use-certificates';

const { instituteTcClearanceDesk } = testIds;

/** The requests waiting on the departments the signed-in person decides for, oldest first. */
export default function TcClearanceDeskPage() {
  const t = useTranslations('certificates');
  const canDecide = useAbility().can('update', 'TcClearance');
  const { requests, loading, error, refetch } = useTcClearanceRequests({ skip: !canDecide });

  return (
    <div className="space-y-4">
      <div>
        <h1
          className="text-2xl font-bold tracking-tight"
          data-testid={instituteTcClearanceDesk.title}
        >
          {t('clearanceDesk.title')}
        </h1>
        <p className="text-sm text-muted-foreground">{t('clearanceDesk.description')}</p>
      </div>

      {!canDecide ? (
        <Empty className="py-12" data-testid={instituteTcClearanceDesk.accessDenied}>
          <EmptyHeader>
            <EmptyMedia variant="icon">
              <ShieldOff />
            </EmptyMedia>
            <EmptyTitle>{t('clearanceDesk.accessDenied')}</EmptyTitle>
            <EmptyDescription>{t('clearanceDesk.accessDeniedHint')}</EmptyDescription>
          </EmptyHeader>
        </Empty>
      ) : error && requests.length === 0 ? (
        <Empty className="py-12" data-testid={instituteTcClearanceDesk.loadError}>
          <EmptyHeader>
            <EmptyMedia variant="icon">
              <AlertCircle />
            </EmptyMedia>
            <EmptyTitle>{t('clearanceDesk.loadError')}</EmptyTitle>
            <EmptyDescription>{t('clearanceDesk.loadErrorHint')}</EmptyDescription>
          </EmptyHeader>
          <EmptyContent>
            <Button
              variant="outline"
              onClick={() => void refetch()}
              title={t('clearanceDesk.retry')}
              data-testid={instituteTcClearanceDesk.retryBtn}
            >
              {t('clearanceDesk.retry')}
            </Button>
          </EmptyContent>
        </Empty>
      ) : loading && requests.length === 0 ? (
        <div className="space-y-3" aria-busy data-testid={instituteTcClearanceDesk.loading}>
          <Skeleton className="h-32 w-full" />
          <Skeleton className="h-32 w-full" />
        </div>
      ) : requests.length === 0 ? (
        <Empty className="py-12" data-testid={instituteTcClearanceDesk.empty}>
          <EmptyHeader>
            <EmptyMedia variant="icon">
              <Inbox />
            </EmptyMedia>
            <EmptyTitle>{t('clearanceDesk.empty')}</EmptyTitle>
            <EmptyDescription>{t('clearanceDesk.emptyHint')}</EmptyDescription>
          </EmptyHeader>
        </Empty>
      ) : (
        <div className="space-y-3">
          {requests.map((request) => (
            <ClearanceRequestCard key={request.id} request={request} />
          ))}
        </div>
      )}
    </div>
  );
}

function ClearanceRequestCard({ request }: { request: TcClearanceRequestNode }) {
  const t = useTranslations('certificates');
  const locale = useLocale();
  const { format } = useFormatDate();
  const resolveI18n = useI18nField();
  const personName = usePersonName();
  const className = [resolveI18n(request.standardName), resolveI18n(request.sectionName)]
    .filter(Boolean)
    .join(' – ');

  return (
    <Card data-testid={instituteTcClearanceDesk.request(request.id)}>
      <CardHeader className="flex flex-row flex-wrap items-start justify-between gap-3">
        <div className="space-y-1">
          <CardTitle className="text-base">
            {personName(request.studentFirstName, request.studentLastName)}
          </CardTitle>
          <p className="text-sm text-muted-foreground">
            {[
              t('clearanceDesk.admissionNumber', { number: request.admissionNumber }),
              className,
              t('clearanceDesk.requestedOn', {
                date: format(new Date(request.requestedAt), 'dd/MM/yyyy'),
              }),
            ]
              .filter(Boolean)
              .join(' · ')}
          </p>
          <p className="text-sm">
            <span className="font-medium">{t('tc.reasonLabel')}: </span>
            <span className="text-muted-foreground">{request.reason}</span>
          </p>
        </div>
        <Can I="read" a="TC">
          <Button asChild variant="ghost" size="sm" title={t('clearanceDesk.openTc')}>
            <Link
              href={`/${locale}/certificates/tc/${request.id}`}
              data-testid={instituteTcClearanceDesk.openTcLink(request.id)}
            >
              {t('clearanceDesk.openTc')}
              <ExternalLink className="size-3" />
            </Link>
          </Button>
        </Can>
      </CardHeader>
      <CardContent>
        <TcClearances
          tcId={request.id}
          status="CLEARANCE_PENDING"
          clearances={request.clearances}
        />
      </CardContent>
    </Card>
  );
}
