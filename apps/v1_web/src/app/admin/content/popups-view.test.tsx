import { fireEvent, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { PopupsView as AdminPopupsPage } from './popups-view';
import type { V1AdminPopupRow } from '@/types/api';

const createMutate = vi.fn();
const updateMutate = vi.fn();
const deleteMutate = vi.fn();

const popup: V1AdminPopupRow = {
  popupId: 'popup-1',
  audience: 'public' as const,
  title: '서비스 점검 안내',
  body: '7월 15일 새벽에 서비스 점검을 진행합니다.',
  content: {
    type: 'doc',
    content: [{ type: 'paragraph', content: [{ type: 'text', text: '7월 15일 새벽에 서비스 점검을 진행합니다.' }] }],
  },
  contentVersion: 1,
  targetScreens: ['home', 'matches'],
  targetPaths: [],
  linkUrl: '/matches',
  linkLabel: '매치 보기',
  status: 'published' as const,
  publishedAt: '2026-07-13T00:00:00.000Z',
  archivedAt: null,
  displayStartAt: '2026-07-14T00:00:00.000Z',
  displayEndAt: '2026-07-20T00:00:00.000Z',
  createdAt: '2026-07-13T00:00:00.000Z',
  updatedAt: '2026-07-13T00:00:00.000Z',
};

const { searchParamsMock } = vi.hoisted(() => ({ searchParamsMock: { value: new URLSearchParams() } }));

vi.mock('next/navigation', () => ({
  usePathname: () => '/admin/content',
  useSearchParams: () => searchParamsMock.value,
}));

vi.mock('@/hooks/use-v1-api', () => ({}));
vi.mock('@/hooks/admin/use-v1-admin-console', () => ({
  useV1AdminMe: () => ({ data: { capabilities: ['status:write'] } }),
  useV1AdminPopups: () => ({
    data: {
      items: [popup],
      pageInfo: { hasNext: false, nextCursor: null },
      summary: { total: 1, byStatus: { published: 1, archived: 0, draft: 0 } },
    },
    isPending: false,
    isError: false,
    error: null,
    refetch: vi.fn(),
  }),
  useV1AdminPopupDetail: (popupId: string) => ({
    data: popupId ? { popup } : undefined,
    isPending: false,
    isError: false,
    error: null,
  }),
  useV1CreateAdminPopup: () => ({ mutate: createMutate, isPending: false }),
  useV1UpdateAdminPopup: () => ({ mutate: updateMutate, isPending: false }),
  useV1DeleteAdminPopup: () => ({ mutate: deleteMutate, isPending: false }),
  useV1UploadAdminContentAsset: () => ({ mutateAsync: vi.fn(), isPending: false }),
  useV1DeleteAdminContentAsset: () => ({ mutateAsync: vi.fn(), isPending: false }),
}));
vi.mock('@/hooks/admin/use-v1-admin-tournaments', () => ({
  useV1AdminTournaments: () => ({
    data: { items: [{ id: 'tournament-1', title: '서울 풋살 챔피언십' }] },
    isPending: false,
  }),
}));

describe('AdminPopupsPage', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    searchParamsMock.value = new URLSearchParams();
  });

  it('supports popup list, detail, create, edit, and delete affordances', async () => {
    const user = userEvent.setup();
    render(<AdminPopupsPage />);

    expect(screen.getByRole('button', { name: /새 팝업/ })).toBeInTheDocument(); // 헤더는 허브 소유 — 뷰 자체 렌더 확인은 툴바 버튼으로
    expect(screen.getAllByText('서비스 점검 안내')[0]).toBeInTheDocument();

    await user.click(screen.getAllByRole('button', { name: '서비스 점검 안내 상세 보기' })[0]);
    expect((await screen.findAllByText('7월 15일 새벽에 서비스 점검을 진행합니다.')).length).toBeGreaterThan(1);

    await user.click(within(screen.getByLabelText('팝업 상세 조회')).getByRole('button', { name: '수정하기' }));
    expect(screen.getByRole('heading', { name: '팝업 수정' })).toBeInTheDocument();
    expect(screen.getByDisplayValue('서비스 점검 안내')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: '새 팝업' }));
    expect(screen.getByRole('heading', { name: '새 팝업 생성' })).toBeInTheDocument();

    await user.click(screen.getAllByRole('button', { name: '서비스 점검 안내 더보기' })[0]);
    await user.click(screen.getByRole('button', { name: '삭제' }));
    // window.confirm 대신 공용 ConfirmModal이 뜨고, 모달의 '삭제' 확인을 눌러야 mutation이 실행된다
    const confirmDialog = await screen.findByRole('dialog', { name: '팝업을 삭제할까요?' });
    await user.click(within(confirmDialog).getByRole('button', { name: '삭제' }));
    expect(deleteMutate).toHaveBeenCalledWith('popup-1', expect.any(Object));
  });

  // 모바일 가로 넘침(#1463): 단일 열 grid 의 암묵 트랙은 min-content 라 편집기의 datetime-local·select 고유 폭이
  // 트랙을 키운다. 트랙이 minmax(0,1fr) 로 고정돼야 aside 가 viewport 안에 머문다.
  it('아직 고르지 않은 팝업 상세 칸은 제목만 두고 같은 말을 되풀이하는 설명을 두지 않는다', () => {
    render(<AdminPopupsPage />);

    expect(screen.getByText('팝업을 선택해 주세요')).toBeInTheDocument();
    expect(screen.queryByText(/목록의 조회 버튼을 누르면/)).not.toBeInTheDocument();
  });

  it('pins every single-column grid track in the editor to minmax(0,1fr) so intrinsic input widths cannot widen the page', async () => {
    const user = userEvent.setup();
    render(<AdminPopupsPage />);
    await user.click(screen.getByRole('button', { name: '새 팝업' }));

    const aside = screen.getByLabelText('팝업 생성');
    const grids = [aside.parentElement, screen.getByLabelText('노출 시작').closest('div.grid'), screen.getByLabelText('이동 링크 (선택)').closest('div.grid'), screen.getByRole('checkbox', { name: /홈/ }).closest('div.grid')];
    expect(grids).toHaveLength(4);
    for (const grid of grids) {
      expect(grid).toHaveClass('grid-cols-[minmax(0,1fr)]');
    }
  });

  // 모바일 가로 넘침(#1463): fieldset 은 기본 min-inline-size: min-content 라 flex-col 자식일 때 안쪽 입력 고유 폭만큼 늘어난다.
  it('lets the editor fieldsets shrink below their content width with min-w-0', async () => {
    const user = userEvent.setup();
    render(<AdminPopupsPage />);
    await user.click(screen.getByRole('button', { name: '새 팝업' }));

    const fieldsets = screen.getByLabelText('팝업 생성').querySelectorAll('fieldset');
    expect(fieldsets).toHaveLength(2);
    fieldsets.forEach((fieldset) => expect(fieldset).toHaveClass('min-w-0'));
  });

  // 대회별 팝업 화면을 없애고 이 화면 하나로 합쳤다 — 대회 어드민의 '팝업' 항목이 넘겨주는
  // `?targetPath=/tournaments/<id>` 가 곧 "이 대회의 팝업"이라는 유일한 연결고리다.
  it('opens the create form prefilled from a targetPath deep link', async () => {
    searchParamsMock.value = new URLSearchParams({ targetPath: '/tournaments/tournament-1' });
    render(<AdminPopupsPage />);

    expect(await screen.findByRole('heading', { name: '새 팝업 생성' })).toBeInTheDocument();
    expect(screen.getByLabelText('정확한 내부 경로')).toHaveValue('/tournaments/tournament-1');
    // 경로 전용 타겟이어야 한다 — 대회 화면 그룹까지 켜지면 모든 대회 페이지에서 뜬다.
    expect(screen.getByRole('checkbox', { name: /대회 목록/ })).not.toBeChecked();
    expect(screen.getByRole('checkbox', { name: /홈/ })).not.toBeChecked();
  });

  it('ignores an unsafe targetPath deep link', async () => {
    searchParamsMock.value = new URLSearchParams({ targetPath: '/admin/tournaments/tournament-1' });
    render(<AdminPopupsPage />);

    expect(screen.queryByRole('heading', { name: '새 팝업 생성' })).not.toBeInTheDocument();
  });

  it('edits popup visibility as public, private, or draft with a display window', async () => {
    const user = userEvent.setup();
    render(<AdminPopupsPage />);

    await user.click(screen.getAllByRole('button', { name: '서비스 점검 안내 더보기' })[0]);
    await user.click(screen.getByRole('button', { name: '수정' }));

    const status = screen.getByLabelText('공개 상태');
    expect(within(status).getByRole('option', { name: '공개' })).toBeInTheDocument();
    expect(within(status).getByRole('option', { name: '비공개' })).toBeInTheDocument();
    expect(within(status).getByRole('option', { name: '초안' })).toBeInTheDocument();
    expect(screen.getByLabelText('노출 시작')).not.toHaveValue('');
    expect(screen.getByLabelText('노출 종료')).not.toHaveValue('');
    expect(screen.getByRole('checkbox', { name: /홈/ })).toBeChecked();
    expect(screen.getByRole('checkbox', { name: /개인 매치/ })).toBeChecked();
    expect(screen.getByLabelText(/이동 링크/)).toHaveValue('/matches');

    await user.selectOptions(status, 'archived');
    await user.click(screen.getByRole('checkbox', { name: /팀 매칭/ }));
    await user.clear(screen.getByLabelText(/버튼 문구/));
    await user.type(screen.getByLabelText(/버튼 문구/), '확인하기');
    await user.click(screen.getByRole('button', { name: '수정 저장' }));

    expect(updateMutate).toHaveBeenCalledWith(
      {
        popupId: 'popup-1',
        body: expect.objectContaining({
          status: 'archived',
          targetScreens: ['home', 'matches', 'team_matches'],
          linkUrl: '/matches',
          linkLabel: '확인하기',
          displayStartAt: '2026-07-14T00:00:00.000Z',
          displayEndAt: '2026-07-20T00:00:00.000Z',
        }),
      },
      expect.any(Object),
    );
  });

  it('leaves retired target screens out of the list and the detail', async () => {
    const saved = popup.targetScreens;
    popup.targetScreens = ['home', 'lessons'] as unknown as V1AdminPopupRow['targetScreens'];
    try {
      const user = userEvent.setup();
      render(<AdminPopupsPage />);
      await user.click(screen.getAllByRole('button', { name: '서비스 점검 안내 상세 보기' })[0]);

      const term = within(screen.getByLabelText('팝업 상세 조회')).getByText('노출 화면');
      expect(term.nextElementSibling?.textContent).toBe('홈');
    } finally {
      popup.targetScreens = saved;
    }
  });

  it('drops retired target screens when editing, and asks for a new one when none is left', async () => {
    const saved = popup.targetScreens;
    popup.targetScreens = ['lessons', 'venues'] as unknown as V1AdminPopupRow['targetScreens'];
    try {
      const user = userEvent.setup();
      render(<AdminPopupsPage />);
      await user.click(screen.getAllByRole('button', { name: '서비스 점검 안내 상세 보기' })[0]);
      await user.click(within(screen.getByLabelText('팝업 상세 조회')).getByRole('button', { name: '수정하기' }));

      await user.click(screen.getByRole('button', { name: '수정 저장' }));
      expect(updateMutate).not.toHaveBeenCalled();

      await user.click(screen.getByRole('checkbox', { name: /홈/ }));
      await user.click(screen.getByRole('button', { name: '수정 저장' }));
      expect(updateMutate).toHaveBeenCalledWith(
        expect.objectContaining({ body: expect.objectContaining({ targetScreens: ['home'] }) }),
        expect.any(Object),
      );
    } finally {
      popup.targetScreens = saved;
    }
  });

  it('requires at least one target screen', async () => {
    const user = userEvent.setup();
    render(<AdminPopupsPage />);

    await user.click(screen.getAllByRole('button', { name: '서비스 점검 안내 더보기' })[0]);
    await user.click(screen.getByRole('button', { name: '수정' }));
    await user.click(screen.getByRole('checkbox', { name: /홈/ }));
    await user.click(screen.getByRole('checkbox', { name: /개인 매치/ }));
    await user.click(screen.getByRole('button', { name: '수정 저장' }));

    expect(screen.getByText('노출할 화면 그룹이나 정확한 경로를 하나 이상 설정해 주세요.')).toBeInTheDocument();
    expect(updateMutate).not.toHaveBeenCalled();
  });

  it('targets one tournament detail with an exact generated path', async () => {
    const user = userEvent.setup();
    render(<AdminPopupsPage />);

    await user.click(screen.getAllByRole('button', { name: '서비스 점검 안내 더보기' })[0]);
    await user.click(screen.getByRole('button', { name: '수정' }));
    await user.selectOptions(screen.getByLabelText('특정 대회 상세'), 'tournament-1');

    expect(screen.getByLabelText('정확한 내부 경로')).toHaveValue('/tournaments/tournament-1');
    await user.click(screen.getByRole('button', { name: '수정 저장' }));

    expect(updateMutate).toHaveBeenCalledWith(
      expect.objectContaining({
        body: expect.objectContaining({ targetPaths: ['/tournaments/tournament-1'] }),
      }),
      expect.any(Object),
    );
  });

  it('does not submit when the display end is not later than the start', async () => {
    const user = userEvent.setup();
    render(<AdminPopupsPage />);

    await user.click(screen.getAllByRole('button', { name: '서비스 점검 안내 더보기' })[0]);
    await user.click(screen.getByRole('button', { name: '수정' }));
    fireEvent.change(screen.getByLabelText('노출 시작'), { target: { value: '2026-07-20T10:00' } });
    fireEvent.change(screen.getByLabelText('노출 종료'), { target: { value: '2026-07-20T10:00' } });
    await user.click(screen.getByRole('button', { name: '수정 저장' }));

    expect(screen.getByText('노출 종료는 노출 시작보다 늦어야 해요.')).toBeInTheDocument();
    expect(updateMutate).not.toHaveBeenCalled();
  });

  it('편집 중 변경 내용이 있으면 닫기 시 미저장 이탈 확인 모달을 띄운다', async () => {
    const user = userEvent.setup();
    render(<AdminPopupsPage />);

    await user.click(screen.getByRole('button', { name: '새 팝업' }));
    await user.type(screen.getByLabelText('제목'), '저장 전 팝업');
    await user.click(screen.getByRole('button', { name: '편집 닫기' }));

    const dialog = await screen.findByRole('dialog', { name: '작성 중인 내용이 사라져요. 나갈까요?' });
    await user.click(within(dialog).getByRole('button', { name: '계속 작성' }));
    expect(screen.getByDisplayValue('저장 전 팝업')).toBeInTheDocument();
  });
});
