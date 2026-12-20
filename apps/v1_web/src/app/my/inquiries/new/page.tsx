import type { Metadata } from 'next';
import { MyInquiryCreateClient } from '@/components/my/my-inquiries-client';

export const metadata: Metadata = { title: '문의 작성' };

export default function MyInquiryNewPage() {
  return <MyInquiryCreateClient />;
}
