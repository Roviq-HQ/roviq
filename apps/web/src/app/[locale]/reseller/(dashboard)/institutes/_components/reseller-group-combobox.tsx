'use client';

import { useDebounce } from '@roviq/ui';
import { SearchCombobox } from '@web/components/pickers/search-combobox';
import { useErrorCopy } from '@web/hooks/use-error-copy';
import { useTranslations } from 'next-intl';
import * as React from 'react';
import { useResellerGroupName, useResellerGroupOptions } from '../use-reseller-groups';

/** Picks "no group" in a filter; not a group id. */
export const NO_GROUP = 'none';

interface ResellerGroupComboboxProps {
  value: string | null;
  onChange: (value: string | null) => void;
  /** The chosen group is not there any more, or never was the reseller's. */
  onGone?: () => void;
  label: string;
  emptyLabel: string;
  /** Only groups the reseller owns: the ones an institute can be put into. */
  ownedOnly?: boolean;
  /** Adds the entry for institutes that are in no group. */
  noGroupLabel?: string;
  id?: string;
  className?: string;
  'data-testid'?: string;
}

export function ResellerGroupCombobox({
  value,
  onGone,
  ownedOnly,
  noGroupLabel,
  ...props
}: ResellerGroupComboboxProps) {
  const t = useTranslations('resellerInstitutes.groups');
  const errorCopy = useErrorCopy();
  const [search, setSearch] = React.useState('');
  const term = useDebounce(search.trim(), 300);
  const { options, loading, error } = useResellerGroupOptions({ search: term, ownedOnly });
  const inList = value === NO_GROUP || options.some((option) => option.value === value);
  const selected = useResellerGroupName(value && !inList ? value : null);
  const { isGone } = selected;
  const reportGone = React.useEffectEvent(() => onGone?.());
  React.useEffect(() => {
    if (isGone) reportGone();
  }, [isGone]);

  return (
    <SearchCombobox
      {...props}
      value={value}
      options={
        noGroupLabel && !term ? [{ value: NO_GROUP, label: noGroupLabel }, ...options] : options
      }
      selectedLabel={selected.name ?? undefined}
      search={{ value: search, onChange: setSearch }}
      isLoading={loading && options.length === 0}
      message={error ? errorCopy(error, t('loadFailed')) : undefined}
    />
  );
}
