import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import assert from 'node:assert/strict';

import { findAllowlistViolations } from './check-compose-alimtalk-allowlist.mjs';

function fixture(name, body) {
  const path = join(mkdtempSync(join(tmpdir(), 'compose-alimtalk-')), name);
  writeFileSync(path, body);
  return path;
}

const service = (name, extraEnv = '') => `  ${name}:
    image: api
    environment:
      DATABASE_URL: postgresql://u:p@db:5432/db
${extraEnv}`;

const prodCompose = ({ apiExtra = '', workerExtra = '' } = {}) =>
  `services:\n${service('v1_api', apiExtra)}${service('v1_game_operations_worker', workerExtra)}`;

const ALPHA_ENV = `      ALIMTALK_REQUIRE_ALLOWLIST: "true"
      ALIMTALK_RECIPIENT_ALLOWLIST: \${ALIMTALK_RECIPIENT_ALLOWLIST:-}
`;

const alphaOverlay = ({ apiEnv = ALPHA_ENV, workerEnv = ALPHA_ENV } = {}) =>
  `services:\n${service('v1_api', apiEnv)}${service('v1_game_operations_worker', workerEnv)}`;

function violations({ prod = prodCompose(), alpha = alphaOverlay() } = {}) {
  return findAllowlistViolations({
    prodFiles: [fixture('prod.yml', prod)],
    alphaFiles: [fixture('prod.yml', prodCompose()), fixture('alpha.yml', alpha)],
  });
}

test('운영에는 없고 alpha 는 API·워커 모두 강제와 목록을 받으면 통과한다', () => {
  assert.deepEqual(violations(), []);
});

test('운영 compose 가 강제 값을 컨테이너에 넣으면 잡는다 — 운영 알림톡이 조용히 꺼진다', () => {
  const found = violations({ prod: prodCompose({ apiExtra: '      ALIMTALK_REQUIRE_ALLOWLIST: "true"\n' }) });
  assert.equal(found.length, 1);
  assert.match(found[0], /v1_api 가 ALIMTALK_REQUIRE_ALLOWLIST 를 받아요/);
});

test('운영 compose 가 허용 목록을 컨테이너에 넣어도 잡는다 — 운영은 목록 없이 전체 발송이다', () => {
  const found = violations({ prod: prodCompose({ workerExtra: '      ALIMTALK_RECIPIENT_ALLOWLIST: ${ALIMTALK_RECIPIENT_ALLOWLIST:-}\n' }) });
  assert.equal(found.length, 1);
  assert.match(found[0], /v1_game_operations_worker 가 ALIMTALK_RECIPIENT_ALLOWLIST 를 받아요/);
});

test('alpha 의 API 에 강제가 빠지면 잡는다', () => {
  const found = violations({ alpha: alphaOverlay({ apiEnv: '      ALIMTALK_RECIPIENT_ALLOWLIST: ${ALIMTALK_RECIPIENT_ALLOWLIST:-}\n' }) });
  assert.equal(found.length, 1);
  assert.match(found[0], /v1_api 의 ALIMTALK_REQUIRE_ALLOWLIST 가 "true" 가 아니에요/);
});

test('alpha 의 워커에 강제가 "false" 면 잡는다 — 경기 전날 알림톡은 워커가 보낸다', () => {
  const found = violations({
    alpha: alphaOverlay({
      workerEnv: '      ALIMTALK_REQUIRE_ALLOWLIST: "false"\n      ALIMTALK_RECIPIENT_ALLOWLIST: ${ALIMTALK_RECIPIENT_ALLOWLIST:-}\n',
    }),
  });
  assert.equal(found.length, 1);
  assert.match(found[0], /v1_game_operations_worker 의 ALIMTALK_REQUIRE_ALLOWLIST/);
});

test('alpha 컨테이너가 허용 목록 변수를 받지 않으면 잡는다 — 서버에 넣은 목록이 닿지 않는다', () => {
  const found = violations({ alpha: alphaOverlay({ workerEnv: '      ALIMTALK_REQUIRE_ALLOWLIST: "true"\n' }) });
  assert.equal(found.length, 1);
  assert.match(found[0], /v1_game_operations_worker 가 ALIMTALK_RECIPIENT_ALLOWLIST 를 받지 않아요/);
});
