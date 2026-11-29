'use client';

import { useFormatDate } from '@roviq/i18n';
import {
  Badge,
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@roviq/ui';
import { testIds } from '@roviq/ui/testing/testid-registry';
import { parseISO } from 'date-fns';
import { useTranslations } from 'next-intl';
import type { PrivacyNoticeVersion } from './privacy-notice-queries';

const { institutePrivacy } = testIds;

export function NoticeHistory({ versions }: { versions: PrivacyNoticeVersion[] }) {
  const t = useTranslations('privacyNotice');
  const { format } = useFormatDate();

  return (
    <Card data-testid={institutePrivacy.history}>
      <CardHeader>
        <CardTitle>{t('history.title')}</CardTitle>
        <CardDescription>{t('history.description')}</CardDescription>
      </CardHeader>
      <CardContent className="overflow-x-auto">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>{t('history.version')}</TableHead>
              <TableHead>{t('history.published')}</TableHead>
              <TableHead>{t('history.languages')}</TableHead>
              <TableHead>{t('history.consents')}</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {versions.map((row) => (
              <TableRow key={row.version} data-testid={institutePrivacy.historyRow(row.version)}>
                <TableCell>
                  <span className="me-2">
                    {row.version === 0
                      ? t('history.beforeNotices')
                      : t('version', { version: row.version })}
                  </span>
                  {row.isActive && <Badge variant="outline">{t('history.current')}</Badge>}
                </TableCell>
                <TableCell>
                  {row.publishedAt ? format(parseISO(row.publishedAt), 'dd/MM/yyyy') : '—'}
                </TableCell>
                <TableCell>
                  {row.version === 0
                    ? '—'
                    : row.languages.map((language) => t(`languages.${language}`)).join(', ')}
                </TableCell>
                <TableCell>{row.consentCount}</TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </CardContent>
    </Card>
  );
}
