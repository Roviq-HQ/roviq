'use client';

import { useI18nField } from '@roviq/i18n';
import {
  Badge,
  Button,
  Can,
  Checkbox,
  Empty,
  EmptyDescription,
  EmptyHeader,
  EmptyTitle,
  FieldLabel,
  FieldLegend,
  FieldSet,
  Sheet,
  SheetContent,
  SheetDescription,
  SheetFooter,
  SheetHeader,
  SheetTitle,
  setFormSubmitError,
  useAppForm,
} from '@roviq/ui';
import { testIds } from '@roviq/ui/testing/testid-registry';
import { useErrorCopy } from '@web/hooks/use-error-copy';
import { Layers } from 'lucide-react';
import { useTranslations } from 'next-intl';
import * as React from 'react';
import { toast } from 'sonner';
import type { Section, Subject } from './use-academics';
import { useSaveSubjectSections, type useSectionSubjectLinks } from './use-section-subjects';

const { instituteAcademics } = testIds;

type Links = ReturnType<typeof useSectionSubjectLinks>;

/** An elective subject's badge, how many sections it is taught in, and the button to choose them. */
export function ElectiveSections({
  subject,
  sections,
  links,
  onChoose,
}: {
  subject: Subject;
  sections: Section[];
  links: Links;
  onChoose: (subject: Subject) => void;
}) {
  const t = useTranslations('academics');
  const linkedIds = linkedSections(subject, sections, links);

  return (
    <div className="flex items-center gap-2">
      <Badge variant="outline" className="text-[10px]">
        {subject.electiveGroup || t('isElective')}
      </Badge>
      {linkedIds && (
        <span
          className="whitespace-nowrap text-xs text-muted-foreground"
          data-testid={instituteAcademics.electiveSectionCount(subject.id)}
        >
          {t('electiveSections.count', { count: linkedIds.length, total: sections.length })}
        </span>
      )}
      <Can I="update" a="Subject">
        {linkedIds && (
          <Button
            type="button"
            variant="outline"
            size="sm"
            className="gap-1.5"
            title={t('electiveSections.buttonTitle', { subject: subject.name })}
            onClick={() => onChoose(subject)}
            data-testid={instituteAcademics.electiveSectionsBtn(subject.id)}
          >
            <Layers className="size-4" aria-hidden="true" />
            {t('electiveSections.button')}
          </Button>
        )}
        {links.error && (
          <Button
            type="button"
            variant="outline"
            size="sm"
            title={t('electiveSections.loadFailed')}
            onClick={() => void links.refetch()}
            data-testid={instituteAcademics.electiveSectionsRetryBtn(subject.id)}
          >
            {t('electiveSections.retry')}
          </Button>
        )}
      </Can>
    </div>
  );
}

function linkedSections(subject: Subject, sections: Section[], { links }: Links): string[] | null {
  if (!links) return null;
  const linked = new Set(
    links.filter((link) => link.subjectId === subject.id).map((link) => link.sectionId),
  );
  return sections.filter((section) => linked.has(section.id)).map((section) => section.id);
}

function groupByStream(sections: Section[]): { stream: string | null; sections: Section[] }[] {
  const groups = new Map<string | null, Section[]>();
  for (const section of sections) {
    const stream = section.stream?.name ?? null;
    groups.set(stream, [...(groups.get(stream) ?? []), section]);
  }
  return [...groups].map(([stream, members]) => ({ stream, sections: members }));
}

/**
 * The sections of one elective subject. Mount it beside the table, never in a cell: the cells are
 * built again when the links are, and the person's choices would go with them.
 */
export function ElectiveSectionsSheet({
  subject,
  sections,
  links,
  onClose,
}: {
  subject: Subject;
  sections: Section[];
  links: Links;
  onClose: () => void;
}) {
  const t = useTranslations('academics');
  // What the sheet starts from. Later reads do not replace it: a failed one leaves old links.
  const [initialIds, setInitialIds] = React.useState<string[] | null>(null);
  const linkedIds = linkedSections(subject, sections, links);
  if (!initialIds && linkedIds) setInitialIds(linkedIds);

  return (
    <Sheet open onOpenChange={(next) => !next && onClose()}>
      <SheetContent
        className="flex flex-col gap-0 overflow-hidden p-0 sm:max-w-md"
        aria-busy={!initialIds}
        data-testid={instituteAcademics.electiveSectionsSheet}
      >
        <SheetHeader className="border-b px-6 py-4">
          <SheetTitle>{t('electiveSections.title', { subject: subject.name })}</SheetTitle>
          <SheetDescription>{t('electiveSections.description')}</SheetDescription>
        </SheetHeader>
        {/* A new form once the links are known, so its values start from them. */}
        <ElectiveSectionsForm
          key={initialIds ? 'loaded' : 'loading'}
          subject={subject}
          sections={sections}
          initialIds={initialIds}
          refetchLinks={links.refetch}
          onClose={onClose}
        />
      </SheetContent>
    </Sheet>
  );
}

function ElectiveSectionsForm({
  subject,
  sections,
  initialIds,
  refetchLinks,
  onClose,
}: {
  subject: Subject;
  sections: Section[];
  /** Null until the links are known: nothing can be chosen or saved. */
  initialIds: string[] | null;
  refetchLinks: () => Promise<unknown>;
  onClose: () => void;
}) {
  const t = useTranslations('academics');
  const resolveI18n = useI18nField();
  const errorCopy = useErrorCopy('academics.errors');
  const save = useSaveSubjectSections(refetchLinks);
  const groups = React.useMemo(() => groupByStream(sections), [sections]);
  // The sections the server has: each saved change moves it, so a second save sends what is left.
  const savedIds = React.useRef(new Set(initialIds ?? []));

  const form = useAppForm({
    defaultValues: { sectionIds: initialIds ?? [] },
    onSubmit: async ({ value }) => {
      const added = value.sectionIds.filter((id) => !savedIds.current.has(id));
      const removed = [...savedIds.current].filter((id) => !value.sectionIds.includes(id));
      try {
        if (added.length + removed.length > 0) {
          await save(subject.id, { added, removed }, (sectionId, taught) => {
            if (taught) savedIds.current.add(sectionId);
            else savedIds.current.delete(sectionId);
          });
          toast.success(t('electiveSections.saved', { subject: subject.name }));
        }
        onClose();
      } catch (err) {
        setFormSubmitError(form, {
          title: t('electiveSections.saveFailed'),
          description: errorCopy(err),
        });
      }
    },
  });

  return (
    <form
      noValidate
      onSubmit={(e) => {
        e.preventDefault();
        e.stopPropagation();
        void form.handleSubmit();
      }}
      className="flex flex-1 flex-col overflow-hidden"
    >
      <form.Field name="sectionIds">
        {(field) => {
          const setMany = (ids: string[], select: boolean) =>
            field.handleChange((current) => {
              const others = current.filter((id) => !ids.includes(id));
              return select ? [...others, ...ids] : others;
            });
          return (
            <div className="flex-1 space-y-6 overflow-y-auto px-6 py-5">
              {groups.length === 0 && (
                <Empty>
                  <EmptyHeader>
                    <EmptyTitle>{t('noSections')}</EmptyTitle>
                    <EmptyDescription>{t('noSectionsDescription')}</EmptyDescription>
                  </EmptyHeader>
                </Empty>
              )}
              {groups.map((group) => {
                const ids = group.sections.map((section) => section.id);
                const all = ids.every((id) => field.state.value.includes(id));
                const name = group.stream ?? t('electiveSections.noStream');
                return (
                  <FieldSet key={name} className="gap-1">
                    <FieldLegend variant="label" className="mb-0">
                      {name}
                    </FieldLegend>
                    <Button
                      type="button"
                      variant="link"
                      size="sm"
                      className="h-auto self-start p-0"
                      aria-label={t(
                        all ? 'electiveSections.clearGroup' : 'electiveSections.selectGroup',
                        { group: name },
                      )}
                      disabled={!initialIds}
                      onClick={() => setMany(ids, !all)}
                      data-testid={instituteAcademics.electiveSectionsToggleGroup(name)}
                    >
                      {t(all ? 'electiveSections.clear' : 'electiveSections.selectAll')}
                    </Button>
                    {group.sections.map((section) => {
                      const id = `elective-section-${section.id}`;
                      return (
                        <div key={section.id} className="flex min-h-11 items-center gap-2">
                          <Checkbox
                            id={id}
                            checked={field.state.value.includes(section.id)}
                            disabled={!initialIds}
                            onCheckedChange={(checked) => setMany([section.id], checked === true)}
                            data-testid={instituteAcademics.electiveSection(section.id)}
                          />
                          <FieldLabel htmlFor={id} className="cursor-pointer font-normal">
                            {section.displayLabel || resolveI18n(section.name)}
                          </FieldLabel>
                        </div>
                      );
                    })}
                  </FieldSet>
                );
              })}
            </div>
          );
        }}
      </form.Field>
      <div className="px-6 pb-4 empty:hidden">
        <form.AppForm>
          <form.SubmitError />
        </form.AppForm>
      </div>
      <SheetFooter className="flex-row justify-end gap-2 border-t px-6 py-4">
        <Button
          type="button"
          variant="outline"
          onClick={onClose}
          data-testid={instituteAcademics.electiveSectionsCancelBtn}
        >
          {t('cancel')}
        </Button>
        <form.AppForm>
          <form.SubmitButton
            disabled={!initialIds}
            submittingLabel={t('saving')}
            testId={instituteAcademics.electiveSectionsSaveBtn}
          >
            {t('save')}
          </form.SubmitButton>
        </form.AppForm>
      </SheetFooter>
    </form>
  );
}
