'use client';

import type { GrievanceStatus } from '@roviq/common-types';
import { useFormatDate } from '@roviq/i18n';
import { Badge } from '@roviq/ui';
import { testIds } from '@roviq/ui/testing/testid-registry';
import { usePersonName } from '@web/hooks/use-person-name';
import { parseISO } from 'date-fns';
import { AlertTriangle, CheckCheck, CircleDot, Clock } from 'lucide-react';
import { useTranslations } from 'next-intl';
import type { Concern } from './privacy-concern-queries';

const ICON: Record<GrievanceStatus, typeof Clock> = {
  OPEN: CircleDot,
  IN_PROGRESS: Clock,
  RESOLVED: CheckCheck,
};

export function ConcernStatus({ status, overdue }: Pick<Concern, 'status' | 'overdue'>) {
  const t = useTranslations('privacyConcerns');
  const Icon = ICON[status];
  return (
    <span className="inline-flex flex-wrap items-center gap-1">
      <Badge variant={status === 'RESOLVED' ? 'secondary' : 'outline'}>
        <Icon aria-hidden="true" />
        {t(`statuses.${status}`)}
      </Badge>
      {overdue && (
        <Badge variant="destructive" data-testid={testIds.institutePrivacy.overdueBadge}>
          <AlertTriangle aria-hidden="true" />
          {t('overdue')}
        </Badge>
      )}
    </span>
  );
}

/** Text a person typed: always a text node, with its line breaks. */
export function ConcernText({ children }: { children: string }) {
  return <p className="whitespace-pre-wrap break-words text-sm">{children}</p>;
}

export function useConcernFormat() {
  const t = useTranslations('privacyConcerns');
  const { format } = useFormatDate();
  const personName = usePersonName();
  return {
    day: (at: string) => format(parseISO(at), 'dd/MM/yyyy'),
    person: (person: Concern['raisedBy']) =>
      (person && personName(person.firstName, person.lastName)) || t('unknownPerson'),
  };
}
