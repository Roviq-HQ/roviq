'use client';

import {
  Button,
  Can,
  Empty,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
  PageHeader,
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
} from '@roviq/ui';
import { testIds } from '@roviq/ui/testing/testid-registry';
import { Building2, Plus, SearchX } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { parseAsString, useQueryState } from 'nuqs';
import {
  ResellerInstituteFilters,
  useResellerInstituteFilters,
} from './_components/institute-filters';
import { InstituteList } from './_components/institute-list';

const { resellerInstitutes } = testIds;

export default function ResellerInstitutesPage() {
  const t = useTranslations('resellerInstitutes');
  const router = useRouter();
  const [activeTab, setActiveTab] = useQueryState('tab', parseAsString.withDefault('all'));
  const filterState = useResellerInstituteFilters();

  return (
    <div className="space-y-4">
      <PageHeader
        title={<span data-testid={resellerInstitutes.title}>{t('title')}</span>}
        description={t('description')}
        actions={
          <Can I="create" a="Institute">
            <Button title={t('requestInstitute')} onClick={() => router.push('/institutes/new')}>
              <Plus className="size-4" />
              {t('requestInstitute')}
            </Button>
          </Can>
        }
      />

      <Tabs value={activeTab} onValueChange={setActiveTab}>
        <TabsList>
          <TabsTrigger value="all">{t('tabs.all')}</TabsTrigger>
          <TabsTrigger value="pending">{t('tabs.pending')}</TabsTrigger>
        </TabsList>

        <TabsContent value="all" className="mt-4 space-y-4">
          <ResellerInstituteFilters {...filterState} />
          <InstituteList
            filter={filterState.queryFilter}
            emptyState={<NoInstitutes kind={filterState.hasFilters ? 'no_match' : 'none'} />}
          />
        </TabsContent>

        <TabsContent value="pending" className="mt-4 space-y-4">
          <InstituteList
            filter={{ status: 'PENDING_APPROVAL' }}
            emptyState={<NoInstitutes kind="none_pending" />}
          />
        </TabsContent>
      </Tabs>
    </div>
  );
}

function NoInstitutes({ kind }: { kind: 'none' | 'no_match' | 'none_pending' }) {
  const t = useTranslations('resellerInstitutes.empty');
  const copy = {
    none: [t('noData'), t('noDataDescription')],
    no_match: [t('title'), t('description')],
    none_pending: [t('noPending'), t('noPendingDescription')],
  }[kind];
  return (
    <Empty className="py-12">
      <EmptyHeader>
        <EmptyMedia variant="icon">{kind === 'none' ? <Building2 /> : <SearchX />}</EmptyMedia>
        <EmptyTitle>{copy[0]}</EmptyTitle>
        <EmptyDescription>{copy[1]}</EmptyDescription>
      </EmptyHeader>
    </Empty>
  );
}
