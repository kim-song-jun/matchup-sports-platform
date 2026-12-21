'use client';

import { useEffect, useState } from 'react';
import { useSearchParams } from 'next/navigation';

import { useShellOverride } from '@/components/v1-ui/shell-override';
import { ErrorState } from '@/components/v1-ui/primitives';
import { extractErrorMessage } from '@/lib/error-message';
import { usePublicUserRecords, usePublicUserRecordsOverview } from '@/components/public-game-records/use-public-game-records';
import { UserRecordsContent, type UserRecordTabFilter, type UserRecordsSelectedTeam } from '@/components/public-game-records/user-records-content';
import {
  DEFAULT_USER_RECORD_FILTER,
  UserRecordsFilterBar,
  isUserRecordFilterApplied,
  userRecordTeamName,
  type UserRecordFilterValue,
} from '@/components/public-game-records/user-records-filter';

function RecordsSkeleton() {
  return (
    <div style={{ padding: '16px 20px', display: 'flex', flexDirection: 'column', gap: 12 }}>
      <div className="tm-skeleton" style={{ height: 90, borderRadius: 'var(--radius-control)' }} />
      <div className="tm-skeleton" style={{ height: 200, borderRadius: 'var(--radius-control)' }} />
    </div>
  );
}

function recordTabFromQuery(value: string | null): UserRecordTabFilter {
  return value === 'league' || value === 'tournament' || value === 'friendly' || value === 'personal' ? value : 'all';
}

const SEASON_PATTERN = /^\d{4}$/;
const MAX_TEAM_ID_LENGTH = 64;

/** 주소의 구분·팀·시즌. 허용하지 않는 값은 「전체」로 읽는다(서버도 같은 값만 받는다). */
function filterFromQuery(params: URLSearchParams): UserRecordFilterValue {
  const teamId = params.get('teamId');
  const season = params.get('season');
  return {
    type: recordTabFromQuery(params.get('type')),
    teamId: teamId && teamId.length <= MAX_TEAM_ID_LENGTH ? teamId : undefined,
    season: season && SEASON_PATTERN.test(season) ? season : undefined,
  };
}

function sameFilter(a: UserRecordFilterValue, b: UserRecordFilterValue) {
  return a.type === b.type && a.teamId === b.teamId && a.season === b.season;
}

export function UserRecordsPageClient({ userId }: { userId: string }) {
  // 구분·팀·시즌을 필터 한 줄로 고른다(2026-12-21). 값은 주소(?type·teamId·season)에 실려 상세에서 돌아와도 유지된다.
  // '전체'와 '개인'은 로컬 값이라 서버로 보내지 않는다('개인'은 애초에 이 API가 모르는 값이다) — 개인 구분은 팀·시즌도 서버에 보내지 않는다.
  const searchParams = useSearchParams();
  const queryString = searchParams.toString();
  const urlFilter = filterFromQuery(searchParams);
  const urlType = urlFilter.type;
  const urlTeamId = urlFilter.teamId;
  const urlSeason = urlFilter.season;
  const recordsPath = `/users/${encodeURIComponent(userId)}/records`;
  const [selection, setSelection] = useState({ userId, filter: urlFilter });
  const selectedFilter = selection.userId === userId ? selection.filter : urlFilter;
  useEffect(() => {
    // 빠른 연속 선택 뒤 늦게 도착한 이전 query는 현재 URL의 초안을 덮어쓰지 않는다.
    if (window.location.pathname === recordsPath && new URLSearchParams(window.location.search).toString() !== queryString) return;
    setSelection({ userId, filter: { type: urlType, teamId: urlTeamId, season: urlSeason } });
  }, [userId, urlType, urlTeamId, urlSeason, queryString, recordsPath]);
  const selectedType = selectedFilter.type;
  const serverType = selectedType === 'all' || selectedType === 'personal' ? undefined : selectedType;
  const queriedTeamId = selectedType === 'personal' ? undefined : selectedFilter.teamId;
  const queriedSeason = selectedType === 'personal' ? undefined : selectedFilter.season;
  const { data, isLoading, isError, error, refetch, hasNextPage, isFetchingNextPage, fetchNextPage } =
    usePublicUserRecords(userId, queriedSeason, serverType, queriedTeamId);
  // 팀·시즌 선택지는 필터와 무관한 전체 목록이어야 한다 — 필터가 걸렸을 때만 따로 받고, 아니면 지금 응답이 곧 전체다.
  const scoped = queriedTeamId !== undefined || queriedSeason !== undefined;
  const overviewQuery = usePublicUserRecordsOverview(userId, { enabled: scoped });

  const firstPage = data?.pages[0];
  const confirmedOwner = firstPage?.userId === userId && firstPage.viewerIsOwner === true;
  // 본인 확인 전의 「개인」은 전체로 읽는다 — 이때는 팀·시즌도 서버에 보내지 않았으므로 필터 값도 비운다.
  const personalUnconfirmed = selectedType === 'personal' && !confirmedOwner;
  const effectiveFilter: UserRecordFilterValue = personalUnconfirmed ? DEFAULT_USER_RECORD_FILTER : selectedFilter;
  const activeType = effectiveFilter.type;

  const changeFilter = (next: UserRecordFilterValue) => {
    if (next.type === 'personal' && !confirmedOwner) return;
    const normalized: UserRecordFilterValue = next.type === 'personal' ? { ...next, teamId: undefined } : next;
    const onRecordsPath = window.location.pathname === recordsPath;
    const params = new URLSearchParams(onRecordsPath ? window.location.search : queryString);
    if (normalized.type === 'all') params.delete('type');
    else params.set('type', normalized.type);
    if (normalized.teamId === undefined) params.delete('teamId');
    else params.set('teamId', normalized.teamId);
    if (normalized.season === undefined) params.delete('season');
    else params.set('season', normalized.season);
    const query = params.toString();
    const hash = onRecordsPath ? window.location.hash : '';
    setSelection({ userId, filter: normalized });
    // Next의 native-history 연동을 사용한다. null은 Next 검색 상태와 앱 history stamp를 함께 갱신한다.
    window.history.replaceState(null, '', `${recordsPath}${query ? `?${query}` : ''}${hash}`);
  };

  // 공유 링크로 들어온 방문자에게 "활동 기록"만 보여주면 누구의 기록인지 알 수 없다.
  // page.tsx 의 metadata.title 은 이미 닉네임을 붙이고 있었는데 화면 헤더만 제네릭이었다.
  // 공개 신원으로 쓸 수 있는 값은 닉네임뿐이며(D-03/D-11), 없으면 종전 문구를 그대로 둔다.
  // Hooks 규칙: loading/error 조기 return보다 위에서 항상 호출한다(fetch된 제목 패턴,
  // app-shell-promotion.md §1.9). 로딩/에러 중엔 firstPage가 없어 fragment의 기본값
  // ('활동 기록')이 그대로 유지된다.
  useShellOverride({
    title: firstPage?.nickname ? `${firstPage.nickname} 님의 활동 기록` : '활동 기록',
  });

  if (isLoading) {
    return <RecordsSkeleton />;
  }

  if (isError || !data || !firstPage) {
    const msg = extractErrorMessage(error, '활동 기록을 불러오지 못했어요.');
    return (
      <div style={{ padding: '40px 20px' }}>
        <ErrorState message={msg} onRetry={() => void refetch()} />
      </div>
    );
  }

  const combined = {
    ...firstPage,
    items: data.pages.flatMap((page) => page.items),
  };

  const overview = scoped ? overviewQuery.data : firstPage;
  const effectiveTeamId = effectiveFilter.type === 'personal' ? undefined : effectiveFilter.teamId;
  const teamRecord =
    effectiveTeamId === undefined
      ? undefined
      : (overview?.summary.byTeam ?? firstPage.summary.byTeam)?.find((team) => team.teamId === effectiveTeamId)
        ?? firstPage.summary.byTeam?.find((team) => team.teamId === effectiveTeamId);
  const selectedTeam: UserRecordsSelectedTeam | null =
    effectiveTeamId === undefined
      ? null
      : teamRecord
        ? { id: teamRecord.teamId, name: userRecordTeamName(effectiveTeamId, overview, firstPage) ?? '선택한 팀', currentMember: teamRecord.currentMember }
        : { id: effectiveTeamId, name: '선택한 팀', currentMember: true, linkable: false };
  // 다른 사람 화면에서 공개된 기록이 하나도 없으면 고를 것이 없다 — 필터를 그리지 않고 빈 상태만 보인다. 본인은 「개인」이 있어 항상 보인다.
  const showFilter = firstPage.viewerIsOwner || (overview ?? firstPage).summary.appearances > 0 || isUserRecordFilterApplied(effectiveFilter);

  return (
    <UserRecordsContent
      data={combined}
      hasNextPage={hasNextPage}
      isFetchingNextPage={isFetchingNextPage}
      onLoadMore={() => void fetchNextPage()}
      activeType={activeType}
      selectedTeam={selectedTeam}
      season={effectiveFilter.season}
      filterBar={
        showFilter ? (
          <UserRecordsFilterBar
            value={effectiveFilter}
            onChange={(next) => { if (!sameFilter(next, effectiveFilter)) changeFilter(next); }}
            isOwner={confirmedOwner}
            current={firstPage}
            queried={{ teamId: queriedTeamId, season: queriedSeason }}
            overview={overview}
          />
        ) : null
      }
    />
  );
}
