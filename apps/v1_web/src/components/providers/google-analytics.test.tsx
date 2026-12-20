import { render } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const nav = vi.hoisted(() => ({ pathname: '/tournaments/t1' }));
vi.mock('next/navigation', () => ({ usePathname: () => nav.pathname }));

// next/script inserts <script> outside React's render output, so jsdom + RTL can't observe it.
// Render a plain element carrying its props. The mocked script never loads gtag.js.
vi.mock('next/script', () => ({
  default: ({ src }: { src?: string }) => <script data-testid="next-script" data-src={src} />,
}));

const vitals = vi.hoisted(() => ({ callbacks: [] as unknown[] }));
vi.mock('next/web-vitals', () => ({ useReportWebVitals: (fn: unknown) => vitals.callbacks.push(fn) }));

beforeEach(() => {
  delete window.gtag;
  delete window.dataLayer;
  vitals.callbacks.length = 0;
  nav.pathname = '/tournaments/t1';
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.resetModules();
});

const queuedEvents = (name: string) => (window.dataLayer ?? [])
  .map((entry) => Array.from(entry as ArrayLike<unknown>))
  .filter((c) => c[0] === 'event' && c[1] === name);

describe('GoogleAnalytics', () => {
  it('reports labelled button clicks while mounted and stops after unmount', async () => {
    vi.stubEnv('NEXT_PUBLIC_GA_MEASUREMENT_ID', 'G-TEST123');
    nav.pathname = '/matches';
    window.history.replaceState(null, '', '/matches');
    const { GoogleAnalytics } = await import('./google-analytics');
    const button = document.createElement('button');
    button.dataset.ga = 'filter_open';
    document.body.append(button);

    const { unmount } = render(<GoogleAnalytics />);
    button.click();
    expect(queuedEvents('ui_click').map((c) => c[2])).toEqual([expect.objectContaining({ screen: 'matches', control: 'filter_open' })]);

    unmount();
    button.click();
    expect(queuedEvents('ui_click')).toHaveLength(1);
    button.remove();
  });

  it('queues config and every event sent before gtag.js has loaded, in the form gtag.js replays', async () => {
    vi.stubEnv('NEXT_PUBLIC_GA_MEASUREMENT_ID', 'G-TEST123');
    nav.pathname = '/matches';
    window.history.replaceState(null, '', '/matches');
    const { GoogleAnalytics, reportWebVitals } = await import('./google-analytics');
    const button = document.createElement('button');
    button.dataset.ga = 'filter_open';
    document.body.append(button);

    const { unmount } = render(<GoogleAnalytics />);
    reportWebVitals({ name: 'LCP', value: 1800, rating: 'good', id: 'v1-lcp', navigationType: 'navigate' } as never);
    button.click();
    unmount();
    button.remove();

    const queue = window.dataLayer ?? [];
    // gtag.js ignores plain arrays in dataLayer: entries must be `arguments` objects.
    expect(queue.map((entry) => Object.prototype.toString.call(entry))).toEqual(queue.map(() => '[object Arguments]'));
    expect(queue.map((entry) => {
      const [command, name] = Array.from(entry as ArrayLike<unknown>);
      return command === 'event' ? `event:${name}` : command;
    })).toEqual(['js', 'set', 'config', 'event:web_vitals', 'event:ui_click']);
  });

  it('renders nothing and queues nothing when NEXT_PUBLIC_GA_MEASUREMENT_ID is unset', async () => {
    vi.stubEnv('NEXT_PUBLIC_GA_MEASUREMENT_ID', '');
    const { GoogleAnalytics } = await import('./google-analytics');

    const { container } = render(<GoogleAnalytics />);

    expect(container).toBeEmptyDOMElement();
    expect(window.dataLayer).toBeUndefined();
  });

  it('loads gtag.js and configures it on mount without suppressing the landing page_view', async () => {
    vi.stubEnv('NEXT_PUBLIC_GA_MEASUREMENT_ID', 'G-TEST123');
    const { GoogleAnalytics } = await import('./google-analytics');

    const { container } = render(<GoogleAnalytics />);

    const scripts = container.querySelectorAll('[data-testid="next-script"]');
    expect(scripts).toHaveLength(1);
    expect(scripts[0].getAttribute('data-src')).toBe('https://www.googletagmanager.com/gtag/js?id=G-TEST123');

    const configs = (window.dataLayer ?? [])
      .map((entry) => Array.from(entry as ArrayLike<unknown>))
      .filter((c) => c[0] === 'config');
    expect(configs).toEqual([['config', 'G-TEST123']]);
  });

  it('hands useReportWebVitals the same callback on every render', async () => {
    // A new identity per render makes Next re-subscribe and replay FCP/TTFB as duplicates.
    vi.stubEnv('NEXT_PUBLIC_GA_MEASUREMENT_ID', 'G-TEST123');
    const { GoogleAnalytics } = await import('./google-analytics');

    const { rerender } = render(<GoogleAnalytics />);
    nav.pathname = '/teams';
    rerender(<GoogleAnalytics />);

    expect(vitals.callbacks.length).toBeGreaterThanOrEqual(2);
    expect(new Set(vitals.callbacks).size).toBe(1);
  });

  it('reports web vitals as integer values, scaling the unitless CLS score', async () => {
    vi.stubEnv('NEXT_PUBLIC_GA_MEASUREMENT_ID', 'G-TEST123');
    const { reportWebVitals } = await import('./google-analytics');

    reportWebVitals({ name: 'CLS', value: 0.0837, rating: 'needs-improvement', id: 'v1-cls', navigationType: 'navigate' } as never);
    reportWebVitals({ name: 'LCP', value: 2512.4, rating: 'needs-improvement', id: 'v1-lcp', navigationType: 'navigate' } as never);

    const events = (window.dataLayer ?? [])
      .map((entry) => Array.from(entry as ArrayLike<unknown>))
      .filter((c) => c[0] === 'event' && c[1] === 'web_vitals')
      .map((c) => c[2]);
    expect(events).toEqual([
      { metric_name: 'CLS', metric_value: 84, metric_rating: 'needs-improvement', metric_id: 'v1-cls', navigation_type: 'navigate' },
      { metric_name: 'LCP', metric_value: 2512, metric_rating: 'needs-improvement', metric_id: 'v1-lcp', navigation_type: 'navigate' },
    ]);
  });
});
