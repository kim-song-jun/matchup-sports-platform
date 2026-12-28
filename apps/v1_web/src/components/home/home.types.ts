import type { HomeBannerDecision } from '@/lib/home-banner-policy';
import type { PendingRecordLine } from '@/components/public-game-records/record-consent-preview';
import type { V1HomeTeamActivity } from '@/types/api';
import type { HomeBlockPhase } from './use-home-block-height';

export type HomeNotice = {
  id: string;
  title: string;
  summary: string;
  trailing: string;
  body?: string;
};

export type HomePopup = {
  id: string;
  title: string;
  body: string;
  content?: import('@/types/api').V1RichContentDocument | null;
  trailing: string;
  linkUrl?: string | null;
  linkLabel?: string | null;
};

export type HomeViewModel = {
  signedOut: boolean;
  network: boolean;
  hasNewNotification: boolean;
  chatUnreadCount: number;
  chatHref: string;
  /**
   * 홈 요약 전 — 누가 여는지 서버 렌더에서 모르므로 로그인 뼈대와 손님 모양을 둘 다 그리고 `<html>` 속성 CSS 가 하나만 보인다
   * (`lib/home-layout-hint.ts`). 로그인한 사람에게 손님 문구가, 손님에게 로그인 뼈대가 비치지 않는다.
   */
  authPending?: boolean;
  /** 맨 위 카드 묶음의 단계(`useHomeBlockHeight`) — 어떤 카드가 뜰지 답을 기다리는 동안 `pending`, 다 정해지면 `settled`. */
  topCards?: HomeBlockPhase;
  /**
   * 내 팀 쪽 정보(다음 경기 · 팀 유무). undefined/null 이면 그리지 않는다 -- null 은 서버가
   * 계산하지 못한 경우라 "팀이 없다"고 읽어 빈 상태를 띄우면 안 된다.
   */
  teamActivity?: V1HomeTeamActivity | null;
  popup: HomePopup | null;
  notices: HomeNotice[];
  /**
   * 홈 상단 배너 표시 결정 (Task 154 P2-1). 각 배너의 `undefined` 여부와 **별개**로,
   * 이 값이 "이번 방문에 실제로 어느 유도 배너를 보여줄지"를 정한다 -- 조건이 맞아도
   * 여기서 선택되지 않은 유도 배너는 렌더하지 않는다. 차단성(휴대폰 인증)은 이 예산
   * 밖이라 조건만 맞으면 항상 보인다. 정책은 `lib/home-banner-policy.ts`.
   */
  bannerDecision: HomeBannerDecision;
  /**
   * 경기 기록 공개 동의 유도 배너 (Task 154 P0-3, Task 180 G9). undefined면 렌더하지 않는다.
   * 아직 응답한 적 없고, **켜면 실제로 공개될 기록이 있는** 사용자에게만 뜬다 --
   * 연결·공식확정이 안 끝난 사람에게 조르면 켜도 화면이 그대로라 신뢰만 잃는다.
   */
  recordConsentNudge?: {
    /** 지금 켜면 공개될 경기 수. 0이면 애초에 이 객체가 undefined 다. */
    pendingCount: number;
    /** 가장 최근 공개 대기 기록. 기록 조회가 실패했으면 undefined -- 그때는 한 줄 없이 뜬다. */
    latestRecord?: PendingRecordLine;
    /** 공개하면 득점·도움 순위에 이름이 오르는 사람인지. 오르지 않는데 오른다고 말하지 않기 위한 값. */
    mentionsRanking: boolean;
    /** 공개하기·공개하지 않을래요 어느 쪽이든 저장 중이면 true — 두 버튼을 함께 잠근다. */
    saving: boolean;
    /** 그중 공개하기를 저장하는 중일 때만 true — 공개하기 글자만 「적용 중」으로 바꾼다. */
    granting: boolean;
    /** 저장이 실패했을 때의 안내 문장(공개하기·공개하지 않을래요 각각의 문구). 다음 시도가 시작되면 사라진다. */
    errorMessage?: string;
    onGrant: () => void;
    /** 서버에 「공개 안 함」 응답을 남긴다 -- 새 경기가 생겨도 이 배너가 다시 뜨지 않는다. */
    onDecline: () => void;
    /** 지금 대기 중인 경기들만 넘긴다. 새 경기가 생기면 다시 뜬다. */
    onDismiss: () => void;
  };
  /**
   * 휴대폰 본인인증을 아직 완료하지 않은 계정에게 상시 노출하는 배너. undefined면 렌더하지 않는다.
   * 인증 전에는 쓰기가 전부 막히므로 닫기(dismiss)를 제공하지 않는다.
   */
  phoneVerifyNudge?: {
    onVerify: () => void;
  };
  /**
   * 소셜 가입 때 정보 입력을 미룬 계정에게 상시 노출하는 배너. 쓰기가 막힌 이유를 알려 주는
   * 차단성 배너라 phoneVerifyNudge 와 같은 자리를 쓰고, 닫기를 제공하지 않는다.
   */
  activityProfileNudge?: {
    onEnter: () => void;
  };
};
