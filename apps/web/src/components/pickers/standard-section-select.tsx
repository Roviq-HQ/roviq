'use client';

import { useI18nField } from '@roviq/i18n';
import {
  Field,
  FieldLabel,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@roviq/ui';
import {
  useSections,
  useStandards,
} from '@web/app/[locale]/institute/(dashboard)/academics/use-academics';
import { useTranslations } from 'next-intl';
import * as React from 'react';

/**
 * Cascading Standard → Section selector reused by the section-timetable and
 * day-schedule pages. Built on the existing `standards` + `sections` queries.
 */
export function StandardSectionSelect({
  academicYearId,
  sectionId,
  onSectionChange,
  onStandardChange,
  initialStandardId,
  standardTestId,
  sectionTestId,
  offersSection,
}: {
  academicYearId?: string | null;
  sectionId: string | null;
  onSectionChange: (sectionId: string | null) => void;
  /** Fired when the standard changes — lets callers build standard-scoped links. */
  onStandardChange?: (standardId: string | null) => void;
  /** Seeds the standard dropdown for deep-links (e.g. ?standard=…&section=…). */
  initialStandardId?: string | null;
  standardTestId?: string;
  sectionTestId?: string;
  /** Leaves out the sections the caller may not pick, e.g. results a teacher may not read. */
  offersSection?: (sectionId: string) => boolean;
}) {
  const t = useTranslations('timetable');
  const resolveI18n = useI18nField();
  const { standards } = useStandards(academicYearId);
  const [standardId, setStandardId] = React.useState<string | null>(initialStandardId ?? null);
  const { sections } = useSections(standardId);

  return (
    <div className="flex flex-wrap items-end gap-3">
      <Field className="w-48">
        <FieldLabel>{t('view.selectStandard')}</FieldLabel>
        <Select
          // '' keeps the Select controlled while nothing is picked; undefined flips modes.
          value={standardId ?? ''}
          onValueChange={(v) => {
            setStandardId(v);
            onStandardChange?.(v);
            onSectionChange(null);
          }}
        >
          <SelectTrigger data-testid={standardTestId} aria-label={t('view.selectStandard')}>
            <SelectValue placeholder={t('view.selectStandard')} />
          </SelectTrigger>
          <SelectContent>
            {standards.map((s) => (
              <SelectItem key={s.id} value={s.id}>
                {resolveI18n(s.name)}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </Field>
      <Field className="w-48">
        <FieldLabel>{t('view.selectSection')}</FieldLabel>
        <Select
          // '' keeps the Select controlled while nothing is picked; undefined flips modes.
          value={sectionId ?? ''}
          onValueChange={(v) => onSectionChange(v)}
          disabled={!standardId}
        >
          <SelectTrigger data-testid={sectionTestId} aria-label={t('view.selectSection')}>
            <SelectValue placeholder={t('view.selectSection')} />
          </SelectTrigger>
          <SelectContent>
            {sections
              .filter((section) => offersSection?.(section.id) ?? true)
              .map((section) => (
                <SelectItem key={section.id} value={section.id}>
                  {section.displayLabel ?? resolveI18n(section.name)}
                </SelectItem>
              ))}
          </SelectContent>
        </Select>
      </Field>
    </div>
  );
}
