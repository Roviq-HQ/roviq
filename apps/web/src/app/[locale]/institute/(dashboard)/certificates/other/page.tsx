'use client';

import {
  AcademicStatus,
  CERTIFICATE_TEMPLATE_TYPE_VALUES,
  type CertificateStatus,
  isCertificateSystemField,
} from '@roviq/common-types';
import { useI18nField, useRouter as useLocaleRouter, zodValidator } from '@roviq/i18n';
import {
  Alert,
  AlertDescription,
  Badge,
  Button,
  Can,
  DataTable,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  Empty,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
  Field,
  FieldGroup,
  FieldLabel,
  Input,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  setFormSubmitError,
  useAppForm,
  useDebounce,
} from '@roviq/ui';
import { testIds } from '@roviq/ui/testing/testid-registry';
import { useStore } from '@tanstack/react-form';
import type { ColumnDef } from '@tanstack/react-table';
import { otherCertificateHelp } from '@web/help/certificates/other-certificate.help';
import { useErrorCopy } from '@web/hooks/use-error-copy';
import { usePersonName } from '@web/hooks/use-person-name';
import { useRoleName } from '@web/hooks/use-role-name';
import {
  AlertCircle,
  Award,
  Check,
  CheckCircle2,
  Clock,
  FileText,
  Plus,
  RotateCw,
  X,
  XCircle,
} from 'lucide-react';
import { useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import * as React from 'react';
import { toast } from 'sonner';
import { z } from 'zod';
import { certificateErrorCopy } from '../certificate-errors';
import { useCertificateTemplate } from '../use-certificate-templates';
import {
  type CertificateNode,
  useApproveCertificate,
  useCertificates,
  useCertificateTemplateFields,
  useCertificateTemplates,
  useIssueCertificate,
  usePreviewCertificate,
  useRejectCertificate,
  useRequestCertificate,
  useStudentPicker,
} from '../use-certificates';

const { instituteCertificatesOther } = testIds;
/** Every certificate type issued from a template; the transfer certificate has its own page. */
const CERTIFICATE_TYPES = CERTIFICATE_TEMPLATE_TYPE_VALUES.filter(
  (type) => type !== 'TRANSFER_CERTIFICATE',
);
type CertificateType = (typeof CERTIFICATE_TYPES)[number];

/** Statuses that `issueCertificate` accepts. */
const ISSUABLE: ReadonlySet<CertificateStatus> = new Set<CertificateStatus>(['DRAFT', 'APPROVED']);

const STATUS_CLASS: Record<CertificateStatus, string> = {
  DRAFT: 'bg-blue-100 text-blue-700 dark:bg-blue-900 dark:text-blue-300',
  PENDING_APPROVAL: 'bg-amber-100 text-amber-700 dark:bg-amber-900 dark:text-amber-300',
  APPROVED: 'bg-sky-100 text-sky-700 dark:bg-sky-900 dark:text-sky-300',
  ISSUED: 'bg-emerald-100 text-emerald-700 dark:bg-emerald-900 dark:text-emerald-300',
  CANCELLED: 'bg-gray-100 text-gray-700 dark:bg-gray-800 dark:text-gray-300',
};

const STATUS_ICON: Record<CertificateStatus, React.ComponentType<{ className?: string }>> = {
  DRAFT: Clock,
  PENDING_APPROVAL: Clock,
  APPROVED: CheckCircle2,
  ISSUED: CheckCircle2,
  CANCELLED: XCircle,
};

function formatDdMmYyyy(dateStr: string): string {
  const d = new Date(dateStr);
  return `${String(d.getDate()).padStart(2, '0')}/${String(d.getMonth() + 1).padStart(2, '0')}/${d.getFullYear()}`;
}

export default function OtherCertificatesPage() {
  const t = useTranslations('certificates');
  const router = useLocaleRouter();
  const [activeType, setActiveType] = React.useState<CertificateType>('BONAFIDE_CERTIFICATE');
  const [issueOpen, setIssueOpen] = React.useState(false);

  return (
    <Can I="read" a="Certificate" passThrough>
      {(allowed: boolean) =>
        allowed ? (
          <div className="space-y-4">
            <div className="flex flex-wrap items-start justify-between gap-4">
              <div>
                <h1
                  className="text-2xl font-bold tracking-tight"
                  data-testid={instituteCertificatesOther.title}
                >
                  {t('other.title')}
                </h1>
                <p className="text-muted-foreground">{t('other.description')}</p>
              </div>
              <div className="flex flex-wrap gap-2">
                <Can I="update" a="CertificateTemplate">
                  <Button
                    variant="outline"
                    title={t('other.templatesButtonTitle')}
                    onClick={() => router.push('/certificates/templates')}
                    data-testid={instituteCertificatesOther.templatesBtn}
                  >
                    <FileText className="size-4" aria-hidden="true" />
                    {t('other.templatesButton')}
                  </Button>
                </Can>
                <Can I="create" a="Certificate">
                  <Button onClick={() => setIssueOpen(true)}>
                    <Plus className="size-4" />
                    {t('other.issueButton', {
                      type: t(`types.${activeType}`, { default: activeType }),
                    })}
                  </Button>
                </Can>
              </div>
            </div>

            <div className="max-w-xs space-y-1">
              <span className="text-sm font-medium" id="cert-type-label">
                {t('other.typeLabel')}
              </span>
              <Select value={activeType} onValueChange={(v) => setActiveType(v as CertificateType)}>
                <SelectTrigger
                  aria-labelledby="cert-type-label"
                  data-testid={instituteCertificatesOther.typeSelect}
                >
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {CERTIFICATE_TYPES.map((type) => (
                    <SelectItem key={type} value={type}>
                      {t(`types.${type}`, { default: type })}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>

            <CertificateTypeTable type={activeType} />

            <IssueCertificateDialog
              open={issueOpen}
              onOpenChange={setIssueOpen}
              defaultType={activeType}
            />
          </div>
        ) : null
      }
    </Can>
  );
}

function CertificateTypeTable({ type }: { type: CertificateType }) {
  const t = useTranslations('certificates');
  const router = useRouter();
  const [issueCertificate] = useIssueCertificate();
  const [approveCertificate] = useApproveCertificate();
  const { certificates, loading } = useCertificates({ type });
  const personName = usePersonName();
  const roleName = useRoleName();
  const [rejecting, setRejecting] = React.useState<CertificateNode | null>(null);

  const handleIssue = React.useCallback(
    async (id: string) => {
      try {
        await issueCertificate({ variables: { id } });
        toast.success(t('other.issueSuccess'));
      } catch (err) {
        toast.error(t('other.issueError'), { description: certificateErrorCopy(t, err) });
      }
    },
    [issueCertificate, t],
  );

  const handleApprove = React.useCallback(
    async (id: string) => {
      try {
        await approveCertificate({ variables: { id } });
        toast.success(t('other.approveSuccess'));
      } catch (err) {
        toast.error(t('other.approveError'), { description: certificateErrorCopy(t, err) });
      }
    },
    [approveCertificate, t],
  );

  /** Where the certificate is in its approval chain, in words. */
  const approvalText = React.useCallback(
    (certificate: CertificateNode): string => {
      const approvals = certificate.approvals;
      if (approvals.length === 0) return t('other.approval.none');
      const name = (a: (typeof approvals)[number]) =>
        a.roleName ? roleName(a.roleName) : t('other.approval.deletedRole');
      const rejected = approvals.find((a) => a.decision === 'REJECTED');
      if (rejected) {
        return t('other.approval.rejected', {
          role: name(rejected),
          reason: rejected.reason ?? '',
        });
      }
      const open = approvals.find((a) => a.decision === null);
      if (!open) return t('other.approval.approved');
      return certificate.awaitingCaller
        ? t('other.approval.waitingYou', { role: name(open) })
        : t('other.approval.waiting', { role: name(open) });
    },
    [t, roleName],
  );

  const columns = React.useMemo<ColumnDef<CertificateNode>[]>(
    () => [
      {
        accessorKey: 'serialNumber',
        header: t('columns.serialNumber'),
        cell: ({ row }) => (
          <span className="font-mono text-xs font-medium">{row.original.serialNumber}</span>
        ),
      },
      {
        id: 'student',
        header: t('columns.student'),
        cell: ({ row }) => {
          const { id, studentProfileId, studentAdmissionNumber } = row.original;
          if (!studentProfileId) return <span className="text-sm text-muted-foreground">—</span>;
          const name = personName(row.original.studentFirstName, row.original.studentLastName);
          if (!name) {
            return (
              <span
                className="text-sm text-muted-foreground"
                data-testid={instituteCertificatesOther.student(id)}
              >
                {t('columns.unknownStudent')}
              </span>
            );
          }
          return (
            <div
              className="flex flex-col items-start"
              data-testid={instituteCertificatesOther.student(id)}
            >
              <Button
                variant="link"
                size="xs"
                className="h-auto px-0 text-sm"
                title={t('columns.openStudent')}
                onClick={(e) => {
                  e.stopPropagation();
                  router.push(`/people/students/${studentProfileId}`);
                }}
              >
                {name}
              </Button>
              {studentAdmissionNumber && (
                <span className="text-xs text-muted-foreground">
                  {t('columns.admissionNumber', { number: studentAdmissionNumber })}
                </span>
              )}
            </div>
          );
        },
      },
      {
        accessorKey: 'purpose',
        header: t('columns.purpose'),
        cell: ({ row }) => (
          <span className="block max-w-xs truncate text-sm text-muted-foreground">
            {row.original.purpose ?? '—'}
          </span>
        ),
      },
      {
        accessorKey: 'status',
        header: t('columns.status'),
        cell: ({ row }) => {
          const status = row.original.status;
          const Icon = STATUS_ICON[status];
          return (
            <Badge
              variant="secondary"
              className={`inline-flex items-center gap-1 ${STATUS_CLASS[status]}`}
            >
              <Icon className="size-3.5" />
              {t(`certificateStatuses.${status}`)}
            </Badge>
          );
        },
      },
      {
        id: 'approval',
        header: t('other.approval.column'),
        cell: ({ row }) => (
          <span
            className="block max-w-xs text-sm text-muted-foreground"
            data-testid={instituteCertificatesOther.approval(row.original.id)}
          >
            {approvalText(row.original)}
          </span>
        ),
      },
      {
        accessorKey: 'createdAt',
        header: t('columns.issuedDate'),
        cell: ({ row }) => (
          <span className="text-sm text-muted-foreground">
            {formatDdMmYyyy(row.original.createdAt)}
          </span>
        ),
      },
      {
        id: 'actions',
        header: '',
        cell: ({ row }) => {
          const { id, status, awaitingCaller } = row.original;
          if (ISSUABLE.has(status)) {
            return (
              <Can I="manage" a="Certificate">
                <Button
                  size="sm"
                  title={t('other.issueTitle')}
                  onClick={(e) => {
                    e.stopPropagation();
                    void handleIssue(id);
                  }}
                  data-testid={instituteCertificatesOther.issueBtn(id)}
                >
                  {t('other.issue')}
                </Button>
              </Can>
            );
          }
          if (status !== 'PENDING_APPROVAL' || !awaitingCaller) return null;
          return (
            <div className="flex gap-2">
              <Can I="approve" a="Certificate">
                <Button
                  size="sm"
                  title={t('other.approveTitle')}
                  onClick={(e) => {
                    e.stopPropagation();
                    void handleApprove(id);
                  }}
                  data-testid={instituteCertificatesOther.approveBtn(id)}
                >
                  <Check className="size-4" aria-hidden="true" />
                  {t('other.approve')}
                </Button>
              </Can>
              <Can I="reject" a="Certificate">
                <Button
                  size="sm"
                  variant="outline"
                  title={t('other.rejectTitle')}
                  onClick={(e) => {
                    e.stopPropagation();
                    setRejecting(row.original);
                  }}
                  data-testid={instituteCertificatesOther.rejectBtn(id)}
                >
                  <X className="size-4" aria-hidden="true" />
                  {t('other.reject')}
                </Button>
              </Can>
            </div>
          );
        },
      },
    ],
    [t, router, handleIssue, handleApprove, personName, approvalText],
  );

  return (
    <>
      <RejectCertificateDialog certificate={rejecting} onClose={() => setRejecting(null)} />
      <DataTable
        columns={columns}
        data={certificates}
        isLoading={loading && certificates.length === 0}
        stickyFirstColumn
        skeletonRows={6}
        emptyState={
          <Empty className="py-12">
            <EmptyHeader>
              <EmptyMedia variant="icon">
                <Award />
              </EmptyMedia>
              <EmptyTitle>{t('other.empty.noData')}</EmptyTitle>
              <EmptyDescription>{t('other.empty.noDataDescription')}</EmptyDescription>
            </EmptyHeader>
          </Empty>
        }
      />
    </>
  );
}

// ─── Reject dialog ──────────────────────────────────────────────────────────

function RejectCertificateDialog({
  certificate,
  onClose,
}: {
  certificate: CertificateNode | null;
  onClose: () => void;
}) {
  const t = useTranslations('certificates');
  const [rejectCertificate] = useRejectCertificate();
  const schema = React.useMemo(
    () =>
      z.object({
        reason: z.string().trim().min(3, t('other.rejectDialog.reasonRequired')).max(500),
      }),
    [t],
  );
  const form = useAppForm({
    defaultValues: { reason: '' },
    validators: { onChange: zodValidator(schema), onSubmit: zodValidator(schema) },
    onSubmit: async ({ value, formApi }) => {
      if (!certificate) return;
      try {
        await rejectCertificate({
          variables: { input: { id: certificate.id, reason: schema.parse(value).reason } },
        });
        toast.success(t('other.rejectSuccess'));
        onClose();
      } catch (err) {
        setFormSubmitError(formApi, {
          title: t('other.rejectDialog.failed'),
          description: certificateErrorCopy(t, err),
        });
      }
    },
  });

  React.useEffect(() => {
    if (!certificate) form.reset({ reason: '' });
  }, [certificate, form]);

  return (
    <Dialog open={certificate !== null} onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>
            {t('other.rejectDialog.title', { serial: certificate?.serialNumber ?? '' })}
          </DialogTitle>
          <DialogDescription>{t('other.rejectDialog.description')}</DialogDescription>
        </DialogHeader>
        <form
          noValidate
          onSubmit={(e) => {
            e.preventDefault();
            e.stopPropagation();
            void form.handleSubmit();
          }}
          className="space-y-4"
        >
          <form.AppField name="reason">
            {(field) => (
              <field.TextareaField
                label={t('other.rejectDialog.reasonLabel')}
                placeholder={t('other.rejectDialog.reasonPlaceholder')}
                rows={3}
                maxLength={500}
                testId={instituteCertificatesOther.rejectReason}
              />
            )}
          </form.AppField>
          <DialogFooter className="flex-col gap-2 sm:flex-row sm:items-center">
            <form.AppForm>
              <form.SubmitError />
            </form.AppForm>
            <Button type="button" variant="outline" onClick={onClose}>
              {t('actions.cancel')}
            </Button>
            <form.AppForm>
              <form.SubmitButton
                variant="destructive"
                testId={instituteCertificatesOther.rejectSubmitBtn}
                submittingLabel={t('other.rejectDialog.submitting')}
              >
                {t('other.rejectDialog.submit')}
              </form.SubmitButton>
            </form.AppForm>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

// ─── Issue Certificate Dialog ───────────────────────────────────────────────

function buildIssueCertSchema(t: ReturnType<typeof useTranslations<'certificates'>>) {
  return z.object({
    templateId: z.string().min(1, t('other.dialog.errors.templateRequired')),
    studentProfileId: z.string().min(1, t('other.dialog.errors.studentRequired')),
    purpose: z.string().trim().min(3, t('other.dialog.errors.purposeRequired')),
  });
}
type IssueCertFormValues = z.input<ReturnType<typeof buildIssueCertSchema>> & {
  /** Values of the chosen template's own fields, by key. */
  fieldValues: Record<string, string>;
};

const ISSUE_CERT_DEFAULTS: IssueCertFormValues = {
  templateId: '',
  studentProfileId: '',
  purpose: '',
  fieldValues: {},
};

function IssueCertificateDialog({
  open,
  onOpenChange,
  defaultType,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  defaultType: CertificateType;
}) {
  const t = useTranslations('certificates');
  const resolveI18n = useI18nField();
  const [studentSearch, setStudentSearch] = React.useState('');
  const debouncedSearch = useDebounce(studentSearch, 250);
  // A student who has left (TC issued, passed out) is no longer offered, as in the TC dialog.
  const { data: studentsData } = useStudentPicker(debouncedSearch, {
    academicStatus: [AcademicStatus.ENROLLED],
  });
  const [requestCertificate] = useRequestCertificate();
  const [previewHtml, setPreviewHtml] = React.useState<string | null>(null);
  const [previewOpen, setPreviewOpen] = React.useState(false);
  const [runPreview, { loading: previewLoading }] = usePreviewCertificate();
  const {
    data: templatesData,
    loading: templatesLoading,
    error: templatesError,
    refetch: refetchTemplates,
  } = useCertificateTemplates(defaultType);
  const errorCopy = useErrorCopy();
  const tError = useTranslations('error');
  const templates = templatesData?.listCertificateTemplates ?? [];
  const issueCertSchema = React.useMemo(() => buildIssueCertSchema(t), [t]);
  const roleName = useRoleName();
  const typedFieldsRef = React.useRef<ReadonlyArray<{ key: string }>>([]);

  const form = useAppForm({
    defaultValues: ISSUE_CERT_DEFAULTS,
    validators: {
      onChange: zodValidator(issueCertSchema.passthrough()),
      onSubmit: zodValidator(issueCertSchema.passthrough()),
    },
    onSubmit: async ({ value, formApi }) => {
      const parsed = issueCertSchema.parse(value);
      const fieldValues = typedFieldsRef.current.map(({ key }) => ({
        key,
        value: value.fieldValues[key]?.trim() ?? '',
      }));
      try {
        await requestCertificate({ variables: { input: { ...parsed, fieldValues } } });
        toast.success(t('other.requestSuccess'));
        onOpenChange(false);
      } catch (err) {
        setFormSubmitError(formApi, {
          title: t('other.dialog.requestFailed'),
          description: certificateErrorCopy(t, err),
        });
      }
    },
  });

  // Cascading-dropdown dependencies — render-prop trees can't read sibling
  // state without `useStore`.
  const templateId = useStore(
    form.store,
    (state) => (state.values as IssueCertFormValues).templateId,
  );
  const studentProfileId = useStore(
    form.store,
    (state) => (state.values as IssueCertFormValues).studentProfileId,
  );
  const purpose = useStore(form.store, (state) => (state.values as IssueCertFormValues).purpose);

  const { data: fieldsData } = useCertificateTemplateFields(templateId || null);
  const { data: detailsData } = useCertificateTemplate(templateId || null);
  const details = detailsData?.certificateTemplate ?? null;
  const typedFields = details?.fields ?? [];
  typedFieldsRef.current = typedFields;
  // Roviq's own fields are shown read-only; the template's own fields are typed below.
  const templateFields = (fieldsData?.getCertificateTemplateFields ?? []).filter(
    isCertificateSystemField,
  );

  React.useEffect(() => {
    if (!open) {
      form.reset(ISSUE_CERT_DEFAULTS);
      setStudentSearch('');
      setPreviewHtml(null);
      setPreviewOpen(false);
    }
  }, [open, form]);

  const students = studentsData?.listStudents.edges.map((e) => e.node) ?? [];
  const selectedStudent = students.find((s) => s.id === studentProfileId) ?? null;

  /**
   * Resolves a placeholder field name against the selected student and
   * form purpose. Matches the backend `previewCertificate` substitution
   * so the auto-populate preview lines up with the eventual rendered PDF.
   */
  const resolveFieldValue = React.useCallback(
    (field: string): string => {
      if (!selectedStudent) return '';
      const fn = resolveI18n(selectedStudent.firstName) ?? '';
      const ln = resolveI18n(selectedStudent.lastName) ?? '';
      switch (field) {
        case 'studentName':
          return `${fn} ${ln}`.trim();
        case 'firstName':
          return fn;
        case 'lastName':
          return ln;
        case 'admissionNumber':
          return selectedStudent.admissionNumber ?? '';
        case 'class':
          return resolveI18n(selectedStudent.currentStandardName) ?? '';
        case 'section':
          return resolveI18n(selectedStudent.currentSectionName) ?? '';
        case 'dateOfIssue':
          return new Date().toISOString().split('T')[0] ?? '';
        case 'purpose':
          return purpose ?? '';
        default:
          return '';
      }
    },
    [selectedStudent, resolveI18n, purpose],
  );

  const handlePreview = async () => {
    if (!templateId || !studentProfileId) {
      toast.error(t('other.dialog.previewMissing'));
      return;
    }
    try {
      const result = await runPreview({
        variables: {
          input: {
            templateId,
            studentProfileId,
            purpose: purpose || undefined,
            fieldValues: typedFields
              .map(({ key }) => ({ key, value: form.state.values.fieldValues[key] ?? '' }))
              .filter((entry) => entry.value.trim().length > 0),
          },
        },
      });
      const html = result.data?.previewCertificate ?? '';
      setPreviewHtml(html);
      setPreviewOpen(true);
    } catch (err) {
      toast.error(t('other.dialog.previewError'), { description: certificateErrorCopy(t, err) });
    }
  };

  const templateOptions = React.useMemo(() => {
    if (templates.length === 0 && !templatesLoading) {
      return [
        {
          value: '__none__',
          label: t('other.dialog.noTemplates', {
            type: t(`types.${defaultType}`, { default: defaultType }),
          }),
          disabled: true,
        },
      ];
    }
    return templates.map((template) => ({
      value: template.id,
      label: resolveI18n(template.name),
    }));
  }, [templates, templatesLoading, t, defaultType, resolveI18n]);

  const studentOptions = React.useMemo(() => {
    const opts: Array<{ value: string; label: string; disabled?: boolean }> = [];
    if (students.length === 0) {
      opts.push({ value: '__none__', label: t('other.dialog.noStudents'), disabled: true });
      return opts;
    }
    for (const s of students) {
      const name = [resolveI18n(s.firstName), resolveI18n(s.lastName)].filter(Boolean).join(' ');
      opts.push({ value: s.id, label: `${s.admissionNumber} · ${name}` });
    }
    return opts;
  }, [students, resolveI18n, t]);

  return (
    <>
      <Dialog open={open} onOpenChange={onOpenChange}>
        <DialogContent className="sm:max-w-lg">
          <DialogHeader>
            <DialogTitle>
              {t('other.dialog.title', {
                type: t(`types.${defaultType}`, { default: defaultType }),
              })}
            </DialogTitle>
            <DialogDescription>{t('other.dialog.description')}</DialogDescription>
          </DialogHeader>
          <form
            noValidate
            onSubmit={(e) => {
              e.preventDefault();
              e.stopPropagation();
              void form.handleSubmit();
            }}
            className="space-y-4"
          >
            <FieldGroup>
              {templatesError && !templatesLoading ? (
                <Field>
                  <FieldLabel>{t('other.dialog.templateLabel')}</FieldLabel>
                  <Alert
                    variant="destructive"
                    role="alert"
                    data-testid={instituteCertificatesOther.templatesError}
                  >
                    <AlertCircle aria-hidden="true" />
                    <AlertDescription className="flex flex-wrap items-center justify-between gap-2">
                      <span>{errorCopy(templatesError, t('other.dialog.templatesLoadError'))}</span>
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        title={tError('tryAgain')}
                        onClick={() => void refetchTemplates()}
                        data-testid={instituteCertificatesOther.templatesRetryBtn}
                      >
                        <RotateCw className="size-4" aria-hidden="true" />
                        {tError('tryAgain')}
                      </Button>
                    </AlertDescription>
                  </Alert>
                </Field>
              ) : (
                <form.AppField name="templateId">
                  {(field) => (
                    <field.SelectField
                      label={t('other.dialog.templateLabel')}
                      options={templateOptions}
                      placeholder={
                        templatesLoading
                          ? t('other.dialog.templatesLoading')
                          : t('other.dialog.templatePlaceholder')
                      }
                      optional={false}
                      help={otherCertificateHelp.template}
                      testId={instituteCertificatesOther.templateSelect}
                    />
                  )}
                </form.AppField>
              )}
              <Field>
                <FieldLabel htmlFor="cert-student-search">
                  {t('other.dialog.studentLabel')}
                </FieldLabel>
                <Input
                  id="cert-student-search"
                  value={studentSearch}
                  onChange={(e) => setStudentSearch(e.target.value)}
                  placeholder={t('other.dialog.studentSearchPlaceholder')}
                />
              </Field>
              <form.AppField name="studentProfileId">
                {(field) => (
                  <field.SelectField
                    label={t('other.dialog.studentLabel')}
                    options={studentOptions}
                    placeholder={t('other.dialog.studentSelectPlaceholder')}
                    optional={false}
                  />
                )}
              </form.AppField>
              <form.AppField name="purpose">
                {(field) => (
                  <field.TextField
                    label={t('other.dialog.purposeLabel')}
                    placeholder={t('other.dialog.purposePlaceholder')}
                    help={otherCertificateHelp.purpose}
                  />
                )}
              </form.AppField>
              {templateFields.length > 0 && (
                <div className="rounded-md border bg-muted/30 p-3">
                  <p className="mb-2 text-xs font-medium text-muted-foreground">
                    {t('other.dialog.autoPopulatedTitle')}
                  </p>
                  <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                    {templateFields.map((field) => (
                      <Field key={field}>
                        <FieldLabel htmlFor={`cert-field-${field}`}>
                          {t(`other.dialog.fields.${field}`, { default: field })}
                        </FieldLabel>
                        <Input
                          id={`cert-field-${field}`}
                          readOnly
                          value={resolveFieldValue(field)}
                          placeholder={t('other.dialog.fromRecord')}
                          className="bg-background"
                        />
                      </Field>
                    ))}
                  </div>
                </div>
              )}
              {typedFields.length > 0 && (
                <div className="space-y-3 rounded-md border p-3">
                  <p className="text-xs font-medium text-muted-foreground">
                    {t('other.dialog.typedFieldsTitle')}
                  </p>
                  {typedFields.map((typed) => (
                    <form.AppField
                      key={typed.key}
                      name={`fieldValues.${typed.key}`}
                      validators={{
                        onSubmit: ({ value }: { value: string | undefined }) =>
                          typed.required && !value?.trim()
                            ? t('other.dialog.requiredField')
                            : undefined,
                      }}
                    >
                      {(field) => (
                        <field.TextField
                          label={resolveI18n(typed.label)}
                          required={typed.required}
                          maxLength={200}
                          testId={instituteCertificatesOther.fieldInput(typed.key)}
                        />
                      )}
                    </form.AppField>
                  ))}
                </div>
              )}
              {details && details.approvalChain.length > 0 && (
                <p
                  className="text-sm text-muted-foreground"
                  data-testid={instituteCertificatesOther.approvalNote}
                >
                  {t('other.dialog.approvalNote', {
                    roles: details.approvalChain
                      .map((step) =>
                        step.roleName ? roleName(step.roleName) : t('other.approval.deletedRole'),
                      )
                      .join(' → '),
                  })}
                </p>
              )}
            </FieldGroup>
            <form.AppForm>
              <form.SubmitError />
            </form.AppForm>
            <DialogFooter className="flex-col-reverse gap-2 sm:flex-row sm:justify-between">
              <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
                {t('actions.cancel')}
              </Button>
              <div className="flex gap-2">
                <Button
                  type="button"
                  variant="outline"
                  onClick={handlePreview}
                  disabled={previewLoading || !templateId || !studentProfileId}
                >
                  {previewLoading ? t('other.dialog.previewing') : t('other.dialog.preview')}
                </Button>
                <form.AppForm>
                  <form.SubmitButton submittingLabel={t('other.dialog.submitting')}>
                    {t('other.dialog.issue')}
                  </form.SubmitButton>
                </form.AppForm>
              </div>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      <Dialog open={previewOpen} onOpenChange={setPreviewOpen}>
        <DialogContent className="sm:max-w-3xl">
          <DialogHeader>
            <DialogTitle>{t('other.dialog.previewTitle')}</DialogTitle>
            <DialogDescription>{t('other.dialog.previewDescription')}</DialogDescription>
          </DialogHeader>
          <div className="h-[60vh] w-full overflow-hidden rounded-md border bg-background">
            <iframe
              title={t('other.dialog.previewTitle')}
              srcDoc={previewHtml ?? ''}
              className="h-full w-full"
              sandbox=""
            />
          </div>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => setPreviewOpen(false)}>
              {t('other.dialog.previewClose')}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
