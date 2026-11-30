import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { http, HttpResponse } from 'msw';
import { setupServer } from 'msw/node';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { ActivityProfileRequiredModal } from '@/components/auth/activity-profile-required-modal';
import { PhoneVerificationRequiredModal } from '@/components/auth/phone-verification/phone-verification-required-modal';
import { useV1ApplyTeamMatch } from '@/hooks/use-v1-api';
import { TeamMatchApplyTeamSheet } from './team-match-detail-sheets';
import type { TeamMatchDetailViewModel } from './team-matches.types';

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), back: vi.fn() }),
}));

type Picker = NonNullable<TeamMatchDetailViewModel['applyTeamPicker']>;

const makeTeam = (teamId: string, name: string, eligible = true): Picker['teams'][number] => ({
  teamId,
  name,
  logoUrl: null,
  roleLabel: '팀장',
  eligible,
  reason: eligible ? null : '이미 신청했어요',
});

function renderSheet(teams: Picker['teams']) {
  const submit = vi.fn().mockResolvedValue({});
  render(
    <TeamMatchApplyTeamSheet
      picker={{ teams, defaultTeamId: teams[0].teamId, submit }}
      opponentCost={null}
      onClose={vi.fn()}
      onApplied={vi.fn()}
    />,
  );
  return submit;
}

// jsdom 은 포인터 캡처를 구현하지 않는다. 실제 브라우저에서는 시트가 pointerdown 을 캡처하면
// click 이 시트로 재지정돼 label 활성화가 사라지므로, 캡처가 걸렸는지를 관측한다.
const setCapture = vi.fn();
const proto = HTMLElement.prototype as unknown as Record<string, unknown>;
proto.setPointerCapture = setCapture;
proto.hasPointerCapture = () => false;
proto.releasePointerCapture = vi.fn();

afterEach(() => {
  cleanup();
  setCapture.mockClear();
});

function pressLabel(name: RegExp) {
  const label = screen.getByRole('radio', { name }).closest('label') as HTMLElement;
  fireEvent.pointerDown(label, { pointerId: 1, clientY: 0 });
  fireEvent.pointerUp(label, { pointerId: 1, clientY: 0 });
  fireEvent.click(label);
  return label;
}

describe('TeamMatchApplyTeamSheet 팀 선택', () => {
  it('두 번째 팀 행을 누르면 선택·버튼 문구·신청 팀이 바뀌고 포인터를 가로채지 않는다', () => {
    const submit = renderSheet([makeTeam('t1', '가나다FC'), makeTeam('t2', '라마바FC'), makeTeam('t3', '사아자FC')]);
    expect(screen.getByRole('button', { name: '가나다FC로 신청하기' })).toBeTruthy();

    pressLabel(/라마바FC/);

    expect(setCapture).not.toHaveBeenCalled();
    expect((screen.getByRole('radio', { name: /라마바FC/ }) as HTMLInputElement).checked).toBe(true);
    expect((screen.getByRole('radio', { name: /가나다FC/ }) as HTMLInputElement).checked).toBe(false);
    fireEvent.click(screen.getByRole('button', { name: '라마바FC로 신청하기' }));
    expect(submit).toHaveBeenCalledWith('t2', null);
  });

  // L1 — "합정 유나이티드으로 신청": 받침 없는 이름에도 '으로' 가 붙었다.
  it.each([
    ['합정 유나이티드', '합정 유나이티드로 신청하기'],
    ['마포 FC', '마포 FC로 신청하기'],
    ['한강 러너스', '한강 러너스로 신청하기'],
    ['서울 팀', '서울 팀으로 신청하기'],
    ['라이벌', '라이벌로 신청하기'],
  ])('신청 버튼의 조사는 팀 이름 받침을 따른다: %s', (name, expected) => {
    renderSheet([makeTeam('t1', name)]);
    expect(screen.getByRole('button', { name: expected })).toBeTruthy();
  });

  it('잠긴 팀은 선택되지 않는다', () => {
    renderSheet([makeTeam('t1', '가나다FC'), makeTeam('t2', '라마바FC', false)]);
    pressLabel(/라마바FC/);
    expect(screen.getByRole('button', { name: '가나다FC로 신청하기' })).toBeTruthy();
  });

  it('본문은 스크롤에 양보하고 손잡이는 드래그로 잡는다', () => {
    renderSheet([makeTeam('t1', '가나다FC'), makeTeam('t2', '라마바FC')]);
    const dialog = screen.getByRole('dialog');
    fireEvent.pointerDown(dialog, { pointerId: 1, clientY: 0 });
    expect(setCapture).not.toHaveBeenCalled();
    const handle = dialog.querySelector('.tm-filter-sheet-handle');
    expect(handle).not.toBeNull();
    fireEvent.pointerDown(handle!, { pointerId: 2, clientY: 0 });
    expect(setCapture).toHaveBeenCalledTimes(1);
  });
});

describe('TeamMatchApplyTeamSheet 신청이 막혔을 때', () => {
  // 실제 훅과 MSW 로 그려 첫 렌더가 느리다.
  vi.setConfig({ testTimeout: 20_000 });

  const STAMP = '2026-10-01T00:00:00.000Z';
  const SERVER_ERROR_MESSAGE = '서버에서 문제가 생겼어요.';
  const GATES = [
    { code: 'ACTIVITY_PROFILE_REQUIRED', message: '활동하려면 정보를 먼저 입력해 주세요.', details: { missing: ['interestSport'] }, modalTitle: '1가지가 더 필요해요', dismiss: '다음에 할게요' },
    { code: 'PHONE_VERIFICATION_REQUIRED', message: '휴대폰 본인인증을 완료해야 이용할 수 있어요.', details: null, modalTitle: '휴대폰 본인인증이 필요해요', dismiss: '나중에' },
  ];
  const APPLY_PATH = '*/api/v1/team-matches/tm-1/applications';
  const server = setupServer(http.post('*/api/v1/logs/client-error', () => new HttpResponse(null, { status: 204 })));
  const onApplied = vi.fn();

  beforeAll(() => server.listen({ onUnhandledRequest: 'error' }));
  beforeEach(() => vi.stubEnv('NEXT_PUBLIC_API_URL', 'http://localhost/api/v1'));
  afterEach(() => {
    server.resetHandlers();
    vi.unstubAllEnvs();
    onApplied.mockClear();
  });
  afterAll(() => server.close());

  // 실제 상세 화면이 시트에 넘기는 submit 과 같은 훅 호출이다.
  function Sheet() {
    const apply = useV1ApplyTeamMatch('tm-1');
    return (
      <TeamMatchApplyTeamSheet
        picker={{
          teams: [makeTeam('t1', '가나다FC')],
          defaultTeamId: 't1',
          submit: (teamId, message) => apply.mutateAsync({ applicantTeamId: teamId, message }),
        }}
        opponentCost={null}
        onClose={vi.fn()}
        onApplied={onApplied}
      />
    );
  }

  function renderSheetWithModals() {
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
    render(
      <QueryClientProvider client={queryClient}>
        <Sheet />
        <ActivityProfileRequiredModal />
        <PhoneVerificationRequiredModal />
      </QueryClientProvider>,
    );
  }

  it.each(GATES)('$code 에 막히면 창만 뜨고, 창을 닫은 시트에 오류 문구가 없고 다시 신청할 수 있다', async (gate) => {
    server.use(
      http.post(APPLY_PATH, () =>
        HttpResponse.json({ status: 'error', statusCode: 403, code: gate.code, message: gate.message, details: gate.details, timestamp: STAMP }, { status: 403 }),
      ),
    );
    renderSheetWithModals();
    fireEvent.click(screen.getByRole('button', { name: '가나다FC로 신청하기' }));
    expect(await screen.findByText(gate.modalTitle)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: gate.dismiss }));
    await waitFor(() => expect(screen.queryByText(gate.modalTitle)).not.toBeInTheDocument());

    expect(screen.queryByText(gate.message)).not.toBeInTheDocument();
    expect(screen.queryByText('신청하지 못했어요. 잠시 후 다시 시도해 주세요.')).not.toBeInTheDocument();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: '가나다FC로 신청하기' })).toBeEnabled();
    expect(onApplied).not.toHaveBeenCalled();
  });

  it.each([
    {
      label: '서버 오류',
      respond: () => HttpResponse.json({ status: 'error', statusCode: 500, code: 'INTERNAL_ERROR', message: SERVER_ERROR_MESSAGE, details: null, timestamp: STAMP }, { status: 500 }),
      shown: SERVER_ERROR_MESSAGE,
    },
    { label: '네트워크 끊김', respond: () => HttpResponse.error(), shown: '신청하지 못했어요. 잠시 후 다시 시도해 주세요.' },
  ])('$label 로 실패하면 창은 뜨지 않고 시트 안에 오류 문구를 보여 준다', async ({ respond, shown }) => {
    server.use(http.post(APPLY_PATH, respond));
    renderSheetWithModals();
    fireEvent.click(screen.getByRole('button', { name: '가나다FC로 신청하기' }));

    expect(await screen.findByRole('alert')).toHaveTextContent(shown);
    expect(screen.queryByText('1가지가 더 필요해요')).not.toBeInTheDocument();
    expect(screen.queryByText('휴대폰 본인인증이 필요해요')).not.toBeInTheDocument();
  });
});
