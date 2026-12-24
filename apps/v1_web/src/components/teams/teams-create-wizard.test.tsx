import { useState } from 'react';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { TEAM_NAME_TAKEN_MESSAGE } from '@/lib/team-error-messages';
import { TEAM_LOGO_PRESETS } from '@/lib/team-logo-presets';
import { clickBack, clickNext } from '@/test/team-create-wizard';
import {
  TeamCreateWizardView,
  type WizardStep,
  levelLabelFromRange,
  levelRangeFromLabel,
  toggleLevelRange,
} from './teams-create-wizard';
import { TEAM_ACTIVITY_MEMO_MAX_LENGTH, TEAM_INTRODUCTION_MAX_LENGTH, TEAM_NAME_MAX_LENGTH } from './teams.limits';
import type { TeamFormViewModel } from './teams.types';

// 홈구장 칸은 장소 검색(React Query)을 쓴다 — 칸 자체는 team-home-place.test.tsx 가 검증한다.
vi.mock('./team-home-place-field', () => ({ TeamHomePlaceField: () => null }));
vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), back: vi.fn() }),
  usePathname: () => '/teams/new',
  useSearchParams: () => new URLSearchParams(),
}));

const REGIONS = [
  { id: 'seoul-all', name: '서울 전체', shortName: '전체', parentName: '서울' },
  { id: 'seoul-seongdong', name: '서울 성동구', shortName: '성동구', parentName: '서울' },
  { id: 'seoul-gwangjin', name: '서울 광진구', shortName: '광진구', parentName: '서울' },
  { id: 'busan-haeundae', name: '부산 해운대구', shortName: '해운대구', parentName: '부산' },
];
const SPORTS = [
  { id: 'sport-futsal', name: '풋살' },
  { id: 'sport-soccer', name: '축구' },
];

type Seed = { uploadImage?: (file: File) => Promise<string>; onTeamChange?: (team: TeamFormViewModel['team']) => void; sportId?: string; regionId?: string; regionPrefilled?: boolean; nameError?: string; error?: string | null; sportsLoading?: boolean };

/** 부모(TeamCreatePageClient)가 하는 일을 흉내 낸다 — 값을 쥐고, 바뀐 모델을 화면에 다시 내려준다. */
function Harness({ seed = {}, onSubmit }: { seed?: Seed; onSubmit: () => void }) {
  const [team, setTeam] = useState<TeamFormViewModel['team']>({
    name: '', logoUrl: TEAM_LOGO_PRESETS[0], coverImageUrl: null, sport: '', region: '', description: '', sports: [],
    city: '', county: '', level: '', genderRule: '성별 무관', activityDays: [], activityFrequency: '',
    activityTimeSlots: [], activityTypes: [], activityMemo: '', capacity: 24, membershipFee: null,
  });
  const [sportId, setSportId] = useState(seed.sportId ?? '');
  const [regionId, setRegionId] = useState(seed.regionId ?? '');
  const [prefilled, setPrefilled] = useState(seed.regionPrefilled ?? false);
  const [step, setStep] = useState<WizardStep>(1);
  seed.onTeamChange?.(team);
  const model: TeamFormViewModel = {
    mode: 'create',
    team: { ...team, sports: SPORTS.filter((sport) => sport.id === sportId).map((sport) => sport.name) },
    form: {
      sportId,
      regionId,
      regions: REGIONS,
      sports: SPORTS,
      joinPolicy: 'approval_required',
      regionPrefilled: prefilled,
      nameError: seed.nameError,
      error: seed.error,
      onFieldChange: (field, value) => setTeam((current) => ({ ...current, [field]: value })),
      onSportChange: setSportId,
      onRegionChange: (next) => { setPrefilled(false); setRegionId(next); },
      onJoinPolicyChange: () => undefined,
      uploadImage: seed.uploadImage,
      onSubmit,
    },
  };
  return <TeamCreateWizardView model={model} step={step} onStepChange={setStep} sportsLoading={seed.sportsLoading} />;
}

function setup(seed: Seed = {}) {
  const onSubmit = vi.fn();
  const view = render(<Harness seed={seed} onSubmit={onSubmit} />);
  return { onSubmit, ...view };
}

const nextButton = () => screen.getAllByRole('button', { name: '다음' })[0];
const stepHeading = (name: string) => screen.getByRole('heading', { name });
const typeName = (value: string) => fireEvent.change(screen.getByLabelText('팀 이름'), { target: { value } });

async function openRegionSheet() {
  fireEvent.click(screen.getByRole('button', { name: /활동 지역/ }));
  return screen.findByRole('dialog', { name: '활동 지역' });
}

describe('레벨 범위 계산', () => {
  it('저장된 글자와 칩 위치를 서로 바꾼다', () => {
    expect(levelRangeFromLabel('')).toBeNull();
    expect(levelRangeFromLabel('초보')).toEqual([1, 1]);
    expect(levelRangeFromLabel('초보-중수')).toEqual([1, 2]);
    expect(levelRangeFromLabel('전체 레벨')).toEqual([0, 3]);
    expect(levelRangeFromLabel('모르는 값')).toBeNull();
    expect(levelLabelFromRange(null)).toBe('');
    expect(levelLabelFromRange([2, 2])).toBe('중수');
    expect(levelLabelFromRange([1, 2])).toBe('초보-중수');
    expect(levelLabelFromRange([0, 3])).toBe('전체 레벨');
  });

  it('고른 칩은 늘 이어진 한 덩어리다', () => {
    expect(toggleLevelRange(null, 1)).toEqual([1, 1]);
    // 바깥 칩은 사이를 채워 넓힌다
    expect(toggleLevelRange([1, 1], 3)).toEqual([1, 3]);
    expect(toggleLevelRange([2, 2], 0)).toEqual([0, 2]);
    // 끝 칩은 줄이고, 하나뿐이면 지운다
    expect(toggleLevelRange([1, 3], 1)).toEqual([2, 3]);
    expect(toggleLevelRange([1, 3], 3)).toEqual([1, 2]);
    expect(toggleLevelRange([2, 2], 2)).toBeNull();
    // 안쪽 칩은 그 칩 하나만 남긴다
    expect(toggleLevelRange([0, 3], 2)).toEqual([2, 2]);
  });
});

describe('팀 만들기 4단계', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  describe('1단계 이름·로고', () => {
    it('로고 아래에 팀 정보 수정과 같은 상단 이미지 칸이 있고, 안 골라도 다음으로 간다', () => {
      setup();
      expect(screen.getByText('상단 이미지')).toBeInTheDocument();
      expect(screen.getByText('팀 상세 상단에 표시되는 대표 이미지예요.')).toBeInTheDocument();
      expect(screen.getByText('상단 이미지를 선택해 주세요')).toBeInTheDocument();
      expect(screen.getByRole('button', { name: '이미지 선택' })).toBeInTheDocument();
      typeName('성수 풋살 크루');
      expect(nextButton()).toBeEnabled();
    });

    it('상단 이미지를 올리면 팀 값에 담기고, 제거하면 비운다', async () => {
      const uploadImage = vi.fn(async () => '/uploads/2026/12/team-cover.png');
      let latest: TeamFormViewModel['team'] | null = null;
      setup({ uploadImage, onTeamChange: (team) => { latest = team; } });
      // 로고 칸 아래에 있는 상단 이미지 칸의 파일 입력(문서 순서상 마지막).
      const input = [...document.querySelectorAll('input[type="file"]')].at(-1) as HTMLInputElement;
      const file = new File(['x'], 'cover.png', { type: 'image/png' });
      fireEvent.change(input, { target: { files: [file] } });
      await waitFor(() => expect(latest?.coverImageUrl).toBe('/uploads/2026/12/team-cover.png'));
      expect(uploadImage).toHaveBeenCalledWith(file);
      fireEvent.click(await screen.findByRole('button', { name: '제거' }));
      await waitFor(() => expect(latest?.coverImageUrl).toBeNull());
    });

    it('1/4단계로 시작하고 이름이 비면 다음이 막힌다', () => {
      setup();
      expect(stepHeading('팀 기본 정보')).toBeInTheDocument();
      expect(screen.getByRole('progressbar', { name: '팀 만들기 1단계/4단계' })).toBeInTheDocument();
      expect(nextButton()).toBeDisabled();
      // 첫 단계에는 이전이 없다 — 나가는 길은 위쪽 뒤로가기·취소뿐이다.
      expect(screen.queryByRole('button', { name: '이전' })).not.toBeInTheDocument();

      typeName('성수 풋살 크루');
      expect(nextButton()).toBeEnabled();
      typeName('   ');
      expect(nextButton()).toBeDisabled();
    });

    it('이름 글자 수는 서버가 세는 방식으로 센다(이모지 하나 = 1자)', () => {
      setup();
      typeName('성수 풋살 크루');
      expect(screen.getByText(`8/${TEAM_NAME_MAX_LENGTH}`)).toBeInTheDocument();
      typeName('성수 크루😀');
      expect(screen.getByText(`6/${TEAM_NAME_MAX_LENGTH}`)).toBeInTheDocument();
    });

    it('이름이 서버 한도를 넘으면 지우지 않고 그대로 두되, 오류로 알리고 다음을 막는다', () => {
      setup();
      typeName('😀'.repeat(TEAM_NAME_MAX_LENGTH));
      expect(screen.getByLabelText('팀 이름')).not.toHaveAttribute('aria-invalid');
      expect(nextButton()).toBeEnabled();

      const overLimit = '😀'.repeat(TEAM_NAME_MAX_LENGTH) + '축구';
      typeName(overLimit);
      expect(screen.getByLabelText('팀 이름')).toHaveValue(overLimit);
      expect(screen.getByLabelText('팀 이름')).toHaveAccessibleDescription(`팀 이름은 ${TEAM_NAME_MAX_LENGTH}자 이내로 적어 주세요`);
      expect(screen.getByLabelText('팀 이름')).toHaveAttribute('aria-invalid', 'true');
      expect(screen.getByText(`${TEAM_NAME_MAX_LENGTH + 2}/${TEAM_NAME_MAX_LENGTH}`)).toBeInTheDocument();
      expect(nextButton()).toBeDisabled();
    });

    it.each([
      { seed: {}, hint: '같은 이름의 팀이 있으면 종목과 활동 지역을 고른 뒤 알려드려요' },
      { seed: { sportId: 'sport-futsal' }, hint: '같은 이름의 팀이 있으면 종목과 활동 지역을 고른 뒤 알려드려요' },
      { seed: { regionId: 'seoul-seongdong' }, hint: '같은 이름의 팀이 있으면 종목과 활동 지역을 고른 뒤 알려드려요' },
      { seed: { sportId: 'sport-futsal', regionId: 'seoul-seongdong' }, hint: '같은 종목·지역에 같은 이름이 있는지 바로 알려드려요' },
    ])('이름 확인 안내는 확인이 실제로 도는 때만 "바로 알려드려요"라고 한다 (%j)', ({ seed, hint }) => {
      setup(seed);
      expect(screen.getByText(hint)).toBeInTheDocument();
      expect(screen.queryAllByText(/알려드려요|확인해요/)).toHaveLength(1);
    });

    it('같은 이름이 이미 있다고 나오면 알려 주고 다음을 막는다', () => {
      setup({ nameError: TEAM_NAME_TAKEN_MESSAGE });
      typeName('성수 풋살 크루');
      expect(screen.getByText('같은 종목·지역에 이미 같은 이름의 팀이 있어요. 이름을 바꿔 주세요.')).toBeInTheDocument();
      expect(screen.getByLabelText('팀 이름')).toHaveAttribute('aria-invalid', 'true');
      expect(nextButton()).toBeDisabled();
    });

    it('기본 로고로 시작하고, 다른 기본 로고를 고를 수 있다', () => {
      setup();
      const presets = within(screen.getByRole('group', { name: '기본 팀 로고 선택' }));
      expect(presets.getByRole('button', { name: '기본 팀 로고 1' })).toHaveAttribute('aria-pressed', 'true');
      fireEvent.click(presets.getByRole('button', { name: '기본 팀 로고 3' }));
      expect(presets.getByRole('button', { name: '기본 팀 로고 3' })).toHaveAttribute('aria-pressed', 'true');
      expect(presets.getByRole('button', { name: '기본 팀 로고 1' })).toHaveAttribute('aria-pressed', 'false');
    });

    it('사진 올리기를 고르면 기본 로고 목록 대신 사진 고르기 버튼을 보인다', () => {
      setup();
      fireEvent.click(screen.getByRole('button', { name: '사진 올리기' }));
      expect(screen.queryByRole('group', { name: '기본 팀 로고 선택' })).not.toBeInTheDocument();
      expect(screen.getByRole('button', { name: '내 사진 고르기' })).toBeInTheDocument();
    });
  });

  describe('2단계 종목·팀 소개', () => {
    function toStepTwo(seed: Seed = {}) {
      const view = setup(seed);
      typeName('성수 풋살 크루');
      fireEvent.click(nextButton());
      return view;
    }

    it('종목을 고르기 전에는 다음이 막히고, 고르면 풀린다', () => {
      toStepTwo();
      expect(stepHeading('종목과 팀 소개')).toBeInTheDocument();
      const sports = within(screen.getByRole('group', { name: '종목 선택' }));
      expect(sports.getAllByRole('button').map((button) => button.getAttribute('aria-pressed'))).toEqual(['false', 'false']);
      expect(nextButton()).toBeDisabled();

      fireEvent.click(sports.getByRole('button', { name: '풋살' }));
      expect(sports.getByRole('button', { name: '풋살' })).toHaveAttribute('aria-pressed', 'true');
      expect(nextButton()).toBeEnabled();
    });

    it('팀매치에서 넘어와 종목이 정해져 있으면 그 종목이 눌린 채로 시작한다', () => {
      toStepTwo({ sportId: 'sport-futsal' });
      expect(screen.getByRole('button', { name: '풋살' })).toHaveAttribute('aria-pressed', 'true');
      expect(nextButton()).toBeEnabled();
    });

    it('종목 목록을 받는 중이면 자리표시를 보이고 다음을 막는다', () => {
      toStepTwo({ sportsLoading: true });
      expect(screen.getByRole('status', { name: '종목 목록 불러오는 중' })).toBeInTheDocument();
      expect(screen.queryByRole('group', { name: '종목 선택' })).not.toBeInTheDocument();
      expect(nextButton()).toBeDisabled();
    });

    it('팀 소개는 여러 줄로 받고 선택 항목이며, 글자 수는 서버가 세는 방식으로 센다', () => {
      toStepTwo();
      const intro = screen.getByLabelText('팀 소개');
      expect(intro.tagName).toBe('TEXTAREA');
      fireEvent.change(intro, { target: { value: '첫 줄\n둘째 줄😀' } });
      expect(intro).toHaveValue('첫 줄\n둘째 줄😀');
      expect(screen.getByText(`9/${TEAM_INTRODUCTION_MAX_LENGTH}`)).toBeInTheDocument();
      expect(screen.getByText('(선택)')).toBeInTheDocument();
    });

    it('소개가 서버 한도를 넘으면 중간에 붙여 넣어도 뒤가 잘리지 않고, 오류로 알리고 다음을 막는다', () => {
      toStepTwo({ sportId: 'sport-futsal' });
      const intro = screen.getByLabelText('팀 소개');
      const original = '가'.repeat(TEAM_INTRODUCTION_MAX_LENGTH);
      fireEvent.change(intro, { target: { value: original } });
      expect(nextButton()).toBeEnabled();

      const pasted = original.slice(0, 1000) + '붙여넣은 문장' + original.slice(1000);
      fireEvent.change(intro, { target: { value: pasted } });

      expect(intro).toHaveValue(pasted);
      expect(intro).toHaveAccessibleDescription(`팀 소개는 ${TEAM_INTRODUCTION_MAX_LENGTH}자 이내로 적어 주세요`);
      expect(nextButton()).toBeDisabled();

      fireEvent.change(intro, { target: { value: original } });
      expect(nextButton()).toBeEnabled();
    });

    it('이전을 누르면 1단계로 돌아가고 입력한 이름이 남아 있다', () => {
      toStepTwo();
      clickBack();
      expect(stepHeading('팀 기본 정보')).toBeInTheDocument();
      expect(screen.getByLabelText('팀 이름')).toHaveValue('성수 풋살 크루');
    });
  });

  describe('3단계 활동 정보', () => {
    function toStepThree(seed: Seed = {}) {
      const view = setup({ sportId: 'sport-futsal', ...seed });
      typeName('성수 풋살 크루');
      fireEvent.click(nextButton());
      fireEvent.click(nextButton());
      return view;
    }

    it('활동 메모가 서버 한도를 넘으면 오류로 알리고 다음을 막는다', () => {
      toStepThree({ regionId: 'seoul-seongdong', regionPrefilled: true });
      const memo = screen.getByLabelText('활동 메모');
      fireEvent.change(memo, { target: { value: '😀'.repeat(TEAM_ACTIVITY_MEMO_MAX_LENGTH) } });
      expect(nextButton()).toBeEnabled();

      fireEvent.change(memo, { target: { value: '😀'.repeat(TEAM_ACTIVITY_MEMO_MAX_LENGTH + 1) } });

      expect(memo).toHaveAccessibleDescription(`활동 메모는 ${TEAM_ACTIVITY_MEMO_MAX_LENGTH}자 이내로 적어 주세요`);
      expect(screen.getByText(`${TEAM_ACTIVITY_MEMO_MAX_LENGTH + 1}/${TEAM_ACTIVITY_MEMO_MAX_LENGTH}`)).toBeInTheDocument();
      expect(nextButton()).toBeDisabled();
    });

    it('지역이 비어 있으면 "지역을 선택해 주세요"와 다음 막힘으로 시작한다', () => {
      toStepThree();
      expect(stepHeading('활동 정보')).toBeInTheDocument();
      const row = screen.getByRole('button', { name: /활동 지역/ });
      expect(row).toHaveTextContent('지역을 선택해 주세요');
      expect(nextButton()).toBeDisabled();
    });

    it('프로필 지역으로 채워져 있으면 "내 활동 지역"으로 보여 주고 다음이 풀려 있다', () => {
      toStepThree({ regionId: 'seoul-seongdong', regionPrefilled: true });
      const row = screen.getByRole('button', { name: /활동 지역/ });
      expect(row).toHaveTextContent('내 활동 지역');
      expect(row).toHaveTextContent('서울 성동구');
      expect(nextButton()).toBeEnabled();
    });

    it('시트에서 시도를 고르면 시군구는 비워 두고, 시군구를 골라야 선택 완료가 눌린다', async () => {
      toStepThree({ regionId: 'seoul-seongdong', regionPrefilled: true });
      const sheet = within(await openRegionSheet());
      const submit = sheet.getByRole('button', { name: '선택 완료' });
      // 열면 지금 고른 시도·시군구가 눌려 있다
      expect(sheet.getByRole('button', { name: '서울' })).toHaveAttribute('aria-pressed', 'true');
      expect(sheet.getByRole('button', { name: '성동구' })).toHaveAttribute('aria-pressed', 'true');
      expect(submit).toBeEnabled();

      fireEvent.click(sheet.getByRole('button', { name: '부산' }));
      expect(sheet.queryByRole('button', { name: '성동구' })).not.toBeInTheDocument();
      expect(sheet.getByRole('button', { name: '해운대구' })).toHaveAttribute('aria-pressed', 'false');
      expect(submit).toBeDisabled();

      fireEvent.click(sheet.getByRole('button', { name: '해운대구' }));
      expect(submit).toBeEnabled();
      fireEvent.click(submit);

      await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
      const row = screen.getByRole('button', { name: /활동 지역/ });
      expect(row).toHaveTextContent('부산 해운대구');
      // 직접 바꿨으니 "내 활동 지역으로 채웠어요" 안내는 사라진다
      expect(row).not.toHaveTextContent('내 활동 지역');
    });

    it('시트를 선택 없이 닫으면 지역은 그대로다', async () => {
      toStepThree({ regionId: 'seoul-seongdong', regionPrefilled: true });
      const sheet = within(await openRegionSheet());
      fireEvent.click(sheet.getByRole('button', { name: '부산' }));
      fireEvent.click(sheet.getByRole('button', { name: '해운대구' }));
      fireEvent.click(sheet.getByRole('button', { name: '닫기' }));

      await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
      expect(screen.getByRole('button', { name: /활동 지역/ })).toHaveTextContent('서울 성동구');
    });

    it('검색하면 시도와 상관없이 맞는 지역만 모아 보여 준다', async () => {
      toStepThree();
      const sheet = within(await openRegionSheet());
      fireEvent.change(sheet.getByRole('searchbox', { name: '지역 검색' }), { target: { value: '해운대' } });
      expect(sheet.queryByRole('group', { name: '시도 선택' })).not.toBeInTheDocument();
      expect(sheet.getByRole('button', { name: '부산 해운대구' })).toBeInTheDocument();
      expect(sheet.queryByRole('button', { name: /성동구/ })).not.toBeInTheDocument();

      fireEvent.change(sheet.getByRole('searchbox', { name: '지역 검색' }), { target: { value: '없는동네' } });
      expect(sheet.getByText('찾는 지역이 없어요.')).toBeInTheDocument();
    });

    it('일정은 모두 선택 사항이라 지역만 있으면 다음으로 간다', () => {
      toStepThree({ regionId: 'seoul-seongdong' });
      expect(nextButton()).toBeEnabled();
    });

    it('요일은 눌러서 켜고 다시 눌러서 끈다 — 평일·주말 같은 묶음 버튼은 없다', () => {
      toStepThree({ regionId: 'seoul-seongdong' });
      const days = within(screen.getByRole('group', { name: '활동 요일' }));
      expect(days.getAllByRole('button').map((button) => button.textContent)).toEqual(['월', '화', '수', '목', '금', '토', '일']);
      fireEvent.click(days.getByRole('button', { name: '화' }));
      expect(days.getByRole('button', { name: '화' })).toHaveAttribute('aria-pressed', 'true');
      fireEvent.click(days.getByRole('button', { name: '화' }));
      expect(days.getByRole('button', { name: '화' })).toHaveAttribute('aria-pressed', 'false');
      expect(screen.queryByRole('button', { name: '평일' })).not.toBeInTheDocument();
      expect(screen.queryByRole('button', { name: '초기화' })).not.toBeInTheDocument();
    });

    it('시간대는 다섯 개, 활동 유형은 여섯 개만 보이고 주 활동 횟수는 없다', () => {
      toStepThree({ regionId: 'seoul-seongdong' });
      const slots = within(screen.getByRole('group', { name: '활동 시간대' }));
      expect(slots.getAllByRole('button').map((button) => button.textContent)).toEqual(['오전', '점심', '오후', '저녁', '심야']);
      const types = within(screen.getByRole('group', { name: '활동 유형' }));
      expect(types.getAllByRole('button').map((button) => button.textContent)).toEqual([
        '정기 모임', '친선 경기', '대회 준비', '훈련/레슨', '자유 참여', '실력 중심',
      ]);
      expect(screen.queryByText('주 활동 횟수')).not.toBeInTheDocument();
    });
  });

  describe('4단계 멤버 정보', () => {
    function toStepFour(seed: Seed = {}) {
      const view = setup({ sportId: 'sport-futsal', regionId: 'seoul-seongdong', ...seed });
      typeName('성수 풋살 크루');
      fireEvent.click(nextButton());
      fireEvent.click(nextButton());
      fireEvent.click(nextButton());
      return view;
    }

    it('마지막 단계의 버튼은 "팀 만들기"이고, 누르면 만들기를 요청한다', () => {
      const { onSubmit } = toStepFour();
      expect(stepHeading('멤버 정보')).toBeInTheDocument();
      expect(screen.queryByRole('button', { name: '다음' })).not.toBeInTheDocument();
      fireEvent.click(screen.getAllByRole('button', { name: '팀 만들기' })[0]);
      expect(onSubmit).toHaveBeenCalledTimes(1);
    });

    it('성별 조건은 성별 무관·남·여이고 성별 무관으로 시작한다', () => {
      toStepFour();
      const gender = within(screen.getByRole('group', { name: '성별 조건 선택' }));
      expect(gender.getAllByRole('button').map((button) => button.textContent)).toEqual(['성별 무관', '남', '여']);
      expect(gender.getByRole('button', { name: '성별 무관' })).toHaveAttribute('aria-pressed', 'true');
      fireEvent.click(gender.getByRole('button', { name: '여' }));
      expect(gender.getByRole('button', { name: '여' })).toHaveAttribute('aria-pressed', 'true');
      expect(gender.getByRole('button', { name: '성별 무관' })).toHaveAttribute('aria-pressed', 'false');
    });

    it('레벨 칩은 이어진 범위로 눌리고, 네 단계를 모두 누르면 전체 레벨이다', () => {
      toStepFour();
      const level = within(screen.getByRole('group', { name: '팀 레벨 선택' }));
      const pressed = () => level.getAllByRole('button').map((button) => button.getAttribute('aria-pressed'));
      expect(level.getAllByRole('button').map((button) => button.textContent)).toEqual(['입문', '초보', '중수', '고수']);
      expect(pressed()).toEqual(['false', 'false', 'false', 'false']);
      expect(screen.queryByRole('button', { name: '전체 레벨' })).not.toBeInTheDocument();

      fireEvent.click(level.getByRole('button', { name: '초보' }));
      fireEvent.click(level.getByRole('button', { name: '고수' }));
      expect(pressed()).toEqual(['false', 'true', 'true', 'true']);
      fireEvent.click(level.getByRole('button', { name: '입문' }));
      expect(pressed()).toEqual(['true', 'true', 'true', 'true']);
    });

    it('정원과 회비는 선택 항목이고 처음부터 값이 있다', () => {
      toStepFour();
      expect(screen.getByRole('combobox', { name: '정원' })).toHaveValue('24');
      expect(screen.getByRole('button', { name: '없음' })).toBeInTheDocument();
      expect(screen.getAllByText('(선택)').length).toBeGreaterThanOrEqual(3);
    });

    it('마지막 단계에서 이름이 겹친 걸 알게 되면 요청하지 않고 1단계로 돌려보낸다', () => {
      const { onSubmit, rerender } = toStepFour();
      rerender(<Harness seed={{ sportId: 'sport-futsal', regionId: 'seoul-seongdong', nameError: TEAM_NAME_TAKEN_MESSAGE }} onSubmit={onSubmit} />);
      fireEvent.click(screen.getAllByRole('button', { name: '팀 만들기' })[0]);
      expect(onSubmit).not.toHaveBeenCalled();
      expect(stepHeading('팀 기본 정보')).toBeInTheDocument();
    });

    it('3단계에서 이름이 겹친 걸 알게 되면 다음을 눌러도 4단계로 가지 않고 1단계로 돌려보낸다', () => {
      const { rerender, onSubmit } = setup({ sportId: 'sport-futsal', regionId: 'seoul-seongdong' });
      typeName('성수 풋살 크루');
      fireEvent.click(nextButton());
      fireEvent.click(nextButton());
      expect(stepHeading('활동 정보')).toBeInTheDocument();

      // 종목·지역이 정해진 뒤에야 서버가 같은 이름을 알려 준다
      rerender(<Harness seed={{ sportId: 'sport-futsal', regionId: 'seoul-seongdong', nameError: TEAM_NAME_TAKEN_MESSAGE }} onSubmit={onSubmit} />);
      fireEvent.click(nextButton());
      expect(stepHeading('팀 기본 정보')).toBeInTheDocument();
      expect(screen.getByText('같은 종목·지역에 이미 같은 이름의 팀이 있어요. 이름을 바꿔 주세요.')).toBeInTheDocument();
    });

    it('서버가 이름 중복으로 거절하면 1단계로 돌아가 그 이유를 보여 준다', async () => {
      const { onSubmit, rerender } = toStepFour();
      rerender(<Harness seed={{ sportId: 'sport-futsal', regionId: 'seoul-seongdong', error: TEAM_NAME_TAKEN_MESSAGE }} onSubmit={onSubmit} />);
      await waitFor(() => expect(stepHeading('팀 기본 정보')).toBeInTheDocument());
      expect(screen.getByRole('alert')).toHaveTextContent(TEAM_NAME_TAKEN_MESSAGE);
    });

    it('다른 이유로 거절되면 4단계에 머물며 오류 카드를 보여 준다', () => {
      const { onSubmit, rerender } = toStepFour();
      rerender(<Harness seed={{ sportId: 'sport-futsal', regionId: 'seoul-seongdong', error: '서버에서 문제가 생겼어요.' }} onSubmit={onSubmit} />);
      expect(stepHeading('멤버 정보')).toBeInTheDocument();
      expect(screen.getByRole('alert')).toHaveTextContent('서버에서 문제가 생겼어요.');
      expect(screen.getByText('만들 수 없어요')).toBeInTheDocument();
    });

    it('이전을 누르면 3단계로 돌아가고 고른 지역이 남아 있다', () => {
      toStepFour();
      clickBack();
      expect(stepHeading('활동 정보')).toBeInTheDocument();
      expect(screen.getByRole('button', { name: /활동 지역/ })).toHaveTextContent('서울 성동구');
    });
  });

  it('다음 단계로 넘어가면 단계 제목으로 초점을 옮긴다', async () => {
    setup();
    typeName('성수 풋살 크루');
    await clickNext();
    await waitFor(() => expect(stepHeading('종목과 팀 소개')).toHaveFocus());
  });
});
