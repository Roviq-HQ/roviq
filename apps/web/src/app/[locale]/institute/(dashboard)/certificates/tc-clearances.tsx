'use client';

import { subject } from '@casl/ability';
import {
  ErrorCode,
  holdsTcClearanceDepartment,
  type TcClearanceDepartment,
  type TcStatus,
} from '@roviq/common-types';
import { extractGraphQLErrorCode } from '@roviq/graphql';
import { useFormatDate, zodValidator } from '@roviq/i18n';
import {
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  setFormSubmitError,
  setServerFieldError,
  useAbility,
  useAppForm,
} from '@roviq/ui';
import { testIds } from '@roviq/ui/testing/testid-registry';
import { tcHelp } from '@web/help/certificates/tc.help';
import { usePersonName } from '@web/hooks/use-person-name';
import { CheckCircle2, Clock, PauseCircle, ShieldCheck } from 'lucide-react';
import { useTranslations } from 'next-intl';
import type * as React from 'react';
import { useState } from 'react';
import { toast } from 'sonner';
import { z } from 'zod';
import { tcErrorKey } from './tc-errors';
import {
  type TcClearanceEntry,
  useOverrideTcClearance,
  useRecordTcClearance,
} from './use-certificates';

const { instituteCertificatesTc } = testIds;

type ClearanceState = 'waiting' | 'cleared' | 'onHold' | 'overridden';
type DecisionMode = 'clear' | 'hold' | 'override';

const STATE_ICON: Record<ClearanceState, React.ComponentType<{ className?: string }>> = {
  waiting: Clock,
  cleared: CheckCircle2,
  onHold: PauseCircle,
  overridden: ShieldCheck,
};

const STATE_CLASS: Record<ClearanceState, string> = {
  waiting: 'text-muted-foreground',
  cleared: 'text-emerald-600',
  onHold: 'text-amber-600',
  overridden: 'text-sky-600',
};

export function clearanceState(entry: TcClearanceEntry): ClearanceState {
  if (entry.overridden) return 'overridden';
  if (entry.cleared) return 'cleared';
  return entry.decided ? 'onHold' : 'waiting';
}

/**
 * The departments a TC request waits on, each with who decided and when. While the request is
 * waiting, a department's own staff can clear it or put it on hold, and the principal can clear
 * an entry in the department's place with a written reason.
 */
export function TcClearances({
  tcId,
  status,
  clearances,
}: {
  tcId: string;
  status: TcStatus;
  clearances: TcClearanceEntry[];
}) {
  const t = useTranslations('certificates');
  const ability = useAbility();
  const [decision, setDecision] = useState<{
    mode: DecisionMode;
    department: TcClearanceDepartment;
  } | null>(null);
  const awaiting = status === 'CLEARANCE_PENDING';
  const canOverride = ability.can('manage', 'TC');

  return (
    <>
      {awaiting && (
        <p className="mb-3 text-sm text-muted-foreground">{t('tc.clearance.waitingHint')}</p>
      )}
      <ul className="space-y-2" data-testid={instituteCertificatesTc.clearanceList(tcId)}>
        {clearances.map((entry) => {
          const canDecide =
            awaiting &&
            ability.can('update', subject('TcClearance', { department: entry.department })) &&
            holdsTcClearanceDepartment(ability, entry.department);
          return (
            <ClearanceItem
              key={entry.department}
              tcId={tcId}
              entry={entry}
              canDecide={canDecide}
              canOverride={awaiting && canOverride && !entry.cleared}
              onDecide={(mode) => setDecision({ mode, department: entry.department })}
            />
          );
        })}
      </ul>

      <Dialog
        open={decision !== null}
        onOpenChange={(open) => {
          if (!open) setDecision(null);
        }}
      >
        <DialogContent className="max-w-md" data-testid={instituteCertificatesTc.clearanceDialog}>
          {decision && (
            <DecisionForm
              tcId={tcId}
              mode={decision.mode}
              department={decision.department}
              onClose={() => setDecision(null)}
            />
          )}
        </DialogContent>
      </Dialog>
    </>
  );
}

function ClearanceItem({
  tcId,
  entry,
  canDecide,
  canOverride,
  onDecide,
}: {
  tcId: string;
  entry: TcClearanceEntry;
  canDecide: boolean;
  canOverride: boolean;
  onDecide: (mode: DecisionMode) => void;
}) {
  const t = useTranslations('certificates');
  const { format } = useFormatDate();
  const personName = usePersonName();
  const state = clearanceState(entry);
  const Icon = STATE_ICON[state];
  const department = t(`tc.departments.${entry.department}`);
  const name = personName(entry.byFirstName, entry.byLastName);
  const date = entry.at ? format(new Date(entry.at), 'dd/MM/yyyy') : null;

  return (
    <li
      className="flex flex-wrap items-start justify-between gap-3 rounded border p-2"
      data-testid={instituteCertificatesTc.clearanceItem(tcId, entry.department)}
    >
      <div className="flex items-start gap-2">
        <Icon className={`mt-0.5 size-4 shrink-0 ${STATE_CLASS[state]}`} aria-hidden />
        <div className="space-y-0.5">
          <p className="text-sm font-medium">{department}</p>
          <p
            className={`text-xs font-medium ${STATE_CLASS[state]}`}
            data-testid={instituteCertificatesTc.clearanceState(tcId, entry.department)}
          >
            {t(`tc.clearanceStatus.${state}`)}
          </p>
          {date && (
            <p className="text-xs text-muted-foreground">
              {name
                ? t('tc.clearance.decidedBy', { name, date })
                : t('tc.clearance.decidedOn', { date })}
            </p>
          )}
          {entry.notes && <p className="text-xs text-muted-foreground">{entry.notes}</p>}
        </div>
      </div>
      {(canDecide || canOverride) && (
        <div className="flex flex-wrap items-center gap-2 print:hidden">
          {canDecide && !entry.cleared && (
            <Button
              size="sm"
              onClick={() => onDecide('clear')}
              title={t('tc.clearance.clearTitle', { department })}
              data-testid={instituteCertificatesTc.clearBtn(tcId, entry.department)}
            >
              {t('tc.clearance.clear')}
            </Button>
          )}
          {canDecide && !entry.overridden && (
            <Button
              size="sm"
              variant="outline"
              onClick={() => onDecide('hold')}
              title={t('tc.clearance.holdTitle', { department })}
              data-testid={instituteCertificatesTc.holdBtn(tcId, entry.department)}
            >
              {t('tc.clearance.hold')}
            </Button>
          )}
          {canOverride && (
            <Button
              size="sm"
              variant="outline"
              onClick={() => onDecide('override')}
              title={t('tc.clearance.overrideTitle', { department })}
              data-testid={instituteCertificatesTc.overrideBtn(tcId, entry.department)}
            >
              {t('tc.clearance.override')}
            </Button>
          )}
        </div>
      )}
    </li>
  );
}

const NOTE_MAX = 500;

function decisionSchema(mode: DecisionMode, t: ReturnType<typeof useTranslations<'certificates'>>) {
  const note = z.string().trim().max(NOTE_MAX, t('tc.clearance.validation.noteTooLong'));
  if (mode === 'override') {
    return z.object({ note: note.min(10, t('tc.clearance.validation.reasonTooShort')) });
  }
  if (mode === 'hold') {
    return z.object({ note: note.min(3, t('tc.clearance.validation.noteRequired')) });
  }
  return z.object({
    note: note.refine((value) => value.length === 0 || value.length >= 3, {
      message: t('tc.clearance.validation.noteTooShort'),
    }),
  });
}

/** Mounted with the dialog's content, so every opening starts from an empty note. */
function DecisionForm({
  tcId,
  mode,
  department,
  onClose,
}: {
  tcId: string;
  mode: DecisionMode;
  department: TcClearanceDepartment;
  onClose: () => void;
}) {
  const t = useTranslations('certificates');
  const [recordClearance] = useRecordTcClearance();
  const [overrideClearance] = useOverrideTcClearance();
  const departmentName = t(`tc.departments.${department}`);
  const schema = decisionSchema(mode, t);

  const form = useAppForm({
    defaultValues: { note: '' },
    validators: { onChange: zodValidator(schema), onSubmit: zodValidator(schema) },
    onSubmit: async ({ value, formApi }) => {
      const note = schema.parse(value).note;
      try {
        if (mode === 'override') {
          await overrideClearance({ variables: { input: { tcId, department, reason: note } } });
        } else {
          await recordClearance({
            variables: {
              input: { tcId, department, cleared: mode === 'clear', note: note || null },
            },
          });
        }
        toast.success(t(`tc.clearance.dialog.${mode}.success`, { department: departmentName }));
        onClose();
      } catch (err) {
        const code = extractGraphQLErrorCode(err);
        if (code === ErrorCode.VALIDATION_FAILED) {
          setServerFieldError(formApi, 'note', t('tc.errors.validation'));
          return;
        }
        setFormSubmitError(formApi, {
          title: t(`tc.clearance.dialog.${mode}.error`),
          description: t(`tc.errors.${tcErrorKey(code)}`),
        });
      }
    },
  });

  return (
    <>
      <DialogHeader>
        <DialogTitle>
          {t(`tc.clearance.dialog.${mode}.title`, { department: departmentName })}
        </DialogTitle>
        <DialogDescription>
          {t(`tc.clearance.dialog.${mode}.description`, { department: departmentName })}
        </DialogDescription>
      </DialogHeader>
      <form
        noValidate
        className="space-y-4"
        onSubmit={(event) => {
          event.preventDefault();
          event.stopPropagation();
          void form.handleSubmit();
        }}
      >
        <form.AppField name="note">
          {(field) => (
            <field.TextareaField
              label={t(`tc.clearance.dialog.${mode}.noteLabel`)}
              description={t(`tc.clearance.dialog.${mode}.noteLimit`)}
              help={mode === 'override' ? tcHelp.overrideReason : tcHelp.clearanceNote}
              rows={4}
              required={mode !== 'clear'}
              testId={instituteCertificatesTc.clearanceNoteInput}
            />
          )}
        </form.AppField>
        <form.AppForm>
          <form.SubmitError />
          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              onClick={onClose}
              data-testid={instituteCertificatesTc.clearanceCancelBtn}
            >
              {t('actions.cancel')}
            </Button>
            <form.SubmitButton
              submittingLabel={t(`tc.clearance.dialog.${mode}.submitting`)}
              testId={instituteCertificatesTc.clearanceSubmitBtn}
            >
              {t(`tc.clearance.dialog.${mode}.submit`)}
            </form.SubmitButton>
          </DialogFooter>
        </form.AppForm>
      </form>
    </>
  );
}
