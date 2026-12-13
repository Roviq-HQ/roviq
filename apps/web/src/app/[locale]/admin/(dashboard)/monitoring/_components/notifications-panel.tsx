'use client';

import { useQuery } from '@roviq/graphql';
import type { MessagingSenderStatus } from '@roviq/graphql/generated';
import { useFormatDate, useFormatNumber } from '@roviq/i18n';
import {
  Badge,
  Button,
  Can,
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
  cn,
  Skeleton,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@roviq/ui';
import { testIds } from '@roviq/ui/testing/testid-registry';
import { AlertTriangle, CheckCircle2, Pause, Pencil, Plus } from 'lucide-react';
import { useTranslations } from 'next-intl';
import * as React from 'react';
import {
  AdminMonitoringSendersDocument,
  type AdminMonitoringSendersQuery,
  AdminNotificationHealthDocument,
  type AdminNotificationHealthQuery,
} from '../_lib/notification-health.graphql.generated';
import { RegisterSenderDialog } from './register-sender-dialog';
import { SectionError } from './section-error';
import { SenderRateDialog, type SenderRateTarget } from './sender-rate-dialog';
import { SenderTemplates } from './sender-templates';

const { adminMonitoring: ids } = testIds;

export const NOTIFICATION_HEALTH_POLL_MS = 60_000;

type Health = AdminNotificationHealthQuery['adminNotificationHealth'];

export function NotificationsPanel() {
  const t = useTranslations('adminMonitoring.notifications');
  const { data, error, refetch } = useQuery(AdminNotificationHealthDocument, {
    pollInterval: NOTIFICATION_HEALTH_POLL_MS,
  });
  const health = data?.adminNotificationHealth;

  return (
    <Card id="notification-delivery" className="scroll-mt-20" data-testid={ids.notificationsPanel}>
      <CardHeader>
        <CardTitle>{t('heading')}</CardTitle>
        <CardDescription>{t('description')}</CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-4">
        {error && !health ? (
          <SectionError
            error={error}
            onRetry={() => void refetch()}
            testId={ids.notificationsError}
            retryTestId={ids.notificationsRetryBtn}
          />
        ) : !health ? (
          <div className="flex flex-col gap-2" aria-busy="true">
            <Skeleton className="h-8 w-full" />
            <Skeleton className="h-8 w-full" />
            <Skeleton className="h-8 w-full" />
            <Skeleton className="h-8 w-full" />
          </div>
        ) : (
          <ChannelTable health={health} />
        )}
        <Can I="read" a="MessagingSender">
          <SendersList />
        </Can>
      </CardContent>
    </Card>
  );
}

function ChannelTable({ health }: { health: Health }) {
  const t = useTranslations('adminMonitoring.notifications');
  const { format } = useFormatNumber();
  const canary = new Map(health.canary.map((c) => [c.channel, c.lastSuccessAt]));
  const checkedAt = new Date(health.checkedAt).getTime();
  // The same rule as the `notification_canary_missing` alert: late only after runs that were due.
  const expectedSince =
    health.canaryExpectedSince === null ? null : new Date(health.canaryExpectedSince).getTime();

  return (
    <div className="flex flex-col gap-2">
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead>{t('channel')}</TableHead>
            <TableHead className="text-end">{t('sent24h')}</TableHead>
            <TableHead className="text-end">{t('failed24h')}</TableHead>
            <TableHead>{t('canary')}</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {health.channels.map((row) => (
            <TableRow key={row.channel} data-testid={ids.notificationsChannel(row.channel)}>
              <TableCell className="font-medium">{t(`channels.${row.channel}`)}</TableCell>
              <TableCell className="text-end tabular-nums">{format(row.sent24h)}</TableCell>
              <TableCell
                className={cn(
                  'text-end tabular-nums',
                  row.failed24h ? 'font-semibold text-destructive' : undefined,
                )}
              >
                {format(row.failed24h)}
              </TableCell>
              <TableCell>
                <CanaryCell
                  lastSuccessAt={canary.get(row.channel) ?? null}
                  checkedAt={checkedAt}
                  expectedSince={expectedSince}
                />
              </TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </div>
  );
}

function CanaryCell({
  lastSuccessAt,
  checkedAt,
  expectedSince,
}: {
  lastSuccessAt: string | null;
  checkedAt: number;
  expectedSince: number | null;
}) {
  const t = useTranslations('adminMonitoring.notifications');
  const { formatDistance } = useFormatDate();
  if (lastSuccessAt === null) {
    return <span className="text-sm text-muted-foreground">{t('canaryNever')}</span>;
  }
  const at = new Date(lastSuccessAt);
  const late = expectedSince !== null && at.getTime() < expectedSince;
  const ago = formatDistance(at, Math.max(checkedAt, at.getTime()));
  return (
    <time
      dateTime={lastSuccessAt}
      className={cn(
        'flex items-center gap-1.5 text-sm',
        late ? 'font-semibold text-destructive' : 'text-muted-foreground',
      )}
    >
      {late ? (
        <AlertTriangle className="size-4 shrink-0" aria-hidden="true" />
      ) : (
        <CheckCircle2 className="size-4 shrink-0 text-emerald-600" aria-hidden="true" />
      )}
      {late ? t('canaryLate', { time: ago }) : t('canaryOk', { time: ago })}
    </time>
  );
}

const SENDER_STATUS: Record<MessagingSenderStatus, string> = {
  ACTIVE: 'bg-emerald-500/10 text-emerald-700 dark:text-emerald-400',
  PAUSED: 'bg-amber-500/10 text-amber-700 dark:text-amber-400',
  BLOCKED: 'bg-destructive/10 text-destructive',
};

function SendersList() {
  const t = useTranslations('adminMonitoring.notifications');
  const [editing, setEditing] = React.useState<SenderRateTarget | null>(null);
  const [registering, setRegistering] = React.useState(false);
  const [openTemplates, setOpenTemplates] = React.useState<ReadonlySet<string>>(new Set());
  const toggleTemplates = (id: string) =>
    setOpenTemplates((open) => {
      const next = new Set(open);
      if (!next.delete(id)) next.add(id);
      return next;
    });
  const { data, error, refetch } = useQuery(AdminMonitoringSendersDocument, {
    pollInterval: NOTIFICATION_HEALTH_POLL_MS,
  });
  const senders = data?.adminMessagingSenders;

  return (
    <section className="flex flex-col gap-2" aria-labelledby="notification-senders-heading">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 id="notification-senders-heading" className="text-sm font-semibold">
          {t('sendersHeading')}
        </h3>
        <Can I="create" a="MessagingSender">
          <Button
            type="button"
            variant="outline"
            size="sm"
            title={t('register.openTitle')}
            onClick={() => setRegistering(true)}
            data-testid={ids.registerSenderOpen}
          >
            <Plus aria-hidden="true" />
            {t('register.open')}
          </Button>
        </Can>
      </div>
      {error && !senders ? (
        <SectionError
          error={error}
          onRetry={() => void refetch()}
          testId={ids.notificationsSendersError}
          retryTestId={ids.notificationsRetryBtn}
        />
      ) : !senders ? (
        <Skeleton className="h-8 w-full" aria-busy="true" />
      ) : senders.length === 0 ? (
        <p className="text-sm text-muted-foreground" data-testid={ids.notificationsSendersEmpty}>
          {t('sendersEmpty')}
        </p>
      ) : (
        <ul className="flex flex-col divide-y">
          {senders.map((sender) => (
            <SenderRow
              key={sender.id}
              sender={sender}
              onEditRate={() => setEditing(sender)}
              templatesOpen={openTemplates.has(sender.id)}
              onToggleTemplates={() => toggleTemplates(sender.id)}
            />
          ))}
        </ul>
      )}
      {editing ? <SenderRateDialog sender={editing} open onClose={() => setEditing(null)} /> : null}
      {registering ? <RegisterSenderDialog onClose={() => setRegistering(false)} /> : null}
    </section>
  );
}

type Sender = NonNullable<AdminMonitoringSendersQuery['adminMessagingSenders']>[number];

/** One WhatsApp sender: number, owner, rate, status and, on demand, its templates. */
function SenderRow({
  sender,
  onEditRate,
  templatesOpen,
  onToggleTemplates,
}: {
  sender: Sender;
  onEditRate: () => void;
  templatesOpen: boolean;
  onToggleTemplates: () => void;
}) {
  const t = useTranslations('adminMonitoring.notifications');
  return (
    <li
      className="flex flex-wrap items-center gap-2 py-2 first:pt-0 last:pb-0"
      data-testid={ids.notificationsSender(sender.id)}
    >
      <span className="font-mono text-sm">{sender.displayNumber}</span>
      <span className="text-xs text-muted-foreground">
        {sender.tenantId === null ? t('senderPlatform') : t('senderInstitute')}
      </span>
      <span
        className="ms-auto text-xs text-muted-foreground tabular-nums"
        data-testid={ids.notificationsSenderRate(sender.id)}
      >
        {t('senderRate', { rate: sender.messagesPerSecond })}
      </span>
      <Can I="update" a="MessagingSender">
        <Button
          type="button"
          variant="ghost"
          size="icon"
          className="size-8"
          title={t('senderRateEdit')}
          aria-label={t('senderRateEdit')}
          onClick={onEditRate}
          data-testid={ids.notificationsSenderRateEdit(sender.id)}
        >
          <Pencil aria-hidden="true" />
        </Button>
      </Can>
      <Badge className={SENDER_STATUS[sender.status]}>
        {sender.status === 'BLOCKED' ? (
          <AlertTriangle aria-hidden="true" />
        ) : sender.status === 'PAUSED' ? (
          <Pause aria-hidden="true" />
        ) : (
          <CheckCircle2 aria-hidden="true" />
        )}
        {t(`senderStatus.${sender.status}`)}
      </Badge>
      <SenderReports sender={sender} />
      {sender.status === 'ACTIVE' ? null : (
        <p className="basis-full text-xs text-muted-foreground">
          {t(`senderStatusHint.${sender.status}`)}
        </p>
      )}
      <Button
        type="button"
        variant="ghost"
        size="sm"
        aria-expanded={templatesOpen}
        onClick={onToggleTemplates}
        data-testid={ids.senderTemplatesToggle(sender.id)}
      >
        {t('templates.toggle')}
      </Button>
      {templatesOpen ? (
        <div className="basis-full">
          <SenderTemplates senderId={sender.id} hasAccount={sender.providerAccountId !== null} />
        </div>
      ) : null}
    </li>
  );
}

const LOW_QUALITY: ReadonlySet<string> = new Set(['FLAGGED', 'LOW', 'RED']);
const KNOWN_QUALITY = ['FLAGGED', 'GREEN', 'YELLOW', 'RED', 'HIGH', 'MEDIUM', 'LOW'] as const;
/** The template categories a delivery check is sent in; anything else is shown as free text. */
const CHECK_CATEGORIES = ['UTILITY', 'AUTHENTICATION', 'MARKETING'] as const;

/** What the provider reports: the limit beside the configured cap, the quality, the last event. */
function SenderReports({ sender }: { sender: Sender }) {
  const t = useTranslations('adminMonitoring.notifications.senderReports');
  const { format } = useFormatNumber();
  const { formatDistance } = useFormatDate();
  const { dailyCap, providerDailyLimit: limit, qualityRating, latestAccountEvent: event } = sender;
  const { unconfirmedLast24h, lastFailureCode, lastFailureAt, canaryChecks } =
    sender.deliveryHealth;
  const lowered = limit !== null && limit !== undefined && limit < dailyCap;
  const quality = KNOWN_QUALITY.find((known) => known === qualityRating);

  return (
    <div className="flex basis-full flex-wrap items-center gap-x-4 gap-y-1 text-xs text-muted-foreground">
      <span
        className={cn('flex items-center gap-1', lowered && 'font-semibold text-destructive')}
        data-testid={ids.notificationsSenderLimits(sender.id)}
      >
        {lowered ? <AlertTriangle className="size-3.5" aria-hidden="true" /> : null}
        {t('cap', { cap: format(dailyCap) })}
        {' · '}
        {limit == null
          ? t('limitNone')
          : t(lowered ? 'limitLower' : 'limit', { limit: format(limit) })}
      </span>
      {qualityRating ? (
        <span
          className={cn(
            'flex items-center gap-1',
            LOW_QUALITY.has(qualityRating) && 'font-semibold text-destructive',
          )}
          data-testid={ids.notificationsSenderQuality(sender.id)}
        >
          {LOW_QUALITY.has(qualityRating) ? (
            <AlertTriangle className="size-3.5" aria-hidden="true" />
          ) : null}
          {t('quality', { quality: quality ? t(`qualityValue.${quality}`) : qualityRating })}
        </span>
      ) : null}
      {event ? (
        <span
          className={cn(event.alert && event.alert !== 'LIFTED' && 'text-foreground')}
          data-testid={ids.notificationsSenderEvent(sender.id)}
        >
          {t(`event.${event.alert ?? 'KEPT'}`)} <span className="font-mono">{event.kind}</span>{' '}
          <time dateTime={event.receivedAt}>
            {formatDistance(new Date(event.receivedAt), new Date())}
          </time>
        </span>
      ) : null}
      {canaryChecks.map((check) => {
        const category = CHECK_CATEGORIES.find((known) => known === check.category) ?? 'none';
        const bad = check.state === 'FAILED' || check.state === 'UNCONFIRMED';
        return (
          <span
            key={category}
            className={cn('flex items-center gap-1', bad && 'font-semibold text-destructive')}
            data-testid={ids.notificationsSenderCheck(sender.id, category)}
          >
            {bad ? <AlertTriangle className="size-3.5" aria-hidden="true" /> : null}
            {t('check', { category: t(`checkCategory.${category}`) })}{' '}
            {t(`checkState.${check.state}`)}
            {check.failureCode ? <span className="font-mono">{check.failureCode}</span> : null}{' '}
            <time dateTime={check.sentAt}>
              {formatDistance(new Date(check.sentAt), new Date())}
            </time>
          </span>
        );
      })}
      {lastFailureCode && lastFailureAt ? (
        <span data-testid={ids.notificationsSenderFailure(sender.id)}>
          {t('failure')} <span className="font-mono">{lastFailureCode}</span>{' '}
          <time dateTime={lastFailureAt}>
            {formatDistance(new Date(lastFailureAt), new Date())}
          </time>
        </span>
      ) : null}
      {unconfirmedLast24h > 0 ? (
        <>
          <span
            className="flex items-center gap-1 font-semibold text-destructive"
            data-testid={ids.notificationsSenderUnconfirmed(sender.id)}
          >
            <AlertTriangle className="size-3.5" aria-hidden="true" />
            {t('unconfirmed', { count: unconfirmedLast24h })}
          </span>
          <p
            className="basis-full text-foreground"
            data-testid={ids.notificationsSenderUnconfirmedHint(sender.id)}
          >
            {t('unconfirmedHint')}
          </p>
        </>
      ) : null}
    </div>
  );
}
