import type {
  TeamMatchCreateStep,
  TeamMatchCreateViewModel,
  TeamMatchDetailMode,
  TeamMatchDetailViewModel,
  TeamMatchListViewModel,
  TeamMatchStateViewModel,
} from './team-matches.types';
import { describeDetailLoadError } from '@/lib/detail-load-error';

// 이 배열은 (a) 목록/상세 API 응답이 도착하기 전 로딩 스켈레톤 값, (b) team-matches-page.test.tsx의
// 순수 프레젠테이션 렌더 픽스처, 이 두 용도로만 쓴다. 실제 매치가 로드된 뒤에는
// team-matches-client.tsx가 이 목업으로 빈 필드를 채우면 안 된다 — cost/opponentCost/manner/wins/
// description/applicantTeams를 여기 값으로 폴백시켰다가 서로 다른 매치가 전부 동일한
// "상대팀 부담금 140,000원 · 매너 4.8"을 보여주는 실사고가 있었다(alpha 실측). API가 해당 값을
// 안 주면 그 정보를 감추거나(설명/주소/신청팀) 안전한 중립값(비용 0원, 매너/승수 0)을 쓰고,
// 이 배열의 숫자를 다시 끌어오지 않는다 — team-matches-client.tsx의 toTeamMatch()/parseCostNote()/
// toApplicantTeamsWithActions() 참고.
const teamMatches = [
  { id: 'team-match-1', title: 'FC 발빠른놈들 vs 상대팀 구합니다', imageUrl: '/mock/generated/team-huddle.webp', sport: '축구', hostTeam: 'FC 발빠른놈들', venue: '상암 월드컵 A구장', region: '서울 마포', date: '5월 11일 일', time: '09:00', startsAt: '2025-05-11T00:00:00.000Z', endTime: '11:00', format: '11:11', grade: 'A', style: '친선', cost: 280000, opponentCost: 140000, uniform: '빨강', gender: '성별 무관', manner: 4.8, wins: 23, opponentTeam: null, status: 'open' as const, closed: false },
  { id: 'team-match-2', title: '주말 친선 풋살 상대 구해요', imageUrl: '/mock/generated/futsal-rooftop.webp', sport: '풋살', hostTeam: '다이나믹 FS', venue: '신도림 풋살파크', region: '서울 구로', date: '5월 12일 월', time: '20:00', startsAt: '2025-05-12T11:00:00.000Z', endTime: '22:00', format: '5:5', grade: 'B', style: '매너 중시', cost: 80000, opponentCost: 0, uniform: '파랑', gender: '남', manner: 4.6, wins: 15, opponentTeam: null, status: 'pending' as const, closed: false },
  { id: 'team-match-3', title: '평일 저녁 6:6 풋살 교환매치', imageUrl: '/mock/generated/team-huddle.webp', sport: '풋살', hostTeam: '퇴근후풋살', venue: '잠실종합운동장 풋살장', region: '서울 송파', date: '5월 14일 수', time: '19:30', startsAt: '2025-05-14T10:30:00.000Z', endTime: '21:30', format: '6:6', grade: 'C', style: '교환매치', cost: 60000, opponentCost: 30000, uniform: '검정', gender: '여', manner: 4.7, wins: 11, opponentTeam: '퇴근후풋살 라이벌', status: 'approved' as const, closed: false },
  { id: 'team-match-4', title: '내 팀이 만든 강남 풋살 매치', imageUrl: '/mock/generated/futsal-rooftop.webp', sport: '풋살', hostTeam: '강남 러너스 FS', venue: '강남 실내풋살장', region: '서울 강남', date: '5월 15일 목', time: '21:00', startsAt: '2025-05-15T12:00:00.000Z', endTime: '23:00', format: '5:5', grade: 'B', style: '친선', cost: 100000, opponentCost: 50000, uniform: '흰색', gender: '성별 무관', manner: 4.9, wins: 19, opponentTeam: null, status: 'mine' as const, closed: false },
];

// 취소 화면은 실데이터 전용이라 로딩 골격(목업)에 취소 변형은 없다.
type SkeletonMode = Exclude<TeamMatchDetailMode, 'cancelled'>;

const teamMatchDetailByMode: Record<SkeletonMode, (typeof teamMatches)[number]> = {
  default: teamMatches[0],
  pending: teamMatches[1],
  approved: teamMatches[2],
  mine: teamMatches[3],
};

const detailCopy: Record<SkeletonMode, Pick<TeamMatchDetailViewModel['match'], 'description' | 'applicantTeams'> & { address: string }> = {
  default: {
    description: '우리 팀 홈구장에서 친선 팀매치를 진행해요. 상대팀은 신청 후 팀 정보와 등급을 확인해 승인해요.',
    address: '서울 마포구 월드컵로 240',
    applicantTeams: [
      { name: '성수 러너스 FC', meta: 'B등급 · 매너 4.9 · 18명', status: '신청 가능' },
      { name: '마포 애슬레틱', meta: 'A등급 · 매너 4.7 · 21명', status: '검토 전' },
    ],
  },
  pending: {
    description: '우리 팀 신청이 접수된 팀매치예요. 홈팀이 팀 정보, 매너, 전적을 확인한 뒤 승인 여부를 결정해요.',
    address: '서울 구로구 새말로 97',
    applicantTeams: [
      { name: '우리 팀', meta: '신청 완료 · 홈팀 검토 대기', status: '승인 대기' },
      { name: '다이나믹 FS', meta: '홈팀 · 매너 4.6 · 15승', status: '검토 중' },
    ],
  },
  approved: {
    description: '상대팀 승인이 완료된 팀매치예요. 경기 전 팀 채팅과 준비물 안내를 계속 확인할 수 있어요.',
    address: '서울 송파구 올림픽로 25',
    applicantTeams: [
      { name: '우리 팀', meta: '승인된 상대팀 · 참가 확정', status: '승인 완료' },
      { name: '퇴근후풋살', meta: '홈팀 · 매너 4.7 · 11승', status: '확정' },
    ],
  },
  mine: {
    description: '내 팀이 만든 팀매치예요. 신청팀을 승인하거나 거절하고, 필요하면 경기 조건을 수정할 수 있어요.',
    address: '서울 강남구 테헤란로 120',
    applicantTeams: [
      { name: '서초 풋살클럽', meta: 'B등급 · 매너 4.8 · 16명', status: '승인 대기' },
      { name: '마포 애슬레틱', meta: 'A등급 · 매너 4.7 · 21명', status: '검토 중' },
      { name: '성수 러너스 FC', meta: 'B등급 · 매너 4.9 · 18명', status: '승인 완료' },
    ],
  },
};

const draft = {
  title: '',
  description: '',
  grade: '',
  format: '',
  style: [] as string[],
  uniform: '',
  opponentTeam: null,
  gender: '성별 무관',
  imageUrl: '',
  listImageUrl: '',
  cost: null,
  opponentCost: null,
  place: null,
  date: '',
  startTime: '',
  endTime: '',
  deadlineDate: '',
  deadlineTime: '',
  teamFoulThreshold: '',
};

export function getTeamMatchListViewModel(): TeamMatchListViewModel {
  return {
    query: '',
    filterCount: 0,
    sports: [
      { key: 'all', label: '전체', count: teamMatches.length, active: true },
      { key: 'futsal', label: '풋살', count: 12 },
      { key: 'soccer', label: '축구', count: 8 },
      { key: 'running', label: '러닝', count: 3 },
      { key: 'swimming', label: '수영', count: 2 },
    ],
    summary: { count: 0, today: 0, urgent: 0 },
    matches: teamMatches,
  };
}

export function getTeamMatchStateViewModel(state: 'empty' | 'error'): TeamMatchStateViewModel {
  const base = getTeamMatchListViewModel();
  const copy = {
    empty: {
      title: '조건에 맞는 팀매치가 없어요',
      description: '종목, 지역, 등급 조건을 줄이면 신청 가능한 팀매치를 다시 볼 수 있어요.',
      matches: [],
    },
    error: {
      title: '팀매치 목록을 불러오지 못했어요',
      description: '일시적으로 목록을 불러오지 못했어요. 잠시 후 다시 시도해 주세요.',
      matches: [],
    },
  }[state];

  return {
    ...base,
    state,
    title: copy.title,
    description: copy.description,
    matches: copy.matches,
    summary: {
      ...base.summary,
      count: copy.matches.length,
    },
  };
}

/** 팀매치 한 건을 못 불러왔을 때의 화면 모델 — 목록 오류 문구를 그대로 쓰지 않고 오류 종류별로 안내한다. */
export function getTeamMatchDetailErrorViewModel(error: unknown, retry: () => void): TeamMatchStateViewModel {
  const { title, description, retryable } = describeDetailLoadError(error, '팀매치');
  return { ...getTeamMatchStateViewModel('error'), title, description, retry: retryable ? retry : undefined };
}

export function getTeamMatchDetailViewModel(mode: SkeletonMode = 'default'): TeamMatchDetailViewModel {
  const match = teamMatchDetailByMode[mode];
  const { address, ...description } = detailCopy[mode];
  return {
    mode,
    match: {
      ...match,
      ...description,
      place: { name: match.venue, address, latitude: null, longitude: null, provider: null, providerPlaceId: null },
    },
  };
}

export function getTeamMatchCreateViewModel(step: TeamMatchCreateStep): TeamMatchCreateViewModel {
  return {
    step,
    selectedTeam: '다이나믹 FS',
    selectedSport: '풋살',
    teams: [
      { name: 'FC 발빠른놈들', sport: '축구', members: 24, role: '팀장' },
      { name: '다이나믹 FS', sport: '풋살', members: 14, role: '매니저', selected: true },
      { name: '강남 러너스', sport: '러닝', members: 12, role: '멤버 · 팀장·매니저만 매치 생성 가능' },
    ],
    sports: ['축구', '풋살', '러닝', '수영'],
    draft,
  };
}
