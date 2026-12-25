import { fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { V1ApiError } from '@/lib/api-client';
import { installMatchMedia } from '@/test/match-media';
import { ReportMenu } from './report-menu';

vi.mock('next/navigation', () => ({ usePathname: () => '/users/u-2' }));

const authMe = vi.hoisted(() => ({ value: {} as { data?: { user: { id: string } }; error?: unknown; isPending?: boolean; isError?: boolean } }));
vi.mock('@/hooks/use-v1-app-shell', () => ({ useV1AuthMe: () => authMe.value }));

let media: ReturnType<typeof installMatchMedia>;

beforeEach(() => {
  // 폰 폭 — 시트가 아니라 팝오버로 열려야 한다.
  media = installMatchMedia(390);
  authMe.value = { data: { user: { id: 'me' } } };
});

afterEach(() => media.restore());

const openMenu = () => {
  fireEvent.click(screen.getByRole('button', { name: '더보기' }));
  return screen.getByRole('menu', { name: '더보기' });
};

describe('ReportMenu', () => {
  it('로그인한 사용자에게는 대상이 채워진 신고 양식 링크를 준다', () => {
    render(<ReportMenu target={{ type: 'user', id: 'u-2' }} />);

    const item = within(openMenu()).getByRole('menuitem', { name: '이 사용자 신고하기' });

    expect(item).toHaveAttribute('href', '/my/inquiries/new?category=report&relatedType=user&relatedId=u-2');
  });

  it('비회원은 로그인 화면을 거치고 신고 양식 주소가 redirect 로 그대로 실린다', () => {
    authMe.value = { error: new V1ApiError({ status: 'error', timestamp: '2030-01-01T00:00:00.000Z', statusCode: 401, code: 'UNAUTHENTICATED', message: '로그인이 필요해요' }) };
    render(<ReportMenu target={{ type: 'match', id: 'm-1' }} />);

    const href = within(openMenu()).getByRole('menuitem', { name: '이 매치 신고하기' }).getAttribute('href') ?? '';

    expect(href.startsWith('/login?redirect=')).toBe(true);
    const redirect = new URL(href, 'https://teameet.invalid').searchParams.get('redirect');
    expect(redirect).toBe('/my/inquiries/new?category=report&relatedType=match&relatedId=m-1');
  });

  it('서버 오류로 로그인 여부를 못 읽었을 때는 로그인 화면으로 보내지 않는다', () => {
    authMe.value = { error: new V1ApiError({ status: 'error', timestamp: '2030-01-01T00:00:00.000Z', statusCode: 503, code: 'SERVICE_UNAVAILABLE', message: 'x' }) };
    render(<ReportMenu target={{ type: 'team', id: 't-1' }} />);

    expect(within(openMenu()).getByRole('menuitem', { name: '이 팀 신고하기' }).getAttribute('href')).toMatch(/^\/my\/inquiries\/new\?/);
  });

  it('내 프로필에서는 그리지 않는다', () => {
    const { container } = render(<ReportMenu target={{ type: 'user', id: 'me' }} />);

    expect(container).toBeEmptyDOMElement();
  });

  // 내가 누구인지 모르는 동안 사용자 대상을 그리면 내 프로필에서 ⋯ 가 잠깐 비쳤다 사라진다.
  it('사용자 대상은 로그인 확인이 끝나기 전에는 그리지 않는다', () => {
    authMe.value = { isPending: true };
    const { container } = render(<ReportMenu target={{ type: 'user', id: 'u-2' }} />);

    expect(container).toBeEmptyDOMElement();
  });

  it('사용자 대상은 로그인 확인이 서버 오류로 끝나도 그리지 않는다', () => {
    authMe.value = { isError: true, error: new V1ApiError({ status: 'error', timestamp: '2030-01-01T00:00:00.000Z', statusCode: 503, code: 'SERVICE_UNAVAILABLE', message: 'x' }) };
    const { container } = render(<ReportMenu target={{ type: 'user', id: 'me' }} />);

    expect(container).toBeEmptyDOMElement();
  });

  it('비회원(401)에게는 사용자 대상도 로그인 화면을 거쳐 그린다', () => {
    authMe.value = { isError: true, error: new V1ApiError({ status: 'error', timestamp: '2030-01-01T00:00:00.000Z', statusCode: 401, code: 'UNAUTHENTICATED', message: 'x' }) };
    render(<ReportMenu target={{ type: 'user', id: 'u-2' }} />);

    expect(within(openMenu()).getByRole('menuitem', { name: '이 사용자 신고하기' }).getAttribute('href')).toMatch(/^\/login\?redirect=/);
  });

  it('사용자가 아닌 대상은 로그인 확인 중이어도 그린다 — 소유 여부를 로그인으로 가르지 않는다', () => {
    authMe.value = { isPending: true };
    render(<ReportMenu target={{ type: 'match', id: 'm-1' }} />);

    expect(screen.getByRole('button', { name: '더보기' })).toBeInTheDocument();
  });

  it('여럿이 한 화면에 놓일 때 쓰라고 준 이름이 버튼과 메뉴 이름이 된다', () => {
    render(<ReportMenu target={{ type: 'user', id: 'u-9', from: 'review', reviewId: 'r-9' }} label="민수 후기 더보기" />);

    fireEvent.click(screen.getByRole('button', { name: '민수 후기 더보기' }));
    expect(screen.getByRole('menu', { name: '민수 후기 더보기' })).toBeInTheDocument();
  });

  it('식별자가 내 사용자 id 와 같아도 사용자 대상이 아니면 그린다', () => {
    render(<ReportMenu target={{ type: 'team', id: 'me' }} />);

    expect(screen.getByRole('button', { name: '더보기' })).toBeInTheDocument();
  });

  it('후기에서 열면 후기를 가리키는 문구를 쓰고 후기 출처를 주소에 싣는다', () => {
    render(<ReportMenu target={{ type: 'user', id: 'u-9', from: 'review', reviewId: 'r-9' }} />);

    const item = within(openMenu()).getByRole('menuitem', { name: '이 후기 신고하기' });

    expect(item.getAttribute('href')).toBe('/my/inquiries/new?category=report&relatedType=user&relatedId=u-9&from=review&reviewId=r-9');
  });

  it('트리거는 메뉴를 연다고 알리고 ESC 로 닫으면 포커스가 트리거로 돌아온다', () => {
    render(<ReportMenu target={{ type: 'user', id: 'u-2' }} />);
    const trigger = screen.getByRole('button', { name: '더보기' });

    expect(trigger).toHaveAttribute('aria-haspopup', 'menu');
    fireEvent.click(trigger);
    expect(trigger).toHaveAttribute('aria-expanded', 'true');

    fireEvent.keyDown(document, { key: 'Escape' });

    expect(screen.queryByRole('menu')).toBeNull();
    expect(trigger).toHaveFocus();
  });
});
