import { ERASED_TEXT } from '@roviq/common-types';
import { useTranslations } from 'next-intl';
import { useCallback } from 'react';

interface Names {
  studentName: string;
  parentName: string;
  parentPhone: string;
}

/** The retention job overwrote the personal details of this enquiry. */
export function isEnquiryErased(enquiry: Pick<Names, 'studentName'>): boolean {
  return enquiry.studentName === ERASED_TEXT;
}

/** What to show for an enquiry's student and parent; an erased one has neither. */
export function useEnquiryNames() {
  const t = useTranslations('admission');
  return useCallback(
    (enquiry: Names) =>
      isEnquiryErased(enquiry)
        ? { student: t('enquiries.erased'), parent: null, phone: null }
        : {
            student: enquiry.studentName,
            parent: enquiry.parentName,
            phone: `+91 ${enquiry.parentPhone}`,
          },
    [t],
  );
}
