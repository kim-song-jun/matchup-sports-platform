import type { Metadata } from 'next';
import { MyInquiryDetailClient } from '@/components/my/my-inquiries-client';

export const metadata: Metadata = { title: '문의 상세' };

type PageProps = {
  params: Promise<{ id: string }>;
};

export default async function MyInquiryDetailPage({ params }: PageProps) {
  const { id } = await params;
  return <MyInquiryDetailClient inquiryId={id} />;
}
