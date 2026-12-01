'use client';

import type { ResellerInstituteFilterInput } from '@roviq/graphql/generated';
import { Link } from '@roviq/i18n';
import {
  Badge,
  Button,
  buttonVariants,
  Card,
  CardContent,
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
  Skeleton,
} from '@roviq/ui';
import { testIds } from '@roviq/ui/testing/testid-registry';
import { useErrorCopy } from '@web/hooks/use-error-copy';
import { ChevronDown, ChevronRight, CircleAlert, ExternalLink } from 'lucide-react';
import { useTranslations } from 'next-intl';
import * as React from 'react';
import { useResellerGroupPages } from '../use-reseller-groups';
import { InstituteList } from './institute-list';
import { useLiveRefresh } from './live-institutes';

const { resellerInstitutes } = testIds;

/** The institutes under the header of their group; a section loads its rows when it opens. */
export function GroupedInstitutes({ filter }: { filter: ResellerInstituteFilterInput }) {
  const t = useTranslations('resellerInstitutes');
  const errorCopy = useErrorCopy();
  const [isLoadingMore, setIsLoadingMore] = React.useState(false);
  const { groups, hasNextPage, loading, error, loadMore, refetch, refresh } =
    useResellerGroupPages();
  useLiveRefresh(refresh);

  if (loading && groups.length === 0) return <Skeleton className="h-48 w-full" aria-busy />;

  if (error && groups.length === 0) {
    return (
      <Empty className="py-12" role="alert" data-testid={resellerInstitutes.loadError}>
        <EmptyHeader>
          <EmptyMedia variant="icon">
            <CircleAlert />
          </EmptyMedia>
          <EmptyTitle>{t('groups.loadFailed')}</EmptyTitle>
          <EmptyDescription>{errorCopy(error)}</EmptyDescription>
        </EmptyHeader>
        <EmptyContent>
          <Button
            variant="outline"
            title={t('retry')}
            onClick={() => void refetch()}
            data-testid={resellerInstitutes.retryBtn}
          >
            {t('retry')}
          </Button>
        </EmptyContent>
      </Empty>
    );
  }

  const handleLoadMore = async () => {
    setIsLoadingMore(true);
    try {
      await loadMore();
    } finally {
      setIsLoadingMore(false);
    }
  };

  return (
    <div className="space-y-3" data-testid={resellerInstitutes.groupedView}>
      {groups.map((group, index) => (
        <GroupSection
          key={group.id}
          id={group.id}
          name={group.name}
          code={group.code}
          count={group.instituteCount ?? 0}
          href={`/institute-groups/${group.id}`}
          filter={{ ...filter, groupId: group.id }}
          defaultOpen={index === 0}
        />
      ))}
      {hasNextPage ? (
        <Button
          variant="outline"
          className="w-full"
          title={t('grouped.moreGroups')}
          disabled={isLoadingMore}
          onClick={handleLoadMore}
          data-testid={resellerInstitutes.moreGroupsBtn}
        >
          {t('grouped.moreGroups')}
        </Button>
      ) : (
        <GroupSection
          id="none"
          name={t('filters.noGroup')}
          filter={{ ...filter, ungrouped: true }}
          defaultOpen={groups.length === 0}
        />
      )}
    </div>
  );
}

interface GroupSectionProps {
  id: string;
  name: string;
  code?: string;
  /** Institutes of the group, whatever the filters. */
  count?: number;
  href?: string;
  filter: ResellerInstituteFilterInput;
  defaultOpen: boolean;
}

function GroupSection({ id, name, code, count, href, filter, defaultOpen }: GroupSectionProps) {
  const t = useTranslations('resellerInstitutes');
  const [open, setOpen] = React.useState(defaultOpen);
  const contentId = React.useId();
  const Chevron = open ? ChevronDown : ChevronRight;

  return (
    <Card className="py-2">
      <CardContent className="px-2">
        <div className="flex items-center gap-2">
          <Button
            variant="ghost"
            className="h-auto min-h-11 min-w-0 flex-1 justify-start gap-2"
            title={t(open ? 'grouped.close' : 'grouped.open', { group: name })}
            aria-expanded={open}
            aria-controls={contentId}
            onClick={() => setOpen(!open)}
            data-testid={resellerInstitutes.groupToggle(id)}
          >
            <Chevron aria-hidden="true" className="size-4 shrink-0" />
            <span className="truncate font-medium">{name}</span>
            {code && <span className="font-mono text-xs text-muted-foreground">{code}</span>}
            {count !== undefined && (
              <Badge variant="secondary">{t('grouped.count', { count })}</Badge>
            )}
          </Button>
          {href && (
            <Link
              href={href}
              className={buttonVariants({ variant: 'ghost', size: 'icon' })}
              title={t('grouped.openPage', { group: name })}
              aria-label={t('grouped.openPage', { group: name })}
              data-testid={resellerInstitutes.groupLink(id)}
            >
              <ExternalLink aria-hidden="true" className="size-4" />
            </Link>
          )}
        </div>
        <div id={contentId} hidden={!open}>
          {open && (
            <InstituteList
              filter={filter}
              withGroup={false}
              data-testid={resellerInstitutes.groupTable(id)}
              emptyState={
                <p className="p-6 text-center text-sm text-muted-foreground">
                  {t(count === 0 ? 'grouped.empty' : 'grouped.noMatch')}
                </p>
              }
            />
          )}
        </div>
      </CardContent>
    </Card>
  );
}
