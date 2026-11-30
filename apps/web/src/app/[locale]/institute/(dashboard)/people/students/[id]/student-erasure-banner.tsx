'use client';

import { useQuery } from '@roviq/graphql';
import { Alert, AlertDescription, Button } from '@roviq/ui';
import { testIds } from '@roviq/ui/testing/testid-registry';
import { Eraser } from 'lucide-react';
import Link from 'next/link';
import { useTranslations } from 'next-intl';
import { useErasureFormat, useErasureRole } from '../../../settings/privacy/erasure-parts';
import { DATA_ERASURE_REQUESTS } from '../../../settings/privacy/erasure-queries';
import type {
  DataErasureRequestsQuery,
  DataErasureRequestsQueryVariables,
} from '../../../settings/privacy/erasure-queries.generated';

const ids = testIds.instituteDataErasure;

/** Tells staff why data is missing: the latest erasure completed for this student. */
export function StudentErasureBanner({ studentProfileId }: { studentProfileId: string }) {
  const t = useTranslations('dataErasure');
  const { day } = useErasureFormat();
  const staff = useErasureRole() === 'staff';
  const { data } = useQuery<DataErasureRequestsQuery, DataErasureRequestsQueryVariables>(
    DATA_ERASURE_REQUESTS,
    {
      variables: { filter: { studentProfileId, status: 'COMPLETED' }, first: 1 },
      skip: !staff,
      fetchPolicy: 'cache-and-network',
    },
  );
  const request = data?.dataErasureRequests.edges[0]?.node;
  if (!request?.completedAt) return null;
  return (
    <Alert data-testid={ids.studentBanner}>
      <Eraser aria-hidden="true" />
      <AlertDescription className="flex flex-wrap items-center gap-2">
        {t('banner.text', { date: day(request.completedAt) })}
        <Button asChild variant="link" className="h-auto p-0">
          <Link
            href={`/settings/privacy?erasureRequest=${request.id}`}
            data-testid={ids.studentBannerLink}
          >
            {t('banner.link')}
          </Link>
        </Button>
      </AlertDescription>
    </Alert>
  );
}
