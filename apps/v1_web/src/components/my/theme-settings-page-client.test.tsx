import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { ReactElement } from 'react';
import { describe, expect, it, vi, beforeEach } from 'vitest';
import { ThemeSettingsPageClient } from './theme-settings-page-client';

const hooks = vi.hoisted(() => ({
  useTheme: vi.fn(),
}));

vi.mock('next/navigation', () => ({
  useRouter: () => ({ replace: vi.fn(), push: vi.fn() }),
  useSearchParams: () => new URLSearchParams(),
}));

vi.mock('@/components/providers/theme-provider', () => ({
  useTheme: hooks.useTheme,
}));

// AppChrome이 렌더하는 NotificationBellLink가 React Query 훅을 쓰므로 필요하다
// (notification-settings-page-client.test.tsx의 renderWithClient와 동일 패턴).
function renderWithClient(ui: ReactElement) {
  const queryClient = new QueryClient({
    defaultOptions: {
      queries: { retry: false },
      mutations: { retry: false },
    },
  });
  return render(<QueryClientProvider client={queryClient}>{ui}</QueryClientProvider>);
}

describe('ThemeSettingsPageClient', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('현재 선택된 테마를 라디오 상태로 보여준다', () => {
    hooks.useTheme.mockReturnValue({
      preference: 'dark',
      effectiveTheme: 'dark',
      setPreference: vi.fn(),
      isSaving: false,
      saveError: false,
    });

    renderWithClient(<ThemeSettingsPageClient />);

    expect(screen.getByRole('radio', { name: /다크/ })).toHaveAttribute('aria-checked', 'true');
    expect(screen.getByRole('radio', { name: /라이트/ })).toHaveAttribute('aria-checked', 'false');
    expect(screen.getByRole('radio', { name: /기기 설정/ })).toHaveAttribute('aria-checked', 'false');
  });

  it('다른 옵션을 클릭하면 setPreference를 그 값으로 호출한다', async () => {
    const setPreference = vi.fn();
    hooks.useTheme.mockReturnValue({
      preference: 'light',
      effectiveTheme: 'light',
      setPreference,
      isSaving: false,
      saveError: false,
    });
    const user = userEvent.setup();

    renderWithClient(<ThemeSettingsPageClient />);
    await user.click(screen.getByRole('radio', { name: /기기 설정/ }));

    expect(setPreference).toHaveBeenCalledWith('system');
  });

  it('테마 라디오는 선택된 값이 유일한 탭 정지점이고 화살표 키가 포커스를 옮기며 그 값을 저장한다', () => {
    const setPreference = vi.fn();
    hooks.useTheme.mockReturnValue({
      preference: 'dark',
      effectiveTheme: 'dark',
      setPreference,
      isSaving: false,
      saveError: false,
    });

    renderWithClient(<ThemeSettingsPageClient />);
    const light = screen.getByRole('radio', { name: /라이트/ });
    const dark = screen.getByRole('radio', { name: /다크/ });
    const system = screen.getByRole('radio', { name: /기기 설정/ });
    expect([light, dark, system].map((radio) => radio.getAttribute('tabindex'))).toEqual(['-1', '0', '-1']);

    dark.focus();
    fireEvent.keyDown(dark, { key: 'ArrowRight' });
    expect(system).toHaveFocus();
    expect(setPreference).toHaveBeenLastCalledWith('system');

    // 끝에서 다음으로 가면 처음으로, 처음에서 이전으로 가면 끝으로 돌아간다
    fireEvent.keyDown(system, { key: 'ArrowDown' });
    expect(light).toHaveFocus();
    expect(setPreference).toHaveBeenLastCalledWith('light');
    fireEvent.keyDown(light, { key: 'ArrowUp' });
    expect(system).toHaveFocus();
    expect(setPreference).toHaveBeenLastCalledWith('system');
    fireEvent.keyDown(system, { key: 'Home' });
    expect(light).toHaveFocus();
    expect(setPreference).toHaveBeenLastCalledWith('light');
    fireEvent.keyDown(light, { key: 'End' });
    expect(system).toHaveFocus();
    expect(setPreference).toHaveBeenLastCalledWith('system');
  });

  it('저장 중에도 선택된 라디오가 탭 정지점으로 남고, 방향키로 고른 직후 포커스가 body 로 떨어지지 않는다', () => {
    const setPreference = vi.fn();
    const state = { preference: 'dark', effectiveTheme: 'dark', setPreference, isSaving: false, saveError: false };
    hooks.useTheme.mockReturnValue(state);
    const view = renderWithClient(<ThemeSettingsPageClient />);
    screen.getByRole('radio', { name: /다크/ }).focus();

    fireEvent.keyDown(document.activeElement as HTMLElement, { key: 'ArrowRight' });
    expect(setPreference).toHaveBeenCalledWith('system');
    // 저장이 시작되고 선택이 옮겨 간 뒤의 화면
    hooks.useTheme.mockReturnValue({ ...state, preference: 'system', isSaving: true });
    view.rerender(
      <QueryClientProvider client={new QueryClient()}>
        <ThemeSettingsPageClient />
      </QueryClientProvider>,
    );

    const system = screen.getByRole('radio', { name: /기기 설정/ });
    expect(system).not.toBeDisabled(); // a disabled focused button drops focus to body in real browsers
    expect(system).toHaveFocus();
    expect(system).toHaveAttribute('tabindex', '0');
    expect(screen.getByRole('radio', { name: /다크/ })).toHaveAttribute('tabindex', '-1');
  });

  it('저장 실패 시 실패 안내를 보여준다', () => {
    hooks.useTheme.mockReturnValue({
      preference: 'light',
      effectiveTheme: 'light',
      setPreference: vi.fn(),
      isSaving: false,
      saveError: true,
    });

    renderWithClient(<ThemeSettingsPageClient />);

    expect(screen.getByText('저장하지 못했어요')).toBeInTheDocument();
  });

  // 저장 중엔 선택된 옵션뿐 아니라 전체를 막는다 — 선택된 것만 막으면 저장 대기 중에
  // 다른 옵션을 눌러 PATCH 두 개가 동시에 나가고, 응답이 뒤바뀌어 도착하면 서버에 최종
  // 저장되는 값이 마지막 클릭과 달라질 수 있다(Copilot 리뷰에서 지적된 레이스 컨디션).
  it('저장 중이면 선택 여부와 무관하게 모든 옵션이 비활성(aria-disabled)이고 눌러도 저장하지 않는다', () => {
    const setPreference = vi.fn();
    hooks.useTheme.mockReturnValue({
      preference: 'dark',
      effectiveTheme: 'dark',
      setPreference,
      isSaving: true,
      saveError: false,
    });

    renderWithClient(<ThemeSettingsPageClient />);

    for (const radio of screen.getAllByRole('radio')) {
      expect(radio).toHaveAttribute('aria-disabled', 'true');
      fireEvent.click(radio);
    }
    expect(setPreference).not.toHaveBeenCalled();
  });

  it('저장 중에 방향키를 눌러도 다른 옵션을 저장하지 않는다', () => {
    const setPreference = vi.fn();
    hooks.useTheme.mockReturnValue({
      preference: 'dark',
      effectiveTheme: 'dark',
      setPreference,
      isSaving: true,
      saveError: false,
    });

    renderWithClient(<ThemeSettingsPageClient />);
    const dark = screen.getByRole('radio', { name: /다크/ });
    dark.focus();
    fireEvent.keyDown(dark, { key: 'ArrowRight' });

    expect(setPreference).not.toHaveBeenCalled();
    expect(dark).toHaveFocus();
  });

  it('설명 전용 카드 없이 분류 라벨 + 조작 카드 하나 + 각주로 보여준다 (P1 C안)', () => {
    hooks.useTheme.mockReturnValue({
      preference: 'light',
      effectiveTheme: 'light',
      setPreference: vi.fn(),
      isSaving: false,
      saveError: false,
    });

    const { container } = renderWithClient(<ThemeSettingsPageClient />);

    // 예전 설명 전용 카드 제목("화면 밝기 고르기")은 사라지고 분류 라벨로 대체됐다.
    expect(screen.queryByText('화면 밝기 고르기')).not.toBeInTheDocument();
    expect(screen.getByText('화면 밝기')).toBeInTheDocument();
    expect(container.querySelectorAll('.tm-card').length).toBe(1);
  });

  it('각주는 다른 기기에도 같이 적용된다는 것만 말하고 기본값은 되풀이하지 않는다', () => {
    hooks.useTheme.mockReturnValue({
      preference: 'light',
      effectiveTheme: 'light',
      setPreference: vi.fn(),
      isSaving: false,
      saveError: false,
    });

    renderWithClient(<ThemeSettingsPageClient />);

    expect(screen.getByText('로그인하면 다른 기기에도 같이 적용돼요.')).toBeInTheDocument();
    expect(screen.queryByText(/기본값은 라이트예요/)).not.toBeInTheDocument();
  });
});
