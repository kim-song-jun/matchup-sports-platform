/**
 * 홈 상단 배너 표시 정책 (Task 154 P2-1, 사용자 선택 A안).
 *
 * ## 왜 필요한가
 * 여러 배너가 각자 독립 조건으로 뜬다. 조건이 겹치면 한꺼번에 쌓여 인사말·통계·
 * 추천이 전부 접힘 아래로 밀린다(alpha 실화면에서 2개가 연달아 뜨는 것을 확인했고,
 * 미인증 사용자면 넷까지 간다).
 *
 * ## A안: 성격에 따라 다르게 센다
 * 배너를 두 부류로 나눈다.
 *
 * - **차단성(blocking)**: 안 보이면 사용자가 *막힌 이유를 알 수 없는* 것. 휴대폰 인증이
 *   여기 해당한다 — 인증 전에는 매치 신청·대회 등록이 전부 거부되는데 조회는 되므로
 *   화면상 정상으로 보인다. **상한에서 제외하고 항상 보여준다.**
 * - **유도(nudge)**: 안 보여도 사용자가 막히지 않는 것. 우선순위대로 **한 번에 하나만**
 *   보여주고 나머지는 다음 방문으로 미룬다.
 *
 * 이 구분이 이 파일의 전부다. 넷을 같은 무게로 세면 차단성 배너가 유도 배너에 밀려
 * "왜 신청이 안 되지" 상태로 이탈하는 경우가 생긴다.
 *
 * ## 우선순위 근거 (2026-08-24 프로덕션 실측)
 * `recordConsent` 를 `pendingReviews` 앞에 둔다:
 *   - 신원 연결 1,384건 중 **131명 / 383경기가 동의만 켜면 즉시 공개**되는데 동의한
 *     사람이 0명이다. 이 배너는 횟수 상한이 없고 X 로 넘겨도 새 대기 경기가 생기면 다시
 *     뜨므로, 후기 배너에 밀려도 영영 못 보는 일은 없다(밀린 방문만 한 번 건너뛴다).
 *   - `pendingReviews` 는 0건이 되면 스스로 사라지므로 영구 점유 위험이 없다.
 *
 * ## 답이 오기 전에는 고르지 않는다
 * 배너의 조건은 서로 다른 요청이 채운다. 먼저 온 답만으로 고르면 나머지가 도착할 때 카드가
 * 바뀌며 아래 화면이 밀린다. 그래서 앞선 후보가 `'unknown'` 이면 `'undecided'` 를 돌려주고,
 * 화면은 그동안 자리표시를 둔다. 얼마나 기다릴지는 호출부가 정한다.
 *
 * ## 어드민 설정화 여지
 * 지금 순서는 이 파일의 상수다(어드민 화면 없음). 나중에 서버에서 순서를 내려주게
 * 되면 `NUDGE_PRIORITY` 를 인자로 받게 바꾸면 되고, 호출부는 그대로다 — 그래서
 * 렌더 컴포넌트가 아니라 순수 함수로 떼어 뒀다.
 */

/**
 * 유도 배너 식별자. 배열 순서가 곧 우선순위다(앞이 우선).
 *
 * Task 180 G7(F29·F34): 팀 초대·가입 신청을 맨 앞에 둔다 — **남이 내 응답을 기다리는 일**이라서다.
 * 둘 다 처리하면 사라지므로(0건이면 조건이 꺼진다) 영구 점유 위험은 후기 배너와 같다.
 */
export const NUDGE_PRIORITY = ['teamInvitation', 'joinRequests', 'recordConsent', 'pendingReviews'] as const;

export type HomeNudgeKey = (typeof NUDGE_PRIORITY)[number];

/** `'unknown'` 은 이 배너가 뜰지 정하는 답이 아직 오지 않은 상태다. */
type NudgeAvailability = boolean | 'unknown';

export interface HomeBannerAvailability {
  /** 차단성 — 상한에서 제외되어 available 이면 항상 보인다. */
  readonly phoneVerify: boolean;
  readonly teamInvitation: NudgeAvailability;
  readonly joinRequests: NudgeAvailability;
  readonly recordConsent: NudgeAvailability;
  readonly pendingReviews: NudgeAvailability;
}

export interface HomeBannerDecision {
  readonly showPhoneVerify: boolean;
  /** 이번 방문에 보여줄 유도 배너 하나. 없으면 null, 앞선 후보의 답을 기다리느라 아직 못 고르면 `'undecided'`. */
  readonly nudge: HomeNudgeKey | 'undecided' | null;
  /** 조건은 맞지만 이번엔 밀린 유도 배너들. 진단·테스트용이며 렌더에는 쓰지 않는다. */
  readonly deferred: readonly HomeNudgeKey[];
}

/**
 * 한 번에 보여줄 유도 배너 수. 1인 이유는 차단성 배너가 이미 한 자리를 쓸 수 있어서
 * 최악의 경우에도 상단이 2개를 넘지 않게 하기 위해서다.
 */
export const MAX_NUDGES = 1;

export function decideHomeBanners(available: HomeBannerAvailability): HomeBannerDecision {
  const eligible = NUDGE_PRIORITY.filter((key) => available[key] === true);
  const first = NUDGE_PRIORITY.find((key) => available[key] !== false);
  if (first !== undefined && available[first] === 'unknown') {
    return { showPhoneVerify: available.phoneVerify, nudge: 'undecided', deferred: eligible };
  }
  const shown = eligible.slice(0, MAX_NUDGES);
  return {
    showPhoneVerify: available.phoneVerify,
    nudge: shown[0] ?? null,
    deferred: eligible.slice(MAX_NUDGES),
  };
}
