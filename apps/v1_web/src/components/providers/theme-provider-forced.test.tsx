import { fireEvent, render, screen } from '@testing-library/react';
import { useState } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ThemeProvider, useForcedTheme, useTheme } from './theme-provider';

const hooks = vi.hoisted(() => ({
  useV1Settings: vi.fn(),
  useV1UpdateSettings: vi.fn(),
}));

vi.mock('@/hooks/use-v1-api', () => ({}));
vi.mock('@/hooks/use-v1-app-shell', () => ({
  useV1Settings: hooks.useV1Settings,
  useV1UpdateSettings: hooks.useV1UpdateSettings,
}));

const sessionMock = vi.hoisted(() => ({ hasStoredV1Session: vi.fn() }));
vi.mock('@/lib/session-storage', () => ({ hasStoredV1Session: sessionMock.hasStoredV1Session }));

const root = document.documentElement;

function Probe({ theme }: { theme: 'light' | 'dark' }) {
  useForcedTheme(theme);
  return null;
}

function Preference() {
  const { preference } = useTheme();
  return <div data-testid="preference">{preference}</div>;
}

function Toggleable({ theme }: { theme: 'light' | 'dark' }) {
  const [on, setOn] = useState(true);
  return (
    <>
      <button onClick={() => setOn(false)}>leave</button>
      {on ? <Probe theme={theme} /> : null}
    </>
  );
}

describe('useForcedTheme', () => {
  const mutate = vi.fn();

  beforeEach(() => {
    vi.clearAllMocks();
    window.localStorage.clear();
    root.classList.remove('dark');
    hooks.useV1Settings.mockReturnValue({ data: undefined });
    hooks.useV1UpdateSettings.mockReturnValue({ mutate, isPending: false });
    sessionMock.hasStoredV1Session.mockReturnValue(false);
  });

  afterEach(() => {
    root.classList.remove('dark');
  });

  it('강제 테마는 떠 있는 동안만, 저장값을 바꾸지 않는다', () => {
    window.localStorage.setItem('tm-theme', 'light');
    const view = render(
      <ThemeProvider>
        <Probe theme="dark" />
      </ThemeProvider>,
    );
    expect(root.classList.contains('dark')).toBe(true);

    view.rerender(<ThemeProvider>{null}</ThemeProvider>);
    expect(root.classList.contains('dark')).toBe(false);
    expect(window.localStorage.getItem('tm-theme')).toBe('light');
    expect(mutate).not.toHaveBeenCalled();
  });

  it('저장값이 다크여도 라이트를 강제하면 라이트이고, 떠나면 저장값으로 돌아온다', () => {
    window.localStorage.setItem('tm-theme', 'dark');
    render(
      <ThemeProvider>
        <Toggleable theme="light" />
      </ThemeProvider>,
    );
    expect(root.classList.contains('dark')).toBe(false);

    fireEvent.click(screen.getByRole('button', { name: 'leave' }));
    expect(root.classList.contains('dark')).toBe(true);
    expect(window.localStorage.getItem('tm-theme')).toBe('dark');
  });

  // THEME_INIT_SCRIPT 가 .dark 를 미리 붙여 둔 TV 에서, 저장값이 light 라고 마운트 도중 한 번이라도 떼면 흰 번쩍임이 보인다.
  it('저장 light 로 마운트하는 동안 html.dark 가 한 번도 false 가 되지 않는다', () => {
    window.localStorage.setItem('tm-theme', 'light');
    root.classList.add('dark');
    const observer = new MutationObserver(() => {});
    observer.observe(root, { attributes: true, attributeFilter: ['class'], attributeOldValue: true });

    render(
      <ThemeProvider>
        <Probe theme="dark" />
      </ThemeProvider>,
    );

    const records = observer.takeRecords();
    observer.disconnect();
    // 기록마다 「바뀌기 전 값」을 갖고 있다 — 처음 상태와 모든 중간 상태, 마지막 상태가 전부 dark 여야 한다.
    const states = [...records.map((record) => record.oldValue ?? ''), root.className];
    expect(states.every((state) => state.split(/\s+/).includes('dark'))).toBe(true);
  });

  it('서버 설정이 늦게 도착해 선호도가 바뀌어도 강제 테마를 뒤집지 않는다', async () => {
    window.localStorage.setItem('tm-theme', 'light');
    sessionMock.hasStoredV1Session.mockReturnValue(true);
    hooks.useV1Settings.mockReturnValue({ data: { theme: 'dark' } });

    render(
      <ThemeProvider>
        <Preference />
        <Probe theme="light" />
      </ThemeProvider>,
    );

    // 동기화가 끝나 선호도는 dark 로 바뀌었지만 화면은 강제한 light 다.
    expect(await screen.findByText('dark', { selector: '[data-testid="preference"]' })).toBeInTheDocument();
    expect(root.classList.contains('dark')).toBe(false);
  });
});
