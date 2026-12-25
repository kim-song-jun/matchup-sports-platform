import { http, HttpResponse } from 'msw';
import type { V1PrivacyNotice, V1PrivacyNoticeStatus } from '@/types/api';

/** 처리방침 변경 안내 — `docs/api/domains/auth.md` "Privacy policy change notice" 계약. 기본값은 안내 없음. */
const api = '*/api/v1';
const NOW = '2026-12-20T03:00:00.000Z';

export function privacyNoticeFixture(overrides: Partial<V1PrivacyNotice> = {}): V1PrivacyNotice {
  return {
    documentId: 'a1200000-0000-4000-8000-000000000004',
    policyCode: 'privacy_policy',
    version: 'v1.9',
    title: '개인정보처리방침',
    effectiveAt: '2026-12-19T15:00:00.000Z',
    changeSummary: '부정 이용 방지 기록·접속 기록 보관, 카카오 알림톡 발송 위탁, 이용 기록과 통계, 광고성 정보 수신 동의(선택)',
    items: [
      { icon: 'shield', title: '부정 이용 방지 기록', body: '인증번호 발송 횟수와 로그인 시도를 30일 보관해요. 번호·이메일은 원래 값으로 되돌릴 수 없게 바꿔(해시) 저장해요.' },
      { icon: 'server', title: '접속 기록 보관', body: '서버 접속 기록은 90일, 웹 방화벽(나쁜 접속을 막는 보안 장치)이 막은 기록은 30일 보관해요. 방화벽 기록은 미국 서버에 있어요.' },
      { icon: 'message', title: '카카오 알림톡 발송', body: '경기 안내를 알림톡으로 보내요. 발송은 솔라피·카카오가 대신 맡아요(위탁).' },
      { icon: 'chart', title: '이용 기록과 통계', body: '앱을 쓴 날짜(90일 보관)와 푸시 알림을 연 시각을 기록해요. 통계에는 누군지 바로 알 수 없게 바꾼 회원 번호(가명 처리)를 써요.' },
      { icon: 'megaphone', title: '광고성 정보는 선택', body: '이벤트·대회 혜택 알림은 받을지 고를 수 있어요. 내 정보 > 알림 설정에서 언제든 끌 수 있어요.' },
    ],
    ...overrides,
  };
}

export function privacyNoticeResponse(notice: V1PrivacyNotice | null): V1PrivacyNoticeStatus {
  return { required: notice !== null, notice };
}

export const v1PrivacyNoticeMswHandlers = [
  http.get(`${api}/terms/privacy-notice`, () =>
    HttpResponse.json({ status: 'success', data: privacyNoticeResponse(null), timestamp: NOW })),
  http.post(`${api}/terms/privacy-notice/acknowledge`, async ({ request }) => {
    const body = (await request.json()) as { documentId?: unknown };
    if (typeof body.documentId !== 'string') {
      return HttpResponse.json(
        { status: 'error', statusCode: 400, code: 'VALIDATION_ERROR', message: '입력값을 확인해 주세요.', timestamp: NOW },
        { status: 400 },
      );
    }
    return HttpResponse.json({ status: 'success', data: { documentId: body.documentId, acknowledgedAt: NOW }, timestamp: NOW });
  }),
];
