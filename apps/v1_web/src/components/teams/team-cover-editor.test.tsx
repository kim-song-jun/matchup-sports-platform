/**
 * 팀 상세에서 팀장·매니저가 상단 이미지를 바로 바꾼다 — 헤더 알약 버튼, 상단 이미지 시트, 만든 직후 안내 카드.
 * 방문자·일반 멤버에게는 아무것도 보이지 않는다.
 */
import type { ReactElement } from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render as rtlRender, screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { TeamDetailPageView } from './teams-page';
import { getTeamDetailViewModel } from './teams.view-model';
import type { TeamCoverEditorModel, TeamDetailViewModel } from './teams.types';

vi.mock('next/navigation', () => ({
  usePathname: () => '/teams/team-1',
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), back: vi.fn() }),
  useSearchParams: () => new URLSearchParams(),
}));

const NUDGE = '팀의 첫인상을 사진으로 채워요';
const COVER = '/uploads/2026/12/team-cover.png';

function render(ui: ReactElement) {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  return rtlRender(<QueryClientProvider client={queryClient}>{ui}</QueryClientProvider>);
}

function editor(overrides: Partial<TeamCoverEditorModel> = {}): TeamCoverEditorModel {
  return {
    coverImageUrl: null,
    pending: false,
    error: null,
    onUpload: vi.fn(async () => true),
    onRemove: vi.fn(async () => true),
    ...overrides,
  };
}

const manageMenuFixture: NonNullable<TeamDetailViewModel['manageMenu']> = {
  teamId: 'team-1',
  memberCount: 12,
  memberGoalCount: 20,
  membersHref: '/teams/team-1/members',
  editHref: '/teams/team-1/edit',
  inviteHref: '/teams/team-1/invite',
  competitionEntriesHref: '/teams/team-1/competition-entries',
  matchManagementHref: '/teams/team-1/match-management',
  contactInboxHref: '/chat?category=team_contact',
  contactSettingsHref: '/teams/team-1/contact/settings',
  pendingApplications: 0,
  pendingContacts: 0,
};

function managerModel(extra: Partial<TeamDetailViewModel> = {}): TeamDetailViewModel {
  return {
    ...getTeamDetailViewModel('default'),
    manageMenu: manageMenuFixture,
    coverEditor: editor(),
    ...extra,
  };
}

describe('팀 상세 — 상단 이미지 바로 바꾸기', () => {
  it('팀장·매니저에게만 헤더 알약 버튼이 보인다(모바일·데스크톱 두 벌)', () => {
    const { unmount } = render(<TeamDetailPageView model={managerModel()} />);
    expect(screen.getAllByRole('button', { name: '상단 이미지 변경' })).toHaveLength(2);
    unmount();

    render(<TeamDetailPageView model={managerModel({ coverEditor: undefined, manageMenu: undefined })} />);
    expect(screen.queryByRole('button', { name: '상단 이미지 변경' })).not.toBeInTheDocument();
  });

  it('알약 버튼을 누르면 시트가 열리고, 사진이 없으면 "사진 올리기"만 있다', () => {
    render(<TeamDetailPageView model={managerModel()} />);
    fireEvent.click(screen.getAllByRole('button', { name: '상단 이미지 변경' })[0]);
    const sheet = screen.getByRole('dialog', { name: '상단 이미지' });
    expect(within(sheet).getByText('아직 상단 이미지가 없어요')).toBeInTheDocument();
    expect(within(sheet).getByRole('button', { name: '사진 올리기' })).toBeInTheDocument();
    expect(within(sheet).queryByRole('button', { name: '기본(로고 배경)으로 되돌리기' })).not.toBeInTheDocument();
  });

  it('사진을 고르면 저장을 맡기고, 저장되면 시트가 닫힌다', async () => {
    const onUpload = vi.fn(async () => true);
    render(<TeamDetailPageView model={managerModel({ coverEditor: editor({ onUpload }) })} />);
    fireEvent.click(screen.getAllByRole('button', { name: '상단 이미지 변경' })[0]);
    const file = new File(['x'], 'cover.png', { type: 'image/png' });
    fireEvent.change(screen.getByLabelText('상단 이미지 파일 선택'), { target: { files: [file] } });
    await waitFor(() => expect(onUpload).toHaveBeenCalledWith(file));
    await waitFor(() => expect(screen.queryByRole('dialog', { name: '상단 이미지' })).not.toBeInTheDocument());
  });

  it('저장이 실패하면 시트가 열린 채 오류를 보인다', async () => {
    const onUpload = vi.fn(async () => false);
    const model = managerModel({ coverEditor: editor({ onUpload, error: '상단 이미지를 저장하지 못했어요. 잠시 후 다시 시도해 주세요.' }) });
    render(<TeamDetailPageView model={model} />);
    fireEvent.click(screen.getAllByRole('button', { name: '상단 이미지 변경' })[0]);
    fireEvent.change(screen.getByLabelText('상단 이미지 파일 선택'), { target: { files: [new File(['x'], 'cover.png', { type: 'image/png' })] } });
    await waitFor(() => expect(onUpload).toHaveBeenCalled());
    expect(screen.getByRole('dialog', { name: '상단 이미지' })).toBeInTheDocument();
    expect(screen.getByRole('alert')).toHaveTextContent('상단 이미지를 저장하지 못했어요');
  });

  it('사진이 있으면 "다른 사진 고르기"와 "기본(로고 배경)으로 되돌리기"가 있고, 되돌리면 시트가 닫힌다', async () => {
    const onRemove = vi.fn(async () => true);
    render(<TeamDetailPageView model={managerModel({ coverEditor: editor({ coverImageUrl: COVER, onRemove }) })} />);
    fireEvent.click(screen.getAllByRole('button', { name: '상단 이미지 변경' })[0]);
    const sheet = screen.getByRole('dialog', { name: '상단 이미지' });
    expect(within(sheet).getByRole('button', { name: '다른 사진 고르기' })).toBeInTheDocument();
    fireEvent.click(within(sheet).getByRole('button', { name: '기본(로고 배경)으로 되돌리기' }));
    await waitFor(() => expect(onRemove).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(screen.queryByRole('dialog', { name: '상단 이미지' })).not.toBeInTheDocument());
  });

  it('저장 중에는 버튼이 막히고 "저장하는 중…"으로 바뀐다', () => {
    render(<TeamDetailPageView model={managerModel({ coverEditor: editor({ pending: true }) })} />);
    fireEvent.click(screen.getAllByRole('button', { name: '상단 이미지 변경' })[0]);
    expect(screen.getByRole('button', { name: '저장하는 중…' })).toBeDisabled();
  });
});

describe('팀 상세 — 만든 직후 안내 카드', () => {
  it('막 만든 팀장에게, 사진이 아직 없을 때만 보인다(모바일·데스크톱 두 벌)', () => {
    render(<TeamDetailPageView model={managerModel({ justCreated: true })} />);
    expect(screen.getAllByText(NUDGE)).toHaveLength(2);
  });

  it.each([
    ['만든 직후가 아니면', { justCreated: false }],
    ['이미 상단 이미지가 있으면', { justCreated: true, coverEditor: editor({ coverImageUrl: COVER }) }],
    ['팀장·매니저가 아니면', { justCreated: true, coverEditor: undefined }],
  ] as const)('%s 보이지 않는다', (_label, extra) => {
    render(<TeamDetailPageView model={managerModel(extra)} />);
    expect(screen.queryByText(NUDGE)).not.toBeInTheDocument();
  });

  it('올리기를 누르면 같은 시트가 열리고, ×를 누르면 안내가 사라진다', () => {
    render(<TeamDetailPageView model={managerModel({ justCreated: true })} />);
    fireEvent.click(screen.getAllByRole('button', { name: '올리기' })[0]);
    expect(screen.getByRole('dialog', { name: '상단 이미지' })).toBeInTheDocument();
    fireEvent.click(within(screen.getByRole('dialog', { name: '상단 이미지' })).getByRole('button', { name: '닫기' }));

    fireEvent.click(screen.getAllByRole('button', { name: '안내 닫기' })[0]);
    expect(screen.queryByText(NUDGE)).not.toBeInTheDocument();
  });
});
