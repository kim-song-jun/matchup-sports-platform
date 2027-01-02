import type { StagePlan } from './stage-plan';
// 리그 대진 모양은 `league-match.ts` 가 단일 소스다 — 여기서 다시 선언하면 두 모양이
// 생기고 서버 계약이 바뀔 때 조용히 갈린다. (league-match.ts 는 이 파일을 import 하지
// 않으므로 순환이 없다.)
import type { V1LeagueFixture } from './league-match';
import type { GamePeriodDuration, GameRealtimeAuthorization } from './game-operations';

export type ApiEnvelope<T> = {
  status: 'success';
  data: T;
  timestamp: string;
};

export type ApiErrorBody = {
  status: 'error';
  statusCode: number;
  code: string;
  message: unknown;
  details?: unknown;
  requestId?: string;
  timestamp: string;
};

// 서버 buildPageInfo 응답과 1:1 대응한다. 커서 전용 목록과 페이지 번호 목록이
// 같은 타입을 쓰도록 이름을 붙였다 — 목록마다 인라인으로 복사하면 확장이 어긋난다.
export type PageInfo = {
  nextCursor: string | null;
  hasNext: boolean;
  // 페이지 번호 페이지네이션. 서버가 buildPageInfo 로 내려주는 목록에만 존재하며,
  // 아직 커서만 지원하는 목록에서는 undefined 다 — 화면은 있을 때만 페이지 UI 를 그린다.
  page?: number;
  limit?: number;
  total?: number;
  totalPages?: number;
  hasPrev?: boolean;
  // 팀·개인 매치·팀 매치 목록의 첫 페이지(커서 없음)에만 실린다. 필터가 적용된 전체 건수.
  totalCount?: number;
};

/** 목록 칩 건수. 첫 페이지에만 실리며 종목 건수는 종목 필터만 뺀 나머지 필터로 센 값이다. */
export type ListFacets = {
  sports: Array<{ sportId: string; count: number }>;
  /** 팀 목록에는 없다. 나머지 필터는 그대로 두고 `today` 토글을 켠 건수. */
  today?: number;
  /** 팀 목록에는 없다. 나머지 필터는 그대로 두고 `recruitingOnly` 토글을 켠 건수. */
  recruiting?: number;
};

export type CursorPage<T> = {
  items: T[];
  nextCursor: string | null;
  pageInfo?: PageInfo;
  facets?: ListFacets;
};

export type AdminListSummary = {
  total: number;
  byStatus: Record<string, number>;
  byCategory?: Record<string, number>;
  byAudience?: Record<string, number>;
  /** 문의 목록 전용 — 신고(`category: 'report'`) 사유별 건수. 5개 키 전부 존재, 없으면 0. */
  byReportReason?: Record<string, number>;
  /** 문의 목록 전용 — 사유 필터만 뺀 같은 조건의 총 건수('전체 사유'). 사유 미지정(null) 신고 포함. */
  reportReasonTotal?: number;
  /** 회원 목록: 자기 그룹 선택만 제외하고 검색·다른 필터를 적용한 집계. */
  bySignup?: Record<string, number>;
  byProvider?: Record<string, number>;
  signupTotal?: number;
  providerTotal?: number;
};

export type AdminCursorPage<T> = CursorPage<T> & {
  summary: AdminListSummary;
};

export type V1Status = 'open' | 'pending' | 'confirmed' | 'closed' | 'cancelled';
export type V1MatchApiStatus = V1Status | 'recruiting' | 'completed' | 'expired' | 'full' | 'in_progress' | 'completion_pending' | 'on_hold' | 'scheduled';
export type V1TeamMatchApiStatus = 'recruiting' | 'closed' | 'matched' | 'cancelled' | 'completed' | 'expired';
export type V1ViewerState = 'none' | 'guest' | 'host' | 'requested' | 'approved' | 'participant' | 'rejected' | 'withdrawn' | 'expired' | 'cancelled_by_host';
export type V1TeamMatchViewerState = 'none' | 'guest' | 'host_team' | 'requested' | 'approved' | 'rejected' | 'withdrawn';
export type TrustState = 'verified' | 'estimated' | 'sample';

export type V1User = {
  id: string;
  email: string | null;
  displayName: string;
  onboardingStatus: string;
};

/**
 * 계정 찾기로 찾은 계정. 휴대폰 인증만으로는 가입 수단(`providers`·`hasPassword`)과 탈퇴 대기 여부까지만 오고,
 * `maskedEmail`·`withdrawalPendingUntil` 은 null 이다. 메일함 소유를 증명한 요청(이메일 찾기, 또는 번호 찾기에
 * 같은 계정의 `email`+`emailProofToken` 을 함께 보낸 요청)에만 채워진다. 이메일은 마스킹된 값만 내려온다.
 */
export type V1FoundAccount = {
  maskedEmail: string | null;
  /** 이 계정에 이메일이 있어 이메일 증명을 받을 수 있는지. 값이 false 면 이메일로 다시 확인하자고 권하지 않는다. 주소는 싣지 않는다. */
  emailProofAvailable: boolean;
  providers: string[];
  hasPassword: boolean;
  /** 탈퇴를 신청해 유예 중인 계정이면 true. 끝나는 날은 `withdrawalPendingUntil` 이 메일함 증명 뒤에만 채운다. */
  withdrawalPending: boolean;
  /** 탈퇴 유예가 끝나는 시각(ISO). 메일함 증명이 없거나 활성 계정이거나 탈퇴 신청 기록이 없으면 null. */
  withdrawalPendingUntil: string | null;
};

export type V1AuthMe = {
  /**
   * 카카오 가입 진행 중에만 채워진다 — 카카오 동의항목이 승인된 앱에서만 값이 오고,
   * 미승인이면 null 이라 화면은 기존처럼 직접 입력을 받는다.
   *
   * 서버는 항상 이 키를 내려주지만(해당 없으면 null) 타입은 optional 로 둔다 — 배포 직후
   * 브라우저에 남아 있는 이전 /auth/me 캐시 응답에는 키 자체가 없어서, required 로 두면
   * 실제로 들어올 수 있는 값을 타입이 부정하게 된다.
   */
  socialSignupPrefill?: {
    name: string | null;
    phone: string | null;
    gender: 'male' | 'female' | null;
    birthDate?: string | null;
  } | null;
  /** 약관 단계에서 서버가 정해 둔 자동 닉네임 — 가입 진행 중에만 오고, 확인 화면에 읽기 전용으로 보여 준다. */
  socialSignupNickname?: string | null;
  /**
   * 가입 화면에서 「나중에 입력할게요」를 보일 수 있는지 — 서버가 정하고 카카오 가입은 항상 false.
   * 배포 직후 브라우저에 남은 이전 응답에는 키가 없어 optional 이며, `=== true` 로만 읽는다.
   */
  socialSignupCanDefer?: boolean;
  /**
   * GA4 `user_id` 로 쓰는 회원 가명 식별값(서버가 회원 id 를 비밀키로 해시한 값). 서버 스위치가 꺼져 있거나
   * 운영자가 회원 대리 조회 중이면 null 이다. 이전 배포의 캐시 응답에는 키가 없어 optional 이다.
   */
  analyticsUserId?: string | null;
  /** True while an operator views this member through member access. Optional: older cached responses lack it. */
  memberAccess?: boolean;
  user: {
    id: string;
    email: string | null;
    phone?: string | null;
    accountStatus?: string;
    onboardingStatus: string;
    lastLoginAt?: string | null;
    createdAt?: string;
    authProvider?: 'email' | 'kakao' | 'naver' | 'apple' | null;
    authProviders?: Array<'email' | 'kakao' | 'naver' | 'apple' | string>;
    /** Server capability; absent in stale responses from older API versions. */
    canLinkLoginMethods?: boolean;
    /** Whether linking would be permitted after required signup is completed. */
    canLinkAfterSignup?: boolean;
    hasPassword?: boolean;
  };
  profile: {
    displayName: string;
    nickname?: string | null;
    avatarUrl?: string | null;
    regionSummary?: string | null;
  };
  onboarding?: unknown;
  termsCompliance?: {
    compliant: boolean;
    pendingRequiredDocumentIds: string[];
    nextRoute: string | null;
  };
  reputation?: unknown;
  verification?: {
    emailVerified: boolean;
    phoneVerified: boolean;
  };
};

export type V1AuthSessionResponse = V1AuthMe & {
  session: {
    userId: string;
    userEmail: string | null;
  };
  next?: {
    route: string;
  };
};

/**
 * 이메일 로그인에 추가 인증(step-up)이 필요할 때 오는 챌린지. 비밀번호가 맞든 틀리든 계정이 없든
 * 같은 모양이라 응답만 보고 정답 여부를 알 수 없다 — 클라이언트도 이 값으로 정답을 추정하지 않는다.
 */
export type V1LoginStepUpChallenge = {
  /** 무작위 불투명 값. 주소(URL)에 싣지 않고 sessionStorage 로만 화면 사이를 넘긴다. */
  challengeToken: string;
  /** 서버가 정규화·마스킹한 이메일(예: `mi***@email.com`). */
  maskedEmail: string;
  /** 인증번호 만료 시각(ISO). 다시 받으면 새 값이 온다. */
  expiresAt: string;
  /** 이 시각 전에는 다시 받을 수 없다(ISO). */
  resendAvailableAt: string;
  /** 인증번호 에코가 켜진 환경(alpha)에서만 온다. */
  devCode?: string;
};

export type V1LoginStepUpResponse = { stepUp: V1LoginStepUpChallenge };

/** `POST /auth/login` 결과 — 세션이거나 추가 인증 챌린지다. */
export type V1EmailLoginResult = V1AuthSessionResponse | V1LoginStepUpResponse;

/** 재발송은 에코 환경에서도 인증번호를 싣지 않는다 — 챌린지별 답이 되면 비밀번호가 맞았는지 드러난다. */
export type V1LoginStepUpResendResult = Pick<V1LoginStepUpChallenge, 'expiresAt' | 'resendAvailableAt'>;

/** 계정의 로그인 수단 종류. */
export type V1AuthProvider = 'email' | 'kakao' | 'apple' | 'naver';

/** 비밀번호가 없는 로그인 수단(소셜). */
export type V1SocialLoginProvider = Exclude<V1AuthProvider, 'email'>;

/** `POST /auth/link/pending` — 로그인·가입 충돌 409 의 `details.linkToken`. 응답은 `POST /auth/link/{provider}` 와 같다. */
export type V1LinkPendingPayload = {
  linkToken: string;
};

/** 로그인한 채로 계정에 붙일 수 있는 소셜 제공자. */
export type V1LinkableProvider = 'kakao' | 'apple';

/** `POST /auth/link/kakao` — 웹은 인가 코드(+ 인가 때 쓴 redirectUri), 네이티브 셸은 SDK 액세스 토큰을 보낸다. */
export type V1LinkKakaoPayload =
  | { code: string; redirectUri: string }
  | { accessToken: string };

/**
 * `POST /auth/link/apple` — 애플 로그인(`POST /auth/apple`)과 같은 본문(`AppleLoginDto`)이다.
 * `nonce` 는 로그인처럼 `POST /auth/apple/nonce` 로 서버에서 먼저 받은 값이어야 한다.
 */
export type V1LinkApplePayload = {
  identityToken: string;
  nonce: string;
  authorizationCode?: string;
  fullName?: string;
};

export type V1LinkSocialResult = {
  provider: V1LinkableProvider;
  /** 이 계정에 같은 제공자 신원이 이미 붙어 있었다(다시 호출해도 같은 결과). */
  alreadyLinked: boolean;
  /** 그 제공자로 만들다 만 가입 계정을 정리하고 신원을 옮겼다. */
  mergedPendingAccount: boolean;
  /** 연결 뒤 이 계정의 로그인 수단. */
  authProviders: V1AuthProvider[];
};

/**
 * 소셜 계정에 이메일·비밀번호 로그인을 더하는 세 단계. 로그인한 세션이 계정을, 메일로 받은 인증번호가 주소를 증명한다
 * (휴대폰 번호는 계정 소유 증명이 아니라 쓰지 않는다).
 */

/**
 * `POST /auth/link/email/request` — 서버가 정규화(소문자·공백 제거)해서 보낸다. 로그인한 지 30분이 넘으면 403 `RECENT_LOGIN_REQUIRED`.
 * 메일을 보낼 수단이 없는 서버는 `sent: true` 로 속이지 않고 503 `EMAIL_SEND_UNAVAILABLE` 로 답한다(`isEmailSendUnavailable`).
 */
export type V1LinkEmailRequestPayload = {
  email: string;
};

export type V1LinkEmailRequestResult = {
  sent: true;
  /** 가린 주소(예: `ru***@example.com`). 화면에 "○○로 보냈어요" 로 보여 준다. */
  maskedTarget: string;
  /** 인증번호 유효 시간(초). */
  expiresInSeconds: number;
  /** 이 시간(초) 뒤에야 같은 주소로 다시 받을 수 있다. 그 전에 요청하면 400 `VERIFICATION_RESEND_COOLDOWN`. */
  resendAvailableInSeconds: number;
  /** 인증번호 에코가 켜진 환경(alpha)에서 시험용 주소로 요청했을 때만 온다. */
  devCode?: string;
};

/** `POST /auth/link/email/verify` */
export type V1LinkEmailVerifyPayload = {
  /** 메일로 받은 숫자 6자리. */
  code: string;
};

export type V1LinkEmailVerifyResult = {
  /** 이 계정·이 주소에만 쓸 수 있는 증명. 주소에 싣지 않고 다음 단계까지 메모리로만 넘긴다. */
  emailLinkToken: string;
  /** `emailLinkToken` 의 남은 유효 시간(초). */
  expiresInSeconds: number;
};

/** `POST /auth/link/email/complete` — 비밀번호 규칙은 가입과 같다(8자 이상). 두 칸이 다르면 400 `VALIDATION_ERROR`. */
export type V1LinkEmailCompletePayload = {
  emailLinkToken: string;
  password: string;
  passwordConfirm: string;
};

export type V1LinkEmailCompleteResult = {
  linked: true;
  /** 이제 이 계정의 로그인 이메일. */
  email: string;
};

/** 이 계정으로 지금 로그인할 수 있는 수단. */
export type V1SignInProvider = 'kakao' | 'apple' | 'email';

/** 직접 뗄 수 있는 연결. 서버는 이 넷만 받는다. 네이버는 로그인 경로가 끝난 옛 연결이다. */
export type V1UnlinkableProvider = V1SignInProvider | 'naver';

/**
 * `POST /auth/identities/unlink` — 로그인한 지 30분이 넘으면 403 `RECENT_LOGIN_REQUIRED`, 운영자 계정은 403
 * `SOCIAL_LINK_ADMIN_FORBIDDEN`, 계정에 없는(이미 뗀) 수단은 404 `LOGIN_METHOD_NOT_FOUND`, 마지막 남은 로그인
 * 수단은 409 `LAST_LOGIN_METHOD`(네이버는 로그인 수단이 아니라 이 거절을 받지 않는다). 성공하면 다른 기기는 모두 로그아웃되고 이 기기의 쿠키만 새로 발급된다.
 */
export type V1UnlinkLoginMethodPayload = {
  provider: V1UnlinkableProvider;
};

export type V1UnlinkLoginMethodResult = {
  provider: V1UnlinkableProvider;
  /** 뗀 뒤 이 계정에 남은 로그인 수단. */
  authProviders: V1AuthProvider[];
};

/** `POST /auth/sessions/revoke-others` — 최근 로그인을 요구하지 않는다. 이 기기는 로그인된 채로 남는다. */
export type V1RevokeOtherSessionsResult = {
  revoked: true;
};

/**
 * 계정 이메일을 바꾸는 두 단계 — 이어서 `PATCH /me/profile` 에 `emailChangeToken` 을 실어 저장한다. 로그인한 세션이 계정을,
 * 새 주소로 받은 인증번호가 주소를 증명한다. 서버는 증명 없는 변경을 400 `EMAIL_CHANGE_PROOF_REQUIRED` 로 거절한다.
 */

/**
 * `POST /me/email-change/request` — 서버가 정규화(소문자·공백 제거)해서 보낸다. 로그인한 지 30분이 넘으면(모든 계정) 403
 * `RECENT_LOGIN_REQUIRED`. 지금 쓰는 주소는 400 `EMAIL_UNCHANGED`, 다른 계정이 쓰는 주소는 409 `EMAIL_CONFLICT`.
 */
export type V1EmailChangeRequestPayload = {
  email: string;
};

export type V1EmailChangeRequestResult = {
  sent: true;
  /** 가린 주소(예: `ru***@example.com`). 화면에 "○○로 보냈어요" 로 보여 준다. */
  maskedTarget: string;
  /** 인증번호 유효 시간(초). */
  expiresInSeconds: number;
  /** 이 시간(초) 뒤에야 같은 주소로 다시 받을 수 있다. 그 전에 요청하면 400 `VERIFICATION_RESEND_COOLDOWN`. */
  resendAvailableInSeconds: number;
  /** 인증번호 에코가 켜진 환경(alpha)에서 시험용 주소로 요청했을 때만 온다. */
  devCode?: string;
};

/** `POST /me/email-change/verify` */
export type V1EmailChangeVerifyPayload = {
  /** 메일로 받은 숫자 6자리. */
  code: string;
};

export type V1EmailChangeVerifyResult = {
  /** 이 계정·이 주소에만 쓸 수 있는 증명. 주소에 싣지 않고 저장 직전까지 메모리로만 넘긴다. */
  emailChangeToken: string;
  /** `emailChangeToken` 의 남은 유효 시간(초). */
  expiresInSeconds: number;
};

/**
 * 로그인·가입 충돌 409 의 `details` — 이미 팀밋 계정이 있으니 원래 방법으로 로그인한 뒤
 * 설정에서 `provider` 를 연결하라는 안내다. 코드(SOCIAL_LINK_*·PHONE_CONFLICT)는 그대로다.
 */
export type V1SignInThenLinkDetails = {
  next: 'sign_in_then_link';
  provider: V1LinkableProvider;
  /**
   * 서버가 이미 검증한 제공자 신원에 서명한 토큰. 원래 계정으로 로그인한 직후 `POST /auth/link/pending` 에 넘기면
   * 제공자를 다시 거치지 않고 연결된다. 두 값은 함께 오거나 함께 없다.
   */
  linkToken?: string;
  /** `linkToken` 의 남은 유효 시간(초). */
  linkTokenExpiresInSeconds?: number;
  /**
   * 충돌한 계정이 탈퇴 유예 중일 때만 온다. 인증번호로 번호를 증명한 뒤의 `PHONE_CONFLICT`, 그리고 제공자가 보증한
   * 이메일·번호가 그 계정과 겹친 카카오·Apple 로그인 409 에 실린다. 유예가 끝나는 시각(ISO)이고, 탈퇴 신청 기록이 없으면 null.
   */
  withdrawalPendingUntil?: string | null;
};

/** 403 `RECENT_LOGIN_REQUIRED` 의 `details` — 세션 발급 후 이 시간(초)이 지나면 다시 로그인해야 연결할 수 있다. */
export type V1RecentLoginRequiredDetails = {
  maxAgeSeconds: number;
};

/**
 * 403 `SIGNUP_INCOMPLETE`(가입이 덜 끝난 계정이 연결을 시도) 의 `details`.
 * `next` 가 문자열인 `V1SignInThenLinkDetails` 와 이름만 같고 모양이 다르다 — 이쪽은 `route` 를 가진 객체다.
 */
export type V1SignupIncompleteDetails = {
  next: { route: string };
};

/** 400 `PASSWORD_LOGIN_UNAVAILABLE`(소셜로만 가입한 계정의 비밀번호 재설정) 의 `details` — 그 계정이 실제로 가진 로그인 수단. */
export type V1PasswordLoginUnavailableDetails = {
  providers: V1SocialLoginProvider[];
};

/** 로그인 자격이 맞은 탈퇴 신청 계정이 받는 403 `ACCOUNT_WITHDRAWAL_PENDING` 의 `details`. */
export type V1WithdrawalPendingDetails = {
  withdrawalCancelToken: string;
  expiresInSeconds: number;
};

/** `POST /auth/withdrawal/cancel` — 성공하면 로그인 응답과 같은 세션이 발급된다. */
export type V1CancelWithdrawalPayload = {
  token: string;
};

/** `POST /auth/phone/verify` 결과. `registered` 는 인증번호로 번호 소유를 증명한 뒤에만 알려준다. */
export type V1PhoneVerifyResult = {
  verified: boolean;
  proofToken?: string;
  /** `proofToken` 이 발급 시점부터 유효한 시간(초). 화면의 만료 카운트다운은 이 값만 따른다. */
  proofExpiresInSeconds: number;
  /** 이 번호로 이미 가입한 계정이 있다. */
  registered: boolean;
  /** 그 계정이 탈퇴 유예 중이면 유예가 끝나는 시각(ISO). 아니거나 탈퇴 신청 기록이 없으면 null. */
  withdrawalPendingUntil: string | null;
};

export type V1Sport = {
  id: string;
  code?: string;
  name: string;
  levels: { id: string; code?: string; name: string; description?: string | null }[];
  /**
   * [D14] 이 종목에서 **고를 수 있는** 자리. 선택지는 마스터가 준다 — 아직 저장하지 않은
   * 종목도 고르는 즉시 포지션 UI 가 떠야 하기 때문이다. 서버 프리셋이 단일 출처이고,
   * 비어 있으면 포지션 개념이 없는 종목이라 화면이 섹션을 숨긴다.
   */
  positionOptions?: { code: string; label: string; goalkeeper: boolean }[];
  /** 대형 좌표. 있으면 그 위에 자리를 놓고(풋살), 비면 가로 띠로 떨어진다(축구). */
  positionFormations?: { slots?: { position: string; x: number; y: number }[] }[];
};

export type V1Region = {
  id: string;
  code?: string;
  name: string;
  parentId: string | null;
  level?: number;
  centerLat?: number | null;
  centerLng?: number | null;
  parent?: { id: string; code?: string; name: string } | null;
  children?: V1Region[];
};

export type V1MasterSportsResponse = {
  sports: V1Sport[];
};

export type V1MasterRegionsResponse = {
  regions: Array<Omit<V1Region, 'parentId'> & { parentId?: string | null; children?: Array<Omit<V1Region, 'parentId' | 'children'> & { parentId?: string | null }> }>;
};

export type V1ResolveLocationResponse = {
  region: V1Region | null;
  source: 'kakao' | 'nearest' | 'none';
  distanceMeters?: number | null;
};

export type V1MyRegionUpdateResult = {
  region: {
    regionId: string;
    name: string;
  };
  updatedAt: string;
};

export type V1OnboardingStep = 'terms' | 'signup' | 'sport' | 'level' | 'region' | 'confirm' | 'done';

export type V1OnboardingDetail = {
  status: string;
  currentStep: V1OnboardingStep;
  canResume: boolean;
  missing: Array<'terms' | 'profile' | 'sports' | 'levels' | 'regions'>;
  sports: Array<{
    sportId: string;
    sportName: string;
    levelId: string | null;
    levelName: string | null;
  }>;
  regions: Array<{
    regionId: string;
    name: string;
    primary: boolean;
  }>;
  regionOptional: boolean;
};

export type V1OnboardingPreferencePayload = {
  sports?: Array<{ sportId: string; levelId?: string | null }>;
  regions?: Array<{ regionId: string; primary: boolean }>;
  currentStep: Extract<V1OnboardingStep, 'sport' | 'level' | 'region' | 'confirm'>;
};

export type V1OnboardingMutationResult = {
  status: string;
  currentStep?: string;
  canContinue?: boolean;
  missing: string[];
  next?: { route: string; reason: string };
  limited?: boolean;
};

export type V1RichContentMark = {
  type: 'bold' | 'italic' | 'underline' | 'strike' | 'link';
  attrs?: { href?: string; target?: '_blank'; rel?: 'noopener noreferrer nofollow' };
};

export type V1RichContentNode = {
  type: 'doc' | 'paragraph' | 'heading' | 'bulletList' | 'orderedList' | 'listItem' | 'blockquote' | 'horizontalRule' | 'hardBreak' | 'image' | 'text';
  attrs?: {
    level?: 2 | 3;
    src?: string;
    alt?: string;
    title?: string | null;
    // Tiptap's Image/TextAlign extensions default unset attrs to `null` (not
    // `undefined`) in the JSON they emit via getJSON() — apps/v1_api's
    // rich-content.ts normalizer explicitly strips these null defaults, so the
    // type must allow them to match what the editor actually sends.
    width?: number | null;
    height?: number | null;
    assetId?: string | null;
    textAlign?: 'left' | 'center' | 'right' | null;
  };
  content?: V1RichContentNode[];
  marks?: V1RichContentMark[];
  text?: string;
};

export type V1RichContentDocument = V1RichContentNode & { type: 'doc' };

export type V1Notice = {
  id?: string;
  noticeId?: string;
  audience?: string;
  title: string;
  category?: string;
  publishedAt: string;
  /** 상세 응답에만 있다. */
  updatedAt?: string;
  body?: string | null;
  content?: V1RichContentDocument | null;
  contentVersion?: number;
};

export type V1PopupTargetScreen =
  | 'home'
  | 'matches'
  | 'team_matches'
  | 'teams'
  | 'tournaments'
  | 'league_matches'
  | 'events'
  | 'chat'
  | 'notifications'
  | 'my';

export type V1Popup = {
  popupId: string;
  title: string;
  body: string;
  content?: V1RichContentDocument | null;
  contentVersion?: number;
  targetScreens: V1PopupTargetScreen[];
  targetPaths?: string[];
  linkUrl: string | null;
  linkLabel: string | null;
  publishedAt: string | null;
};

export type V1ActivePopupResponse = {
  popup: V1Popup | null;
};

export type V1NoticesResponse = {
  notices: V1Notice[];
  pageInfo?: {
    hasNextPage?: boolean;
    nextCursor: string | null;
  };
};

export type V1NoticeResponse = {
  notice: V1Notice;
};

export type V1RecentSearch = {
  id: string;
  query: string;
  filters?: unknown;
  searchedAt: string;
};

export type V1RecentSearchesResponse = {
  items: V1RecentSearch[];
};

export type V1InquiryCategory =
  | 'account'
  | 'match'
  | 'team'
  | 'tournament'
  | 'payment_refund'
  | 'report'
  | 'other'
  // 비회원 공개 문의(POST /public/inquiries) 전용 — 회원 문의 폼에는 없다.
  | 'tournament_hosting'
  | 'partnership';

export type V1InquiryStatus = 'received' | 'reviewing' | 'answered' | 'closed';

export type V1InquiryRelatedType =
  | 'match'
  | 'team'
  | 'team_match'
  | 'tournament'
  | 'registration'
  | 'payment'
  | 'user'
  | 'team_contact'
  | 'review';

export type V1InquiryReportReason = 'spam' | 'harassment' | 'impersonation' | 'inappropriate' | 'other';

export type V1Inquiry = {
  inquiryId: string;
  category: V1InquiryCategory;
  title: string;
  body: string;
  contact: string | null;
  relatedType: V1InquiryRelatedType | null;
  relatedId: string | null;
  /** 신고(`category: 'report'`)에만 실린다 — 그 외 문의에는 서버가 null 을 넣는다. */
  reportReason: V1InquiryReportReason | null;
  status: V1InquiryStatus;
  createdAt: string;
  updatedAt: string;
  closedAt: string | null;
  replies?: V1InquiryReply[];
};

export type V1InquiryReply = {
  replyId: string;
  adminName: string | null;
  adminRole: 'owner' | 'ops' | 'support' | null;
  body: string;
  createdAt: string;
  updatedAt: string;
};

export type V1InquiriesPage = {
  items: V1Inquiry[];
  pageInfo: {
    nextCursor: string | null;
    hasNext: boolean;
  };
};

export type V1CreateInquiryPayload = {
  category: V1InquiryCategory;
  title: string;
  body: string;
  contact?: string;
  relatedType?: V1InquiryRelatedType;
  relatedId?: string;
  reportReason?: V1InquiryReportReason;
};

export type V1MatchLifecycle = {
  canEdit: boolean;
  canDelete: boolean;
  canConfirmProceed?: boolean;
  onHoldReason: 'NO_PARTICIPANTS' | 'UNDER_CAPACITY' | 'NO_OPPONENT' | null;
};

export type V1TeamMatchLifecycle = V1MatchLifecycle & {
  /** Whether the host can end pending applications through the close action. */
  canCloseRecruitment?: boolean;
  /** Whether the host can reopen a manually closed recruitment. */
  canReopenRecruitment?: boolean;
};

/** 서버가 내려주는 장소 스냅샷. 좌표·provider 가 없으면(이름만 직접 입력) 지도 없이 이름 검색 폴백으로 보여 준다. */
export type V1PlaceView = {
  name: string;
  address: string | null;
  latitude: number | null;
  longitude: number | null;
  provider: 'kakao' | null;
  providerPlaceId: string | null;
};

/** `GET /places/search` 한 건. */
export type V1PlaceSearchItem = {
  provider: 'kakao';
  providerPlaceId: string;
  name: string;
  address: string | null;
  jibunAddress: string | null;
  category: string | null;
  latitude: number;
  longitude: number;
};

export type V1PlaceSearchResponse = {
  items: V1PlaceSearchItem[];
  hasMore: boolean;
};

/** 매치·팀매치·리그 경기 payload 가 공유하는 장소 스냅샷 4필드(`place*` 계열). */
export type V1PlaceSnapshotPayload = {
  placeLatitude?: number | null;
  placeLongitude?: number | null;
  placeProvider?: 'kakao' | null;
  placeProviderId?: string | null;
};

export type V1SchedulePlacePayload = V1PlaceSnapshotPayload & { placeName?: string | null; placeAddress?: string | null };

/** 대회·대진 경기 payload 가 공유하는 장소 스냅샷(`venue*` 계열). */
export type V1VenueSnapshotPayload = {
  venueAddress?: string | null;
  venueLatitude?: number | null;
  venueLongitude?: number | null;
  venueProvider?: 'kakao' | null;
  venueProviderId?: string | null;
};

export type V1Match = {
  /** 공개 목록에는 없고 상세 응답에만 포함돼요. 값이 없으면 기존 오프라인 매치예요. */
  isOnline?: boolean;
  canComplete?: boolean;
  canWithdraw?: boolean;
  completedAt?: string | null;
  /** 행의 마지막 갱신 시각. 목록 응답에만 실린다 — 사이트맵 lastmod 에 쓴다. */
  updatedAt?: string;
  id: string;
  matchId?: string;
  title: string;
  description?: string | null;
  descriptionPreview?: string | null;
  imageUrl?: string | null;
  sportName: string;
  sport?: { sportId: string; name: string };
  levelLabel?: string | null;
  minLevel?: { code: string; name: string } | null;
  maxLevel?: { code: string; name: string } | null;
  regionName?: string | null;
  region?: { regionId: string; name: string; parentName?: string | null } | null;
  placeName: string;
  place?: V1PlaceView | null;
  startsAt: string;
  endsAt?: string | null;
  deadlineAt?: string | null;
  capacityText: string;
  capacity?: number;
  participantCount?: number;
  hostParticipates?: boolean;
  status: V1MatchApiStatus;
  lifecycle?: V1MatchLifecycle;
  displayState?: string;
  approvalRequired?: boolean;
  paymentRequired?: boolean;
  /** 플랫폼 운영자가 개설한 모집인지 여부. 팀 배정 뒤에도 true로 유지되는 생성 출처다. */
  platformManaged?: boolean;
  viewerState?: V1ViewerState;
  viewer?: {
    state: V1ViewerState;
    applicationId: string | null;
    participantId: string | null;
    participantStatus?: 'active' | 'completed' | 'no_show' | 'cancelled' | 'removed' | null;
    /** 호스트가 승인을 취소했을 때(`state: 'cancelled_by_host'`) 호스트가 남긴 사유. 상세 응답에만 있다. */
    endedReason?: string | null;
    /** 호스트가 신청을 거절했을 때(`state: 'rejected'`) 거절한 시각(ISO). 상세 응답에만 있다. */
    rejectedAt?: string | null;
    canApply: boolean;
    ctaLabel?: string;
    disabledReason?: string | null;
    manageRoute?: string | null;
  };
  host?: {
    userId: string;
    displayName: string;
    profileImageUrl?: string | null;
    trustState?: string;
  };
  participantsPreview?: Array<{
    participantId: string;
    userId: string;
    displayName: string;
    role: string;
    status: string;
  }>;
  rulesText?: string | null;
  genderRule?: string | null;
  costNote?: string | null;
  ctaState?: string;
};

/** #3 1단계: 위저드 장소 입력창 포커스 시 노출하는 최근 사용 장소 칩. */
export type V1RecentVenue = {
  placeName: string;
  addressText: string | null;
  latitude: number | null;
  longitude: number | null;
  provider: 'kakao' | null;
  providerPlaceId: string | null;
};

export type V1MatchEdit = {
  matchId: string;
  editable: boolean;
  lockedReason: string | null;
  form: {
    sportId: string;
    regionId?: string | null;
    title: string;
    description?: string | null;
    imageUrl?: string | null;
    startsAt: string;
    endsAt?: string | null;
    deadlineAt?: string | null;
    capacity: number;
    hostParticipates?: boolean;
    manualPlaceName: string;
    addressText?: string | null;
    placeLatitude?: number | null;
    placeLongitude?: number | null;
    placeProvider?: 'kakao' | null;
    placeProviderId?: string | null;
    rulesText?: string | null;
    minLevelCode?: string | null;
    maxLevelCode?: string | null;
    genderRule?: string | null;
    costNote?: string | null;
  };
  status: V1MatchApiStatus;
  participantCount: number;
  version: string;
};

export type V1MatchApplicationEligibility = {
  matchId: string;
  eligible: boolean;
  reasonCode: string;
  message: string;
  viewerState: Exclude<V1ViewerState, 'guest'>;
  applicationId: string | null;
  participantId: string | null;
  requiresApproval: boolean;
  requiresPayment: boolean;
};

export type V1MatchApplicationResult = {
  applicationId: string;
  matchId: string;
  status: string;
  viewerState: V1ViewerState;
  detailRoute: string;
};

export type V1MatchCompletionPayload = {
  participants: Array<{ participantId: string; status: 'completed' | 'no_show' }>;
  reason?: string | null;
};

export type V1MatchCompletionResult = {
  matchId: string;
  status: 'completed';
  completedAt: string;
  completedParticipants: number;
  noShowParticipants: number;
  expiredApplications: number;
  detailRoute: string;
};

export type V1MatchMutationPayload = {
  sportId: string;
  regionId: string;
  title: string;
  description?: string | null;
  imageUrl?: string | null;
  startsAt: string;
  endsAt?: string | null;
  deadlineAt?: string | null;
  capacity: number;
  hostParticipates: boolean;
  manualPlaceName: string;
  addressText?: string | null;
  placeLatitude?: number | null;
  placeLongitude?: number | null;
  placeProvider?: 'kakao' | null;
  placeProviderId?: string | null;
  rulesText?: string | null;
  minLevelCode?: string | null;
  maxLevelCode?: string | null;
  genderRule?: string | null;
  costNote?: string | null;
};

export type V1MatchUpdatePayload = V1MatchMutationPayload & {
  version: string;
};

export type V1MatchMutationResult = {
  matchId: string;
  status: V1MatchApiStatus;
  hostParticipantId?: string;
  detailRoute: string;
  manageRoute?: string;
  updatedAt?: string;
  version?: string;
};

export type V1MatchApplication = {
  applicationId: string;
  canCancelApproval?: boolean;
  canMarkCancelled?: boolean;
  applicantUserId: string;
  displayName: string;
  profileImageUrl: string | null;
  trustState: string;
  mannerScore: number | null;
  reviewCount: number;
  status: string;
  message: string | null;
  createdAt: string;
  reviewedAt: string | null;
  participantId: string | null;
  participantStatus: 'active' | 'completed' | 'no_show' | 'cancelled' | 'removed' | null;
  participantCompletedAt: string | null;
};

export type V1MatchApplicationsPage = {
  matchId: string;
  items: V1MatchApplication[];
  pageInfo: {
    nextCursor: string | null;
    hasNext: boolean;
  };
};

export type V1Team = {
  id: string;
  teamId?: string;
  name: string;
  sportName: string;
  sport?: { sportId: string; name: string };
  regionName: string;
  region?: { regionId: string; name: string; parentName?: string | null } | null;
  memberCount: number;
  /** 최근 3개월 공개·공식 경기 수(팀 전적과 같은 기준). 목록 응답에만 실린다 — 값이 없는 옛 응답이면 카드가 칸을 뺀다. */
  recentMatchCount?: number;
  /** 팀 행의 마지막 갱신 시각. 목록 응답에만 실린다 — 사이트맵 lastmod 에 쓴다. */
  updatedAt?: string;
  trustState: TrustState | 'none';
  joinPolicy: 'approval_required' | 'closed';
  logoUrl?: string | null;
  coverImageUrl?: string | null;
  introductionPreview?: string | null;
  activityAreaText?: string | null;
  activityDays?: string[];
  activityFrequency?: string | null;
  activityTimeSlots?: string[];
  activityTypes?: string[];
  activityMemo?: string | null;
  activitySummary?: string | null;
  memberGoalCount?: number | null;
  skillLevelText?: string | null;
  levelLabel?: string | null;
  minLevel?: { code: string; name: string } | null;
  maxLevel?: { code: string; name: string } | null;
  genderRule?: string | null;
  /**
   * 팀장 — nickname/displayName 미설정 시 백엔드에서 '팀장'으로 폴백(항상 non-empty).
   * optional인 이유: 이 필드를 아직 채우지 않는 기존 fixture/mock과의 하위 호환
   * (V1Team의 다른 대다수 필드와 동일하게 optional 컨벤션을 따름).
   */
  owner?: {
    userId: string;
    displayName: string;
    profileImageUrl: string | null;
  };
  viewerRole?: string;
  viewerJoinState?: string;
  /** 팀원 모집 중이면 그 요약, 아니면 null. 값이 없는 옛 응답(undefined)도 '모집 안 함'으로 읽는다. */
  recruitment?: V1TeamRecruitmentSummary | null;
};

/** GET /teams/recruiting 항목 — 팀 목록 항목에 '추천인지'(myPositionMatch: 내 포지션·같은 종목 무관, 나이대·성별·활동 시/도 맞음)가 붙는다. */
export type V1RecruitingTeam = V1Team & {
  recruitment: (V1TeamRecruitmentSummary & { myPositionMatch: boolean }) | null;
};

export type V1RecruitingSort = 'my_position' | 'ending_soon' | 'recent';

/** GET /teams/recruiting 쿼리. positions·preferPositions 는 쉼표로 잇는다. */
export type V1RecruitingTeamsQuery = {
  sportId?: string;
  query?: string;
  genderRule?: string;
  levelCodes?: string;
  regionId?: string;
  positions?: string;
  deadline?: 'within_7_days';
  sort?: V1RecruitingSort;
  preferPositions?: string;
  /** 내 종목 id(쉼표로 잇는다) — 같은 종목의 '포지션 무관' 팀도 추천한다. */
  preferSportIds?: string;
  /** 내 나이대 — 팀이 나이대를 정했으면 그 안일 때만 추천한다. */
  preferAgeGroup?: V1RecruitmentAgeGroup;
  /** 내 성별 — 모집이 성별을 정했으면 같을 때만 추천한다. */
  preferGender?: V1RecruitmentGender;
  preferRegionId?: string;
  limit?: number;
};

export type V1RecruitingTeamsPage = {
  items: V1RecruitingTeam[];
  pageInfo: { nextCursor: string | null; hasNext: boolean; totalCount: number };
};

export type V1MyTeam = {
  teamId: string;
  membershipId: string;
  name: string;
  role: 'owner' | 'manager' | 'member';
  status: string;
  logoUrl: string | null;
  coverImageUrl?: string | null;
  activityAreaText?: string | null;
  activityDays?: string[];
  activityFrequency?: string | null;
  activityTimeSlots?: string[];
  activityTypes?: string[];
  activityMemo?: string | null;
  activitySummary?: string | null;
  memberGoalCount?: number | null;
  /** Stored team gender; null = never set. Absent on responses cached before the field existed. */
  genderRule?: string | null;
  sport: { sportId: string; name: string };
  region: { regionId: string; name: string; parentName?: string | null } | null;
  trust?: {
    trustState: TrustState | 'none';
    score: number | null;
  };
  memberCount: number;
  canManage: boolean;
  canCreateTeamMatch: boolean;
  detailRoute: string;
  manageRoute: string | null;
};

export type V1MyTeamsResponse = V1MyTeam[] & {
  items: V1MyTeam[];
};

export type V1TeamDetail = {
  id?: string;
  teamId: string;
  name: string;
  status: string;
  visibility: string;
  sportName?: string;
  /** `code` 는 상세 상단 배너의 종목 색에 쓴다(옛 응답에는 없을 수 있다 — 그때는 회색). */
  sport: { sportId: string; name: string; code?: string };
  regionName?: string | null;
  region: { regionId: string; name: string; parentName?: string | null } | null;
  joinPolicy?: 'approval_required' | 'closed';
  /**
   * 팀 컨택 수신 정책(Phase 2/3 Task 5). `/teams/:teamId/contact-policy` PATCH 응답은
   * `{ id, contactPolicy }` 두 필드만 반환하므로(team-contacts.service.ts:394-398), 화면이
   * "현재 선택된 정책"을 렌더하려면 이 GET 응답에서 읽어야 한다.
   */
  contactPolicy?: 'open' | 'recruiting_only' | 'closed';
  /**
   * 내 운영 팀 중 하나라도 이 팀에 컨택을 보낼 수 있는가. 차단·closed·모집 중 아님을 합친 값이라
   * 사유는 알 수 없다. 로그인한 비멤버 + 다른 팀 운영진에게만 내려오고 그 외에는 없다.
   */
  canSendContact?: boolean;
  trustState?: TrustState | 'none';
  version?: string;
  membersVisibilityEnabled: boolean;
  /** 팀 기록(팀 전적·선수 기록) 공개. 꺼져 있으면 팀원만 본다. 옛 응답에는 없을 수 있어 비면 공개로 본다. */
  recordsVisibilityEnabled?: boolean;
  canViewMembers: boolean;
  profile: {
    logoUrl: string | null;
    coverImageUrl: string | null;
    introduction: string | null;
    activityAreaText: string | null;
    activityDays: string[];
    activityFrequency: string | null;
    activityTimeSlots: string[];
    activityTypes: string[];
    activityMemo: string | null;
    activitySummary: string | null;
    skillLevelText: string | null;
    levelLabel?: string | null;
    minLevel?: { code: string; name: string } | null;
    maxLevel?: { code: string; name: string } | null;
    genderRule?: string | null;
    joinPolicy: string;
    memberGoalCount: number | null;
    membershipFee?: number | null;
    /** 홈구장. 정하지 않았으면 null. */
    homePlace?: V1PlaceView | null;
  };
  owner: {
    userId: string;
    displayName: string;
    profileImageUrl: string | null;
  };
  membersPreview: Array<{
    membershipId: string;
    userId: string;
    displayName: string;
    role: string;
  }>;
  memberCount: number;
  managerCount: number;
  /** 최근 3개월 공개·공식 경기 수 — 목록 카드와 같은 기준. 옛 응답에는 없을 수 있다(그때 화면은 그 칸을 '—'로 둔다). */
  recentMatchCount?: number;
  /** 팀을 만든 시각(ISO). 3개월 미만이면 화면이 '신생팀' 배지를 단다. 옛 응답에는 없을 수 있다. */
  createdAt?: string;
  /** 지금 열린 팀원 모집. 꺼져 있거나 끝났으면 null 이다. 옛 응답에는 없을 수 있다. */
  recruitment?: (V1TeamRecruitmentSummary & { applicantCount?: number }) | null;
  trust: {
    trustState: TrustState;
    score: number | null;
  };
  viewer: {
    role: string;
    membershipId: string | null;
    joinState: string;
    canRequestJoin: boolean;
    disabledReason: string | null;
    manageRoute: string | null;
  };
  /**
   * 해체(보관)된 팀일 때만 채워진다(Task 180 H3). 이때 `status` 는 'archived' 이고 viewer 는
   * 누구에게나 비회원 형태라 운영 화면이 닫힌다. `canRestore` 는 팀장이 해체한 팀의 팀장에게 30일 안만 true.
   */
  dissolution?: V1TeamDissolutionInfo | null;
};

/** 모집 나이대 코드(2026-12-19). */
export type V1RecruitmentAgeGroup = 'teens' | '20s' | '30s' | '40s' | '50_plus';
export type V1RecruitmentGender = 'male' | 'female';

/** 팀 상세·목록에 실리는 열린 모집. positions·ageGroups 가 비어 있으면 '무관'이다. */
export type V1TeamRecruitmentSummary = {
  positions: string[];
  ageGroups: V1RecruitmentAgeGroup[];
  /** null 이면 '성별 무관'. */
  gender?: V1RecruitmentGender | null;
  message: string | null;
  startedAt: string;
  endsAt: string;
};

/** 모집을 켤 수 없는 이유 — 정원 마감·가입 닫힘·활동 중이 아닌 팀. */
export type V1TeamRecruitmentLockReason = 'TEAM_FULL' | 'JOIN_CLOSED' | 'TEAM_NOT_ACTIVE';

/** GET·POST·PATCH /teams/:teamId/recruitment(·/close) — 운영진의 모집 설정 시트가 읽는 값. */
export type V1TeamRecruitmentManager = {
  teamId: string;
  /** scheduled = 시작일이 아직 오지 않은 모집(방문자에게는 안 보인다). */
  status: 'open' | 'scheduled' | 'closed';
  lockedReason: V1TeamRecruitmentLockReason | null;
  /** 꺼져 있어도 지난번 포지션·나이대·문구가 남아 있다(다시 켤 때 채워 둔다). */
  positions: string[];
  ageGroups: V1RecruitmentAgeGroup[];
  gender?: V1RecruitmentGender | null;
  message: string | null;
  startedAt: string | null;
  endsAt: string | null;
  /** 모집 기간(KST 'YYYY-MM-DD', 마감일 포함). 모집 중·예정일 때만 있다. */
  startDate: string | null;
  endDate: string | null;
  closedAt: string | null;
  closedReason: string | null;
  /** 이 종목의 포지션. 비어 있으면 포지션 칸을 그리지 않는다. */
  positionOptions: Array<{ code: string; label: string; goalkeeper: boolean }>;
  pendingJoinApplicationCount: number;
};

export type V1SaveTeamRecruitmentPayload = {
  positions: string[];
  ageGroups: V1RecruitmentAgeGroup[];
  gender: 'any' | V1RecruitmentGender;
  message: string;
  startDate: string;
  endDate: string;
};

export type V1TeamDissolutionInfo = {
  dissolvedAt: string | null;
  /** 팀장 해체(owner)만 셀프 복구 대상이고 운영팀 보관(admin)은 운영팀만 푼다. 팀장이 아닌 viewer 에게는 null. */
  archivedBy: 'owner' | 'admin' | null;
  /** 셀프 복구 기한. 운영팀 보관이면 null. */
  restoreDeadlineAt: string | null;
  canRestore: boolean;
};

/** `GET /teams/:teamId/competition-entries` 항목 — 이 팀의 대회·리그 신청 하나(활성 팀원만 받는다). */
export type V1TeamCompetitionEntry = {
  competitionId: string;
  competitionKind: V1CompetitionKind | null;
  title: string;
  status: V1TournamentStatus;
  scheduledAt: string | null;
  scheduledEndAt: string | null;
  /** 대회·리그 장소(없으면 null). */
  venue?: string | null;
  registrationId: string;
  registrationStatus: V1TournamentRegistrationStatus;
  playerCount: number;
  rosterDeadlineAt: string | null;
  /** 참가 명단 수정 API 와 같은 판정(팀장·매니저 기준). */
  rosterEditable: boolean;
  rosterBlockedBy: 'closed' | 'locked' | 'cancelled' | 'deadline' | null;
};

export type V1TeamCompetitionEntries = {
  teamId: string;
  /** 보는 사람이 팀장·매니저인지 — 참가 명단은 그들만 고친다. */
  viewerCanManageRoster: boolean;
  /** 공개 대회 목록과 같은 묶음 순서(진행 중 → 모집 중 → 준비 중 → 모집 마감 → 종료, 종료는 맨 아래). 취소된 신청·대회는 없다. */
  items: V1TeamCompetitionEntry[];
};

export type V1TeamDissolutionBlockerKind = 'live_game' | 'matched_team_match' | 'league_entry' | 'tournament_entry';

export type V1TeamDissolutionBlocker = {
  kind: V1TeamDissolutionBlockerKind;
  items: Array<{
    id: string;
    title: string;
    opponentName: string | null;
    startAt: string | null;
    placeName: string | null;
    /** 대회·리그 참가 항목에만 있다. */
    registrationStatus: V1TournamentRegistrationStatus | null;
    /** 정리하러 갈 화면. 갈 곳이 없으면 null. */
    route: string | null;
  }>;
};

/** `GET /teams/:teamId/dissolution-preview` — 팀장 전용 해체 사전 점검. */
export type V1TeamDissolutionPreview = {
  teamId: string;
  teamName: string;
  canDissolve: boolean;
  blockers: V1TeamDissolutionBlocker[];
  cleanup: {
    recruitingTeamMatchCount: number;
    outgoingApplicationCount: number;
    joinApplicationCount: number;
    invitationCount: number;
    upcomingSchedules: Array<{ scheduleId: string; title: string; startAt: string }>;
    notifyMemberCount: number;
  };
  restoreWindowDays: number;
};

export type V1DissolveTeamResult = V1TeamDissolutionInfo & {
  teamId: string;
  status: 'archived';
  cancelledTeamMatchCount: number;
  cancelledScheduleCount: number;
  notifiedMemberCount: number;
  detailRoute: string;
};

/** `POST /teams/:teamId/restore` — 30일 안이면 팀과 팀 채팅방만 다시 연다. */
export type V1RestoreTeamResult = { teamId: string; status: 'active'; detailRoute: string };

/** `GET /me/dissolved-teams` — 내가 팀장인 보관 팀. 기간이 지났거나 운영팀이 보관한 팀도 canRestore=false 로 온다. */
export type V1MyDissolvedTeams = {
  items: Array<V1TeamDissolutionInfo & {
    teamId: string;
    name: string;
    logoUrl: string | null;
    sportName: string;
    memberCount: number;
    detailRoute: string;
  }>;
  restoreWindowDays: number;
};

export type V1TeamMutationPayload = V1SchedulePlacePayload & {
  sportId: string;
  regionId: string;
  name: string;
  logoUrl?: string | null;
  coverImageUrl?: string | null;
  introduction?: string | null;
  activityAreaText?: string | null;
  activityDays?: string[];
  activityFrequency?: string | null;
  activityTimeSlots?: string[];
  activityTypes?: string[];
  activityMemo?: string | null;
  skillLevelText?: string | null;
  minLevelCode?: string | null;
  maxLevelCode?: string | null;
  genderRule?: string | null;
  joinPolicy: 'approval_required' | 'closed';
  memberGoalCount?: number | null;
  membershipFee?: number | null;
};

export type V1TeamUpdatePayload = V1TeamMutationPayload & {
  version: string;
  membersVisibilityEnabled?: boolean;
  recordsVisibilityEnabled?: boolean;
};

export type V1TeamMutationResult = {
  teamId: string;
  membershipId?: string;
  role?: string;
  status?: string;
  updatedAt?: string;
  version?: string;
  membersVisibilityEnabled?: boolean;
  recordsVisibilityEnabled?: boolean;
  detailRoute: string;
  manageRoute?: string;
};

export type V1TeamJoinEligibility = {
  teamId: string;
  eligible: boolean;
  reasonCode: string;
  message: string;
  joinPolicy: 'approval_required' | 'closed';
  viewerRole: string;
  joinState: string;
  applicationId: string | null;
  /** 승인 대기(joinState === 'requested') 중일 때의 신청 시각. 그 외에는 null. */
  requestedAt: string | null;
  requiresApproval: boolean;
  immediateJoinSupported: boolean;
};

/** GET /teams/name-availability — 같은 종목·지역에 같은 이름의 팀이 있는지만(H2). */
export type V1TeamNameAvailability = { available: boolean };

export type V1TeamJoinApplicationResult = {
  applicationId: string;
  teamId: string;
  status: string;
  joinState: string;
  requiresApproval?: boolean;
  immediateJoinSupported?: boolean;
  membershipId?: string;
  memberCount?: number;
};

export type V1TeamJoinApplication = {
  applicationId: string;
  status: string;
  message: string | null;
  createdAt: string;
  applicant: {
    userId: string;
    displayName: string;
    profileImageUrl: string | null;
    trustState: string;
  };
};

export type V1TeamJoinApplicationsPage = {
  teamId: string;
  reviewerRole: string;
  items: V1TeamJoinApplication[];
  pageInfo: {
    nextCursor: string | null;
    hasNext: boolean;
  };
};

/** 내가 보낸 가입 신청 1건 (GET /me/join-applications items 요소) */
export type V1MyJoinApplication = {
  applicationId: string;
  teamId: string;
  /** V1TeamJoinApplicationStatus — requested | approved | rejected | withdrawn | expired */
  status: string;
  message: string | null;
  createdAt: string;
  reviewedAt: string | null;
  withdrawnAt: string | null;
  team: {
    teamId: string;
    name: string;
    sportId: string;
    logoUrl: string | null;
    introductionPreview: string | null;
  };
};

/** GET /me/join-applications 응답 */
export type V1MyJoinApplicationsPage = {
  items: V1MyJoinApplication[];
};

export type V1TeamMembershipMutationResult = {
  membershipId: string;
  teamId: string;
  role?: 'owner' | 'manager' | 'member' | string;
  status?: string;
  managerCount?: number;
  memberCount?: number;
  removedAt?: string;
};

export type V1TeamMember = {
  membershipId: string;
  userId: string;
  displayName: string;
  realName: string | null;
  phone: string | null;
  birthDate: string | null;
  gender: 'male' | 'female' | null;
  profileImageUrl: string | null;
  role: 'owner' | 'manager' | 'member';
  status: string;
  joinedAt: string;
  canChangeRole: boolean;
  canRemove: boolean;
  /** 팀이 지정한 고정 등번호. 라인업의 등번호 자동 채움이 2순위로 쓴다. */
  jerseyNumber?: number | null;
  /** 등번호는 권한 계층과 무관한 팀 살림이라, 역할 변경과 달리 owner 행도 관리자가
   * 바꿀 수 있다(서버 `members` 응답이 그렇게 계산해 준다). */
  canEditJersey?: boolean;
};

export type V1TeamMembersPage = {
  items: V1TeamMember[];
  summary: {
    ownerCount: number;
    managerCount: number;
    memberCount: number;
  };
  viewerRole: 'owner' | 'manager' | 'member';
  membersVisibilityEnabled?: boolean;
  pageInfo: {
    nextCursor: string | null;
    hasNext: boolean;
  };
};

// ── Team schedules (Task 12 backend / Task 13 frontend) ──────────────────────
// 서버 shipped Prisma enum이 canonical (docs/api/domains/team-schedules.md 참조) —
// 문서의 예전 프로즈(attending|not_attending|undecided 등)가 아니라 아래 값이 실제 계약이다.

export type V1ScheduleType = 'MATCH' | 'TRAINING' | 'EVENT';
/** PRIVATE(비공개) = 팀장·매니저만. TEAM·MEMBERS = 팀 내 공개(팀원), PUBLIC = 누구나. */
export type V1ScheduleVisibility = 'TEAM' | 'MEMBERS' | 'PUBLIC' | 'PRIVATE';
export type V1ScheduleState = 'SCHEDULED' | 'CANCELLED' | 'COMPLETED';
/** WAITLISTED는 서버가 용량 초과 시에만 부여하는 파생 상태 — 클라이언트가 직접 설정할 수 없다. */
export type V1AttendanceStatus = 'GOING' | 'NOT_GOING' | 'WAITLISTED';
export type V1ClientSettableAttendanceStatus = 'GOING' | 'NOT_GOING';
export type V1GuestRecruitmentVisibility = 'MEMBERS' | 'PUBLIC';
/** FILLED은 approvedCount === slots일 때 서버가 파생하는 상태 — 클라이언트가 설정할 수 없다. */
export type V1GuestRecruitmentState = 'OPEN' | 'CLOSED' | 'FILLED';
export type V1GuestApplicationState = 'PENDING' | 'APPROVED' | 'REJECTED' | 'WITHDRAWN';

/** GET .../schedules 목록 항목, GET .../schedules/:id 상세의 공통 베이스 (TeamSchedulesService.toSummary) */
export type V1TeamScheduleSummary = {
  id: string;
  title: string;
  type: V1ScheduleType;
  startAt: string;
  endAt: string;
  timezone: string;
  capacity: number | null;
  rsvpDeadlineAt: string | null;
  visibility: V1ScheduleVisibility;
  state: V1ScheduleState;
  /** 목록에서 숨긴 취소 일정. 옛 서버(배포 중간)는 안 보낸다. */
  hidden?: boolean;
  version: number;
  teamMatchId: string | null;
  /** 팀 내 경기(자체전)가 만든 일정이면 그 경기 id. */
  internalMatchId?: string | null;
  /** 팀 내 경기가 만든 일정. 경기를 지워 남은 취소 일정도 true(이때 internalMatchId 는 null). */
  isInternalMatch?: boolean;
  linkedMatch: { teamMatchId: string; tournamentId: string | null; leagueId: string | null } | null;
  /**
   * 매치 ↔ 팀일정 연동: type이 'MATCH'일 때만 유효한 파생 필드 — TeamMatch.approvedApplicantTeamId
   * 유무로 매 조회 시점 계산된다(false=가확정/상대팀 모집 중, true=확정). MATCH가 아닌 스케줄은
   * 항상 null.
   */
  matchConfirmed: boolean | null;
  goingCount: number;
  waitlistedCount: number;
  /** 훈련·이벤트의 장소. 없으면 장소 미정. */
  place?: V1PlaceView | null;
  /** 취소 사유 — 사람이 쓴 문장이거나 서버 내부 코드(`teamScheduleCancelReasonLabel`로 푼다). 옛 서버(배포 중간)는 안 보낸다. */
  cancelReason?: string | null;
};

/**
 * `GET /teams/:teamId/schedules` 의 한 줄 — 요약에 **내 참석 응답**을 더한다(`/me/schedules` 와 같은 뜻).
 * 응답하지 않았거나 로그아웃·비회원이면 null. 옛 서버(배포 중간)는 필드를 안 보내므로 optional 로 둔다.
 */
export type V1TeamScheduleListItem = V1TeamScheduleSummary & {
  myAttendanceStatus?: V1AttendanceStatus | null;
};

export type V1TeamSchedulesPage = {
  items: V1TeamScheduleListItem[];
  nextCursor: string | null;
};

export type V1ScheduleGuestRecruitmentView = {
  id: string;
  scheduleId: string;
  slots: number;
  closesAt: string;
  note: string | null;
  visibility: V1GuestRecruitmentVisibility;
  state: V1GuestRecruitmentState;
  version: number;
  applicantCount: number;
  approvedCount: number;
};

/** GET .../schedules/:scheduleId 참가자 명단 항목 — 팀원(멤버)에게만 노출됨 */
export type V1ScheduleAttendeeView = {
  /** 결장 기간이라 자동으로 불참이 된 사람. */
  absent?: boolean;
  /** 팀장·매니저가 대신 정한 응답인지. 팀장·매니저에게만 내려온다. */
  proxied?: boolean;
  /** 응답 행의 버전(없으면 0). 팀장·매니저에게만 내려온다. */
  version?: number;
  userId: string;
  nickname: string;
  profileImageUrl: string | null;
  status: V1AttendanceStatus | 'NO_RESPONSE';
  waitlistPosition: number | null;
};

/** GET .../schedules/:scheduleId 상세 응답 (TeamSchedulesService.detail) */
export type V1TeamScheduleDetail = V1TeamScheduleSummary & {
  cancelReason: string | null;
  cancelledAt: string | null;
  guestRecruitment: V1ScheduleGuestRecruitmentView | null;
  myAttendance: {
    status: V1AttendanceStatus;
    version: number;
    waitlistPosition: number | null;
    /** 결장 기간이라 자동 불참이 됐거나, 결장 중인데 이 일정만 참석으로 바꾼 응답일 때 그 기간. */
    absence?: { startsAt: string; endsAt: string } | null;
  } | null;
  /** 활성 팀원 전체 명단(응답자+미응답자). 비멤버/공개 열람자에게는 null. */
  attendees: V1ScheduleAttendeeView[] | null;
};

/** POST/PATCH .../schedules[/:id] 응답 (TeamSchedulesService.toDetailJson + replayed) */
export type V1TeamScheduleMutationResult = {
  id: string;
  teamId: string;
  title: string;
  type: V1ScheduleType;
  startAt: string;
  endAt: string;
  timezone: string;
  capacity: number | null;
  rsvpDeadlineAt: string | null;
  visibility: V1ScheduleVisibility;
  state: V1ScheduleState;
  version: number;
  teamMatchId: string | null;
  matchConfirmed: boolean | null;
  replayed: boolean;
};

// 매치 ↔ 팀일정 연동: MATCH 타입 스케줄은 이제 TeamMatchesService가 트랜잭션 안에서만 만든다 —
// 이 공개 create 경로는 teamMatchId를 더 이상 받지 않는다(백엔드 CreateScheduleDto와 대칭,
// team-schedules.service.ts의 SCHEDULE_MATCH_TYPE_SYSTEM_ONLY 참고).
// `type` 은 V1ScheduleType 전체가 아니라 MATCH 를 뺀 것이다. 전체를 쓰면 서버가 422
// (SCHEDULE_MATCH_TYPE_SYSTEM_ONLY)로 거부할 payload 를 프런트가 타입 검사 통과시킨 채
// 만들어낼 수 있다 — 계약 불일치를 컴파일 시점에 막는다.
export type V1CreateScheduleDto = V1SchedulePlacePayload & {
  title: string;
  type: Exclude<V1ScheduleType, 'MATCH'>;
  startAt: string;
  endAt: string;
  timezone: string;
  capacity?: number;
  rsvpDeadlineAt?: string;
  visibility?: V1ScheduleVisibility;
};

export type V1UpdateScheduleDto = V1SchedulePlacePayload & {
  expectedVersion: number;
  title?: string;
  /** 훈련↔이벤트만. 바뀐 경우에만 보낸다 — 이전 서버는 모르는 칸이라 400 이다. */
  type?: 'TRAINING' | 'EVENT';
  startAt?: string;
  endAt?: string;
  capacity?: number | null;
  /** 명시적으로 null이면 서버가 SQL NULL로 지운다 — omit이면 기존 값 유지 */
  rsvpDeadlineAt?: string | null;
  visibility?: V1ScheduleVisibility;
};

export type V1CancelScheduleDto = {
  expectedVersion: number;
  cancelReason: string;
  /** 취소하면서 팀 일정 목록에서도 숨긴다. */
  hide?: boolean;
};

export type V1CancelScheduleResult = {
  state: 'cancelled';
  version: number;
  cancelledAt: string;
  replayed: boolean;
};

export type V1CompleteScheduleResult = {
  state: 'completed';
  version: number;
  completedAt: string;
  replayed: boolean;
};

export type V1SetScheduleAttendanceDto = {
  status: V1ClientSettableAttendanceStatus;
  expectedVersion: number;
};

export type V1SetScheduleAttendanceResult = {
  status: V1AttendanceStatus;
  version: number;
  waitlistPosition: number | null;
  counts: { going: number; notGoing: number; waitlisted: number };
  replayed: boolean;
};

/** 팀장·매니저의 대신 응답 — 미응답으로 되돌릴 수도 있다. */
export type V1SetProxyScheduleAttendanceDto = {
  status: V1ClientSettableAttendanceStatus | 'NO_RESPONSE';
  expectedVersion: number;
};

export type V1SetProxyScheduleAttendanceResult = Omit<V1SetScheduleAttendanceResult, 'status'> & {
  status: V1AttendanceStatus | 'NO_RESPONSE';
};

export type V1CreateGuestRecruitmentDto = {
  slots: number;
  closesAt: string;
  note?: string;
  visibility?: V1GuestRecruitmentVisibility;
};

export type V1UpdateGuestRecruitmentDto = {
  expectedVersion: number;
  slots?: number;
  closesAt?: string;
  note?: string;
  visibility?: V1GuestRecruitmentVisibility;
  state?: 'open' | 'closed';
};

export type V1GuestRecruitmentMutationResult = V1ScheduleGuestRecruitmentView & { replayed: boolean };

export type V1CreateGuestApplicationDto = {
  displayName: string;
  note?: string;
};

export type V1GuestApplicationResult = {
  applicationId: string;
  state: V1GuestApplicationState;
  displayName: string;
  note: string | null;
  alreadyApplied: boolean;
  replayed: boolean;
};

/** GET .../guest-recruitment/applications 항목 — manager+ 전용 */
export type V1GuestApplicationListItem = {
  applicationId: string;
  displayName: string;
  note: string | null;
  state: V1GuestApplicationState;
  createdAt: string;
};

export type V1ReviewGuestApplicationDto = {
  state: 'approved' | 'rejected';
};

export type V1ReviewGuestApplicationResult = {
  applicationId: string;
  state: V1GuestApplicationState;
  displayName: string;
  note: string | null;
  /** 이 리뷰로 recruitment.state가 함께 갱신됐다면 그 최신 값(FILLED 도달 등 반영) */
  recruitmentState: V1GuestRecruitmentState;
  alreadyProcessed: boolean;
  replayed: boolean;
};

/** GET /me/schedule 항목 — TeamSchedulesService.mySchedule */
export type V1MyScheduleItem = V1TeamScheduleSummary & {
  teamId: string;
  teamName: string | null;
  myRole: string | null;
  myAttendanceStatus: V1AttendanceStatus | null;
};

export type V1MySchedulePage = {
  items: V1MyScheduleItem[];
  nextCursor: string | null;
};

/** 공개 목록이 행을 담는 상태 묶음(서버 순서: 진행 중 → 신청 가능 → 경기 예정 → 신청 마감 → 끝난 경기 → 일정 미정). */
export type V1TeamMatchListGroup = 'live' | 'open' | 'scheduled' | 'closed' | 'ended' | 'unscheduled';

export type V1TeamMatch = Omit<V1Match, 'status' | 'displayState' | 'startsAt'> & {
  /** 시간을 정하지 않은 리그·대회 경기는 null 이다. */
  startsAt: string | null;
  status: V1TeamMatchApiStatus;
  listImageUrl?: string | null;
  /** `GET /team-matches` 항목에만 실린다. 이 행이 든 상태 묶음과, 활동 지역 우선에서 그 안의 "내 지역" 하위 묶음 여부. */
  listGroup?: V1TeamMatchListGroup;
  listPreferredRegion?: boolean;
  /** Server-clock derived friendly-match progress; raw matched status remains the permission contract. */
  isLive?: boolean;
  teamMatchId?: string;
  // Task 17: the Game backing this team match (see docs/api/domains/team-matches.md) —
  // the only client-facing way to reach `/api/v1/games/:gameId/result-revisions*`.
  gameId?: string | null;
  /** 상세 응답의 실제 pinned 설정. 목록에는 없고 과거 pin 없는 경기는 null이다. */
  periods?: readonly V1TeamMatchPeriod[] | null;
  sport?: { sportId: string; name: string };
  region?: { regionId: string; name: string; parentName?: string | null } | null;
  place?: V1PlaceView | null;
  displayState?: V1TeamMatchApiStatus;
  lifecycle?: V1TeamMatchLifecycle;
  costNote?: string | null;
  /**
   * 리그전 경기면 소속 리그, 일반 팀 매치면 null. 백엔드
   * team-matches.service.ts 의 toListItem()/detail()/myTeamMatches() 와
   * admin listTeamMatches() 가 같은 모양으로 내려준다.
   *
   * Task 166: 여기 함께 실리던 이의 제기 자격 세 필드를 뺐다 — 그 경로가 사라졌다
   * (정본 §4). 이제 목록과 상세가 같은 모양(leagueId/title)이다.
   */
  league?: {
    leagueId: string;
    title: string;
  } | null;
  rulesText?: string | null;
  minLevelCode?: string | null;
  maxLevelCode?: string | null;
  genderRule?: string | null;
  matchFormat?: string | null;
  matchStyle?: string[];
  uniformColor?: string | null;
  paymentRequired?: boolean;
  hostTeamId?: string;
  hostTeamName?: string;
  hostTeam?: {
    teamId: string;
    name: string;
    logoUrl?: string | null;
    sportName?: string | null;
    levelLabel?: string | null;
    trustState?: string;
    ratingScore?: number | null;
    ratingCount?: number;
    mannerScore?: number | null;
    wins?: number;
    ownerUserId?: string;
  } | null;
  /**
   * 확정된 상대팀. **목록과 상세가 같은 필드를 쓰되 `applicationId` 는 상세에만 있다** —
   * 목록 카드는 "누구와 붙는지" 만 필요하고, 신청서 id 를 얻으려면 목록이 항목마다 승인된
   * 신청서를 찾아야 해서 값이 없다.
   *
   * 이 값이 있다는 것 자체가 "상대가 확정됐다" 는 뜻이다(`approvedApplicantTeamId` 는
   * 신청 승인 또는 리그 대진 편성 때만 설정된다).
   */
  approvedOpponentTeam?: {
    teamId: string;
    name: string;
    logoUrl?: string | null;
    sportName?: string | null;
    levelLabel?: string | null;
    trustState?: string | null;
    ratingScore?: number | null;
    ratingCount?: number;
    mannerScore?: number | null;
    wins?: number | null;
    applicationId?: string;
  } | null;
  viewerState?: V1TeamMatchViewerState;
  viewer?: {
    state: V1TeamMatchViewerState;
    /** HOME 사이드 팀의 owner/manager 여부. 플랫폼 모집의 운영·수정 권한을 뜻하지 않는다. */
    manageableHostTeam?: boolean;
    /** 승인된 신청팀(상대팀)의 owner/manager 인가 — 결과 승인 진입 게이트. */
    manageableOpponentTeam?: boolean;
    /** Server chat entitlement, including the creator of platform recruitment. */
    canChat?: boolean;
    /**
     * 역할을 가리지 않는 "참가팀(host·승인 신청팀) active 멤버" 여부 — 후기 진입점 판정용.
     * `state` 로 대신할 수 없다: 'host_team' 은 host 팀 owner/manager, 'approved' 는 신청서를
     * 낸 한 사람만 받는다(team-matches.service.ts getViewerState).
     */
    participantMember?: boolean;
    eligibleTeams?: Array<{
      teamId: string;
      name: string;
      role: string;
      eligible: boolean;
      reasonCode: string;
    }>;
    manageRoute?: string | null;
  };
  applicantTeamState?: string;
};

/** GET /me/team-matches의 축약된 워크리스트 항목. 공개 목록/상세와 응답 모양이 다르다. */
export type V1MyTeamMatch = {
  teamMatchId: string;
  title: string;
  sportName: string;
  /** 시간을 정하지 않은 리그·대회 경기는 null 이다. */
  startsAt: string | null;
  deadlineAt?: string | null;
  status: V1TeamMatchApiStatus;
  displayState?: V1TeamMatchApiStatus;
  isLive?: boolean;
  relation: 'host_team' | 'created_by_me' | 'requested' | 'approved' | 'rejected' | 'withdrawn';
  teamId?: string | null;
  teamName?: string | null;
  applicationId?: string | null;
  league?: { leagueId: string; title: string } | null;
  manageRoute?: string | null;
  detailRoute: string;
};


export type V1TeamMatchPeriodInput = { readonly durationMinutes: number };

export type V1TeamMatchPeriod = V1TeamMatchPeriodInput & {
  readonly code: string;
  readonly label: string;
  readonly extraTime: boolean;
};

export type V1TeamMatchRuleOptions = {
  readonly hostTeamId: string;
  readonly sportId: string;
  readonly competitionConfigVersionId: string;
  readonly periods: readonly V1TeamMatchPeriod[];
  /** 같은 종목의 ACTIVE 기본 설정 이력에서 확인한 전후반. 이력이 없으면 null이다. */
  readonly twoPeriodDefaults: readonly V1TeamMatchPeriod[] | null;
};

export type V1TeamMatchRulesLockedReason =
  | 'TEAM_MATCH_RULES_LOCKED'
  | 'COMPETITION_CONFIG_REQUIRED'
  | 'COMPETITION_PERIODS_UNAVAILABLE';

export type V1TeamMatchMutationPayload = {
  hostTeamId: string;
  sportId: string;
  regionId: string;
  title: string;
  description?: string | null;
  imageUrl?: string | null;
  listImageUrl?: string | null;
  startsAt: string;
  endsAt?: string | null;
  deadlineAt?: string | null;
  manualPlaceName: string;
  addressText?: string | null;
  placeLatitude?: number | null;
  placeLongitude?: number | null;
  placeProvider?: 'kakao' | null;
  placeProviderId?: string | null;
  costNote?: string | null;
  rulesText?: string | null;
  /** 1/2개의 기간만 저장한다. 생략하면 생성 기본값 또는 기존 pin을 유지한다. */
  periods?: readonly V1TeamMatchPeriodInput[];
  /** 팀 파울 경고 기준(개). null = 기본값(5개). 수정 요청에서 생략은 유지, null은 기본값으로 되돌리기. */
  teamFoulThreshold?: number | null;
  minLevelCode?: string | null;
  maxLevelCode?: string | null;
  genderRule?: string | null;
  matchFormat?: string | null;
  matchStyle?: string[];
  uniformColor?: string | null;
};

export type V1TeamMatchUpdatePayload = V1TeamMatchMutationPayload & {
  version: string;
};

export type V1TeamMatchMutationResult = {
  teamMatchId: string;
  gameId?: string | null;
  status: V1TeamMatchApiStatus;
  hostTeamId?: string;
  detailRoute: string;
  manageRoute?: string;
  updatedAt?: string;
  version?: string;
};

export type V1TeamMatchEdit = {
  teamMatchId: string;
  editable: boolean;
  lockedReason: string | null;
  rulesEditable: boolean;
  rulesLockedReason: V1TeamMatchRulesLockedReason | null;
  competitionConfigVersionId: string | null;
  form: {
    hostTeamId: string;
    sportId: string;
    regionId: string;
    title: string;
    description?: string | null;
    imageUrl?: string | null;
    listImageUrl?: string | null;
    startsAt: string;
    endsAt?: string | null;
    deadlineAt?: string | null;
    manualPlaceName: string;
    addressText?: string | null;
    placeLatitude?: number | null;
    placeLongitude?: number | null;
    placeProvider?: 'kakao' | null;
    placeProviderId?: string | null;
    costNote?: string | null;
    rulesText?: string | null;
    periods: readonly V1TeamMatchPeriodInput[] | null;
    minLevelCode?: string | null;
    maxLevelCode?: string | null;
    genderRule?: string | null;
    matchFormat?: string | null;
    matchStyle?: string[];
    uniformColor?: string | null;
    /** 팀 파울 경고 기준(개). null = 기본값(5개). 구버전 응답에는 없다. */
    teamFoulThreshold?: number | null;
  };
  status: V1TeamMatchApiStatus;
  version: string;
};

export type V1TeamMatchEligibility = {
  teamMatchId: string;
  requiresApproval: boolean;
  requiresPayment: boolean;
  teams: Array<{
    teamId: string;
    name: string;
    /** 팀이 등록한 엠블럼 또는 기본 제공 엠블럼. 엠블럼이 없는 팀은 null. */
    logoUrl?: string | null;
    role: string;
    eligible: boolean;
    reasonCode: string;
    applicationId: string | null;
  }>;
};

export type V1TeamMatchApplicationResult = {
  applicationId: string;
  teamMatchId: string;
  applicantTeamId: string;
  status: string;
  requiresApproval?: boolean;
  requiresPayment?: boolean;
  teamMatchStatus?: V1TeamMatchApiStatus;
  approvedApplicantTeamId?: string | null;
};

export type V1TeamMatchApplication = {
  applicationId: string;
  status: string;
  message: string | null;
  createdAt: string;
  reviewedAt: string | null;
  applicantTeam: {
    teamId: string;
    name: string;
    logoUrl: string | null;
    sportName: string | null;
    levelLabel: string | null;
    trustState: string;
    ratingScore: number | null;
    ratingCount: number;
    wins: number;
    score: number | null;
    matchCount: number;
  };
  appliedBy: {
    userId: string;
    displayName: string;
    profileImageUrl: string | null;
  };
  canApprove: boolean;
  canReject: boolean;
};

export type V1TeamMatchApplicationsPage = {
  teamMatchId: string;
  items: V1TeamMatchApplication[];
  pageInfo: {
    nextCursor: string | null;
    hasNext: boolean;
  };
};

// ─── Task 17: Game aggregate + team result revisions (docs/api/domains/games.md) ───

export type V1GameSourceType = 'TEAM_MATCH' | 'TOURNAMENT_FIXTURE';
// `V1GameState`는 아래 Task 18 블록에 한 번만 선언돼 있다 — 같은 유니온을 다시 선언하면 TS2300 이다.
export type V1GameResultRevisionState =
  | 'DRAFT'
  | 'SUBMITTED'
  | 'CHANGE_REQUESTED'
  | 'OFFICIAL'
  | 'VOID';

export type V1GameSide = {
  id: string;
  gameId: string;
  sideKey: 'HOME' | 'AWAY';
  teamId: string | null;
  displayNameSnapshot: string;
};

export type V1GameLineupSummary = {
  id: string;
  gameId: string;
  sideId: string;
  revision: number;
  state: string;
  version: number;
  submittedAt: string | null;
  supersedesId: string | null;
  invalidatedAt: string | null;
};

export type V1Game = {
  id: string;
  sourceType: V1GameSourceType;
  state: V1GameState;
  version: number;
  lastSequence: number;
  competitionConfigVersionId: string;
  currentOfficialRevisionId: string | null;
  sides: V1GameSide[];
  periods: unknown[];
  periodDurations?: readonly GamePeriodDuration[] | null;
  lineups: V1GameLineupSummary[];
  actorRole: string;
  realtimeAuthorization: GameRealtimeAuthorization;
  lineupConfig?: V1LineupConfig;
};

/**
 * `V1GameResultRevision.score` 의 실제 응답 구조 — 두 형태가 실제로 공존한다.
 *
 * (a) 레거시 백필(`apps/v1_api/src/games/migration/game-result-backfill.ts` 의
 *     ScoreSnapshot)로 들어온 경기는 `{ regulation, penalty, goals, incomplete, provenance }`
 *     로 감싸여 있다.
 * (b) 이 화면(team-match 결과 입력, `createResultRevision`)이 새로 만드는 경기는
 *     `CreateGameResultRevisionDto.score`(`GameScoreDto`, `apps/v1_api/src/games/dto/game-result.dto.ts`)를
 *     가공 없이 그대로 저장해 `{ home, away, penalties? }` 로 평평하다. 라이브 DB 확인 결과
 *     실제로 `{"away":1,"home":3}` 형태로 저장되어 있었다 — (a)만 가정하고 `score.regulation`을
 *     읽던 이전 버전은 이 경로에서 언제나 undefined가 되어 "기록 없음"만 표시했다(실제 버그,
 *     2026-08 QA 재현).
 *
 * 읽는 쪽은 반드시 `'regulation' in score` 로 분기해야 한다(`scoreLabel`/`GoalTimeline` 참고).
 */
export type V1GameResultScore =
  | {
      regulation: { home: number; away: number } | null;
      penalty: { home: number; away: number } | null;
      goals: Array<{
        team: 'home' | 'away';
        playerId: string | null;
        playerName: string;
        minute: number | null;
      }>;
      incomplete: boolean;
      provenance?: string;
    }
  | {
      home: number;
      away: number;
      /** `firstKickSideKey`(선축)는 평평한 형태에만 있다 — 중첩 백필 형태는 이 필드가
       *  생기기 전 데이터라 담고 있지 않다. 이 필드가 생기기 전에 저장된 평평한 리비전도
       *  마찬가지로 없으므로 optional 이다. */
      penalties?: {
        home: number;
        away: number;
        firstKickSideKey?: 'HOME' | 'AWAY';
        /** 각 팀이 찬 킥 수. 서버가 결판을 판정하는 근거이고, 정정 화면에는 입력란이
         * 없어 여기서 떨어뜨리면 되살릴 수단이 없다. 둘은 항상 함께 있거나 함께 없다. */
        takenHome?: number;
        takenAway?: number;
        /** 규칙상 미결인 승부차기를 운영자가 명시적으로 닫았다는 감사 기록. */
        operatorOverride?: boolean;
      };
    };

export type V1GameResultCardEvent = {
  id: string;
  card: 'YELLOW' | 'RED';
  minute?: number;
  period?: number;
};

export type V1GameResultCards = { yellow: number; red: number; events?: V1GameResultCardEvent[] };

export type V1GameResultParticipantRow = {
  id: string;
  resultRevisionId: string;
  participantId: string;
  sideId: string;
  started: boolean;
  minutesPlayed: number | null;
  goals: number;
  assists: number;
  fouls: number;
  cards: V1GameResultCards;
  goalkeeper: boolean;
  displayName?: string | null;
  jerseyNumber?: number | null;
};

export type V1GameResultRevision = {
  id: string;
  gameId: string;
  revision: number;
  state: V1GameResultRevisionState;
  score: V1GameResultScore;
  goalEvents?: V1GameResultGoalEventInput[] | null;
  eventsHash: string;
  missingScorer: boolean;
  mvpParticipantId: string | null;
  reason: string | null;
  /**
   * 몰수·중단 종결 표기. `reason` 과 별개인 이유: `reason` 은 어시스트 동기화 같은
   * 시스템 정정이 승계 리비전에 자기 메시지로 덮어쓰는 필드라, 여기에 몰수 사유를
   * 실으면 그 정정 한 번에 "왜 몰수인지"가 사라진다(설계 초안의 실제 결함).
   */
  outcomeReason: 'NORMAL' | 'FORFEIT' | 'ABANDONED';
  outcomeNote: string | null;
  createdByActorType: 'USER' | 'SYSTEM';
  createdByUserId: string | null;
  /** 만든 사람의 닉네임. 시스템이 만든 리비전은 `null`. */
  createdByName: string | null;
  /** 공식 확정한 사람의 닉네임(확정 명령 감사 기록 기준). 확정 전이거나 확정 기록이 없으면 `null`. */
  officializedByName: string | null;
  createdBySystemActor: string | null;
  supersedesId: string | null;
  submittedAt: string | null;
  officialAt: string | null;
  createdAt: string;
  updatedAt: string;
  resultParticipants: V1GameResultParticipantRow[];
};

export type V1GameResultGoalEventInput = {
  id: string;
  sideId: string;
  participantId?: string;
  anonymous?: boolean;
  minute?: number;
  period?: number;
  ownGoal: boolean;
};

export type V1GameResultParticipantInput = {
  participantId: string;
  sideId: string;
  started: boolean;
  minutesPlayed?: number;
  goals: number;
  assists: number;
  fouls: number;
  cards: V1GameResultCards;
  goalkeeper: boolean;
};

/**
 * 결과 제출 시 **보내는** 스코어. 서버가 돌려주는 스냅샷(`V1GameResultScore`)과 형태가 다르다 —
 * 보낼 때는 평평한 형태로 보내고, 서버가 regulation/penalty/goals/incomplete 로
 * 감싼 스냅샷을 만들어 돌려주는 경로가 따로 있다. 예전에는 두 방향이 한 타입을 공유해서
 * 읽기 쪽 형태가 틀린 채로 컴파일을 통과했다.
 *
 * **이 타입이 곧 서버 `GameScoreDto`의 whitelist다.** `main.ts`가 `whitelist: true,
 * forbidNonWhitelisted: true`로 검증하므로 여기 없는 키를 하나라도 실어 보내면
 * `400 VALIDATION_ERROR`가 난다(알파 실측 — 스냅샷을 그대로 넘겨 `goals`/`penalty`/
 * `regulation`/`incomplete`/`provenance`가 딸려간 사고). 반대로 `penalties`는 여분 필드가
 * 아니라 **허용 필드**다 — `GameScoreDto`(`apps/v1_api/src/games/dto/game-result.dto.ts`)에
 * `home`/`away`/`penalties?` 정확히 3키가 선언돼 있다. 예전에는 여기서 `penalties`가 빠져
 * 있어서 정정 폼이 결선 경기의 승부차기 점수를 조용히 탈락시켰다(정규시간 무승부만 남아
 * 승자가 사라졌다). 허용 키 목록을 따로 하드코딩하지 말고 **이 타입에서 파생**시켜라 —
 * 목록을 두 벌 두면 또 드리프트한다.
 */
export type V1GameResultScoreInput = {
  home: number;
  away: number;
  /**
   * `firstKickSideKey`(선축)도 여분 키가 아니라 **허용 키**다 — 서버
   * `PenaltyScoreDto`(`apps/v1_api/src/games/dto/game-result.dto.ts`)에 선언돼 있고,
   * `whitelist`는 `@ValidateNested()`가 걸린 중첩 객체 안까지 적용되므로 **선언이 곧
   * 허용**이다. 정정 폼이 이 키를 떨어뜨리면 정정 한 번에 "누가 먼저 찼는지"가 영구히
   * 사라진다. 정정 폼은 기존 선축을 초기값으로 읽고 편집한 값을 함께 전송한다.
   */
  penalties?: {
    home: number;
    away: number;
    firstKickSideKey?: 'HOME' | 'AWAY';
    /** 각 팀이 찬 킥 수. 결과 정정에서도 편집하며 둘은 항상 함께 있거나 함께 없다. */
    takenHome?: number;
    takenAway?: number;
    /** 규칙상 미결인 승부차기를 운영자가 명시적으로 닫았다는 감사 기록. */
    operatorOverride?: boolean;
  };
};

export type V1CreateGameResultRevisionPayload = {
  expectedVersion: number;
  score: V1GameResultScoreInput;
  actualParticipants: V1GameResultParticipantInput[];
  eventsHash: string;
  mvpParticipantId?: string;
  reason?: string;
};

export type V1SubmitGameResultRevisionPayload = {
  expectedVersion: number;
};

export type V1DecideGameResultRevisionPayload = {
  expectedVersion: number;
  decision: 'approve' | 'change_request';
  reason?: string;
};

export type V1GameRevisionMutationResult = {
  replacement?: { fixtureId: string; gameId: string };
  gameId: string;
  state: V1GameState;
  version: number;
  durableCommandId: string;
  replayed: boolean;
  revisionId: string;
  revision: number;
  revisionState: V1GameResultRevisionState;
};

// ── 팀 매치 라인업 (Task 14/15) ──
// GET .../lineup 은 호출자 소속 팀(내 팀) 쪽 사이드만 돌려준다. 상대 참석명단은 공개 시각 뒤
// GET .../lineup/opponent 로만 번호·이름을 읽는다(H5) — 그 전엔 `opponent.submitted` 만 보인다.
export type V1TeamMatchLineupRole = 'team_owner' | 'team_manager';
export type V1TeamMatchLineupState = 'DRAFT' | 'SUBMITTED' | 'LOCKED';
export type V1TeamMatchLineupLockReason =
  | 'terminal'
  | 'records_exist'
  | 'active_lineups_complete'
  | null;

export type V1TeamMatchLineupStarter = {
  // `V1GameParticipant.id` — Task 17의 결과 입력 폼이 골·카드를 특정 로스터 행에
  // 귀속시키려면 반드시 필요하다(team-match-lineup.service.ts의 라인업 조회 매퍼가
  // 이 값을 실어 보낸다). team-match-result.types.ts의 toResultRosterRows()가
  // participantId로 그대로 사용하므로 지우면 귀속이 undefined가 된다.
  id: string;
  /**
   * 저장된 사람 연결(`V1GameParticipant.userId`). 서버는 예전부터 이 값을 실어 보냈는데
   * 이 타입에만 없어서 **화면이 쓸 수 없었다** — 라인업을 다시 불러오면 연동 선수가
   * 전부 이름뿐인 게스트로 재수화되고, 그대로 저장하면 연결이 사라졌다.
   *
   * `null` 은 실제 비연동 게스트다(플랫폼 계정이 없어 이름이 정체성의 전부).
   */
  userId: string | null;
  displayName: string;
  jerseyNumber: number | null;
  position: string | null;
  goalkeeper: boolean;
  // 피치 배치 좌표, 0~100 퍼센트(자기 진영 기준: y=0 골라인, y=100 하프라인). 둘 다 있거나 둘 다 없다.
  positionX: number | null;
  positionY: number | null;
};

export type V1TeamMatchLineupBenchEntry = {
  id: string;
  displayName: string;
  jerseyNumber: number | null;
};

// 서버 `V1CompetitionConfigVersion.lineup`이 라인업 응답에 실어 내려주는 종목별
// 포지션·포메이션 사전(T1-5). 프론트에는 하드코딩 카탈로그를 두지 않는다(D-17) —
// apps/v1_web/src/components/lineup/formation-slots.ts가 이 shape의 단일 소비처다.
export type V1LineupConfigPosition = {
  code: string;
  label: string;
  short: string;
  goalkeeper?: boolean;
};

export type V1LineupConfigFormation = {
  code: string;
  label: string;
  outfield: number;
  slots: Array<{ position: string; x: number; y: number }>;
};

export type V1LineupConfig = {
  positions: V1LineupConfigPosition[];
  formations: V1LineupConfigFormation[];
  /**
   * 이 대회에 설정된 **출전 인원**(GK 포함, `CompetitionConfig.lineup.{minPlayers,maxPlayers}`).
   * 대회 "등록" 로스터 크기(`V1Tournament.minPlayers/maxPlayers`)와는 완전히 다른 값이다 —
   * 섞으면 안 된다(서버 `lineup-size.ts`가 같은 경고를 달고 있다).
   *
   * optional인 이유: 이 필드는 나중에 추가돼(2026-08) 프론트가 먼저 배포되는 창구에서는
   * 구버전 응답에 없을 수 있다. 없으면 화면은 인원 안내만 생략하고 나머지는 그대로 동작한다.
   */
  minPlayers?: number;
  maxPlayers?: number;
};

export type V1TeamMatchLineup = {
  teamMatchId: string;
  gameId: string;
  sideId: string;
  role: V1TeamMatchLineupRole;
  lineupId: string | null;
  // revision은 이 라인업 계보의 CAS 토큰(expectedVersion으로 그대로 재사용). 매 저장마다
  // 새 행으로 supersede되므로 row 자체의 `version`과는 별개다 — team-match-lineup.service.ts 참조.
  revision: number;
  state: V1TeamMatchLineupState;
  /** 친선 자체 명단의 실제 기록 출처. 상대/대회/구버전 응답은 생략할 수 있다. */
  effectiveRosterSource?: 'MANUAL' | 'DEFAULT_PREVIEW' | 'DEFAULT_FROZEN' | 'BLOCKED';
  /** 미제출 저장 초안은 편집용으로 보존하며, 기록에는 제출 전 기본 명단이 사용된다. */
  hasSavedDraft?: boolean;
  /** 서버가 실제 경기 상태, 양 팀 최신 revision, 기록 존재 여부를 함께 판정한 값. */
  editable?: boolean;
  /** optional은 API/Web 순차 배포 창의 구버전 응답 호환용이다. 누락 시 화면은 잠근다. */
  lockReason?: V1TeamMatchLineupLockReason;
  gameState?: 'SCHEDULED' | 'LIVE' | 'PAUSED' | 'ENDED' | 'CANCELLED';
  /** @deprecated `editable`/`lockReason`을 사용한다. */
  hasRecordedEvents?: boolean;
  /** 첫 기록 뒤 결과 확정 전 — 빼기·번호 변경 없이 늦게 온 선수 추가만 열린다(H5). */
  lateAdditionAllowed?: boolean;
  ownTeamName?: string;
  /** 상대 참석명단 요약 — 공개 전에는 제출 여부만, 공개 뒤에는 인원까지. */
  opponent?: V1TeamMatchLineupOpponentSummary;
  version: number;
  // 포메이션 프리셋 라벨("4-4-2" 등), null이면 자유 배치.
  formation: string | null;
  publicLineupAt: string | null;
  starters: V1TeamMatchLineupStarter[];
  bench: V1TeamMatchLineupBenchEntry[];
  lineupConfig?: V1LineupConfig;
  /** 지금 이 라인업에 넣을 수 있는 팀원 — 서버가 저장 때 강제하는 조건(팀 소속 + 참석
   * 응답)을 그대로 계산해 준다. `jerseyNumber`는 팀 고정 등번호로, 등번호 자동 채움의
   * 2순위 소스다. */
  eligibleMembers?: Array<{
    userId: string;
    displayName: string;
    jerseyNumber: number | null;
    attending: boolean;
    /** 이 경기 팀 일정 응답(팀장 참고용, 읽기 전용). 연결된 일정이 없으면 null. */
    rsvpStatus?: V1TeamMatchRsvpStatus | null;
    /** 상대 팀에도 활성 멤버인지(W4-V4, 안내용). 서버는 두 팀 명단에 모두 넣는 것을 막지 않는다. */
    alsoOpponentMember?: boolean;
  }>;
};

export type V1TeamMatchRsvpStatus = 'GOING' | 'NOT_GOING' | 'WAITLISTED' | 'NO_RESPONSE';

export type V1TeamMatchLineupOpponentSummary = {
  teamName: string | null;
  submitted: boolean;
  published: boolean;
  /** 공개 뒤에만 숫자다. */
  participantCount: number | null;
};

/** GET .../lineup/opponent — 공개 뒤 상대 참석명단(번호·이름만). 공개 전 403, 미제출 404. */
export type V1TeamMatchOpponentLineup = {
  teamMatchId: string;
  teamName: string | null;
  publicLineupAt: string;
  participants: Array<{ jerseyNumber: number | null; displayName: string }>;
};

/** POST .../lineup/late-additions — 현재 제출본에 붙은 행. */
export type V1TeamMatchLateAdditionPayload = {
  userId?: string;
  displayName?: string;
  jerseyNumber?: number;
  goalkeeper?: boolean;
};

export type V1TeamMatchLateAdditionResult = {
  teamMatchId: string;
  gameId: string;
  sideId: string;
  lineupId: string;
  participantId: string;
  addedAt: string;
  replayed: boolean;
};

// 저장 요청 한 명분 — userId(연동된 활성 팀원) 또는 displayName(비연동 게스트) 중 하나는
// 반드시 있어야 한다(서버 XOR 검증, 프론트는 이 계약을 어기지 않도록 뷰모델에서 보장).
export type V1TeamMatchLineupParticipantInput = {
  userId?: string;
  displayName?: string;
  jerseyNumber?: number;
  position?: string;
  goalkeeper?: boolean;
  positionX?: number;
  positionY?: number;
};

// Task 15 blocker-2가 막았던 `formation` — V1GameLineup.formation 마이그레이션이
// 추가돼 이제 저장·응답 모두 반영된다.
export type V1TeamMatchLineupSavePayload = {
  expectedVersion: number;
  /** @deprecated 구버전 API 호환용. 새 서버는 기록 시작 뒤 수정을 허용하지 않는다. */
  confirmRecordedDataRisk?: boolean;
  /**
   * 전술보드가 정한 배치. 라인업 화면은 **편집하지 않고 그대로 되돌려 보낸다**(정본 §3 —
   * 포지션·좌표는 팀 내부 도구의 몫). 빼고 보내면 저장 한 번에 배치가 지워진다.
   */
  formation?: string;
  /**
   * **명단 = 출전자.** 선발/후보를 가르지 않는다(Task 163, 정본 §3).
   *
   * 서버(`rosterOf`)는 이 필드가 있으면 그것을 명단으로 쓰고, 없을 때만 아래 옛 두 배열을
   * 합친다. 옛 필드를 지우지 않은 이유는 **배포 순서** 때문이다 — 서버가 먼저 나가고
   * 화면이 나중에 나가는 창에서 옛 클라이언트가 계속 두 배열을 보낸다.
   */
  participants?: V1TeamMatchLineupParticipantInput[];
  /** @deprecated `participants` 를 쓴다. 옛 클라이언트 호환으로만 남아 있다. */
  starters?: V1TeamMatchLineupParticipantInput[];
  /** @deprecated `participants` 를 쓴다. 옛 클라이언트 호환으로만 남아 있다. */
  bench?: V1TeamMatchLineupParticipantInput[];
};

export type V1TeamMatchLineupSaveResult = {
  teamMatchId: string;
  gameId: string;
  sideId: string;
  lineupId: string;
  revision: number;
  state: V1TeamMatchLineupState;
  version: number;
  replayed: boolean;
};

export type V1TeamMatchLineupSubmitResult = V1TeamMatchLineupSaveResult & {
  publicLineupAt: string | null;
};

export type V1TeamMatchLineupChangeRequestResult = {
  teamMatchId: string;
  gameId: string;
  sideId: string;
  lineupId: string;
  revision: number;
  state: 'change_requested';
  version: number;
  reason: string;
  replayed: boolean;
};

export type V1ReviewSourceType = 'match' | 'team_match' | 'tournament_fixture' | 'platform_team_match';
export type V1ReviewTargetType = 'user' | 'team';

export type V1ReviewActorUser = {
  userId: string | null;
  name: string;
  imageUrl: string | null;
};

export type V1ReviewActorTeam = {
  teamId: string;
  name: string;
  imageUrl?: string | null;
  role?: 'owner' | 'manager';
};

export type V1ReviewTag = {
  tagCode: string;
  label: string;
};

export type V1ReviewDetail = {
  reviewId: string;
  sourceType: V1ReviewSourceType;
  sourceId: string;
  targetType: V1ReviewTargetType;
  targetUser: V1ReviewActorUser | null;
  targetTeam: V1ReviewActorTeam | null;
  reviewerUser: V1ReviewActorUser;
  reviewerTeam: V1ReviewActorTeam | null;
  rating: number;
  tags: V1ReviewTag[];
  status: 'submitted' | 'hidden' | 'removed';
  submittedAt: string;
};

export type V1ReviewListItem = {
  sourceType: V1ReviewSourceType;
  sourceId: string;
  title: string;
  completedAt: string | null;
  targetType: V1ReviewTargetType;
  targetCount: number;
  reviewedCount: number;
  remainingCount: number;
  state: 'ready' | 'done';
  /** 팀 매치 후기에서만 온다. 리그 경기면 true. */
  isLeague?: boolean;
  reviewerTeam?: { teamId: string; name: string } | null;
  targetTeam?: { teamId: string; name: string } | null;
};

export type V1ReviewListResponse = {
  items: V1ReviewListItem[];
  pageInfo: {
    nextCursor: string | null;
    hasNext: boolean;
  };
};

export type V1ReviewReceivedResponse = {
  items: V1ReceivedReviewDetail[];
  pageInfo: {
    nextCursor: string | null;
    hasNext: boolean;
  };
};

export type V1ReceivedReviewDetail = Omit<V1ReviewDetail, 'reviewerUser' | 'reviewerTeam' | 'submittedAt'> & {
  /** 2026-08-18 정책으로 작성자를 공개한다. 남겨둔 이유: 과거 응답과의 호환. */
  anonymous: boolean;
  reviewerUser: V1ReviewActorUser | null;
  reviewerTeam: V1ReviewActorTeam | null;
  submittedAt: string | null;
  /** 어느 경기에서 받은 후기인지. 소스를 못 찾으면 null. */
  source: { sourceType: V1ReviewSourceType; sourceId: string; title: string; completedAt: string | null; isLeague?: boolean } | null;
};

export type V1ReviewerTeam = {
  teamId: string;
  name: string;
  /** 팀 후기는 참가팀 active 멤버 전원이 쓸 수 있으므로 일반 멤버(member)도 온다. */
  role: 'owner' | 'manager' | 'member';
};

export type V1ReviewTarget = {
  targetType: V1ReviewTargetType;
  targetUserId: string | null;
  targetTeamId: string | null;
  /**
   * 이 대상을 평가할 때 내가 서는 참가팀. 양 팀 모두의 멤버인 경우 대상마다 달라지므로
   * 최상위 `reviewerTeam` 대신 이 값을 봐야 한다. 개인 매치 후기는 null.
   */
  reviewerTeam: V1ReviewerTeam | null;
  name: string;
  imageUrl: string | null;
  subtitle: string;
  alreadySubmitted: boolean;
  review: V1ReviewDetail | null;
  locked: boolean;
  lockReason: string | null;
};

export type V1ReviewSourceResponse = {
  source: {
    sourceType: V1ReviewSourceType;
    sourceId: string;
    title: string;
    completedAt: string | null;
  };
  /**
   * 내가 서는 참가팀. 양 팀 모두의 멤버라 대상마다 달라지는 경우 null 이므로,
   * 표시·제출 모두 `targets[].reviewerTeam` 을 기준으로 삼아야 한다.
   */
  reviewerTeam: V1ReviewerTeam | null;
  targets: V1ReviewTarget[];
};

export type V1ReviewSubmitPayload = {
  sourceType: V1ReviewSourceType;
  sourceId: string;
  targetType: V1ReviewTargetType;
  targetUserId?: string | null;
  targetTeamId?: string | null;
  rating: number;
  tagCodes: string[];
  /** 4항목 채점(실력·매너·시간약속·안전). 사람 대상 후기에만 싣는다 -- 팀 대상은 400. */
  metricScores?: { skill: number; manner: number; punctuality: number; safety: number };
};

export type V1ReviewSubmitResponse = {
  review: V1ReviewDetail;
  alreadySubmitted: boolean;
};

export type V1ReviewTagRate = {
  tagCode: string;
  label: string;
  rate: number;
  count: number;
};

export type V1ReviewSportSummary = {
  sportId: string;
  /** v1Sport.code — 종목 배지·색상 매핑 키. 매핑 못 찾으면 null. */
  sportCode: string | null;
  ratingAvg: number | null;
  ratingCount: number;
  tagRates: V1ReviewTagRate[];
};

/** The single most-given tag across revealed reviews. The server sends null until three distinct reviewers (users, or reviewing teams for a team) stand behind them. */
export type V1ReviewHighlight = {
  tagCode: string;
  label: string;
  /** Share of the reviews carrying this tag, 0-1. */
  rate: number;
  reviewCount: number;
};

export type V1ReviewReceivedSummaryResponse = {
  bySport: V1ReviewSportSummary[];
  availableMonths: string[];
  highlight: V1ReviewHighlight | null;
};

/**
 * 컨택 방의 상태 블록("팀 컨택의 채팅 흡수" 스펙 §5). 컨택 방이 아니면 null.
 * `status` 는 만료를 반영한 표시값이고, `mySide` 는 호출자가 받는 팀 운영진이면 'to'.
 */
export type V1ChatRoomTeamContact = {
  contactId: string;
  status: 'requested' | 'accepted' | 'declined' | 'withdrawn' | 'expired';
  expiresAt: string;
  declineReason: string | null;
  mySide: 'from' | 'to';
  fromTeam: { id: string; name: string };
  toTeam: { id: string; name: string };
};

export type V1ChatRoom = {
  roomId: string;
  roomType: 'match' | 'team' | 'team_match' | 'team_contact';
  title: string;
  status: string;
  teamContact: V1ChatRoomTeamContact | null;
  linkedTarget: {
    type: 'match' | 'team' | 'team_match' | 'team_contact' | null;
    id: string | null;
    title: string;
    route: string | null;
  };
  /** 연결된 개인매치가 취소됐으면 true(그 외·다른 방 종류는 false). */
  linkedTargetCancelled: boolean;
  /**
   * The list's order keys, as the server sorts: `lastMessageAt` newest first (null last), then `createdAt` newest first,
   * then `roomId` descending. `lastMessage` is the viewer's last visible message and can be older than `lastMessageAt`.
   */
  lastMessageAt: string | null;
  createdAt: string;
  lastMessage: {
    messageId: string;
    contentPreview: string;
    sentAt: string;
  } | null;
  unreadCount: number;
  pinned: boolean;
  muted: boolean;
  mutedUntil?: string | null;
  /** Same rule as `V1ChatRoomDetail.canLeave`; a list row offers "leave" only when this is true. */
  canLeave: boolean;
};

/** `GET /chat/rooms`. With `section=active`, `endedCount` is how many rooms the collapsed "ended matches" group holds. */
export type V1ChatRoomList = CursorPage<V1ChatRoom> & { endedCount?: number };

/** `GET .../messages?direction=after&receiptsFrom=` — one of the viewer's own messages and its current unread count. */
export type V1ChatMessageReceipt = { messageId: string; unreadCount: number };

export type V1ChatMessage = {
  messageId: string;
  sender: {
    userId: string;
    displayName: string;
    profileImageUrl: string | null;
  };
  messageType?: 'text' | 'system' | 'image' | 'share' | 'file';
  systemEventType?: 'joined' | 'left' | null;
  content: string | null;
  /** 사진 메시지의 업로드 경로(`/uploads/...`). 숨김·삭제 메시지이거나 업로드가 지워졌으면 null (Task 181). */
  imageUrl?: string | null;
  /**
   * Share card: the stored snapshot with the read-time state (`live`) on top. Null for a hidden or deleted message.
   * A `text` message carries one too when its address became a card (`source: 'link'`); `content` is then the original text.
   */
  shareCard?: V1ChatShareCard | null;
  /** 파일 메시지(이름·크기만). 받기는 참여자 인증 경로 — `chatMessageFileUrl`. 숨김·삭제면 null (Task 181 ③). */
  file?: V1ChatFile | null;
  status: string;
  sentAt: string;
  mine: boolean;
  /** The `X-Client-Message-Id` the viewer sent it with; null on others' messages and on sends that named none. */
  clientMessageId?: string | null;
  unreadCount?: number;
};

export type V1ChatComposerBlockedReason = 'MATCH_CANCELLED' | 'PARTICIPANTS_NOT_CONFIRMED';

export type V1ChatLeaveBlockedReason = 'PLATFORM_OPERATOR_REQUIRED' | 'TEAM_CHAT_LEAVE_NOT_ALLOWED' | 'TEAM_CONTACT_ACTIVE';

export type V1ChatRoomDetail = {
  roomId: string;
  roomType: 'match' | 'team' | 'team_match' | 'team_contact';
  status: string;
  title: string;
  teamContact: V1ChatRoomTeamContact | null;
  linkedTarget: V1ChatRoom['linkedTarget'];
  /** 방은 열려 있어도 보내기가 막힌 이유. 개인 매치 방에만 값이 생긴다. */
  composer: { canSend: boolean; blockedReason: V1ChatComposerBlockedReason | null };
  /** Whether the member may leave the room. When not, the reason is the code that `POST /chat/rooms/:roomId/leave` refuses with. */
  canLeave: boolean;
  leaveBlockedReason: V1ChatLeaveBlockedReason | null;
  me: {
    participantId: string | null;
    status: string;
    pinned: boolean;
    mutedUntil: string | null;
    lastReadMessageId: string | null;
    visibleFromAt?: string | null;
  };
};

export type V1ChatRoomResolveResult = {
  roomId: string;
  roomType: 'match' | 'team' | 'team_match' | 'team_contact';
  created: boolean;
  route: string;
};

/** What the + panel can send (`share: { kind, targetId }`). */
export type V1ChatSharePickableKind = 'team_schedule' | 'match' | 'team_match' | 'team';

/** Every kind a card can have. Mirrors the server's `ChatShareKind`; the last four exist only from a pasted Teameet address. */
export type V1ChatShareKind = V1ChatSharePickableKind | 'team_invite' | 'tournament' | 'fixture' | 'player_card';

export type V1ChatFile = { name: string; size: number; mimeType: string };

/** `POST /uploads/files` — 채팅 파일 업로드 결과. 공개 URL 은 없다. */
export type V1ChatFileUploadResult = { fileId: string; name: string; size: number; mimeType: string };

export type V1ChatShareLiveState =
  | 'open' | 'closing_soon' | 'closed' | 'matched' | 'live' | 'ended' | 'scheduled'
  | 'cancelled' | 'expired' | 'revoked' | 'dissolved' | 'unavailable';

/** What the read-time overlay says about the target right now. */
export type V1ChatShareCardLive = {
  state: V1ChatShareLiveState;
  /** True for `closed | expired | cancelled | revoked | unavailable` — drawn as one line. */
  collapsed: boolean;
  /** match: confirmed participants; team: members (`total` is null when the team has no member goal). */
  capacity: { filled: number; total: number | null } | null;
  /** Application, recruitment or RSVP deadline. */
  deadlineAt: string | null;
  /** Official result of a competition fixture only; null when its public policy hides scores. */
  score: { home: number; away: number } | null;
  recruitment: { positions: string[]; ageGroups: string[]; gender?: V1RecruitmentGender | null; message: string | null; endsAt: string } | null;
  guest: { state: 'OPEN' | 'CLOSED' | 'FILLED'; slots: number; closesAt: string } | null;
  /**
   * `player_card`: the numbers as of sharing (`expiresAt` null). `team_invite`: only `expiresAt` is meaningful, the numbers
   * are placeholders. Null on every other kind.
   */
  extra: { overall: number | null; appearances: number; tier: string | null; expiresAt: string | null } | null;
};

/**
 * A team schedule card read by an active member in that team's own room: the viewer's current answer and whether answering is
 * still open (the schedule is upcoming and its RSVP deadline has not passed). The answer goes to
 * `PUT /teams/:teamId/schedules/:scheduleId/attendance/me`, with `response.version` (0 before the first answer) as `expectedVersion`.
 */
export type V1ChatShareRsvp = {
  teamId: string;
  open: boolean;
  response: { status: V1AttendanceStatus; version: number; waitlistPosition: number | null } | null;
};

export type V1ChatShareViewerCode = 'host' | 'participant' | 'requested' | 'approved' | 'rejected' | 'team_member' | 'team_operator';

/**
 * `ChatShareCardView`: the share card of a message from the list, the POST response and `chat:message`.
 * `live` is null only on the room-level snapshot of a socket/POST payload — such a card is replaced by refetching the
 * room's messages. `route` is always a same-origin path string; a card the viewer cannot see points at the kind's list page.
 */
export type V1ChatShareCard = {
  kind: V1ChatShareKind;
  targetId: string;
  title: string;
  startAt: string | null;
  place: string | null;
  sub: string | null;
  route: string;
  source: 'pick' | 'link';
  sport: { code: string } | null;
  image: { url: string; shape: 'wide' | 'avatar' } | null;
  live: V1ChatShareCardLive | null;
  viewer: { code: V1ChatShareViewerCode } | null;
  /** Only a team schedule card read by an active member in that team's room; null everywhere else. */
  rsvp: V1ChatShareRsvp | null;
};

export type V1ChatMessageSendResult = {
  messageId: string;
  roomId: string;
  senderUserId: string;
  /** Same shape as the message list's `sender`, so a recipient can draw the bubble without reading the room. */
  sender: V1ChatMessage['sender'];
  /** The `X-Client-Message-Id` of the request that sent it; null when the request named none. */
  clientMessageId: string | null;
  messageType?: 'text' | 'image' | 'share' | 'file';
  /** null when a retried send replays a message that has since been hidden or deleted. */
  content: string | null;
  imageUrl?: string | null;
  shareCard?: V1ChatShareCard | null;
  file?: V1ChatFile | null;
  status: string;
  sentAt: string;
};

export type V1ChatRoomMeUpdate = {
  roomId: string;
  pinned: boolean;
  mutedUntil: string | null;
  lastReadMessageId: string | null;
  status: string;
};

export type V1ChatRoomLeaveResult = {
  roomId: string;
  status: string;
  leftAt: string;
};

export type V1Notification = {
  notificationId: string;
  type: string;
  title: string;
  body: string | null;
  target: {
    type: string;
    id: string | null;
    route: string | null;
  };
  status: 'created' | 'read';
  readAt: string | null;
  /** 이 행에 합쳐진 건수. 채팅 알림은 방마다 안 읽은 행 하나에 새 메시지를 합치고, 다른 알림은 1 이다. */
  mergedCount: number;
  createdAt: string;
};

export type V1NotificationsPage = CursorPage<V1Notification> & {
  unreadCount: number;
};

/** `POST /notifications/:id/opened` — 푸시를 눌러 들어온 첫 기록. `type` 은 목록의 `type` 과 같다. */
export type V1NotificationPushOpen = {
  notificationId: string;
  type: string;
  pushOpenedAt: string;
  readAt: string | null;
};

export type V1NotificationPreferences = {
  importantEnabled: boolean;
  activityEnabled: boolean;
  marketingEnabled: boolean;
};

export type V1Profile = {
  userId: string;
  accountStatus: string;
  email: string | null;
  phone?: string | null;
  authProvider: 'email' | 'kakao' | 'naver' | 'apple' | null;
  authProviders?: Array<'email' | 'kakao' | 'naver' | 'apple' | string>;
  hasPassword?: boolean;
  onboardingStatus?: 'not_started' | 'terms_done' | 'social_terms_required' | 'social_profile_required' | 'social_profile_deferred' | 'signup_done' | 'sport_done' | 'level_done' | 'region_done' | 'completed' | 'deferred';
  regionName: string | null;
  sports?: Array<{
    sportId: string;
    sportName: string;
    levelId: string | null;
    levelName: string | null;
    primary: boolean;
    /** [D14] 이 종목에서 주로 서는 자리. null = 미설정(정상 상태). */
    preferredPosition?: string | null;
    /** 부 포지션. 주 없이 부만은 서버가 거부한다. */
    secondaryPreferredPosition?: string | null;
    // [D14] **선택지(positionOptions·positionFormations)는 여기 없다.** 마스터 종목
    // 목록(`V1Sport`)이 준다 — "무엇을 고를 수 있는가"는 마스터, "무엇을 골랐는가"는
    // 프로필이다. 두 곳에 두면 나중에 갈리고, 실제로 프로필에만 뒀을 때 **아직 저장 안 한
    // 종목에는 목록이 없어 포지션 UI 가 안 떴다**(alpha 실측에서 드러났다).
  }>;
  regions?: Array<{
    regionId: string;
    regionName: string;
    primary: boolean;
  }>;
  profile: {
    displayName: string;
    realName: string | null;
    nickname?: string | null;
    profileImageUrl: string | null;
    birthDate?: string | null;
    gender: 'male' | 'female' | null;
    /** 한 줄 소개 (Task 154 P1). 옛 서버 응답엔 없으므로 optional. */
    bio?: string | null;
  };
  reputation: {
    trustState: TrustState;
    mannerScore: number | null;
    activityCount: number;
    reviewCount: number;
  };
  /**
   * 선수 카드가 설 **자리**. 카드 내용은 `/users/:id/public-profile` 이 한 홉 뒤에 준다 --
   * 그 사이 자리를 비워 두면 카드가 도착하며 아래 콘텐츠를 통째로 민다. 옛 서버 응답엔
   * 없으므로 optional 이고, 없으면 예약하지 않는다(지금까지의 동작).
   */
  playerCardSlot?: {
    hidden: boolean;
    shape: 'rect' | 'shield';
  };
  displayName?: string;
  trustState?: TrustState;
};

/**
 * `PATCH /me/profile` 응답. `email`·`phone` 은 저장 뒤 계정에 남은 값이다 — 이메일을 안 보낸 요청은 지금 값이 그대로 오고,
 * 소셜 계정이 지우면 null 이다. 프로필·`/auth/me` 캐시의 계정 값은 이 값으로 맞춘다.
 */
export type V1ProfileUpdateResult = {
  profile: V1Profile['profile'];
  email: string | null;
  phone: string | null;
  updatedAt: string;
};

/**
 * 선수 카드 (Task 155). 산식과 잠금 규칙은 서버가 정하고, 프론트는 **그린다**.
 * 잠긴 능력치는 `value: null` 로 오며, 프론트가 임의로 0 이나 추정값을 채우면 안 된다.
 */
export type V1PlayerCardStat = {
  code: 'SHO' | 'PAS' | 'APP' | 'SKI' | 'MAN' | 'PUN';
  label: string;
  /** 잠겨 있으면 null. */
  value: number | null;
  unlocked: boolean;
  lockedBy:
    | { type: 'appearances'; remaining: number }
    | { type: 'reviews'; remaining: number }
    | { type: 'consent' }
    | null;
};

export type V1PlayerCard = {
  /** 산식 버전. 계수가 바뀌면 올라간다 -- 조용히 바뀌지 않게. */
  formulaVersion: number;
  position: 'FW' | 'MF' | 'DF' | 'GK' | null;
  /** 등번호(표시 전용). 라인업 기록에서 가장 자주 단 번호이며 계산에는 쓰이지 않는다. */
  jerseyNumber: number | null;
  /** 열린 능력치가 하나도 없으면 null. 0 이 아니다. */
  overall: number | null;
  /** 실력이 아니라 **출전 수**로 정해진다. */
  tier: 'bronze' | 'silver' | 'gold' | 'legend' | 'special';
  /** 카드 모양(코스메틱). 후기 10건 업적으로 방패가 열린다. */
  shape: 'rect' | 'shield';
  appearances: number;
  /** 공개 가능한 카드 원본 집계. 비동의 시 null; 구 API의 필드 부재를 0으로 추정하지 않는다. */
  records?: { appearances: number; goals: number; assists: number } | null;
  stats: V1PlayerCardStat[];
  unlockedCount: number;
  nextUnlock: { code: V1PlayerCardStat['code']; reason: NonNullable<V1PlayerCardStat['lockedBy']> } | null;
};

export type V1PublicProfile = {
  userId: string;
  displayName: string;
  nickname: string | null;
  profileImageUrl: string | null;
  /** 한 줄 소개. 비어 있으면 null 이 오고, 프론트는 섹션 자체를 렌더하지 않는다. */
  bio?: string | null;
  /**
   * 소속팀. **명단 공개(`membersVisible`)를 켠 팀만** 내려온다 -- 팀 페이지에서 명단을
   * 가려둔 팀이 개인 프로필로 새어 나가지 않게 서버가 걸러 준다.
   */
  teams?: { id: string; name: string }[];
  /**
   * 가장 최근 공개 가능 출전 한 줄. 기록 목록과 **같은 게이트**를 통과한 것만 온다 --
   * 동의 전이거나 확정 전이면 null.
   */
  recentActivity?: {
    position: string | null;
    jerseyNumber: number | null;
    teamName: string;
    playedAt: string;
  } | null;
  reputation: {
    trustState: TrustState;
    mannerScore: number | null;
    activityCount: number;
    reviewCount: number;
    highlight: V1ReviewHighlight | null;
  };
  /** 선수 카드. 사용자가 카드를 숨겼으면 null 이 오고, 프론트는 섹션을 렌더하지 않는다. */
  playerCard?: V1PlayerCard | null;
  activitySummary: {
    totals: {
      matchCount: number;
      tournamentCount: number;
      teamCount: number;
      reviewCount: number;
    };
    monthly: {
      matchCount: number;
      tournamentCount: number;
      teamJoinCount: number;
      reviewCount: number;
    };
  } | null;
};

export type V1MyActivitySummary = {
  totals: {
    activityCount: number;
    teamCount: number;
    mannerScore: number | null;
  };
  monthly: {
    matchCount: number;
    mannerScore: number | null;
    winRate: number | null;
  };
};

export type V1Settings = {
  account: {
    email: string;
    phone: string | null;
    accountStatus: string;
    providers: string[];
    hasPassword?: boolean;
  };
  profile: {
    displayName: string;
  };
  theme: 'light' | 'dark' | 'system';
  notifications: {
    activityEnabled: boolean;
    matchEnabled: boolean;
    teamEnabled: boolean;
    teamMatchEnabled: boolean;
    chatEnabled: boolean;
    noticeEnabled: boolean;
    marketingEnabled: boolean;
  };
  marketingConsent: V1MarketingConsentState;
  alimtalk: V1AlimtalkSettings;
};

/**
 * 카카오 알림톡 상태(`GET /me/settings`). 알림톡이 꺼져 있으면 `available: false` 와 중립값이다.
 * 안내는 `available` · `maskedPhone` 있음 · `hasPushDevice` 없음이 모두 맞을 때만 보인다.
 */
export type V1AlimtalkSettings = {
  available: boolean;
  /** `010-****-1234`. 인증된 번호가 있을 때만 값이 있다. */
  maskedPhone: string | null;
  /** 웹 푸시 구독이나 앱 기기가 하나라도 있다. */
  hasPushDevice: boolean;
};

/** 광고성 정보 수신 동의. `consentedAt` 이 있을 때만 동의 기록이 있는 것이다. */
export type V1MarketingConsentState = {
  marketingEnabled: boolean;
  consentedAt: string | null;
  source: 'signup' | 'settings' | null;
  nextReconfirmDueAt: string | null;
};

export type V1MarketingConsentUpdate = V1MarketingConsentState & { processedAt: string };

export type V1HomeRecommendation = {
  matchId: string;
  title: string;
  sportName: string;
  regionName: string | null;
  startsAt: string;
  participantCount?: number;
  capacity?: number;
};

export type V1HomeShortcut = {
  key: 'matches' | 'team_matches' | 'teams' | 'my_team';
  enabled: boolean;
  route: string | null;
  disabledReason: string | null;
};

/**
 * 홈 맨 위 "다음 경기" 카드의 경기. 내 팀의 가장 가까운 경기 하나(킥오프 뒤에도 결과 전·3시간 안이면 남는다)이고, 출전 여부는 서버가 판정한다.
 * 시각 있는 경기가 하나도 없을 때만 시각이 아직 정해지지 않은 대회 경기(`scheduledAt` null)가 온다.
 */
export type V1HomeNextGame = {
  gameId: string;
  teamMatchId: string | null;
  competitionKind: 'TOURNAMENT' | 'LEAGUE' | 'FRIENDLY';
  /** 대회면 대회 id, 리그면 리그 id. */
  competitionId: string | null;
  title: string;
  opponentName: string | null;
  /** 킥오프 시각. 대회 경기의 시각이 아직 정해지지 않았으면 null. */
  scheduledAt: string | null;
  placeName: string | null;
  teamId: string;
  teamName: string;
  /** 팀장·매니저. 카드의 주 버튼이 "명단 확인"이 된다. */
  viewerCanManage: boolean;
  viewerParticipating: boolean;
  /** 대회·리그의 계산된 출전 인원. 친선·확정 명단 없는 팀은 null. */
  participantCount: number | null;
};

export type V1HomeTeamActivity = {
  /** 활성 팀이 하나라도 있는지. false 면 다음 경기 자리가 "먼저 해 볼 일" 빈 상태다. */
  hasTeam: boolean;
  nextGame: V1HomeNextGame | null;
  /** 내가 받은 대기 중인 팀 초대(초대함과 같은 조건). 없으면 null. */
  pendingInvitations: { count: number; latestTeamName: string } | null;
  /** 내가 팀장·매니저인 팀들의 대기 가입 신청. `teamId` 는 가장 많이 쌓인 팀. 없으면 null. */
  pendingJoinRequests: { count: number; teamId: string; teamName: string; otherTeamCount: number } | null;
};

export type V1Home = {
  viewer?: {
    authenticated: boolean;
    displayName: string | null;
    onboardingStatus: 'pending' | 'completed' | 'deferred' | null;
  };
  summary?: {
    monthlyMatches: number | null;
    mannerScore: number | null;
    trustState: string;
    pendingLabel: string | null;
  };
  /** null 은 "팀이 없다"가 아니라 서버가 계산하지 못했다는 뜻이다 — 이 영역을 그리지 않는다. */
  teamActivity?: V1HomeTeamActivity | null;
  featuredMatch?: {
    matchId: string;
    title: string;
    reason: string;
    participantCount: number;
    capacity: number;
  } | null;
  shortcuts?: V1HomeShortcut[];
  recommendations?: V1HomeRecommendation[];
  popup?: V1Popup | null;
  notifications?: { unreadCount: number };
  notices?: V1Notice[];
  recommendedMatches?: V1Match[];
  recommendedTeamMatches?: V1TeamMatch[];
  recommendedTeams?: V1Team[];
};

/** GET /admin/search — 커맨드 팔레트 전역 검색 결과 (도메인당 최대 5건) */
export type V1AdminGlobalSearchUserHit = {
  userId: string;
  label: string;
  sublabel: string | null;
  status: string;
};

export type V1AdminGlobalSearchTeamHit = {
  teamId: string;
  label: string;
  status: string;
};

export type V1AdminGlobalSearchTournamentHit = {
  tournamentId: string;
  label: string;
  sublabel: string | null;
  status: V1TournamentStatus;
};

export type V1AdminGlobalSearchLeagueHit = {
  leagueId: string;
  label: string;
  /** 소속 리그 체계 이름. 무소속이면 null */
  sublabel: string | null;
  status: string;
};

export type V1AdminGlobalSearchMatchHit = {
  matchId: string;
  label: string;
  sublabel: string | null;
  status: string;
};

export type V1AdminGlobalSearchTeamMatchHit = {
  teamMatchId: string;
  label: string;
  sublabel: string | null;
  status: string;
};

export type V1AdminGlobalSearchVenueHit = {
  venueId: string;
  label: string;
  sublabel: string | null;
  status: string;
};

export type V1AdminGlobalSearchRentalBookingHit = {
  bookingId: string;
  bookingNo: string;
  label: string;
  sublabel: string | null;
  status: string;
};

export type V1AdminGlobalSearchInquiryHit = {
  inquiryId: string;
  label: string;
  sublabel: string | null;
  status: string;
};

export type V1AdminGlobalSearchResult = {
  users: V1AdminGlobalSearchUserHit[];
  teams: V1AdminGlobalSearchTeamHit[];
  tournaments: V1AdminGlobalSearchTournamentHit[];
  leagues: V1AdminGlobalSearchLeagueHit[];
  matches: V1AdminGlobalSearchMatchHit[];
  teamMatches?: V1AdminGlobalSearchTeamMatchHit[];
  venues?: V1AdminGlobalSearchVenueHit[];
  rentalBookings?: V1AdminGlobalSearchRentalBookingHit[];
  inquiries?: V1AdminGlobalSearchInquiryHit[];
};

/** GET /admin/hub/inbox — 할 일 인박스 (운영자 액션 대기 요약, M3) */
export type V1AdminHubTournamentCount = {
  tournamentId: string;
  title: string;
  count: number;
};

export type V1AdminHubInbox = {
  pendingRegistrations: { total: number; tournaments: V1AdminHubTournamentCount[] };
  resultReviewPending: { total: number; tournaments: V1AdminHubTournamentCount[] };
  pendingInquiries: number;
  tournamentsInProgress: number;
};

export type V1AdminOverview = {
  users: { active: number; suspended: number; blocked: number; withdrawalPending: number };
  matches: { recruiting: number; cancelled: number; completed: number };
  teams: { active: number; suspended: number; archived: number };
  teamMatches: { recruiting: number; matched: number; cancelled: number };
  recentActions: { actionLogId: string; actionType: string; targetType: string; createdAt: string }[];
};

export type V1AdminLog = {
  actionLogId: string;
  adminUserId: string | null;
  actorUserId?: string | null;
  actionType: string;
  targetType: string;
  targetId: string;
  reason: string | null;
  /** 경기 운영 감사(`/admin/operation-audits`·`/admin/game-start-reverts`)에만 실려요. */
  gameName?: string | null;
  beforeState: unknown;
  afterState: unknown;
  createdAt: string;
};

export type V1AdminStatusChangeLog = {
  statusChangeLogId: string;
  targetType: string;
  targetId: string;
  fromStatus: string;
  toStatus: string;
  actorUserId: string | null;
  adminUserId: string | null;
  reason: string | null;
  createdAt: string;
};

export type V1AdminMe = {
  userId: string;
  adminUserId: string;
  adminRole: 'owner' | 'ops' | 'support';
  status: 'active';
  capabilities: string[];
  lastActiveAt: string | null;
  displayName?: string | null;
  email?: string | null;
};

export type V1AdminNoticeStatus = 'draft' | 'published' | 'archived';
export type V1AdminNoticeAudience = 'public' | 'users' | 'admins';
export type V1AdminNoticeCategory = '업데이트' | '안내';

export type V1AdminNoticeRow = {
  noticeId: string;
  audience: V1AdminNoticeAudience;
  category: V1AdminNoticeCategory;
  title: string;
  body: string;
  content: V1RichContentDocument;
  contentVersion: number;
  status: V1AdminNoticeStatus;
  publishedAt: string | null;
  archivedAt: string | null;
  createdAt: string;
  updatedAt: string;
};

export type V1AdminNoticeCreatePayload = {
  audience: V1AdminNoticeAudience;
  category: V1AdminNoticeCategory;
  title: string;
  body?: string;
  content: V1RichContentDocument;
  status: V1AdminNoticeStatus;
};

export type V1AdminNoticeUpdatePayload = V1AdminNoticeCreatePayload;

export type V1AdminNoticeCreateResult = {
  notice: V1AdminNoticeRow;
};

export type V1AdminNoticeUpdateResult = {
  notice: V1AdminNoticeRow;
};

export type V1AdminNoticeDetailResult = {
  notice: V1AdminNoticeRow;
};

export type V1AdminNoticeDeleteResult = {
  noticeId: string;
  deleted: true;
};

export type V1ManagedTermsContext = 'signup' | 'tournament_application' | 'footer';
export type V1ManagedTermsRequirement = 'required' | 'optional' | 'display_only';
export type V1ManagedTermsDocumentStatus = 'draft' | 'published' | 'archived';

export type V1AdminTermsPlacement = {
  placementId: string;
  context: V1ManagedTermsContext;
  requirement: V1ManagedTermsRequirement;
  displayOrder: number;
  isActive: boolean;
};

export type V1AdminTermsDocument = {
  documentId: string;
  version: string;
  title: string;
  subtitle: string | null;
  content: string;
  contentHash: string;
  changeSummary: string | null;
  requiresReconsent: boolean;
  enforcementAt: string | null;
  status: V1ManagedTermsDocumentStatus;
  effectiveAt: string | null;
  publishedAt: string | null;
  archivedAt: string | null;
  supersedesDocumentId: string | null;
  consentEventCount: number;
  createdAt: string;
  updatedAt: string;
};

export type V1AdminTermsPolicy = {
  policyId: string;
  code: string;
  name: string;
  isActive: boolean;
  currentDocumentId: string | null;
  placements: V1AdminTermsPlacement[];
  documents: V1AdminTermsDocument[];
  createdAt: string;
  updatedAt: string;
};

export type V1AdminTermsListResult = {
  items: V1AdminTermsPolicy[];
  summary: { total: number; active: number; draftDocuments: number };
};

export type V1AdminTermsPlacementPayload = Omit<V1AdminTermsPlacement, 'placementId'>;
export type V1AdminTermsVersionPayload = {
  version: string;
  title: string;
  subtitle?: string;
  content: string;
  changeSummary?: string;
  effectiveAt?: string | null;
  requiresReconsent?: boolean;
  enforcementAt?: string | null;
};
export type V1AdminTermsPolicyCreatePayload = V1AdminTermsVersionPayload & {
  code: string;
  name: string;
  placements: V1AdminTermsPlacementPayload[];
};
export type V1AdminTermsPolicyUpdatePayload = {
  name: string;
  isActive: boolean;
  placements: V1AdminTermsPlacementPayload[];
};
export type V1AdminTermsStatusPayload = {
  status: Extract<V1ManagedTermsDocumentStatus, 'published' | 'archived'>;
  reason: string;
};

export type V1CurrentTermsItem = {
  policyId: string;
  code: string;
  documentId: string;
  version: string;
  title: string;
  subtitle: string | null;
  content: string;
  changeSummary: string | null;
  requirement: V1ManagedTermsRequirement;
  /** 가입 화면에만 나오는 광고성 정보 수신 동의 항목(코드 signup_marketing). 기존 회원 재동의에는 나오지 않는다. */
  marketingConsent: boolean;
  displayOrder: number;
  requiresReconsent: boolean;
  enforcementAt: string | null;
  effectiveAt: string | null;
  accepted: boolean;
  requiresAction: boolean;
};

export type V1CurrentTerms = {
  context: V1ManagedTermsContext;
  ready: boolean;
  items: V1CurrentTermsItem[];
  compliance: {
    compliant: boolean;
    pendingRequiredDocumentIds: string[];
    nextRoute: string | null;
  } | null;
};
export type V1CurrentSignupTermsItem = V1CurrentTermsItem;
export type V1CurrentSignupTerms = V1CurrentTerms & { context: 'signup' };

/** 처리방침 변경 안내 한 줄(`GET /terms/privacy-notice` 의 notice.items). icon 은 서버가 정한 그림 이름이다. */
export type V1PrivacyNoticeItem = { icon: string; title: string; body: string };

export type V1PrivacyNotice = {
  documentId: string;
  policyCode: string;
  version: string;
  title: string;
  effectiveAt: string | null;
  changeSummary: string | null;
  items: V1PrivacyNoticeItem[];
};

export type V1PrivacyNoticeStatus = { required: boolean; notice: V1PrivacyNotice | null };

export type V1PrivacyNoticeAcknowledgement = { documentId: string; acknowledgedAt: string };

export type V1AdminPopupStatus = 'draft' | 'published' | 'archived';

export type V1AdminPopupRow = {
  popupId: string;
  audience: V1AdminNoticeAudience;
  title: string;
  body: string;
  content: V1RichContentDocument;
  contentVersion: number;
  targetScreens: V1PopupTargetScreen[];
  targetPaths?: string[];
  linkUrl: string | null;
  linkLabel: string | null;
  status: V1AdminPopupStatus;
  publishedAt: string | null;
  archivedAt: string | null;
  displayStartAt: string | null;
  displayEndAt: string | null;
  createdAt: string;
  updatedAt: string;
};

export type V1AdminPopupCreatePayload = {
  audience: V1AdminNoticeAudience;
  title: string;
  body?: string;
  content: V1RichContentDocument;
  targetScreens: V1PopupTargetScreen[];
  targetPaths: string[];
  linkUrl?: string | null;
  linkLabel?: string | null;
  status: V1AdminPopupStatus;
  displayStartAt?: string | null;
  displayEndAt?: string | null;
};

export type V1AdminPopupUpdatePayload = V1AdminPopupCreatePayload;

export type V1AdminPopupCreateResult = {
  popup: V1AdminPopupRow;
};

export type V1AdminPopupUpdateResult = {
  popup: V1AdminPopupRow;
};

export type V1AdminPopupDetailResult = {
  popup: V1AdminPopupRow;
};

export type V1AdminPopupDeleteResult = {
  popupId: string;
  deleted: true;
};
export type V1AdminInquiryRow = {
  inquiryId: string;
  userId: string | null;
  /** true면 비회원(guest) 문의 — userId가 없고 guestEmail/guestPhone으로만 식별됨 */
  isGuest: boolean;
  requesterName: string | null;
  requesterEmail: string | null;
  guestEmail: string | null;
  guestPhone: string | null;
  category: V1InquiryCategory;
  title: string;
  status: V1InquiryStatus;
  relatedType: V1InquiryRelatedType | null;
  relatedId: string | null;
  /** 신고(`category: 'report'`)에만 실린다 — 그 외 문의에는 서버가 null 을 넣는다. */
  reportReason: V1InquiryReportReason | null;
  replyCount: number;
  createdAt: string;
  updatedAt: string;
  closedAt: string | null;
  /** 비회원 문의 개인정보를 파기한 시각. 값이 있으면 연락처는 비었고 제목·본문·답변은 고정 문구다. */
  purgedAt: string | null;
};

/** GET /admin/guest-inquiries/purge-candidates 한 행 — 개인정보(연락처·제목·본문)는 싣지 않는다. */
export type V1GuestInquiryPurgeCandidate = {
  inquiryId: string;
  category: V1InquiryCategory;
  completedAt: string;
  retentionExpiredAt: string;
};

export type V1GuestInquiryPurgeCandidates = {
  retentionDays: number;
  /** 파기 대상 전체 건수. `items` 는 완료가 오래된 순으로 최대 200건이다. */
  total: number;
  items: V1GuestInquiryPurgeCandidate[];
};

/** POST /admin/guest-inquiries/purge 바디 — `all` 은 서버가 지금 계산한 대상 전체. */
export type V1PurgeGuestInquiriesPayload =
  | { scope: 'all' }
  | { scope: 'selected'; inquiryIds: string[] };

export type V1PurgeGuestInquiriesResult = {
  purgedCount: number;
  /** 고른 id 중 대상 조건을 통과하지 못해(이미 파기·기간 미도래 등) 건너뛴 수. */
  skippedCount: number;
  inquiryIds: string[];
};

export type V1AdminInquiryReply = V1InquiryReply & {
  adminUserId: string | null;
};

/** 신고 대상 팀의 최근 누적 요약 — 문의 상세(`GET /admin/inquiries/:id`)에서 조치 판단 맥락으로 실린다. */
export type V1AdminReportedTeamSummary = {
  teamId: string;
  name: string;
  status: string;
  windowDays: number;
  recentReportCount: number;
  /** 사유별 건수 맵. 건수가 0인 사유는 키 자체가 없다(0으로 채워지지 않음). */
  reasonBreakdown: Partial<Record<V1InquiryReportReason, number>>;
};

/** 신고 누적 팀 랭킹 한 행 (`GET /admin/reports/teams`). 팀이 삭제됐거나 사유가 없을 수 있어 널값을 그대로 노출한다. */
export type V1AdminReportedTeamRow = {
  teamId: string;
  name: string | null;
  status: string | null;
  totalCount: number;
  recentCount: number;
  topReason: V1InquiryReportReason | null;
  lastReportedAt: string | null;
};

/** 후기 신고(`relatedType: 'review'`)의 후기를 쓴 쪽 — 어드민이 작성자 상세로 가는 링크용. 후기가 없어졌으면 문의의 relatedReview 가 null 이다. */
export type V1AdminRelatedReview = {
  reviewId: string;
  reviewerUser: { userId: string; name: string | null };
  reviewerTeam: { teamId: string; name: string } | null;
};

export type V1AdminInquiryDetail = V1AdminInquiryRow & {
  body: string;
  contact: string | null;
  replies: V1AdminInquiryReply[];
  /** 신고(`category: 'report'`) 문의만 채워진다 — 그 외 문의·대상 팀 조회 실패 시 null. 후기 신고에는 대상 팀을 정하지 않아 항상 null 이다. */
  reportedTeam: V1AdminReportedTeamSummary | null;
  relatedReview: V1AdminRelatedReview | null;
};

export type V1AdminInquiryReplyPayload = {
  body: string;
};

export type V1AdminInquiryStatusPayload = {
  status: V1InquiryStatus;
  reason?: string;
};

/** GET /admin/team-matches/pending-application-count — 운영자가 처리할 수 있는 대기 신청 수 */
export type V1AdminTeamMatchPendingApplicationCount = {
  count: number;
};

/** GET /admin/inquiries/pending-count — 미답변(received/reviewing) 문의 건수 */
export type V1AdminInquiryPendingCount = {
  count: number;
};

export type V1AdminUserRow = {
  userId: string;
  nickname: string | null;
  displayName: string | null;
  /** 프로필 실명. 없으면 null — 목록에서 `닉네임 (실명)` 괄호를 만들지 않는다. */
  realName?: string | null;
  email: string | null;
  authProviders: Array<'kakao' | 'naver' | 'email' | 'apple'>;
  gender: 'male' | 'female' | null;
  accountStatus: 'active' | 'suspended' | 'blocked' | 'withdrawal_pending' | 'deleted';
  onboardingStatus: string;
  signupStage?: 'required_complete' | 'onboarding_complete' | 'terms_required' | 'profile_required' | 'profile_deferred';
  deletedAt?: string | null;
  adminAccessStatus?: 'active' | 'suspended' | 'revoked' | null;
  lastLoginAt: string | null;
  createdAt: string;
  hostedMatchCount: number;
  ownedTeamCount: number;
  membershipCount: number;
  teamRoleCounts?: {
    owner: number;
    manager: number;
    member: number;
  };
  adminRole: 'owner' | 'ops' | 'support' | null;
};

export type V1AdminUserDetail = V1AdminUserRow & {
  phone: string | null;
  emailVerifiedAt: string | null;
  phoneVerifiedAt: string | null;
  birthDate: string | null;
  displayRegion: string | null;
  bio: string | null;
  deletedAt: string | null;
  withdrawalRequest: {
    reason: string | null;
    requestedAt: string;
  } | null;
  reputationSummary: {
    trustState: string;
    mannerScore: string | null;
    reviewCount: number;
    calculatedAt: string | null;
  } | null;
  hostedMatches: { matchId: string; title: string; status: string; startAt: string }[];
  ownedTeams: { teamId: string; name: string; status: string; memberCount: number }[];
  teamMemberships?: {
    membershipId: string;
    teamId: string;
    name: string;
    status: string;
    memberCount: number;
    role: 'owner' | 'manager' | 'member';
    joinedAt: string | null;
  }[];
};

export type V1AdminDeleteUserPayload = {
  reason: string;
};

/** `POST /admin/users/:userId/phone/release` — 번호만 계정에서 떼어 낸다. 계정은 남고 휴대폰 인증을 다시 해야 한다. */
export type V1AdminReleaseUserPhonePayload = {
  reason: string;
};

export type V1AdminReleaseUserPhoneResult = {
  userId: string;
  previousStatus: 'confirmed' | 'unverified';
  status: 'released';
  actionLogId: string;
  statusChangeLogId: string;
};

export type V1AdminMatchRow = {
  matchId: string;
  title: string;
  sportName: string;
  sportCode: string;
  hostUserId: string;
  hostName: string | null;
  placeName: string;
  startAt: string;
  status: 'recruiting' | 'closed' | 'cancelled' | 'completed' | 'archived';
  participantCount: number;
  maxParticipants: number;
  createdAt: string;
  /** 공개 화면에서 숨긴 시각. 주최자가 직접 삭제한 매치도 채워진다. */
  hiddenAt: string | null;
};

export type V1AdminMatchDetail = V1AdminMatchRow & {
  description: string | null;
  regionName: string | null;
  deadlineAt: string | null;
  applicationCount: number;
  hiddenBy: 'admin' | 'host' | null;
  /** 어드민이 숨겼을 때만 값이 있다. */
  hiddenReason: string | null;
  hiddenByName: string | null;
  /** 어드민이 숨긴 매치만 다시 공개할 수 있다(주최자 삭제는 불가). */
  canUnhide: boolean;
  /** 시작 전인데 주최자 말고 참가자·신청이 있어 숨기기가 막힌 상태. */
  hideBlocked: boolean;
};

export type V1AdminMatchVisibilityPayload = {
  reason: string;
};

export type V1AdminMatchVisibilityResult = {
  matchId: string;
  hidden: boolean;
  hiddenAt: string | null;
  actionLogId: string;
};

export type V1AdminTeamRow = {
  teamId: string;
  name: string;
  sportId: string;
  sportName: string;
  regionId?: string;
  regionName?: string;
  ownerUserId: string;
  ownerName: string | null;
  memberCount: number;
  managerCount: number;
  status: 'active' | 'suspended' | 'archived';
  createdAt: string;
};

export type V1AdminTeamDetail = V1AdminTeamRow & {
  regionName: string;
  trustScore: {
    trustState: string;
    mannerScore: string | null;
    matchCount: number;
    calculatedAt: string | null;
  } | null;
  recentHostedTeamMatches: { teamMatchId: string; title: string; status: string; startAt: string }[];
  members: {
    membershipId: string;
    userId: string;
    name: string | null;
    nickname: string | null;
    email: string | null;
    phone: string | null;
    role: 'owner' | 'manager' | 'member';
    joinedAt: string | null;
  }[];
};

export type V1AdminTeamMatchRow = {
  teamMatchId: string;
  title: string;
  hostTeamId: string | null;
  hostTeamName: string | null;
  approvedApplicantTeamId: string | null;
  approvedApplicantTeamName: string | null;
  /**
   * 이 팀매치를 담고 있는 리그. 단발 팀매치면 null.
   *
   * 리그는 팀매치와 별개 엔티티가 아니라 **팀매치를 묶는 컨테이너**다
   * (`V1TeamMatch.leagueId`). 서버(`listTeamMatches`)는 이미 이 값을 내려주는데
   * 이 타입에 선언이 없어 화면이 통째로 버리고 있었다.
   */
  league: { leagueId: string; title: string } | null;
  tournament?: { tournamentId: string; title: string } | null;
  sportName: string;
  /** Null for team matches created without a region. */
  region: { regionId: string; name: string } | null;
  platformManaged: boolean;
  pendingApplicationCount: number;
  startAt: string;
  status: 'recruiting' | 'closed' | 'matched' | 'cancelled' | 'completed' | 'archived';
  createdAt: string;
};

export type V1AdminTeamMatchApplicationRow = {
  applicationId: string;
  status: string;
  message: string | null;
  applicantTeamId: string;
  applicantTeamName: string;
  createdAt: string;
};

export type V1AdminTeamMatchDetail = Omit<V1AdminTeamMatchRow, 'pendingApplicationCount' | 'region'> & {
  platformManaged: boolean;
  sportId: string;
  regionId: string;
  minLevelCode: string | null;
  maxLevelCode: string | null;
  version: string;
  description: string | null;
  imageUrl: string | null;
  levelLabel: string | null;
  listImageUrl?: string | null;
  sportCode: string;
  regionName: string | null;
  placeName: string;
  placeAddress: string | null;
  place?: V1PlaceView | null;
  endAt: string | null;
  deadlineAt: string | null;
  approvedApplicantTeamId: string | null;
  approvedApplicantTeamName: string | null;
  createdByUserId: string;
  createdByName: string | null;
  /** 연결된 게임이 있으면 현장 콘솔에서 다룰 수 있는 경기다. 라이브 상태 자체는 여기서 안 준다. */
  hasGame: boolean;
  matchFormat: string | null;
  formatNote: string | null;
  matchStyle: string[];
  genderRule: string | null;
  uniformColor: string | null;
  costNote: string | null;
  applicationCount: number;
  applications: V1AdminTeamMatchApplicationRow[];
};

export type V1AdminTeamMatchRecruitmentPayload = {
  clientCommandId: string;
  sportId: string;
  regionId: string;
  title: string;
  description?: string | null;
  imageUrl?: string | null;
  listImageUrl?: string | null;
  startsAt: string;
  endsAt?: string | null;
  deadlineAt?: string | null;
  manualPlaceName: string;
  addressText?: string | null;
  placeLatitude?: number | null;
  placeLongitude?: number | null;
  placeProvider?: 'kakao' | null;
  placeProviderId?: string | null;
  costNote?: string | null;
  rulesText?: string | null;
  minLevelCode?: string | null;
  maxLevelCode?: string | null;
  genderRule?: string | null;
  matchFormat?: string | null;
  matchStyle?: string[];
  uniformColor?: string | null;
};

export type V1AdminTeamMatchRecruitmentResult = {
  teamMatchId: string;
  status: 'recruiting';
  detailRoute: string;
  replayed: boolean;
};

export type V1AdminTeamMatchApprovalPayload = {
  clientCommandId: string;
};

export type V1AdminTeamMatchApprovalResult = {
  applicationId: string;
  applicantTeamId: string;
  applicationStatus: 'approved';
  teamMatchId: string;
  gameId: string | null;
  teamMatchStatus: 'recruiting' | 'matched';
  approvedCount: 1 | 2;
  homeTeamId: string | null;
  awayTeamId: string | null;
  detailRoute: string;
  replayed: boolean;
};

export type V1AdminTeamMatchRejectionPayload = {
  clientCommandId: string;
  reason: string;
};

export type V1AdminTeamMatchRejectionResult = {
  applicationId: string;
  applicantTeamId: string;
  applicationStatus: 'rejected';
  teamMatchId: string;
  teamMatchStatus: 'recruiting';
  detailRoute: string;
  replayed: boolean;
};

export type V1AdminTeamMatchRecruitmentUpdatePayload = V1AdminTeamMatchRecruitmentPayload & {
  version: string;
};

export type V1AdminTeamMatchRecruitmentUpdateResult = {
  teamMatchId: string;
  status: 'recruiting' | 'closed';
  version: string;
  detailRoute: string;
};

export type V1AdminStatusChangeResult = {
  previousStatus: string;
  status: string;
  actionLogId: string;
  statusChangeLogId: string;
};

/** `POST /admin/teams/:teamId/name` — 보관된 팀만 이름을 바꾼다. */
export type V1AdminTeamRenameResult = {
  teamId: string;
  previousName: string;
  name: string;
  actionLogId: string;
};

export type AdminListFilters = {
  /** 회원 목록 전용. 쉼표로 구분한 복수 선택 (그룹 안 OR, 그룹 사이 AND). */
  signup?: string;
  providers?: string;
  status?: string;
  /** 매치 목록 전용. 서버 DTO 가 public|hidden 만 받는다(생략 = 숨긴 매치 포함 전체). */
  visibility?: string;
  q?: string;
  sportId?: string;
  regionId?: string;
  audience?: string;
  category?: string;
  /** 문의 목록 전용 — `category: 'report'` 일 때만 의미가 있다. */
  reportReason?: string;
  /** 문의 목록 전용 — 신고 누적 팀 랭킹에서 "이 팀 신고만" 딥링크할 때 쓴다. 칩이 없는 필터라 자기 facet은 없다. */
  reportedTeamId?: string;
  targetType?: string;
  /** 감사 로그 기간 필터 (ISO-8601). */
  from?: string;
  to?: string;
  cursor?: string;
  /** 페이지 번호(1부터). cursor 와 함께 보내면 서버가 page 를 우선한다. */
  page?: number;
  limit?: number;
};

export type V1AdminRow = {
  adminUserId: string;
  userId: string;
  nickname: string | null;
  displayName: string | null;
  email: string | null;
  adminRole: 'owner' | 'ops' | 'support';
  status: 'active' | 'revoked' | 'suspended';
  grantedByAdminUserId: string | null;
  grantedAt: string;
  revokedAt: string | null;
};

export type V1AdminGrantResult = V1AdminRow;

export type V1PushFailureSummary = {
  id: string;
  userIdHash: string;
  endpointSuffix: string;
  statusCode: number | null;
  occurredAt: string;
  acknowledgedAt: string | null;
};

// ---------------------------------------------------------------------------
// Admin — SMS / 인증 실패 로그
// ---------------------------------------------------------------------------

/**
 * eventType 은 서버에서 자유 문자열(String 컬럼)로 내려온다 — 프론트는 알고 있는 값만
 * 한국어로 치환하고 모르는 값은 원문 그대로 보여준다(새 이벤트 추가 시 UI 배포 없이도 노출).
 */
export type V1SmsFailureSummary = {
  id: string;
  eventType: string;
  resultCode: string | null;
  phoneMasked: string;
  provider: string | null;
  detail: string | null;
  createdAt: string;
  acknowledgedAt: string | null;
};

export type V1AdminOpsSummary = {
  pushFailures5m: number;
  smsFailures5m: number;
};

/** 모니터링 허브 상단 신호 스트립 — "지금 사람이 봐야 할 것"의 개수 4종. */
export type V1AdminMonitoringSummary = {
  /** 최근 24시간에 활동한 에러 그룹 수(lastSeenAt 기준, 발생 총량 아님). */
  errorsLast24h: number;
  server5xxToday: number;
  recentServer5xx: { start: string; count: number }[];
  server5xxTrend: { hour: string; count: number }[];
  topServer5xxRoutes: { route: string | null; count: number }[];
  lastServerErrorAt: string | null;
  lastClientErrorAt: string | null;
  /** 미확인(acknowledgedAt null) 웹 푸시 실패 누적. */
  pushUnacked: number;
  /** 미확인 SMS·인증 실패 누적. */
  smsUnacked: number;
  /** 오늘(KST 자정 이후) 기록된 관리자 액션 수. */
  auditToday: number;
  /** 로그인 실패 급증(password spray 의심) 감지 요약. */
  loginAnomalies: V1AdminLoginAnomalySummary;
};

export type V1AdminLoginAnomalySummary = {
  /** 최근 24시간에 감지된 건수. */
  last24hCount: number;
  /** 가장 최근 감지 1건. 감지된 적이 없으면 null. */
  latest: {
    /** 감지가 시작된 시각(ISO). */
    startedAt: string;
    /** 마지막으로 다시 감지된 시각(ISO). */
    lastDetectedAt: string;
    /** 마지막 감지 때 집계한 실패 수. */
    failedCount: number;
    /** 마지막 감지 때 서로 다른 계정(이메일) 수. */
    accountCount: number;
    /** 마지막 감지 때 서로 다른 IP 수. */
    ipCount: number;
    /** 아직 감지 중(마지막 감지 후 30분 이내)이라 모든 이메일 로그인에 추가 인증을 요구하는지. */
    active: boolean;
  } | null;
};

// ---------------------------------------------------------------------------
// Admin — 에러 로그 뷰어
// ---------------------------------------------------------------------------

/** source 는 서버(server) / 클라이언트(client) 두 값만 존재한다. */
export type V1AdminErrorLogSource = 'server' | 'client';

/** level 은 error / warn 두 값만 존재한다. */
export type V1AdminErrorLogLevel = 'error' | 'warn';

export type V1AdminErrorLogListItem = {
  id: string;
  source: V1AdminErrorLogSource;
  level: V1AdminErrorLogLevel;
  statusCode: number | null;
  errorCode: string | null;
  method: string | null;
  route: string | null;
  message: string;
  occurrenceCount: number;
  releaseSha: string | null;
  latestReleaseSha: string | null;
  newInCurrentRelease: boolean;
  firstSeenAt: string;
  lastSeenAt: string;
};

export type V1AdminErrorLogDetail = V1AdminErrorLogListItem & {
  requestSamples: { id: string; at: string }[];
  stack: string | null;
  requestBody: unknown;
  requestHeaders: unknown;
  responseBody: unknown;
  context: unknown;
  userId: string | null;
  userAgent: string | null;
};

export type V1AdminErrorLogsPage = {
  items: V1AdminErrorLogListItem[];
  pageInfo: PageInfo;
};

export type V1AdminErrorLogFilters = {
  source?: V1AdminErrorLogSource;
  statusCode?: number;
  level?: V1AdminErrorLogLevel;
  from?: string;
  to?: string;
  q?: string;
  cursor?: string;
  page?: number;
  limit?: number;
};

// ---------------------------------------------------------------------------
// Admin — game operation flags (PUBLIC_LIVE / DIRECTOR_OFFICIALIZE admin toggle)
// ---------------------------------------------------------------------------

export type V1GameOperationFlagKey = 'PUBLIC_LIVE' | 'DIRECTOR_OFFICIALIZE';

export type V1GameOperationFlagValue = 'off' | 'on';

export type V1GameOperationFlag = {
  key: V1GameOperationFlagKey;
  value: V1GameOperationFlagValue;
  version: number;
  ownerActor: string;
  updatedByUserId: string | null;
  rollbackValue: string | null;
  updatedAt: string;
};

/**
 * 게이트 번들 없이 켜고 끄는 간소 경로가 열려 있는지 — `v1_game_operation_gate_settings` 싱글턴
 * 행을 그대로 반영한다(더는 환경변수가 아니라 CAS 가능한 DB 값). `version`은 켜기/끄기 mutation의
 * `expectedVersion`으로 그대로 되돌려 보내야 한다(CAS 충돌 시 VERSION_CONFLICT).
 */
export type V1SimplifiedOperationFlagGateStatus = {
  enabled: boolean;
  version: number;
  updatedByUserId: string | null;
  updatedAt: string;
};

export type V1SimplifiedOperationFlagTogglePayload = {
  expectedVersion: number;
  value: V1GameOperationFlagValue;
  reason: string;
};

/** 간소 전환 모드 스위치 자체를 켜고 끌 때 보내는 payload — PATCH /simplified-gate. */
export type V1SetSimplifiedOperationFlagGatePayload = {
  expectedVersion: number;
  enabled: boolean;
  reason: string;
};

// ---------------------------------------------------------------------------
// Admin — push campaign audience terms
// ---------------------------------------------------------------------------

/** user = 한 명, broadcast = 전체 회원, competition = 대회·리그 참가 확정 팀의 팀원 */
export type V1AdminPushSendTarget = 'user' | 'broadcast' | 'competition';

/** 성별 조건 — 고르면 그 성별과 성별 미입력 회원이 받는다. 안 고르면 구분 없이 모두. */
export type V1AdminPushGender = 'male' | 'female';

// ---------------------------------------------------------------------------
// Upload
// ---------------------------------------------------------------------------

/**
 * POST /api/v1/uploads — 이미지 업로드
 *  - Content-Type : multipart/form-data
 *  - 필드 이름    : 'files' (최대 5개, 개당 5 MB, jpeg/png/webp)
 *  - 응답 형식   : ApiEnvelope<V1UploadImagesResult>  즉, `data: { urls: string[] }`
 *                  urls 값은 루트-상대 경로(/uploads/…)이며 웹 앱이 next.config rewrite로 프록시합니다.
 */
export type V1UploadImagesResult = {
  urls: string[];
};

// ---------------------------------------------------------------------------
// Tournament
// ---------------------------------------------------------------------------

export type V1TournamentStatus =
  | 'draft'
  | 'open'
  | 'closed'
  | 'in_progress'
  | 'completed'
  | 'cancelled';

export type V1TournamentFormat = 'league' | 'knockout' | 'group_knockout' | 'league_knockouts';

/**
 * 대회 종류 — **`V1TournamentFormat` 과 다른 질문에 답한다.**
 *
 * ```
 * format  어떤 방식으로 치르나   league | knockout | group_knockout
 * kind    무엇인가              regular_tournament | regular_league
 * ```
 * 둘은 독립이다: `format: 'league'` 이면서 `kind: 'regular_tournament'` 인 행이 실제로
 * 있다(리그 방식으로 치르는 대회 — alpha 실측 7건). **종류를 가릴 땐 반드시 `kind` 를
 * 쓴다** — `format` 으로 가르면 그 7건이 신청·참가등록을 잃는다.
 *
 * ## ⚠️ 비교 방향 — 리그 판별은 반드시 `=== 'regular_league'`
 * 이 필드는 3상태다(`regular_league` / `regular_tournament` / `null`). 그래서 비교를
 * 어느 쪽으로 쓰느냐로 결과가 갈린다:
 * ```
 * ✅ kind === 'regular_league'      리그.  null·regular_tournament 는 대회로 떨어진다 (사실과 일치)
 * ❌ kind !== 'regular_tournament'  리그.  null 이 리그가 된다 → 옛 대회가 리그로 그려진다
 * ```
 * 둘 다 "리그를 판별한다"로 읽히는데 **결과가 반대다.** 그리고 후자는 null 행이 없으면
 * 테스트로도 안 걸린다 — 현재 alpha 에 null 이 0건이라 더더욱 조용히 지나간다.
 */
export type V1CompetitionKind = 'regular_tournament' | 'regular_league';
export type V1TournamentGenderCategory = 'mixed' | 'male' | 'female';

export type V1PublicTournamentStatus = Extract<
  V1TournamentStatus,
  'open' | 'closed' | 'in_progress' | 'completed'
>;

export type V1TournamentRegistrationStatus =
  | 'draft'
  | 'submitted'
  | 'awaiting_payment'
  | 'payment_checking'
  | 'paid'
  | 'confirmed'
  | 'waitlisted'
  | 'cancel_requested'
  | 'cancelled';

/** 어드민이 취소 처리한 결과 — 팀의 취소 요청을 받아 줬는지(approved), 운영자가 신청을 물렸는지(rejected). */
export type V1RegistrationCancelOutcome = 'approved' | 'rejected';

export type V1TournamentParticipantStatus = Extract<
  V1TournamentRegistrationStatus,
  'confirmed' | 'waitlisted'
>;

export type V1TournamentPaymentMethod = 'pg' | 'bank_transfer';

export type V1TournamentPaymentStatus =
  | 'ready'
  | 'paid'
  | 'failed'
  | 'cancelled'
  | 'refunded';

export type V1PlayerEligibilityStatus = 'non_pro' | 'pro' | 'needs_review';

/**
 * 운영진이 선출 여부를 **무엇으로** 확인했는가(MD-QA #192). Teameet 은 JoinKFA 에 요청을 보내지 않는다 —
 * `joinkfa` 는 사람이 JoinKFA 화면을 직접 보고 확인했다는 기록이다.
 */
export type V1PlayerEligibilityMethod = 'joinkfa' | 'certificate' | 'self_presented' | 'self_declared' | 'other';

export type V1TournamentGroupPhase = 'group' | 'round128' | 'round64' | 'round32' | 'round16' | 'round12' | 'quarter' | 'semi' | 'final' | 'third_place' | 'fifth_place';

export type V1AnnouncementAudience =
  | 'public'
  | 'all_registered'
  | 'confirmed_only'
  | 'waitlist';

export type V1AnnouncementCategory =
  | 'general'
  | 'venue'
  | 'sponsor'
  | 'media'
  | 'results'
  | 'review';

/** 대회·리그의 지역. `regionId` 가 없으면 서버가 장소 주소에서 읽는다. 지역표에 없는 시·군·구는 null. */
export type V1CompetitionRegion = {
  code: string;
  sidoName: string;
  sigunguName: string | null;
};

/** Serialized by TournamentsReadService.serializeCard — list view */
export type V1TournamentListItem = {
  sixTeamMode?: boolean;
  id: string;
  sportId: string;
  /** Enriched sport object — code + name; sportId retained for back-compat */
  sport: { code: string; name: string };
  title: string;
  status: V1TournamentStatus;
  /** 어떤 방식으로 치르나. **종류 판별자가 아니다** — 종류는 `kind`. */
  format: V1TournamentFormat;
  stagePlan?: StagePlan | null;
  stagePlanRevision?: number;
  isStaged?: boolean;
  /** 단발 대회 / 정규 리그 시즌. null 은 아직 채워지지 않은 행이다(R5에서 NOT NULL). */
  kind: V1CompetitionKind | null;
  registrationDeadlineAt: string | null;
  scheduledAt: string | null;
  scheduledEndAt: string | null;
  venue: string | null;
  region?: V1CompetitionRegion | null;
  coverImageUrl: string | null;
  listImageUrl?: string | null;
  /**
   * **정규 대회의 참가팀 정원.** 리그는 별도 maxTeams를 쓰므로 서버가 생략한다.
   *
   * 거울 행은 `v1_tournaments` 에 살고 `team_count` 가 `@default(8)` 이라, 그대로 내보내면
   * 리그 카드에 **"8팀"** 이 뜬다(실제 참가는 2팀). 그래서 `optional` 이고, **리그 카드는
   * 참가 팀 수로 `confirmedCount` 를 쓴다.**
   *
   * `0` 으로 채우지 않는 이유: `0` 은 "정원이 0 인 대회" 로 읽힌다. 없는 것은 부재로 둔다.
   */
  teamCount?: number;
  /** 정규 리그에만 내려오는 참가팀 정원. null이면 무제한이다. */
  maxTeams?: number | null;
  /** 리그 시즌에만 있다. 단발 리그는 셋 다 `null`(시리즈 없음) — 없는 것과 다르다. */
  tier?: number | null;
  seasonNo?: number | null;
  seriesId?: string | null;
  genderCategory: V1TournamentGenderCategory | null;
  entryFee: number;
  /** 리그가 아니면 항상 true. 리그는 운영자가 참가비를 확정했을 때만 true — false 면 참가비를 그리지 않는다. */
  entryFeeConfigured: boolean;
  prizePool: number | null;
  prizeSummary: string | null;
  prizeBreakdown: string | null;
  promoHomeEnabled: boolean;
  promoHomeTitle: string | null;
  promoHomeSubtitle: string | null;
  promoHomeImageUrl: string | null;
  promoHomeBadgeText: string | null;
  promoHomeDateText: string | null;
  promoHomeTeamsText: string | null;
  promoHomeLocationText: string | null;
  promoHomePrizeText: string | null;
  promoHomePriority: number;
  promoListEnabled: boolean;
  promoListTitle: string | null;
  promoListSubtitle: string | null;
  promoListImageUrl: string | null;
  promoListBadgeText: string | null;
  promoListDateText: string | null;
  promoListTeamsText: string | null;
  promoListLocationText: string | null;
  promoListPrizeText: string | null;
  promoListPriority: number;
  campaignSlug: string | null;
  confirmedCount: number;
  pendingPaymentCount: number;
  /** 서버가 이 줄을 담은 상태 묶음. 공개 목록에만 있고, 다섯 상태가 아니면 null. */
  stage?: 'preparing' | 'recruiting' | 'recruit_closed' | 'ongoing' | 'completed' | null;
  /** 진행 중인 줄에만: 지금 하는 경기, 없으면 가장 가까운 다음 경기. `label` 은 「2주차」·「8강」. */
  nextMatch?: { startAt: string; live: boolean; label: string } | null;
  /** 종료된 줄에만: 우승팀 이름(정해졌을 때). */
  championName?: string | null;
  createdAt: string;
  updatedAt: string;
};

/** `GET /tournaments/match-day` — 목록 위 「오늘 경기」 칸. */
export type V1CompetitionDayMatch = {
  id: string;
  competition: { id: string; title: string; kind: 'tournament' | 'league' };
  startAt: string;
  state: 'live' | 'scheduled' | 'ended';
  home: { name: string; logoUrl: string | null };
  away: { name: string; logoUrl: string | null };
  /** 공개할 수 있는 점수가 있을 때만. */
  score: { home: number; away: number; penalties: { home: number; away: number } | null } | null;
  placeName: string | null;
};
export type V1CompetitionMatchDay = {
  /** KST 날짜. 오늘도 앞으로도 경기가 없으면 null. */
  date: string | null;
  isToday: boolean;
  matches: V1CompetitionDayMatch[];
};

/**
 * 정규 대회의 동점 순서 기준. 서버 `CompetitionConfig['tieBreak']['order']` 와 같은 값이다.
 * 승점은 언제나 첫 칸, 추첨은 언제나 마지막 칸이고 가운데 네 기준만 순서를 바꿀 수 있다.
 */
export type V1TournamentTieBreakCriterion =
  | 'points'
  | 'head_to_head'
  | 'goal_difference'
  | 'goals_for'
  | 'fewest_goals_against'
  | 'fair_play'
  | 'seeded_draw';
export type V1TournamentTieBreakOrder = V1TournamentTieBreakCriterion[];

/** 6강 결승 직행팀을 고르는 비교 기준. 운영자 선택은 언제나 마지막이라 배열에 담지 않는다. */
export type V1SixTeamCriterion = 'goals_for' | 'goal_difference' | 'fewest_goals_against';

/** 단계별 동점 순서 한 줄. order=null 은 대회 설정을 따른다는 뜻이다. */
export type V1StageTieBreakItem = {
  stageKey: string;
  stageName: string;
  /** false 면 토너먼트 편성만 있는 단계라 동점 순서가 없다. */
  ranked: boolean;
  order: V1TournamentTieBreakOrder | null;
  resolvedOrder: V1TournamentTieBreakOrder;
  lockedReason: string | null;
};
export type V1StageTieBreakView = {
  tournamentOrder: V1TournamentTieBreakOrder;
  stages: V1StageTieBreakItem[];
};

/** 전광판(전체 화면 보기)에서 관전자에게 허용할 표시 항목. 생략된 키는 허용(`true`), null·미설정은 모두 허용이다. */
export type V1ScoreboardDisplayOptions = {
  standing?: boolean;
  fouls?: boolean;
  cards?: boolean;
  scorers?: boolean;
  clock?: boolean;
};

/** Serialized by TournamentsAdminService.serialize — admin view (includes bank / player range) */
export type V1Tournament = {
  sixTeamMode?: boolean;
  sixTeamBracket?: V1SixTeamBracket | null;
  /** 관리자 상세 응답. 실제 시작·기록·결과가 없어 대회 시작을 되돌릴 수 있는가. */
  canRevertStart?: boolean;
  /** 관리자 상세 응답: null이면 형식 변경 가능. */
  formatChangeBlockedReason?: string | null;
  /** 관리자 상세 응답: null이면 종목 변경 가능. */
  sportChangeBlockedReason?: string | null;
  /** 지금 쓰는 동점 순서(항상 7칸). 안 고른 대회는 기본 순서다. */
  tieBreakOrder: V1TournamentTieBreakOrder;
  /** 관리자 상세 응답: null이면 동점 순서 변경 가능, 이 순서를 상속한 단계에 확정 결과가 있으면 한국어 사유. */
  tieBreakOrderBlockedReason?: string | null;
  /** 6강 결승 직행팀 비교 순서(항상 3칸). 안 고른 대회는 기본 순서다. */
  sixTeamDirectFinalOrder?: V1SixTeamCriterion[];
  sixTeamDirectFinalOrderBlockedReason?: string | null;
  /** 단계형 대회에만 온다. */
  stageTieBreak?: V1StageTieBreakView;
  id: string;
  sportId: string;
  title: string;
  /** 관리자 응답에만 온다 — false 면 일반 사용자 화면(목록·검색·상세·기록)에서 숨겨져 있다. */
  isPublic?: boolean;
  status: V1TournamentStatus;
  /** 대회 종류. `format` 으로 결선 가능 여부를 추론하지 않는다. */
  kind?: V1CompetitionKind | null;
  format: V1TournamentFormat;
  stagePlan?: StagePlan | null;
  stagePlanRevision?: number;
  isStaged?: boolean;
  registrationDeadlineAt: string | null;
  /** 명단(선수단) 제출 마감일 — 지나면 신청 팀의 명단 추가/삭제/수정이 차단된다(팀별 예외 부여 가능) */
  rosterDeadlineAt: string | null;
  /**
   * 즉시 공개한 시각. **이 값 단독으로 공개 여부를 판단하지 말 것** — 예약 공개는 조회
   * 시점에 판정하므로 예약 시각이 지나도 여기는 null 로 남는다. 판정은
   * `lib/bracket-visibility.ts`의 `isBracketPublished()` 를 쓴다.
   */
  bracketPublishedAt: string | null;
  /** 공개 예약 시각. 아직 공개 전일 때만 내려오며(공개 후 null), "N에 공개 예정" 안내에 쓴다. */
  bracketPublishScheduledAt: string | null;
  scheduledAt: string | null;
  scheduledEndAt: string | null;
  venue: string | null;
  /** 대회 상세 장소 아래에 노출하는 관리자 입력 주차 안내. null이면 서브 텍스트를 숨긴다. */
  parkingInfo?: string | null;
  /** venue를 카카오 로컬 API로 지오코딩한 좌표. 키 미설정/검색 실패 시 null(지도 임베드는 스킵, 네이버 지도 검색 링크로 폴백). */
  latitude: number | null;
  longitude: number | null;
  venueAddress?: string | null;
  venueProvider?: 'kakao' | null;
  venueProviderId?: string | null;
  coverImageUrl: string | null;
  listImageUrl?: string | null;
  showDetailImage?: boolean;
  teamCount: number;
  minPlayers: number;
  /** null = 팀당 선수 인원 제한 없음(리그). 참가팀 정원(maxTeams)과 별개다. */
  maxPlayers: number | null;
  /**
   * 위 minPlayers/maxPlayers("등록" 로스터 크기, 성별 쿼터가 묶이는 값)와는 완전히 다른
   * 값 — "출전 인원"(경기장에 서는 라인업 상한, GK 포함). `GET /admin/tournaments/:id`
   * 응답에만 채워진다(목록/생성 응답은 null/[]) — 조인이 필요해서 상세 화면에서만 계산한다.
   */
  competitionConfigVersionId: string | null;
  lineupMaxPlayers: number | null;
  lineupMinPlayers: number | null;
  /** 이 대회 종목에서 선택 가능한 출전 인원 후보(오름차순). 카탈로그가 없는 종목이면 []. */
  lineupSizeOptions: number[];
  /**
   * "교체 방식/횟수" — 위 lineupMaxPlayers/lineupMinPlayers와 같은
   * V1CompetitionConfigVersion.lineup에 함께 저장되지만 다른 관심사(경기 중 후보→주전
   * 교체를 몇 번까지 허용할지)다. pin된 값이 없으면(미지원 종목/레거시 대회) 둘 다 null.
   */
  substitutionMode: V1SubstitutionMode | null;
  /** substitutionMode가 'rolling'이면 항상 null(무제한). */
  maxSubstitutions: number | null;
  maxSubstitutionWindows?: number | null;
  halftimeSubstitutionFree?: boolean;
  /** 단계마다 따로 정한 교체 규칙. `null` 인 단계는 위 공통 값을 따른다. */
  substitutionStageRules?: Record<V1SubstitutionStage, V1SubstitutionRule | null>;
  sportCode?: string | null;
  /** 선택 가능한 교체 방식 — 종목·pin 여부와 무관하게 항상 ['limited','rolling'] 두 값
   *  (TournamentsAdminService#loadLineupInfo). 출전 인원 후보와 달리 빈 배열이 되지 않는다. */
  substitutionModeOptions: V1SubstitutionMode[];
  genderCategory: V1TournamentGenderCategory | null;
  genderMinMale: number | null;
  genderMaxMale: number | null;
  genderMinFemale: number | null;
  genderMaxFemale: number | null;
  /** 리그(format==='league') 대회에서 각 팀이 보장받아야 할 최소 경기 수. null이면 검증하지 않는다. */
  minMatchesPerTeam: number | null;
  entryFee: number;
  prizePool: number | null;
  prizeSummary: string | null;
  finalRankingLimit?: number | null;
  prizeBreakdown: string | null;
  promoHomeEnabled: boolean;
  promoHomeTitle: string | null;
  promoHomeSubtitle: string | null;
  promoHomeImageUrl: string | null;
  promoHomeBadgeText: string | null;
  promoHomeDateText: string | null;
  promoHomeTeamsText: string | null;
  promoHomeLocationText: string | null;
  promoHomePrizeText: string | null;
  promoHomePriority: number;
  promoListEnabled: boolean;
  promoListTitle: string | null;
  promoListSubtitle: string | null;
  promoListImageUrl: string | null;
  promoListBadgeText: string | null;
  promoListDateText: string | null;
  promoListTeamsText: string | null;
  promoListLocationText: string | null;
  promoListPrizeText: string | null;
  promoListPriority: number;
  bankName: string | null;
  bankAccount: string | null;
  bankHolder: string | null;
  /** 경고 누적 출전정지 기준(장). null = 이 대회에는 카드 정지 규정 미적용. */
  yellowAccumulationLimit: number | null;
  /** 퇴장 1장당 출전정지 경기 수. null = 미적용. */
  redCardSuspensionMatches: number | null;
  /** 팀 파울 경고 기준(개). null = 기본값(5개). 구버전 응답에는 없다. */
  teamFoulThreshold?: number | null;
  /** 진행 중인 경기의 팀 파울을 관전 화면에 보여줄지. 구버전 응답에는 없다(없으면 켜짐으로 본다). */
  showTeamFouls?: boolean;
  /** 전광판(전체 화면 보기)에서 관전자에게 허용할 표시 항목. null·생략은 모두 허용(기본값)이다. */
  scoreboardDisplayOptions?: V1ScoreboardDisplayOptions | null;
  rulesText: string | null;
  refundPolicyText: string | null;
  registrationCount: number;
  operationCounts?: {
    registrations: number;
    fixtures: number;
    announcements: number;
  };
  createdAt: string;
  updatedAt: string;
};

/**
 * 참가팀 공개 정책 통일(fix/v1-publish) — teamId/teamName/teamLogoUrl은 대회가
 * 모집 중(status==='open')이고 조회자가 운영자·스태프가 아니면 전부 null이다
 * (registrationId는 재식별 경로가 없으므로 항상 남는다 — React key 등에 안전하게
 * 쓸 수 있다). "미배정"과는 다른 상태다: 미배정 슬롯은 이 타입 자체가 아예 없거나
 * (groupTeams는 등록된 팀만 배열에 담김) V1TournamentFixture의 homeTeamName처럼
 * 'TBD' 같은 별도 문자열로 구분된다.
 */
export type V1TournamentGroupTeam = {
  /** Stored BYE slot destination, independent of team assignment and display text. */
  byeTarget?: { fixtureId: string; side: 'HOME' | 'AWAY' } | null;
  /** Saved BYE label shared with its linked quarter-final. */
  displayLabel?: string | null;
  /** 명시적으로 지정된 12강 부전승. 미배정 상대와 구분한다. */
  isBye?: boolean;
  id: string;
  registrationId: string | null;
  teamId: string | null;
  teamName: string | null;
  teamLogoUrl: string | null;
  sortOrder: number;
};

export type V1TournamentStanding = {
  registrationId: string;
  teamId: string | null;
  teamName: string | null;
  teamLogoUrl: string | null;
  position: number;
  points: number;
  wins: number;
  draws: number;
  losses: number;
  goalsFor: number;
  goalsAgainst: number;
  recalculatedAt: string | null;
  /** 끝까지 안 갈린 동률 묶음이면 그 묶음의 최고 순위(공동 n위), 아니면 null. */
  sharedRank: number | null;
};

/** 조별리그가 끝난 조의 결선 진출 팀. 동률로 자리가 안 정해졌으면 `undecided`. */
export type V1TournamentGroupQualification = {
  /** Stable destination palette index, supplied by the server. */
  colorIndex?: number;
  advancingRegistrationIds: string[];
  undecided: boolean;
};

export type V1TournamentBracketTrack = string;

export type V1TournamentGroup = {
  stageKey?: string | null;
  poolKey?: string | null;
  id: string;
  name: string;
  phase: string;
  sortOrder: number;
  advanceCount: number | null;
  groupTeams: V1TournamentGroupTeam[];
  standings: V1TournamentStanding[];
  qualification: V1TournamentGroupQualification | null;
  /** Older serialized groups may omit this; omission has the same meaning as overall. */
  bracketTrack?: V1TournamentBracketTrack;
  /** Stable color available even before preliminary qualification is resolved. */
  bracketColorIndex?: number;
  qualificationByTrack?: Record<string, V1TournamentGroupQualification | null>;
};

/** 경기 득점자 — 명단에 있으면 playerId, 비회원/대타는 playerId=null + playerName만 */
export type V1TournamentFixtureGoal = {
  id: string;
  team: 'home' | 'away';
  playerId: string | null;
  playerName: string;
  /**
   * 대회 전체에서 안정적인 득점자 신원(계정 userId) — playerId는 경기마다 새로 생기는
   * 값이라 대회 단위 합산 키로 못 쓴다. 명단에 없는 비회원/대타 득점자이거나 레거시
   * 폴백 결과일 때는 null. 어드민 대진 응답(V1AdminBracketResult)에서만 채워진다.
   */
  playerUserId: string | null;
  /** 득점자 계정 실명 — 어드민 대진 응답을 대회 운영진이 볼 때만 온다. 그 밖에는 키 자체가 없다. */
  playerRealName?: string;
  minute: number | null;
  ownGoal?: boolean;
};

export type V1TournamentFixtureResult = {
  homeScore: number;
  awayScore: number;
  hasPenalty: boolean;
  homePenaltyScore: number | null;
  awayPenaltyScore: number | null;
  note: string | null;
  recordedAt: string;
  goals: V1TournamentFixtureGoal[];
};

/** 경기 하이라이트/중계 영상 — 경기당 여러 개 */
export type V1TournamentFixtureVideo = {
  id: string;
  title: string | null;
  url: string;
};

/**
 * 참가팀 공개 정책 통일(fix/v1-publish) — homeTeamName/awayTeamName은 세 가지 값을
 * 가진다: 슬롯에 팀이 아직 배정 안 됨('TBD', 기존과 동일), 배정은 됐지만 모집 중이라
 * 가려짐(null — homeRegistrationId는 non-null인데 이름만 없는 상태로 구분), 그 외
 * 실명. `null`과 'TBD'를 반드시 구분해서 표시할 것 — 둘 다 "미정"으로 뭉치면 "이미
 * 배정됐지만 비공개"와 "아직 배정 안 됨"을 사용자가 구분할 수 없다.
 */
export type V1BracketSource = { fixtureId: string; outcome: 'WINNER' | 'LOSER'; side: 'HOME' | 'AWAY' };

export type V1TournamentFixture = {
  displayTitle?: string | null;
  fieldId?: string | null;
  bracketSources?: V1BracketSource[];
  id: string;
  groupId: string | null;
  round: string;
  fixtureNumber: number;
  legNumber: number;
  scheduledAt: string | null;
  venue: string | null;
  place?: V1PlaceView | null;
  /**
   * 원본 `V1TournamentFixture.status` 컬럼. DB enum 은
   * `scheduled | in_progress | completed | cancelled` 네 값이지만, **실제로 기록되는
   * 값은 `scheduled`(생성 시)와 `completed`(결과 확정 시) 둘뿐이다** — 서버 어디에서도
   * `in_progress`/`cancelled` 를 이 컬럼에 쓰지 않는다. 따라서 **라이브 판정에 쓰면
   * 안 된다**(경기가 뛰는 중에도 `scheduled` 로 남는다). 그 용도는 아래 `liveStatus` 다.
   * 어드민 화면이 이 원본 어휘에 의존하므로 타입은 넓게 유지한다.
   */
  status: string;
  /** 경기 행(TeamMatch)의 마지막 갱신 시각. 공개 대회 상세 응답에 실린다 — 사이트맵은 결과 확정 시각이 없을 때 이 값을 lastmod 로 쓴다. */
  updatedAt?: string;
  /**
   * `V1Game.state` 우선으로 파생한 공개 진행 상태. 서버의
   * `publicFixtureStatus()`(`PublicFixtureStatus`) 반환 타입과 1:1 대응하며, 공개 일정
   * API(`/tournaments/:id/schedule`)가 쓰는 것과 같은 어휘·같은 판정 함수다. 값이
   * 고정 집합이라 유니온으로 좁혀 게이트 오타를 타입에서 잡는다.
   */
  liveStatus: 'scheduled' | 'live' | 'ended' | 'cancelled';
  homeRegistrationId: string | null;
  homeTeamId: string | null;
  homeTeamName: string | null;
  homeTeamLogoUrl: string | null;
  awayRegistrationId: string | null;
  awayTeamId: string | null;
  awayTeamName: string | null;
  awayTeamLogoUrl: string | null;
  /** Custom placeholder or automatic slot label for a side with no team; null once assigned. */
  homeSlotLabel: string | null;
  awaySlotLabel: string | null;
  result: V1TournamentFixtureResult | null;
  videos: V1TournamentFixtureVideo[];
};

export type V1TournamentAnnouncement = {
  id: string;
  title: string;
  body: string;
  category: V1AnnouncementCategory;
  audience: string;
  publishedAt: string;
  createdAt: string;
};

export type V1TournamentSponsor = {
  id: string;
  name: string;
  description: string | null;
  logoUrl: string | null;
  websiteUrl: string | null;
  instagramUrl: string | null;
  benefitText: string | null;
  boothText: string | null;
  eventTitle: string | null;
  eventDescription: string | null;
  eventResultText: string | null;
  sortOrder: number;
};

/**
 * 공개 명단의 한 줄 — **등번호와 이름(닉네임)뿐이다.**
 *
 * 정본 §3: "명단 공개는 등번호·이름". 실명·생년월일·성별·자격판정은 자격 가드에만 쓰는
 * 값이라 이 응답에 **없다**(서버가 공개 전용으로 따로 직렬화한다).
 */
export type V1PublicRosterPlayer = {
  id: string;
  /** 없으면 `null` — 화면은 `—` 로 그린다. */
  jerseyNumber: number | null;
  /** 탈퇴·프로필 삭제로 못 찾으면 `null` — 화면이 자리표시자를 그린다(실명 폴백 금지). */
  nickname: string | null;
};

export type V1TournamentParticipantTeam = {
  registrationId: string;
  teamId: string;
  teamName: string;
  teamLogoUrl: string | null;
  teamRegionName: string | null;
  status: V1TournamentParticipantStatus;
  confirmedAt: string | null;
  /**
   * 그 팀의 공개 명단. 팀 식별정보와 **같은 게이트**를 타므로, 모집 중이라 팀이 감춰지면
   * 이 배열도 함께 사라진다(`participantTeams` 자체가 비어 나온다).
   * 아직 명단을 안 낸 팀은 빈 배열이다 — alpha 실측(2026-09-06)에 그런 팀이 실재한다.
   */
  players: V1PublicRosterPlayer[];
};

/** Serialized by TournamentsReadService.get — full public detail */
export type V1SixTeamBracket = { rounds: [string, string, string, string, string]; bye: string | null;
  swapSemi?: boolean; swapFinal?: boolean;
  manual: boolean; winners: Record<string, string>; needsReview: boolean };
export type V1TournamentDetail = {
  stageProgress?: Array<{ poolKey: string; assigned: boolean; stale: boolean; complete: boolean; sixTeamBracket?: V1SixTeamBracket }>;
  /** 이어진 이전 시즌(독립 리그의 지난 시즌, 전환한 체계 첫 시즌 티어는 원본 리그 — 공개된 리그만). 대회·옛 응답은 없음. */
  previousSeason?: { leagueId: string; title: string } | null;
  sixTeamMode?: boolean;
  sixTeamBracket?: V1SixTeamBracket | null;
  id: string;
  sportId: string;
  /** Enriched sport object — code + name; sportId retained for back-compat */
  sport: { code: string; name: string };
  title: string;
  status: V1TournamentStatus;
  /** 어떤 방식으로 치르나. **종류 판별자가 아니다** — 종류는 `kind`. */
  format: V1TournamentFormat;
  stagePlan?: StagePlan | null;
  stagePlanRevision?: number;
  isStaged?: boolean;
  /** 단발 대회 / 정규 리그 시즌. null 은 아직 채워지지 않은 행이다(R5에서 NOT NULL). */
  kind: V1CompetitionKind | null;
  /** 이 대회가 고른 동점 순서(7칸). 정규 리그는 리그 고유 순서를 쓰므로 null. */
  tieBreakOrder?: V1TournamentTieBreakOrder | null;
  /** 단계별로 해석된 동점 순서(조별리그가 있는 단계만). 단계형 대회에만 온다. */
  stageTieBreakOrders?: Record<string, V1TournamentTieBreakOrder>;
  /** 6강 방식일 때 결승 직행 비교 순서. */
  sixTeamDirectFinalOrder?: V1SixTeamCriterion[] | null;
  /** 정규 리그에만 내려오는 참가팀 정원. null이면 무제한이다. */
  maxTeams?: number | null;
  registrationDeadlineAt: string | null;
  /** 명단(선수단) 제출 마감일 — 지나면 신청 팀의 명단 추가/삭제/수정이 차단된다(팀별 예외 부여 가능). */
  rosterDeadlineAt: string | null;
  /**
   * 관리자가 즉시 공개한 시각. **공개 여부 판정은 이 값 단독으로 하지 말 것** —
   * `bracketPublishScheduledAt` 이 지나도 여기는 null 로 남으므로,
   * `lib/bracket-visibility.ts`의 `isBracketPublished()` 로 판정한다.
   */
  bracketPublishedAt: string | null;
  /** 공개 예약 시각. 이 시각이 지나면 스케줄러 없이 조회 시점 판정으로 공개된다. */
  bracketPublishScheduledAt: string | null;
  scheduledAt: string | null;
  scheduledEndAt: string | null;
  venue: string | null;
  region?: V1CompetitionRegion | null;
  /** 대회 상세 장소 아래에 노출하는 관리자 입력 주차 안내. null이면 서브 텍스트를 숨긴다. */
  parkingInfo?: string | null;
  /** venue를 카카오 로컬 API로 지오코딩한 좌표. 키 미설정/검색 실패 시 null(지도 임베드는 스킵, 네이버 지도 검색 링크로 폴백). */
  latitude: number | null;
  longitude: number | null;
  venueAddress?: string | null;
  venueProvider?: 'kakao' | null;
  venueProviderId?: string | null;
  coverImageUrl: string | null;
  /** 목록용 이미지. coverImageUrl은 상세용이다. */
  listImageUrl?: string | null;
  showDetailImage?: boolean;
  teamCount: number;
  minPlayers: number;
  /** null = 팀당 선수 인원 제한 없음(리그). 참가팀 정원(maxTeams)과 별개다. */
  maxPlayers: number | null;
  genderCategory: V1TournamentGenderCategory | null;
  genderMinMale: number | null;
  genderMaxMale: number | null;
  genderMinFemale: number | null;
  genderMaxFemale: number | null;
  entryFee: number;
  /** 리그가 아니면 항상 true. 리그는 운영자가 참가비를 확정했을 때만 true — false 면 참가비를 그리지 않는다. */
  entryFeeConfigured: boolean;
  prizePool: number | null;
  prizeSummary: string | null;
  finalRankingLimit?: number | null;
  prizeBreakdown: string | null;
  promoHomeEnabled: boolean;
  promoHomeTitle: string | null;
  promoHomeSubtitle: string | null;
  promoHomeImageUrl: string | null;
  promoHomeBadgeText: string | null;
  promoHomeDateText: string | null;
  promoHomeTeamsText: string | null;
  promoHomeLocationText: string | null;
  promoHomePrizeText: string | null;
  promoHomePriority: number;
  promoListEnabled: boolean;
  promoListTitle: string | null;
  promoListSubtitle: string | null;
  promoListImageUrl: string | null;
  promoListBadgeText: string | null;
  promoListDateText: string | null;
  promoListTeamsText: string | null;
  promoListLocationText: string | null;
  promoListPrizeText: string | null;
  promoListPriority: number;
  campaignSlug: string | null;
  /** 경고 누적 출전정지 기준(장). null = 이 대회에는 카드 정지 규정 미적용. */
  yellowAccumulationLimit: number | null;
  /** 퇴장 1장당 출전정지 경기 수. null = 미적용. */
  redCardSuspensionMatches: number | null;
  /** 팀 파울 경고 기준(개). null = 기본값(5개). 구버전 응답에는 없다. */
  teamFoulThreshold?: number | null;
  /** 진행 중인 경기의 팀 파울을 관전 화면에 보여줄지. 구버전 응답에는 없다(없으면 켜짐으로 본다). */
  showTeamFouls?: boolean;
  /** 전광판(전체 화면 보기)에서 관전자에게 허용할 표시 항목. null·생략은 모두 허용(기본값)이다. */
  scoreboardDisplayOptions?: V1ScoreboardDisplayOptions | null;
  rulesText: string | null;
  refundPolicyText: string | null;
  confirmedCount: number;
  participantTeams: V1TournamentParticipantTeam[];
  pendingPaymentCount: number;
  groups: V1TournamentGroup[];
  fixtures: V1TournamentFixture[];
  /**
   * 정규 리그 시즌(거울 행)의 대진. **대회는 항상 빈 배열이다.**
   *
   * `fixtures` 와 합치지 않은 이유: 두 모양은 겹치는 필드가 셋뿐이고 그 중 `status` 의
   * **값 영역이 다르다**(대회 `scheduled|completed` / 리그 `matched|completed|cancelled|…`).
   * 한 배열에 섞으면 `status === 'scheduled'` 같은 코드가 모든 리그 경기에서 조용히
   * 거짓이 된다 — 타입도 값도 정상으로 보인다.
   */
  leagueFixtures: V1LeagueFixture[];
  announcements: V1TournamentAnnouncement[];
  sponsors: V1TournamentSponsor[];
  /** 대회 참가팀 후기 (status=completed 이후 참가 확정팀만 작성 가능). 최신순 최대 30건만 포함 — 전체 개수는 reviewsTotalCount 참조 */
  reviews: V1TournamentReview[];
  /** reviews 배열이 담지 못한 잘리지 않은 전체 후기 개수. `/tournaments/:id/reviews` 전용 목록의 total과 동일한 값 */
  reviewsTotalCount: number;
  /** 어드민이 입력한 개인 어워드 (MVP, 득점왕 등) */
  awards: V1TournamentAward[];
  awardSets?: V1TournamentAwardSet[];
  createdAt: string;
  updatedAt: string;
};

export type V1TournamentReview = {
  id: string;
  authorId: string;
  authorNickname: string;
  authorProfileImageUrl: string | null;
  teamName: string | null;
  rating: number; // 1~5
  comment: string | null;
  photoUrls: string[];
  createdAt: string;
};

export type V1TournamentReviewsPage = {
  items: V1TournamentReview[];
  total: number;
  page: number;
  pageSize: number;
};

/** 어드민: 리뷰 모더레이션 뷰 — 공개 리뷰 필드 + 숨김 상태 */
export type V1AdminTournamentReview = V1TournamentReview & {
  hiddenAt: string | null;
  hiddenReason: string | null;
};

export type V1AdminTournamentReviewsPage = {
  items: V1AdminTournamentReview[];
  total: number;
  page: number;
  pageSize: number;
};

export type V1PendingTournamentReview = {
  tournamentId: string;
  tournamentTitle: string;
  completedAt: string;
};

export type V1TournamentAward = {
  id: string;
  awardType: string;   // 'mvp' | 'top_scorer' | ...
  awardLabel: string;  // 'MVP' | '득점왕' | ...
  iconKey?: V1TournamentAwardIconKey | null;
  recipientName: string;
  /** `null` unless the recipient's account is still linked and not withdrawn — link to `/users/:id`. */
  recipientUserId?: string | null;
  recipientProfileImageUrl?: string | null;
  teamName: string | null;
  note: string | null;
  bracketTrack?: V1TournamentBracketTrack;
};

export type V1TournamentAwardSet = {
  bracketTrack: string;
  prizePool: number | null;
  prizeSummary: string | null;
  prizeBreakdown: string | null;
};

/** Admin award-set GET/PUT adds its row id; public detail emits the four fields above. */
export type V1AdminTournamentAwardSet = V1TournamentAwardSet & { id: string };

export type V1TournamentAwardSetInput = {
  bracketTrack: string;
  prizePool?: number | null;
  prizeSummary?: string | null;
  prizeBreakdown?: string | null;
};

export type V1TournamentAwardIconKey =
  | 'trophy'
  | 'crown'
  | 'goal'
  | 'shield'
  | 'glove'
  | 'handshake'
  | 'sparkles'
  | 'medal'
  | 'star';

/** Shared payment summary embedded in registrations */
export type V1TournamentPaymentSummary = {
  method: V1TournamentPaymentMethod;
  status: V1TournamentPaymentStatus;
  amount: number;
  paidAt: string | null;
};

export type V1TournamentPaymentInstructions = {
  bankName: string;
  bankAccount: string;
  bankHolder: string;
};

/** Serialized by TournamentRegistrationsService.serialize (consumer-facing) */
export type V1TournamentRegistration = {
  id: string;
  tournamentId: string;
  teamId: string;
  teamName?: string | null;
  appliedByUserId: string;
  status: V1TournamentRegistrationStatus;
  depositorName: string | null;
  agreedRules: boolean;
  agreedPrivacy: boolean;
  agreedRefund: boolean;
  agreedMediaConsent: boolean;
  confirmedAt: string | null;
  rosterLockedAt: string | null;
  /** 어드민이 부여한 명단 제출 마감 예외 — 부여된 이후에는 마감이 지나도 명단을 계속 수정할 수 있다 */
  rosterDeadlineOverrideAt: string | null;
  cancelRequestedAt: string | null;
  /** 팀이 취소 요청에 남긴 사유 */
  cancelReason: string | null;
  /** 어드민이 취소 승인·거부를 처리하며 남긴 사유 */
  adminCancelReason: string | null;
  /** 어드민이 처리하지 않은 취소(팀이 직접 취소한 임시저장, 이전 데이터)는 null */
  cancelOutcome: V1RegistrationCancelOutcome | null;
  playerCount: number;
  payment: V1TournamentPaymentSummary | null;
  paymentInstructions: V1TournamentPaymentInstructions | null;
  createdAt: string;
  updatedAt: string;
};

/** Serialized by AdminRegistrationsService.serialize — admin view (extra confirmedByAdminUserId) */
export type V1AdminTournamentRegistration = Omit<
  V1TournamentRegistration,
  'paymentInstructions'
> & {
  confirmedByAdminUserId: string | null;
  // 목록 응답에만 포함(team join). mutation 응답에는 없음 → optional.
  teamName?: string | null;
  /**
   * 명단이 **자동 확정**된 시각. 시즌 시작까지 명단을 안 낸 팀은 잡이 현재 멤버로 명단을
   * 만든다 — 그건 **팀이 검토한 적 없는 명단**이라 운영 판단이 달라진다.
   * `null` 이면 팀이 직접 낸 것이다. 목록 응답에만 있어 optional.
   */
  rosterAutoConfirmedAt?: string | null;
  payment:
    | (V1TournamentPaymentSummary & { confirmedByAdminUserId: string | null })
    | null;
};

export type V1AdminTournamentRegistrationWithIdempotent =
  V1AdminTournamentRegistration & { alreadyProcessed: boolean };

export type V1AdminGlobalRegistrationItem = V1AdminTournamentRegistration & {
  tournamentTitle: string;
  tournamentStatus: V1TournamentStatus;
  competitionKind: 'tournament' | 'league';
  tournamentEntryFee: number;
  tournamentTeamCount: number | null;
  tournamentConfirmedCount: number;
  tournamentReservedCount: number;
  tournamentMinPlayers: number | null;
  tournamentRosterDeadlineAt: string | null;
};

export type V1AdminGlobalRegistrationSummary = {
  total: number;
  actionableTotal: number;
  awaitingPayment: number;
  paymentChecking: number;
  paid: number;
  cancelRequested: number;
  confirmed: number;
  waitlisted: number;
};

export type V1AdminGlobalRegistrationListResponse = {
  items: V1AdminGlobalRegistrationItem[];
  summary: V1AdminGlobalRegistrationSummary;
  pageInfo: {
    nextCursor: string | null;
    hasNext: boolean;
  };
};

/** Serialized by TournamentPlayersService.serializePlayer */
export type V1TournamentPlayer = {
  id: string;
  /**
   * 등번호(정본 §3 "명단은 등번호와 이름"). **선택 입력**이라 `null` 일 수 있고,
   * `0` 은 유효한 값이다 — falsy 검사로 거르면 0번을 단 선수가 사라진다.
   * 유일성은 **등록(팀) 단위**이므로 같은 대회의 다른 팀에 같은 번호가 있을 수 있다.
   */
  jerseyNumber: number | null;
  userId: string;
  realName: string;
  birthDateSnapshot: string | null;
  genderSnapshot: 'male' | 'female' | null;
  eligibilityStatus: V1PlayerEligibilityStatus;
  eligibilityNote: string | null;
  /** 운영진 판정 근거(MD-QA #192). 팀 명단 응답에서는 팀장·매니저에게만 값이 있다. 구버전 서버 응답에는 없다. */
  eligibilityVerificationMethod?: V1PlayerEligibilityMethod | null;
  eligibilityVerifiedAt?: string | null;
  /** 선수 본인 신고(non_pro | pro). 팀 명단 응답에서는 팀장·매니저와 본인 행에만 값이 있다. */
  selfDeclaredStatus?: Exclude<V1PlayerEligibilityStatus, 'needs_review'> | null;
  selfDeclaredAt?: string | null;
  addedAt: string;
  removedAt: string | null;
};

/**
 * 팀 명단 조회(`GET …/registrations/:id/players`)의 선수 한 명.
 * 팀장·매니저는 모든 행을, 일반 팀원은 본인 행만 개인정보를 받는다. 그 밖의 행은
 * `realName`·`birthDateSnapshot`·`genderSnapshot` 이 `null` 이고 표시 이름은 `nickname` 이다.
 * `eligibilityNote`(어드민 심사 메모)는 팀장·매니저 응답에만 값이 있다.
 */
export type V1TournamentRosterPlayer = Omit<V1TournamentPlayer, 'realName'> & {
  goalkeeper?: boolean;
  realName: string | null;
  /** 경기 명단과 같은 공개 표시 이름. 구버전 서버 응답에는 없을 수 있다. */
  displayName?: string;
  /** 프로필이 없으면 null — 실명으로 대체하지 않는다. */
  nickname: string | null;
  /** false 면 이 행의 개인정보 세 필드는 "미입력"이 아니라 가려진 것이다. */
  personalInfoVisible: boolean;
  /** 운영진이 선출 여부를 판정했는가 — true 면 팀장도 본인도 고칠 수 없다(MD-QA #192). */
  eligibilityAdminReviewed?: boolean;
  /** 이 행이 지금 보고 있는 사용자 본인인가 — 본인 신고 카드가 자기 행을 찾는다. */
  isViewer?: boolean;
};

export type V1TournamentRosterResponse = {
  players: V1TournamentRosterPlayer[];
  belowMinimum: boolean;
};

export type V1AdminTournamentPlayer = V1TournamentPlayer & {
  goalkeeper: boolean;
  /** 현재 프로필 닉네임. 프로필이 없으면 null이며 등록 당시 실명과 별도 필드다. */
  nickname: string | null;
  phone: string | null;
  isTeamCaptain: boolean;
  /** 운영진 판정 있음(근거 컬럼 이전 판정은 감사 로그로 판정). */
  eligibilityAdminReviewed?: boolean;
  /** 확인자 표시 이름 — 판정자 계정이 지워졌으면 null. */
  eligibilityVerifiedByName?: string | null;
  /** 같은 사용자 계정이 다른 대회·리그에서 받은 가장 최근 판정. 판정 전 선수에게만 실린다. */
  previousEligibilityRuling?: V1PreviousEligibilityRuling | null;
};

export type V1PreviousEligibilityRuling = {
  sourcePlayerId: string;
  eligibilityStatus: Exclude<V1PlayerEligibilityStatus, 'needs_review'>;
  verificationMethod: V1PlayerEligibilityMethod | null;
  verifiedAt: string;
  competitionId: string;
  competitionTitle: string;
};

/** 어드민 전용 로스터 조회 응답 — 팀 비멤버 어드민도 조회 가능 (Task 110) */
export type V1AdminTournamentRosterResponse = Omit<V1TournamentRosterResponse, 'players'> & {
  players: V1AdminTournamentPlayer[];
  registrationId: string;
  teamId: string;
  teamName: string;
  rosterLockedAt: string | null;
};

/** GET /admin/tournaments/:id/player-records — 회고 STATS-3 수상 추천 근거(비게이팅) */
export type V1AdminTournamentPlayerRecordRow = {
  userId: string | null;
  name: string;
  teamName: string | null;
  goals: number;
  assists: number;
};

export type V1AdminTournamentPlayerRecordsResponse = {
  tournamentId: string;
  goals: V1AdminTournamentPlayerRecordRow[];
  assists: V1AdminTournamentPlayerRecordRow[];
};

/** Admin bracket bracket view: TournamentBracketService.getBracket groups item */
export type V1AdminBracketGroup = {
  id: string;
  tournamentId: string;
  name: string;
  phase: string;
  sortOrder: number;
  advanceCount: number | null;
  createdAt: string;
  updatedAt: string;
  groupTeams: V1AdminBracketGroupTeam[];
  bracketTrack?: V1TournamentBracketTrack;
  bracketColorIndex?: number;
};

export type V1AdminBracketGroupTeam = {
  /** 명시적으로 지정된 12강 부전승. 미배정 상대와 구분한다. */
  isBye?: boolean;
  id: string;
  groupId: string;
  registrationId: string | null;
  teamName: string | null;
  sortOrder: number;
  createdAt: string;
};

export type V1AdminBracketFixture = {
  displayTitle?: string | null;
  homeDisplayLabel?: string | null;
  awayDisplayLabel?: string | null;
  fieldId?: string | null;
  bracketSources?: V1BracketSource[];
  id: string;
  tournamentId: string;
  groupId: string | null;
  round: string;
  fixtureNumber: number;
  legNumber: number;
  parentFixtureId: string | null;
  homeRegistrationId: string | null;
  homeTeamName: string;
  awayRegistrationId: string | null;
  awayTeamName: string;
  scheduledAt: string | null;
  venue: string | null;
  place?: V1PlaceView | null;
  status: string;
  createdAt: string;
  updatedAt: string;
  result: V1AdminBracketResult | null;
  videos: V1TournamentFixtureVideo[];
  /** 이 사이드가 연결된 자리. 자리가 없는 경기(수동으로 만든 경기)는 null. */
  homeSlotId: string | null;
  awaySlotId: string | null;
  /** 경기(게임) 요약. 게임이 없는 옛 경기는 null. */
  game: V1AdminBracketFixtureGame | null;
};

export type V1AdminBracketResult = {
  id: string;
  fixtureId: string;
  homeScore: number;
  awayScore: number;
  hasPenalty: boolean;
  homePenaltyScore: number | null;
  awayPenaltyScore: number | null;
  note: string | null;
  /** 정상 종료가 아니면 그 종류 — 몰수/중단 경기는 통계 집계에서 제외해야 한다. */
  outcomeReason: 'NORMAL' | 'FORFEIT' | 'ABANDONED';
  recordedAt: string;
  createdAt: string;
  updatedAt: string;
  goals: V1TournamentFixtureGoal[];
};

export type V1AdminBracketStanding = {
  id: string;
  groupId: string;
  registrationId: string;
  teamName: string;
  points: number;
  wins: number;
  draws: number;
  losses: number;
  goalsFor: number;
  goalsAgainst: number;
  goalDifference: number;
  position: number;
  recalculatedAt: string | null;
};

export type V1AdminBracketSlotKind = 'ENTRY' | 'BYE' | 'GROUP_RANK';

/** 팀이 들어갈 칸. 라벨("A조 1번", "부전승 1")은 서버가 계산해서 준다. */
export type V1AdminBracketSlot = {
  bracketTrack?: V1TournamentBracketTrack;
  automaticLabel?: string;
  displayLabel?: string | null;
  id: string;
  kind: V1AdminBracketSlotKind;
  groupId: string | null;
  sourceGroupId: string | null;
  position: number;
  /** 부전승의 0-based 표시 위치. 슬롯 식별 번호 position과 구분한다. */
  byeSortOrder?: number | null;
  label: string;
  registrationId: string | null;
  teamName: string | null;
};

export type V1AdminBracketRevisionSummary = {
  id: string;
  state: 'DRAFT' | 'SUBMITTED' | 'CHANGE_REQUESTED' | 'OFFICIAL' | 'VOID';
  score: { home: number; away: number; penalties?: { home: number; away: number } } | null;
  /** quick = 그림에서 점수만 넣어 확정, console = 라이브 콘솔, correction = 정정 */
  entryMethod: 'quick' | 'console' | 'correction';
};

export type V1AdminBracketFixtureGame = {
  id: string;
  state: 'SCHEDULED' | 'LIVE' | 'PAUSED' | 'ENDED' | 'CANCELLED';
  version: number;
  hasLiveRecords: boolean;
  /** 「경기 시작 취소」로 되돌린 기록만 남았다 — 서버는 점수 입력·홈↔원정은 받고, 다른 팀을 넣는 교환 등은 막는다. */
  hasOnlyCancelledRecords: boolean;
  hasOfficialResult: boolean;
  latestRevision: V1AdminBracketRevisionSummary | null;
};

export type V1AdminTournamentBracket = {
  groups: V1AdminBracketGroup[];
  fixtures: V1AdminBracketFixture[];
  standings: V1AdminBracketStanding[];
  slots: V1AdminBracketSlot[];
};

/** 서버 `BracketTemplateInput` 과 같은 모양(knockout 16 의 서버 planner 확장은 PR-1c). group_knockout 은 PR-4 에서 화면이 열린다. */
export type BracketTemplateInput =
  | { kind: 'knockout'; size: 4 | 8 | 12 | 16; thirdPlace: boolean }
  | {
      kind: 'group_knockout';
      qualificationMode?: 'cross_group_round12';
      groupCount: number;
      teamsPerGroup: number;
      advancePerGroup: 1 | 2;
      legs: 1 | 2;
      thirdPlace: boolean;
      lowerBracket?: boolean;
      fifthPlace?: boolean;
    }
  | { kind: 'league'; teamCount: number; legs: 1 | 2 };

export type FlexibleBracketInput = {
  sixTeamMode?: boolean;
  schemaVersion: 2; kind: 'knockout' | 'group_knockout'; size?: number; participantCount: number;
  groups?: { name: string; capacity: number; advanceCount: number; legs?: 1 | 2 }[];
  legs?: 1 | 2; thirdPlace: boolean; fifthPlace?: boolean; drawSeed: number; seedPolicy: 'random' | 'seeded'; registrationIds?: Array<string | null>;
};
export type FlexibleBracketPreview = {
  warnings?: string[];
  counts: V1ApplyBracketTemplateResult; previewHash: string; confirmedTeamCount: number;
  groups: { key: string; name: string; phase: V1TournamentGroupPhase; advanceCount: number | null }[];
  slots: { key: string; kind: 'ENTRY' | 'BYE' | 'GROUP_RANK'; groupKey: string | null; sourceGroupKey: string | null; position: number; byeSortOrder?: number }[];
  fixtures: { key: string; groupKey: string; round: string; fixtureNumber: number; homeSlotKey: string | null; awaySlotKey: string | null }[];
  edges: { sourceFixtureKey: string; targetFixtureKey: string; outcome: 'WINNER' | 'LOSER'; targetSide: 'HOME' | 'AWAY' }[];
  byeSlots: { groupKey: string; sortOrder: number }[];
};
export type V1ApplyBracketTemplatePayload = (BracketTemplateInput | FlexibleBracketInput) & { replaceExisting?: boolean; requestId?: string; previewHash?: string; acknowledgeRematches?: boolean };
export type V1ApplyBracketTemplateResult = { groups: number; slots: number; fixtures: number; edges: number };
export type V1AssignSlotResult = { slot: V1AdminBracketSlot; affectedTeamMatchIds: string[] };
export type V1RandomFillResult = { assignments: { slotId: string; registrationId: string }[] };

/** 빠른 결과·정정에 보내는 점수. 서버 `GameScoreDto` 와 같은 세 키만 쓴다. */
export type V1QuickResultScore = {
  home: number;
  away: number;
  penalties?: { home: number; away: number };
};
export type V1QuickResultResult = {
  gameId: string;
  revisionId: string;
  version: number;
  score: V1QuickResultScore;
};

/** POST /admin/tournaments/:tournamentId/league/fixtures/generate 응답 — 리그 대진 일괄 생성 결과 */
export interface V1GenerateLeagueFixturesResponse {
  created: number;
  deleted: number;
  perTeamMatches: number;
  rounds: number;
  warnings: Array<{ code: string; message: string }>;
}

/** GET /tournaments/:id/standings/overall 통합 순위 행 — 리그 대회 전체 조를 합친 순위표 한 줄 */
/**
 * 통합 순위 한 행. **두 축이 같은 표를 채우는데 신원 필드가 다르다.**
 *
 * | 필드 | 정규 대회 | 정규 리그 |
 * |---|---|---|
 * | `registrationId` | 있음 | **없음** — 리그엔 참가 등록 개념이 없다 |
 * | `teamId` | 없음 | **있음** |
 * | `fairPlayPoints` | 있음 | **없음** — 리그는 집계 자체를 하지 않는다 |
 *
 * `fairPlayPoints` 를 리그에서 `0` 으로 채우지 않는 이유: `0` 은 "감점이 없다" 로 읽힌다.
 * 집계하지 않는 것은 값이 아니라 **부재**다.
 *
 * 행 key 는 `registrationId ?? teamId` 로 잡는다 — 둘 중 하나는 항상 있다.
 */
interface V1LeagueOverallStandingRowBase {
  teamName: string;
  /** 팀의 현재 로고. 기존 응답/fixture 호환을 위해 optional이며 미등록은 null. */
  teamLogoUrl?: string | null;
  position: number | null;
  points: number;
  wins: number;
  draws: number;
  losses: number;
  goalsFor: number;
  goalsAgainst: number;
  /** 정규 대회에만 있다 — 리그는 페어플레이 점수를 집계하지 않는다. */
  fairPlayPoints?: number;
}

/**
 * **유니온으로 둘 중 하나를 강제한다.** 둘 다 optional 인 단일 인터페이스로 두면
 * *"둘 중 하나는 항상 있다"* 가 주석에만 있고 **둘 다 없는 행이 컴파일된다** — 그러면
 * `key` 가 `undefined` 인 행을 만들어 놓고도 타입 검사가 통과한다.
 *
 * 이 유니온이 막는 것은 **행을 만드는 쪽**이다(픽스처·mock·어댑터). 소비 쪽에서
 * `registrationId ?? teamId` 의 결과 타입은 여전히 `string | undefined` 인데
 * (TS 가 속성 접근에서 유니온을 자동으로 분배하지 않는다), React 의 `key` 가 그것을
 * 받으므로 실용상 문제가 없다 — **막고 싶은 건 그런 행이 애초에 만들어지는 것**이다.
 */
export type V1LeagueOverallStandingRow =
  | (V1LeagueOverallStandingRowBase & {
      /** 정규 대회 행. */
      registrationId: string;
      teamId?: string;
    })
  | (V1LeagueOverallStandingRowBase & {
      registrationId?: string;
      /** 정규 리그 행 — 참가 등록 개념이 없어 팀 id 가 신원이다. */
      teamId: string;
    });

/** GET /tournaments/:id/standings/overall 응답 — 통합 순위 + 진행률 + 매직넘버 */
export interface V1LeagueOverallStandingsResponse {
  standings: V1LeagueOverallStandingRow[];
  progress: { total: number; played: number; remaining: number; percent: number };
  magicNumber: { registrationId: string; value: number; clinched: boolean } | null;
  recalculatedAt: string | null;
  /** 종료된 대회의 우승팀(들) — 동점 처리 기준을 전부 소진하고도 안 갈리면 2개 이상(공동 우승). 종료 전엔 항상 []. */
  champions: { teamId: string; teamName: string; teamLogoUrl: string | null }[];
  /** tie-break 기준을 전부 소진하고도 갈리지 않아 팀ID 사전순 폴백으로 순위가 결정된 팀 그룹. 대부분 []. */
  tieBreakGroups: { teamIds: string[]; teamNames: string[] }[];
}

/** Admin tournament announcement (includes tournamentId, body, updatedAt — full admin serialize) */
export type V1AdminTournamentAnnouncement = {
  id: string;
  tournamentId: string;
  title: string;
  body: string;
  category: V1AnnouncementCategory;
  audience: string;
  publishedAt: string | null;
  createdAt: string;
  updatedAt: string;
};

export type V1AdminTournamentAnnouncementWithIdempotent = V1AdminTournamentAnnouncement & {
  alreadyPublished: boolean;
};

export type V1AdminTournamentSponsor = V1TournamentSponsor & {
  tournamentId: string;
  isActive: boolean;
  createdAt: string;
  updatedAt: string;
};

export type V1AdminTournamentStatusChangeResult = {
  tournamentId: string;
  previousStatus: V1TournamentStatus;
  status: V1TournamentStatus;
  alreadyInStatus: boolean;
};

/** Task 109 Track 6 — 대진표 일괄 공개 응답 */
export type V1PublishBracketResult = {
  tournamentId: string;
  /** 예약만 걸었을 때는 아직 공개 전이므로 null. */
  bracketPublishedAt: string | null;
  /** 예약 공개 시각. 즉시 공개했거나 예약이 없으면 null. */
  bracketPublishScheduledAt: string | null;
  alreadyPublished: boolean;
};

export type V1UnpublishBracketResult = {
  tournamentId: string;
  bracketPublishedAt: null;
  bracketPublishScheduledAt: null;
  /** 이미 비공개였으면 true — 되돌릴 것이 없었다는 뜻. */
  alreadyUnpublished: boolean;
};

export type V1StandingsRecalculateResult = {
  tournamentId: string;
  groupCount: number;
  recalculatedAt: string;
};

export type V1ExportRosterCsvResult = {
  filename: string;
  csv: string;
};

export type V1TournamentListPage = {
  items: V1TournamentListItem[];
  // 커서(모바일 무한 스크롤)와 페이지 번호(데스크톱) 두 방식을 같은 응답으로 지원한다 —
  // `page` 를 보낸 요청에만 total/totalPages 가 채워진다(COUNT 를 그때만 돌린다).
  pageInfo: PageInfo;
  /** 상태 묶음마다 조건에 맞는 전체 개수. 개수를 센 요청(page·withTotal)에만 있다. */
  stageCounts?: Record<'preparing' | 'recruiting' | 'recruit_closed' | 'ongoing' | 'completed', number>;
};

export type V1AdminTournamentListPage = {
  items: V1Tournament[];
  pageInfo: PageInfo;
  summary: AdminListSummary;
};

export type V1AdminContentAsset = {
  assetId: string;
  url: string;
  status: 'temporary' | 'attached';
  /** 서버가 파일 머리에서 읽은 화면 크기(EXIF 방향 반영). 읽지 못하면 null. */
  width: number | null;
  height: number | null;
};

export type V1AdminRegistrationListPage = {
  items: V1AdminTournamentRegistration[];
  pageInfo: {
    nextCursor: string | null;
    hasNext: boolean;
  };
};

// Request payload types

/** GET /admin/competition-configs/lineup-size-options?sportId=... 응답 */
export type V1LineupSizeOptions = {
  sportId: string;
  /** false면 이 종목은 아직 경기 설정 카탈로그가 없다(football/futsal 외) — options/substitutionModes는 항상 []. */
  supported: boolean;
  /** 선택 가능한 출전 인원(GK 포함) 오름차순. */
  options: number[];
  defaultMaxPlayers: number | null;
  /** 선택 가능한 교체 방식 — 항상 두 값 모두(제한/무제한), 종목 무관 공통. */
  substitutionModes: V1SubstitutionMode[];
  defaultSubstitutionMode: V1SubstitutionMode | null;
  /** canonical 기본 교체 횟수 — substitutionMode가 'rolling'이면 항상 null. */
  defaultMaxSubstitutions: number | null;
  /** 대회 생성 화면 "경기 시간"의 기본 피리어드(연장 제외) — 축구 전반 45·후반 45, 풋살 20·20. 미지원 종목은 []. */
  defaultPeriods?: Array<{ label: string; durationMinutes: number }>;
};

/** "교체 방식" — 후보→주전 교체를 제한할지(limited), 무제한 롤링으로 둘지(rolling). */
/** 제한 교체의 규칙 한 벌. `null` 은 제한이 없다는 뜻이다. */
export interface V1SubstitutionRule {
  maxSubstitutions: number | null;
  maxSubstitutionWindows: number | null;
  halftimeSubstitutionFree: boolean;
}

export type V1SubstitutionStage = 'group' | 'knockout';

export type V1SubstitutionMode = 'limited' | 'rolling';

export type V1CreateTournamentPayload = {
  stagePlan?: StagePlan;
  sixTeamMode?: boolean;
  /** 동점 순서(7칸). 생략 = 기본 순서(생성)/변경 없음(수정), null = 기본 순서로 되돌리기. */
  tieBreakOrder?: V1TournamentTieBreakOrder | null;
  /** 6강 결승 직행 비교 순서(수정 전용). 생략 = 변경 없음, null = 기본 순서. */
  sixTeamDirectFinalOrder?: V1SixTeamCriterion[] | null;
  sportId: string;
  title: string;
  format?: V1TournamentFormat;
  registrationDeadlineAt?: string;
  /** 명단(선수단) 제출 마감일. null = 마감 없음 */
  rosterDeadlineAt?: string | null;
  scheduledAt?: string;
  scheduledEndAt?: string | null;
  venue?: string | null;
  venueAddress?: string | null;
  venueLatitude?: number | null;
  venueLongitude?: number | null;
  venueProvider?: 'kakao' | null;
  venueProviderId?: string | null;
  coverImageUrl?: string | null;
  listImageUrl?: string | null;
  showDetailImage?: boolean;
  teamCount?: number;
  minPlayers?: number;
  maxPlayers?: number;
  /** "출전 인원"(라인업 상한, GK 포함) — 위 minPlayers/maxPlayers(등록 로스터 크기)와 다른 값.
   * 생략하면 종목의 canonical 기본값을 쓴다. */
  lineupMaxPlayers?: number;
  /** "교체 방식" — 생략하면 종목의 canonical 기본값을 쓴다. */
  substitutionMode?: V1SubstitutionMode;
  /** "교체 횟수" — substitutionMode가 'limited'일 때만 의미가 있다. 'rolling'과 함께 보내면
   * 400으로 거절된다. */
  maxSubstitutions?: number;
  /** 교체 기회. `null` 은 제한 없음. */
  maxSubstitutionWindows?: number | null;
  halftimeSubstitutionFree?: boolean;
  genderCategory?: V1TournamentGenderCategory;
  genderMinMale?: number | null;
  genderMaxMale?: number | null;
  genderMinFemale?: number | null;
  genderMaxFemale?: number | null;
  /** 리그 대회에서 각 팀이 보장받아야 할 최소 경기 수. null은 저장된 제한을 지운다. */
  minMatchesPerTeam?: number | null;
  entryFee?: number;
  finalRankingLimit?: number | null;
  prizePool?: number | null;
  prizeSummary?: string | null;
  prizeBreakdown?: string | null;
  promoHomeEnabled?: boolean;
  promoHomeTitle?: string;
  promoHomeSubtitle?: string;
  promoHomeImageUrl?: string;
  promoHomeBadgeText?: string;
  promoHomeDateText?: string;
  promoHomeTeamsText?: string;
  promoHomeLocationText?: string;
  promoHomePrizeText?: string;
  promoHomePriority?: number;
  promoListEnabled?: boolean;
  promoListTitle?: string;
  promoListSubtitle?: string;
  promoListImageUrl?: string;
  promoListBadgeText?: string;
  promoListDateText?: string;
  promoListTeamsText?: string;
  promoListLocationText?: string;
  promoListPrizeText?: string;
  promoListPriority?: number;
  bankName?: string | null;
  bankAccount?: string | null;
  bankHolder?: string | null;
  /** 경고 누적 출전정지 기준(장). 생략·null = 미적용. */
  yellowAccumulationLimit?: number | null;
  /** 퇴장 1장당 출전정지 경기 수. 생략·null = 미적용. */
  redCardSuspensionMatches?: number | null;
  /** 팀 파울 경고 기준(개). 생략·null = 기본값(5개). 수정 요청에서 생략은 유지, null은 기본값으로 되돌리기. */
  teamFoulThreshold?: number | null;
  /** 진행 중인 경기의 팀 파울을 관전 화면에 보여줄지. 생략 = 생성 시 켜짐, 수정 시 유지. */
  showTeamFouls?: boolean;
  /** 전광판(전체 화면 보기)에서 관전자에게 허용할 표시 항목. 생략·null = 모두 허용(기본값). */
  scoreboardDisplayOptions?: V1ScoreboardDisplayOptions | null;
  rulesText?: string | null;
  refundPolicyText?: string | null;
};

export type V1UpdateTournamentPayload = Omit<
  Partial<V1CreateTournamentPayload>,
  | 'genderCategory'
  | 'genderMinMale'
  | 'genderMaxMale'
  | 'genderMinFemale'
  | 'genderMaxFemale'
  | 'registrationDeadlineAt'
  | 'rosterDeadlineAt'
  | 'scheduledAt'
  | 'venue'
  | 'bankName'
  | 'bankAccount'
  | 'bankHolder'
  | 'rulesText'
  | 'refundPolicyText'
> & {
  /** null = 성별 구분 없음으로 되돌린다. */
  genderCategory?: V1TournamentGenderCategory | null;
  genderMinMale?: number | null;
  genderMaxMale?: number | null;
  genderMinFemale?: number | null;
  genderMaxFemale?: number | null;
  registrationDeadlineAt?: string | null;
  rosterDeadlineAt?: string | null;
  scheduledAt?: string | null;
  venue?: string | null;
  parkingInfo?: string | null;
  bankName?: string | null;
  bankAccount?: string | null;
  bankHolder?: string | null;
  rulesText?: string | null;
  refundPolicyText?: string | null;
  /** 전광판(전체 화면 보기)에서 관전자에게 허용할 표시 항목. 생략·null = 모두 허용(기본값). */
  scoreboardDisplayOptions?: V1ScoreboardDisplayOptions | null;
  /** 동시 편집 CAS — 폼을 불러온 시점 V1Tournament.updatedAt을 그대로 되돌려 보낸다. */
  expectedVersion: string;
};

export type V1ChangeTournamentStatusPayload = {
  status: V1TournamentStatus;
  /** 취소·되돌리기에는 공백이 아닌 사유 필수, 최대 500자. */
  reason?: string;
};

export type V1CreateRegistrationPayload = {
  teamId: string;
};

export type V1SubmitRegistrationPayload = {
  termsDocumentIds: string[];
  paymentMethod: V1TournamentPaymentMethod;
  depositorName?: string;
  agreedRules: boolean;
  agreedPrivacy: boolean;
  agreedRefund: boolean;
  agreedMediaConsent?: boolean;
};

export type V1CancelRegistrationRequestPayload = {
  reason?: string;
};

export type V1AddPlayerPayload = {
  /** 골키퍼 여부. 생략 시 false. */
  goalkeeper?: boolean;
  userId: string;
  realName: string;
  birthDate?: string;
  eligibilityStatus?: V1PlayerEligibilityStatus;
  /** 등번호(선택). 정수 0~99. 미전송이면 번호 없는 선수다. */
  jerseyNumber?: number;
};

/** 어드민 판정 — 판정 + 확인 방법 + 메모. `note` 를 생략하면 기존 메모가 그대로 남는다. */
export type V1UpdatePlayerEligibilityPayload = {
  eligibilityStatus: V1PlayerEligibilityStatus;
  /** 아마추어·선출 판정에는 필수. */
  verificationMethod?: V1PlayerEligibilityMethod;
  note?: string;
};

/** 팀장·매니저의 선출 여부 선택 — 판정 근거는 실을 수 없다. */
export type V1UpdateTeamPlayerEligibilityPayload = {
  eligibilityStatus: V1PlayerEligibilityStatus;
};

/** 선수 본인 신고 — 허위 신고 고지 동의(`consent: true`)가 필수다. */
export type V1SelfDeclareEligibilityPayload = {
  selfDeclaredStatus: Exclude<V1PlayerEligibilityStatus, 'needs_review'>;
  consent: true;
};

export type V1SelfDeclareEligibilityResult = {
  id: string;
  selfDeclaredStatus: Exclude<V1PlayerEligibilityStatus, 'needs_review'> | null;
  selfDeclaredAt: string | null;
};

export type V1AdminConfirmPaymentPayload = {
  note?: string;
};

export type V1AdminConfirmRegistrationPayload = {
  decision: 'confirm' | 'waitlist';
  note?: string;
};

export type V1AdminCancelRegistrationPayload = {
  reason?: string;
};

export type V1AdminRosterLockPayload = {
  note?: string;
};

export type V1CreateGroupPayload = {
  name: string;
  phase?: V1TournamentGroupPhase;
  sortOrder?: number;
  advanceCount?: number;
};

export type V1CreateGroupTeamPayload = {
  /** 명시적으로 지정된 12강 부전승. 미배정 상대와 구분한다. */
  isBye?: boolean;
  groupId: string;
  registrationId: string;
  sortOrder?: number;
};

export type V1UpdateFixturePayload = {
  displayTitle?: string | null;
  homeDisplayLabel?: string | null;
  awayDisplayLabel?: string | null;
  fieldId?: string | null;
  fixtureNumber?: number;
  scheduledAt?: string | null;
  venue?: string;
  venueAddress?: string | null;
  venueLatitude?: number | null;
  venueLongitude?: number | null;
  venueProvider?: 'kakao' | null;
  venueProviderId?: string | null;
  homeRegistrationId?: string;
  awayRegistrationId?: string;
  /** 이미 시작된 경기의 팀을 바꿀 때 필수(서버 400 TEAM_CHANGE_REASON_REQUIRED). 운영 기록에 남는다. */
  teamChangeReason?: string;
};

/** 시작된 경기의 팀을 바꾸면 서버가 옛 팀 기록을 지우고 그 결과를 알려 준다. */
export type V1UpdateFixtureResult = V1AdminBracketFixture & {
  startedTeamChange: { removedEventCount: number; score: { home: number; away: number } } | null;
};

/** 생성 API의 요약 응답. game·result·팀 이름·slot 정보는 대진 목록을 다시 조회해야 한다. */
export type V1CreateFixtureResponse = Pick<V1AdminBracketFixture,
  'id' | 'tournamentId' | 'groupId' | 'round' | 'fixtureNumber' | 'legNumber' |
  'parentFixtureId' | 'homeRegistrationId' | 'awayRegistrationId' | 'scheduledAt' |
  'venue' | 'fieldId' | 'createdAt' | 'updatedAt'
> & {
  place: V1PlaceView | null;
  status: 'scheduled' | 'completed' | 'cancelled';
};

export type V1CreateFixturePayload = {
  groupId?: string;
  round: string;
  fixtureNumber: number;
  legNumber?: number;
  parentFixtureId?: string;
  homeRegistrationId?: string;
  awayRegistrationId?: string;
  scheduledAt?: string;
  venue?: string;
  venueAddress?: string | null;
  venueLatitude?: number | null;
  venueLongitude?: number | null;
  venueProvider?: 'kakao' | null;
  venueProviderId?: string | null;
  /** 요청 고유 키(UUID). 번호를 생략하는 「경기 추가」가 응답 유실 뒤 재시도해도 서버가 첫 경기를 돌려준다. */
  clientCommandId?: string;
};

/** 번호를 서버가 정하는 「경기 추가」 요청. */
export type V1AddBracketFixtureInput = { groupId: string; round: string };

export type V1CreateAnnouncementPayload = {
  title: string;
  body: string;
  category?: V1AnnouncementCategory;
  audience?: V1AnnouncementAudience;
  publish?: boolean;
};

export type V1CreateTournamentSponsorPayload = {
  name: string;
  description?: string;
  logoUrl?: string;
  websiteUrl?: string;
  instagramUrl?: string;
  benefitText?: string;
  boothText?: string;
  eventTitle?: string;
  eventDescription?: string;
  eventResultText?: string;
  sortOrder?: number;
  isActive?: boolean;
};

export type V1UpdateTournamentSponsorPayload = Partial<V1CreateTournamentSponsorPayload>;

export type V1UpdateAnnouncementPayload = V1CreateAnnouncementPayload;

export type V1DeleteAnnouncementResult = {
  id: string;
  tournamentId: string;
  deleted: boolean;
};

export type V1AdminAnnouncementListResult = {
  items: V1AdminTournamentAnnouncement[];
};

export type V1AdminTournamentSponsorListResult = {
  items: V1AdminTournamentSponsor[];
};

// ── Team Invitations ──────────────────────────────────────────────────────────

export type V1InvitationStatus = 'pending' | 'accepted' | 'declined' | 'cancelled';

/** 보낸 초대 1건 (GET /teams/:teamId/invitations items 요소) */
export type V1TeamInvitationSummary = {
  invitationId: string;
  teamId: string;
  invitedUserId: string;
  status: V1InvitationStatus;
  message: string | null;
  createdAt: string;
  invitedUser: {
    userId: string;
    displayName: string;
    profileImageUrl: string | null;
  };
};

/** 지난 초대 1건 — 최근 30일에 수락·거절·취소로 끝난 초대. closedAt 은 끝난 시각 */
export type V1PastTeamInvitation = V1TeamInvitationSummary & { closedAt: string };

/** GET /teams/:teamId/invitations 응답 */
export type V1TeamInvitationsPage = {
  teamId: string;
  items: V1TeamInvitationSummary[];
  pastItems: V1PastTeamInvitation[];
};

/** 받은 초대 1건 (GET /me/invitations items 요소) */
export type V1ReceivedInvitation = {
  invitationId: string;
  teamId: string;
  status: V1InvitationStatus;
  message: string | null;
  createdAt: string;
  team: {
    teamId: string;
    name: string;
    sportId: string;
    logoUrl: string | null;
    introductionPreview: string | null;
  };
  invitedBy: {
    userId: string;
    displayName: string;
    profileImageUrl: string | null;
  };
};

/** GET /me/invitations 응답 */
export type V1ReceivedInvitationsPage = {
  items: V1ReceivedInvitation[];
};

/** POST /teams/:teamId/invitations 응답 */
export type V1SendInvitationResult = {
  invitationId: string;
  teamId: string;
  invitedUserId: string;
  status: V1InvitationStatus;
  alreadyInvited: boolean;
};

/** POST /teams/:teamId/invitations/:invitationId/cancel
 *  POST /team-invitations/:invitationId/accept
 *  POST /team-invitations/:invitationId/decline 공통 응답 형태 */
export type V1InvitationActionResult = {
  invitationId: string;
  teamId?: string;
  membershipId?: string;
  status: V1InvitationStatus;
  alreadyCancelled?: boolean;
  alreadyProcessed?: boolean;
};

/** POST /teams/:teamId/invitations/batch 항목별 결과 */
export type V1TeamInvitationBatchStatus =
  | 'invited'
  | 'already_invited'
  | 'already_member'
  | 'not_found'
  | 'ambiguous'
  | 'duplicate';

export type V1TeamInvitationBatchResult = {
  teamId: string;
  invitedCount: number;
  results: Array<{ recipient: string; status: V1TeamInvitationBatchStatus; invitationId: string | null }>;
};

/** GET /teams/:teamId/invite-link — none 이면 아직 없거나(또는 다시 보여 줄 수 없어) 새로 만들면 된다. */
export type V1TeamInviteLink = {
  teamId: string;
  /** expired 는 만료를 없애기 전에 만든 옛 링크가 남았을 때뿐이다 — 링크는 만료되지 않는다. */
  status: 'active' | 'expired' | 'none';
  token: string | null;
  /** null = 만료 없음 */
  expiresAt: string | null;
  createdAt: string | null;
};

/** POST /teams/:teamId/invite-link(/reissue) */
export type V1TeamInviteLinkIssueResult = V1TeamInviteLink & { created: boolean };

/** GET /team-invite-links/:token — viewer 는 비로그인이면 null */
export type V1TeamInviteLinkPreview = {
  team: { id: string; name: string; sportName: string; regionName: string | null; logoUrl: string | null };
  /** null = 만료 없음 */
  expiresAt: string | null;
  viewer: {
    joinState: string;
    eligible: boolean;
    reasonCode: string;
    message: string;
  } | null;
};

/** 어드민이 편집하는 외부 연동 키의 출처 — 어떤 값이 실제로 쓰이고 있는지 화면에 안내하기 위함. */
export type V1IntegrationKeySource = 'admin' | 'env' | 'none';

/**
 * GET/PATCH /admin/settings/integrations 응답.
 * 값이 DB(어드민 설정)에 있으면 마스킹(끝 4자리만 노출)해서 반환하지만, source가 'env'
 * (환경변수 폴백 사용 중)이거나 'none'(둘 다 없음)이면 DB 원문 자체가 없으므로 null을 반환한다
 * — "값은 항상 마스킹"이 아니라 "DB에 값이 있을 때만 마스킹, 그 외엔 null".
 */
export type V1IntegrationSettings = {
  kakaoRestApiKey: string | null;
  kakaoRestApiKeySource: V1IntegrationKeySource;
  kakaoMapsJsKey: string | null;
  kakaoMapsJsKeySource: V1IntegrationKeySource;
  updatedAt: string | null;
};

/** GET /admin/settings/reviews — 리뷰 작성 가능 기간 정책 */
export type V1ReviewPolicySettings = {
  /** 공식 결과 확정 시각부터 후기를 쓸 수 있는 시간(시간 단위) */
  reviewWindowHours: number;
  /** 화면 표기용 문구 — 24시간 배수면 "7일", 아니면 "36시간" */
  reviewWindowLabel: string;
  minHours: number;
  maxHours: number;
  defaultHours: number;
  /** 설정 행이 아직 없어 기본값으로 동작 중인지 */
  isDefault: boolean;
  updatedAt: string | null;
};

/** PATCH /admin/settings/reviews 바디 */
export type V1UpdateReviewPolicySettingsPayload = {
  reviewWindowHours: number;
};

/** PATCH /admin/settings/integrations 바디 — undefined=미변경, ""=삭제(env 폴백 복귀), 값=설정 */
export type V1UpdateIntegrationSettingsPayload = {
  kakaoRestApiKey?: string;
  kakaoMapsJsKey?: string;
};

/** GET/PUT /admin/site-info 응답. 공개 페이지 푸터·문의 페이지가 `GET /public/site-info` 로 읽는 값의 원본. */
export type V1AdminSiteInfo = {
  companyName: string | null;
  representativeName: string | null;
  businessRegistrationNumber: string | null;
  address: string | null;
  mailOrderSalesNumber: string | null;
  contactEmail: string | null;
  /** 비회원 문의 개인정보 보관 일수(처리 완료 시점부터, 1~3650). 행이 없으면 서버 기본값 365. */
  guestInquiryRetentionDays: number;
  updatedByAdminUserId: string | null;
  updatedAt: string | null;
};

export type V1SiteInfoField =
  | 'companyName'
  | 'representativeName'
  | 'businessRegistrationNumber'
  | 'address'
  | 'mailOrderSalesNumber'
  | 'contactEmail';

/** PUT /admin/site-info 바디 — 필드 없음=유지, ""=지우기, 값=저장(서버가 앞뒤 공백 제거). 보관 일수는 지울 수 없다. */
export type V1UpdateSiteInfoPayload = Partial<Record<V1SiteInfoField, string>> & { guestInquiryRetentionDays?: number };

/** POST /public/inquiries 바디 — 비회원 대회 개설·제휴 문의. `website` 는 숨긴 honeypot 칸 값 그대로다. */
export type V1PublicInquiryPayload = {
  category: 'tournament_hosting' | 'partnership';
  organization: string;
  name: string;
  email: string;
  message: string;
  sportType: '' | 'soccer' | 'futsal' | 'other';
  expectedSchedule: string;
  consent: true;
  website: string;
  formStartedAt: number;
};

/** GET /public/integrations/kakao-maps-key — 인증 불필요, 카카오맵 JS SDK 로드용 공개 키. */
export type V1PublicKakaoMapsKeyResponse = {
  kakaoMapsJsKey: string | null;
};

// ─────────────────────────────────────────────────────────────────────────
// Tournament operations shell/board (Task 19 — 백엔드는 Task 18 `tournament-ops/**`)
// ─────────────────────────────────────────────────────────────────────────

/** V1Game.state — Task 18 board가 읽는 실제 상태 컬럼(V1TournamentFixture.status 아님). */
export type V1GameState = 'SCHEDULED' | 'LIVE' | 'PAUSED' | 'ENDED' | 'CANCELLED';

/** 대회 운영 스태프 역할. `PLATFORM_OPS`는 배정 행이 아니라 어드민 테이블에서 유래한다. */
export type V1TournamentStaffRole = 'PLATFORM_OPS' | 'TOURNAMENT_DIRECTOR' | 'FIELD_OPERATOR' | 'SUPPORT_READONLY';

/**
 * 운영 보드 경고 코드 — 순수 영속 상태 함수(페이지네이션 안정 스냅샷에 포함)와
 * `now` 에도 의존하는 값(별도 `liveWarnings`)이 분리돼 있다. 백엔드 doc:
 * apps/v1_api/src/tournament-operations/board/dto/list-operations-query.dto.ts
 */
export type V1TournamentStableWarningCode = 'NO_FIELD_ASSIGNED' | 'MISSING_SCORER';
/**
 * `RESULT_REVIEW_OVERDUE` 가 여기로 옮겨졌다(2026-09-06) — 판정이 `due_at <= now()` 라
 * **정의상 시계 의존**이기 때문이다. 예전엔 stable 쪽에서 "열린 에스컬레이션 행이 있는가" 만
 * 봐서 **결과 제출 즉시 참**이 됐다(alpha 실측: 종료 수 초 뒤에도 "검토 기한 초과").
 */
export type V1TournamentTimeRelativeWarningCode =
  | 'NO_STAFF_ASSIGNED'
  | 'LINEUP_NOT_SUBMITTED'
  | 'RESULT_REVIEW_OVERDUE'
  | 'START_DELAYED';
export type V1TournamentOperationsWarningCode = V1TournamentStableWarningCode | V1TournamentTimeRelativeWarningCode;

/** GET /tournament-ops/tournaments/:tournamentId/operations 응답의 items[] 항목. */
export type V1TournamentOperationsBoardItem = {
  fixtureId: string;
  homeTeamName?: string | null;
  awayTeamName?: string | null;
  tournamentId: string;
  /**
   * **리그 행에서는 `null` 이다.** 주차·번호는 대회 축(`V1TournamentFixture`)의 컬럼이고
   * `V1TeamMatch` 에는 **존재하지 않는다** — 서버가 리그 행에 명시적으로 `null` 을 넣는다.
   *
   * 예전엔 여기를 non-null 로 선언해서 **타입이 거짓말을 했다**: 모든 소비처가 널 체크를
   * 요구받지 않으니 템플릿 리터럴에 그대로 넣어도 타입상 정상이었고, 화면에 `"null번 경기"`
   * 가 찍혔다. tsc·테스트·CI 는 전부 green 이었다. 정직하게 적어야 컴파일러가 소비처를
   * 스스로 열거한다(바로 아래 `gameId`·`fieldName`·`scheduledAt` 은 원래 그렇게 돼 있다).
   */
  round: string | null;
  fixtureNumber: number | null;
  /** 차수(결선 2차전이면 2). 리그 행은 `null`. */
  legNumber: number | null;
  /** 조 이름. 조에 속하지 않은 경기(결선)와 리그 행은 `null` — 경기 이름은 `competitionMatchLabel` 로 만든다. */
  groupName: string | null;
  /** 운영자가 정한 경기 제목. 없거나 리그 행이면 `null` — 이름은 `competitionFixtureName` 이 이 값을 먼저 쓴다. */
  displayTitle?: string | null;
  gameId: string | null;
  gameState: V1GameState | null;
  fieldId: string | null;
  fieldName: string | null;
  homeRegistrationId: string | null;
  awayRegistrationId: string | null;
  scheduledAt: string | null;
  /** 확정(OFFICIAL) 리비전의 점수 스냅샷 — `V1GameResultRevision.score` 그대로다
   *  (`game.currentOfficialRevision?.score ?? null`). 두 형태의 유니온이므로 읽을 때는
   *  반드시 `lib/game-result-score` 의 헬퍼를 쓴다(직접 `.home` 을 읽으면 백필된 경기가
   *  `undefined:undefined` 가 된다). 승부차기는 이 안의 `penalties`/`penalty` 에 있다. */
  currentScore: V1GameResultScore | null;
  currentRevisionState: V1GameResultRevisionState | null;
  warnings: V1TournamentStableWarningCode[];
  version: number | null;
  revisionId: string | null;
  stableRevision: string;
};

/** liveWarnings[] 항목 — 안정 스냅샷 밖, `now` 의존. fixtureId로 items[]와 매칭한다. */
export type V1TournamentOperationsLiveWarning = {
  fixtureId: string;
  warnings: V1TournamentTimeRelativeWarningCode[];
};

/** GET /tournament-ops/tournaments/:tournamentId/operations 응답. */
export type V1TournamentOperationsBoardPage = {
  items: V1TournamentOperationsBoardItem[];
  nextCursor: string | null;
  watermark: string;
  liveWarnings: V1TournamentOperationsLiveWarning[];
};

/** GET /tournament-ops/tournaments/:tournamentId/staff 응답의 items[] 항목. */
export type V1TournamentStaffAssignment = {
  id: string;
  tournamentId: string;
  userId: string;
  role: V1TournamentStaffRole;
  fieldId: string | null;
  fixtureIds: string[];
  version: number;
  expiresAt: string | null;
  revokedAt: string | null;
  grantedByUserId: string | null;
  createdAt: string;
  /** 프로필이 없거나 닉네임 미설정이면 null — 그때는 식별자로 대체하지 않는다. */
  nickname?: string | null;
};

export type V1TournamentStaffListResponse = {
  items: V1TournamentStaffAssignment[];
};

/** GET /me/tournament-staff 응답의 items[].assignments[] 항목 — 담당 대회의 개별 배정. */
export type V1MyTournamentStaffAssignment = {
  id: string;
  role: V1TournamentStaffRole;
  fieldId: string | null;
  fieldName: string | null;
  version: number;
  expiresAt: string | null;
  /**
   * 이 배정이 담당하는 경기들. FIELD_OPERATOR 가 대회 셸을 거치지 않고 자기 경기 콘솔로
   * 직행할 때 진입 판정에 쓴다. 필드 단위로만 배정되면 빈 배열이며, 그때는 fieldId 가 범위다.
   */
  fixtureIds: string[];
};

/** GET /me/tournament-staff 응답의 items[] 항목 — 대회 단위로 묶은 "내 담당 대회". */
export type V1MyTournamentStaffFixture = {
  fixtureId: string;
  gameId: string;
  tournamentId: string;
  title: string;
  /** 경기 콘솔과 같은 홈·원정 이름. 사이드가 아직 없으면 `null`. */
  homeTeamName: string | null;
  awayTeamName: string | null;
  scheduledAt: string | null;
  status: string;
  gameState: V1GameState | null;
  round: string | null;
  fixtureNumber: number | null;
  legNumber: number | null;
  /** 조에 속하지 않은 경기(결선)는 `null`. */
  groupName: string | null;
  /** 운영자가 정한 경기 제목. 없으면 `null`. */
  displayTitle?: string | null;
  fieldId: string | null;
  fieldName: string | null;
};

export type V1MyTournamentStaffGroup = {
  tournamentId: string;
  tournamentTitle: string;
  tournamentStatus: V1TournamentStatus | 'on_hold';
  tournamentKind?: string | null;
  /** 공개 대회 상세(`GET /tournaments/:id`)가 이 대회를 보여 주는가. `false` 면 그 요청은 404 다. */
  tournamentPublic: boolean;
  assignments: V1MyTournamentStaffAssignment[];
  fixtures: V1MyTournamentStaffFixture[];
};

export type V1MyTournamentStaffResponse = {
  platformRole: 'PLATFORM_OPS' | null;
  items: V1MyTournamentStaffGroup[];
};

/**
 * GET /tournament-ops/tournaments/:tournamentId/staff/user-search 응답의 items[] 항목.
 * 서버가 신원 확인에 필요한 최소한만 내려준다 — 실명·전화번호·원본 이메일은 오지 않고
 * 이메일은 `ab***@example.com` 형태로 마스킹돼 있다.
 */
export type V1TournamentStaffCandidate = {
  id: string;
  nickname: string | null;
  displayName: string | null;
  maskedEmail: string | null;
};

export type V1TournamentStaffCandidateSearchResponse = {
  items: V1TournamentStaffCandidate[];
};

/** POST /tournament-ops/tournaments/:tournamentId/staff 바디. `PLATFORM_OPS`는 배정 대상이 될 수 없다. */
export type V1GrantTournamentStaffPayload = {
  userId: string;
  role: Exclude<V1TournamentStaffRole, 'PLATFORM_OPS'>;
  fieldId?: string;
  fixtureIds?: string[];
  expiresAt?: string;
};

/** POST /tournament-ops/tournaments/:tournamentId/staff/:assignmentId/revoke 바디. */
export type V1RevokeTournamentStaffPayload = {
  expectedVersion: number;
  reason: string;
};

/** GET /tournament-ops/tournaments/:tournamentId/fields 응답의 items[] 항목. */
export type V1TournamentField = {
  id: string;
  tournamentId: string;
  scopeKey: string;
  name: string;
  sortOrder: number;
  active: boolean;
  version: number;
  place?: V1PlaceView | null;
};

export type V1TournamentFieldListResponse = {
  items: V1TournamentField[];
};

/**
 * PATCH/DELETE /tournament-ops/tournaments/:id/fixtures/:fixtureId/field 응답.
 * 해제(DELETE)면 `fieldId` 가 null 로 돌아온다.
 */
export type V1TournamentFixtureFieldResult = {
  fixtureId: string;
  tournamentId: string;
  fieldId: string | null;
};

/** POST /tournament-ops/tournaments/:tournamentId/fields 바디. scopeKey 는 대회 안에서 유일한 안정 식별자예요. */
export type V1CreateTournamentFieldPayload = {
  scopeKey: string;
  name: string;
  sortOrder?: number;
};

export type V1AdminRosterEligibleMember = {
  userId: string;
  nickname: string | null;
  realName: string | null;
  role: 'owner' | 'manager' | 'member';
  alreadyOnRoster: boolean;
  eligible: boolean;
  /** 못 고르는 이유. 화면에 그대로 보여 준다 — 눌러 보고 400 을 받는 일이 없도록. */
  ineligibleReason: string | null;
};

export type V1AdminRosterEligibleMembersResponse = {
  members: V1AdminRosterEligibleMember[];
};

export interface V1CreateBracketByePayload {
  targetFixtureId?: string;
  targetSide?: 'HOME' | 'AWAY';
  groupId: string;
  byeId?: string;
  registrationId?: string | null;
  /** Zero-based insertion position among matches and byes. */
  sortOrder: number;
}

export type V1AdminAddTeamsResult = {
  added: Array<{
    registrationId: string;
    teamId: string;
    teamName: string;
    playerCount: number;
    rosterSource: 'previous' | 'members';
    skippedPlayerCount: number;
  }>;
  alreadyRegisteredTeamIds: string[];
};

export interface V1AdminShellBadges {
  registrations: number;
  inquiries: number;
  teamMatchApplications: number;
  pushApprovals: number;
}

export interface V1AdminBulkConfirmPaymentResult {
  confirmedIds: string[];
  failed: Array<{
    registrationId: string;
    code: string;
    message: string;
  }>;
}

export interface V1AdminAckAllResult {
  acknowledgedCount: number;
}

export type V1AdminOpsLauncherItem =
  | {
      id: string;
      kind: 'tournament';
      title: string;
      venue: string | null;
      status: V1TournamentStatus;
      startsAt: string | null;
      endsAt: string | null;
      runnable: boolean;
      hasTodayGame: boolean;
    }
  | {
      id: string;
      kind: 'league';
      title: string;
      venue: null;
      status: V1TournamentStatus | 'on_hold';
      state: 'draft' | 'active' | 'completed' | 'on_hold';
      startsAt: string | null;
      endsAt: string | null;
      runnable: boolean;
      hasTodayGame: boolean;
    };

export interface V1AdminOpsLauncherResponse {
  todayKey: string;
  items: V1AdminOpsLauncherItem[];
}
