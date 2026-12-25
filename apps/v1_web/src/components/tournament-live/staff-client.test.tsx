import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { StaffClient } from './staff-client';
import type { V1TournamentStaffAssignment, V1TournamentStaffRole } from '@/types/api';

const mocks = vi.hoisted(() => ({
  useTournamentOpsRole: vi.fn(),
  grantMutate: vi.fn(),
  revokeMutate: vi.fn(),
  createFieldMutate: vi.fn(),
  updateFieldMutate: vi.fn(),
  importFieldPlacesMutate: vi.fn(),
  // 테스트마다 필드 목록을 바꿀 수 있게 한다(빈 목록 케이스가 이 이슈의 핵심).
  fieldsResult: vi.fn(() => ({ data: { items: [{ id: 'field-1', name: '1번 코트', version: 1, active: true }] } })),
  // 배정 현황 목록. 빈 목록 상태를 보려고 테스트마다 바꾼다.
  staffRows: [] as unknown[],
  // Kind of the tournament the grant dialog is open for; undefined means unknown (treated as a tournament).
  tournamentKind: undefined as string | undefined,
  // 스태프 배정 후보 검색. 배정 폼이 UUID 직접 입력에서 닉네임 검색으로 바뀌며 추가됐다.
  candidateSearchResult: vi.fn(() => ({
    data: { items: [{ id: 'user-seungmin', nickname: '이승민', displayName: null, maskedEmail: 'se***@example.com' }] },
    isError: false,
    isFetching: false,
  })),
}));

vi.mock('@/components/tournament-ops/role-context', () => ({
  useTournamentOpsRole: () => mocks.useTournamentOpsRole(),
}));

const DIRECTOR_ROW: V1TournamentStaffAssignment = {
  id: 'assignment-director',
  tournamentId: 't-1',
  userId: 'director-user-id',
  role: 'TOURNAMENT_DIRECTOR',
  fieldId: null,
  fixtureIds: [],
  version: 0,
  expiresAt: null,
  revokedAt: null,
  grantedByUserId: null,
  createdAt: '2026-08-01T00:00:00.000Z',
  nickname: '디렉터윤',
};

const FIELD_OPERATOR_ROW: V1TournamentStaffAssignment = {
  id: 'assignment-field-op',
  tournamentId: 't-1',
  userId: 'field-op-user-id',
  role: 'FIELD_OPERATOR',
  fieldId: 'field-1',
  fixtureIds: [],
  version: 2,
  expiresAt: null,
  revokedAt: null,
  grantedByUserId: 'director-user-id',
  createdAt: '2026-08-01T00:00:00.000Z',
};

vi.mock('@/hooks/use-v1-api', () => ({
  useV1ImportTournamentFieldPlaces: () => ({ mutate: mocks.importFieldPlacesMutate, isPending: false }),
  useV1TournamentStaffAssignments: () => ({
    isPending: false,
    isError: false,
    data: { items: mocks.staffRows },
    refetch: vi.fn(),
  }),
  useV1TournamentFields: () => mocks.fieldsResult(),
  useV1Tournament: () => ({ data: { title: '가을 풋살 대회', kind: mocks.tournamentKind } }),
  useV1GrantTournamentStaff: () => ({ mutate: mocks.grantMutate, isPending: false }),
  useV1RevokeTournamentStaff: () => ({ mutate: mocks.revokeMutate, isPending: false }),
  useV1CreateTournamentField: () => ({ mutate: mocks.createFieldMutate, isPending: false }),
  useV1UpdateTournamentField: () => ({ mutate: mocks.updateFieldMutate, isPending: false }),
  useV1TournamentStaffCandidateSearch: () => mocks.candidateSearchResult(),
}));

/**
 * 배정 폼에서 배정 대상을 고른다. 검색 입력은 250ms 디바운스 뒤에야 결과 목록을 그리므로
 * (GrantStaffModal 의 SEARCH_DEBOUNCE_MS) findBy 로 목록이 나타날 때까지 기다린다.
 */
async function pickCandidate(user: ReturnType<typeof userEvent.setup>, name: string) {
  await user.type(screen.getByLabelText(/배정할 사람/), name.slice(0, 2));
  const option = await screen.findByRole('button', { name: new RegExp(name) });
  await user.click(option);
}

function setRole(role: V1TournamentStaffRole) {
  mocks.useTournamentOpsRole.mockReturnValue(role);
}

function optionLabelsOf(select: HTMLElement): string[] {
  return Array.from((select as HTMLSelectElement).options).map((option) => option.textContent);
}

describe('StaffClient', () => {
  beforeEach(() => {
    mocks.useTournamentOpsRole.mockReset();
    mocks.grantMutate.mockReset();
    mocks.revokeMutate.mockReset();
    mocks.createFieldMutate.mockReset();
    mocks.updateFieldMutate.mockReset();
    mocks.importFieldPlacesMutate.mockReset();
    mocks.fieldsResult.mockReturnValue({ data: { items: [{ id: 'field-1', name: '1번 코트', version: 1, active: true }] } });
    mocks.tournamentKind = undefined;
    mocks.staffRows = [DIRECTOR_ROW, FIELD_OPERATOR_ROW];
    mocks.candidateSearchResult.mockReturnValue({
      data: { items: [{ id: 'user-seungmin', nickname: '이승민', displayName: null, maskedEmail: 'se***@example.com' }] },
      isError: false,
      isFetching: false,
    });
  });

  it('스태프 배정 아래에서 기존 경기 장소를 가져오고 실제 결과 수를 표시한다', async () => {
    setRole('PLATFORM_OPS');
    mocks.importFieldPlacesMutate.mockImplementation((_body, options) => options.onSuccess({ addedCount: 2, existingCount: 1 }));
    const user = userEvent.setup();
    render(<StaffClient tournamentId="t-1" />);
    const heading = screen.getByRole('heading', { name: '구장' });
    expect(heading.querySelector('.tm-section-title')).toHaveClass('tm-section-title-compact');
    expect(heading.parentElement).toHaveClass('min-w-0', 'flex-1');
    expect(screen.getAllByText('디렉터윤')[0].compareDocumentPosition(heading) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    await user.click(screen.getByRole('button', { name: '기존 경기 장소 추가' }));
    expect(screen.getByRole('status')).toHaveTextContent('경기 장소 2개를 추가했어요. 이미 등록된 장소는 1개예요.');
  });

  it('제목과 구장 칸 설명은 한 줄로 줄이고, 제목이 말하는 스태프 소개 문장을 두지 않는다', () => {
    setRole('PLATFORM_OPS');
    render(<StaffClient tournamentId="t-1" />);

    expect(screen.getByText('경기 설정과 스태프 배정에서 이 구장을 골라요.')).toBeInTheDocument();
    expect(screen.queryByText(/배정 현황이에요/)).not.toBeInTheDocument();
    expect(screen.queryByText(/이름별로 모을 수 있어요/)).not.toBeInTheDocument();
  });

  it('배정된 스태프가 없으면 빈 상태는 제목만 말한다', () => {
    setRole('PLATFORM_OPS');
    mocks.staffRows = [];
    render(<StaffClient tournamentId="t-1" />);

    expect(screen.getByText('배정된 스태프가 없어요')).toBeInTheDocument();
    expect(screen.queryByText(/나눠 맡겨보세요/)).not.toBeInTheDocument();
  });

  it('가져오기 실패를 완료로 표시하지 않는다', async () => {
    setRole('PLATFORM_OPS');
    mocks.importFieldPlacesMutate.mockImplementation((_body, options) => options.onError(new Error('합성 가져오기 실패')));
    const user = userEvent.setup();
    render(<StaffClient tournamentId="t-1" />);
    await user.click(screen.getByRole('button', { name: '기존 경기 장소 추가' }));
    expect(screen.getByRole('alert')).toHaveTextContent('합성 가져오기 실패');
    expect(screen.queryByRole('status')).not.toBeInTheDocument();
  });

  // 표가 담당자를 userId 앞 8자로만 보여줘 누가 누구인지 알 수 없었다. 닉네임이 있으면
  // 그것을 보여주고, 없을 때만 종전 식별자 조각으로 남긴다 — 닉네임이 공개 신원으로 쓸 수
  // 있는 유일한 값이므로 다른 값으로 대체하지 않는다.
  it('shows the staff nickname when the profile has one', () => {
    setRole('TOURNAMENT_DIRECTOR');
    render(<StaffClient tournamentId="t-1" />);

    // 모바일 카드와 데스크톱 표 두 경로가 같은 행을 그린다 — 둘 다 이름을 보여야 한다.
    expect(screen.getAllByText('디렉터윤')).toHaveLength(2);
    expect(screen.queryByText('director…')).not.toBeInTheDocument();
  });

  // 예전에는 역할이 제목, 사람 이름이 부제였다 — 같은 역할이 여러 명이면 카드/행이
  // 전부 똑같아 보여서 "누가 배정됐는지"를 목록에서 못 읽었다. 이름이 위에 온다.
  it('leads each staff row with the person, not the role', () => {
    setRole('TOURNAMENT_DIRECTOR');
    render(<StaffClient tournamentId="t-1" />);

    for (const nameEl of screen.getAllByText('디렉터윤')) {
      const container = nameEl.parentElement;
      expect(container).not.toBeNull();
      const texts = Array.from(container!.querySelectorAll('p')).map((p) => p.textContent?.trim());
      expect(texts[0]).toBe('디렉터윤');
      expect(texts[1]).toBe('대회 운영자');
    }
  });

  it('falls back to the identifier fragment when no nickname exists', () => {
    setRole('TOURNAMENT_DIRECTOR');
    render(<StaffClient tournamentId="t-1" />);

    // FIELD_OPERATOR_ROW 에는 nickname 이 없다 -> 두 경로 모두 userId 앞 8자로 남는다
    expect(screen.getAllByText('field-op…')).toHaveLength(2);
  });

  it('hides the grant button and every revoke action for a read-only support role', () => {
    setRole('SUPPORT_READONLY');
    render(<StaffClient tournamentId="t-1" />);

    expect(screen.queryByRole('button', { name: '스태프 배정' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: '해제' })).not.toBeInTheDocument();
  });

  it('lets a tournament director grant field_operator/support_readonly but not another director, and revoke the field operator but not the director row', async () => {
    setRole('TOURNAMENT_DIRECTOR');
    const user = userEvent.setup();
    render(<StaffClient tournamentId="t-1" />);

    await user.click(screen.getByRole('button', { name: '스태프 배정' }));
    const optionLabels = optionLabelsOf(screen.getByLabelText('역할'));
    expect(optionLabels).toEqual(['구장 담당자', '지원(보기만)']);
    expect(optionLabels).not.toContain('대회 운영자');

    // director row(assignment-director)에는 해제 버튼이 없어야 하고, field operator row에는 있어야 한다.
    expect(screen.queryAllByRole('button', { name: '해제' })).toHaveLength(1);
  });

  it('lets platform_ops grant a tournament_director and revoke any row', async () => {
    setRole('PLATFORM_OPS');
    const user = userEvent.setup();
    render(<StaffClient tournamentId="t-1" />);

    await user.click(screen.getByRole('button', { name: '스태프 배정' }));
    const optionLabels = optionLabelsOf(screen.getByLabelText('역할'));
    expect(optionLabels).toEqual(['대회 운영자', '구장 담당자', '지원(보기만)']);

    expect(screen.queryAllByRole('button', { name: '해제' })).toHaveLength(2);
  });

  it('submits a revoke with the target assignmentId, its observed expectedVersion, and the entered reason', async () => {
    setRole('PLATFORM_OPS');
    const user = userEvent.setup();
    render(<StaffClient tournamentId="t-1" />);

    await user.click(screen.getAllByRole('button', { name: '해제' })[1]);
    // "배정 해제"는 모달 제출 버튼과 (jsdom엔 항상 함께 렌더되는) 모바일 카드 행 버튼 양쪽에 존재하므로
    // alertdialog로 스코프해 모달의 제출 버튼만 특정한다.
    const modal = screen.getByRole('alertdialog');
    await user.type(within(modal).getByLabelText(/사유/), '현장 이탈로 인한 배정 해제');
    await user.click(within(modal).getByRole('button', { name: '배정 해제' }));

    expect(mocks.revokeMutate).toHaveBeenCalledWith(
      {
        assignmentId: FIELD_OPERATOR_ROW.id,
        payload: { expectedVersion: FIELD_OPERATOR_ROW.version, reason: '현장 이탈로 인한 배정 해제' },
      },
      expect.any(Object),
    );
  });

  /* 종전에는 담당 필드를 안 고르면 제출 버튼이 조용히 잠겨 있었다 — 왜 안 눌리는지
     알 방법이 없었다. 이제 버튼은 눌리고, 막힌 이유를 해요체로 말해 준다. */
  it('구장 담당자 배정에서 담당 구장을 안 고르면 이유를 알려주고 배정 요청은 나가지 않는다', async () => {
    setRole('PLATFORM_OPS');
    const user = userEvent.setup();
    render(<StaffClient tournamentId="t-1" />);

    await user.click(screen.getByRole('button', { name: '스태프 배정' }));
    await user.selectOptions(screen.getByLabelText('역할'), 'FIELD_OPERATOR');
    await pickCandidate(user, '이승민');
    await user.click(screen.getByRole('button', { name: '배정하기' }));

    expect(screen.getByRole('alert')).toHaveTextContent('구장 담당자는 담당 구장을 골라야 해요.');
    expect(mocks.grantMutate).not.toHaveBeenCalled();

    await user.selectOptions(screen.getByLabelText(/담당 구장/), 'field-1');
    await user.click(screen.getByRole('button', { name: '배정하기' }));

    expect(mocks.grantMutate).toHaveBeenCalledTimes(1);
    expect(mocks.grantMutate.mock.calls[0][0]).toMatchObject({
      role: 'FIELD_OPERATOR',
      fieldId: 'field-1',
      userId: 'user-seungmin',
    });
  });

  // 안내가 가리키는 이름은 마이페이지 메뉴의 실제 이름이어야 한다(my-home-tournament-staff-entry.test 가 같은 이름을 고정한다).
  it('배정 안내가 마이페이지 메뉴 이름 "담당 대회 운영"으로 길을 알려 준다', async () => {
    setRole('PLATFORM_OPS');
    const user = userEvent.setup();
    render(<StaffClient tournamentId="t-1" />);

    await user.click(screen.getByRole('button', { name: '스태프 배정' }));
    expect(screen.getByRole('dialog')).toHaveTextContent('마이페이지 → “담당 대회 운영”에서');

    await user.selectOptions(screen.getByLabelText('역할'), 'FIELD_OPERATOR');
    await user.selectOptions(screen.getByLabelText(/담당 구장/), 'field-1');
    await pickCandidate(user, '이승민');
    mocks.grantMutate.mockImplementation((_payload: unknown, options: { onSuccess: () => void }) => options.onSuccess());
    await user.click(screen.getByRole('button', { name: '배정하기' }));

    expect(screen.getByText(/배정했어요\. 그분은 마이페이지/)).toHaveTextContent('“담당 대회 운영”에서 담당 경기 기록 화면으로');
    expect(document.body.textContent).not.toContain('대회 운영을 맡고 있어요');
  });

  it('대회 디렉터 배정 안내가 전용 대회 관리 화면으로 이어진다', async () => {
    setRole('PLATFORM_OPS');
    const user = userEvent.setup();
    render(<StaffClient tournamentId="t-1" />);
    await user.click(screen.getByRole('button', { name: '스태프 배정' }));
    await user.selectOptions(screen.getByLabelText('역할'), 'TOURNAMENT_DIRECTOR');
    expect(screen.getByRole('dialog')).toHaveTextContent('이 대회 관리 화면으로');
    await pickCandidate(user, '이승민');
    mocks.grantMutate.mockImplementation((_payload: unknown, options: { onSuccess: () => void }) => options.onSuccess());
    await user.click(screen.getByRole('button', { name: '배정하기' }));
    expect(screen.getByText(/배정했어요\. 그분은 마이페이지/)).toHaveTextContent('“담당 대회 운영”에서 이 대회 관리 화면으로');
  });

  describe('정규 리그의 대회 디렉터 배정 안내', () => {
    const LEAGUE_DIRECTOR_NOTICE = '리그에서 대회 운영자는 운영 보드만 볼 수 있어요. 결과 입력·확정은 플랫폼 운영자가 해요.';

    it('정규 리그에서 대회 디렉터를 고르면 할 수 있는 일의 한계를 배정 전에 알려 준다', async () => {
      setRole('PLATFORM_OPS');
      mocks.tournamentKind = 'regular_league';
      const user = userEvent.setup();
      render(<StaffClient tournamentId="t-1" />);
      await user.click(screen.getByRole('button', { name: '스태프 배정' }));
      const dialog = screen.getByRole('dialog');

      // TOURNAMENT_DIRECTOR is the first role for platform ops, so the notice applies as soon as the dialog opens.
      expect(within(dialog).getByText(LEAGUE_DIRECTOR_NOTICE)).toBeInTheDocument();
      // The entry-destination note is unchanged: the notice only adds to it.
      expect(dialog).toHaveTextContent('“담당 대회 운영”에서 이 대회 운영 보드로 들어갈 수 있어요.');

      mocks.grantMutate.mockImplementation((_payload: unknown, options: { onSuccess: () => void }) => options.onSuccess());
      await pickCandidate(user, '이승민');
      await user.click(screen.getByRole('button', { name: '배정하기' }));
      expect(mocks.grantMutate).toHaveBeenCalledWith(
        expect.objectContaining({ userId: 'user-seungmin', role: 'TOURNAMENT_DIRECTOR' }),
        expect.anything(),
      );
    });

    it('정규 대회에서 대회 디렉터를 골라도 리그 안내는 없다 (대조군)', async () => {
      setRole('PLATFORM_OPS');
      mocks.tournamentKind = 'regular_tournament';
      const user = userEvent.setup();
      render(<StaffClient tournamentId="t-1" />);
      await user.click(screen.getByRole('button', { name: '스태프 배정' }));
      await user.selectOptions(screen.getByLabelText('역할'), 'TOURNAMENT_DIRECTOR');

      expect(screen.getByRole('dialog')).toHaveTextContent('이 대회 관리 화면으로');
      expect(screen.queryByText(LEAGUE_DIRECTOR_NOTICE)).not.toBeInTheDocument();
    });

    it('정규 리그여도 필드 담당자·지원 역할에는 안내가 없고, 디렉터에서 다른 역할로 바꾸면 사라진다 (대조군)', async () => {
      setRole('PLATFORM_OPS');
      mocks.tournamentKind = 'regular_league';
      const user = userEvent.setup();
      render(<StaffClient tournamentId="t-1" />);
      await user.click(screen.getByRole('button', { name: '스태프 배정' }));
      const role = screen.getByLabelText('역할');

      expect(screen.getByText(LEAGUE_DIRECTOR_NOTICE)).toBeInTheDocument();
      await user.selectOptions(role, 'FIELD_OPERATOR');
      expect(screen.queryByText(LEAGUE_DIRECTOR_NOTICE)).not.toBeInTheDocument();
      await user.selectOptions(role, 'SUPPORT_READONLY');
      expect(screen.queryByText(LEAGUE_DIRECTOR_NOTICE)).not.toBeInTheDocument();
      await user.selectOptions(role, 'TOURNAMENT_DIRECTOR');
      expect(screen.getByText(LEAGUE_DIRECTOR_NOTICE)).toBeInTheDocument();
    });
  });

  /* 종전에는 이 자리가 사용자 UUID 직접 입력이었고, 안내는 "어드민 > 사용자 관리에서 ID를
     복사해 오라"였다 — 어드민이 아닌 대회 디렉터는 그 화면에 못 들어가므로 스태프를 배정할
     방법이 사실상 없었다(2026-08-13 사용자 제보). 검색해서 고른 사람의 id 가 그대로 배정
     요청에 실려야 이 경로가 성립한다. */
  it('닉네임으로 검색해 고른 사람의 id 로 배정 요청이 나간다', async () => {
    setRole('PLATFORM_OPS');
    const user = userEvent.setup();
    render(<StaffClient tournamentId="t-1" />);

    await user.click(screen.getByRole('button', { name: '스태프 배정' }));
    await pickCandidate(user, '이승민');

    // 고른 뒤에는 누구를 배정하는지 화면에 남아 있어야 한다 — 검색어만 지워지면 무엇을
    // 골랐는지 확인할 방법이 없다.
    expect(screen.getByRole('dialog')).toHaveTextContent('이승민');

    await user.click(screen.getByRole('button', { name: '배정하기' }));

    expect(mocks.grantMutate).toHaveBeenCalledTimes(1);
    expect(mocks.grantMutate.mock.calls[0][0]).toMatchObject({ userId: 'user-seungmin' });
  });

  /* "다시 고르기"를 누르면 그 버튼 자체가 사라진다 — 초점을 검색 입력으로 옮기지 않으면
     키보드 사용자의 초점이 문서 최상단으로 날아간다. 클릭 핸들러 안에서 focus() 하면 그
     시점엔 검색 input 이 아직 마운트 전이라 아무 일도 일어나지 않는다(Copilot 리뷰 지적). */
  it('고른 사람을 해제하면 검색 입력으로 초점이 돌아온다', async () => {
    setRole('PLATFORM_OPS');
    const user = userEvent.setup();
    render(<StaffClient tournamentId="t-1" />);

    await user.click(screen.getByRole('button', { name: '스태프 배정' }));
    await pickCandidate(user, '이승민');
    await user.click(screen.getByRole('button', { name: '다시 고르기' }));

    const searchInput = await screen.findByLabelText(/배정할 사람/);
    await waitFor(() => expect(searchInput).toHaveFocus());
  });

  it('사람을 고르지 않고 배정하면 이유를 알려주고 요청은 나가지 않는다', async () => {
    setRole('PLATFORM_OPS');
    const user = userEvent.setup();
    render(<StaffClient tournamentId="t-1" />);

    await user.click(screen.getByRole('button', { name: '스태프 배정' }));
    await user.click(screen.getByRole('button', { name: '배정하기' }));

    expect(screen.getByRole('alert')).toHaveTextContent('배정할 사람을 검색해서 골라 주세요.');
    expect(mocks.grantMutate).not.toHaveBeenCalled();
  });

  it('검색 결과가 없으면 그 사실을 말해 준다', async () => {
    setRole('PLATFORM_OPS');
    mocks.candidateSearchResult.mockReturnValue({ data: { items: [] }, isError: false, isFetching: false });
    const user = userEvent.setup();
    render(<StaffClient tournamentId="t-1" />);

    await user.click(screen.getByRole('button', { name: '스태프 배정' }));
    await user.type(screen.getByLabelText(/배정할 사람/), '없는사람');

    expect(await screen.findByText(/검색 결과가 없어요/)).toBeInTheDocument();
  });

  /* #373 — 프론트에 필드 생성 호출부가 없어 필드가 영영 0건이었고, 그래서
     필드 담당자 배정을 끝낼 수 없었다. 등록 경로와 "왜 막혔는지" 안내가 이 화면의 계약이다. */
  it('플랫폼 운영자가 구장을 등록하면 입력한 이름으로 생성 요청이 나간다', async () => {
    setRole('PLATFORM_OPS');
    mocks.fieldsResult.mockReturnValue({ data: { items: [] } });
    const user = userEvent.setup();
    render(<StaffClient tournamentId="t-1" />);

    await user.type(screen.getByLabelText('구장 이름'), 'A구장');
    await user.click(screen.getByRole('button', { name: '구장 추가' }));

    // 등록 전에 경기장 이름을 확인한다.
    expect(mocks.createFieldMutate).not.toHaveBeenCalled();
    await user.click(await screen.findByRole('button', { name: '등록하기' }));

    expect(mocks.createFieldMutate).toHaveBeenCalledTimes(1);
    expect(mocks.createFieldMutate.mock.calls[0][0]).toMatchObject({ name: 'A구장' });
  });

  /**
   * 같은 이름으로 두 번 등록하지 않도록 클라이언트와 서버의 기준을 맞춘다. 클라이언트
   * 단계에서 이름 중복(대소문자·앞뒤 공백 무시)을 먼저 막아 그 사고 지점을 없앤다.
   */
  it('이미 있는 이름(대소문자·공백만 다름)으로는 구장을 등록할 수 없다', async () => {
    setRole('PLATFORM_OPS');
    mocks.fieldsResult.mockReturnValue({ data: { items: [{ id: 'field-1', name: 'A구장', version: 1, active: true }] } });
    const user = userEvent.setup();
    render(<StaffClient tournamentId="t-1" />);

    await user.type(screen.getByLabelText('구장 이름'), '  a구장  ');

    expect(screen.getByRole('alert')).toHaveTextContent('이미 같은 이름의 구장이 있어요');
    expect(screen.getByRole('button', { name: '구장 추가' })).toBeDisabled();

    await user.click(screen.getByRole('button', { name: '구장 추가' }));
    expect(mocks.createFieldMutate).not.toHaveBeenCalled();
  });

  it('등록된 구장이 없으면 구장 담당자 배정이 왜 막혔는지 알려주고 제출을 잠근다', async () => {
    setRole('PLATFORM_OPS');
    mocks.fieldsResult.mockReturnValue({ data: { items: [] } });
    const user = userEvent.setup();
    render(<StaffClient tournamentId="t-1" />);

    await user.click(screen.getByRole('button', { name: '스태프 배정' }));
    await user.selectOptions(screen.getByLabelText('역할'), 'FIELD_OPERATOR');

    // 같은 문구가 섹션 안내에도 있으므로 모달로 범위를 좁혀 확인한다
    const modal = screen.getByRole('dialog');
    // 이유를 문구로 알려준다(색만으로 상태를 전달하지 않는다)
    // select 의 빈 option 에도 같은 문구가 있으므로, 도움말 문단(aria-describedby)만 겨냥한다
    const fieldSelect = within(modal).getByLabelText(/담당 구장/);
    const helpId = fieldSelect.getAttribute('aria-describedby');
    expect(helpId).toBeTruthy();
    expect(document.getElementById(helpId!)?.textContent).toMatch(/먼저 등록해 주세요/);
    // 고를 수 있는 것처럼 보이지 않게 select 자체도 잠근다
    expect(fieldSelect).toBeDisabled();
    // 제출을 눌러도 배정은 나가지 않고, 먼저 무엇을 해야 하는지 알려준다
    // (배정 대상은 골라 둔다 — 검증 순서상 대상이 먼저라 비워 두면 그 사유가 먼저 나온다)
    await pickCandidate(user, '이승민');
    await user.click(within(modal).getByRole('button', { name: '배정하기' }));
    expect(within(modal).getByRole('alert')).toHaveTextContent('등록된 구장이 없어');
    expect(mocks.grantMutate).not.toHaveBeenCalled();
  });

  it('배정 모달에서 고른 구장이 비활성화되면 선택이 해제되고 제출을 막는다', async () => {
    setRole('PLATFORM_OPS');
    mocks.fieldsResult.mockReturnValue({
      data: {
        items: [
          { id: 'field-1', name: 'A구장', version: 1, active: true },
          { id: 'field-2', name: 'B구장', version: 1, active: true },
        ],
      },
    });
    const user = userEvent.setup();
    const { rerender } = render(<StaffClient tournamentId="t-1" />);

    await user.click(screen.getByRole('button', { name: '스태프 배정' }));
    await user.selectOptions(screen.getByLabelText('역할'), 'FIELD_OPERATOR');
    await pickCandidate(user, '이승민');
    await user.selectOptions(screen.getByLabelText(/담당 구장/), 'field-1');

    mocks.fieldsResult.mockReturnValue({
      data: {
        items: [
          { id: 'field-1', name: 'A구장', version: 2, active: false },
          { id: 'field-2', name: 'B구장', version: 1, active: true },
        ],
      },
    });
    rerender(<StaffClient tournamentId="t-1" />);

    const modal = screen.getByRole('dialog');
    expect(within(modal).getByLabelText(/담당 구장/)).toHaveValue('');
    await user.click(within(modal).getByRole('button', { name: '배정하기' }));
    expect(within(modal).getByRole('alert')).toHaveTextContent('구장 담당자는 담당 구장을 골라야 해요.');
    expect(mocks.grantMutate).not.toHaveBeenCalled();
  });

  it('플랫폼 운영자가 구장 이름 변경과 사용 상태 토글을 실행하면 updateField 뮤테이션이 나간다', async () => {
    setRole('PLATFORM_OPS');
    mocks.fieldsResult.mockReturnValue({ data: { items: [{ id: 'field-1', name: '1번 코트', version: 3, active: true }] } });
    const user = userEvent.setup();
    render(<StaffClient tournamentId="t-1" />);

    await user.click(screen.getByRole('button', { name: '1번 코트 이름 변경' }));
    const input = screen.getByLabelText('1번 코트 새 이름');
    await user.clear(input);
    await user.type(input, '메인 코트');
    await user.click(screen.getByRole('button', { name: '저장' }));

    expect(mocks.updateFieldMutate).toHaveBeenCalledWith(
      { fieldId: 'field-1', expectedVersion: 3, name: '메인 코트', syncAssignedFixtures: true },
      expect.any(Object),
    );

    await user.click(screen.getByRole('button', { name: '취소' }));
    await user.click(screen.getByRole('button', { name: '1번 코트 사용 안 함' }));
    expect(mocks.updateFieldMutate).toHaveBeenCalledWith(
      { fieldId: 'field-1', expectedVersion: 3, active: false },
      expect.any(Object),
    );
  });

  it('대회 운영자는 구장이 없을 때 플랫폼 운영자 요청 안내를 본다', async () => {
    setRole('TOURNAMENT_DIRECTOR');
    mocks.fieldsResult.mockReturnValue({ data: { items: [] } });
    const user = userEvent.setup();
    render(<StaffClient tournamentId="t-1" />);

    await user.click(screen.getByRole('button', { name: '스태프 배정' }));
    await user.selectOptions(screen.getByLabelText('역할'), 'FIELD_OPERATOR');
    const modal = screen.getByRole('dialog');
    const helpId = within(modal).getByLabelText(/담당 구장/).getAttribute('aria-describedby');
    expect(document.getElementById(helpId!)?.textContent).toContain('플랫폼 운영자에게 구장 등록을 요청해 주세요.');
  });
});
