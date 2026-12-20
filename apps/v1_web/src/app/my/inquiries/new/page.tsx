import type { Metadata } from 'next';
import { MyInquiryCreateClient } from '@/components/my/my-inquiries-client';
import { parseReportTarget } from '@/lib/report-target';

export const metadata: Metadata = { title: '문의 작성' };

export default async function MyInquiryNewPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  return <MyInquiryCreateClient reportTarget={parseReportTarget(await searchParams)} />;
}
