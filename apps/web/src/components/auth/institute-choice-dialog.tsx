'use client';

import {
  InstituteChoiceList,
  isAppError,
  resolveAuthErrorMessage,
  sanitizeReturnUrl,
  useAuth,
} from '@roviq/auth';
import {
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@roviq/ui';
import { testIds } from '@roviq/ui/testing/testid-registry';
import { useAuthErrorLabels } from '@web/hooks/use-auth-error-labels';
import { useRoleName } from '@web/hooks/use-role-name';
import { useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import * as React from 'react';

const { instituteChoice } = testIds;

interface InstituteChoiceDialogProps {
  /** The selection token ran out before a choice; the sign-in has been dropped. */
  onExpired: () => void;
}

/**
 * Lists the institutes of a person whose sign-in answered that one must be chosen, and finishes
 * the sign-in into the chosen one. Closing it drops the unfinished sign-in.
 */
export function InstituteChoiceDialog({ onExpired }: InstituteChoiceDialogProps) {
  const t = useTranslations('selectInstitute');
  const errorLabels = useAuthErrorLabels();
  const roleName = useRoleName();
  const router = useRouter();
  const { needsInstituteSelection, memberships, selectInstitute, cancelInstituteSelection } =
    useAuth();
  const [choosing, setChoosing] = React.useState<string | null>(null);
  const [error, setError] = React.useState<string | null>(null);

  const close = () => {
    if (choosing) return;
    setError(null);
    cancelInstituteSelection();
  };

  const choose = async (membershipId: string) => {
    setChoosing(membershipId);
    setError(null);
    try {
      await selectInstitute(membershipId);
      const returnUrl = sanitizeReturnUrl(
        new URLSearchParams(window.location.search).get('returnUrl'),
      );
      router.replace(returnUrl ?? '/dashboard');
    } catch (err) {
      setChoosing(null);
      if (isAppError(err, 'SESSION_EXPIRED')) {
        onExpired();
        return;
      }
      setError(resolveAuthErrorMessage(err, { ...errorLabels, generic: t('selectFailed') }));
    }
  };

  return (
    <Dialog
      open={needsInstituteSelection && memberships !== null}
      onOpenChange={(open) => {
        if (!open) close();
      }}
    >
      <DialogContent className="sm:max-w-md" data-testid={instituteChoice.dialog}>
        <DialogHeader>
          <DialogTitle data-testid={instituteChoice.title}>{t('title')}</DialogTitle>
          <DialogDescription>{t('description')}</DialogDescription>
        </DialogHeader>
        <InstituteChoiceList
          memberships={memberships ?? []}
          choosing={choosing}
          error={error}
          onChoose={(membershipId) => void choose(membershipId)}
          roleName={roleName}
          labels={{ role: t('role'), noInstitutes: t('noInstitutes') }}
        />
        <DialogFooter>
          <Button
            type="button"
            variant="outline"
            disabled={choosing !== null}
            onClick={close}
            data-testid={instituteChoice.backBtn}
          >
            {t('back')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
