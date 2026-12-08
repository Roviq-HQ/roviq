import { redirect } from 'next/navigation';

// The breadcrumb links to this path; it has no screen of its own.
export default async function ResellerBillingIndexPage({
  params,
}: {
  params: Promise<{ locale: string }>;
}) {
  const { locale } = await params;
  redirect(`/${locale}/billing/dashboard`);
}
