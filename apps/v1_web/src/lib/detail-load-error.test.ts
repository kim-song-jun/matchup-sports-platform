import { describe, expect, it } from 'vitest';
import { V1ApiError, V1_NETWORK_ERROR_CODE } from './api-client';
import { describeDetailLoadError } from './detail-load-error';

function apiError(statusCode: number, code: string) {
  return new V1ApiError({ status: 'error', statusCode, code, message: 'x', timestamp: '2026-12-20T00:00:00.000Z' });
}

describe('describeDetailLoadError', () => {
  it('응답을 못 받은 네트워크 오류는 재시도를 준다', () => {
    const result = describeDetailLoadError(apiError(0, V1_NETWORK_ERROR_CODE), '매치');
    expect(result.retryable).toBe(true);
    expect(result.title).toBe('매치 정보를 불러오지 못했어요');
  });

  it('재시도해도 같은 4xx(400)는 재시도를 주지 않는다', () => {
    const result = describeDetailLoadError(apiError(400, 'VALIDATION_ERROR'), '팀매치');
    expect(result.retryable).toBe(false);
    expect(result.title).toBe('팀매치 정보를 불러오지 못했어요');
  });

  it('404 와 403 은 서로 다른 안내이고 둘 다 재시도를 주지 않는다', () => {
    const missing = describeDetailLoadError(apiError(404, 'NOT_FOUND'), '매치');
    const denied = describeDetailLoadError(apiError(403, 'PERMISSION_DENIED'), '매치');
    expect(missing.title).toBe('삭제됐거나 볼 수 없는 매치예요');
    expect(denied.title).toBe('이 매치는 볼 수 없어요');
    expect(missing.retryable || denied.retryable).toBe(false);
  });
});
