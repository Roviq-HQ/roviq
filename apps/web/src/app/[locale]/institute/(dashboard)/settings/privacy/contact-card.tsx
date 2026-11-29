'use client';

import { ErrorCode, grievanceContactSchema } from '@roviq/common-types';
import { extractGraphQLErrorCode, useMutation, useQuery } from '@roviq/graphql';
import { zodValidator } from '@roviq/i18n';
import {
  Button,
  Can,
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
  FieldGroup,
  Skeleton,
  setFormSubmitError,
  useAppForm,
} from '@roviq/ui';
import { testIds } from '@roviq/ui/testing/testid-registry';
import { privacyContactHelp } from '@web/help/institute-settings/privacy-contact.help';
import { useErrorCopy } from '@web/hooks/use-error-copy';
import { Mail, Phone, RefreshCw } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { toast } from 'sonner';
import { z } from 'zod';
import { PRIVACY_CONTACT, UPDATE_PRIVACY_CONTACT } from './privacy-concern-queries';
import type {
  PrivacyContactQuery,
  UpdatePrivacyContactMutation,
  UpdatePrivacyContactMutationVariables,
} from './privacy-concern-queries.generated';

const { institutePrivacy } = testIds;

type Contact = NonNullable<PrivacyContactQuery['privacyContact']>;

/** Whom a family contacts about personal data; an admin sets it. */
export function ContactCard() {
  const t = useTranslations('privacyConcerns');
  const [editing, setEditing] = useState(false);
  const { data, loading, refetch } = useQuery<PrivacyContactQuery>(PRIVACY_CONTACT, {
    fetchPolicy: 'cache-and-network',
  });
  const contact = data?.privacyContact ?? null;

  return (
    <Card data-testid={institutePrivacy.contact}>
      <CardHeader>
        <CardTitle>{t('contact.title')}</CardTitle>
        <CardDescription>{t('contact.description')}</CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        {!data && loading ? (
          <Skeleton className="h-12 w-64" />
        ) : !data ? (
          <div className="space-y-2" data-testid={institutePrivacy.contactError}>
            <p className="text-sm">{t('contact.loadError')}</p>
            <Button variant="outline" size="sm" title={t('retry')} onClick={() => void refetch()}>
              <RefreshCw className="me-2 size-4" aria-hidden="true" />
              {t('retry')}
            </Button>
          </div>
        ) : editing ? (
          <ContactForm contact={contact} onClose={() => setEditing(false)} />
        ) : (
          <>
            {contact ? (
              <div className="space-y-1 text-sm">
                <p className="font-medium break-words">{contact.name}</p>
                {contact.email && (
                  <p className="flex items-center gap-2 break-all">
                    <Mail className="size-4 shrink-0" aria-hidden="true" />
                    {contact.email}
                  </p>
                )}
                {contact.phone && (
                  <p className="flex items-center gap-2">
                    <Phone className="size-4 shrink-0" aria-hidden="true" />
                    {contact.phone}
                  </p>
                )}
              </div>
            ) : (
              <p className="text-sm" data-testid={institutePrivacy.contactEmpty}>
                {t('contact.empty')}
              </p>
            )}
            <Can I="update_config" a="Institute">
              <Button
                variant="outline"
                title={contact ? t('contact.edit') : t('contact.add')}
                onClick={() => setEditing(true)}
                data-testid={institutePrivacy.contactEditBtn}
              >
                {contact ? t('contact.edit') : t('contact.add')}
              </Button>
            </Can>
          </>
        )}
      </CardContent>
    </Card>
  );
}

function ContactForm({ contact, onClose }: { contact: Contact | null; onClose: () => void }) {
  const t = useTranslations('privacyConcerns');
  const errorCopy = useErrorCopy();
  const [save] = useMutation<UpdatePrivacyContactMutation, UpdatePrivacyContactMutationVariables>(
    UPDATE_PRIVACY_CONTACT,
    { refetchQueries: [PRIVACY_CONTACT], awaitRefetchQueries: true },
  );

  // The server's own rules, with a translated message per field.
  const schema = z
    .object({ name: z.string(), email: z.string(), phone: z.string() })
    .superRefine((value, ctx) => {
      const parsed = grievanceContactSchema.safeParse(value);
      if (parsed.success) return;
      for (const field of ['name', 'email', 'phone'] as const) {
        const issue = parsed.error.issues.find((found) => found.path[0] === field);
        if (!issue) continue;
        const key = issue.message === 'EMAIL_OR_PHONE_REQUIRED' ? 'emailOrPhone' : field;
        ctx.addIssue({ code: 'custom', path: [field], message: t(`contact.problems.${key}`) });
      }
    });

  const form = useAppForm({
    defaultValues: {
      name: contact?.name ?? '',
      email: contact?.email ?? '',
      phone: contact?.phone ?? '',
    },
    validators: { onSubmit: zodValidator(schema) },
    onSubmit: async ({ value }) => {
      try {
        await save({ variables: { input: value } });
        toast.success(t('contact.saved'));
        onClose();
      } catch (err) {
        setFormSubmitError(form, {
          title: t('contact.saveFailed'),
          description:
            extractGraphQLErrorCode(err) === ErrorCode.PRIVACY_CONTACT_INVALID
              ? t('contact.invalid')
              : errorCopy(err),
        });
      }
    },
  });

  return (
    <form
      noValidate
      className="max-w-lg space-y-6"
      data-testid={institutePrivacy.contactForm}
      onSubmit={(event) => {
        event.preventDefault();
        event.stopPropagation();
        void form.handleSubmit();
      }}
    >
      <FieldGroup>
        <form.AppField name="name">
          {(field) => (
            <field.TextField
              label={t('contact.name')}
              help={privacyContactHelp.name}
              required
              testId={institutePrivacy.contactNameInput}
              errorTestId={institutePrivacy.contactNameError}
            />
          )}
        </form.AppField>
        <form.AppField name="email">
          {(field) => (
            <field.TextField
              label={t('contact.email')}
              description={t('contact.emailOrPhone')}
              type="email"
              autoComplete="off"
              testId={institutePrivacy.contactEmailInput}
              errorTestId={institutePrivacy.contactEmailError}
            />
          )}
        </form.AppField>
        <form.AppField name="phone">
          {(field) => (
            <field.TextField
              label={t('contact.phone')}
              description={t('contact.phoneFormat')}
              type="tel"
              autoComplete="off"
              testId={institutePrivacy.contactPhoneInput}
              errorTestId={institutePrivacy.contactPhoneError}
            />
          )}
        </form.AppField>
      </FieldGroup>
      <form.AppForm>
        <form.SubmitError />
        <div className="flex flex-wrap justify-end gap-2">
          <Button type="button" variant="outline" title={t('cancel')} onClick={onClose}>
            {t('cancel')}
          </Button>
          <form.SubmitButton testId={institutePrivacy.contactSaveBtn}>
            {t('contact.save')}
          </form.SubmitButton>
        </div>
      </form.AppForm>
    </form>
  );
}
