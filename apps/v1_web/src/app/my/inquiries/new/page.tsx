import { MyInquiryCreateClient } from '@/components/my/my-inquiries-client';
import { parseReportTarget } from '@/lib/report-target';

export default async function MyInquiryNewPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  return <MyInquiryCreateClient reportTarget={parseReportTarget(await searchParams)} />;
}
