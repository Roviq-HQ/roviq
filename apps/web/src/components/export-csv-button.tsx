'use client';

import { Button } from '@roviq/ui';
import { buildCsv, downloadCsv } from '@web/lib/csv';
import { Download } from 'lucide-react';
import { useTranslations } from 'next-intl';

export interface CsvTable {
  headers: readonly string[];
  rows: readonly (readonly (string | number)[])[];
}

/**
 * Downloads the rows a list has loaded as a CSV file named `<name>-<YYYY-MM-DD>.csv`.
 * `toCsv` builds the file from the list's own rows and displayed columns only, when clicked.
 */
export function ExportCsvButton({
  name,
  rowCount,
  toCsv,
  'data-testid': testId,
}: {
  name: string;
  rowCount: number;
  toCsv: () => CsvTable;
  'data-testid': string;
}) {
  const t = useTranslations('common.exportCsv');

  const handleExport = () => {
    const { headers, rows } = toCsv();
    downloadCsv(`${name}-${new Date().toISOString().slice(0, 10)}.csv`, buildCsv(headers, rows));
  };

  return (
    <Button
      variant="outline"
      disabled={rowCount === 0}
      title={t('title', { count: rowCount })}
      onClick={handleExport}
      data-testid={testId}
    >
      <Download aria-hidden="true" className="size-4" />
      {t('label')}
    </Button>
  );
}
