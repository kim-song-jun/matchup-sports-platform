'use client';

import { useEffect, useSyncExternalStore } from 'react';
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

const notReadYet = () => undefined;

/** 활동 지역 설정 화면. */
export const LOCATION_SETTINGS_HREF = '/my/settings/location';

/**
 * 매치·팀 매치·대회/리그·팀 목록의 "내 지역 먼저" — 저장한 활동 지역(시/도)을 요청에 실을 값과 목록 머리 안내로 돌려준다.
 * 기준은 저장한 활동 지역뿐이다(소속 팀이 있어도 대신하지 않는다). 위치 권한은 쓰지 않고, 비로그인은 프로필을 묻지 않는다.
 * 프로필이 오기 전에는 이 기기의 기억(`lib/list-region-memory.ts`)을 쓴다. 판정 규칙은 `lib/list-region-preference.ts` 하나다.
 */
export function useListRegionPreference({ applicable, noun, linkRegionId, isContinuation = false }: {
  /** 이 목록에 지금 지역 우선을 걸 수 있는가 — 지역을 직접 고른 목록에는 걸지 않는다. */
  applicable: boolean;
  /** 안내 문구가 부르는 목록의 이름(매치·팀 매치·대회·리그…). */
  noun: string;
  /** 이어 보기 주소가 싣고 온 기준(URL 의 `near`). 없으면 undefined. */
  linkRegionId?: string;
  isContinuation?: boolean;
}) {
  const regions = useV1MasterRegions();
  const authMe = useV1AuthMe({ enabled: true, retry: retryTransientFailure });
  const userId = authMe.data?.user?.id;
  const signedIn = Boolean(userId);
  const profile = useV1Profile({ enabled: signedIn });
  const master = regions.data ?? [];
  const live = resolveMyTeamRegion({
    unresolved: authMe.isPending || (signedIn && (profile.isPending || profile.isError)) || regions.isPending,
    saved: signedIn ? profile.data?.regions : undefined,
    master,
  });

  // 서버 렌더와 하이드레이션 첫 렌더는 저장소를 읽지 않는다(`undefined` = 아직 안 읽음). 화면 안 이동은 첫 렌더부터 읽는다.
  const memory = useSyncExternalStore(subscribeListRegionMemory, readListRegionMemory, notReadYet);

  const signedOut = (authMe.isError && isUnauthenticatedError(authMe.error)) || Boolean(authMe.data && !userId);
  const otherAccount = Boolean(memory && userId && memory.userId !== userId);
  useEffect(() => {
    if (!signedOut && !otherAccount) return;
    clearListRegionMemory();
  }, [signedOut, otherAccount]);

  const liveStatus = signedIn ? live.status : 'unknown';
  const provinceId = live.status === 'ready' ? live.provinceId : undefined;
  const provinceName = live.status === 'ready' ? live.provinceName : undefined;
  useEffect(() => {
    if (!userId || liveStatus === 'unknown') return;
    writeListRegionMemory(provinceId && provinceName
      ? { userId, status: 'ready', provinceId, provinceName }
      : { userId, status: 'none' });
  }, [userId, liveStatus, provinceId, provinceName]);

  const { myRegion, signedIn: regionSignedIn } = applyListRegionMemory({
    memory: signedOut ? null : memory ?? null,
    live,
    authPending: authMe.isPending,
    userId,
    profileFailed: profile.isError,
  });
  const preference = resolveListRegionPreference({ applicable, signedIn: regionSignedIn, linkRegionId, isContinuation, myRegion, master });
  const notice = listRegionNotice(preference, LOCATION_SETTINGS_HREF, noun);
  // 기억을 읽기 전(서버 HTML·첫 렌더)에는 안내가 붙을 수 있는 목록에 자리만 둔다. 보일지는 CSS 가 정한다.
  const reserve = memory === undefined && applicable && !isContinuation && !linkRegionId;
  const slot: ListRegionSlot | undefined = notice ?? (reserve ? 'reserve' : undefined);
  return {
    preferRegionId: preference.status === 'ready' ? preference.regionId : undefined,
    notice: slot,
    myRegion,
    authMe,
    signedIn,
    profile,
    regions,
  };
}
