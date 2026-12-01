'use client';

import { extractGraphQLErrorCode } from '@roviq/graphql';
import {
  Badge,
  Button,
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
  useBreadcrumbOverride,
} from '@roviq/ui';
import { testIds } from '@roviq/ui/testing/testid-registry';
import { useErrorCopy } from '@web/hooks/use-error-copy';
import { Building2, CircleAlert } from 'lucide-react';
import { useParams } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { InstituteList } from '../../institutes/_components/institute-list';
import { LiveInstitutes } from '../../institutes/_components/live-institutes';
import { useResellerGroup } from '../../institutes/use-reseller-groups';

const { resellerGroups } = testIds;
const DASH = '\u2014';

export default function ResellerInstituteGroupPage() {
  const { id } = useParams<{ id: string }>();
  const t = useTranslations('resellerInstitutes.groups');
  const tList = useTranslations('resellerInstitutes');
  const tGeo = useTranslations('geography.states');
  const errorCopy = useErrorCopy();
  const { group, loading, error, refetch } = useResellerGroup(id);

  useBreadcrumbOverride(group ? { [id]: group.name } : {});

  if (loading && !group) {
    return (
      <div className="space-y-4" aria-busy>
        <Skeleton className="h-10 w-64" />
        <Skeleton className="h-40 w-full" />
      </div>
    );
  }

  if (!group) {
    const isGone = extractGraphQLErrorCode(error) === 'INSTITUTE_GROUP_NOT_FOUND';
    return (
      <Empty className="py-12" role="alert" data-testid={resellerGroups.detailProblem}>
        <EmptyHeader>
          <EmptyMedia variant="icon">
            <CircleAlert />
          </EmptyMedia>
          <EmptyTitle>{t(isGone ? 'detail.notFound' : 'detail.loadFailed')}</EmptyTitle>
          <EmptyDescription>
            {isGone ? t('detail.notFoundHint') : errorCopy(error)}
          </EmptyDescription>
        </EmptyHeader>
        {!isGone && (
          <EmptyContent>
            <Button
              variant="outline"
              title={tList('retry')}
              onClick={() => void refetch()}
              data-testid={resellerGroups.detailRetryBtn}
            >
              {tList('retry')}
            </Button>
          </EmptyContent>
        )}
      </Empty>
    );
  }

  const facts = [
    [t('columns.code'), group.code],
    [t('columns.type'), t(`types.${group.type}`)],
    [t('registrationNumber'), group.registrationNumber ?? DASH],
    [t('registrationState'), group.registrationState ? tGeo(group.registrationState) : DASH],
    [t('columns.count'), String(group.instituteCount ?? 0)],
    [t('detail.managedBy'), t(group.resellerId ? 'detail.you' : 'managedByPlatform')],
  ];

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center gap-3">
        <h1 className="text-2xl font-bold tracking-tight" data-testid={resellerGroups.detailTitle}>
          {group.name}
        </h1>
        <Badge variant="outline">{t(`statuses.${group.status}`)}</Badge>
      </div>

      <Card>
        <CardHeader>
          <CardTitle>{t('detail.about')}</CardTitle>
        </CardHeader>
        <CardContent>
          <dl className="grid grid-cols-1 gap-4 text-sm sm:grid-cols-3">
            {facts.map(([label, value]) => (
              <div key={label}>
                <dt className="text-muted-foreground">{label}</dt>
                <dd className="font-medium">{value}</dd>
              </div>
            ))}
          </dl>
        </CardContent>
      </Card>

      <section className="space-y-3">
        <h2 className="text-lg font-semibold">{t('detail.institutes')}</h2>
        <LiveInstitutes>
          <InstituteList
            filter={{ groupId: group.id }}
            withGroup={false}
            emptyState={
              <Empty className="py-12">
                <EmptyHeader>
                  <EmptyMedia variant="icon">
                    <Building2 />
                  </EmptyMedia>
                  <EmptyTitle>{t('addInstitute.noMembers')}</EmptyTitle>
                  <EmptyDescription>{t('detail.emptyHint')}</EmptyDescription>
                </EmptyHeader>
              </Empty>
            }
          />
        </LiveInstitutes>
      </section>
    </div>
  );
}
