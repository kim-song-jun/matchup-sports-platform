/**
 * 채팅방에서 직접 누른 보내기(글·사진·파일·일정/매치 공유)가 휴대폰 인증·활동 정보 게이트에 막히면
 * 전역 안내 창만 뜨고, 채팅방에는 같은 뜻의 오류 안내를 겹쳐 그리지 않는다. 서버·네트워크 실패는 그대로 보인다.
 * 보내기는 실제 훅이 MSW 서버에 보낸 요청의 응답으로 확인하고, 업로드(게이트 면제·브라우저 이미지 처리)만 대체한다.
 */
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { ActivityProfileRequiredModal } from '@/components/auth/activity-profile-required-modal';
import { PhoneVerificationRequiredModal } from '@/components/auth/phone-verification/phone-verification-required-modal';
import { v1Keys } from '@/lib/query-keys';
import { message, sendResult, server, state, timestamp } from './community-api-clients.message-sync.fixture';
import { ChatRoomPageClient } from './community-api-clients';

vi.setConfig({ testTimeout: 30_000 });

vi.mock('@/lib/v1-socket', () => ({ getV1Socket: () => ({ on: vi.fn(), off: vi.fn() }) }));
vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn() }),
  usePathname: () => '/chat/room-1',
  useSearchParams: () => new URLSearchParams(),
}));
vi.mock('@/hooks/use-v1-api', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/hooks/use-v1-api')>()),
  useV1UploadImages: () => ({ mutateAsync: async ([file]: File[]) => ({ urls: [`/uploads/${file.name}`] }) }),
  useV1UploadChatFile: () => ({ mutateAsync: async (file: File) => ({ fileId: 'file-1', name: file.name, size: 10, mimeType: 'application/pdf' }) }),
}));

const GATES = [
  { code: 'ACTIVITY_PROFILE_REQUIRED', message: '활동하려면 정보를 먼저 입력해 주세요.', details: { missing: ['interestSport'] }, modalTitle: '1가지가 더 필요해요', dismiss: '다음에 할게요' },
  { code: 'PHONE_VERIFICATION_REQUIRED', message: '휴대폰 본인인증을 완료해야 이용할 수 있어요.', details: null, modalTitle: '휴대폰 본인인증이 필요해요', dismiss: '나중에' },
] as const;

const SEND = '*/api/v1/chat/rooms/room-1/messages';
const gated = (gate: (typeof GATES)[number]) => () =>
  HttpResponse.json({ status: 'error', statusCode: 403, code: gate.code, message: gate.message, details: gate.details, timestamp }, { status: 403 });
const serverError = () =>
  HttpResponse.json({ status: 'error', statusCode: 500, code: 'INTERNAL_ERROR', message: '서버에서 문제가 생겼어요.', details: null, timestamp }, { status: 500 });

beforeAll(() => server.listen({ onUnhandledRequest: 'error' }));
afterAll(() => server.close());
beforeEach(() => {
  vi.stubEnv('NEXT_PUBLIC_API_URL', 'http://localhost/api/v1');
  // Earlier than every send in these tests, as on the server: the outbox treats a confirmed message older than the
  // oldest loaded one as outside the list.
  state.messages = [{ ...message('msg-old', '이전 메시지'), sentAt: '2026-10-08T09:00:00.000Z' }];
  server.use(
    http.get('*/api/v1/me/schedule', () =>
      HttpResponse.json({ status: 'success', data: { items: [{ id: 'sch-1', teamId: 'team-1', title: '토요일 친선', startAt: '2099-10-04T10:00:00.000Z', teamName: '번개 FC', visibility: 'PUBLIC' }], nextCursor: null }, timestamp }),
    ),
    http.get('*/api/v1/me/matches', () => HttpResponse.json({ status: 'success', data: { items: [], pageInfo: { nextCursor: null, hasNext: false } }, timestamp })),
    http.get('*/api/v1/me/team-matches', () => HttpResponse.json({ status: 'success', data: { items: [], pageInfo: { nextCursor: null, hasNext: false } }, timestamp })),
    http.get('*/api/v1/me/teams', () => HttpResponse.json({ status: 'success', data: { items: [], pageInfo: { nextCursor: null, hasNext: false } }, timestamp })),
  );
});
afterEach(() => {
  server.resetHandlers();
  vi.unstubAllEnvs();
});

type User = ReturnType<typeof userEvent.setup>;
const photos = (count: number) => Array.from({ length: count }, (_, i) => new File([`p${i}`], `p${i}.jpg`, { type: 'image/jpeg' }));

const SCENARIOS = [
  {
    label: '글 보내기',
    fallback: '메시지를 전송하지 못했어요. 다시 시도해 주세요.',
    press: async (user: User) => {
      fireEvent.change(screen.getByLabelText('메시지 입력'), { target: { value: '안녕하세요' } });
      await user.click(screen.getByRole('button', { name: '전송' }));
    },
  },
  {
    label: '사진 보내기',
    fallback: '사진을 보내지 못했어요. 다시 시도해 주세요.',
    press: async (user: User) => {
      await user.click(screen.getByRole('button', { name: '보내기 메뉴 열기' }));
      fireEvent.change(screen.getByTestId('chat-album-input'), { target: { files: photos(1) } });
    },
  },
  {
    label: '파일 보내기',
    fallback: '파일을 보내지 못했어요. 다시 시도해 주세요.',
    press: async (user: User) => {
      await user.click(screen.getByRole('button', { name: '보내기 메뉴 열기' }));
      fireEvent.change(screen.getByTestId('chat-file-input'), { target: { files: [new File(['%PDF-'], 'a.pdf', { type: 'application/pdf' })] } });
    },
  },
  {
    label: '일정 공유',
    fallback: '공유하지 못했어요. 다시 시도해 주세요.',
    press: async (user: User) => {
      await user.click(screen.getByRole('button', { name: '보내기 메뉴 열기' }));
      await user.click(screen.getByRole('button', { name: '공유' }));
      await user.click(await screen.findByRole('button', { name: /토요일 친선/ }));
    },
  },
];

// 방 정보와 대화를 다 받아 와야 입력창이 자리를 잡는다 — 그 전에 쓴 글은 입력창이 다시 그려지며 사라진다.
async function renderReadyRoom() {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  // The signed-in viewer is known (the app shell fetched it); sending waits until it is.
  queryClient.setQueryData(v1Keys.authMe(), { user: { id: 'user-1' } });
  return render(
    <QueryClientProvider client={queryClient}>
      <ChatRoomPageClient roomId="room-1" />
      <ActivityProfileRequiredModal />
      <PhoneVerificationRequiredModal />
    </QueryClientProvider>,
  );
  await screen.findByText('들어오기 전 대화는 보이지 않아요');
}

async function dismissGateModal(user: User, gate: (typeof GATES)[number]) {
  const modal = await screen.findByRole('dialog', { name: gate.modalTitle });
  await user.click(within(modal).getByRole('button', { name: gate.dismiss }));
  await waitFor(() => expect(screen.queryByRole('dialog', { name: gate.modalTitle })).not.toBeInTheDocument());
}

describe('채팅방 보내기의 게이트 안내', () => {
  describe.each(SCENARIOS)('$label', (scenario) => {
    it.each(GATES)('$code 에 막히면 창만 뜨고, 채팅방에 오류 안내를 겹쳐 그리지 않는다', async (gate) => {
      const user = userEvent.setup();
      server.use(http.post(SEND, gated(gate)));
      await renderReadyRoom();

      await scenario.press(user);
      await dismissGateModal(user, gate);

      expect(screen.queryByText(gate.message)).not.toBeInTheDocument();
      expect(screen.queryByText(scenario.fallback)).not.toBeInTheDocument();
      expect(screen.getByLabelText('메시지 입력')).toBeEnabled();
    });

    it.each([
      { label: '서버 오류', respond: serverError, shown: '서버에서 문제가 생겼어요.' },
      { label: '네트워크 끊김', respond: () => HttpResponse.error(), shown: scenario.fallback },
    ])('$label 로 실패하면 창 없이 채팅방에 오류 안내를 보여 준다', async ({ respond, shown }) => {
      const user = userEvent.setup();
      server.use(http.post(SEND, respond));
      await renderReadyRoom();

      await scenario.press(user);

      // 사진·파일·공유는 보낸 글의 오류 줄과 알림 줄에 같은 문구가 함께 뜰 수 있다.
      expect((await screen.findAllByText(shown)).length).toBeGreaterThan(0);
      expect(screen.queryByRole('dialog', { name: '1가지가 더 필요해요' })).not.toBeInTheDocument();
      expect(screen.queryByRole('dialog', { name: '휴대폰 본인인증이 필요해요' })).not.toBeInTheDocument();
    });
  });

  it('보낸 글은 막혀도 실패한 말풍선으로 남아 창을 닫은 뒤 그대로 다시 보낼 수 있다', async () => {
    const user = userEvent.setup();
    server.use(http.post(SEND, gated(GATES[0])));
    await renderReadyRoom();

    await SCENARIOS[0].press(user);
    await dismissGateModal(user, GATES[0]);

    expect(screen.getByLabelText('메시지 입력')).toHaveValue('');
    const failed = await screen.findByRole('group', { name: /^전송하지 못한 메시지/ });
    expect(screen.getAllByText('안녕하세요').length).toBeGreaterThan(0);
    server.use(http.post(SEND, () => sendResult()));
    await user.click(within(failed).getByRole('button', { name: '다시 보내기' }));
    await waitFor(() => expect(screen.queryByRole('group', { name: /^전송하지 못한 메시지/ })).not.toBeInTheDocument());
    expect(screen.getAllByText('안녕하세요').length).toBeGreaterThan(0);
  });

  it('게이트에 막힌 글은 「전송 완료」 표시를 띄우지 않는다', async () => {
    const user = userEvent.setup();
    server.use(http.post(SEND, async () => {
      await new Promise((resolve) => setTimeout(resolve, 120));
      return gated(GATES[0])();
    }));
    await renderReadyRoom();

    await SCENARIOS[0].press(user);
    await screen.findByRole('dialog', { name: GATES[0].modalTitle });

    expect(screen.queryByRole('button', { name: '전송 완료', hidden: true })).not.toBeInTheDocument();
  });

  it('사진 두 장 중 둘째가 게이트에 막히면 이유 없이 몇 장이 갔는지만 알린다', async () => {
    const user = userEvent.setup();
    let posts = 0;
    server.use(http.post(SEND, () => (posts++ === 0 ? sendResult() : gated(GATES[0])())));
    await renderReadyRoom();

    await user.click(screen.getByRole('button', { name: '보내기 메뉴 열기' }));
    fireEvent.change(screen.getByTestId('chat-album-input'), { target: { files: photos(2) } });
    await dismissGateModal(user, GATES[0]);

    expect(await screen.findByText('사진 2장 중 1장만 보냈어요.')).toBeInTheDocument();
    expect(screen.queryByText(GATES[0].message)).not.toBeInTheDocument();
  });
});
