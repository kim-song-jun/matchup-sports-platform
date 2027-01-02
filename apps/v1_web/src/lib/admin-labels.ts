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

const PUSH_CAMPAIGN_STATUS_LABELS = {
  draft: '초안',
  pending_approval: '승인 대기',
  scheduled: '예약됨',
  sending: '발송 중',
  sent: '발송됨',
  expired: '만료',
  cancelled: '취소됨',
  rejected: '반려',
} as const;

/** 푸시 발송 캠페인 상태 — 미매핑 값은 영문 코드 대신 안전한 한글로 떨어진다. */
export function adminPushCampaignStatusLabel(status: string): string {
  return (PUSH_CAMPAIGN_STATUS_LABELS as Record<string, string>)[status] ?? '처리됨';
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
  // 경기 운영 감사 (v1_operation_audits)
  GAME_CREATED: '경기 생성',
  GAME_START: '경기 시작',
  GAME_PAUSE: '경기 일시정지',
  GAME_RESUME: '경기 재개',
  GAME_END: '경기 종료',
  GAME_CANCEL: '경기 취소',
  GAME_END_PERIOD: '전·후반(쿼터) 종료',
  GAME_START_PERIOD: '전·후반(쿼터) 시작',
  GAME_REVERT_PERIOD: '전·후반(쿼터) 전환 되돌리기',
  GAME_NEXT_PERIOD: '다음 전·후반(쿼터)으로 넘기기',
  EVENT_APPEND: '경기 기록 추가',
  EVENT_REVERSE: '경기 기록 취소',
  EVENT_TIME_CORRECT: '기록 시간 수정',
  EVENT_TIME_CORRECT_OFFICIAL: '확정 경기의 기록 시간 수정',
  EVENT_TIME_CORRECT_OFFICIAL_DENIED: '확정 경기의 기록 시간 수정 거절됨',
  EVENT_ASSIST_ASSIGN: '도움 선수 지정',
  EVENT_PLAYER_CHANGE: '기록 선수 변경',
  EVENT_TEAM_FOUL_CHANGE: '팀 파울 변경',
  RESULT_REVISION_CREATE: '경기 결과 작성',
  RESULT_REVISION_SUBMIT: '경기 결과 제출',
  RESULT_REVISION_APPROVE: '상대 팀 결과 승인',
  RESULT_REVISION_CHANGE_REQUEST: '상대 팀 결과 수정 요청',
  RESULT_REVISION_SUPERSEDE_AND_SUBMIT: '경기 결과 다시 제출',
  RESULT_REVISION_SUPERSEDE_AND_SUBMIT_DENIED: '경기 결과 다시 제출 거절됨',
  RESULT_REVISION_OFFICIALIZE: '경기 결과 확정',
  RESULT_REVISION_OFFICIALIZE_DENIED: '경기 결과 확정 거절됨',
  RESULT_REVISION_VOID: '경기 결과 무효 처리',
  RESULT_REVISION_VOID_DENIED: '경기 결과 무효 처리 거절됨',
  RESULT_CORRECTION_CREATE: '확정 결과 정정 시작',
  RESULT_CORRECTION_CREATE_DENIED: '확정 결과 정정 시작 거절됨',
  RESULT_RECOVERY_DERIVE_AND_SUBMIT: '기록으로 결과 복구해 제출',
  QUICK_RESULT: '점수 바로 확정',
  QUICK_RESULT_DENIED: '점수 바로 확정 거절됨',
  IDENTITY_LINK_REQUESTED: '선수 계정 연결 요청',
  IDENTITY_LINK_ATTESTED: '선수 계정 연결 확인',
  IDENTITY_LINK_REJECTED: '선수 계정 연결 거절',
  IDENTITY_LINK_EXPIRED: '선수 계정 연결 요청 만료',
  IDENTITY_LINK_REVOKED: '선수 계정 연결 해제',
  PARTICIPANT_CONSENT_GRANTED: '선수 기록 공개 동의',
  PARTICIPANT_CONSENT_REVOKED: '선수 기록 공개 동의 철회',
  LINEUP_DRAFT_SAVED: '경기 명단 임시 저장',
  LINEUP_CHANGE_REQUESTED: '경기 명단 수정 요청',
  LINEUP_LATE_ADDITION: '경기 명단에 늦게 추가',
  FRIENDLY_DEFAULT_ROSTER_ARRIVAL: '친선전 기본 명단 도착 확인',
  FRIENDLY_DEFAULT_ROSTER_FROZEN: '친선전 기본 명단 확정',
  TOURNAMENT_ROSTER_SYNCED: '대회 경기 명단 자동 반영',
  LEAGUE_ROSTER_SYNCED: '리그 경기 명단 자동 반영',
  LEAGUE_ROSTER_ADJUSTMENTS_MIGRATED: '리그 경기 명단 이관',
  ADMIN_ENDED_GAME_ROSTER_CORRECTED: '종료 경기 출전 명단 정정',
  GAME_ROSTER_GOALKEEPER_CHANGED: '경기 골키퍼 변경',
  COMPETITION_ROSTER_GOALKEEPER_CHANGED: '참가 명단 골키퍼 변경',
  TOURNAMENT_FIXTURE_RESET: '대진 경기 초기화',
  TOURNAMENT_RANKING_RULE_REPAIRED: '대회 순위 규칙 정정',
  GAME_PROJECTION_REPAIRED: '경기 결과 집계 자동 복구',
  OUTBOX_EFFECT_COMMITTED: '후속 작업 처리 완료',
  OPERATION_FLAG_CHANGED: '운영 기능 설정 변경',
  OPERATION_GATE_MODE_CHANGED: '운영 전환 확인 방식 변경',
  JOB_REQUEUED: '실패한 작업 다시 실행',
  // 대회 — 운영 스태프 · 경기장
  'tournament.staff.bootstrap_director': '첫 대회 책임자 지정',
  'tournament.staff.grant': '대회 스태프 배정',
  'tournament.staff.revoke': '대회 스태프 해제',
  'tournament.field.create': '경기장 추가',
  'tournament.field.update': '경기장 수정',
  'tournament.field.import_places': '장소에서 경기장 가져오기',
  'tournament.fixture.field_assign': '경기 구장 배정',
  'tournament.fixture.field_clear': '경기 구장 배정 해제',
  // 관리자
  'admin.grant': '관리자 권한 부여',
  'admin.revoke': '관리자 권한 회수',
  'admin.roster.remove': '관리자 명단 영구 삭제',
  'admin.update': '관리자 정보 수정',
  // 대회
  'tournament.create': '대회 생성',
  'tournament.update': '대회 수정',
  'tournament.status': '대회 상태 변경',
  'tournament.format.switched': '대회 방식 변경',
  // 대회 — 참가 신청
  'player.eligibility': '선수 자격 변경',
  'player.export': '명단 CSV 내려받기',
  'registration.confirm': '참가 확정',
  'registration.admin_add': '운영자 팀 추가',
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
  'tournament.stages.confirm_ranks': '단계 팀 순위 확정',
  'tournament.bracket.workbook.ranks': '엑셀 조 순위 연결 변경',
  'tournament.bracket.workbook.create': '엑셀로 대진 생성',
  'tournament.bracket.template.apply': '대진 템플릿 적용',
  // 대회 — 공지
  'tournament_announcement.create': '공지 작성',
  'tournament_announcement.publish': '공지 발행',
  // 광고
  'ad_campaign.create': '광고 초안 생성',
  'ad_campaign.update': '광고 수정',
  'ad_campaign.publish': '광고 게시',
  'ad_campaign.stop': '광고 중단',
  // 문의
  'inquiry.status.update': '문의 상태 변경',
  'inquiry.reply': '문의 답변 작성',
  'inquiry.reply.update': '문의 답변 수정',
  'inquiry.block_reported_team': '신고된 팀 연락 차단',
  'inquiry.guest_purge': '비회원 문의 개인정보 파기',
  // 공지사항 · 팝업 · 푸시 · 알림 실패 확인
  'notice.create': '공지사항 작성',
  'notice.update': '공지사항 수정',
  'notice.delete': '공지사항 삭제',
  'popup.create': '팝업 생성',
  'popup.update': '팝업 수정',
  'popup.delete': '팝업 삭제',
  'push.manual_send': '푸시 알림 직접 발송',
  'push_campaign.create': '발송 캠페인 작성',
  'push_campaign.update': '발송 캠페인 수정',
  'push_campaign.submit': '발송 캠페인 승인 요청',
  'push_campaign.send_single': '1명 발송',
  'push_campaign.duplicate_skipped': '1명 발송 중복으로 건너뜀',
  'push_campaign.approve': '발송 캠페인 승인',
  'push_campaign.reject': '발송 캠페인 반려',
  'push_campaign.cancel': '발송 캠페인 취소',
  'push_campaign.urgent_send': '긴급 공지 발송',
  'push_campaign.test_send': '내 기기로 시험 발송',
  'sms_event_log.ack': 'SMS·인증 실패 확인 처리',
  'sms_event_log.ack_all': 'SMS·인증 실패 전체 확인 처리',
  'web_push_failure_log.ack': '웹 푸시 실패 확인 처리',
  'web_push_failure_log.ack_all': '웹 푸시 실패 전체 확인 처리',
  'rental.open_time.create': '구장 영업시간 추가',
  // 설정 · 약관
  'integration_settings.update': '연동 설정 수정',
  'review_policy_settings.update': '후기 정책 수정',
  'site_info_settings.update': '사이트 정보 수정',
  'managed_terms.policy.create': '약관 정책 생성',
  'managed_terms.policy.update': '약관 정책 수정',
  'managed_terms.document.create': '약관 문서 생성',
  'managed_terms.document.update_draft': '약관 문서 초안 수정',
  'managed_terms.document.published': '약관 문서 게시',
  'managed_terms.document.archived': '약관 문서 보관',
  // 후기
  'review.hide': '후기 숨김',
  'review.unhide': '후기 다시 공개',
  'team_match.review': '팀매치 운영 후기 작성',
  'tournament.review_hide': '대회 후기 숨김',
  'tournament.review_unhide': '대회 후기 다시 공개',
  // 팀매치
  'team_match.recruitment.create': '팀매치 모집 생성',
  'team_match.recruitment.update': '팀매치 모집 수정',
  'team_match.application.approve': '팀매치 신청 승인',
  'team_match.application.reject': '팀매치 신청 거절',
  'team_match.applications.assign': '팀매치 신청팀 확정',
  'team_match.record': '팀매치 기록 입력',
  'team_match.record_correction': '팀매치 기록 정정',
  // 대회 — 설정 · 공개
  'tournament.visibility': '대회 공개 범위 변경',
  'tournament.mock_seed': '목업 대회 생성',
  'tournament.award_sets_replace': '시상 안내 저장',
  'tournament.awards_replace': '수상자 저장',
  'tournament.schedule_time.create': '일정 시간 추가',
  'tournament.schedule_time.update': '일정 시간 수정',
  'tournament.competition_config.change': '대회 설정 변경',
  'competition_config.create': '대회 설정 생성',
  'competition_config.version.create': '대회 설정 새 버전 생성',
  'competition_config.version.repoint': '대회 설정 적용 버전 변경',
  // 대회 — 경기 시간 설정
  'tournament.period_settings.change': '경기 시간 기본값 변경',
  'tournament.period_settings.apply_pending': '시작 전 경기에 경기 시간 적용',
  'tournament.stage_period_settings.change': '단계 경기 시간 변경',
  'tournament.stage_period_settings.inherit': '단계 경기 시간 기본값 따르기',
  'tournament.composition_period_settings.change': '단계 구성 경기 시간 변경',
  'tournament.substitution_rules.change': '교체 규칙 변경',
  'tournament.group_period_settings.change': '조 경기 시간 변경',
  'tournament.group_period_settings.inherit': '조 경기 시간 기본값 따르기',
  'tournament.match_period_settings.change': '경기별 경기 시간 변경',
  'tournament.match_period_settings.inherit': '경기별 경기 시간 기본값 따르기',
  // 대회 — 참가 신청 · 선수
  'registration.roster_deadline_override_grant': '명단 마감 예외 허용',
  'registration.roster_deadline_override_revoke': '명단 마감 예외 회수',
  'tournament.registration.cancel_reject': '참가 취소 요청 거절',
  'player.add': '선수 추가',
  'player.remove': '선수 제외',
  'player.settings': '선수 설정 변경',
  // 대회 — 대진표
  'tournament.bracket_publish': '대진표 공개',
  'tournament.bracket_publish_schedule': '대진표 공개 예약',
  'tournament.bracket_unpublish': '대진표 공개 취소',
  'tournament.bracket.draft.save': '대진 초안 저장',
  'tournament.bracket.reset': '대진 초기화',
  'tournament.bracket.group.update': '조 수정',
  'tournament.bracket.group.delete': '조 삭제',
  'tournament.bracket.group_team.remove': '조 편성 해제',
  'tournament.bracket.fixture.update': '대진 경기 수정',
  'tournament.bracket.fixture.delete': '대진 경기 삭제',
  'tournament.bracket.fixture.display_labels': '대진 경기 표시 이름 변경',
  'tournament.bracket.fixture.started_team_change': '시작한 경기 팀 변경',
  'tournament.bracket.fixture.swap_sides': '대진 경기 홈·원정 맞바꿈',
  'tournament.fixture.groupTeamSwap': '조 경기 팀 맞바꾸기',
  'tournament.bracket.sources.update': '진출 경로 수정',
  'tournament.bracket.standings.recalculate_auto': '순위 자동 재계산',
  'tournament.bracket.bye.save': '부전승 저장',
  'tournament.bracket.bye.move': '부전승 이동',
  'tournament.bracket.bye.side': '부전승 위치 변경',
  'tournament.bracket.cross_group_round12': '조 교차 1·2라운드 편성',
  'tournament.bracket.assign_finalists': '결선 진출팀 배정',
  'tournament.slot.assign': '슬롯 팀 배정',
  'tournament.slot.random_fill': '슬롯 무작위 채우기',
  'tournament.slots.fill_from_standings': '순위로 슬롯 채우기',
  'tournament.six_team.decide': '6팀 대진 결정',
  'tournament.league.fixtures.reconcile': '리그 대진 재정리',
  // 대회 — 단계 구성
  'tournament.stages.generate': '단계 구성 생성',
  'tournament.stages.structure': '단계 구조 변경',
  'tournament.stages.assign': '단계 팀 배정',
  'tournament.stages.acknowledge_started_correction': '시작된 단계 정정 확인',
  'tournament.stages.rename': '단계 이름 변경',
  'tournament.stages.randomize': '단계 무작위 편성',
  'tournament.stages.automation': '단계 자동 진행 설정',
  'tournament.stages.auto_advance': '단계 자동 진행',
  'tournament.stages.six_team_bye': '6팀 부전승 선택',
  'tournament.stages.six_team_sync': '6팀 대진 동기화',
  'tournament.stages.fixture.remove': '단계 경기 제거',
  'tournament.stages.fixture.replay': '단계 경기 재생성',
  'tournament.stages.fixture.restore': '단계 경기 복원',
  'tournament.stages.fixture.add': '단계 경기 추가',
  'tournament.stage_tie_break.update': '단계 동률 규칙 변경',
  // 대회 — 다중 결선
  'tournament.multi_finals.setup': '다중 결선 설정',
  'tournament.multi_finals.preliminary.update': '다중 결선 예선 설정 수정',
  'tournament.multi_finals.selection': '다중 결선 진출팀 선택',
  'tournament.multi_finals.assign': '다중 결선 팀 배정',
  'tournament.multi_finals.generate': '다중 결선 대진 생성',
  'tournament.multi_finals.reset': '다중 결선 초기화',
  // 대회 — 공지 · 캠페인 · 협찬
  'tournament_announcement.update': '공지 수정',
  'tournament_announcement.delete': '공지 삭제',
  'tournament_campaign.create': '캠페인 생성',
  'tournament_campaign.update': '캠페인 수정',
  'tournament_campaign.status': '캠페인 상태 변경',
  'tournament_sponsor.create': '협찬 등록',
  'tournament_sponsor.update': '협찬 수정',
  'tournament_sponsor.deactivate': '협찬 비활성화',
  // 정규 리그
  'league.schedule_time.create': '일정 시간 추가',
  'league.schedule_time.update': '일정 시간 수정',
  'league_match.create': '정규 리그 생성',
  'league_match.update_settings': '정규 리그 설정 수정',
  'league_match.visibility': '정규 리그 공개 범위 변경',
  'league_match.start': '정규 리그 시작',
  'league_match.revert_to_draft': '정규 리그 초안으로 되돌리기',
  'league_match.hold': '정규 리그 보류',
  'league_match.resume': '정규 리그 재개',
  'league_match.complete': '정규 리그 종료',
  'league_match.revert_completion': '정규 리그 종료 취소',
  'league_match.open_registration': '참가 접수 시작',
  'league_match.close_registration': '참가 접수 마감',
  'league_match.add_team': '참가 팀 추가',
  'league_match.add_previous_season_teams': '지난 시즌 팀 추가',
  'league_match.remove_team': '참가 팀 제외',
  'league_match.apply_template': '리그 대진 템플릿 적용',
  'league_match.generate_fixtures': '리그 대진 생성',
  'league_match.regenerate_fixtures': '리그 대진 재생성',
  'league_match.update_fixture': '리그 경기 수정',
  'league_match.cancel_fixture': '리그 경기 취소',
  'league_match.delete_fixture': '리그 경기 삭제',
  'league_match.swap_fixture_pair': '리그 경기 팀 조합 교환',
  'league_match.swap_fixture_sides': '리그 경기 홈·원정 맞바꿈',
  'league_match.reset_fixtures': '리그 대진 초기화',
  'league_match.record_forfeit': '몰수패 기록',
  'league_match.update_discipline': '리그 징계 기준 수정',
  'league_match.venue_updated': '리그 경기장 변경',
  'league_match.cover_image_updated': '리그 대표 이미지 변경',
  'league_match.entry_fee_updated': '리그 참가비 변경',
  'league_match.link_next_season': '다음 시즌 연결',
  'league_match.unlink_next_season': '다음 시즌 연결 해제',
  'league_series.create': '리그 체계 생성',
  'league_series.update': '리그 체계 수정',
  'league_series.seed_season': '리그 체계 시즌 생성',
  'league_series.commit_promotions': '승강 확정',
  'league_series.convert_independent': '독립 리그로 전환',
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
  team_recruitment: '팀원 모집',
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
  inquiry: '문의',
  inquiry_reply: '문의 답변',
  notice: '공지사항',
  popup: '팝업',
  push: '푸시 알림',
  push_campaign: '발송 캠페인',
  sms_event_log: 'SMS·인증 실패 기록',
  web_push_failure_log: '웹 푸시 실패 기록',
  rental_open_time: '구장 영업시간',
  integration_settings: '연동 설정',
  review_policy_settings: '후기 정책 설정',
  site_info_settings: '사이트 정보 설정',
  managed_terms_policy: '약관 정책',
  managed_terms_document: '약관 문서',
  post_event_review: '경기 후기',
  tournament_review: '대회 후기',
  competition_config: '대회 설정',
  game_side: '경기 참가 팀',
  game_result_revision: '경기 결과',
  tournament_field: '대회 경기장',
  tournament_staff_assignment: '대회 스태프',
  operation_flag: '운영 기능 설정',
  operation_gate: '운영 전환 설정',
  game_operation_job: '자동 처리 작업',
  tournament_slot: '대진 슬롯',
  tournament_campaign: '대회 캠페인',
  tournament_sponsor: '대회 협찬',
  league: '정규 리그',
  league_match: '정규 리그',
  league_series: '리그 체계',
  match_participant: '매치 참가자',
  auth_identity: '로그인 연결',
  user_phone: '회원 휴대폰 번호',
  user_session: '회원 로그인 세션',
  user_profile: '회원 프로필',
  user_region: '회원 활동 지역',
  user_preferences: '회원 선호 설정',
  user_notification_settings: '회원 알림 설정',
  user_theme_settings: '회원 화면 테마 설정',
};

export function adminTargetTypeLabel(targetType: string): string {
  return TARGET_TYPE_LABEL_MAP[targetType] ?? targetType;
}

/** 운영 감사 탭의 대상 필터. 경기 운영 감사에 실제로 기록되는 대상 가운데 자주 찾는 것만 골라요. */
export const OPERATION_AUDIT_FILTER_TARGET_TYPES = [
  'game',
  'team_match',
  'game_side',
  'tournament',
  'tournament_player',
  'tournament_field',
  'tournament_staff_assignment',
  'operation_flag',
] as const;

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
