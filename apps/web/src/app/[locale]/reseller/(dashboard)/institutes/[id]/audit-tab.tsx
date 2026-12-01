'use client';

import { gql, useQuery } from '@roviq/graphql';
import { useFormatDate } from '@roviq/i18n';
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
  EntityTimelineBase,
} from '@roviq/ui';
import { testIds } from '@roviq/ui/testing/testid-registry';
import { useTranslations } from 'next-intl';
import { ResellerInstituteAuditDocument } from './audit-tab.generated';
import { TabProblem } from './tab-problem';

// The old and new values and the typed input are left out: they can hold people's details.
export const RESELLER_INSTITUTE_AUDIT = gql`
  query ResellerInstituteAudit($instituteId: ID!, $first: Int, $after: String) {
    resellerAuditLogs(filter: { tenantId: $instituteId }, first: $first, after: $after) {
      totalCount
      pageInfo {
        hasNextPage
        endCursor
      }
      edges {
        cursor
        node {
          id
          action
          actionType
          entityType
          createdAt
          actorName
        }
      }
    }
  }
`;

const PAGE = 20;
const { resellerInstituteDetail: ids } = testIds;

export function ResellerInstituteAuditTab({ instituteId }: { instituteId: string }) {
  const t = useTranslations('auditLogs');
  const tTab = useTranslations('resellerInstitutes.detail.auditTab');
  const { format } = useFormatDate();
  const { data, loading, error, fetchMore, refetch } = useQuery(ResellerInstituteAuditDocument, {
    variables: { instituteId, first: PAGE },
    fetchPolicy: 'cache-and-network',
    notifyOnNetworkStatusChange: true,
  });

  if (error && !data)
    return <TabProblem text={tTab('loadFailed')} onRetry={() => void refetch()} />;

  const logs = data?.resellerAuditLogs;
  const loadMore = async () => {
    const after = logs?.pageInfo.endCursor;
    if (after) await fetchMore({ variables: { instituteId, first: PAGE, after } });
  };

  return (
    <Card data-testid={ids.auditTab}>
      <CardHeader>
        <CardTitle>{tTab('title')}</CardTitle>
        <CardDescription>{tTab('description')}</CardDescription>
      </CardHeader>
      <CardContent>
        <EntityTimelineBase
          entityType="Institute"
          entityId={instituteId}
          t={t}
          formatDate={format}
          data={
            logs && {
              totalCount: logs.totalCount,
              events: logs.edges.map(({ node }) => ({ ...node, changes: null, metadata: null })),
            }
          }
          loading={loading}
          hasNextPage={logs?.pageInfo.hasNextPage ?? false}
          onLoadMore={loadMore}
          canRead
          emptyStateTestId={ids.auditEmpty}
        />
      </CardContent>
    </Card>
  );
}
