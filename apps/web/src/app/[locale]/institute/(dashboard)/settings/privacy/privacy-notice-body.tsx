import { cn } from '@roviq/ui';

/** Notice text as the institute typed it: plain text, never HTML. */
export function PrivacyNoticeBody({
  language,
  content,
  className,
  'data-testid': testId,
}: {
  language: string;
  content: string;
  className?: string;
  'data-testid'?: string;
}) {
  return (
    <div
      lang={language}
      className={cn('whitespace-pre-wrap break-words text-sm leading-6', className)}
      data-testid={testId}
    >
      {content}
    </div>
  );
}
