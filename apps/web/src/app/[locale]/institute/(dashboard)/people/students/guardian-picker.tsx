'use client';

import { useI18nField } from '@roviq/i18n';
import {
  Button,
  Command,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
  Popover,
  PopoverContent,
  PopoverTrigger,
} from '@roviq/ui';
import { testIds } from '@roviq/ui/testing/testid-registry';
import { useDebouncedValue } from '@web/hooks/use-debounced-value';
import { Check, ChevronsUpDown, Loader2 } from 'lucide-react';
import { useTranslations } from 'next-intl';
import * as React from 'react';
import { useGuardiansForStudentPicker } from './use-students';

const { instituteStudents } = testIds;

/** The chosen guardian with the text that names them, so it can be shown without a query. */
export interface PickedGuardian {
  id: string;
  label: string;
}

interface GuardianPickerProps {
  value: PickedGuardian | null;
  onChange: (guardian: PickedGuardian) => void;
  testId: string;
  /** Guardians that cannot be chosen, for example those already linked. */
  excludeIds?: ReadonlySet<string>;
  id?: string;
  invalid?: boolean;
  describedBy?: string;
}

/** Searches the institute's guardians by name and picks one. */
export function GuardianPicker({
  value,
  onChange,
  testId,
  excludeIds,
  id,
  invalid,
  describedBy,
}: GuardianPickerProps) {
  const t = useTranslations('students.detail.guardians.linkDialog');
  const resolveI18n = useI18nField();
  const [open, setOpen] = React.useState(false);
  const [search, setSearch] = React.useState('');
  const debouncedSearch = useDebouncedValue(search, 250);
  const { data, loading, error } = useGuardiansForStudentPicker(debouncedSearch, { skip: !open });
  const options = (data?.listGuardians ?? []).filter((g) => !excludeIds?.has(g.id));

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button
          id={id}
          type="button"
          variant="outline"
          role="combobox"
          aria-expanded={open}
          aria-invalid={invalid || undefined}
          aria-describedby={describedBy}
          className="w-full justify-between font-normal"
          data-testid={testId}
        >
          <span className={value ? 'truncate' : 'text-muted-foreground'}>
            {value?.label ?? t('guardianPlaceholder')}
          </span>
          {loading ? (
            <Loader2 aria-hidden="true" className="size-4 animate-spin opacity-50" />
          ) : (
            <ChevronsUpDown aria-hidden="true" className="size-4 opacity-50" />
          )}
        </Button>
      </PopoverTrigger>
      <PopoverContent className="w-[--radix-popover-trigger-width] p-0">
        <Command shouldFilter={false}>
          <CommandInput
            placeholder={t('searchPlaceholder')}
            value={search}
            onValueChange={setSearch}
          />
          <CommandList>
            <CommandEmpty>
              {loading ? t('searchLoading') : t(error ? 'searchFailed' : 'searchNoResults')}
            </CommandEmpty>
            <CommandGroup>
              {options.map((option) => {
                const name = [resolveI18n(option.firstName), resolveI18n(option.lastName)]
                  .filter(Boolean)
                  .join(' ');
                const subline = [option.primaryPhone, option.occupation]
                  .filter(Boolean)
                  .join(' · ');
                return (
                  <CommandItem
                    key={option.id}
                    value={option.id}
                    onSelect={() => {
                      onChange({
                        id: option.id,
                        label: option.primaryPhone ? `${name} (${option.primaryPhone})` : name,
                      });
                      setOpen(false);
                    }}
                    data-testid={instituteStudents.guardianPickerOption(option.id)}
                  >
                    <Check
                      className={`mr-2 size-4 ${value?.id === option.id ? 'opacity-100' : 'opacity-0'}`}
                      aria-hidden="true"
                    />
                    <div className="flex min-w-0 flex-col">
                      <span className="truncate">{name}</span>
                      {subline && (
                        <span className="truncate text-xs text-muted-foreground">{subline}</span>
                      )}
                    </div>
                  </CommandItem>
                );
              })}
            </CommandGroup>
          </CommandList>
        </Command>
      </PopoverContent>
    </Popover>
  );
}
