import type { ReactNode } from 'react';
import { RequireAuth } from '@/components/auth/require-auth';
import { MemberAccessChatGate } from '@/components/admin/member-access-chat-gate';
import { ChatListStateProvider } from '@/components/community/chat-list-state';

export default function ChatLayout({ children }: { children: ReactNode }) {
  return (
    <ChatListStateProvider>
      <RequireAuth><MemberAccessChatGate>{children}</MemberAccessChatGate></RequireAuth>
    </ChatListStateProvider>
  );
}
