'use client';

import { useAuth } from '@roviq/auth';
import {
  ERASURE_ROW_KEYS,
  type ErasureRowChoice,
  type ErasureRows,
  ErrorCode,
  RECOMMENDED_ERASURE_ROWS,
} from '@roviq/common-types';
import { extractGraphQLErrorCode, useMutation, useQuery } from '@roviq/graphql';
import {
  Alert,
  AlertDescription,
  Badge,
  Button,
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
  Checkbox,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  FieldLabelWithInfo,
  Label,
  Skeleton,
  setFormSubmitError,
  useAbility,
  useAppForm,
} from '@roviq/ui';
import { testIds } from '@roviq/ui/testing/testid-registry';
import { useStore } from '@tanstack/react-form';
import { erasureSetupHelp } from '@web/help/institute-settings/erasure-setup.help';
import { useErrorCopy } from '@web/hooks/use-error-copy';
import { Loader2 } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useEffect, useState } from 'react';
import { toast } from 'sonner';
import { AlwaysKept, ErasureNotice, LoadError, useErasureFormat } from './erasure-parts';
import {
  DATA_ERASURE_AVAILABILITY,
  DATA_ERASURE_POLICY,
  type ErasureSetup,
  SAVE_DATA_ERASURE_POLICY,
} from './erasure-queries';
import type {
  DataErasureAvailabilityQuery,
  DataErasurePolicyQuery,
  SaveDataErasurePolicyMutation,
  SaveDataErasurePolicyMutationVariables,
} from './erasure-queries.generated';

const ids = testIds.instituteErasureSetup;
const GRID = 'grid gap-2 sm:grid-cols-[1fr_9rem_9rem] sm:items-center sm:gap-4';

const rowsOf = (setup: ErasureSetup): ErasureRows =>
  ERASURE_ROW_KEYS.reduce<ErasureRows>(
    (rows, key) => {
      const saved = setup.rows.find((row) => row.key === key);
      if (saved) rows[key] = { enrolled: saved.enrolled, left: saved.left };
      return rows;
    },
    { ...RECOMMENDED_ERASURE_ROWS },
  );
const sameChoice = (a: ErasureRowChoice, b: ErasureRowChoice) =>
  a.enrolled === b.enrolled && a.left === b.left;
const sameRows = (a: ErasureRows, b: ErasureRows) =>
  ERASURE_ROW_KEYS.every((key) => sameChoice(a[key], b[key]));

/** Which data an approved request erases: chosen by the institute admin, read by the other staff. */
export function ErasureSetupCard() {
  const t = useTranslations('dataErasure');
  const { day, person } = useErasureFormat();
  // The server refuses a save in an impersonation session.
  const { isImpersonated } = useAuth();
  const canEdit = useAbility().can('update_config', 'Institute') && !isImpersonated;
  const { data, loading, refetch } = useQuery<DataErasurePolicyQuery>(DATA_ERASURE_POLICY, {
    fetchPolicy: 'cache-and-network',
  });
  const { data: availability } = useQuery<DataErasureAvailabilityQuery>(DATA_ERASURE_AVAILABILITY);
  const setup = data?.dataErasurePolicy ?? null;
  const [generation, setGeneration] = useState(0);

  return (
    <Card data-testid={ids.card}>
      <CardHeader>
        <CardTitle>{t('setup.title')}</CardTitle>
        <CardDescription>{t('setup.description')}</CardDescription>
      </CardHeader>
      <CardContent className="space-y-6">
        {!data && loading ? (
          <Skeleton className="h-64 w-full" />
        ) : !data ? (
          <LoadError
            text={t('setup.loadError')}
            testId={ids.loadError}
            onRetry={() => void refetch()}
          />
        ) : (
          <>
            {availability?.dataErasureAvailability.executionEnabled === false && (
              <ErasureNotice testId={ids.offNotice}>{t('off.staff')}</ErasureNotice>
            )}
            <p className="text-sm" data-testid={ids.status}>
              {!setup
                ? t('setup.notSet')
                : setup.savedBy
                  ? t('setup.savedBy', {
                      version: setup.version,
                      date: day(setup.savedAt),
                      name: person(setup.savedBy),
                    })
                  : t('setup.saved', { version: setup.version, date: day(setup.savedAt) })}
            </p>
            {canEdit ? (
              <SetupForm
                key={generation}
                setup={setup}
                onAdopt={() => setGeneration((n) => n + 1)}
              />
            ) : (
              <>
                <p className="text-sm text-muted-foreground" data-testid={ids.readOnly}>
                  {isImpersonated ? t('impersonated') : t('setup.readOnly')}
                </p>
                {setup && <ChoiceList rows={rowsOf(setup)} />}
              </>
            )}
            <Recommended saved={setup && rowsOf(setup)} />
            <AlwaysKept testId={ids.alwaysKeptList} />
          </>
        )}
      </CardContent>
    </Card>
  );
}

function ColumnHeads() {
  const t = useTranslations('dataErasure');
  return (
    <div className={`${GRID} hidden text-sm font-medium sm:grid`} aria-hidden="true">
      <span>{t('setup.data')}</span>
      <span>{t('state.ENROLLED')}</span>
      <span>{t('state.LEFT')}</span>
    </div>
  );
}

const NOTHING_TICKED = ERASURE_ROW_KEYS.reduce<ErasureRows>(
  (rows, key) => Object.assign(rows, { [key]: { enrolled: false, left: false } }),
  { ...RECOMMENDED_ERASURE_ROWS },
);

/**
 * Stays on the version it was opened with. A newer one (another admin saved) takes the form over
 * only while nothing is changed in it; otherwise it says so and `onAdopt` loads the newer one.
 */
function SetupForm({
  setup: latest,
  onAdopt,
}: {
  setup: ErasureSetup | null;
  onAdopt: () => void;
}) {
  const [setup] = useState(latest);
  const t = useTranslations('dataErasure');
  const errorCopy = useErrorCopy();
  const opened = setup ? rowsOf(setup) : RECOMMENDED_ERASURE_ROWS;
  const [review, setReview] = useState<ErasureRows | null>(null);
  const [refused, setRefused] = useState(false);
  const [save, { loading: saving, client }] = useMutation<
    SaveDataErasurePolicyMutation,
    SaveDataErasurePolicyMutationVariables
  >(SAVE_DATA_ERASURE_POLICY, {
    update: (cache, { data }) => {
      if (!data) return;
      cache.writeQuery<DataErasurePolicyQuery>({
        query: DATA_ERASURE_POLICY,
        data: { dataErasurePolicy: data.saveDataErasurePolicy },
      });
      // Open previews and the availability were built from the setup before.
      cache.evict({ fieldName: 'dataErasurePreview' });
      cache.evict({ fieldName: 'dataErasureAvailability' });
    },
  });

  const form = useAppForm({
    defaultValues: opened,
    onSubmit: ({ value }) => setReview(value),
  });

  const changed = useStore(form.store, (state) => !sameRows(state.values, opened));
  const newer = (latest?.version ?? 0) !== (setup?.version ?? 0);
  useEffect(() => {
    if (newer && !changed && !refused && !saving) onAdopt();
  }, [newer, changed, refused, saving, onAdopt]);

  const store = async (rows: ErasureRows) => {
    try {
      await save({
        variables: {
          input: {
            rows: ERASURE_ROW_KEYS.map((key) => ({ key, ...rows[key] })),
            expectedVersion: setup?.version ?? 0,
          },
        },
      });
      toast.success(t('setup.savedToast'));
      onAdopt();
    } catch (err) {
      setReview(null);
      const stale = extractGraphQLErrorCode(err) === ErrorCode.CONCURRENT_MODIFICATION;
      if (stale) {
        setRefused(true);
        void client.refetchQueries({ include: [DATA_ERASURE_POLICY] });
      }
      setFormSubmitError(form, {
        title: t('setup.saveFailed'),
        description: stale ? t('setup.changedMeanwhile') : errorCopy(err),
      });
    }
  };

  return (
    <>
      <form
        noValidate
        className="space-y-4"
        data-testid={ids.form}
        onSubmit={(event) => {
          event.preventDefault();
          event.stopPropagation();
          void form.handleSubmit();
        }}
      >
        <FieldLabelWithInfo help={erasureSetupHelp.columns}>{t('setup.choose')}</FieldLabelWithInfo>
        <ColumnHeads />
        <ul className="space-y-3 sm:space-y-0 sm:divide-y">
          {ERASURE_ROW_KEYS.map((key) => (
            <form.Field key={key} name={key}>
              {(field) => (
                <RowChoice
                  rowKey={key}
                  choice={field.state.value}
                  onChange={(choice) => field.handleChange(choice)}
                />
              )}
            </form.Field>
          ))}
        </ul>
        <p className="text-sm text-muted-foreground">{t('setup.implied')}</p>
        {(!setup || changed) && (
          <p className="text-sm font-medium" role="status" data-testid={ids.unsavedNotice}>
            {changed ? t('setup.unsaved') : t('setup.prefilled')}
          </p>
        )}
        {newer && (changed || refused) && !saving && (
          <Alert data-testid={ids.newerNotice}>
            <AlertDescription className="flex flex-wrap items-center gap-2">
              {t('setup.newer')}
              <Button
                type="button"
                variant="outline"
                size="sm"
                title={t('setup.loadNewer')}
                onClick={onAdopt}
                data-testid={ids.loadNewerBtn}
              >
                {t('setup.loadNewer')}
              </Button>
            </AlertDescription>
          </Alert>
        )}
        <form.AppForm>
          <form.SubmitError />
          <div className="flex flex-wrap justify-end gap-2">
            <Button
              type="button"
              variant="outline"
              title={t('setup.useRecommended')}
              onClick={() => {
                for (const key of ERASURE_ROW_KEYS) {
                  form.setFieldValue(key, RECOMMENDED_ERASURE_ROWS[key]);
                }
              }}
              data-testid={ids.useRecommendedBtn}
            >
              {t('setup.useRecommended')}
            </Button>
            <form.SubmitButton testId={ids.saveBtn}>{t('setup.save')}</form.SubmitButton>
          </div>
        </form.AppForm>
      </form>
      <Dialog open={review !== null} onOpenChange={(open) => !open && !saving && setReview(null)}>
        <DialogContent data-testid={ids.confirmDialog}>
          <DialogHeader>
            <DialogTitle>{t('setup.confirm.title')}</DialogTitle>
            <DialogDescription>
              {review &&
                (setup
                  ? changesOf(opened, review, t)
                  : `${t('setup.confirm.first')} ${changesOf(NOTHING_TICKED, review, t)}`)}
            </DialogDescription>
          </DialogHeader>
          <p className="text-sm">{t('setup.confirm.approved')}</p>
          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              title={t('setup.confirm.back')}
              disabled={saving}
              onClick={() => setReview(null)}
              data-testid={ids.confirmBackBtn}
            >
              {t('setup.confirm.back')}
            </Button>
            <Button
              type="button"
              title={t('setup.confirm.confirm')}
              disabled={saving}
              onClick={() => {
                if (review) void store(review);
              }}
              data-testid={ids.confirmBtn}
            >
              {saving && <Loader2 className="size-4 animate-spin" aria-hidden="true" />}
              {t('setup.confirm.confirm')}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}

function changesOf(
  before: ErasureRows,
  after: ErasureRows,
  t: ReturnType<typeof useTranslations<'dataErasure'>>,
): string {
  const count = (test: (key: (typeof ERASURE_ROW_KEYS)[number]) => boolean) =>
    ERASURE_ROW_KEYS.filter(test).length;
  const enrolledOn = count((key) => after[key].enrolled && !before[key].enrolled);
  const leftOn = count((key) => after[key].left && !before[key].left);
  const off =
    count((key) => before[key].enrolled && !after[key].enrolled) +
    count((key) => before[key].left && !after[key].left);
  const parts = [
    enrolledOn > 0 && t('setup.confirm.enrolledOn', { count: enrolledOn }),
    leftOn > 0 && t('setup.confirm.leftOn', { count: leftOn }),
    off > 0 && t('setup.confirm.turnedOff', { count: off }),
  ].filter(Boolean);
  return parts.length > 0 ? parts.join(' ') : t('setup.confirm.none');
}

/** One kind of data: a card with written labels on a phone, a table row from `sm` up. */
function RowChoice({
  rowKey,
  choice,
  onChange,
}: {
  rowKey: (typeof ERASURE_ROW_KEYS)[number];
  choice: ErasureRowChoice;
  onChange: (choice: ErasureRowChoice) => void;
}) {
  const t = useTranslations('dataErasure');
  const row = t(`rows.${rowKey}`);
  const enrolledId = ids.enrolledCheckbox(rowKey);
  const leftId = ids.leftCheckbox(rowKey);
  return (
    <li
      className={`${GRID} rounded-md border p-3 sm:rounded-none sm:border-0 sm:px-0`}
      data-testid={ids.row(rowKey)}
    >
      <span className="text-sm font-medium sm:font-normal">{row}</span>
      <span className="flex min-h-11 items-center gap-2">
        <Checkbox
          id={enrolledId}
          aria-label={t('setup.enrolledLabel', { row })}
          checked={choice.enrolled}
          onCheckedChange={(checked) =>
            onChange(
              checked === true
                ? { enrolled: true, left: true }
                : { enrolled: false, left: choice.left },
            )
          }
          data-testid={enrolledId}
        />
        <Label htmlFor={enrolledId} className="sm:hidden">
          {t('state.ENROLLED')}
        </Label>
      </span>
      <span className="flex min-h-11 items-center gap-2">
        <Checkbox
          id={leftId}
          aria-label={t('setup.leftLabel', { row })}
          checked={choice.left}
          disabled={choice.enrolled}
          title={choice.enrolled ? t('setup.implied') : undefined}
          onCheckedChange={(checked) =>
            onChange({ enrolled: choice.enrolled, left: checked === true })
          }
          data-testid={leftId}
        />
        <Label htmlFor={leftId} className="sm:hidden">
          {t('state.LEFT')}
        </Label>
      </span>
    </li>
  );
}

function ChoiceList({ rows, saved }: { rows: ErasureRows; saved?: ErasureRows | null }) {
  const t = useTranslations('dataErasure');
  const answer = (value: boolean) => t(value ? 'yes' : 'no');
  return (
    <>
      <ColumnHeads />
      <ul className="space-y-3 sm:space-y-0 sm:divide-y">
        {ERASURE_ROW_KEYS.map((key) => (
          <li
            key={key}
            className={`${GRID} rounded-md border p-3 text-sm sm:rounded-none sm:border-0 sm:px-0`}
            data-testid={saved === undefined ? ids.row(key) : ids.recommendedRow(key)}
          >
            <span className="flex flex-wrap items-center gap-2">
              {t(`rows.${key}`)}
              {saved && !sameChoice(saved[key], rows[key]) && (
                <Badge variant="outline">{t('setup.recommended.differs')}</Badge>
              )}
            </span>
            <span>
              <span className="text-muted-foreground sm:sr-only">{t('state.ENROLLED')}: </span>
              {answer(rows[key].enrolled)}
            </span>
            <span>
              <span className="text-muted-foreground sm:sr-only">{t('state.LEFT')}: </span>
              {answer(rows[key].left)}
            </span>
          </li>
        ))}
      </ul>
    </>
  );
}

function Recommended({ saved }: { saved: ErasureRows | null }) {
  const t = useTranslations('dataErasure');
  return (
    <div className="space-y-3" data-testid={ids.recommendedTable}>
      <p className="text-sm font-medium">{t('setup.recommended.title')}</p>
      <p className="text-sm text-muted-foreground">{t('setup.recommended.description')}</p>
      <ChoiceList rows={RECOMMENDED_ERASURE_ROWS} saved={saved} />
    </div>
  );
}
