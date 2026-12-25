#!/usr/bin/env node
/**
 * 알림톡 수신자 허용 목록의 환경별 배선을 compose 병합 결과로 검사한다.
 *
 * - alpha(운영 + docker-compose.alpha.yml): API·워커 모두 `ALIMTALK_REQUIRE_ALLOWLIST=true` 이고 허용 목록
 *   변수를 받는다. alpha 시드 회원의 번호는 실제 남의 번호일 수 있어, 목록이 비면 알림톡이 꺼져야 한다.
 * - 운영(docker-compose.prod.yml): 두 변수 모두 컨테이너에 들어가지 않는다. 운영은 목록 없이 전체 발송이라,
 *   강제 값이 실수로 새면 운영 알림톡이 조용히 꺼진다.
 *
 * 병합 결과는 `docker compose config` 로 읽는다 — 오버레이 병합 규칙까지 그대로 반영된다.
 */
import { readServices } from './check-compose-db-dependency.mjs';

const PROD_COMPOSE = 'deploy/docker-compose.prod.yml';
const ALPHA_COMPOSE = 'deploy/docker-compose.alpha.yml';
const APP_SERVICES = ['v1_api', 'v1_game_operations_worker'];
const REQUIRE_VAR = 'ALIMTALK_REQUIRE_ALLOWLIST';
const LIST_VAR = 'ALIMTALK_RECIPIENT_ALLOWLIST';

export function findAllowlistViolations({ prodFiles = [PROD_COMPOSE], alphaFiles = [PROD_COMPOSE, ALPHA_COMPOSE] } = {}) {
  const violations = [];
  const prod = readServices(prodFiles);
  const alpha = readServices(alphaFiles);
  const prodLabel = prodFiles.join(' + ');
  const alphaLabel = alphaFiles.join(' + ');

  for (const name of APP_SERVICES) {
    const prodEnv = prod[name].environment ?? {};
    for (const variable of [REQUIRE_VAR, LIST_VAR]) {
      if (variable in prodEnv) {
        violations.push(`${prodLabel}: ${name} 가 ${variable} 를 받아요 — 이 변수는 alpha 오버레이에만 있어야 해요`);
      }
    }
    const alphaEnv = alpha[name].environment ?? {};
    if (alphaEnv[REQUIRE_VAR] !== 'true') {
      violations.push(`${alphaLabel}: ${name} 의 ${REQUIRE_VAR} 가 "true" 가 아니에요 — alpha 는 허용 목록 없이 알림톡을 보내면 안 돼요`);
    }
    if (!(LIST_VAR in alphaEnv)) {
      violations.push(`${alphaLabel}: ${name} 가 ${LIST_VAR} 를 받지 않아요 — 서버 환경 파일에 넣은 목록이 컨테이너에 닿지 않아요`);
    }
  }
  return violations;
}

function main() {
  let violations;
  try {
    violations = findAllowlistViolations();
  } catch (error) {
    console.error('[compose-alimtalk-allowlist] failed');
    console.error(`- ${error instanceof Error ? error.message : String(error)}`);
    process.exit(1);
  }
  if (violations.length > 0) {
    console.error('[compose-alimtalk-allowlist] failed');
    for (const violation of violations) console.error(`- ${violation}`);
    process.exit(1);
  }
  console.log('[compose-alimtalk-allowlist] passed');
}

if (process.argv[1] && process.argv[1].endsWith('check-compose-alimtalk-allowlist.mjs')) main();
