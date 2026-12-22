'use client';

import { useEffect, useState, useSyncExternalStore } from 'react';
import { useV1MasterRegions, useV1Profile } from '@/hooks/use-v1-api';
import { useV1AuthMe } from '@/hooks/use-v1-app-shell';
import { isUnauthenticatedError, retryTransientFailure } from '@/lib/api-client';
import {
  applyListRegionMemory,
  clearListRegionMemory,
  readListRegionMemory,
  subscribeListRegionMemory,
  writeListRegionMemory,
} from '@/lib/list-region-memory';
import { listRegionNotice, resolveListRegionPreference, resolveMyTeamRegion, type ListRegionSlot } from '@/lib/list-region-preference';
import { hasStoredV1Session } from '@/lib/session-storage';
import type { ListRegionHoldControl } from './use-list-region-hold';

const notReadYet = () => undefined;

/** 활동 지역 설정 화면. */
export const LOCATION_SETTINGS_HREF = '/my/settings/location';

/**
 * 매치·팀 매치·대회/리그·팀 목록의 "내 지역 먼저" — 저장한 활동 지역(시/도)을 요청에 실을 값과 목록 머리 안내로 돌려준다.
 * 기준은 저장한 활동 지역뿐이다(소속 팀이 있어도 대신하지 않는다). 위치 권한은 쓰지 않고, 비로그인은 프로필을 묻지 않는다.
 * 프로필이 오기 전에는 이 기기의 기억(`lib/list-region-memory.ts`)을 쓴다. 판정 규칙은 `lib/list-region-preference.ts` 하나다.
 */
export function useListRegionPreference({ applicable, noun, linkRegionId, isContinuation = false, viewKey = '' }: {
  /** 이 목록에 지금 지역 우선을 걸 수 있는가 — 지역을 직접 고른 목록에는 걸지 않는다. */
  applicable: boolean;
  /** 안내 문구가 부르는 목록의 이름(매치·팀 매치·대회·리그…). */
  noun: string;
  /** 이어 보기 주소가 싣고 온 기준(URL 의 `near`). 없으면 undefined. */
  linkRegionId?: string;
  isContinuation?: boolean;
  /** 같은 화면 안에서 목록을 가르는 값(필터). 가림이 기본 순서로 풀린 기억은 이 값이 바뀌면 버린다. */
  viewKey?: string;
}) {
  const regions = useV1MasterRegions();
  const authMe = useV1AuthMe({ enabled: true, retry: retryTransientFailure });
  const userId = authMe.data?.user?.id;
  // 세션이 끝나도 React Query 는 앞서 받은 계정·프로필을 들고 있다 — 401 이 오면 그 값으로 순서·안내를 정하지 않는다.
  const signedOut = (authMe.isError && isUnauthenticatedError(authMe.error)) || Boolean(authMe.data && !userId);
  const signedIn = Boolean(userId) && !signedOut;
  const profile = useV1Profile({ enabled: signedIn });
  const master = regions.data ?? [];
  const live = resolveMyTeamRegion({
    unresolved: authMe.isPending || (signedIn && (profile.isPending || profile.isError)) || regions.isPending,
    saved: signedIn ? profile.data?.regions : undefined,
    master,
  });

  // 서버 렌더와 하이드레이션 첫 렌더는 저장소를 읽지 않는다(`undefined` = 아직 안 읽음). 화면 안 이동은 첫 렌더부터 읽는다.
  const memory = useSyncExternalStore(subscribeListRegionMemory, readListRegionMemory, notReadYet);
  const [hydrating] = useState(() => memory === undefined);
  // '지역 없음'은 화면을 열 때의 기억으로 가른다 — 카드를 보여 준 뒤에 새로 적힌 값으로 가림을 바꾸지 않는다.
  const [memoryAtOpen, setMemoryAtOpen] = useState(memory);
  if (memoryAtOpen === undefined && memory !== undefined) setMemoryAtOpen(memory);
  // 시간 초과·실패로 기본 순서를 보여 준 목록. 늦게 온 답으로 다시 섞지 않는다.
  const [givenUp, setGivenUp] = useState<{ viewKey: string; slot: ListRegionSlot | undefined } | null>(null);

  const otherAccount = Boolean(memory && userId && memory.userId !== userId);
  // 프로필과 지역 목록을 모두 받았는데도 모르는 지역이면 옛 기억도 믿을 수 없다. 조회 중·실패는 해당하지 않는다.
  const regionMissing = signedIn && live.status === 'unknown'
    && Boolean(profile.data) && !profile.isError && !profile.isPending
    && Boolean(regions.data) && !regions.isPending;
  const liveStatus = signedIn ? live.status : 'unknown';
  const provinceId = live.status === 'ready' ? live.provinceId : undefined;
  const provinceName = live.status === 'ready' ? live.provinceName : undefined;
  // 지우기와 쓰기를 한 곳에서 정한다 — 나뉘면 로그아웃 뒤에 남은 캐시로 다시 쓴다.
  useEffect(() => {
    if (signedOut || regionMissing || (otherAccount && liveStatus === 'unknown')) {
      clearListRegionMemory();
      return;
    }
    if (!userId || liveStatus === 'unknown') return;
    writeListRegionMemory(provinceId && provinceName
      ? { userId, status: 'ready', provinceId, provinceName }
      : { userId, status: 'none' });
  }, [signedOut, regionMissing, otherAccount, userId, liveStatus, provinceId, provinceName]);

  const { myRegion, signedIn: regionSignedIn } = applyListRegionMemory({
    memory: signedOut || regionMissing ? null : memory ?? null,
    live,
    authPending: authMe.isPending,
    userId,
    profileFailed: profile.isError,
  });
  const preference = resolveListRegionPreference({ applicable, signedIn: regionSignedIn, linkRegionId, isContinuation, myRegion, master });
  const liveNotice = listRegionNotice(preference, LOCATION_SETTINGS_HREF, noun);
  const stayDefault = givenUp?.viewKey === viewKey && !signedOut;
  const notice = stayDefault ? givenUp.slot : liveNotice;
  // 기억을 읽기 전(서버 HTML·첫 렌더)에는 안내가 붙을 수 있는 목록에 자리만 둔다. 보일지는 CSS 가 정한다.
  const reserve = memory === undefined && applicable && !isContinuation && !linkRegionId;
  const slot: ListRegionSlot | undefined = notice ?? (reserve ? 'reserve' : undefined);
  const preferRegionId = !stayDefault && preference.status === 'ready' ? preference.regionId : undefined;
  const orderable = applicable && !isContinuation && !linkRegionId;
  const candidate = orderable && memory !== undefined && !stayDefault && !signedOut
    && memoryAtOpen?.status !== 'none' && hasStoredV1Session();
  // 끝내 지역을 알 수 없는 경우 — 기다리지 않는다.
  const failed = (authMe.isError && !userId)
    || (signedIn && preference.status !== 'ready' && (profile.isError || regions.isError || regionMissing));
  // 기억은 임시값이다 — 실제 답까지 받아야 순서가 정해진 것이라, 보여 준 뒤에 다른 지역으로 바뀌지 않는다.
  const unresolved = authMe.isPending || (signedIn && profile.isPending) || regions.isPending || preference.status === 'pending';
  const hold: ListRegionHoldControl = {
    orderable,
    candidate,
    failed,
    unresolved,
    hydrated: memory !== undefined,
    hydrating,
    preferRegionId,
    linkRegionId,
    giveUp: () => setGivenUp({
      viewKey,
      slot: typeof slot === 'object' && !slot.link ? { ...slot, hidden: true } : slot,
    }),
  };
  return {
    preferRegionId,
    hold,
    notice: slot,
    myRegion,
    authMe,
    signedIn,
    profile,
    regions,
  };
}
