'use client';

import {
  Alert,
  AlertDescription,
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertTitle,
  Button,
} from '@roviq/ui';
import { testIds } from '@roviq/ui/testing/testid-registry';
import { Loader2 } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { PrivacyNoticeBody } from '../privacy/privacy-notice-body';
import type { PrivacyNoticeText } from '../privacy/privacy-notice-queries';

const { instituteConsent } = testIds;

export interface GrantConsentDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  purpose: string;
  childName: string;
  version: number;
  text: PrivacyNoticeText;
  /** The notice was replaced while the dialog was open; `text` is already the new one. */
  noticeChanged: boolean;
  pending: boolean;
  onConfirm: () => void;
}

/** Shows the privacy notice in force and asks for the consent given against it. */
export function GrantConsentDialog({
  open,
  onOpenChange,
  purpose,
  childName,
  version,
  text,
  noticeChanged,
  pending,
  onConfirm,
}: GrantConsentDialogProps) {
  const t = useTranslations('consent');
  return (
    <AlertDialog open={open} onOpenChange={(next) => !pending && onOpenChange(next)}>
      <AlertDialogContent data-testid={instituteConsent.grantDialog}>
        <AlertDialogHeader>
          <AlertDialogTitle>{t('grantDialog.title')}</AlertDialogTitle>
          <AlertDialogDescription>
            {t('grantDialog.description', { purpose, child: childName })}
          </AlertDialogDescription>
        </AlertDialogHeader>
        {noticeChanged && (
          <Alert data-testid={instituteConsent.noticeChanged}>
            <AlertTitle>{t('grantDialog.changedTitle')}</AlertTitle>
            <AlertDescription>{t('grantDialog.changedDescription')}</AlertDescription>
          </Alert>
        )}
        <section className="space-y-2">
          <h3 className="text-sm font-medium">{t('grantDialog.notice', { version })}</h3>
          <div className="max-h-[40vh] overflow-y-auto rounded-md border p-3">
            <PrivacyNoticeBody
              language={text.language}
              content={text.content}
              data-testid={instituteConsent.grantNotice}
            />
          </div>
        </section>
        <AlertDialogFooter>
          <AlertDialogCancel disabled={pending}>{t('grantDialog.cancel')}</AlertDialogCancel>
          <Button
            type="button"
            title={t('grantDialog.confirm')}
            disabled={pending}
            onClick={onConfirm}
            data-testid={instituteConsent.grantConfirm}
          >
            {pending && <Loader2 className="size-4 animate-spin" aria-hidden="true" />}
            {t('grantDialog.confirm')}
          </Button>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
