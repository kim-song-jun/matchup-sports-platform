import { QueryClient, QueryClientProvider, useQuery } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor, cleanup } from '@testing-library/react';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { http, HttpResponse } from 'msw';
import { setupServer } from 'msw/node';
import { ActivityProfileRequiredModal } from '@/components/auth/activity-profile-required-modal';
import { PhoneVerificationRequiredModal } from '@/components/auth/phone-verification/phone-verification-required-modal';
import { getV1ApiBaseUrl, v1Get } from '@/lib/api-client';
import { v1Keys } from '@/lib/query-keys';
import { MatchLifecyclePanel } from './match-lifecycle-panel';

const { replace } = vi.hoisted(() => ({ replace: vi.fn() }));
vi.mock('next/navigation', () => ({ useRouter: () => ({ replace }) }));
const server = setupServer(http.post('*/api/v1/logs/client-error', () => HttpResponse.json({ status: 'success', data: null })));
const api = getV1ApiBaseUrl();
let status = 'on_hold';
const lifecycle = { canEdit: true, canDelete: false, canConfirmProceed: true, onHoldReason: 'UNDER_CAPACITY' as const };
const ok = (data: unknown) => HttpResponse.json({ status: 'success', data, timestamp: new Date().toISOString() });

function Preview({ canDelete = false }: { canDelete?: boolean }) {
  const query = useQuery({ queryKey: v1Keys.match('test'), queryFn: () => v1Get<{ status: string }>('/matches/test') });
  return query.data ? <MatchLifecyclePanel id="test" domain="matches" status={query.data.status} lifecycle={{ ...lifecycle, canDelete, canConfirmProceed: query.data.status === 'on_hold' }} canManage current={3} capacity={10} /> : null;
}
function mount(element = <Preview />) {
  return render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } })}>
    {element}
    <ActivityProfileRequiredModal />
    <PhoneVerificationRequiredModal />
  </QueryClientProvider>);
}
beforeAll(() => server.listen({ onUnhandledRequest: 'error' }));
afterAll(() => server.close());
afterEach(() => { cleanup(); server.resetHandlers(); vi.clearAllMocks(); });
beforeEach(() => {
  status = 'on_hold';
  server.use(http.get(`${api}/matches/test`, () => ok({ status })));
});

describe('match lifecycle actions', () => {
  it('requires explicit confirmation and then displays server-confirmed status after refetch', async () => {
    server.use(http.post(`${api}/matches/test/confirm-proceed`, () => { status = 'scheduled'; return ok({ status }); }));
    mount();
    fireEvent.click(await screen.findByRole('button', { name: '현재 인원으로 진행' }));
    expect(status).toBe('on_hold');
    expect(screen.getByText('현재 3/10명으로 진행할까요? 확정 참가자에게 알려요.')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: '확인' }));
    expect(await screen.findByRole('heading', { name: '진행 확정' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: '현재 인원으로 진행' })).not.toBeInTheDocument();
  });

  it('server rejection keeps the match on hold and exposes the failure', async () => {
    server.use(http.post(`${api}/matches/test/confirm-proceed`, () => HttpResponse.json({ status: 'error', statusCode: 409, code: 'STATE_CONFLICT', message: '확정 참가자가 없어 진행할 수 없어요.' }, { status: 409 })));
    mount();
    fireEvent.click(await screen.findByRole('button', { name: '현재 인원으로 진행' }));
    fireEvent.click(screen.getByRole('button', { name: '확인' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('확정 참가자가 없어 진행할 수 없어요.');
    expect(screen.getByRole('heading', { name: '보류 · 진행 결정 대기' })).toBeInTheDocument();
  });

  it('shows the shared Korean copy for an English state conflict instead of the server sentence or its code', async () => {
    server.use(http.post(`${api}/matches/test/confirm-proceed`, () => HttpResponse.json({ status: 'error', statusCode: 409, code: 'STATE_CONFLICT', message: 'Match state changed' }, { status: 409 })));
    mount();
    fireEvent.click(await screen.findByRole('button', { name: '현재 인원으로 진행' }));
    fireEvent.click(screen.getByRole('button', { name: '확인' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('지금 상태에서는 할 수 없는 작업이에요. 새로고침해서 확인해 주세요.');
    expect(screen.getByRole('alert')).not.toHaveTextContent('STATE_CONFLICT');
  });

  it('no-participant and guest surfaces never expose proceeding', () => {
    mount(<MatchLifecyclePanel id="test" domain="matches" status="on_hold" lifecycle={{ ...lifecycle, canConfirmProceed: false, onHoldReason: 'NO_PARTICIPANTS' }} canManage={false} current={1} capacity={10} />);
    expect(screen.getByText('확정 참가자가 없어 보류됐어요.')).toBeInTheDocument();
    expect(screen.queryByText(/다시 모집할 수 있어요/)).not.toBeInTheDocument();
    expect(screen.queryByRole('button')).not.toBeInTheDocument();
  });

  it.each(['in_progress', 'completion_pending'])('does not offer cancellation while %s', (status) => {
    mount(<MatchLifecyclePanel id="test" domain="matches" status={status} lifecycle={{ ...lifecycle, canConfirmProceed: false }} canManage current={3} capacity={10} />);
    expect(screen.queryByRole('button', { name: '매치 취소' })).not.toBeInTheDocument();
  });

  it('deletion waits for server success before navigating to the list', async () => {
    let deleted = false;
    let reads = 0;
    server.use(
      http.get(`${api}/matches/test`, () => { reads++; return deleted ? HttpResponse.json({ statusCode: 404, code: 'NOT_FOUND_OR_ARCHIVED', message: '삭제된 매치' }, { status: 404 }) : ok({ status }); }),
      http.delete(`${api}/matches/test`, () => { deleted = true; return ok({ deleted: true }); }),
    );
    mount(<Preview canDelete />);
    fireEvent.click(await screen.findByRole('button', { name: '매치 삭제' }));
    expect(replace).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: '확인' }));
    await waitFor(() => expect(replace).toHaveBeenCalledWith('/matches'));
    expect(deleted).toBe(true);
    expect(reads).toBe(1);
  });

  describe('휴대폰 인증·활동 정보 게이트', () => {
    const gates = [
      { code: 'ACTIVITY_PROFILE_REQUIRED', message: '활동하려면 정보를 먼저 입력해 주세요.', details: { missing: ['interestSport'] }, modalTitle: '1가지가 더 필요해요' },
      { code: 'PHONE_VERIFICATION_REQUIRED', message: '휴대폰 본인인증을 완료해야 이용할 수 있어요.', details: null, modalTitle: '휴대폰 본인인증이 필요해요' },
    ];

    it.each(gates)('확인이 $code 에 막히면 안내 창만 뜨고 패널 안에는 같은 오류를 겹쳐 그리지 않는다', async ({ code, message, details, modalTitle }) => {
      server.use(http.post(`${api}/matches/test/confirm-proceed`, () => HttpResponse.json({ status: 'error', statusCode: 403, code, message, details }, { status: 403 })));
      mount();
      fireEvent.click(await screen.findByRole('button', { name: '현재 인원으로 진행' }));
      fireEvent.click(screen.getByRole('button', { name: '확인' }));

      expect(await screen.findByText(modalTitle)).toBeInTheDocument();
      expect(screen.queryByText(message)).not.toBeInTheDocument();
      expect(screen.queryByText('처리에 실패했어요. 다시 시도해 주세요.')).not.toBeInTheDocument();
      expect(screen.getByRole('heading', { name: '보류 · 진행 결정 대기' })).toBeInTheDocument();
      expect(screen.getByRole('button', { name: '확인' })).toBeEnabled();
    });

    it('앞선 실패 문구가 떠 있어도 다시 누른 확인이 게이트에 막히면 그 문구를 치우고 안내 창만 남긴다', async () => {
      let attempts = 0;
      server.use(http.post(`${api}/matches/test/confirm-proceed`, () => {
        attempts += 1;
        return attempts === 1
          ? HttpResponse.json({ status: 'error', statusCode: 500, code: 'INTERNAL_ERROR', message: '서버에서 문제가 생겼어요.' }, { status: 500 })
          : HttpResponse.json({ status: 'error', statusCode: 403, code: 'ACTIVITY_PROFILE_REQUIRED', message: '활동하려면 정보를 먼저 입력해 주세요.', details: { missing: ['interestSport'] } }, { status: 403 });
      }));
      mount();
      fireEvent.click(await screen.findByRole('button', { name: '현재 인원으로 진행' }));
      fireEvent.click(screen.getByRole('button', { name: '확인' }));
      expect(await screen.findByRole('alert')).toHaveTextContent('서버에서 문제가 생겼어요.');
      fireEvent.click(screen.getByRole('button', { name: '확인' }));

      expect(await screen.findByText('1가지가 더 필요해요')).toBeInTheDocument();
      expect(screen.queryByRole('alert')).not.toBeInTheDocument();
      expect(attempts).toBe(2);
    });

    it('다른 오류(서버 500)는 안내 창 없이 패널 안에 서버 문구를 그린다', async () => {
      server.use(http.post(`${api}/matches/test/confirm-proceed`, () => HttpResponse.json({ status: 'error', statusCode: 500, code: 'INTERNAL_ERROR', message: '서버에서 문제가 생겼어요.' }, { status: 500 })));
      mount();
      fireEvent.click(await screen.findByRole('button', { name: '현재 인원으로 진행' }));
      fireEvent.click(screen.getByRole('button', { name: '확인' }));

      expect(await screen.findByRole('alert')).toHaveTextContent('서버에서 문제가 생겼어요.');
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    });

    it('네트워크 실패는 안내 창 없이 패널 안에 일반 실패 문구를 그린다', async () => {
      server.use(http.post(`${api}/matches/test/confirm-proceed`, () => HttpResponse.error()));
      mount();
      fireEvent.click(await screen.findByRole('button', { name: '현재 인원으로 진행' }));
      fireEvent.click(screen.getByRole('button', { name: '확인' }));

      expect(await screen.findByRole('alert')).toHaveTextContent('처리에 실패했어요. 다시 시도해 주세요.');
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    });
  });
});
