'use client';

import type { IdentifierType } from '@roviq/graphql/generated';
import { useFormatDate } from '@roviq/i18n';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@roviq/ui';
import { testIds } from '@roviq/ui/testing/testid-registry';
import { useTranslations } from 'next-intl';
import type { ResellerInstituteDetail } from '../use-reseller-institutes';

interface Row {
  key: string;
  label: string;
  value: string | null | undefined;
}

// Shown under the portal each belongs to; every other one is listed when the institute has it.
const PORTAL_TYPES: IdentifierType[] = [
  'UDISE_PLUS',
  'CBSE_AFFILIATION',
  'CBSE_SCHOOL_CODE',
  'SHALA_DARPAN_ID',
];

const { resellerInstituteDetail: ids } = testIds;

/** The institute's own codes and affiliations for regulatory submissions. Read-only. */
export function ResellerInstituteComplianceTab({
  institute,
}: {
  institute: ResellerInstituteDetail;
}) {
  const t = useTranslations('resellerInstitutes.detail.complianceTab');
  const tCommon = useTranslations('common');
  const { format } = useFormatDate();

  const identifiers = institute.identifiers ?? [];
  const affiliations = institute.affiliations ?? [];
  const codeOf = (type: IdentifierType) => identifiers.find((id) => id.type === type)?.value;
  const day = (value: string | null | undefined) =>
    value ? format(new Date(value), 'dd/MM/yyyy') : null;
  const affiliationRows = (affiliation: (typeof affiliations)[number] | undefined): Row[] => [
    {
      key: 'status',
      label: t('status'),
      value: affiliation && tCommon(`affiliationStatuses.${affiliation.affiliationStatus}`),
    },
    { key: 'level', label: t('level'), value: affiliation?.grantedLevel },
    { key: 'valid-until', label: t('validUntil'), value: day(affiliation?.validTo) },
  ];
  const cbse = affiliations.find((affiliation) => affiliation.board === 'CBSE');

  if (identifiers.length === 0 && affiliations.length === 0) {
    return (
      <Card data-testid={ids.complianceTab}>
        <CardHeader>
          <CardTitle>{t('title')}</CardTitle>
          <CardDescription>{t('description')}</CardDescription>
        </CardHeader>
        <CardContent>
          <p className="text-sm text-muted-foreground" data-testid={ids.complianceEmpty}>
            {t('empty')}
          </p>
        </CardContent>
      </Card>
    );
  }

  const groups: { key: string; title: string; rows: Row[] }[] = [
    {
      key: 'udise',
      title: t('udise'),
      rows: [
        { key: 'UDISE_PLUS', label: t('identifiers.UDISE_PLUS'), value: codeOf('UDISE_PLUS') },
      ],
    },
    {
      key: 'cbse',
      title: t('cbse'),
      rows: [
        {
          key: 'CBSE_AFFILIATION',
          label: t('identifiers.CBSE_AFFILIATION'),
          value: codeOf('CBSE_AFFILIATION') ?? cbse?.affiliationNumber,
        },
        {
          key: 'CBSE_SCHOOL_CODE',
          label: t('identifiers.CBSE_SCHOOL_CODE'),
          value: codeOf('CBSE_SCHOOL_CODE'),
        },
        ...affiliationRows(cbse),
      ],
    },
    {
      key: 'shala-darpan',
      title: t('shalaDarpan'),
      rows: [
        {
          key: 'SHALA_DARPAN_ID',
          label: t('identifiers.SHALA_DARPAN_ID'),
          value: codeOf('SHALA_DARPAN_ID'),
        },
      ],
    },
    ...affiliations
      .filter((affiliation) => affiliation.board !== 'CBSE')
      .map((affiliation) => ({
        key: `board-${affiliation.id}`,
        title: t('board', { board: affiliation.board }),
        rows: [
          { key: 'number', label: t('affiliationNumber'), value: affiliation.affiliationNumber },
          ...affiliationRows(affiliation),
        ],
      })),
  ];
  const others = identifiers.filter((identifier) => !PORTAL_TYPES.includes(identifier.type));
  if (others.length > 0) {
    groups.push({
      key: 'other',
      title: t('other'),
      rows: others.map(({ id, type, value }) => ({
        key: id,
        label: t(`identifiers.${type}`),
        value,
      })),
    });
  }

  return (
    <Card data-testid={ids.complianceTab}>
      <CardHeader>
        <CardTitle>{t('title')}</CardTitle>
        <CardDescription>{t('description')}</CardDescription>
      </CardHeader>
      <CardContent className="space-y-6">
        {groups.map((group) => (
          <section
            key={group.key}
            className="space-y-2"
            data-testid={ids.complianceGroup(group.key)}
          >
            <h3 className="text-sm font-semibold text-muted-foreground">{group.title}</h3>
            <dl className="grid gap-x-4 gap-y-3 text-sm sm:grid-cols-2 lg:grid-cols-3">
              {group.rows.map((row) => (
                <div key={row.key}>
                  <dt className="text-muted-foreground">{row.label}</dt>
                  <dd className="break-words font-medium">{row.value || t('notRecorded')}</dd>
                </div>
              ))}
            </dl>
          </section>
        ))}
      </CardContent>
    </Card>
  );
}
