'use client';

import { useEffect, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import { useV1Notice, useV1Notices } from '@/hooks/use-v1-api';
import type { V1Notice, V1NoticeResponse, V1NoticesResponse } from '@/types/api';
import { gaClick } from '@/lib/click-analytics';
import { toNotice } from './notices.format';
import { NoticeDetailPageView, NoticeListPageView } from './notices-page';
import type { NoticeDetailViewModel, NoticeListViewModel } from './notices.types';
import { getNoticeDetailViewModel, getNoticeListViewModel } from './notices.view-model';

const NOTICE_CATEGORIES = ['전체', '업데이트', '안내'] as const;
const NOTICE_FILTER_OPTION = { 전체: 'all', 업데이트: 'update', 안내: 'info' } as const satisfies Record<(typeof NOTICE_CATEGORIES)[number], string>;

/** `seed` 는 서버가 받은 전체(무필터) 목록이다 — 분류를 고르면 쓰지 않는다. */
export function NoticeListPageClient({ seed }: { readonly seed?: V1NoticesResponse } = {}) {
  const searchParams = useSearchParams();
  const urlCategory = NOTICE_CATEGORIES.find((category) => category === searchParams.get('category')) ?? '전체';
  const [selectedCategory, setSelectedCategory] = useState(urlCategory);
  useEffect(() => setSelectedCategory(urlCategory), [urlCategory]);

  const query = useV1Notices(
    selectedCategory === '전체' ? undefined : { category: selectedCategory },
    { seed: selectedCategory === '전체' ? seed : undefined },
  );
  const fallback = getNoticeListViewModel();
  const categories = NOTICE_CATEGORIES.map((label) => ({
    label,
    active: selectedCategory === label,
    tracking: gaClick('notice_filter', { option: NOTICE_FILTER_OPTION[label] }),
    onSelect: () => {
      setSelectedCategory(label);
      const nextParams = new URLSearchParams(searchParams.toString());
      if (label === '전체') nextParams.delete('category');
      else nextParams.set('category', label);
      const nextQuery = nextParams.toString();
      // 주소를 바로 바꾼다 — router.replace 는 주소 반영이 늦을 수 있어, 그 사이 상세를 열면 들어온 화면이 이전 분류로 기록된다.
      window.history.replaceState(window.history.state, '', `/notices${nextQuery ? `?${nextQuery}` : ''}`);
    },
  }));

  const status: NoticeListViewModel['status'] = query.isPending
    ? 'loading'
    : query.isError
      ? 'error'
      : 'ready';

  // fallback 정적 목업은 ready 상태에서 실제 데이터가 없을 때만 사용한다.
  // 로딩·에러 중에는 목업을 실데이터처럼 노출하지 않는다.
  const noticesFromApi = query.data ? getNoticeItems(query.data).map(toNotice) : [];
  // Copilot: ready 상태에선 API 결과(빈 배열 포함)를 그대로 사용 — 실제 공지가 0건일 때
  // 목업을 실데이터처럼 노출하지 않는다. fallback 은 응답 자체가 없는 예외(query.data 부재)에만.
  const noticesReady = status === 'ready'
    ? (query.data ? noticesFromApi : fallback.notices)
    : [];
  const visibleNotices = selectedCategory === '전체'
    ? noticesReady
    : noticesReady.filter((notice) => notice.tag === selectedCategory);

  const model: NoticeListViewModel = {
    ...fallback,
    filters: categories,
    notices: visibleNotices,
    status,
    onRetry: query.isError ? () => query.refetch() : undefined,
  };

  return <NoticeListPageView model={model} />;
}

export function NoticeDetailPageClient({ noticeId, seed }: { noticeId: string; seed?: V1NoticeResponse | null }) {
  const query = useV1Notice(noticeId, { seed });
  const fallback = getNoticeDetailViewModel(noticeId);

  const status: NoticeDetailViewModel['status'] = query.isPending
    ? 'loading'
    : query.isError
      ? 'error'
      : 'ready';

  // fallback 정적 목업은 ready 상태에서 실제 데이터가 없을 때만 사용한다.
  // 로딩·에러 중에는 목업을 실데이터처럼 노출하지 않는다.
  const model: NoticeDetailViewModel = {
    ...fallback,
    notice:
      status === 'ready' && query.data
        ? toNotice(query.data.notice ?? fallbackNotice(noticeId))
        : fallback.notice,
    status,
    onRetry: query.isError ? () => query.refetch() : undefined,
  };

  return <NoticeDetailPageView model={model} />;
}

function getNoticeItems(data: unknown): V1Notice[] {
  if (Array.isArray(data)) return data as V1Notice[];
  if (typeof data === 'object' && data && 'notices' in data && Array.isArray((data as { notices?: unknown }).notices)) {
    return (data as { notices: V1Notice[] }).notices;
  }
  return [];
}

function fallbackNotice(noticeId: string): V1Notice {
  const fallback = getNoticeDetailViewModel(noticeId).notice;
  return {
    id: fallback.id,
    title: fallback.title,
    category: fallback.tag,
    body: fallback.body.join('\n'),
    publishedAt: new Date().toISOString(),
  };
}
