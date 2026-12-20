import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const trackEvent = vi.fn();
vi.mock('./analytics', () => ({ trackEvent: (...args: unknown[]) => trackEvent(...args) }));

const { CLICK_CONTROL_NAMES, buildClickEvent, gaClick, observeClickTracking, resolveClickScreen, trackControl } = await import('./click-analytics');

function element(html: string): Element {
  const host = document.createElement('div');
  host.innerHTML = html;
  document.body.appendChild(host);
  return host.firstElementChild!;
}

afterEach(() => {
  document.body.innerHTML = '';
  trackEvent.mockReset();
});

describe('resolveClickScreen', () => {
  it('maps user routes to fixed screen names and never returns the raw path', () => {
    expect(resolveClickScreen('/team-matches')).toBe('team_matches');
    expect(resolveClickScreen('/team-matches/3f2c9a')).toBe('team_match_detail');
    expect(resolveClickScreen('/team-matches/new')).toBe('team_match_create');
    expect(resolveClickScreen('/tournaments/abc/apply')).toBe('tournament_apply');
    expect(resolveClickScreen('/search/new')).toBe('search');
    expect(resolveClickScreen('/teams/')).toBe('teams');
    expect(resolveClickScreen('/my/matches/joined')).toBe('my_matches');
    expect(resolveClickScreen('/my/matches/created')).toBe('my_matches');
    expect(resolveClickScreen('/users/9d1e/profile')).toBe('other');
  });

  it('leaves operator consoles untracked', () => {
    expect(resolveClickScreen('/admin')).toBeNull();
    expect(resolveClickScreen('/admin/tournaments/1')).toBeNull();
    expect(resolveClickScreen('/tournament-ops/1/console')).toBeNull();
    expect(resolveClickScreen('/administrator')).toBe('other');
  });
});

describe('buildClickEvent', () => {
  it('sends ordinary controls as ui_click with only listed values', () => {
    const chip = element(`<a ${attrs(gaClick('sport_chip', { option: 'futsal' }))}>풋살 12</a>`);
    expect(buildClickEvent(chip, '/team-matches')).toEqual({
      name: 'ui_click',
      params: { screen: 'team_matches', control: 'sport_chip', option: 'futsal' },
    });
  });

  it('drops values outside the list instead of forwarding them', () => {
    const card = element('<a data-ga="list_card" data-ga-option="홍길동" data-ga-section="secret" data-ga-position="0">x</a>');
    expect(buildClickEvent(card, '/teams')).toEqual({ name: 'ui_click', params: { screen: 'teams', control: 'list_card' } });
    const far = element('<a data-ga="list_card" data-ga-position="501">x</a>');
    expect(buildClickEvent(far, '/teams')?.params).not.toHaveProperty('position');
    const fractional = element('<a data-ga="list_card" data-ga-position="2.5">x</a>');
    expect(buildClickEvent(fractional, '/teams')?.params).not.toHaveProperty('position');
  });

  it('keeps position and section when they are valid', () => {
    const card = element(`<a ${attrs(gaClick('list_card', { position: 3, section: 'recruiting' }))}>팀</a>`);
    expect(buildClickEvent(card, '/teams')?.params).toEqual({ screen: 'teams', control: 'list_card', position: 3, section: 'recruiting' });
  });

  it('keeps the tournament section on unified search result clicks', () => {
    const card = element(`<a ${attrs(gaClick('search_result', { position: 1, section: 'tournament' }))}>대회</a>`);
    expect(buildClickEvent(card, '/search')).toEqual({
      name: 'ui_click',
      params: { screen: 'search', control: 'search_result', position: 1, section: 'tournament' },
    });
  });

  it('sends funnel entry buttons under their own event name', () => {
    const start = element(`<button ${attrs(gaClick('team_join_start', { option: 'signed_out' }))}>가입 신청</button>`);
    expect(buildClickEvent(start, '/teams/abc')).toEqual({ name: 'team_join_start', params: { screen: 'team_detail', option: 'signed_out' } });
  });

  it('sends nothing for unknown controls, disabled controls or console screens', () => {
    expect(buildClickEvent(element('<button data-ga="made_up">x</button>'), '/home')).toBeNull();
    expect(buildClickEvent(element('<button data-ga="constructor">x</button>'), '/home')).toBeNull();
    expect(buildClickEvent(element('<button data-ga="__proto__">x</button>'), '/home')).toBeNull();
    expect(buildClickEvent(element(`<button disabled ${attrs(gaClick('load_more'))}>x</button>`), '/teams')).toBeNull();
    expect(buildClickEvent(element(`<a aria-disabled="true" ${attrs(gaClick('load_more'))}>x</a>`), '/teams')).toBeNull();
    expect(buildClickEvent(element(`<button ${attrs(gaClick('load_more'))}>x</button>`), '/admin/teams')).toBeNull();
  });
});

describe('observeClickTracking', () => {
  let stop: () => void;
  beforeEach(() => {
    window.history.replaceState(null, '', '/tournaments');
    stop = observeClickTracking();
  });
  afterEach(() => stop());

  it('reports a click on a child of a labelled control, once', () => {
    element(`<a href="/tournaments?kind=league" ${attrs(gaClick('competition_kind_segment', { option: 'league' }))}><span id="inner">정규 리그</span></a>`);
    document.getElementById('inner')!.dispatchEvent(new MouseEvent('click', { bubbles: true, button: 0 }));
    expect(trackEvent).toHaveBeenCalledTimes(1);
    expect(trackEvent).toHaveBeenCalledWith('ui_click', { screen: 'tournaments', control: 'competition_kind_segment', option: 'league' });
  });

  it('ignores unlabelled elements, non-primary buttons and stops after cleanup', () => {
    element('<button id="plain">x</button>');
    document.getElementById('plain')!.dispatchEvent(new MouseEvent('click', { bubbles: true, button: 0 }));
    const labelled = element(`<button ${attrs(gaClick('filter_open'))}>필터</button>`);
    labelled.dispatchEvent(new MouseEvent('click', { bubbles: true, button: 1 }));
    expect(trackEvent).not.toHaveBeenCalled();
    stop();
    labelled.dispatchEvent(new MouseEvent('click', { bubbles: true, button: 0 }));
    expect(trackEvent).not.toHaveBeenCalled();
  });
});

describe('trackControl', () => {
  it('applies the same registry checks to non-click moments', () => {
    window.history.replaceState(null, '', '/teams/recruiting');
    trackControl('recruit_sort', { option: 'deadline' });
    trackControl('recruit_sort', { option: 'by_name' });
    expect(trackEvent).toHaveBeenNthCalledWith(1, 'ui_click', { screen: 'team_recruiting', control: 'recruit_sort', option: 'deadline' });
    expect(trackEvent).toHaveBeenNthCalledWith(2, 'ui_click', { screen: 'team_recruiting', control: 'recruit_sort' });
    window.history.replaceState(null, '', '/admin/teams');
    trackControl('page', { position: 2 });
    expect(trackEvent).toHaveBeenCalledTimes(2);
  });
});

// A registered control that no screen uses means a label was dropped from its button.
describe('control registry', () => {
  it('every registered control is attached to at least one element in the app', () => {
    const root = resolve(__dirname, '..');
    const source = collect(root).map((file) => readFileSync(file, 'utf8')).join('\n');
    const unused = CLICK_CONTROL_NAMES.filter((name) => !source.includes(`gaClick('${name}'`) && !source.includes(`trackControl('${name}'`));
    expect(unused).toEqual([]);
  });
});

function attrs(record: Record<string, string>): string {
  return Object.entries(record).map(([key, value]) => `${key}="${value}"`).join(' ');
}

function collect(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return name === 'test' ? [] : collect(path);
    return /\.tsx?$/.test(name) && !/\.test\.tsx?$/.test(name) && !path.endsWith('click-analytics.ts') ? [path] : [];
  });
}
