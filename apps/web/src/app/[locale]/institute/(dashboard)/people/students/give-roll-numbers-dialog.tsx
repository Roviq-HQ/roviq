'use client';

import { ErrorCode, ROLL_NUMBER_ORDER_VALUES, type RollNumberOrder } from '@roviq/common-types';
import { extractGraphQLErrorCode } from '@roviq/graphql';
import { Button, FieldLegend, FieldSet } from '@roviq/ui';
import { testIds } from '@roviq/ui/testing/testid-registry';
import { useTranslations } from 'next-intl';
import * as React from 'react';
import { toast } from 'sonner';
import { ResponsiveDialog } from './placement-dialogs';
import { useRenumberSectionRollNumbers, useSectionEnrolledCount } from './use-students';

const { instituteStudents } = testIds;

/** Refusals with copy of their own; anything else gets the general one. */
const KNOWN_ERRORS = [
  ErrorCode.ROLL_NUMBER_TAKEN,
  ErrorCode.ACADEMIC_YEAR_CLOSED,
  ErrorCode.FORBIDDEN,
  ErrorCode.SECTION_NOT_FOUND,
] as const;
type KnownError = (typeof KNOWN_ERRORS)[number] | 'UNKNOWN';

function knownError(err: unknown): KnownError {
  const code = extractGraphQLErrorCode(err);
  return KNOWN_ERRORS.find((known) => known === code) ?? 'UNKNOWN';
}

/** Gives the section's enrolled students of the year the roll numbers 1, 2, 3 … */
export function GiveRollNumbersDialog({
  open,
  onOpenChange,
  sectionId,
  academicYearId,
  sectionLabel,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  sectionId: string;
  academicYearId: string;
  sectionLabel: string;
}) {
  const t = useTranslations('students');
  const [renumber, { loading }] = useRenumberSectionRollNumbers();
  const { count } = useSectionEnrolledCount(sectionId, academicYearId, { skip: !open });
  const [order, setOrder] = React.useState<RollNumberOrder>('NAME');
  const [error, setError] = React.useState<KnownError | null>(null);

  React.useEffect(() => {
    if (open) {
      setOrder('NAME');
      setError(null);
    }
  }, [open]);

  const handleConfirm = async () => {
    setError(null);
    try {
      const result = await renumber({ variables: { input: { sectionId, academicYearId, order } } });
      toast.success(
        t('rollNumbers.success', {
          count: result.data?.renumberSectionRollNumbers ?? 0,
          section: sectionLabel,
        }),
      );
      onOpenChange(false);
    } catch (err) {
      setError(knownError(err));
    }
  };

  return (
    <ResponsiveDialog
      open={open}
      onOpenChange={onOpenChange}
      title={t('rollNumbers.dialogTitle', { section: sectionLabel })}
      description={t('rollNumbers.dialogDescription')}
      testId={instituteStudents.giveRollNumbersDialog}
      footer={
        <>
          <Button
            variant="outline"
            onClick={() => onOpenChange(false)}
            disabled={loading}
            data-testid={instituteStudents.giveRollNumbersCancelBtn}
          >
            {t('rollNumbers.cancel')}
          </Button>
          <Button
            onClick={handleConfirm}
            disabled={loading}
            data-testid={instituteStudents.giveRollNumbersConfirmBtn}
          >
            {loading ? t('rollNumbers.saving') : t('rollNumbers.confirm')}
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        <FieldSet>
          <FieldLegend>{t('rollNumbers.orderLabel')}</FieldLegend>
          <div
            className="grid gap-2"
            role="radiogroup"
            aria-label={t('rollNumbers.orderLabel')}
            data-testid={instituteStudents.giveRollNumbersOrderSelect}
          >
            {ROLL_NUMBER_ORDER_VALUES.map((option) => (
              <Button
                key={option}
                type="button"
                role="radio"
                aria-checked={order === option}
                variant={order === option ? 'default' : 'outline'}
                className="h-auto justify-start py-2 text-start"
                title={t(`rollNumbers.orders.${option}`)}
                onClick={() => setOrder(option)}
                data-testid={instituteStudents.giveRollNumbersOrderOption(option)}
              >
                {t(`rollNumbers.orders.${option}`)}
              </Button>
            ))}
          </div>
        </FieldSet>

        <p className="text-sm" data-testid={instituteStudents.giveRollNumbersCount}>
          {count === null ? t('rollNumbers.counting') : t('rollNumbers.count', { count })}
        </p>
        <p className="text-sm text-muted-foreground">{t('rollNumbers.replaces')}</p>

        {error && (
          <div
            role="alert"
            className="rounded-md border border-destructive/40 bg-destructive/5 p-3 text-sm"
            data-testid={instituteStudents.giveRollNumbersError}
          >
            <p className="font-medium text-destructive">
              {t(`rollNumbers.errors.${error}.title`, { section: sectionLabel })}
            </p>
            <p className="mt-1">{t(`rollNumbers.errors.${error}.body`)}</p>
          </div>
        )}
      </div>
    </ResponsiveDialog>
  );
}
