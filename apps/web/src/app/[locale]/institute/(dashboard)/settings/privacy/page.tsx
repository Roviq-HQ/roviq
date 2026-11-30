'use client';

/**
 * Privacy: the institute's notice, whom to contact, and concerns about personal data. Every member
 * reads the notice in force (ROV-273) and raises concerns (ROV-172); a role that may publish writes
 * the next version, and the staff who answer see every concern. A guardian asks to erase a child's
 * data; staff decide it and the admin sets up what is erased (ROV-271).
 */

import { useQuery } from '@roviq/graphql';
import { useFormatDate } from '@roviq/i18n';
import {
  Button,
  Can,
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
  PageHeader,
  Skeleton,
  useAbility,
} from '@roviq/ui';
import { testIds } from '@roviq/ui/testing/testid-registry';
import { parseISO } from 'date-fns';
import { AlertTriangle, FileText, RefreshCw } from 'lucide-react';
import { useLocale, useTranslations } from 'next-intl';
import { useState } from 'react';
import { ConcernsRaisedCard } from './concerns-raised-card';
import { ContactCard } from './contact-card';
import { DataRetentionCard } from './data-retention-card';
import { useErasureRole } from './erasure-parts';
import { ErasureRequestsCard } from './erasure-requests-card';
import { ErasureSetupCard } from './erasure-setup-card';
import { MyConcernsCard } from './my-concerns-card';
import { MyErasureCard } from './my-erasure-card';
import { NoticeHistory } from './notice-history';
import { PrivacyNoticeBody } from './privacy-notice-body';
import { ACTIVE_PRIVACY_NOTICE, noticeTextFor, PRIVACY_NOTICES } from './privacy-notice-queries';
import type {
  ActivePrivacyNoticeQuery,
  PrivacyNoticesQuery,
} from './privacy-notice-queries.generated';
import { PublishNoticeForm } from './publish-notice-form';

const { institutePrivacy } = testIds;

export default function PrivacyNoticePage() {
  const t = useTranslations('privacyNotice');
  const locale = useLocale();
  const { format } = useFormatDate();
  const ability = useAbility();
  const canPublish = ability.can('create', 'PrivacyNotice');
  const canReadHistory = ability.can('read', 'PrivacyNotice');
  const erasureRole = useErasureRole();
  const [editing, setEditing] = useState(false);

  const activeQuery = useQuery<ActivePrivacyNoticeQuery>(ACTIVE_PRIVACY_NOTICE, {
    fetchPolicy: 'cache-and-network',
  });
  const historyQuery = useQuery<PrivacyNoticesQuery>(PRIVACY_NOTICES, {
    skip: !canReadHistory,
    fetchPolicy: 'cache-and-network',
  });

  const notice = activeQuery.data?.activePrivacyNotice ?? null;
  const versions = historyQuery.data?.privacyNotices ?? [];
  const text = notice ? noticeTextFor(notice, locale) : undefined;

  const loadGuardianCount = async () => {
    if (!canReadHistory) return null;
    try {
      const { data } = await historyQuery.refetch();
      return data?.privacyNotices.find((row) => row.isActive)?.guardianCount ?? null;
    } catch {
      return null;
    }
  };

  const publishButton = (label: string) => (
    <Can I="create" a="PrivacyNotice">
      <Button
        title={label}
        onClick={() => setEditing(true)}
        data-testid={institutePrivacy.newVersionBtn}
      >
        {label}
      </Button>
    </Can>
  );

  const sections = (
    <>
      <ContactCard />
      <MyConcernsCard />
      <Can I="read" a="Grievance">
        <ConcernsRaisedCard />
      </Can>
      {erasureRole === 'guardian' && <MyErasureCard />}
      {erasureRole === 'staff' && (
        <>
          <ErasureRequestsCard />
          <ErasureSetupCard />
        </>
      )}
      <Can I="update_config" a="Institute">
        <DataRetentionCard />
      </Can>
    </>
  );

  if (!activeQuery.data && activeQuery.loading) {
    return (
      <div className="space-y-6" aria-busy="true">
        <Skeleton className="h-8 w-48" />
        <Skeleton className="h-96 w-full" />
      </div>
    );
  }

  if (!activeQuery.data || (canReadHistory && historyQuery.error && !historyQuery.data)) {
    return (
      <div className="space-y-6">
        <PageHeader title={t('title')} description={t('description')} />
        <Empty data-testid={institutePrivacy.loadError}>
          <EmptyHeader>
            <EmptyMedia variant="icon">
              <AlertTriangle />
            </EmptyMedia>
            <EmptyTitle>{t('loadError.title')}</EmptyTitle>
            <EmptyDescription>{t('loadError.description')}</EmptyDescription>
          </EmptyHeader>
          <EmptyContent>
            <Button
              variant="outline"
              title={t('loadError.retry')}
              onClick={() => {
                void activeQuery.refetch();
                if (canReadHistory) void historyQuery.refetch();
              }}
            >
              <RefreshCw className="me-2 size-4" aria-hidden="true" />
              {t('loadError.retry')}
            </Button>
          </EmptyContent>
        </Empty>
        {sections}
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <PageHeader
        title={t('title')}
        description={t('description')}
        actions={notice && !editing ? publishButton(t('newVersion')) : undefined}
      />

      {editing && canPublish ? (
        <PublishNoticeForm
          current={notice}
          loadGuardianCount={loadGuardianCount}
          onClose={() => setEditing(false)}
        />
      ) : notice && text ? (
        <Card data-testid={institutePrivacy.current}>
          <CardHeader>
            <CardTitle>{t('noticeTitle', { version: notice.version })}</CardTitle>
            <CardDescription>
              {t('publishedOn', { date: format(parseISO(notice.publishedAt), 'dd/MM/yyyy') })}
              {text.language !== locale && ` · ${t('onlyEnglish')}`}
            </CardDescription>
          </CardHeader>
          <CardContent>
            <PrivacyNoticeBody
              language={text.language}
              content={text.content}
              data-testid={institutePrivacy.currentText}
            />
          </CardContent>
        </Card>
      ) : (
        <Empty data-testid={institutePrivacy.empty}>
          <EmptyHeader>
            <EmptyMedia variant="icon">
              <FileText />
            </EmptyMedia>
            <EmptyTitle>{t('empty.title')}</EmptyTitle>
            <EmptyDescription>
              {canPublish ? t('empty.publisher') : t('empty.reader')}
            </EmptyDescription>
          </EmptyHeader>
          {canPublish && <EmptyContent>{publishButton(t('firstVersion'))}</EmptyContent>}
        </Empty>
      )}

      {canReadHistory && versions.length > 0 && <NoticeHistory versions={versions} />}
      {sections}
    </div>
  );
}
