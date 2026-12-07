'use client';

import { useRouter } from '@roviq/i18n';
import { Button, Can } from '@roviq/ui';
import { testIds } from '@roviq/ui/testing/testid-registry';
import { ArrowLeft } from 'lucide-react';
import { useSearchParams } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { toast } from 'sonner';
import { useCreateCertificateTemplate } from '../../use-certificate-templates';
import { EMPTY_TEMPLATE, TEMPLATE_TYPES, TemplateForm } from '../template-form';

const ids = testIds.instituteCertificateTemplates;

export default function NewCertificateTemplatePage() {
  const t = useTranslations('certificates');
  const router = useRouter();
  const searchParams = useSearchParams();
  const [create] = useCreateCertificateTemplate();
  const requested = searchParams.get('type');
  const type = TEMPLATE_TYPES.find((value) => value === requested) ?? '';

  return (
    <Can I="create" a="CertificateTemplate" passThrough>
      {({ isAllowed: allowed }) =>
        allowed ? (
          <div className="space-y-6">
            <header>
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
              <h1 className="text-2xl font-bold tracking-tight" data-testid={ids.formTitle}>
                {t('templates.newTitle')}
              </h1>
            </header>
            <TemplateForm
              initial={{ ...EMPTY_TEMPLATE, type }}
              typeFixed={false}
              submitLabel={t('templates.form.create')}
              onSubmit={async (value) => {
                const { data } = await create({ variables: { input: value } });
                toast.success(t('templates.form.created'));
                const id = data?.createCertificateTemplate.id;
                router.push(id ? `/certificates/templates/${id}` : '/certificates/templates');
              }}
            />
          </div>
        ) : (
          <p className="py-16 text-center text-muted-foreground" data-testid={ids.accessDenied}>
            {t('templates.accessDenied')}
          </p>
        )
      }
    </Can>
  );
}
