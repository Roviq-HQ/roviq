'use client';

import { useI18nField } from '@roviq/i18n';
import { Button } from '@roviq/ui';
import { testIds } from '@roviq/ui/testing/testid-registry';
import { Loader2 } from 'lucide-react';
import type { I18nContent, MembershipInfo } from './types';

const { instituteChoice } = testIds;

export interface InstituteChoiceListLabels {
  role: string;
  noInstitutes: string;
}

interface InstituteChoiceListProps {
  memberships: MembershipInfo[];
  /** The membership being opened; every row is disabled meanwhile. */
  choosing: string | null;
  error: string | null;
  onChoose: (membershipId: string) => void;
  roleName: (name: I18nContent) => string;
  labels: InstituteChoiceListLabels;
}

/** The institutes a person can open, one row each, for the sign-in and re-sign-in dialogs. */
export function InstituteChoiceList({
  memberships,
  choosing,
  error,
  onChoose,
  roleName,
  labels,
}: InstituteChoiceListProps) {
  const ti = useI18nField();
  return (
    <div className="space-y-3">
      {error && (
        <div
          role="alert"
          className="rounded-lg border border-destructive/20 bg-destructive/5 px-4 py-3 text-sm text-destructive"
          data-testid={instituteChoice.error}
        >
          {error}
        </div>
      )}
      {memberships.length === 0 ? (
        <p
          className="text-muted-foreground text-center text-sm"
          data-testid={instituteChoice.empty}
        >
          {labels.noInstitutes}
        </p>
      ) : (
        <div className="space-y-2">
          {memberships.map((membership) => {
            const name = ti(membership.instituteName);
            return (
              <Button
                key={membership.membershipId}
                type="button"
                variant="outline"
                disabled={choosing !== null}
                onClick={() => onChoose(membership.membershipId)}
                className="flex h-auto w-full items-center gap-3 p-3 text-start"
                data-testid={instituteChoice.option(membership.membershipId)}
              >
                {membership.instituteLogoUrl ? (
                  // Not next/image: the logo is already a small stored size on the storage host,
                  // and the web app names no remote host for the image optimiser.
                  // biome-ignore lint/performance/noImgElement: see above
                  <img
                    src={membership.instituteLogoUrl}
                    alt=""
                    width={40}
                    height={40}
                    className="h-10 w-10 shrink-0 rounded-md object-contain"
                  />
                ) : (
                  <div
                    aria-hidden="true"
                    className="bg-primary/10 text-primary flex h-10 w-10 shrink-0 items-center justify-center rounded-md text-sm font-bold"
                  >
                    {name.charAt(0).toUpperCase()}
                  </div>
                )}
                <div className="min-w-0 flex-1">
                  <div className="truncate font-medium">{name}</div>
                  <div className="text-muted-foreground text-xs">
                    {labels.role}: {roleName(membership.roleName)}
                  </div>
                </div>
                {choosing === membership.membershipId && (
                  <Loader2 className="size-4 shrink-0 animate-spin" aria-hidden="true" />
                )}
              </Button>
            );
          })}
        </div>
      )}
    </div>
  );
}
