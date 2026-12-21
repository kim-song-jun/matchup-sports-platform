'use client';

import { useState } from 'react';
import { AppBackLink } from '@/components/v1-ui/app-back-link';
import { Button } from '@/components/v1-ui/button';
import { ChevronLeftIcon } from '@/components/v1-ui/icons';
import { PageSkeleton } from '@/components/v1-ui/page-skeleton';
import { AlertBanner, Card, EmptyState, ErrorState } from '@/components/v1-ui/primitives';
import { useChatBlockedUsers } from '@/hooks/use-chat-safety';
import { extractErrorMessageUnlessGated } from '@/lib/error-message';

/** 채팅에서 차단한 사람을 모아 보고 푸는 화면. 채팅방 메뉴의 「채팅 차단 관리」와 같은 목록이다. */
export function ChatBlockedUsersPageClient() {
  const { blocked, unblock } = useChatBlockedUsers();
  const [unblockedName, setUnblockedName] = useState<string | null>(null);
  const unblockError = unblock.isError
    ? extractErrorMessageUnlessGated(unblock.error, '차단을 풀지 못했어요. 잠시 후 다시 시도해 주세요.')
    : null;

  const release = (userId: string, displayName: string) => {
    setUnblockedName(null);
    unblock.mutate(userId, { onSuccess: () => setUnblockedName(displayName) });
  };

  const items = blocked.data?.items ?? [];

  return (
    <div className="tm-my-shell tm-content-enter">
      <div className="tm-my-settings-desktop">
        <div className="tm-desktop-page-head tm-show-desktop">
          <AppBackLink className="tm-desktop-back" fallbackHref="/my/settings">
            <ChevronLeftIcon size={22} strokeWidth={2.5} />
          </AppBackLink>
          <h1 className="tm-text-heading">채팅 차단 관리</h1>
        </div>
        {blocked.isPending ? (
          <PageSkeleton variant="list" />
        ) : blocked.isError ? (
          <ErrorState message="차단 목록을 불러오지 못했어요. 잠시 후 다시 시도해 주세요." onRetry={() => void blocked.refetch()} />
        ) : (
          <div style={{ display: 'grid', gridTemplateColumns: 'minmax(0, 1fr)', gap: 16 }}>
            {unblockedName ? <AlertBanner tone="info" message={`${unblockedName}님의 차단을 풀었어요.`} /> : null}
            {unblockError ? <AlertBanner tone="error" message={unblockError} /> : null}
            {items.length === 0 ? (
              <EmptyState title="차단한 사람이 없어요" sub="채팅에서 차단한 사람이 있으면 여기에 모여요." />
            ) : (
              <>
                <p className="tm-text-caption" style={{ margin: 0, paddingInline: 4 }}>
                  차단을 풀면 그 사람의 이전 메시지도 다시 보여요.
                </p>
                <Card pad={0}>
                  <ul style={{ listStyle: 'none', margin: 0, padding: 0 }}>
                    {items.map((user) => (
                      <li key={user.userId} className="tm-my-menu-row">
                        <span className="tm-text-body" style={{ flex: 1, minWidth: 0, overflowWrap: 'anywhere' }}>{user.displayName}</span>
                        <Button
                          size="md"
                          variant="outline"
                          loading={unblock.isPending && unblock.variables === user.userId}
                          disabled={unblock.isPending}
                          onClick={() => release(user.userId, user.displayName)}
                          aria-label={`${user.displayName} 차단 풀기`}
                        >
                          차단 풀기
                        </Button>
                      </li>
                    ))}
                  </ul>
                </Card>
              </>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
