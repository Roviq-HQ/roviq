'use client';

import { useI18nField, useRouter } from '@roviq/i18n';
import { Button, Can, Skeleton, useBreadcrumbOverride } from '@roviq/ui';
import { testIds } from '@roviq/ui/testing/testid-registry';
import { useErrorCopy } from '@web/hooks/use-error-copy';
import { ArrowLeft, Power, PowerOff } from 'lucide-react';
import { useParams } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { toast } from 'sonner';
import {
  useEditableCertificateTemplate,
  useSetCertificateTemplateActive,
  useUpdateCertificateTemplate,
} from '../../use-certificate-templates';
import { TemplateForm, toFormValues } from '../template-form';

const ids = testIds.instituteCertificateTemplates;

export default function EditCertificateTemplatePage() {
  const t = useTranslations('certificates');
  return (
    <Can I="read" a="CertificateTemplate" passThrough>
      {({ isAllowed: allowed }) =>
        allowed ? (
          <TemplateEditor />
        ) : (
          <p className="py-16 text-center text-muted-foreground" data-testid={ids.accessDenied}>
            {t('templates.accessDenied')}
          </p>
        )
      }
    </Can>
  );
}

function TemplateEditor() {
  const t = useTranslations('certificates');
  const errorCopy = useErrorCopy('certificates.templates.errors');
  const router = useRouter();
  const resolveI18n = useI18nField();
  const params = useParams<{ id: string }>();
  const { data, loading, error } = useEditableCertificateTemplate(params.id ?? null);
  const [update] = useUpdateCertificateTemplate();
  const { setActive, loading: switching } = useSetCertificateTemplateActive();
  const template = data?.certificateTemplateForEditing;
  // The breadcrumb names the template, not its id.
  useBreadcrumbOverride(template ? { [template.id]: resolveI18n(template.name) } : {});

  const back = (
    <Button
      variant="ghost"
      size="sm"
      className="mb-2 px-0"
      onClick={() => router.push('/certificates/templates')}
      data-testid={ids.backBtn}
    >
      <ArrowLeft className="size-4" aria-hidden="true" />
      {t('templates.title')}
    </Button>
  );

  if (loading && !template) {
    return (
      <div className="space-y-4" aria-busy="true">
        <Skeleton className="h-8 w-64" />
        <Skeleton className="h-96 w-full" />
      </div>
    );
  }
  if (!template) {
    return (
      <div className="space-y-4">
        {back}
        <p className="text-muted-foreground" role="alert" data-testid={ids.notFound}>
          {error ? errorCopy(error, t('templates.notFound')) : t('templates.notFound')}
        </p>
      </div>
    );
  }

  const toggleActive = async () => {
    try {
      await setActive({ id: template.id, version: template.version }, !template.isActive);
      toast.success(
        template.isActive ? t('templates.form.deactivated') : t('templates.form.activated'),
      );
    } catch (err) {
      toast.error(t('templates.form.statusFailed'), { description: errorCopy(err) });
    }
  };

  return (
    <div className="space-y-6">
      <header>
        {back}
        <h1 className="text-2xl font-bold tracking-tight" data-testid={ids.formTitle}>
          {t('templates.editPageTitle', { name: resolveI18n(template.name) })}
        </h1>
      </header>
      <TemplateForm
        // A new version after a save or a status change resets the form to what is stored.
        key={template.version}
        initial={toFormValues(template)}
        typeFixed
        submitLabel={t('templates.form.save')}
        onSubmit={async ({ type: _type, ...content }) => {
          await update({
            variables: { input: { id: template.id, version: template.version, ...content } },
          });
          toast.success(t('templates.form.saved'));
        }}
        aside={
          <Can I={template.isActive ? 'deactivate' : 'activate'} a="CertificateTemplate">
            <Button
              type="button"
              variant="outline"
              disabled={switching}
              title={
                template.isActive
                  ? t('templates.form.deactivateTitle')
                  : t('templates.form.activateTitle')
              }
              onClick={() => void toggleActive()}
              data-testid={ids.activeToggleBtn}
            >
              {template.isActive ? (
                <PowerOff className="size-4" aria-hidden="true" />
              ) : (
                <Power className="size-4" aria-hidden="true" />
              )}
              {template.isActive ? t('templates.form.deactivate') : t('templates.form.activate')}
            </Button>
          </Can>
        }
      />
    </div>
  );
}
