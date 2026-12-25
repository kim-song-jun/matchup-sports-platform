import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { http, HttpResponse } from 'msw';
import { setupServer } from 'msw/node';
import { useState } from 'react';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { useV1TeamMembers } from '@/hooks/use-v1-api';
import type { V1TournamentGenderCategory } from '@/types/api';
import { AddPlayerForm, getMemberIneligibility } from './roster-add-player-form';

vi.mock('next/navigation', () => ({ useSearchParams: () => new URLSearchParams() }));

type Member = {
  userId: string;
  displayName: string;
  realName: string;
  gender: 'male' | 'female' | null;
  role: 'member';
  birthDate: string;
  phone: string;
};

function member(userId: string, name: string, overrides: Partial<Member> = {}): Member {
  return { userId, displayName: name, realName: name, gender: 'male', role: 'member', birthDate: '1995-03-21', phone: '01012345678', ...overrides };
}

let members: Member[] = [];
const server = setupServer(
  http.get('*/api/v1/teams/team/members', () =>
    HttpResponse.json({ status: 'success', data: { items: members, pageInfo: { hasNext: false, nextCursor: null } } }),
  ),
);
beforeAll(() => server.listen({ onUnhandledRequest: 'error' }));
afterEach(() => { cleanup(); members = []; });
afterAll(() => server.close());

type Submitted = Parameters<React.ComponentProps<typeof AddPlayerForm>['onSubmit']>[0];

function Harness({
  onSubmit = vi.fn(),
  genderCategory = null,
  registeredUserIds = new Set<string>(),
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } }),
}: {
  onSubmit?: (data: Submitted) => void;
  genderCategory?: V1TournamentGenderCategory | null;
  registeredUserIds?: Set<string>;
  client?: QueryClient;
}) {
  const [footer, setFooter] = useState<HTMLElement | null>(null);
  return (
    <QueryClientProvider client={client}>
      <AddPlayerForm
        formId="add"
        teamId="team"
        genderCategory={genderCategory}
        registeredUserIds={registeredUserIds}
        isSubmitting={false}
        error={null}
        footerSlot={footer}
        onSubmit={onSubmit}
        onRemove={vi.fn()}
      />
      <div ref={setFooter} data-testid="footer" />
    </QueryClientProvider>
  );
}

/** 팀원 목록 화면처럼 같은 팀원을 한 번에 읽는 화면. */
function MemberListScreen() {
  const query = useV1TeamMembers('team', { limit: 50 });
  return <ul>{query.data?.items.map((item) => <li key={item.userId}>{item.displayName}</li>)}</ul>;
}

async function pickMember(userId: string, name: RegExp) {
  const select = await screen.findByLabelText(/팀원 선택/);
  await waitFor(() => expect(within(select).getByRole('option', { name })).toBeInTheDocument());
  fireEvent.change(select, { target: { value: userId } });
}

describe('AddPlayerForm — 팀원 선택', () => {
  it('선택한 팀원의 성별을 읽기 전용으로 채우고, 성별이 없는 팀원은 미입력으로 구분한다', async () => {
    members = [member('male', '남자선수'), member('female', '여자선수', { gender: 'female' }), member('unknown', '미입력선수', { gender: null })];
    render(<Harness />);

    await pickMember('male', /남자선수/);
    expect(screen.getByLabelText('성별')).toHaveValue('남성');
    expect(screen.getByLabelText('성별')).toHaveAttribute('readonly');
    fireEvent.change(screen.getByLabelText(/팀원 선택/), { target: { value: 'female' } });
    expect(screen.getByLabelText('성별')).toHaveValue('여성');
    fireEvent.change(screen.getByLabelText(/팀원 선택/), { target: { value: 'unknown' } });
    expect(screen.getByLabelText('성별')).toHaveValue('미입력');
  });

  it('팀원이 8명 이상일 때만 이름 검색을 보여 준다', async () => {
    members = Array.from({ length: 7 }, (_, i) => member(`u-${i}`, `선수${i}`));
    const fewer = render(<Harness />);
    await screen.findByRole('option', { name: /선수0/ });
    expect(screen.queryByLabelText('팀원 이름 검색')).not.toBeInTheDocument();
    fewer.unmount();

    members = Array.from({ length: 8 }, (_, i) => member(`u-${i}`, `선수${i}`));
    render(<Harness />);
    expect(await screen.findByLabelText('팀원 이름 검색')).toBeInTheDocument();
  });

  it('이미 등록된 팀원과 프로필이 모자란 팀원은 고를 수 없고 이유가 옵션에 붙는다', async () => {
    members = [member('u-1', '등록됨'), member('u-2', '번호없음', { phone: '' }), member('u-3', '고를수있음')];
    render(<Harness registeredUserIds={new Set(['u-1'])} />);

    expect(await screen.findByRole('option', { name: /등록됨.*이미 등록됨/ })).toBeDisabled();
    expect(screen.getByRole('option', { name: /번호없음.*휴대폰 번호 미입력/ })).toBeDisabled();
    expect(screen.getByRole('option', { name: /고를수있음/ })).toBeEnabled();
  });

  it('성별 구분 대회에서는 다른 성별 팀원을 고를 수 없다', async () => {
    members = [member('u-1', '남자선수'), member('u-2', '여자선수', { gender: 'female' })];
    render(<Harness genderCategory="female" />);

    expect(await screen.findByRole('option', { name: /남자선수.*여성부 대회예요/ })).toBeDisabled();
    expect(screen.getByRole('option', { name: /여자선수/ })).toBeEnabled();
  });

  it('팀원이 없으면 안내만 보이고 제출 영역을 만들지 않는다', async () => {
    render(<Harness />);

    expect(await screen.findByText('팀원이 없어요')).toBeInTheDocument();
    expect(screen.getByTestId('footer')).toBeEmptyDOMElement();
  });
});

// #1430: 긴 추가 폼에서 하단 '추가' 버튼이 입력칸을 덮고 상단 버튼과 이름이 같았다 — 제출은 폼 밖 하단 영역에 둔다.
describe('AddPlayerForm — 팀원 목록 화면과 오가기', () => {
  const listScreen = (client: QueryClient) => (
    <QueryClientProvider client={client}><MemberListScreen /></QueryClientProvider>
  );

  it('팀원 목록을 보고 온 뒤에도 팀원을 고를 수 있다', async () => {
    members = [member('u-1', '먼저본팀원')];
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const list = render(listScreen(client));
    await screen.findByText('먼저본팀원');
    list.unmount();

    render(<Harness client={client} />);
    expect(await screen.findByRole('option', { name: /먼저본팀원/ })).toBeEnabled();
  });

  it('선수 추가를 열었다 돌아가도 팀원 목록이 그대로 보인다', async () => {
    members = [member('u-1', '먼저본팀원')];
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const form = render(<Harness client={client} />);
    await screen.findByRole('option', { name: /먼저본팀원/ });
    form.unmount();

    render(listScreen(client));
    expect(await screen.findByText('먼저본팀원')).toBeInTheDocument();
  });
});

describe('AddPlayerForm — 제출 영역', () => {
  it('제출 "선수 등록"은 폼 카드 밖 하단 영역에만 있다', async () => {
    members = [member('u-1', '김하나')];
    render(<Harness />);

    const footer = screen.getByTestId('footer');
    expect(await within(footer).findByRole('button', { name: '선수 등록' })).toBeInTheDocument();
    expect(screen.getAllByRole('button', { name: '선수 등록' })).toHaveLength(1);
  });

  it('남은 필수 항목 수가 실제 미입력 수와 같고, 채울수록 줄어 제출이 켜진다', async () => {
    members = [member('u-1', '김하나'), member('u-3', '박셋', { phone: '' })];
    render(<Harness />);
    const footer = screen.getByTestId('footer');
    const submit = await within(footer).findByRole('button', { name: '선수 등록' });

    expect(footer).toHaveTextContent('필수 항목 4개가 남았어요 · 팀원 선택, 실명, 생년월일, 휴대폰 번호');
    expect(submit).toBeDisabled();

    await pickMember('u-1', /김하나/);
    expect(footer).not.toHaveTextContent('필수 항목');
    expect(submit).toBeEnabled();

    // 휴대폰이 없는 팀원을 고르면 정확히 그 한 항목만 남는다.
    fireEvent.change(screen.getByLabelText(/팀원 선택/), { target: { value: 'u-3' } });
    expect(footer).toHaveTextContent('필수 항목 1개가 남았어요 · 휴대폰 번호');
    expect(submit).toBeDisabled();
  });

  it('"선수 등록"을 누르면 팀원 프로필과 골키퍼·선출 선택값을 그대로 넘긴다', async () => {
    members = [member('u-1', '김하나')];
    const onSubmit = vi.fn();
    render(<Harness onSubmit={onSubmit} />);
    await pickMember('u-1', /김하나/);

    const goalkeeper = screen.getByRole('checkbox', { name: '골키퍼(GK)로 등록해요' });
    expect(goalkeeper).not.toBeChecked();
    fireEvent.click(goalkeeper);
    fireEvent.click(screen.getByRole('radio', { name: '선출' }));
    fireEvent.click(within(screen.getByTestId('footer')).getByRole('button', { name: '선수 등록' }));

    expect(onSubmit).toHaveBeenCalledTimes(1);
    expect(onSubmit.mock.calls[0][0]).toMatchObject({
      userId: 'u-1',
      realName: '김하나',
      birthDate: '1995-03-21',
      phone: '01012345678',
      goalkeeper: true,
      eligibilityStatus: 'pro',
    });
    expect(onSubmit.mock.calls[0][0]).not.toHaveProperty('gender');
  });
});

// 감사 finding #49: 명단 추가 화면이 실명·생년월일·휴대폰만 보고 "선택 가능"으로 표시해,
// 여성부 대회의 남성 팀원·mixed 대회의 성별 미등록 팀원이 눌러 봐야 서버 400을 받았다.
// 서버 evaluateRosterCandidate(tournament-players.service.ts)와 같은 메시지로 미리 판정한다.
describe('getMemberIneligibility', () => {
  const completeMaleMember = { realName: '김선수', birthDate: '1995-03-15', phone: '01011112222', gender: 'male' as const };
  const completeFemaleMember = { ...completeMaleMember, gender: 'female' as const };

  it('allows a profile-complete member when the tournament has no gender restriction', () => {
    expect(getMemberIneligibility(completeMaleMember, null)).toBeNull();
  });

  it('blocks incomplete profiles with the same message the server uses', () => {
    const result = getMemberIneligibility({ realName: '', birthDate: '', phone: '', gender: null }, null);
    // 빠진 칸과 채우는 곳(팀원 본인의 프로필 수정)을 함께 말한다 — 서버 evaluateRosterCandidate 와 같은 기준.
    expect(result).toEqual({
      listReason: '실명·생년월일·휴대폰 번호 미입력',
      message: '이 팀원의 프로필에 실명·생년월일·휴대폰 번호가 없어 선수로 등록할 수 없어요. 팀원에게 마이 > 설정 > 프로필 수정에서 입력해 달라고 요청해 주세요.',
    });
  });

  it('blocks a male member in a female-only tournament', () => {
    const result = getMemberIneligibility(completeMaleMember, 'female');
    expect(result?.message).toBe('여성부 대회에는 여성 팀원만 등록할 수 있어요.');
  });

  it('allows a female member in a female-only tournament', () => {
    expect(getMemberIneligibility(completeFemaleMember, 'female')).toBeNull();
  });

  it('blocks a mixed-tournament member with no gender on file, even with a complete profile otherwise', () => {
    const result = getMemberIneligibility({ ...completeMaleMember, gender: null }, 'mixed');
    expect(result?.message).toBe('이 팀원의 프로필에 성별이 없어 선수로 등록할 수 없어요. 팀원에게 마이 > 설정 > 프로필 수정에서 입력해 달라고 요청해 주세요.');
  });

  it('allows a mixed-tournament member with any gender on file', () => {
    expect(getMemberIneligibility(completeMaleMember, 'mixed')).toBeNull();
    expect(getMemberIneligibility(completeFemaleMember, 'mixed')).toBeNull();
  });
});
