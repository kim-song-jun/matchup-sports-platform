import type { Metadata } from 'next';
import { ChatBlockedUsersPageClient } from '@/components/my/chat-blocked-users-page-client';

export const metadata: Metadata = { title: '채팅 차단 관리' };

export default function MyChatBlocksPage() {
  return <ChatBlockedUsersPageClient />;
}
