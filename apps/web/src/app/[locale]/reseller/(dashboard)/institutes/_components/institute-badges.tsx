import type { InstituteStatus } from '@roviq/graphql/generated';
import { Badge } from '@roviq/ui';
import { useTranslations } from 'next-intl';

const STATUS_VARIANT: Record<InstituteStatus, 'default' | 'secondary' | 'destructive' | 'outline'> =
  {
    /** Awaiting platform admin approval after reseller request. */
    PENDING_APPROVAL: 'outline',
    /** Approved but setup not yet complete. */
    PENDING: 'secondary',
    /** Fully operational institute. */
    ACTIVE: 'default',
    /** Temporarily deactivated by admin or reseller. */
    INACTIVE: 'secondary',
    /** Suspended due to policy violation or non-payment. */
    SUSPENDED: 'destructive',
    /** Rejected by platform admin during approval. */
    REJECTED: 'outline',
  };

const STATUS_CLASS: Record<InstituteStatus, string> = {
  PENDING_APPROVAL: 'border-amber-300 text-amber-700 dark:border-amber-700 dark:text-amber-400',
  PENDING: 'bg-blue-100 text-blue-700 dark:bg-blue-900 dark:text-blue-300',
  ACTIVE: 'bg-green-100 text-green-700 dark:bg-green-900 dark:text-green-300',
  INACTIVE: 'bg-gray-100 text-gray-600 dark:bg-gray-800 dark:text-gray-400',
  SUSPENDED: '',
  REJECTED: 'line-through opacity-60',
};

const TYPE_CLASS: Record<string, string> = {
  SCHOOL: 'bg-blue-100 text-blue-700 dark:bg-blue-900 dark:text-blue-300',
  COACHING: 'bg-purple-100 text-purple-700 dark:bg-purple-900 dark:text-purple-300',
  LIBRARY: 'bg-teal-100 text-teal-700 dark:bg-teal-900 dark:text-teal-300',
};

export function InstituteStatusBadge({ status }: { status: InstituteStatus }) {
  const t = useTranslations('resellerInstitutes.statuses');
  return (
    <Badge variant={STATUS_VARIANT[status]} className={STATUS_CLASS[status]}>
      {t(status)}
    </Badge>
  );
}

export function InstituteTypeBadge({ type }: { type: string }) {
  const t = useTranslations('resellerInstitutes.types');
  return (
    <Badge variant="secondary" className={TYPE_CLASS[type] ?? ''}>
      {t(type)}
    </Badge>
  );
}
