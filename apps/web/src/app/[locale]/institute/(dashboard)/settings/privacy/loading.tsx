import { Skeleton } from '@roviq/ui';

export default function PrivacyNoticeLoading() {
  return (
    <div className="space-y-6">
      <Skeleton className="h-8 w-48" />
      <Skeleton className="h-96 rounded-lg" />
    </div>
  );
}
