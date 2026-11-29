'use client';

import Link from 'next/link';
import { useLocale } from 'next-intl';
import type { ReactNode } from 'react';

export interface DataCardField {
  label: string;
  value: ReactNode;
}

export interface DataCardProps {
  title: ReactNode;
  /** A second line under the title, such as a number or a code. */
  subtitle?: ReactNode;
  /** Status badges, at the end of the title line. */
  badge?: ReactNode;
  fields?: DataCardField[];
  /** Path without locale or portal. The whole card opens it; leave out for a card that opens nothing. */
  href?: string;
  /** The row's checkbox when the table has bulk actions. */
  selection?: ReactNode;
  /** The row's actions. They stay outside the link. */
  actions?: ReactNode;
  'data-testid'?: string;
}

/**
 * One list row on a phone: what `mobileCard` of `ResponsiveDataTable` returns. The link in the title
 * is stretched over the card, so the card is one tap target with no control nested in it.
 */
export function DataCard({
  title,
  subtitle,
  badge,
  fields = [],
  href,
  selection,
  actions,
  'data-testid': dataTestId,
}: DataCardProps) {
  const locale = useLocale();
  return (
    <div className="space-y-2" data-testid={dataTestId}>
      <div className="flex items-start gap-2">
        {selection && (
          <div className="relative z-10 -ms-3 -mt-3 flex size-11 shrink-0 items-center justify-center">
            {selection}
          </div>
        )}
        <div className="min-w-0 flex-1">
          <div className="font-medium break-words">
            {href ? (
              <Link
                href={`/${locale}${href}`}
                className="outline-none after:absolute after:inset-0 after:rounded-xl focus-visible:after:ring-2 focus-visible:after:ring-ring focus-visible:after:ring-inset"
              >
                {title}
              </Link>
            ) : (
              title
            )}
          </div>
          {subtitle && <div className="text-xs break-words text-muted-foreground">{subtitle}</div>}
        </div>
        {badge && <div className="flex shrink-0 flex-col items-end gap-1">{badge}</div>}
      </div>
      {fields.length > 0 && (
        <dl className="space-y-1 text-sm">
          {fields.map((field) => (
            <div key={field.label} className="flex flex-wrap gap-x-1">
              <dt className="text-muted-foreground">{field.label}:</dt>
              <dd className="min-w-0 break-words">{field.value}</dd>
            </div>
          ))}
        </dl>
      )}
      {actions && (
        <div className="relative z-10 flex flex-wrap gap-2 [&_button]:min-h-11 [&_button]:min-w-11">
          {actions}
        </div>
      )}
    </div>
  );
}
