'use client';

import { useI18nField, useRouter } from '@roviq/i18n';
import {
  Alert,
  AlertDescription,
  Badge,
  Button,
  Can,
  DataTable,
  Empty,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from '@roviq/ui';
import { testIds } from '@roviq/ui/testing/testid-registry';
import type { ColumnDef } from '@tanstack/react-table';
import { useErrorCopy } from '@web/hooks/use-error-copy';
import { AlertCircle, ArrowLeft, FileText, Pencil, Plus, RotateCw } from 'lucide-react';
import { useTranslations } from 'next-intl';
import * as React from 'react';
import { useAllCertificateTemplates } from '../use-certificate-templates';
import type { CertificateTemplateListNode } from '../use-certificates';

const ids = testIds.instituteCertificateTemplates;

export default function CertificateTemplatesPage() {
  const t = useTranslations('certificates');
  return (
    <Can I="read" a="CertificateTemplate" passThrough>
      {(allowed: boolean) =>
        allowed ? (
          <TemplateList />
        ) : (
          <p className="py-16 text-center text-muted-foreground" data-testid={ids.accessDenied}>
            {t('templates.accessDenied')}
          </p>
        )
      }
    </Can>
  );
}

function TemplateList() {
  const t = useTranslations('certificates');
  const tError = useTranslations('error');
  const errorCopy = useErrorCopy();
  const router = useRouter();
  const resolveI18n = useI18nField();
  const { data, loading, error, refetch } = useAllCertificateTemplates();
  const templates = data?.certificateTemplatesForEditing ?? [];

  const columns = React.useMemo<ColumnDef<CertificateTemplateListNode>[]>(
    () => [
      {
        id: 'name',
        header: t('templates.columns.name'),
        cell: ({ row }) => (
          <span className="font-medium" data-testid={ids.row(row.original.id)}>
            {resolveI18n(row.original.name)}
          </span>
        ),
      },
      {
        id: 'type',
        header: t('templates.columns.type'),
        cell: ({ row }) => t(`types.${row.original.type}`, { default: row.original.type }),
      },
      {
        id: 'status',
        header: t('templates.columns.status'),
        cell: ({ row }) => (
          <Badge variant={row.original.isActive ? 'secondary' : 'outline'}>
            {row.original.isActive ? t('templates.status.active') : t('templates.status.inactive')}
          </Badge>
        ),
      },
      {
        id: 'actions',
        header: '',
        cell: ({ row }) => (
          <Button
            size="sm"
            variant="outline"
            title={t('templates.editTitle')}
            onClick={() => router.push(`/certificates/templates/${row.original.id}`)}
            data-testid={ids.editBtn(row.original.id)}
          >
            <Pencil className="size-4" aria-hidden="true" />
            {t('templates.edit')}
          </Button>
        ),
      },
    ],
    [t, router, resolveI18n],
  );

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <Button
            variant="ghost"
            size="sm"
            className="mb-2 px-0"
            onClick={() => router.push('/certificates/other')}
            data-testid={ids.backBtn}
          >
            <ArrowLeft className="size-4" aria-hidden="true" />
            {t('templates.back')}
          </Button>
          <h1 className="text-2xl font-bold tracking-tight" data-testid={ids.title}>
            {t('templates.title')}
          </h1>
          <p className="text-muted-foreground">{t('templates.description')}</p>
        </div>
        <Can I="create" a="CertificateTemplate">
          <Button
            onClick={() => router.push('/certificates/templates/new')}
            data-testid={ids.newBtn}
          >
            <Plus className="size-4" aria-hidden="true" />
            {t('templates.newButton')}
          </Button>
        </Can>
      </div>

      {error && !loading ? (
        <Alert variant="destructive" role="alert" data-testid={ids.loadError}>
          <AlertCircle aria-hidden="true" />
          <AlertDescription className="flex flex-wrap items-center justify-between gap-2">
            <span>{errorCopy(error, t('templates.loadError'))}</span>
            <Button
              variant="outline"
              size="sm"
              title={tError('tryAgain')}
              onClick={() => void refetch()}
            >
              <RotateCw className="size-4" aria-hidden="true" />
              {tError('tryAgain')}
            </Button>
          </AlertDescription>
        </Alert>
      ) : (
        <DataTable
          columns={columns}
          data={templates}
          isLoading={loading && templates.length === 0}
          stickyFirstColumn
          skeletonRows={6}
          emptyState={
            <Empty className="py-12">
              <EmptyHeader>
                <EmptyMedia variant="icon">
                  <FileText />
                </EmptyMedia>
                <EmptyTitle>{t('templates.empty')}</EmptyTitle>
                <EmptyDescription>{t('templates.emptyDescription')}</EmptyDescription>
              </EmptyHeader>
            </Empty>
          }
        />
      )}
    </div>
  );
}
