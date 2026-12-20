import type { Metadata } from 'next';
import { MyInquiriesListClient } from '@/components/my/my-inquiries-client';

export const metadata: Metadata = { title: '문의 내역' };

export default function MyInquiriesPage() {
  return <MyInquiriesListClient />;
}
