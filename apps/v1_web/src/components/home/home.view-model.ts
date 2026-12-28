import type { HomeViewModel } from './home.types';

export function getHomeViewModel(): HomeViewModel {
  return {
    // 이 함수는 로그인 전/디자인용 정적 모델이다 -- 배너는 전부 인증 사용자 대상이라
    // 여기서는 아무것도 보여주지 않는다(실제 판정은 home-client 가 한다).
    bannerDecision: { showPhoneVerify: false, nudge: null, deferred: [] },
    signedOut: false,
    network: false,
    hasNewNotification: true,
    chatUnreadCount: 4,
    chatHref: '/chat',
    popup: null,
    notices: [
      { id: 'notice-1', title: '이번 주 고정 공지', summary: '주말 경기장 혼잡 시간과 체크인 안내', trailing: '오늘' },
      { id: 'notice-2', title: '매너 점수 업데이트', summary: '경기 후 리뷰 반영 기준 안내', trailing: '어제' },
      { id: 'notice-3', title: '비 예보 경기 안내', summary: '우천 시 취소/환불 기준 확인', trailing: '5월 2일' },
    ],
  };
}
