import { randomUUID } from 'node:crypto';
import type { IncomingMessage, ServerResponse } from 'node:http';
import type { Options as PinoHttpOptions } from 'pino-http';
import { loggableRequestPath } from './mask-url-secrets';

/**
 * pino-http 로깅 설정 — app.module.ts·워커 모듈과 이 파일을 검증하는 테스트가 동일 설정을 공유해
 * 드리프트를 방지한다.
 *
 * - req.url: 쿼리스트링(PII 예: GET /auth/check-email?email=...)을 지우고 경로의 비밀(구독·초대 토큰)은 가린다.
 * - req.headers / res.headers: 허용 목록만 남긴다. cookie·authorization·referer(OAuth code/state)·
 *   x-v1-user-* ·set-cookie 는 목록에 없어서 찍히지 않는다 — 새 헤더는 목록에 넣을 때만 남는다.
 * - 화면이 몇 초마다 다시 부르는 공개 조회와 헬스체크는 성공(2xx·304)이면 접근 로그를 남기지 않는다.
 *   실패(4xx·5xx·에러)는 그대로 남는다.
 */
const LOGGED_REQUEST_HEADERS = ['user-agent', 'x-forwarded-for', 'x-amz-cf-id', 'origin'] as const;
const LOGGED_RESPONSE_HEADERS = ['content-type', 'content-length'] as const;

const QUIET_POLLED_READ_PATHS: readonly RegExp[] = [
  /^\/api\/v1\/health\/?$/,
  /^\/api\/v1\/game-operations-worker\/health\/?$/,
  /^\/api\/v1\/tournaments\/[^/]+\/schedule\/?$/,
  /^\/api\/v1\/tournaments\/[^/]+\/matches\/[^/]+\/?$/,
  /^\/api\/v1\/team-matches\/[^/]+\/record\/?$/,
];

function pickHeaders(
  headers: Record<string, unknown> | undefined,
  names: readonly string[],
): Record<string, unknown> {
  const picked: Record<string, unknown> = {};
  if (!headers) return picked;
  for (const name of names) {
    if (headers[name] !== undefined) picked[name] = headers[name];
  }
  return picked;
}

export function isQuietPolledRead(method: string | undefined, url: string | undefined, statusCode: number): boolean {
  if (method !== 'GET' || url === undefined) return false;
  if (!((statusCode >= 200 && statusCode < 300) || statusCode === 304)) return false;
  const path = url.split('?', 1)[0];
  return QUIET_POLLED_READ_PATHS.some((pattern) => pattern.test(path));
}

export function buildPinoHttpOptions(): PinoHttpOptions {
  return {
    genReqId: () => randomUUID(),
    level: process.env.LOG_LEVEL || (process.env.NODE_ENV === 'production' ? 'info' : 'debug'),
    transport:
      process.env.NODE_ENV === 'production'
        ? undefined
        : { target: 'pino-pretty', options: { colorize: true, singleLine: true } },
    // Runs after the response; `autoLogging.ignore` cannot be used because it only sees the request.
    customLogLevel(req: IncomingMessage & { originalUrl?: string }, res: ServerResponse, err?: Error) {
      if (!err && isQuietPolledRead(req.method, req.originalUrl ?? req.url, res.statusCode)) return 'silent';
      return 'info';
    },
    serializers: {
      req(req: { id?: string; method: string; url: string; headers?: Record<string, unknown> }) {
        return {
          id: req.id,
          method: req.method,
          url: req.url === undefined ? undefined : loggableRequestPath(req.url),
          headers: pickHeaders(req.headers, LOGGED_REQUEST_HEADERS),
        };
      },
      res(res: { statusCode: number; headers?: Record<string, unknown> }) {
        return {
          statusCode: res.statusCode,
          headers: pickHeaders(res.headers, LOGGED_RESPONSE_HEADERS),
        };
      },
    },
  };
}
