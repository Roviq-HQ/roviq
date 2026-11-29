'use client';

import {
  ErrorCode,
  normalizePrivacyNoticeText,
  PRIVACY_NOTICE_MAX_LENGTH,
  PRIVACY_NOTICE_MIN_LENGTH,
  type PrivacyNoticeLanguage,
  privacyNoticeTextProblem,
} from '@roviq/common-types';
import { extractGraphQLErrorCode, useMutation } from '@roviq/graphql';
import { zodValidator } from '@roviq/i18n';
import {
  Button,
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  FieldGroup,
  setFormSubmitError,
  useAppForm,
} from '@roviq/ui';
import { testIds } from '@roviq/ui/testing/testid-registry';
import { privacyNoticeHelp } from '@web/help/institute-settings/privacy-notice.help';
import { useErrorCopy } from '@web/hooks/use-error-copy';
import { Loader2 } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { toast } from 'sonner';
import { z } from 'zod';
import { PrivacyNoticeBody } from './privacy-notice-body';
import {
  ACTIVE_PRIVACY_NOTICE,
  type ActivePrivacyNotice,
  PRIVACY_NOTICES,
  PUBLISH_PRIVACY_NOTICE,
} from './privacy-notice-queries';
import type {
  PublishPrivacyNoticeMutation,
  PublishPrivacyNoticeMutationVariables,
} from './privacy-notice-queries.generated';
import { STARTER_OUTLINE } from './starter-outline';

const { institutePrivacy } = testIds;

type Texts = PublishPrivacyNoticeMutationVariables['input']['texts'];

export interface PublishNoticeFormProps {
  current: ActivePrivacyNotice | null;
  /** Guardians who gave a consent under the version in force, read now; null when unknown. */
  loadGuardianCount: () => Promise<number | null>;
  onClose: () => void;
}

/** Writes the next version: edit, check it once as guardians will see it, publish. */
export function PublishNoticeForm({ current, loadGuardianCount, onClose }: PublishNoticeFormProps) {
  const t = useTranslations('privacyNotice');
  const errorCopy = useErrorCopy();
  const [review, setReview] = useState<Texts | null>(null);
  const [guardianCount, setGuardianCount] = useState<number | null>(null);
  const [publish, { loading }] = useMutation<
    PublishPrivacyNoticeMutation,
    PublishPrivacyNoticeMutationVariables
  >(PUBLISH_PRIVACY_NOTICE, {
    refetchQueries: [ACTIVE_PRIVACY_NOTICE, PRIVACY_NOTICES],
    awaitRefetchQueries: true,
  });

  const textSchema = (optional: boolean) =>
    z.string().superRefine((value, ctx) => {
      const text = normalizePrivacyNoticeText(value);
      if (optional && text === '') return;
      const problem = privacyNoticeTextProblem(text);
      if (problem) {
        ctx.addIssue({
          code: 'custom',
          message: t(`form.problems.${problem}`, {
            min: PRIVACY_NOTICE_MIN_LENGTH,
            max: PRIVACY_NOTICE_MAX_LENGTH,
          }),
        });
      }
    });

  const currentText = (language: PrivacyNoticeLanguage) =>
    current?.texts.find((text) => text.language === language)?.content ?? '';

  const form = useAppForm({
    defaultValues: { en: currentText('en'), hi: currentText('hi') },
    validators: {
      onSubmit: zodValidator(z.object({ en: textSchema(false), hi: textSchema(true) })),
    },
    onSubmit: async ({ value }) => {
      const texts = [{ language: 'en', content: normalizePrivacyNoticeText(value.en) }];
      const hindi = normalizePrivacyNoticeText(value.hi);
      if (hindi) texts.push({ language: 'hi', content: hindi });
      // Guardians may have given consent since the page was opened.
      setGuardianCount(await loadGuardianCount());
      setReview(texts);
    },
  });

  const confirm = async () => {
    if (!review) return;
    try {
      await publish({ variables: { input: { texts: review } } });
      toast.success(t('form.published'));
      onClose();
    } catch (err) {
      setReview(null);
      setFormSubmitError(form, {
        title: t('form.publishFailed'),
        description:
          extractGraphQLErrorCode(err) === ErrorCode.PRIVACY_NOTICE_INVALID
            ? t('form.invalid')
            : errorCopy(err),
      });
    }
  };

  return (
    <Card>
      <CardHeader>
        <CardTitle>{t('form.title')}</CardTitle>
        <CardDescription>{t('form.description')}</CardDescription>
      </CardHeader>
      <CardContent>
        <form
          noValidate
          className="space-y-6"
          data-testid={institutePrivacy.form}
          onSubmit={(event) => {
            event.preventDefault();
            event.stopPropagation();
            void form.handleSubmit();
          }}
        >
          <FieldGroup>
            <form.AppField name="en">
              {(field) => (
                <div className="space-y-2">
                  <field.TextareaField
                    label={t('form.english')}
                    help={privacyNoticeHelp.english}
                    description={t('form.limit', {
                      min: PRIVACY_NOTICE_MIN_LENGTH,
                      max: PRIVACY_NOTICE_MAX_LENGTH,
                    })}
                    rows={14}
                    required
                    testId={institutePrivacy.englishInput}
                    errorTestId={institutePrivacy.englishError}
                  />
                  {field.state.value.trim() === '' && (
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      title={t('form.insertOutline')}
                      onClick={() => field.handleChange(STARTER_OUTLINE.en)}
                      data-testid={institutePrivacy.outlineBtn('en')}
                    >
                      {t('form.insertOutline')}
                    </Button>
                  )}
                </div>
              )}
            </form.AppField>
            <form.AppField name="hi">
              {(field) => (
                <div className="space-y-2">
                  <field.TextareaField
                    label={t('form.hindi')}
                    help={privacyNoticeHelp.hindi}
                    description={t('form.limitOptional', {
                      min: PRIVACY_NOTICE_MIN_LENGTH,
                      max: PRIVACY_NOTICE_MAX_LENGTH,
                    })}
                    rows={14}
                    testId={institutePrivacy.hindiInput}
                    errorTestId={institutePrivacy.hindiError}
                  />
                  {field.state.value.trim() === '' && (
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      title={t('form.insertOutline')}
                      onClick={() => field.handleChange(STARTER_OUTLINE.hi)}
                      data-testid={institutePrivacy.outlineBtn('hi')}
                    >
                      {t('form.insertOutline')}
                    </Button>
                  )}
                </div>
              )}
            </form.AppField>
          </FieldGroup>
          <form.AppForm>
            <form.SubmitError />
            <div className="flex flex-wrap justify-end gap-2">
              <Button
                type="button"
                variant="outline"
                title={t('form.cancel')}
                onClick={onClose}
                data-testid={institutePrivacy.cancelBtn}
              >
                {t('form.cancel')}
              </Button>
              <form.SubmitButton testId={institutePrivacy.reviewBtn}>
                {t('form.review')}
              </form.SubmitButton>
            </div>
          </form.AppForm>
        </form>
      </CardContent>

      <Dialog open={review !== null} onOpenChange={(open) => !open && !loading && setReview(null)}>
        <DialogContent className="max-w-2xl" data-testid={institutePrivacy.reviewDialog}>
          <DialogHeader>
            <DialogTitle>{t('review.title')}</DialogTitle>
            <DialogDescription>
              {current
                ? guardianCount === null
                  ? t('review.replaces', { version: current.version })
                  : t('review.replacesWithCount', {
                      version: current.version,
                      count: guardianCount,
                    })
                : t('review.first')}
            </DialogDescription>
          </DialogHeader>
          <div className="max-h-[50vh] space-y-4 overflow-y-auto rounded-md border p-4">
            {review?.map(({ language, content }) => (
              <section key={language} className="space-y-1">
                <h3 className="text-xs font-semibold text-muted-foreground">
                  {t(`languages.${language}`)}
                </h3>
                <PrivacyNoticeBody language={language} content={content} />
              </section>
            ))}
          </div>
          <p className="text-sm text-muted-foreground">{t('review.final')}</p>
          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              title={t('review.back')}
              disabled={loading}
              onClick={() => setReview(null)}
              data-testid={institutePrivacy.reviewBackBtn}
            >
              {t('review.back')}
            </Button>
            <Button
              type="button"
              title={t('review.publish')}
              disabled={loading}
              onClick={() => {
                void confirm();
              }}
              data-testid={institutePrivacy.publishBtn}
            >
              {loading && <Loader2 className="size-4 animate-spin" aria-hidden="true" />}
              {t('review.publish')}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </Card>
  );
}
