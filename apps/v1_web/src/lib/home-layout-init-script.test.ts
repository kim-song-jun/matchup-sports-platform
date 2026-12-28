import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { HOME_LAYOUT_INIT_SCRIPT } from './home-layout-init-script';
import { clearStoredV1Session, saveStoredV1Session, V1_SESSION_HINT_KEY, V1_USER_ID_KEY } from './session-storage';

const html = document.documentElement;

function runInitScript() {
  new Function(HOME_LAYOUT_INIT_SCRIPT)();
  return html.getAttribute('data-v1-session');
}

describe('HOME_LAYOUT_INIT_SCRIPT', () => {
  beforeEach(() => {
    window.localStorage.clear();
    html.removeAttribute('data-v1-session');
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('힌트가 없으면 손님, 있으면 로그인', () => {
    expect(runInitScript()).toBe('guest');

    window.localStorage.setItem(V1_USER_ID_KEY, 'user-1');
    expect(runInitScript()).toBe('member');
  });

  it('운영 빌드는 로그인 힌트(teameet.v1.session=active)만 본다', async () => {
    vi.stubEnv('NODE_ENV', 'production');
    vi.resetModules();
    const { HOME_LAYOUT_INIT_SCRIPT: productionScript } = await import('./home-layout-init-script');
    vi.unstubAllEnvs();
    const run = () => {
      new Function(productionScript)();
      return html.getAttribute('data-v1-session');
    };

    window.localStorage.setItem(V1_SESSION_HINT_KEY, 'active');
    expect(run()).toBe('member');

    window.localStorage.removeItem(V1_SESSION_HINT_KEY);
    window.localStorage.setItem(V1_USER_ID_KEY, 'user-1');
    expect(run()).toBe('guest');
  });

  it('저장소를 읽을 수 없으면 손님 화면으로 둔다', () => {
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new Error('blocked');
    });
    expect(runInitScript()).toBe('guest');
  });
});

describe('로그인·로그아웃이 속성을 함께 고친다', () => {
  beforeEach(() => {
    window.localStorage.clear();
  });

  it('로그아웃 직후 같은 문서에서도 속성이 바로 손님으로 바뀐다', () => {
    saveStoredV1Session({ userId: 'user-1' });
    expect(html.getAttribute('data-v1-session')).toBe('member');

    clearStoredV1Session();

    expect(html.getAttribute('data-v1-session')).toBe('guest');
  });
});
