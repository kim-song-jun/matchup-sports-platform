import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { V1ApiError } from '@/lib/api-client';
import type { V1TeamDetail } from '@/types/api';
import { walkToLastStep } from '@/test/team-create-wizard';
import { TeamCreatePageClient, TeamEditPageClient } from './teams-form-client';

const api = vi.hoisted(() => ({
  detail: vi.fn(), update: vi.fn(), create: vi.fn(), push: vi.fn(), confirm: vi.fn(),
}));

// 홈구장 칸은 장소 검색(React Query)을 쓴다 — 칸 자체는 team-home-place.test.tsx 가 검증한다.
vi.mock('./team-home-place-field', () => ({ TeamHomePlaceField: () => null }));
vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: api.push, replace: vi.fn() }),
  usePathname: () => '/teams/team-futsal/edit',
  useSearchParams: () => new URLSearchParams(),
}));
vi.mock('@/components/v1-ui/confirm-modal', () => ({
  useConfirm: () => ({ confirm: api.confirm, ConfirmModal: null }),
}));
vi.mock('@/hooks/use-v1-api', () => ({
  useV1TeamDetail: api.detail,
  useV1UpdateTeam: () => ({ mutateAsync: api.update, isPending: false }),
  useV1CreateTeam: () => ({ mutateAsync: api.create, isPending: false }),
  useV1UploadImages: () => ({ mutateAsync: vi.fn(), isPending: false }),
  useV1MasterRegions: () => ({ data: [{ id: 'region-seoul', name: '서울', parentId: null, level: 1 }] }),
  useV1MasterSports: () => ({ data: [{ id: 'sport-futsal', name: '풋살' }], isPending: false }),
  useV1Profile: () => ({ data: { regions: [] }, isPending: false }),
  useV1TeamNameAvailability: () => ({ data: undefined }),
}));

type LevelSource = Pick<V1TeamDetail['profile'], 'levelLabel' | 'skillLevelText' | 'minLevel' | 'maxLevel'>;
const unset: LevelSource = { levelLabel: null, skillLevelText: null, minLevel: null, maxLevel: null };

function teamWithLevel(level: LevelSource) {
  api.detail.mockReturnValue({
    data: {
      teamId: 'team-futsal', name: '레벨 보존 팀', sport: { sportId: 'sport-futsal', name: '풋살' },
      region: { regionId: 'region-seoul', name: '서울', parentName: null },
      profile: {
        logoUrl: null, coverImageUrl: null, introduction: '원래 소개', activityAreaText: null,
        activityDays: [], activityFrequency: null, activityTimeSlots: [], activityTypes: [], activityMemo: null,
        genderRule: '성별 무관', memberGoalCount: null, joinPolicy: 'approval_required', ...level,
      },
      memberCount: 1, membersVisibilityEnabled: false, version: 'version-1', viewer: { role: 'owner' },
    },
    isError: false, isLoading: false,
  });
}

async function editIntroduction() {
  render(<TeamEditPageClient teamId="team-futsal" />);
  const introduction = await screen.findByRole('textbox', { name: '팀 소개' });
  await waitFor(() => expect(introduction).toHaveValue('원래 소개'));
  fireEvent.change(introduction, { target: { value: '소개만 고쳤어요' } });
}

function save() {
  fireEvent.click(screen.getAllByRole('button', { name: '저장' })[0]);
}

function levelChips() {
  return within(screen.getByRole('group', { name: '팀 레벨 선택' }));
}

function press(...labels: string[]) {
  for (const label of labels) fireEvent.click(levelChips().getByRole('button', { name: label }));
}

function pressed() {
  return levelChips().queryAllByRole('button', { pressed: true }).map((button) => button.textContent);
}

describe('팀 레벨 편집 — 실제 client와 공용 폼 렌더', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    window.history.replaceState({}, '', '/teams/team-futsal/edit');
    api.confirm.mockResolvedValue(false);
    api.update.mockResolvedValue({ teamId: 'team-futsal', detailRoute: '/teams/team-futsal' });
    api.create.mockResolvedValue({ teamId: 'new-team', detailRoute: '/teams/new-team' });
    teamWithLevel(unset);
  });

  it.each([
    ['미설정', unset],
    ['단일', { levelLabel: '중수', skillLevelText: null, minLevel: { code: 'intermediate', name: '중수' }, maxLevel: { code: 'intermediate', name: '중수' } }],
    ['범위', { levelLabel: '초보-중수', skillLevelText: null, minLevel: { code: 'novice', name: '초보' }, maxLevel: { code: 'intermediate', name: '중수' } }],
    ['전체 범위', { levelLabel: '입문-고수', skillLevelText: '전체 레벨', minLevel: { code: 'beginner', name: '입문' }, maxLevel: { code: 'advanced', name: '고수' } }],
    ['자유 텍스트', { levelLabel: '즐겁게 함께 운동', skillLevelText: '즐겁게 함께 운동', minLevel: null, maxLevel: null }],
  ] satisfies Array<[string, LevelSource]>)('%s 레벨을 건드리지 않은 소개 저장은 원본 코드·텍스트를 보존한다', async (_label, level) => {
    teamWithLevel(level);
    await editIntroduction();
    save();
    save();

    await waitFor(() => expect(api.update).toHaveBeenCalledWith(expect.objectContaining({
      introduction: '소개만 고쳤어요', version: 'version-1', memberGoalCount: null,
      skillLevelText: level.skillLevelText, minLevelCode: level.minLevel?.code ?? null, maxLevelCode: level.maxLevel?.code ?? null,
    })));
    await waitFor(() => expect(api.push).toHaveBeenCalledWith('/teams/team-futsal'));
    expect(api.update).toHaveBeenCalledTimes(1);
  });

  it('미설정 레벨은 칩과 미리보기에서 미설정으로 표시한다', async () => {
    await editIntroduction();
    expect(pressed()).toEqual([]);
    expect(screen.getByText('고르지 않으면 미설정이에요.')).toBeInTheDocument();
    expect(within(screen.getByRole('complementary', { name: '팀 미리보기' })).getByText('레벨 미설정')).toBeInTheDocument();
  });

  it('칩으로 못 나타내는 저장 문구는 글자로 보여 준다', async () => {
    teamWithLevel({ levelLabel: '즐겁게 함께 운동', skillLevelText: '즐겁게 함께 운동', minLevel: null, maxLevel: null });
    await editIntroduction();
    expect(pressed()).toEqual([]);
    expect(screen.getByText('지금 저장된 레벨: 즐겁게 함께 운동 · 칩을 고르면 바뀌어요.')).toBeInTheDocument();
  });

  it.each([
    { picks: ['입문', '고수'], text: '전체 레벨', minLevelCode: 'beginner', maxLevelCode: 'advanced' },
    { picks: ['중수'], text: '중수', minLevelCode: 'intermediate', maxLevelCode: 'intermediate' },
    { picks: ['초보', '중수'], text: '초보-중수', minLevelCode: 'novice', maxLevelCode: 'intermediate' },
  ])('미설정에서 $text 를 직접 선택하면 해당 코드 범위를 저장한다', async ({ picks, text, minLevelCode, maxLevelCode }) => {
    await editIntroduction();
    press(...picks);
    save();
    await waitFor(() => expect(api.update).toHaveBeenCalledWith(expect.objectContaining({ skillLevelText: text, minLevelCode, maxLevelCode })));
  });

  it('저장된 범위는 칩으로 보이고, 끝 칩부터 눌러 명시적으로 미설정으로 바꿀 수 있다', async () => {
    teamWithLevel({ levelLabel: '입문-중수', skillLevelText: null, minLevel: { code: 'beginner', name: '입문' }, maxLevel: { code: 'intermediate', name: '중수' } });
    await editIntroduction();
    expect(pressed()).toEqual(['입문', '초보', '중수']);
    press('중수', '초보', '입문');
    expect(pressed()).toEqual([]);
    save();
    await waitFor(() => expect(api.update).toHaveBeenCalledWith(expect.objectContaining({ skillLevelText: null, minLevelCode: null, maxLevelCode: null })));
  });

  it('전체→단일→전체 연속 선택 뒤 최종 선택만 저장한다', async () => {
    await editIntroduction();
    press('입문', '고수', '중수');
    expect(pressed()).toEqual(['중수']);
    press('입문', '고수');
    save();
    await waitFor(() => expect(api.update).toHaveBeenCalledWith(expect.objectContaining({ skillLevelText: '전체 레벨', minLevelCode: 'beginner', maxLevelCode: 'advanced' })));
    expect(api.update).toHaveBeenCalledTimes(1);
  });

  it('version이 바뀌지 않은 일시500 후 소개 재시도는 원본 null을 보존한다', async () => {
    api.update.mockRejectedValueOnce(new V1ApiError({ status: 'error', statusCode: 500, code: 'INTERNAL_ERROR', message: 'temporary failure before update', timestamp: '2026-10-02T00:00:00Z' }));
    await editIntroduction();
    save();
    expect(await screen.findByRole('alert')).toBeInTheDocument();
    expect(api.push).not.toHaveBeenCalled();
    save();
    await waitFor(() => expect(api.update).toHaveBeenCalledTimes(2));
    for (const [payload] of api.update.mock.calls) expect(payload).toMatchObject({ skillLevelText: null, minLevelCode: null, maxLevelCode: null });
    await waitFor(() => expect(api.push).toHaveBeenCalledWith('/teams/team-futsal'));
  });

  it('소개와 레벨을 고친 뒤 취소 확인에서 머물면 저장 요청 없이 초안을 유지한다', async () => {
    await editIntroduction();
    press('입문', '고수');
    fireEvent.click(screen.getAllByRole('link', { name: '취소' })[0]);
    await waitFor(() => expect(api.confirm).toHaveBeenCalled());
    expect(api.update).not.toHaveBeenCalled();
    expect(pressed()).toEqual(['입문', '초보', '중수', '고수']);
    expect(screen.getByRole('textbox', { name: '팀 소개' })).toHaveValue('소개만 고쳤어요');
  });

  it('팀 만들기에서 레벨을 고르지 않으면 기존처럼 전체 범위 코드로 저장한다', async () => {
    render(<TeamCreatePageClient />);
    await walkToLastStep();
    const group = screen.getByRole('group', { name: '팀 레벨 선택' });
    expect(within(group).getAllByRole('button').map((button) => button.getAttribute('aria-pressed'))).toEqual(['false', 'false', 'false', 'false']);
    fireEvent.click(screen.getAllByRole('button', { name: '팀 만들기' })[0]);
    await waitFor(() => expect(api.create).toHaveBeenCalledWith(expect.objectContaining({ skillLevelText: null, minLevelCode: 'beginner', maxLevelCode: 'advanced' })));
  });

  it.each([
    { picks: ['초보'], text: '초보', min: 'novice', max: 'novice' },
    { picks: ['초보', '중수'], text: '초보-중수', min: 'novice', max: 'intermediate' },
    { picks: ['입문', '초보', '중수'], text: '입문-중수', min: 'beginner', max: 'intermediate' },
    { picks: ['입문', '고수'], text: '전체 레벨', min: 'beginner', max: 'advanced' },
  ])('팀 만들기에서 레벨 칩 $picks 를 고르면 "$text" 범위로 저장한다', async ({ picks, text, min, max }) => {
    render(<TeamCreatePageClient />);
    await walkToLastStep();
    const group = screen.getByRole('group', { name: '팀 레벨 선택' });
    for (const label of picks) fireEvent.click(within(group).getByRole('button', { name: label }));
    fireEvent.click(screen.getAllByRole('button', { name: '팀 만들기' })[0]);
    await waitFor(() => expect(api.create).toHaveBeenCalledWith(expect.objectContaining({ skillLevelText: text, minLevelCode: min, maxLevelCode: max })));
  });
});
