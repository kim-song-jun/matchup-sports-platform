import type {
  V1AdCampaignStatus,
  V1AdChannel,
  V1AdChannelPhase,
  V1AdPublishMissingField,
} from '@/types/ads';

/** 매치를 누가 숨겼는지 — 어드민 숨김만 어드민 화면에서 다시 공개할 수 있다. */
export const ADMIN_MATCH_HIDDEN_BY_LABEL = {
  admin: '운영자가 숨김',
  host: '주최자가 삭제',
} as const;

export function adminPushTargetLabel(target: 'user' | 'broadcast' | 'competition' | null): string {
  if (target === 'broadcast') return '전체 회원';
  if (target === 'competition') return '대회·리그 참가팀';
  if (target === 'user') return '특정 회원';
  return '대상 미보관';
}

/** 성별 조건 표기 — 고르면 그 성별과 성별 미입력 회원이 함께 받는다는 사실을 라벨에 담는다. */
export function adminPushGenderLabel(gender: 'male' | 'female' | null | undefined): string {
  if (gender === 'male') return '남성 (성별 미입력 포함)';
  if (gender === 'female') return '여성 (성별 미입력 포함)';
  return '성별 구분 없음';
}

/**
 * 관리자 액션 코드를 사람이 읽을 수 있는 한국어 레이블로 변환해요.
 *
 * 백엔드가 기록하는 실제 action 코드(dot-notation)를 기준으로 매핑해요.
 * 알 수 없는 코드는 raw 문자열을 그대로 반환해 감사 정밀도를 유지해요.
 */
const ACTION_LABEL_MAP: Record<string, string> = {
  // 회원 · 매치 · 팀
  'user.status.update': '회원 상태 변경',
  'user.delete': '회원 삭제',
  'user.phone.release': '휴대폰 번호 해제',
  'user.bracket_preview': '회원 대진표 조회',
  'user.member_access.start': '회원 화면 조회 시작',
  'user.member_access.end': '회원 화면 조회 종료',
  'match.status.update': '매치 상태 변경',
  'match.hide': '매치 숨김',
  'match.unhide': '매치 다시 공개',
  'match.online.update': '매치 온라인 장소 분류 변경',
  'team.status.update': '팀 상태 변경',
  'team.rename': '보관 팀 이름 변경',
  GAME_REVERT_START: '경기 시작 취소',
  'team_match.status.update': '팀매치 상태 변경',
  // 관리자
  'admin.grant': '관리자 권한 부여',
  'admin.revoke': '관리자 권한 회수',
  'admin.update': '관리자 정보 수정',
  // 대회
  'tournament.create': '대회 생성',
  'tournament.update': '대회 수정',
  'tournament.status': '대회 상태 변경',
  // 대회 — 참가 신청
  'player.eligibility': '선수 자격 변경',
  'player.export': '명단 CSV 내려받기',
  'registration.confirm': '참가 확정',
  'registration.confirm_payment': '참가비 결제 확인',
  'registration.cancel': '참가 신청 취소',
  'registration.roster_lock': '로스터 잠금',
  'registration.roster_unlock': '로스터 잠금 해제',
  // 대회 — 대진표
  'tournament.bracket.group.create': '조 생성',
  'tournament.bracket.group_team.create': '조 편성',
  'tournament.bracket.fixture.create': '대진 경기 생성',
  'tournament.bracket.result.record': '경기 결과 입력',
  'tournament.bracket.standings.recalculate': '순위 재계산',
  'tournament.bracket.template.apply': '대진 템플릿 적용',
  // 대회 — 공지
  'tournament_announcement.create': '공지 작성',
  'tournament_announcement.publish': '공지 발행',
  // 광고
  'ad_campaign.create': '광고 초안 생성',
  'ad_campaign.update': '광고 수정',
  'ad_campaign.publish': '광고 게시',
  'ad_campaign.stop': '광고 중단',
};

export function adminActionLabel(action: string): string {
  return ACTION_LABEL_MAP[action] ?? action;
}

/**
 * 감사 로그 대상(targetType) 코드를 한국어 레이블로 변환해요.
 * 백엔드 actionLog/statusChangeLog가 기록하는 targetType 값을 기준으로 매핑해요.
 * 알 수 없는 코드는 raw 문자열을 그대로 반환해요.
 */
const TARGET_TYPE_LABEL_MAP: Record<string, string> = {
  user: '회원',
  user_onboarding: '회원 온보딩',
  user_contact: '회원 연락처',
  match: '매치',
  match_application: '매치 신청',
  team: '팀',
  team_join_application: '팀 가입 신청',
  team_membership: '팀 멤버십',
  game: '경기',
  team_match: '팀매치',
  team_match_application: '팀매치 신청',
  tournament: '대회',
  tournament_registration: '대회 참가',
  tournament_player: '대회 선수',
  tournament_announcement: '대회 공지',
  tournament_group: '대회 조',
  tournament_group_team: '조 편성',
  tournament_fixture: '대진 경기',
  admin: '관리자',
  chat: '채팅',
  chat_room_participant: '채팅 참여자',
  ad_campaign: '광고 캠페인',
};

export function adminTargetTypeLabel(targetType: string): string {
  return TARGET_TYPE_LABEL_MAP[targetType] ?? targetType;
}

// ── 광고 캠페인 ────────────────────────────────────────────────────────────

const AD_CAMPAIGN_STATUS_LABEL: Record<V1AdCampaignStatus, string> = {
  draft: '초안',
  published: '게시 중',
  stopped: '중단',
};

export function adCampaignStatusLabel(status: V1AdCampaignStatus): string {
  return AD_CAMPAIGN_STATUS_LABEL[status] ?? '—';
}

const AD_CHANNEL_PHASE_LABEL: Record<V1AdChannelPhase, string> = {
  scheduled: '예약',
  live: '노출 중',
  ended: '종료',
};

export function adChannelPhaseLabel(phase: V1AdChannelPhase): string {
  return AD_CHANNEL_PHASE_LABEL[phase] ?? '—';
}

/** 채널 단계 알약의 톤·아이콘은 경기 단계 알약과 같은 뜻(예정·진행·끝)이라 그 키를 빌린다. */
const AD_CHANNEL_PHASE_PILL_KEY: Record<V1AdChannelPhase, string> = {
  scheduled: 'match_scheduled',
  live: 'match_live',
  ended: 'completed',
};

export function adChannelPhasePillKey(phase: V1AdChannelPhase): string {
  return AD_CHANNEL_PHASE_PILL_KEY[phase] ?? 'match_scheduled';
}

const AD_CHANNEL_LABEL: Record<V1AdChannel, string> = {
  banner: '배너',
  popup: '팝업',
};

export function adChannelLabel(channel: V1AdChannel): string {
  return AD_CHANNEL_LABEL[channel] ?? '—';
}

const AD_PUBLISH_FIELD_LABEL: Record<V1AdPublishMissingField, string> = {
  imageUrl: '이미지',
  altText: '대체 텍스트',
  linkUrl: '이동 링크',
  startAt: '시작 시각',
  endAt: '끝 시각',
  headline: '제목',
};

/** Narrows an untyped `details[].missing[]` entry from the server to a field this screen has a name for. */
export function isAdPublishMissingField(value: unknown): value is V1AdPublishMissingField {
  return typeof value === 'string' && Object.keys(AD_PUBLISH_FIELD_LABEL).includes(value);
}

export function adPublishFieldLabel(field: V1AdPublishMissingField): string {
  return AD_PUBLISH_FIELD_LABEL[field] ?? '필수 항목';
}


export function adminMissingItemLabel(value: string): string {
  return ({ terms: '필수 약관 동의', basicProfile: '기본 프로필', phone: '휴대폰 인증', interestSport: '관심 종목' } as Record<string, string>)[value] ?? '추가 정보 확인';
}
export function adminTrustStateLabel(value: string): string {
  return ({ verified: '확인된 자료', estimated: '참고 추정값', sample: '표본 부족', none: '산정 자료 없음' } as Record<string, string>)[value] ?? '산정 상태 확인 필요';
}
export function adminOperationStatusLabel(value: string): string {
  return ({ active: '활성', suspended: '정지', blocked: '차단', deleted: '삭제', withdrawal_pending: '탈퇴 대기',
    archived: '보관', received: '접수', reviewing: '검토 중', answered: '답변 완료', closed: '마감', recruiting: '모집 중',
    matched: '매칭됨', completed: '완료', cancelled: '취소', removed: '제외', no_show: '불참', draft: '작성 중',
    submitted: '제출', requested: '신청', approved: '승인', rejected: '거절', confirmed: '확정',
    awaiting_payment: '입금 대기', payment_checking: '입금 확인 중', paid: '입금 완료', pending_payment: '입금 대기', payment_submitted: '입금 확인 중', waitlisted: '대기', cancel_requested: '취소 요청',
    roster_submitted: '명단 제출', roster_locked: '명단 확정', withdrawn: '철회', pending: '대기',
  } as Record<string, string>)[value] ?? '상태 확인 필요';
}
