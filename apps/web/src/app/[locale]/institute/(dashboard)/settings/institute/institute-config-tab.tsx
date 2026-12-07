'use client';

import {
  ATTENDANCE_TYPE_VALUES,
  AttendanceType,
  DEFAULT_SECTION_STRENGTH_NORMS,
  DEFAULT_TC_CLEARANCE_DEPARTMENTS,
  TC_CLEARANCE_DEPARTMENT_VALUES,
} from '@roviq/common-types';
import { zodValidator } from '@roviq/i18n';
import {
  Badge,
  Can,
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
  Checkbox,
  FieldDescription,
  FieldGroup,
  FieldHelpButton,
  FieldLabel,
  FieldLegend,
  FieldSeparator,
  FieldSet,
  Skeleton,
  setFormSubmitError,
  useAppForm,
} from '@roviq/ui';
import { testIds } from '@roviq/ui/testing/testid-registry';
import { useStore } from '@tanstack/react-form';
import { instituteConfigHelp } from '@web/help/institute-settings/institute-config.help';
import { useErrorCopy } from '@web/hooks/use-error-copy';
import { useTranslations } from 'next-intl';
import * as React from 'react';
import { toast } from 'sonner';
import { ShiftsBuilder } from './components/shifts-builder';
import { TermStructureBuilder } from './components/term-structure-builder';
import { InstituteLanguages } from './institute-languages';
import { buildInstituteConfigSchema, type InstituteConfigFormValues } from './schemas';
import type { MyInstituteData } from './types';
import { useUpdateInstituteConfig } from './use-institute-settings';

interface InstituteConfigTabProps {
  institute: MyInstituteData['myInstitute'] | undefined;
  loading: boolean;
}

const DEFAULT_VALUES: InstituteConfigFormValues = {
  attendanceType: AttendanceType.DAILY,
  openingTime: '08:00',
  closingTime: '14:00',
  shifts: [],
  termStructure: [],
  sectionStrengthNorms: { ...DEFAULT_SECTION_STRENGTH_NORMS },
  tcClearanceDepartments: [...DEFAULT_TC_CLEARANCE_DEPARTMENTS],
};

const ATTENDANCE_OPTION_VALUES = ATTENDANCE_TYPE_VALUES;

export function InstituteConfigTab({ institute, loading }: InstituteConfigTabProps) {
  const t = useTranslations('instituteSettings');
  const configSchema = React.useMemo(() => buildInstituteConfigSchema(t), [t]);
  const errorCopy = useErrorCopy();
  const tc = useTranslations('instituteSettings.config');
  const [updateConfig] = useUpdateInstituteConfig();

  const config = institute?.config;

  const form = useAppForm({
    defaultValues: DEFAULT_VALUES,
    validators: {
      onChange: zodValidator(configSchema),
      onSubmit: zodValidator(configSchema),
    },
    onSubmit: async ({ value }) => {
      try {
        await updateConfig({
          variables: {
            input: {
              attendanceType: value.attendanceType,
              openingTime: value.openingTime,
              closingTime: value.closingTime,
              shifts: value.shifts,
              termStructure: value.termStructure,
              sectionStrengthNorms: value.sectionStrengthNorms,
              tcClearanceDepartments: value.tcClearanceDepartments,
            },
          },
        });
        toast.success(t('saved'));
      } catch (err) {
        setFormSubmitError(form, { title: t('saveFailed'), description: errorCopy(err) });
      }
    },
  });

  const isDirty = useStore(form.store, (state) => state.isDirty);

  // Dispatch dirty state to parent for beforeunload guard
  React.useEffect(() => {
    window.dispatchEvent(new CustomEvent('institute-form-dirty', { detail: { dirty: isDirty } }));
  }, [isDirty]);

  React.useEffect(() => {
    if (!config) return;
    form.reset(
      {
        attendanceType: (config.attendanceType as AttendanceType) ?? AttendanceType.DAILY,
        openingTime: config.openingTime ?? '08:00',
        closingTime: config.closingTime ?? '14:00',
        // Copied field by field: Apollo's objects carry `__typename`, which the input refuses.
        shifts: (config.shifts ?? []).map(({ name, start, end }) => ({ name, start, end })),
        termStructure: (config.termStructure ?? []).map(({ label, startDate, endDate }) => ({
          label,
          startDate,
          endDate,
        })),
        sectionStrengthNorms: config.sectionStrengthNorms
          ? {
              optimal: config.sectionStrengthNorms.optimal,
              hardMax: config.sectionStrengthNorms.hardMax,
              exemptionAllowed: config.sectionStrengthNorms.exemptionAllowed,
            }
          : { ...DEFAULT_SECTION_STRENGTH_NORMS },
        tcClearanceDepartments: [...config.tcClearanceDepartments],
      },
      { keepDefaultValues: true },
    );
  }, [config, form]);

  const attendanceOptions = ATTENDANCE_OPTION_VALUES.map((type) => ({
    value: type,
    label: tc(`attendanceOptions.${type}`),
  }));

  if (loading && !institute) {
    return (
      <div className="space-y-4">
        <Skeleton className="h-8 w-48" />
        <Skeleton className="h-64 w-full" />
      </div>
    );
  }

  return (
    <Can I="update_config" a="Institute" passThrough>
      {({ isAllowed: allowed }) => (
        <div className="space-y-6">
          {institute && <InstituteLanguages institute={institute} />}
          <Card>
            <CardHeader>
              <CardTitle>{tc('title')}</CardTitle>
              <CardDescription>{tc('description')}</CardDescription>
            </CardHeader>
            <CardContent>
              <form
                noValidate
                onSubmit={(e) => {
                  e.preventDefault();
                  e.stopPropagation();
                  void form.handleSubmit();
                }}
              >
                <fieldset disabled={!allowed}>
                  <FieldGroup>
                    <form.AppField name="attendanceType">
                      {(field) => (
                        <field.SelectField
                          label={tc('attendanceType')}
                          description={tc('attendanceTypeDescription')}
                          options={attendanceOptions}
                          optional={false}
                          help={instituteConfigHelp.attendanceType}
                        />
                      )}
                    </form.AppField>

                    <FieldSeparator>{tc('operatingHours')}</FieldSeparator>
                    <FieldDescription>{tc('operatingHoursDescription')}</FieldDescription>
                    <div className="grid grid-cols-2 gap-4">
                      <form.AppField name="openingTime">
                        {(field) => (
                          <field.TextField label={tc('openingTime')} type="text" inputMode="text" />
                        )}
                      </form.AppField>
                      <form.AppField name="closingTime">
                        {(field) => (
                          <field.TextField label={tc('closingTime')} type="text" inputMode="text" />
                        )}
                      </form.AppField>
                    </div>

                    <FieldSeparator>
                      <span className="inline-flex items-center gap-1.5">
                        {tc('shifts')}
                        <FieldHelpButton
                          topic={instituteConfigHelp.shifts}
                          fieldLabel={tc('shifts')}
                        />
                      </span>
                    </FieldSeparator>
                    <FieldDescription>{tc('shiftsDescription')}</FieldDescription>
                    <ShiftsBuilder form={form} />

                    <FieldSeparator>
                      <span className="inline-flex items-center gap-1.5">
                        {tc('gradingSystem')}
                        <FieldHelpButton
                          topic={instituteConfigHelp.gradingSystem}
                          fieldLabel={tc('gradingSystem')}
                        />
                      </span>
                    </FieldSeparator>
                    <FieldDescription>{tc('gradingSystemDescription')}</FieldDescription>
                    {config?.gradingSystem ? (
                      <div className="rounded-lg border bg-muted/50 p-4">
                        <pre className="text-xs text-muted-foreground">
                          {JSON.stringify(config.gradingSystem, null, 2)}
                        </pre>
                      </div>
                    ) : (
                      <p className="text-sm text-muted-foreground">—</p>
                    )}

                    <FieldSeparator>{tc('termStructure')}</FieldSeparator>
                    <FieldDescription>{tc('termStructureDescription')}</FieldDescription>
                    <TermStructureBuilder form={form} />

                    <FieldSeparator>{tc('sectionStrength')}</FieldSeparator>
                    <FieldDescription>{tc('sectionStrengthDescription')}</FieldDescription>
                    <div className="grid grid-cols-2 gap-4">
                      <form.AppField name="sectionStrengthNorms.optimal">
                        {(field) => (
                          <field.NumberField
                            label={tc('optimalStrength')}
                            description={tc('optimalStrengthDescription')}
                            min={1}
                            help={instituteConfigHelp.optimalStrength}
                          />
                        )}
                      </form.AppField>
                      <form.AppField name="sectionStrengthNorms.hardMax">
                        {(field) => (
                          <field.NumberField
                            label={tc('hardMax')}
                            description={tc('hardMaxDescription')}
                            min={1}
                            help={instituteConfigHelp.hardMax}
                          />
                        )}
                      </form.AppField>
                    </div>

                    <form.AppField name="sectionStrengthNorms.exemptionAllowed">
                      {(field) => (
                        <field.SwitchField
                          label={tc('exemptionAllowed')}
                          description={tc('exemptionAllowedDescription')}
                          help={instituteConfigHelp.exemptionAllowed}
                        />
                      )}
                    </form.AppField>

                    <form.Field name="tcClearanceDepartments">
                      {(field) => (
                        <FieldSet className="gap-1">
                          <FieldLegend variant="label" className="mb-0">
                            <span className="inline-flex items-center gap-1.5">
                              {tc('tcClearance')}
                              <FieldHelpButton
                                topic={instituteConfigHelp.tcClearanceDepartments}
                                fieldLabel={tc('tcClearance')}
                              />
                            </span>
                          </FieldLegend>
                          {TC_CLEARANCE_DEPARTMENT_VALUES.map((department) => {
                            const id = `tc-clearance-department-${department}`;
                            return (
                              <div key={department} className="flex min-h-11 items-center gap-2">
                                <Checkbox
                                  id={id}
                                  checked={field.state.value.includes(department)}
                                  onCheckedChange={(checked) =>
                                    field.handleChange((current) => {
                                      const others = current.filter((d) => d !== department);
                                      return checked === true ? [...others, department] : others;
                                    })
                                  }
                                  data-testid={testIds.instituteSettings.tcClearanceDepartment(
                                    department,
                                  )}
                                />
                                <FieldLabel htmlFor={id} className="cursor-pointer font-normal">
                                  {tc(`tcClearanceOptions.${department}`)}
                                </FieldLabel>
                              </div>
                            );
                          })}
                          <FieldDescription>{tc('tcClearanceDescription')}</FieldDescription>
                        </FieldSet>
                      )}
                    </form.Field>

                    <FieldSeparator>{tc('notifications')}</FieldSeparator>
                    <div className="rounded-lg border border-dashed p-6 text-center">
                      <Badge variant="secondary">{t('comingSoon')}</Badge>
                    </div>
                  </FieldGroup>

                  {allowed && (
                    <form.AppForm>
                      <div className="mt-6 space-y-4">
                        <form.SubmitError />
                        <div className="flex justify-end">
                          <form.SubmitButton disabled={!isDirty} submittingLabel={t('saving')}>
                            {t('save')}
                          </form.SubmitButton>
                        </div>
                      </div>
                    </form.AppForm>
                  )}
                </fieldset>
              </form>
            </CardContent>
          </Card>

          {!allowed && <p className="text-sm text-muted-foreground">{t('noPermission')}</p>}
        </div>
      )}
    </Can>
  );
}
