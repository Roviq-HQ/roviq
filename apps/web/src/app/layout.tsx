import { PRODUCT_NAME } from '@roviq/common-types';
import type { Metadata } from 'next';

export const metadata: Metadata = {
  title: {
    default: PRODUCT_NAME,
    template: `%s | ${PRODUCT_NAME}`,
  },
  description: `${PRODUCT_NAME} — multi-tenant institute management platform`,
  icons: { icon: '/favicon.ico' },
  openGraph: {
    type: 'website',
    siteName: PRODUCT_NAME,
    title: PRODUCT_NAME,
    description: `${PRODUCT_NAME} — multi-tenant institute management platform`,
  },
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return children;
}
