import type { Metadata } from 'next';
import { SearchExperience } from '@/components/search/search-experience';

export const metadata: Metadata = { title: '검색' };

export default function NewSearchPage() {
  return <SearchExperience state="new" />;
}
