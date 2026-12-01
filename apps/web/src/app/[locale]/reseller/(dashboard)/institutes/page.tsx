'use client';

import type { ResellerInstituteFilterInput } from '@roviq/graphql/generated';
import {
  Button,
  ButtonGroup,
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
import { Building2, FolderTree, List, Plus, SearchX } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { parseAsString, parseAsStringLiteral, useQueryState } from 'nuqs';
import { GroupedInstitutes } from './_components/grouped-institutes';
import {
  ResellerInstituteFilters,
  useResellerInstituteFilters,
} from './_components/institute-filters';
import { InstituteList } from './_components/institute-list';
import { LiveInstitutes } from './_components/live-institutes';

const { resellerInstitutes } = testIds;

const VIEWS = [
  { value: 'list', Icon: List },
  { value: 'grouped', Icon: FolderTree },
] as const;

/** The grouped view splits by group itself; a group in the link belongs to the list view. */
function withoutGroup({
  groupId: _group,
  ungrouped: _none,
  ...rest
}: ResellerInstituteFilterInput) {
  return rest;
}

export default function ResellerInstitutesPage() {
  const t = useTranslations('resellerInstitutes');
  const router = useRouter();
  const [activeTab, setActiveTab] = useQueryState('tab', parseAsString.withDefault('all'));
  const [view, setView] = useQueryState(
    'view',
    parseAsStringLiteral(['list', 'grouped']).withDefault('list'),
  );
  const filterState = useResellerInstituteFilters();

  return (
    <LiveInstitutes>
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
            <ButtonGroup className="ms-auto" aria-label={t('view.label')}>
              {VIEWS.map(({ value, Icon }) => (
                <Button
                  key={value}
                  variant={view === value ? 'secondary' : 'ghost'}
                  size="sm"
                  title={t(`view.${value}`)}
                  aria-pressed={view === value}
                  onClick={() => setView(value)}
                  data-testid={resellerInstitutes.viewBtn(value)}
                >
                  <Icon aria-hidden="true" className="size-4" />
                  {t(`view.${value}`)}
                </Button>
              ))}
            </ButtonGroup>
            <ResellerInstituteFilters {...filterState} withGroup={view === 'list'} />
            {view === 'grouped' ? (
              <GroupedInstitutes filter={withoutGroup(filterState.queryFilter)} />
            ) : (
              <InstituteList
                filter={filterState.queryFilter}
                emptyState={<NoInstitutes kind={filterState.hasFilters ? 'no_match' : 'none'} />}
              />
            )}
          </TabsContent>

          <TabsContent value="pending" className="mt-4 space-y-4">
            <InstituteList
              filter={{ status: 'PENDING_APPROVAL' }}
              emptyState={<NoInstitutes kind="none_pending" />}
            />
          </TabsContent>
        </Tabs>
      </div>
    </LiveInstitutes>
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
