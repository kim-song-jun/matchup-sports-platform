import { afterEach, describe, expect, it, vi } from 'vitest';
import { GET } from './route';

const KEY = 'a1b2c3d4e5f60718293a4b5c6d7e8f90';
const get = (indexNowKey: string) => GET(new Request(`https://teameet.co.kr/${indexNowKey}.txt`), { params: Promise.resolve({ indexNowKey }) });

afterEach(() => vi.unstubAllEnvs());

describe('GET /<키>.txt (IndexNow 키 파일)', () => {
  it('설정된 키와 같은 이름이면 키를 본문으로 낸다', async () => {
    vi.stubEnv('INDEXNOW_KEY', KEY);

    const response = await get(KEY);

    expect(response.status).toBe(200);
    expect(await response.text()).toBe(KEY);
    expect(response.headers.get('content-type')).toBe('text/plain; charset=utf-8');
  });

  it('다른 키 이름은 404 이다 — 설정된 키를 추측으로 확인할 수 없다', async () => {
    vi.stubEnv('INDEXNOW_KEY', KEY);

    const response = await get('ffffffffffffffffffffffffffffffff');

    expect(response.status).toBe(404);
    expect(await response.text()).not.toContain(KEY);
  });

  it('키가 설정되지 않았으면 어떤 이름도 404 이다', async () => {
    vi.stubEnv('INDEXNOW_KEY', '');

    expect((await get(KEY)).status).toBe(404);
  });

  it('규칙에 맞지 않는 설정 값은 같은 이름으로 요청해도 열지 않는다', async () => {
    vi.stubEnv('INDEXNOW_KEY', 'short');

    expect((await get('short')).status).toBe(404);
  });
});
