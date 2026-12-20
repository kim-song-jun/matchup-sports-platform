/**
 * 작성 중 이탈 확인 — 하드웨어·브라우저 뒤로가기(popstate)와 헤더 뒤로가기(AppBackLink) 둘 다.
 * 이 테스트가 잡는 버그: 입력한 폼에서 뒤로가기 한 번에 내용이 말없이 사라지는 것,
 * 반대로 아무것도 안 쓴 폼에서까지 확인창이 떠 떠나지 못하게 하는 것.
 */
import { act, fireEvent, render, screen } from '@testing-library/react';
import { useState } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { __resetNavigationHistoryForTests, installNavigationHistory, markAppInitiatedBack } from '@/lib/navigation-history';
import { __resetOverlayHistoryForTests, openOverlay, overlayMarkerOf, releaseOverlay } from '@/lib/overlay-history';
import { createHistoryRouter, currentPath, settleHistory } from '@/test/history-router';
import { AppBackLink } from './app-back-link';
import { useUnsavedChangesGuard } from './use-unsaved-changes-guard';

const router = createHistoryRouter();
vi.mock('next/navigation', () => ({
  useRouter: () => router,
  useSearchParams: () => new URLSearchParams(),
}));

const nextRouterPop = vi.fn();
const LEAVE_TITLE = '작성 중인 내용이 사라져요. 나갈까요?';

beforeEach(() => {
  __resetOverlayHistoryForTests();
  __resetNavigationHistoryForTests();
  window.sessionStorage.clear();
  window.history.replaceState(null, '', '/home');
  installNavigationHistory();
  window.history.pushState({}, '', '/teams');
  window.history.pushState({}, '', '/teams/new');
  window.addEventListener('popstate', nextRouterPop);
});
afterEach(() => {
  window.removeEventListener('popstate', nextRouterPop);
  __resetOverlayHistoryForTests();
  __resetNavigationHistoryForTests();
  vi.clearAllMocks();
});

function Form({ dirty, draftSaved = false }: { dirty: boolean; draftSaved?: boolean }) {
  const { UnsavedChangesModal } = useUnsavedChangesGuard(dirty, { draftSaved });
  return (
    <>
      <AppBackLink fallbackHref="/teams">뒤로</AppBackLink>
      {UnsavedChangesModal}
    </>
  );
}

const run = async (step: () => void, ticks = 5) => {
  await act(async () => {
    step();
    await settleHistory(ticks);
  });
};
const leaveDialog = () => screen.queryByRole('dialog', { name: LEAVE_TITLE });

describe('입력 중인 폼 — 뒤로가기(popstate)', () => {
  it('입력이 있으면 제자리에 두고 묻는다 — 나가기를 고르면 그때 이전 화면으로 간다', async () => {
    render(<Form dirty />);
    await run(() => window.history.back());

    expect(currentPath()).toBe('/teams/new');
    expect(nextRouterPop).not.toHaveBeenCalled();
    expect(leaveDialog()).toBeTruthy();

    await run(() => fireEvent.click(screen.getByRole('button', { name: '나가기' })), 10);
    expect(currentPath()).toBe('/teams');
    expect(nextRouterPop).toHaveBeenCalled();
  });

  it('계속 작성을 고르면 폼에 남는다', async () => {
    render(<Form dirty />);
    await run(() => window.history.back());
    await run(() => fireEvent.click(screen.getByRole('button', { name: '계속 작성' })));

    expect(leaveDialog()).toBeNull();
    expect(currentPath()).toBe('/teams/new');
    expect(nextRouterPop).not.toHaveBeenCalled();
  });

  it('입력이 없으면 묻지 않고 바로 떠난다', async () => {
    render(<Form dirty={false} />);
    await run(() => window.history.back());

    expect(leaveDialog()).toBeNull();
    expect(currentPath()).toBe('/teams');
    expect(nextRouterPop).toHaveBeenCalledTimes(1);
  });
});

// 임시 저장되는 폼은 나가도 내용이 남는다 — "사라져요"라고 말하면 사실과 다르다.
describe('입력 중인 폼 — 임시 저장되는 폼의 문구', () => {
  it('임시 저장 폼은 이어 쓸 수 있다고 말하고, 저장되지 않는 폼은 사라진다고 말한다', async () => {
    const { unmount } = render(<Form dirty draftSaved />);
    await run(() => window.history.back());
    expect(screen.getByRole('dialog', { name: '작성을 멈추고 나갈까요?' })).toBeTruthy();
    expect(screen.getByText(/다음에 이어서 쓸 수 있어요/)).toBeTruthy();
    expect(leaveDialog()).toBeNull();
    unmount();
  });

  it('저장소가 막힌 기기에서는 임시 저장 폼이어도 사라진다고 말한다', async () => {
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new DOMException('blocked', 'SecurityError');
    });
    try {
      render(<Form dirty draftSaved />);
      await run(() => window.history.back());
      expect(leaveDialog()).toBeTruthy();
    } finally {
      vi.restoreAllMocks();
    }
  });
});

describe('입력 중인 폼 — 닫힌 오버레이의 남은 표식', () => {
  // [목록, 목록-표식(모달 안 링크로 폼에 옴), 폼(입력 중)] 에서 뒤로 — 표식 건너뛰기와 폼 되돌리기가
  // 한 pop 에서 둘 다 움직이면 폼이 사라지거나 확인창이 뜬 채 목록으로 밀려난다.
  it('한 번만 묻고 폼에 머문다 — 나가기를 고르면 표식을 건너 목록에 닿는다', async () => {
    await run(() => window.history.back());
    expect(currentPath()).toBe('/teams');
    const id = openOverlay({ close: () => {} });
    window.history.pushState({}, '', '/teams/new');
    releaseOverlay(id); // URL 이 바뀐 뒤의 닫기 — 표식은 남는다
    nextRouterPop.mockClear();

    render(<Form dirty />);
    await run(() => window.history.back(), 10);

    expect(currentPath()).toBe('/teams/new');
    expect(screen.queryAllByRole('dialog', { name: LEAVE_TITLE })).toHaveLength(1);
    expect(nextRouterPop).not.toHaveBeenCalled();

    await run(() => fireEvent.click(screen.getByRole('button', { name: '나가기' })), 15);
    expect(currentPath()).toBe('/teams');
    expect(overlayMarkerOf(window.history.state)).toBeNull();
    expect(leaveDialog()).toBeNull();
  });
});

describe('입력 중인 폼 — 헤더 뒤로가기', () => {
  it('입력이 있으면 묻고, 나가기를 고른 뒤에야 뒤로 간다', async () => {
    render(<Form dirty />);
    await run(() => fireEvent.click(screen.getByRole('link', { name: '뒤로가기' })));

    expect(leaveDialog()).toBeTruthy();
    expect(router.back).not.toHaveBeenCalled();
    expect(router.replace).not.toHaveBeenCalled();

    await run(() => fireEvent.click(screen.getByRole('button', { name: '나가기' })), 10);
    expect(router.back).toHaveBeenCalledTimes(1);
    expect(currentPath()).toBe('/teams');
    expect(leaveDialog()).toBeNull();
  });

  it('입력이 없으면 바로 뒤로 간다', async () => {
    render(<Form dirty={false} />);
    await run(() => fireEvent.click(screen.getByRole('link', { name: '뒤로가기' })));

    expect(leaveDialog()).toBeNull();
    expect(router.back).toHaveBeenCalledTimes(1);
    expect(currentPath()).toBe('/teams');
  });
});

// 마법사: 첫 단계를 지났으면 브라우저·하드웨어 뒤로가기는 묻지 않고 이전 단계로 간다.
function StepForm({ initialStep }: { initialStep: number }) {
  const [step, setStep] = useState(initialStep);
  const { UnsavedChangesModal } = useUnsavedChangesGuard(true, {
    stepBack: step > 1 ? () => setStep((current) => Math.max(1, current - 1)) : undefined,
  });
  return (
    <>
      <output data-testid="step">{step}</output>
      <AppBackLink fallbackHref="/teams">뒤로</AppBackLink>
      {UnsavedChangesModal}
    </>
  );
}
const stepNow = () => screen.getByTestId('step').textContent;

describe('입력 중인 마법사 — 뒤로가기는 이전 단계로', () => {
  it('3단계에서 뒤로가기는 묻지 않고 2단계로 간다 — 폼 항목은 그대로이고 Next 는 이동을 모른다', async () => {
    render(<StepForm initialStep={3} />);

    await run(() => window.history.back());

    expect(stepNow()).toBe('2');
    expect(leaveDialog()).toBeNull();
    expect(currentPath()).toBe('/teams/new');
    expect(nextRouterPop).not.toHaveBeenCalled();
  });

  it('한 단계씩 1단계까지 돌아오고, 1단계에서야 나갈지 묻는다 — 나가기를 고르면 그때 이전 화면으로 간다', async () => {
    render(<StepForm initialStep={3} />);

    await run(() => window.history.back());
    await run(() => window.history.back());
    expect(stepNow()).toBe('1');
    expect(leaveDialog()).toBeNull();

    await run(() => window.history.back());
    expect(stepNow()).toBe('1');
    expect(leaveDialog()).toBeTruthy();
    expect(currentPath()).toBe('/teams/new');

    await run(() => fireEvent.click(screen.getByRole('button', { name: '나가기' })), 10);
    expect(currentPath()).toBe('/teams');
  });

  it('앱이 부른 뒤로가기(헤더·메뉴)는 단계를 되돌리지 않고 나갈지 묻는다', async () => {
    render(<StepForm initialStep={3} />);

    await run(() => {
      markAppInitiatedBack();
      window.history.back();
    });

    expect(stepNow()).toBe('3');
    expect(leaveDialog()).toBeTruthy();
  });

  it('헤더 뒤로 링크는 그대로 나갈지 묻는다', async () => {
    render(<StepForm initialStep={2} />);

    await run(() => fireEvent.click(screen.getByRole('link', { name: '뒤로가기' })));

    expect(stepNow()).toBe('2');
    expect(leaveDialog()).toBeTruthy();
  });
});
