'use client';

import { AdminPageHeader } from '@/components/admin';
import { VenueForm } from '../venue-form';

export default function NewVenuePage() {
  return (
    <>
      <AdminPageHeader title="구장 등록" description="공개하기 전에는 이용자에게 보이지 않아요." back={{ fallbackHref: '/admin/venues', label: '구장 목록' }} />
      <VenueForm />
    </>
  );
}
