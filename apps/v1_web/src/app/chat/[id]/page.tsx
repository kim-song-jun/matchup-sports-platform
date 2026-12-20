import type { Metadata } from 'next';
import { ChatRoomPageClient } from '@/components/community/community-api-clients';

export const metadata: Metadata = { title: '채팅방' };

export default async function ChatRoomPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return <ChatRoomPageClient roomId={id} />;
}
