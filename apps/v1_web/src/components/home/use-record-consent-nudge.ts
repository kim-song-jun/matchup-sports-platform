import { useEffect, useState, useSyncExternalStore } from 'react';
import { useV1RecordConsent, useV1UpdateRecordConsent } from '@/hooks/use-v1-api';
import { usePublicUserRecords } from '@/components/public-game-records/use-public-game-records';
import { appearsInRanking, describePendingRecord } from '@/components/public-game-records/record-consent-preview';
import { extractErrorMessage } from '@/lib/error-message';
import { RECORD_CONSENT_POLICY_HASH } from '@/lib/record-consent';
import {
  dismissRecordConsentNudge,
  lowerRecordConsentNudgeDismissal,
  shouldShowRecordConsentNudge,
} from '@/lib/session-storage';
import type { HomeViewModel } from './home.types';

const subscribeNothing = () => () => {};

/**
 * 경기 기록 공개 동의 홈 배너 (Task 154 P0-3 → Task 180 G9).
 *
 * ## 언제 뜨나
 * 켜도 아무것도 안 보이는 사람에게 조르면 켜고 나서 화면이 그대로라 신뢰만 잃는다. 그래서 서버가
 * 계산한 `pendingRecordCount`(지금 켜면 공개될 경기 수)가 1 이상일 때만 뜬다.
 *
 * ## 언제 다시 뜨나 / 언제 영영 안 뜨나
 * - **X(넘기기)** 는 "지금 대기 중인 경기들만 넘김"이다. 넘긴 뒤 공개를 기다리는 경기가 새로 생기면
 *   다시 뜬다(브라우저에 기억 -- `lib/session-storage.ts`).
 * - **"공개하지 않을래요"**(배너)와 설정 화면의 **"공개 안 함"** 은 서버에 응답을 남긴다(`hasResponded`).
 *   그 사람만 영구히 안 뜬다. 응답 기록이 없는 "아직 안 물어봄"과 구분하려고 `granted:false` 가 아니라
 *   `hasResponded` 를 본다.
 *
 * 배너 안에 내 기록 한 줄을 보여 주므로(무엇이 공개되는지 모르는 동의를 막는다) 그 조회가 끝난 뒤에
 * 뜬다. 조회가 실패해도 배너는 기록 한 줄 없이 뜬다. 뜰지 아직 모르는 동안은 `pending` 이다.
 */
export function useRecordConsentNudge({
  enabled,
  userId,
  onGranted,
  onDeclined,
}: {
  enabled: boolean;
  userId: string | null;
  /** 공개가 저장된 직후. 배너는 저장 응답으로 곧바로 사라지므로 확인 안내는 배너 밖에서 띄운다. */
  onGranted?: () => void;
  /** 「공개 안 함」이 저장된 직후. 위와 같은 이유로 배너 밖에서 띄운다. */
  onDeclined?: () => void;
}): { nudge: HomeViewModel['recordConsentNudge']; pending: boolean } {
  // /me/* 라 손님은 부르지 않는다(401).
  const consent = useV1RecordConsent({ enabled });
  const updateConsent = useV1UpdateRecordConsent();
  // 브라우저 저장소는 서버 렌더에 없다 -- 하이드레이션이 끝난 뒤에만 읽는다. 앱 안에서 홈으로 돌아오면 첫 렌더부터 true 다.
  const hydrated = useSyncExternalStore(subscribeNothing, () => true, () => false);
  const [dismissedAt, setDismissedAt] = useState<number | null>(null);

  const pendingCount = consent.data?.pendingRecordCount ?? 0;
  // 옛 서버 응답에는 `hasResponded` 가 없다 -- 그때는 판단 근거가 없으므로 띄우지 않는다.
  const candidate =
    enabled && userId !== null && consent.data?.hasResponded === false && pendingCount > 0;

  useEffect(() => {
    if (candidate && userId !== null) lowerRecordConsentNudgeDismissal(userId, pendingCount);
  }, [candidate, userId, pendingCount]);

  const visible =
    hydrated &&
    candidate &&
    userId !== null &&
    (dismissedAt === null || pendingCount > dismissedAt) &&
    shouldShowRecordConsentNudge(userId, pendingCount);

  const records = usePublicUserRecords(visible && userId !== null ? userId : '');
  const recordsSettled = records.isSuccess || records.isError;
  if (!visible || userId === null || !recordsSettled) {
    return { nudge: undefined, pending: enabled && (!hydrated || consent.isPending || (visible && !recordsSettled)) };
  }

  const firstPage = records.data?.pages[0];
  const latest = firstPage?.items[0];
  const nudge: HomeViewModel['recordConsentNudge'] = {
    pendingCount,
    latestRecord: latest === undefined ? undefined : describePendingRecord(latest),
    mentionsRanking: firstPage !== undefined && appearsInRanking(firstPage.summary),
    saving: updateConsent.isPending,
    granting: updateConsent.isPending && updateConsent.variables?.granted === true,
    errorMessage: updateConsent.isError
      ? extractErrorMessage(
          updateConsent.error,
          updateConsent.variables?.granted === false
            ? '공개 안 함을 저장하지 못했어요. 잠시 후 다시 시도해 주세요.'
            : '공개하지 못했어요. 잠시 후 다시 시도해 주세요.',
        )
      : undefined,
    onGrant: () => {
      updateConsent.mutate(
        { granted: true, policyHash: RECORD_CONSENT_POLICY_HASH },
        { onSuccess: () => onGranted?.() },
      );
    },
    onDecline: () => {
      updateConsent.mutate(
        { granted: false, policyHash: RECORD_CONSENT_POLICY_HASH },
        { onSuccess: () => onDeclined?.() },
      );
    },
    onDismiss: () => {
      dismissRecordConsentNudge(userId, pendingCount);
      setDismissedAt(pendingCount);
    },
  };
  return { nudge, pending: false };
}
