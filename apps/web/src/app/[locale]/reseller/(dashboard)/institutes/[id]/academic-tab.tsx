'use client';

import { gql, useQuery } from '@roviq/graphql';
import { useI18nField } from '@roviq/i18n';
import {
  Badge,
  Button,
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
  Skeleton,
} from '@roviq/ui';
import { testIds } from '@roviq/ui/testing/testid-registry';
import { ChevronDown, ChevronRight } from 'lucide-react';
import { useTranslations } from 'next-intl';
import * as React from 'react';
import {
  ResellerInstituteAcademicTreeDocument,
  type ResellerInstituteAcademicTreeQuery,
} from './academic-tab.generated';
import { TabProblem } from './tab-problem';

export const RESELLER_INSTITUTE_ACADEMIC_TREE = gql`
  query ResellerInstituteAcademicTree($instituteId: ID!) {
    resellerInstituteAcademicTree(instituteId: $instituteId) {
      instituteId
      academicYearId
      academicYearLabel
      standards {
        id
        name
        department
        sections {
          id
          name
        }
        subjects {
          id
          name
          boardCode
        }
      }
    }
  }
`;

type Standard =
  ResellerInstituteAcademicTreeQuery['resellerInstituteAcademicTree']['standards'][number];

const { resellerInstituteDetail: ids } = testIds;

/** Standards by department, each opening to its sections and subjects. Read-only. */
export function ResellerInstituteAcademicTab({ instituteId }: { instituteId: string }) {
  const t = useTranslations('resellerInstitutes.detail.academicTab');
  const { data, loading, error, refetch } = useQuery(ResellerInstituteAcademicTreeDocument, {
    variables: { instituteId },
    fetchPolicy: 'cache-and-network',
    notifyOnNetworkStatusChange: true,
  });

  if (loading && !data)
    return <Skeleton className="h-64 w-full" data-testid={ids.academicLoading} />;
  if (error && !data) return <TabProblem text={t('loadFailed')} onRetry={() => void refetch()} />;

  const tree = data?.resellerInstituteAcademicTree;
  const standards = tree?.standards ?? [];
  const departments = [...new Set(standards.map((standard) => standard.department ?? null))];

  // A department is free text: the institute may have typed its own.
  const departmentName = (department: string | null) => {
    if (!department) return t('noDepartment');
    const key = `departments.${department}`;
    return t.has(key) ? t(key) : department;
  };

  return (
    <Card data-testid={ids.academicTab}>
      <CardHeader>
        <CardTitle>{t('title')}</CardTitle>
        <CardDescription>{t('description')}</CardDescription>
        {tree?.academicYearLabel && (
          <p className="text-sm font-medium" data-testid={ids.academicYear}>
            {t('year', { label: tree.academicYearLabel })}
          </p>
        )}
      </CardHeader>
      <CardContent className="space-y-6">
        {standards.length === 0 && (
          <p className="text-sm text-muted-foreground" data-testid={ids.academicEmpty}>
            {t('empty')}
          </p>
        )}
        {departments.map((department) => (
          <section key={department ?? 'none'} className="space-y-2">
            {(department || departments.length > 1) && (
              <h3 className="text-sm font-semibold text-muted-foreground">
                {departmentName(department)}
              </h3>
            )}
            {standards
              .filter((standard) => (standard.department ?? null) === department)
              .map((standard) => (
                <StandardNode key={standard.id} standard={standard} />
              ))}
          </section>
        ))}
      </CardContent>
    </Card>
  );
}

function StandardNode({ standard }: { standard: Standard }) {
  const t = useTranslations('resellerInstitutes.detail.academicTab');
  const resolveI18n = useI18nField();
  const [open, setOpen] = React.useState(false);
  const contentId = React.useId();
  const name = resolveI18n(standard.name);
  const Chevron = open ? ChevronDown : ChevronRight;

  return (
    <div className="rounded-lg border">
      <Button
        type="button"
        variant="ghost"
        className="h-11 w-full justify-start gap-2"
        title={t(open ? 'close' : 'open', { name })}
        aria-expanded={open}
        aria-controls={contentId}
        onClick={() => setOpen(!open)}
        data-testid={ids.academicStandard(standard.id)}
      >
        <Chevron aria-hidden="true" className="size-4" />
        {name}
      </Button>
      {open && (
        <div id={contentId} className="space-y-3 border-t p-3">
          <Items
            label={t('sections')}
            empty={t('noSections')}
            items={standard.sections.map((s) => ({ id: s.id, text: resolveI18n(s.name) }))}
          />
          <Items
            label={t('subjects')}
            empty={t('noSubjects')}
            items={standard.subjects.map((s) => ({
              id: s.id,
              text: s.boardCode ? `${s.name} (${s.boardCode})` : s.name,
            }))}
          />
        </div>
      )}
    </div>
  );
}

function Items({
  label,
  empty,
  items,
}: {
  label: string;
  empty: string;
  items: { id: string; text: string }[];
}) {
  return (
    <div className="flex flex-wrap items-center gap-1">
      <span className="me-1 text-xs text-muted-foreground">{label}:</span>
      {items.length === 0 && <span className="text-xs text-muted-foreground">{empty}</span>}
      {items.map((item) => (
        <Badge key={item.id} variant="outline" className="h-auto whitespace-normal text-xs">
          {item.text}
        </Badge>
      ))}
    </div>
  );
}
