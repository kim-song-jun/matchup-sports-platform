import { act, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ReleaseVersionWatcher } from './release-version-watcher';

function mockHealthResponse(release: string | null) {
  return {
    headers: { get: (name: string) => (name === 'x-teameet-release' ? release : null) },
  } as Response;
}

describe('ReleaseVersionWatcher', () => {
  let fetchMock: ReturnType<typeof vi.fn>;
  let reloadMock: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    vi.useFakeTimers();
    fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    reloadMock = vi.fn();
    vi.stubGlobal('location', { ...window.location, reload: reloadMock });
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  function setTabHidden(hidden: boolean) {
    vi.spyOn(document, 'hidden', 'get').mockReturnValue(hidden);
  }

  // A real tab return fires focus and visibilitychange back to back.
  function returnToTab() {
    setTabHidden(false);
    document.dispatchEvent(new Event('visibilitychange'));
    window.dispatchEvent(new Event('focus'));
  }

  async function renderAndFlush() {
    render(<ReleaseVersionWatcher />);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });
  }

  async function advance(ms: number) {
    await act(async () => {
      await vi.advanceTimersByTimeAsync(ms);
    });
  }

  it('does nothing when the environment has no release header (local dev / production without the header)', async () => {
    fetchMock.mockResolvedValue(mockHealthResponse(null));

    await renderAndFlush();
    expect(fetchMock).toHaveBeenCalledTimes(1);

    await advance(3 * 60 * 1000);
    expect(fetchMock).toHaveBeenCalledTimes(2);

    expect(screen.queryByRole('status')).not.toBeInTheDocument();
    expect(reloadMock).not.toHaveBeenCalled();
  });

  it('only captures a baseline on the first check and shows nothing yet', async () => {
    fetchMock.mockResolvedValue(mockHealthResponse('1.0.0-alpha.20260723.gaaaaaaaaaaa'));

    await renderAndFlush();
    expect(fetchMock).toHaveBeenCalledTimes(1);

    expect(screen.queryByRole('status')).not.toBeInTheDocument();
    expect(reloadMock).not.toHaveBeenCalled();
  });

  it('shows the update overlay and reloads once a later check sees a different release', async () => {
    fetchMock
      .mockResolvedValueOnce(mockHealthResponse('1.0.0-alpha.20260723.gaaaaaaaaaaa'))
      .mockResolvedValueOnce(mockHealthResponse('1.0.0-alpha.20260723.gbbbbbbbbbbb'));

    await renderAndFlush();
    expect(fetchMock).toHaveBeenCalledTimes(1);

    await advance(3 * 60 * 1000);
    expect(fetchMock).toHaveBeenCalledTimes(2);

    expect(screen.getByRole('status')).toHaveTextContent('새 버전으로 업데이트하고 있어요');
    expect(reloadMock).not.toHaveBeenCalled();

    await advance(1500);
    expect(reloadMock).toHaveBeenCalledTimes(1);
  });

  it('stops polling once a reload has already been scheduled', async () => {
    fetchMock
      .mockResolvedValueOnce(mockHealthResponse('1.0.0-alpha.20260723.gaaaaaaaaaaa'))
      .mockResolvedValueOnce(mockHealthResponse('1.0.0-alpha.20260723.gbbbbbbbbbbb'));

    await renderAndFlush();
    expect(fetchMock).toHaveBeenCalledTimes(1);

    await advance(3 * 60 * 1000);
    expect(fetchMock).toHaveBeenCalledTimes(2);

    await advance(3 * 60 * 1000);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('skips interval checks while the tab is hidden and resumes once it is visible', async () => {
    fetchMock.mockResolvedValue(mockHealthResponse('1.0.0-alpha.20260723.gaaaaaaaaaaa'));
    await renderAndFlush();
    expect(fetchMock).toHaveBeenCalledTimes(1);

    setTabHidden(true);
    await advance(3 * 3 * 60 * 1000);
    expect(fetchMock).toHaveBeenCalledTimes(1);

    setTabHidden(false);
    await advance(3 * 60 * 1000);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('checks once per tab return even though focus, visibilitychange and pageshow all fire', async () => {
    fetchMock.mockResolvedValue(mockHealthResponse('1.0.0-alpha.20260723.gaaaaaaaaaaa'));
    await renderAndFlush();
    expect(fetchMock).toHaveBeenCalledTimes(1);

    returnToTab();
    window.dispatchEvent(Object.assign(new Event('pageshow'), { persisted: true }));
    await advance(1000);

    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('does not check on events that arrive while the tab is hidden', async () => {
    fetchMock.mockResolvedValue(mockHealthResponse('1.0.0-alpha.20260723.gaaaaaaaaaaa'));
    await renderAndFlush();

    setTabHidden(true);
    document.dispatchEvent(new Event('visibilitychange'));
    await advance(1000);

    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('still takes the baseline from the first check of a tab that loaded in the background and detects a release on return', async () => {
    setTabHidden(true);
    fetchMock
      .mockResolvedValueOnce(mockHealthResponse('1.0.0-alpha.20260723.gaaaaaaaaaaa'))
      .mockResolvedValueOnce(mockHealthResponse('1.0.0-alpha.20260723.gbbbbbbbbbbb'));

    await renderAndFlush();
    expect(fetchMock).toHaveBeenCalledTimes(1);

    returnToTab();
    await advance(1000);

    expect(screen.getByRole('status')).toHaveTextContent('새 버전으로 업데이트하고 있어요');
  });
});
