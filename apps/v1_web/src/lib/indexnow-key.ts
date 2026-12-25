/**
 * IndexNow 키 파일은 사이트 루트의 `/<키>.txt` 로 열려야 한다. 키는 배포 설정(`INDEXNOW_KEY`)에서
 * 런타임에 읽으므로 라우트 이름에 박을 수 없다 — 키 모양의 `.txt` 요청만 내부 라우트로 넘기고,
 * 설정된 키와 같은지는 그 라우트가 요청마다 가린다.
 *
 * `next.config.ts` 가 import 하므로 `@/` 별칭이나 런타임 의존성을 두지 않는다.
 * 키 규칙(8~128자의 영문·숫자·대시)은 API 워커의 `indexnow-submit.service.ts` 와 같다.
 */
export const INDEXNOW_KEY_PATTERN = /^[A-Za-z0-9-]{8,128}$/;
// 이미 있는 `/llms-full.txt` 라우트는 키 모양(9자·대시)이라 rewrite 우선순위에 기대지 않고 처음부터 뺀다.
export const INDEXNOW_KEY_FILE_SOURCE = '/:indexNowKey((?!llms-full\\.txt)[A-Za-z0-9-]{8,128}).txt';
export const INDEXNOW_KEY_FILE_DESTINATION = '/indexnow/:indexNowKey';

/** 설정된 키. 없거나 규칙에 맞지 않으면 null 이고, 그러면 키 파일은 어떤 이름으로도 열리지 않는다. */
export function configuredIndexNowKey(env: Readonly<Record<string, string | undefined>> = process.env): string | null {
  const key = env.INDEXNOW_KEY?.trim();
  return key && INDEXNOW_KEY_PATTERN.test(key) ? key : null;
}
