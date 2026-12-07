'use client';

import { useI18nField } from '@roviq/i18n';
import {
  Button,
  Can,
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
import { useErrorCopy } from '@web/hooks/use-error-copy';
import { usePersonName } from '@web/hooks/use-person-name';
import { Check, ChevronsUpDown, Loader2, UserMinus } from 'lucide-react';
import { useLocale, useTranslations } from 'next-intl';
import * as React from 'react';
import { toast } from 'sonner';
import type { Section } from './use-academics';
import { useClassTeacherOptions, useSetClassTeacher } from './use-class-teacher';

const { instituteAcademics } = testIds;

// Names only: the default filter also matches letters of the membership id.
const matchesName = (_id: string, search: string, names: string[] = []) =>
  names.some((name) => name.toLocaleLowerCase().includes(search.trim().toLocaleLowerCase()))
    ? 1
    : 0;

/** The class teacher's name, and a searchable picker for a person who may change the section. */
export function ClassTeacherCell({ section }: { section: Section }) {
  const t = useTranslations('academics.classTeacherPicker');
  const personName = usePersonName();
  const teacher = section.classTeacher;
  const name = teacher ? personName(teacher.firstName, teacher.lastName) : '';
  // An id without a name: the person's membership in the institute has ended.
  const label = name || (section.classTeacherId ? t('left') : null);

  return (
    <Can I="update" a="Section" passThrough>
      {({ isAllowed: allowed }) =>
        allowed ? (
          <ClassTeacherPicker section={section} label={label} />
        ) : (
          <span
            className={label ? undefined : 'text-muted-foreground'}
            data-testid={instituteAcademics.sectionClassTeacher(section.id)}
          >
            {label ?? '—'}
          </span>
        )
      }
    </Can>
  );
}

function ClassTeacherPicker({ section, label }: { section: Section; label: string | null }) {
  const t = useTranslations('academics.classTeacherPicker');
  const locale = useLocale();
  const resolveI18n = useI18nField();
  const personName = usePersonName();
  const errorCopy = useErrorCopy('academics.errors');
  const [open, setOpen] = React.useState(false);
  const { options, loading, error, refetch } = useClassTeacherOptions(open);
  const { setClassTeacher, loading: saving } = useSetClassTeacher();
  const sectionName = section.displayLabel || resolveI18n(section.name);

  const people = React.useMemo(
    () =>
      options
        .map((person) => ({
          membershipId: person.membershipId,
          name: personName(person.firstName, person.lastName),
        }))
        .sort((a, b) => a.name.localeCompare(b.name, locale)),
    [options, personName, locale],
  );

  const choose = async (membershipId: string | null, name?: string) => {
    setOpen(false);
    if (membershipId === (section.classTeacherId ?? null)) return;
    try {
      await setClassTeacher(section.id, membershipId);
      toast.success(
        name
          ? t('assigned', { name, section: sectionName })
          : t('removed', { section: sectionName }),
      );
    } catch (err) {
      toast.error(errorCopy(err));
    }
  };

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button
          type="button"
          variant="outline"
          size="sm"
          role="combobox"
          aria-expanded={open}
          aria-label={t('label', { section: sectionName, name: label ?? t('none') })}
          title={t('title')}
          disabled={saving}
          className="w-44 justify-between font-normal"
          data-testid={instituteAcademics.sectionClassTeacher(section.id)}
        >
          <span className={label ? 'truncate' : 'truncate text-muted-foreground'}>
            {label ?? t('none')}
          </span>
          {saving ? (
            <Loader2 className="size-4 shrink-0 animate-spin opacity-50" aria-hidden="true" />
          ) : (
            <ChevronsUpDown className="size-4 shrink-0 opacity-50" aria-hidden="true" />
          )}
        </Button>
      </PopoverTrigger>
      <PopoverContent className="w-72 p-0" align="start">
        <Command filter={matchesName}>
          <CommandInput
            placeholder={t('search')}
            data-testid={instituteAcademics.classTeacherSearchInput}
          />
          <CommandList>
            {error ? (
              <div className="space-y-2 p-3 text-sm" role="alert">
                <p>{t('loadFailed')}</p>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => void refetch()}
                  data-testid={instituteAcademics.classTeacherRetryBtn}
                >
                  {t('retry')}
                </Button>
              </div>
            ) : (
              <CommandEmpty>{loading ? t('loading') : t('noMatch')}</CommandEmpty>
            )}
            <CommandGroup>
              {people.map((person) => (
                <CommandItem
                  key={person.membershipId}
                  value={person.membershipId}
                  keywords={[person.name]}
                  onSelect={() => void choose(person.membershipId, person.name)}
                  data-testid={instituteAcademics.classTeacherOption(person.membershipId)}
                >
                  <Check
                    className={`size-4 ${person.membershipId === section.classTeacherId ? 'opacity-100' : 'opacity-0'}`}
                    aria-hidden="true"
                  />
                  {person.name}
                </CommandItem>
              ))}
            </CommandGroup>
            {section.classTeacherId && (
              <CommandGroup forceMount>
                <CommandItem
                  forceMount
                  value="__remove__"
                  onSelect={() => void choose(null)}
                  data-testid={instituteAcademics.classTeacherRemove}
                >
                  <UserMinus className="size-4" aria-hidden="true" />
                  {t('remove')}
                </CommandItem>
              </CommandGroup>
            )}
          </CommandList>
        </Command>
      </PopoverContent>
    </Popover>
  );
}
