'use client';

import {
  Button,
  Command,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
  cn,
  Popover,
  PopoverContent,
  PopoverTrigger,
} from '@roviq/ui';
import { testIds } from '@roviq/ui/testing/testid-registry';
import { Check, ChevronsUpDown, Loader2 } from 'lucide-react';
import { useTranslations } from 'next-intl';
import * as React from 'react';

const { searchCombobox } = testIds;

export interface SearchComboboxOption {
  value: string;
  label: string;
}

interface SearchComboboxProps {
  value: string | null;
  onChange: (value: string | null) => void;
  options: SearchComboboxOption[];
  /** What the button says when nothing is chosen, and the name of the entry that clears it. */
  emptyLabel: string;
  /** Accessible name of the button. */
  label: string;
  /** Shown for a chosen value that is not among `options`, such as one of another page. */
  selectedLabel?: string;
  /** With it the server searches: `options` are the matches. Without it they are filtered here. */
  search?: { value: string; onChange: (value: string) => void };
  isLoading?: boolean;
  /** Shown instead of "no results", such as a failed load. */
  message?: string;
  id?: string;
  className?: string;
  'data-testid'?: string;
}

/** A searchable single choice for a list too long for a select. */
export function SearchCombobox({
  value,
  onChange,
  options,
  emptyLabel,
  label,
  selectedLabel,
  search,
  isLoading,
  message,
  id,
  className,
  'data-testid': testId,
}: SearchComboboxProps) {
  const t = useTranslations('common');
  const [open, setOpen] = React.useState(false);
  const shown = value
    ? (options.find((option) => option.value === value)?.label ?? selectedLabel ?? emptyLabel)
    : emptyLabel;

  const choose = (next: string | null) => {
    onChange(next);
    setOpen(false);
  };

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button
          type="button"
          id={id}
          variant="outline"
          role="combobox"
          aria-expanded={open}
          aria-label={value ? `${label}: ${shown}` : label}
          title={shown}
          className={cn('w-full justify-between font-normal', className)}
          data-testid={testId}
        >
          <span className={cn('truncate', !value && 'text-muted-foreground')}>{shown}</span>
          <ChevronsUpDown aria-hidden="true" className="size-4 shrink-0 opacity-50" />
        </Button>
      </PopoverTrigger>
      <PopoverContent align="start" className="w-64 p-0">
        <Command shouldFilter={!search}>
          <CommandInput
            placeholder={t('search')}
            value={search?.value}
            onValueChange={search?.onChange}
            data-testid={searchCombobox.input}
          />
          <CommandList>
            {!search && <CommandEmpty>{t('noResults')}</CommandEmpty>}
            {isLoading && (
              <p className="flex items-center gap-2 p-3 text-sm text-muted-foreground">
                <Loader2 aria-hidden="true" className="size-4 animate-spin" />
                {t('loading')}
              </p>
            )}
            {search && !isLoading && options.length === 0 && (
              <p role="status" className="p-3 text-sm text-muted-foreground">
                {message ?? t('noResults')}
              </p>
            )}
            <CommandGroup>
              <CommandItem value={emptyLabel} onSelect={() => choose(null)}>
                <Tick shown={!value} />
                <span className="text-muted-foreground">{emptyLabel}</span>
              </CommandItem>
              {options.map((option) => (
                <CommandItem
                  key={option.value}
                  value={`${option.label} ${option.value}`}
                  onSelect={() => choose(option.value)}
                  data-testid={searchCombobox.option(option.value)}
                >
                  <Tick shown={option.value === value} />
                  <span>{option.label}</span>
                </CommandItem>
              ))}
            </CommandGroup>
          </CommandList>
        </Command>
      </PopoverContent>
    </Popover>
  );
}

function Tick({ shown }: { shown: boolean }) {
  return (
    <Check aria-hidden="true" className={cn('me-2 size-4', shown ? 'opacity-100' : 'opacity-0')} />
  );
}
