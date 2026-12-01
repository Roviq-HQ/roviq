'use client';

import { CatalogSubjectStatus } from '@roviq/common-types';
import { zodValidator } from '@roviq/i18n';
import {
  Badge,
  Button,
  Checkbox,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  Empty,
  EmptyDescription,
  EmptyHeader,
  EmptyTitle,
  FieldError,
  FieldLabel,
  FieldLegend,
  FieldSet,
  Input,
  Skeleton,
  setFormSubmitError,
  useAppForm,
} from '@roviq/ui';
import { testIds } from '@roviq/ui/testing/testid-registry';
import { useErrorCopy } from '@web/hooks/use-error-copy';
import { Download } from 'lucide-react';
import { useTranslations } from 'next-intl';
import * as React from 'react';
import { toast } from 'sonner';
import { z } from 'zod';
import {
  type CatalogSubject,
  type SubjectCatalog,
  useImportCatalogSubjects,
  useSubjectCatalog,
} from './use-subject-catalog';

const { instituteAcademics } = testIds;

/** From this many subjects on, the list can be searched. */
const SEARCH_FROM = 10;

/** Adds subjects of the board catalog to a class. Show it to people who may create subjects. */
export function ImportCatalogButton({ standardId }: { standardId: string }) {
  const t = useTranslations('academics');
  const [open, setOpen] = React.useState(false);
  return (
    <>
      <Button
        type="button"
        variant="outline"
        size="sm"
        className="gap-2"
        title={t('catalog.buttonTitle')}
        onClick={() => setOpen(true)}
        data-testid={instituteAcademics.subjectImportBtn}
      >
        <Download className="size-4" aria-hidden="true" />
        {t('importFromCatalog')}
      </Button>
      {open && <ImportCatalogDialog standardId={standardId} onClose={() => setOpen(false)} />}
    </>
  );
}

function ImportCatalogDialog({ standardId, onClose }: { standardId: string; onClose: () => void }) {
  const t = useTranslations('academics.catalog');
  const errorCopy = useErrorCopy('academics.errors');
  const { catalog, loading, error, refetch } = useSubjectCatalog(standardId);

  return (
    <Dialog open onOpenChange={(next) => !next && onClose()}>
      <DialogContent
        className="flex max-h-[85vh] flex-col gap-4 overflow-hidden sm:max-w-lg"
        data-testid={instituteAcademics.catalogDialog}
      >
        <DialogHeader>
          <DialogTitle>{t('title')}</DialogTitle>
          <DialogDescription>{t('description')}</DialogDescription>
        </DialogHeader>
        {loading && (
          <div
            className="space-y-2"
            aria-busy="true"
            data-testid={instituteAcademics.catalogLoading}
          >
            {['a', 'b', 'c', 'd'].map((row) => (
              <Skeleton key={row} className="h-11 w-full" />
            ))}
          </div>
        )}
        {!loading && error && (
          <div role="alert" className="space-y-3" data-testid={instituteAcademics.catalogLoadError}>
            <p className="text-sm text-destructive">
              {t('loadFailed')} {errorCopy(error)}
            </p>
            <Button
              type="button"
              variant="outline"
              size="sm"
              title={t('retry')}
              onClick={() => void refetch()}
              data-testid={instituteAcademics.catalogRetryBtn}
            >
              {t('retry')}
            </Button>
          </div>
        )}
        {!loading && catalog && catalog.subjects.length === 0 && <NoCatalog catalog={catalog} />}
        {!loading && catalog && catalog.subjects.length > 0 && (
          <CatalogForm standardId={standardId} catalog={catalog} onClose={onClose} />
        )}
      </DialogContent>
    </Dialog>
  );
}

function NoCatalog({ catalog }: { catalog: SubjectCatalog }) {
  const t = useTranslations('academics.catalog');
  const boards = catalog.boards.join(', ');
  let reason: 'noBoard' | 'noCatalog' | 'noClass' = 'noClass';
  if (catalog.boards.length === 0) reason = 'noBoard';
  else if (catalog.catalogBoards.length === 0) reason = 'noCatalog';
  return (
    <Empty data-testid={instituteAcademics.catalogEmpty}>
      <EmptyHeader>
        <EmptyTitle>{t(`${reason}.title`, { boards })}</EmptyTitle>
        <EmptyDescription>{t(`${reason}.description`, { boards })}</EmptyDescription>
      </EmptyHeader>
    </Empty>
  );
}

function matches(subject: CatalogSubject, search: string): boolean {
  const text = search.trim().toLowerCase();
  return [subject.name, subject.boardCode, subject.existing?.name].some((value) =>
    value?.toLowerCase().includes(text),
  );
}

function CatalogForm({
  standardId,
  catalog,
  onClose,
}: {
  standardId: string;
  catalog: SubjectCatalog;
  onClose: () => void;
}) {
  const t = useTranslations('academics.catalog');
  const tCommon = useTranslations('academics');
  const errorCopy = useErrorCopy('academics.errors');
  const [importSubjects] = useImportCatalogSubjects();
  const [search, setSearch] = React.useState('');
  const schema = React.useMemo(
    () => z.object({ keys: z.array(z.string()).min(1, t('required')) }),
    [t],
  );

  const choosable = catalog.subjects.filter(
    (subject) => subject.status !== CatalogSubjectStatus.IN_CLASS,
  );
  const shown = catalog.subjects.filter((subject) => matches(subject, search));
  const shownKeys = shown
    .filter((subject) => subject.status !== CatalogSubjectStatus.IN_CLASS)
    .map((subject) => subject.key);

  const form = useAppForm({
    defaultValues: { keys: [] as string[] },
    validators: { onSubmit: zodValidator(schema) },
    onSubmit: async ({ value }) => {
      try {
        const { data } = await importSubjects({
          variables: { input: { standardId, keys: value.keys } },
        });
        const result = data?.importCatalogSubjects;
        toast.success(
          t('added', { total: (result?.created.length ?? 0) + (result?.linked.length ?? 0) }),
        );
        onClose();
      } catch (err) {
        setFormSubmitError(form, { title: t('failed'), description: errorCopy(err) });
      }
    },
  });

  return (
    <form
      noValidate
      className="flex min-h-0 flex-1 flex-col gap-4"
      onSubmit={(event) => {
        event.preventDefault();
        event.stopPropagation();
        void form.handleSubmit();
      }}
    >
      {catalog.subjects.length >= SEARCH_FROM && (
        <Input
          type="search"
          value={search}
          placeholder={t('search')}
          aria-label={t('search')}
          onChange={(event) => setSearch(event.target.value)}
          data-testid={instituteAcademics.catalogSearch}
        />
      )}
      <form.Field name="keys">
        {(field) => {
          const chosen = field.state.value;
          const setMany = (keys: string[], select: boolean) =>
            field.handleChange((current) => {
              const others = current.filter((key) => !keys.includes(key));
              return select ? [...others, ...keys] : others;
            });
          const allShown = shownKeys.length > 0 && shownKeys.every((key) => chosen.includes(key));
          const showError = field.state.meta.errors.length > 0 && chosen.length === 0;
          return (
            <>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span
                  className="text-sm text-muted-foreground"
                  aria-live="polite"
                  data-testid={instituteAcademics.catalogCount}
                >
                  {t('count', { count: chosen.length, total: choosable.length })}
                </span>
                {shownKeys.length > 0 && (
                  <Button
                    type="button"
                    variant="link"
                    size="sm"
                    className="h-auto p-0"
                    onClick={() => setMany(shownKeys, !allShown)}
                    data-testid={instituteAcademics.catalogSelectAll}
                  >
                    {t(allShown ? 'clear' : 'selectAll')}
                  </Button>
                )}
              </div>
              <div className="min-h-0 flex-1 space-y-4 overflow-y-auto">
                {shown.length === 0 && (
                  <p className="py-6 text-center text-sm text-muted-foreground">{t('noMatch')}</p>
                )}
                {catalog.catalogBoards.map((board) => {
                  const subjects = shown.filter((subject) => subject.board === board);
                  if (subjects.length === 0) return null;
                  return (
                    <FieldSet key={board} className="gap-1">
                      <FieldLegend variant="label" className="mb-0">
                        {board}
                      </FieldLegend>
                      {subjects.map((subject) => (
                        <CatalogRow
                          key={subject.key}
                          subject={subject}
                          isChosen={chosen.includes(subject.key)}
                          onChange={(isChosen) => setMany([subject.key], isChosen)}
                        />
                      ))}
                    </FieldSet>
                  );
                })}
              </div>
              {showError && (
                <FieldError data-testid={instituteAcademics.catalogRequired}>
                  {t('required')}
                </FieldError>
              )}
            </>
          );
        }}
      </form.Field>
      <form.AppForm>
        <div className="empty:hidden">
          <form.SubmitError />
        </div>
        <DialogFooter>
          <Button
            type="button"
            variant="outline"
            onClick={onClose}
            data-testid={instituteAcademics.catalogCancelBtn}
          >
            {tCommon('cancel')}
          </Button>
          <form.Subscribe selector={(state) => state.values.keys.length}>
            {(count) => (
              <form.SubmitButton
                disabled={choosable.length === 0}
                submittingLabel={t('adding')}
                testId={instituteAcademics.catalogSubmitBtn}
              >
                {t('add', { count })}
              </form.SubmitButton>
            )}
          </form.Subscribe>
        </DialogFooter>
      </form.AppForm>
    </form>
  );
}

function CatalogRow({
  subject,
  isChosen,
  onChange,
}: {
  subject: CatalogSubject;
  isChosen: boolean;
  onChange: (isChosen: boolean) => void;
}) {
  const t = useTranslations('academics.catalog');
  const tAcademics = useTranslations('academics');
  const id = React.useId();
  const isInClass = subject.status === CatalogSubjectStatus.IN_CLASS;
  const shown = subject.existing ?? subject;
  const marks = marksText(shown);
  const named = { name: subject.existing?.name ?? '' };
  const differs =
    shown.type !== subject.type ||
    shown.isMandatory !== subject.isMandatory ||
    marks !== marksText(subject);
  return (
    <div
      className="flex min-h-11 items-start gap-3 py-1.5"
      data-testid={instituteAcademics.catalogRow(subject.key)}
    >
      <Checkbox
        id={id}
        className="mt-0.5"
        checked={isInClass || isChosen}
        disabled={isInClass}
        aria-describedby={`${id}-description`}
        onCheckedChange={(checked) => onChange(checked === true)}
        data-testid={instituteAcademics.catalogCheckbox(subject.key)}
      />
      <div className="min-w-0 flex-1">
        <FieldLabel htmlFor={id} className="cursor-pointer flex-wrap font-normal">
          {subject.name}
          {subject.boardCode && (
            <code className="rounded bg-muted px-1.5 py-0.5 text-xs">{subject.boardCode}</code>
          )}
          <Badge variant="secondary" className="text-[10px]">
            {tAcademics(`subjectTypes.${shown.type}`)}
          </Badge>
          {shown.isMandatory && (
            <Badge variant="outline" className="text-[10px]">
              {tAcademics('isMandatory')}
            </Badge>
          )}
        </FieldLabel>
        <div id={`${id}-description`} className="space-y-0.5 text-xs text-muted-foreground">
          <p>{t('marks', { marks })}</p>
          {subject.status === CatalogSubjectStatus.IN_INSTITUTE && <p>{t('inInstitute', named)}</p>}
          {isInClass && <p>{t('inClass', named)}</p>}
          {differs && (
            <p data-testid={instituteAcademics.catalogDiffers(subject.key)}>
              {t('differs', {
                type: tAcademics(`subjectTypes.${subject.type}`),
                isMandatory: String(subject.isMandatory),
                marks: marksText(subject),
              })}
            </p>
          )}
        </div>
      </div>
    </div>
  );
}

function marksText(subject: NonNullable<CatalogSubject['existing']> | CatalogSubject): string {
  return [subject.theoryMarks, subject.practicalMarks, subject.internalMarks]
    .map((marks) => marks ?? 0)
    .join('/');
}
