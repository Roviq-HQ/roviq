'use client';

import {
  INDIAN_STATE_VALUES,
  INSTITUTE_STATUS_VALUES,
  INSTITUTE_TYPE_VALUES,
} from '@roviq/common-types';
import type { ResellerInstituteFilterInput } from '@roviq/graphql/generated';
import {
  Button,
  DataTableToolbar,
  Input,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  useDebounce,
} from '@roviq/ui';
import { testIds } from '@roviq/ui/testing/testid-registry';
import { UUID_REGEX } from '@web/components/audit/audit-utils';
import { SearchCombobox } from '@web/components/pickers/search-combobox';
import { Search, X } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { createParser, parseAsString, parseAsStringLiteral, useQueryStates } from 'nuqs';
import * as React from 'react';
import { NO_GROUP, ResellerGroupCombobox } from './reseller-group-combobox';

const { resellerInstitutes } = testIds;
const ALL = '__all__';

/** A group id, or the institutes of no group; anything else in the link is dropped. */
const parseAsGroup = createParser({
  parse: (value) => (value === NO_GROUP || UUID_REGEX.test(value) ? value.toLowerCase() : null),
  serialize: (value: string) => value,
});

const filterParsers = {
  search: parseAsString,
  status: parseAsStringLiteral(INSTITUTE_STATUS_VALUES),
  type: parseAsStringLiteral(INSTITUTE_TYPE_VALUES),
  group: parseAsGroup,
  state: parseAsStringLiteral(INDIAN_STATE_VALUES),
  district: parseAsString,
};

/** The filters of the list, kept in the URL, and the server's filter made from them. */
export function useResellerInstituteFilters() {
  const [filters, setFilters] = useQueryStates(filterParsers);
  const queryFilter = React.useMemo<ResellerInstituteFilterInput>(() => {
    const { group, ...rest } = filters;
    const given = Object.fromEntries(Object.entries(rest).filter(([, value]) => value));
    if (group === NO_GROUP) return { ...given, ungrouped: true };
    return group ? { ...given, groupId: group } : given;
  }, [filters]);
  return {
    filters,
    setFilters,
    queryFilter,
    hasFilters: Object.values(filters).some(Boolean),
  };
}

type Filters = ReturnType<typeof useResellerInstituteFilters>;

/** `withGroup` is off where the list is already split or limited by group. */
export function ResellerInstituteFilters({
  filters,
  setFilters,
  hasFilters,
  withGroup = true,
}: Filters & { withGroup?: boolean }) {
  const t = useTranslations('resellerInstitutes');
  const tGeo = useTranslations('geography.states');
  const [search, setSearch] = useTypedFilter(filters.search, (value) =>
    setFilters({ search: value }),
  );
  const [district, setDistrict] = useTypedFilter(filters.district, (value) =>
    setFilters({ district: value }),
  );
  const stateOptions = React.useMemo(
    () => INDIAN_STATE_VALUES.map((state) => ({ value: state, label: tGeo(state) })),
    [tGeo],
  );

  return (
    <DataTableToolbar>
      <div className="relative min-w-[200px] flex-1">
        <Search className="absolute start-2.5 top-2 size-4 text-muted-foreground" />
        <Input
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder={t('filters.search')}
          aria-label={t('filters.search')}
          className="ps-8"
          data-testid={resellerInstitutes.filterSearch}
        />
      </div>
      <Select
        value={filters.status ?? ALL}
        onValueChange={(v) => setFilters({ status: filterParsers.status.parse(v) })}
      >
        <SelectTrigger className="w-[160px]" aria-label={t('filters.allStatuses')}>
          <SelectValue placeholder={t('filters.allStatuses')} />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value={ALL}>{t('filters.allStatuses')}</SelectItem>
          {INSTITUTE_STATUS_VALUES.map((s) => (
            <SelectItem key={s} value={s}>
              {t(`statuses.${s}`)}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
      <Select
        value={filters.type ?? ALL}
        onValueChange={(v) => setFilters({ type: filterParsers.type.parse(v) })}
      >
        <SelectTrigger className="w-[140px]" aria-label={t('filters.allTypes')}>
          <SelectValue placeholder={t('filters.allTypes')} />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value={ALL}>{t('filters.allTypes')}</SelectItem>
          {INSTITUTE_TYPE_VALUES.map((tp) => (
            <SelectItem key={tp} value={tp}>
              {t(`types.${tp}`)}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
      {withGroup && (
        <ResellerGroupCombobox
          value={filters.group}
          onChange={(group) => setFilters({ group })}
          onGone={() => setFilters({ group: null })}
          label={t('filters.group')}
          emptyLabel={t('filters.allGroups')}
          noGroupLabel={t('filters.noGroup')}
          className="w-[180px]"
          data-testid={resellerInstitutes.filterGroup}
        />
      )}
      <SearchCombobox
        value={filters.state}
        onChange={(state) => setFilters({ state: filterParsers.state.parse(state ?? '') })}
        options={stateOptions}
        label={t('filters.state')}
        emptyLabel={t('filters.allStates')}
        className="w-[180px]"
        data-testid={resellerInstitutes.filterState}
      />
      <Input
        value={district}
        onChange={(e) => setDistrict(e.target.value)}
        placeholder={t('filters.district')}
        aria-label={t('filters.district')}
        className="w-[150px]"
        maxLength={100}
        data-testid={resellerInstitutes.filterDistrict}
      />
      {hasFilters && (
        <Button
          variant="ghost"
          size="sm"
          title={t('filters.clearFilters')}
          onClick={() => setFilters(null)}
          data-testid={resellerInstitutes.clearFiltersBtn}
        >
          <X className="me-1 size-4" />
          {t('filters.clearFilters')}
        </Button>
      )}
    </DataTableToolbar>
  );
}

/** A typed filter: the URL follows 300 ms after the last key, the box follows the URL. */
function useTypedFilter(value: string | null, onChange: (value: string | null) => void) {
  const [typed, setTyped] = React.useState(value ?? '');
  const debounced = useDebounce(typed, 300);
  const sent = React.useRef(value ?? '');
  const send = React.useEffectEvent(onChange);

  React.useEffect(() => {
    if (debounced === sent.current) return;
    sent.current = debounced;
    send(debounced || null);
  }, [debounced]);

  React.useEffect(() => {
    const next = value ?? '';
    if (next === sent.current) return;
    sent.current = next;
    setTyped(next);
  }, [value]);

  return [typed, setTyped] as const;
}
