import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

import {
  usesSshAlias,
  findJobsMissingRunnerPrereqs,
  findProdRoleWithoutApproval,
  findPrivilegedAwsWithoutApproval,
  findPrivilegedAwsInScript,
  findUnwiredComposeVariables,
  findUnreadRuntimeEnvVariables,
  findApprovedOnlySecretProblems,
  composeServiceDeclares,
  findNginxImageProblem,
  findNginxConfMountProblem,
  findNginxWebMountProblem,
  findNginxReleasePinnedMounts,
  findProdWebReplicasDefaultProblem,
  findNginxForceRecreate,
  findDirectWebUp,
  normalizeWorkflowSource,
} from './check-production-deploy-security.mjs';

// 이 가드는 "prod 배포 스크립트에 SSH alias 잔재가 없는가" 를 지킨다. 그런데 가드 자체가
// 약해서 놓친 전례가 있다 — 2026-08-02 첫 프로덕션 배포가 `ssh ec2` 잔재로 죽었고,
// 그걸 막으려고 넣은 가드는 `ssh -o ... ec2` 형태를 못 잡고 인라인 주석에는 오탐을 냈다.
// 탐지 로직을 바꿀 때마다 이 표가 깨지는지로 확인한다.

const MUST_DETECT = [
  ['기본형', 'ssh ec2 "echo x"'],
  ['옵션 붙임형', 'ssh -o StrictHostKeyChecking=yes ec2 "x"'],
  ['옵션 별도 인자', 'ssh -F ~/.ssh/config ec2 "x"'],
  ['옵션 혼합', 'ssh -i /tmp/key -o A=1 ec2 bash -se'],
  ['옵션 다중', 'ssh -o A=1 -o B=2 ec2 bash -se'],
  ['scp 옵션', 'scp -o X=1 file ec2:/tmp/f'],
  ['rsync -e ssh', 'rsync -avz -e ssh ./ ec2:/tmp/'],
  ['rsync ec2 대상', 'rsync -avz ./ ec2:/tmp/'],
];

const MUST_IGNORE = [
  ['인라인 주석', 'docker ps   # 예전에는 ssh ec2 를 썼다'],
  ['전체 주석', '# ssh ec2 로 읽던 것을 SSM 으로 바꿨다'],
  ['SSM 정상 코드', 'aws ssm send-command --instance-ids "$INSTANCE_ID"'],
  ['SSM 조회', 'aws ssm get-command-invocation --command-id "$id" --query Status'],
  ['토큰 중간 #', 'echo "sha256#abc"  # 해시 출력'],
  ['유사 단어', 'ssh_helper ec2_thing'],
];

test('workflow security checks normalize Windows line endings', () => {
  assert.equal(
    normalizeWorkflowSource('permissions:\r\n  contents: read\r\n'),
    'permissions:\n  contents: read\n',
  );
});

test('SSH alias 잔재를 형태와 무관하게 탐지한다', () => {
  for (const [label, line] of MUST_DETECT) {
    assert.equal(
      usesSshAlias(line),
      true,
      `탐지하지 못했습니다 — ${label}: ${line}\n` +
        '이 형태가 통과하면 SSH 잔재가 남은 채 CI 가 green 이 되고, 배포 때 처음 죽는다.',
    );
  }
});

test('주석과 정상 SSM 코드에는 오탐하지 않는다', () => {
  for (const [label, line] of MUST_IGNORE) {
    assert.equal(
      usesSshAlias(line),
      false,
      `오탐했습니다 — ${label}: ${line}\n` +
        '오탐은 정상 배포를 막고, 전환 이력을 코드 옆에 설명하지 못하게 만든다.',
    );
  }
});

// 2026-08-02: 첫 승인 배포가 exit 127 로 죽었다 — deploy job 에 checkout 도 AWS 자격증명도
// 없었는데, 가드가 파일 전체를 grep 하는 바람에 build-images 의 것을 보고 green 을 냈다.
// 아래 표는 "다른 job 이 갖췄다고 이 job 이 갖춘 게 아니다" 를 고정한다.
const JOB_FIXTURE = (deploySteps) => `
jobs:
  build-images:
    runs-on: ubuntu-latest
    permissions:
      contents: read
      id-token: write
    steps:
      - uses: actions/checkout@abc
      - uses: aws-actions/configure-aws-credentials@def
      - run: aws ecr describe-images

  deploy:
    runs-on: ubuntu-latest
${deploySteps}
`;

test('다른 job 의 checkout·자격증명을 이 job 것으로 착각하지 않는다', () => {
  const bare = JOB_FIXTURE(`    steps:
      - run: bash scripts/release/sync-prod-runtime-env.sh
      - run: aws ssm send-command --instance-ids "$ID"`);
  const problems = findJobsMissingRunnerPrereqs(bare);
  const deployProblems = problems.filter((p) => p.includes("job 'deploy'"));
  assert.equal(
    deployProblems.length,
    3,
    `deploy job 의 checkout·자격증명·id-token 누락 3건을 모두 잡아야 합니다. 실제: ${JSON.stringify(problems)}`,
  );
  assert.ok(problems.every((p) => !p.includes("job 'build-images'")),
    `준비물을 갖춘 build-images 를 오탐했습니다: ${JSON.stringify(problems)}`);
});

test('준비물을 모두 갖춘 job 은 통과시킨다', () => {
  const ok = JOB_FIXTURE(`    permissions:
      contents: read
      id-token: write
    steps:
      - uses: actions/checkout@abc
      - uses: aws-actions/configure-aws-credentials@def
      - run: bash scripts/release/sync-prod-runtime-env.sh
      - run: aws ssm send-command --instance-ids "$ID"`);
  assert.deepEqual(findJobsMissingRunnerPrereqs(ok), []);
});

test('워크플로 레벨 permissions 로 상속된 id-token 은 인정한다', () => {
  // deploy-alpha.yml 이 이 형태다 — job 블록만 보면 없다고 오탐한다.
  const inherited = `
permissions:
  contents: read
  id-token: write

jobs:
  deploy:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@abc
      - uses: aws-actions/configure-aws-credentials@def
      - run: aws ssm send-command --instance-ids "$ID"
`;
  assert.deepEqual(findJobsMissingRunnerPrereqs(inherited), []);
});

test('aws 도 스크립트도 안 쓰는 job 에는 준비물을 요구하지 않는다', () => {
  const trivial = `
jobs:
  notify:
    runs-on: ubuntu-latest
    steps:
      - run: echo "done"
`;
  assert.deepEqual(findJobsMissingRunnerPrereqs(trivial), []);
});

test('주석 속 aws·스크립트 언급은 요구조건을 발동시키지 않는다', () => {
  const commented = `
jobs:
  notify:
    runs-on: ubuntu-latest
    steps:
      # 예전에는 aws ssm send-command 로 bash scripts/release/foo.sh 를 돌렸다
      - run: echo "done"
`;
  assert.deepEqual(findJobsMissingRunnerPrereqs(commented), []);
});

// compose 가 기본값 없이 참조하는 변수는 값이 없으면 **빈 문자열**이 된다. 2026-08-02
// 배포에서 DB_PASSWORD / JWT_SECRET 이 그랬고, 중첩 기본값을 타고 빈 JWT 서명 비밀키까지
// 번질 뻔했다(DB 인증 실패가 먼저 나서 실제로 뜨지는 않았다).
test('기본값 없는 compose 변수가 배포 경로에 배선되지 않으면 탐지한다', () => {
  const compose = `
services:
  api:
    environment:
      JWT_SECRET: \${V1_JWT_SECRET:-\${JWT_SECRET}}
      DBURL: postgres://u:\${V1_DB_PASSWORD:-\${DB_PASSWORD}}@h/db
      LOG: \${LOG_LEVEL:-info}
    image: \${V1_API_IMAGE}
`;
  const workflowWithout = 'env:\n  SECRET_KAKAO_CLIENT_ID: x\n';
  assert.deepEqual(
    findUnwiredComposeVariables(compose, workflowWithout),
    ['DB_PASSWORD', 'JWT_SECRET'],
    '중첩 기본값 안쪽의 무기본값 변수를 잡아야 합니다 — 그게 빈 문자열이 되는 뿌리입니다',
  );
});

test('배선된 변수와 매니페스트 제공 이미지 변수는 통과시킨다', () => {
  const compose = `
    image: \${V1_API_IMAGE}
    web: \${V1_WEB_IMAGE}
    jwt: \${V1_JWT_SECRET:-\${JWT_SECRET}}
    db: \${V1_DB_PASSWORD:-\${DB_PASSWORD}}
`;
  const workflowWith = [
    'env:',
    '  SECRET_DB_PASSWORD: ${{ secrets.DB_PASSWORD }}',
    '  SECRET_JWT_SECRET: ${{ secrets.JWT_SECRET }}',
  ].join('\n');
  assert.deepEqual(findUnwiredComposeVariables(compose, workflowWith), []);
});

test('기본값이 있는 변수에는 배선을 요구하지 않는다', () => {
  const compose = 'a: ${LOG_LEVEL:-info}\nb: ${FRONTEND_URL:-https://teameet.co.kr}\n';
  assert.deepEqual(findUnwiredComposeVariables(compose, 'env:\n'), []);
});

test('여러 줄 중 한 줄만 위반해도 탐지한다', () => {
  const body = [
    '#!/usr/bin/env bash',
    'set -Eeuo pipefail',
    '# 아래는 SSM 으로 바꾼 부분',
    'aws ssm send-command --instance-ids "$ID"',
    'ssh -o BatchMode=yes ec2 "uptime"',
    'echo done',
  ].join('\n');
  assert.equal(usesSshAlias(body), true);
});

// --- .env 를 source 하지 않는 배포 스크립트의 "읽지 않은 변수" 탐지 -----------------
//
// 이 가드가 존재하는 이유는 실패 사례가 있어서다. deploy-prod.sh 가 .env 를 source 하지
// 않게 바뀐 뒤 V1_DB_HOST 를 env_value() 로 읽는 것을 빠뜨렸고, 그 결과
// `${V1_DB_HOST:-v1_postgres}` 분기의 else 쪽이 한 번도 실행될 수 없는 죽은 코드가 됐다.
// 그래서 아래 첫 테스트는 **탐지 실패 케이스**부터 확인한다 — 가드가 정작 자기가 막아야 할
// 상황에서 침묵하는 일이 이 저장소에서 반복됐기 때문이다.

test('참조만 하고 읽지 않은 런타임 env 변수를 탐지한다', () => {
  const script = [
    'env_value() { sed -n "s/^$1=//p" "${ENV_FILE}" | head -1; }',
    'V1_DB_USER="$(env_value V1_DB_USER)"',
    'if [[ "${V1_DB_HOST:-v1_postgres}" == "v1_postgres" ]]; then',
    '  compose up -d v1_postgres',
    'fi',
  ].join('\n');
  assert.deepEqual(findUnreadRuntimeEnvVariables(script), ['V1_DB_HOST']);
});

test('env_value 로 읽은 변수는 통과시킨다', () => {
  const script = [
    'V1_DB_HOST="$(env_value V1_DB_HOST)"',
    'if [[ "${V1_DB_HOST:-v1_postgres}" == "v1_postgres" ]]; then :; fi',
  ].join('\n');
  assert.deepEqual(findUnreadRuntimeEnvVariables(script), []);
});

test('매니페스트가 채우는 이미지 변수는 요구하지 않는다', () => {
  const script = 'compose up -d "${V1_API_IMAGE}" "${V1_WEB_IMAGE}"\n';
  assert.deepEqual(findUnreadRuntimeEnvVariables(script), []);
});

test('주석 안의 변수 참조는 오탐하지 않는다', () => {
  const script = [
    '# 예전에는 ${V1_DB_LEGACY} 를 봤다',
    'echo ok  # ${V1_DB_ANOTHER} 도 마찬가지',
  ].join('\n');
  assert.deepEqual(findUnreadRuntimeEnvVariables(script), []);
});

test('읽지 않은 변수가 여러 개면 모두 정렬해 돌려준다', () => {
  const script = 'echo "${V1_DB_PORT}" "${V1_DB_HOST:-x}"\n';
  assert.deepEqual(findUnreadRuntimeEnvVariables(script), ['V1_DB_HOST', 'V1_DB_PORT']);
});

test('실제 deploy-prod.sh 에 읽지 않은 변수가 없다', () => {
  const script = readFileSync('deploy/deploy-prod.sh', 'utf8');
  assert.deepEqual(findUnreadRuntimeEnvVariables(script), []);
});

// --- 승인 전 job 이 prod 서버·운영 비밀값에 닿지 못하게 막는 검사 ----------------------------
//
// build-images(승인 전)가 SSM send-command 와 SSM·Parameter Store·KMS 권한이 있는 배포 역할을
// 쓰던 것이 문제였다. 아래 표는 그 길이 어떤 모양으로 되돌아와도 잡히는지, 그리고 승인된
// deploy job 의 정상 동작은 막지 않는지를 고정한다.

const SCRIPTS = {
  'scripts/release/read-state.sh': 'aws ssm send-command --instance-ids "$ID"\n',
  'scripts/release/read-state-flagged.sh': 'aws --region ap-northeast-2 ssm send-command --instance-ids "$ID"\n',
  'scripts/release/uses-helper.sh':
    'source "$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)/helper.sh"\n',
  'scripts/release/helper.sh': 'aws kms decrypt --key-id k\n',
  'scripts/release/ecr-only.sh': 'aws ecr describe-images --repository-name r\naws s3api put-object --bucket b\n',
  'scripts/release/comment-only.sh': '# aws ssm send-command 는 deploy job 에서만 쓴다\naws ecr describe-images\n',
  'scripts/release/chain.sh': 'bash scripts/release/read-state.sh\n',
};
const readScript = (path) => SCRIPTS[path] ?? null;

// environment: false(없음) · true(production) · 문자열(그 줄을 그대로 넣는다 — 여러 줄 형태 포함)
const job = (name, { environment = false, role = 'PROD_BUILD_AWS_ROLE_ARN', steps }) => `
jobs:
  ${name}:
    runs-on: ubuntu-latest
${environment === true ? '    environment: production\n' : environment ? `${environment}\n` : ''}    steps:
      - uses: actions/checkout@abc
      - uses: aws-actions/configure-aws-credentials@def
        with:
          role-to-assume: \${{ vars.${role} }}
${steps.map((step) => `      - run: ${step}`).join('\n')}
`;

test('승인 전 job 이 배포 역할을 assume 하면 탐지한다', () => {
  const wf = job('build-images', { role: 'PROD_AWS_ROLE_ARN', steps: ['aws ecr describe-images'] });
  assert.equal(findProdRoleWithoutApproval(wf).length, 1);
  assert.equal(findPrivilegedAwsWithoutApproval(wf).length, 1, '빌드 역할이 아닌 역할도 별도로 잡아야 합니다');
});

test('승인된 job 은 배포 역할을 쓸 수 있다', () => {
  const wf = job('deploy', { environment: true, role: 'PROD_AWS_ROLE_ARN', steps: ['aws ssm send-command --instance-ids "$ID"'] });
  assert.deepEqual(findProdRoleWithoutApproval(wf), []);
  assert.deepEqual(findPrivilegedAwsWithoutApproval(wf, readScript), []);
});

test('production 이 아닌 environment 는 승인으로 치지 않는다', () => {
  const notApproved = [
    '    environment: staging',
    '    environment: ${{ inputs.target }}',
    '    environment:',
    '    environment:\n      name: preview',
  ];
  for (const environment of notApproved) {
    const wf = job('build-images', { environment, role: 'PROD_AWS_ROLE_ARN', steps: ['aws ssm send-command --instance-ids "$ID"'] });
    assert.equal(findProdRoleWithoutApproval(wf).length, 1, `${JSON.stringify(environment)} 를 승인으로 쳤습니다`);
    assert.ok(findPrivilegedAwsWithoutApproval(wf, readScript).length >= 1, `${JSON.stringify(environment)} 의 ssm 호출을 놓쳤습니다`);
  }
  const approved = ["    environment: 'production'", '    environment:\n      name: production\n      url: https://example.test'];
  for (const environment of approved) {
    const wf = job('deploy', { environment, role: 'PROD_AWS_ROLE_ARN', steps: ['aws ssm send-command --instance-ids "$ID"'] });
    assert.deepEqual(findProdRoleWithoutApproval(wf), [], `${JSON.stringify(environment)} 는 승인 job 입니다`);
    assert.deepEqual(findPrivilegedAwsWithoutApproval(wf, readScript), []);
  }
});

test('승인 전 job 의 서버·비밀값 접근 AWS 호출을 형태와 무관하게 탐지한다', () => {
  const inline = [
    ['인라인 ssm', 'aws ssm send-command --instance-ids "$ID"'],
    ['인라인 kms', 'aws kms decrypt --key-id k'],
    ['인라인 ec2', 'aws ec2 describe-instances'],
    ['전역 옵션이 앞선 형태', 'aws --region ap-northeast-2 ssm get-command-invocation'],
    ['--region=값 형태', 'aws --region=ap-northeast-2 ssm send-command'],
    ['직접 부르는 스크립트(사고 당시 모양)', 'bash scripts/release/read-state.sh'],
    ['옵션이 앞선 스크립트 내부 호출', 'bash scripts/release/read-state-flagged.sh'],
    ['source 한 헬퍼 안의 호출', 'bash scripts/release/uses-helper.sh'],
    ['스크립트가 부르는 스크립트 안의 호출', 'bash scripts/release/chain.sh'],
  ];
  for (const [label, step] of inline) {
    const problems = findPrivilegedAwsWithoutApproval(job('build-images', { steps: [step] }), readScript);
    assert.ok(
      problems.length >= 1,
      `탐지하지 못했습니다 — ${label}: ${step}\n이 형태가 통과하면 승인 전에 prod 서버를 건드릴 수 있습니다.`,
    );
  }
});

test('빌드 역할의 ECR·S3 작업과 주석 속 언급은 오탐하지 않는다', () => {
  const steps = [
    'aws ecr describe-images --repository-name r',
    'aws s3api put-object --bucket b --key k',
    'bash scripts/release/ecr-only.sh',
    'bash scripts/release/comment-only.sh',
  ];
  assert.deepEqual(findPrivilegedAwsWithoutApproval(job('build-images', { steps }), readScript), []);
  assert.deepEqual(findProdRoleWithoutApproval(job('build-images', { steps })), []);
});

test('자격증명을 받지 않는 job 은 검사하지 않는다', () => {
  const gates = `
jobs:
  gates:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@abc
      - run: bash scripts/release/read-state.sh
`;
  assert.deepEqual(findPrivilegedAwsWithoutApproval(gates, readScript), []);
});

test('스크립트 내부 탐색은 순환 source 에서도 끝나고 없는 파일은 건너뛴다', () => {
  const loop = { 'scripts/a.sh': 'source b.sh\n', 'scripts/b.sh': 'source a.sh\n' };
  assert.deepEqual(findPrivilegedAwsInScript('scripts/a.sh', (p) => loop[p] ?? null), []);
  assert.deepEqual(findPrivilegedAwsInScript('scripts/missing.sh', () => null), []);
});

// 리뷰에서 통과된 우회 형태들 — 줄 끝 `\` 이어붙이기, 따옴표, 스크립트 호출 형태(선택 플래그·`./`·
// 직접 실행·env 접두), source/import 로 이어진 파일, SDK 직접 사용. 이 표가 깨지면 승인 전 job 이
// 서버에 닿는 길이 다시 열린다.
const EVASION_SCRIPTS = {
  'scripts/release/continued.sh': 'set -e\naws \\\n  ssm send-command --instance-ids "$ID"\n',
  'scripts/release/quoted.sh': 'aws "ssm" send-command --instance-ids "$ID"\n',
  'scripts/release/after-comment.sh': '# 메모 \\\naws ssm send-command --instance-ids "$ID"\n',
  'scripts/release/sdk.py': 'import boto3\nboto3.client("ssm").send_command()\n',
  'scripts/release/sdk.mjs': "import { SSMClient } from '@aws-sdk/client-ssm';\n",
  'scripts/release/uses-sdk.mjs': "import './sdk.mjs';\n",
  'scripts/release/uses-sdk-bare.mjs': "import { run } from './sdk';\n",
  'scripts/release/required-sdk.cjs': "const ssm = require('./sdk.mjs');\n",
  'scripts/release/ecr-continued.sh': 'aws ecr \\\n  describe-images --repository-name r\n',
  'scripts/release/comment-backslash.sh': '# aws \\\nssm 호출은 deploy job 에서만 한다\necho ok\n',
  'scripts/release/comment-sdk.sh': '# boto3 로 읽던 것을 SSM 호출로 바꿨다가 deploy job 으로 옮겼다\necho ok\n',
};
const evasionRead = (path) => EVASION_SCRIPTS[path] ?? SCRIPTS[path] ?? null;

const jobRun = (run) => `
jobs:
  build-images:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@abc
      - uses: aws-actions/configure-aws-credentials@def
        with:
          role-to-assume: \${{ vars.PROD_BUILD_AWS_ROLE_ARN }}
      - name: step
        run: |
${run.split('\n').map((line) => `          ${line}`).join('\n')}
`;

test('승인 전 job 의 우회 형태(이어붙이기·따옴표·호출 형태·SDK)를 탐지한다', () => {
  const forms = [
    ['인라인 줄 끝 \\ 이어붙이기', 'aws \\\n  ssm send-command --instance-ids "$ID"'],
    ['인라인 따옴표 서비스', "aws 'ec2' describe-instances"],
    ['인라인 따옴표 aws', '"aws" kms decrypt --key-id k'],
    ['python -m awscli', 'python3 -m awscli ssm get-command-invocation'],
    ['aws-cli 컨테이너', 'docker run amazon/aws-cli ssm send-command'],
    ['bash -x', 'bash -x scripts/release/read-state.sh'],
    ['bash 여러 플래그와 값 가진 -o', 'bash -eu -o pipefail scripts/release/read-state.sh'],
    ['따옴표 경로', 'bash "scripts/release/read-state.sh"'],
    ['./ 접두', 'bash ./scripts/release/read-state.sh'],
    ['직접 실행 ./', './scripts/release/read-state.sh'],
    ['직접 실행(접두 없음)', 'scripts/release/read-state.sh --flag'],
    ['env 접두', 'env X=1 bash scripts/release/read-state.sh'],
    ['sh', 'sh scripts/release/read-state.sh'],
    ['source 경로', 'source scripts/release/read-state.sh'],
    ['dot source ./', '. ./scripts/release/read-state.sh'],
    ['스크립트 안의 줄 끝 \\ 이어붙이기', 'bash scripts/release/continued.sh'],
    ['스크립트 안의 따옴표 서비스', 'bash scripts/release/quoted.sh'],
    ['백슬래시로 끝나는 주석 다음 줄의 호출', 'bash scripts/release/after-comment.sh'],
    ['인라인 python SDK', `python3 -c "import boto3; boto3.client('ssm')"`],
    ['인라인 node SDK', `node -e "require('@aws-sdk/client-ssm')"`],
    ['python 스크립트 SDK', 'python3 scripts/release/sdk.py'],
    ['node 스크립트 SDK', 'node scripts/release/sdk.mjs'],
    ['SDK 를 import 하는 스크립트', 'node scripts/release/uses-sdk.mjs'],
    ['확장자 없는 상대 import', 'node scripts/release/uses-sdk-bare.mjs'],
    ['require 한 파일의 SDK', 'node scripts/release/required-sdk.cjs'],
  ];
  const missed = forms
    .filter(([, run]) => findPrivilegedAwsWithoutApproval(jobRun(run), evasionRead).length === 0)
    .map(([label]) => label);
  assert.deepEqual(
    missed,
    [],
    '탐지하지 못한 형태가 있습니다 — 통과하면 승인 전에 prod 서버를 건드릴 수 있습니다.',
  );
});

test('우회 방지를 넓혀도 정상 빌드 단계와 주석은 오탐하지 않는다', () => {
  const clean = [
    'aws ecr \\\n  describe-images --repository-name r',
    'aws s3api put-object --bucket b --key k',
    'bash scripts/release/ecr-continued.sh',
    'bash -x ./scripts/release/ecr-continued.sh',
    'bash scripts/release/comment-backslash.sh',
    'bash scripts/release/comment-sdk.sh',
    '# aws ssm send-command 와 boto3 는 deploy job 에서만 쓴다\necho ok',
    'echo "aws is fine"  # aws ssm 은 여기 없다',
  ];
  for (const run of clean) {
    assert.deepEqual(findPrivilegedAwsWithoutApproval(jobRun(run), evasionRead), [], `오탐했습니다: ${run}`);
  }
});

test('승인된 job 은 우회 형태 호출도 그대로 쓸 수 있다', () => {
  const approved = jobRun('bash -x ./scripts/release/continued.sh\npython3 scripts/release/sdk.py')
    .replace('    runs-on: ubuntu-latest\n', '    runs-on: ubuntu-latest\n    environment: production\n');
  assert.deepEqual(findPrivilegedAwsWithoutApproval(approved, evasionRead), []);
});

test('실제 deploy.yml 의 build-images 는 이 경계를 지킨다', () => {
  const real = normalizeWorkflowSource(readFileSync('.github/workflows/deploy.yml', 'utf8'));
  assert.deepEqual(findProdRoleWithoutApproval(real), []);
  assert.deepEqual(findPrivilegedAwsWithoutApproval(real), []);
});

// 승인 전 build-images 는 main 에 push 할 수 있는 누구든 스텝을 바꿔 실행시킬 수 있다. 앱 전체의
// 회원 연결을 끊고 조회할 수 있는 카카오 관리자 키와 GA4 가명 식별값 키는 승인된 deploy job 의 Sync runtime env 로만 간다.
const approvedWiring = [
  '          SECRET_KAKAO_ADMIN_KEY: ${{ secrets.KAKAO_ADMIN_KEY }}',
  '          SECRET_GA_USER_ID_SECRET: ${{ secrets.GA_USER_ID_SECRET }}',
].join('\n');
const twoJobs = ({ buildStep = 'echo build', deployEnv = approvedWiring } = {}) => `
jobs:
  build-images:
    runs-on: ubuntu-latest
    steps:
      - name: Build
        run: ${buildStep}
  deploy:
    runs-on: ubuntu-latest
    environment: production
    steps:
      - name: Sync runtime env
        env:
${deployEnv}
        run: bash scripts/release/sync-prod-runtime-env.sh
`;

test('관리자 키를 승인된 deploy job 에서만 읽으면 통과한다', () => {
  assert.deepEqual(findApprovedOnlySecretProblems(twoJobs()), []);
});

test('승인 전 job 이 관리자 키를 읽으면 형태와 무관하게 탐지한다', () => {
  for (const step of [
    'echo ${{ secrets.KAKAO_ADMIN_KEY }}',
    'env KEY=${{ secrets.KAKAO_ADMIN_KEY}} ./build.sh',
  ]) {
    const problems = findApprovedOnlySecretProblems(twoJobs({ buildStep: step }));
    assert.equal(problems.length, 1, `${step} 를 놓쳤습니다`);
    assert.match(problems[0], /build-images/);
  }
});

test('승인된 job 에 관리자 키 배선이 없으면 탐지한다', () => {
  const problems = findApprovedOnlySecretProblems(twoJobs({ deployEnv: '          SECRET_DB_PASSWORD: ${{ secrets.DB_PASSWORD }}' }));
  assert.equal(problems.length, 2);
  assert.match(problems.join('\n'), /SECRET_KAKAO_ADMIN_KEY/);
  assert.match(problems.join('\n'), /SECRET_GA_USER_ID_SECRET/);
});

test('GA4 식별값 키도 승인 전 job 이 읽으면 탐지하고 승인된 job 배선이 없으면 탐지한다', () => {
  const read = findApprovedOnlySecretProblems(twoJobs({ buildStep: 'echo ${{ secrets.GA_USER_ID_SECRET }}' }));
  assert.equal(read.length, 1);
  assert.match(read[0], /build-images/);
  assert.match(read[0], /GA_USER_ID_SECRET/);
  const unwired = findApprovedOnlySecretProblems(
    twoJobs({ deployEnv: '          SECRET_KAKAO_ADMIN_KEY: ${{ secrets.KAKAO_ADMIN_KEY }}' }),
  );
  assert.equal(unwired.length, 1);
  assert.match(unwired[0], /SECRET_GA_USER_ID_SECRET/);
});

test('주석 속 언급과 이름이 비슷한 secret 은 오탐하지 않는다', () => {
  const wf = twoJobs({ buildStep: 'echo ok  # secrets.KAKAO_ADMIN_KEY 는 deploy job 에서만 읽는다' })
    .replace('      - name: Build\n', '      # secrets.KAKAO_ADMIN_KEY 는 여기서 읽지 않는다\n      - name: Build\n')
    .replace('        run: echo ok', '        env:\n          OTHER: ${{ secrets.ALPHA_KAKAO_ADMIN_KEY }}\n        run: echo ok');
  assert.deepEqual(findApprovedOnlySecretProblems(wf), []);
});

test('실제 deploy.yml 은 관리자 키를 승인된 job 에만 넘긴다', () => {
  const real = normalizeWorkflowSource(readFileSync('.github/workflows/deploy.yml', 'utf8'));
  assert.deepEqual(findApprovedOnlySecretProblems(real), []);
});

// 동기화가 .env 에 값을 써도 compose 가 컨테이너로 넘기지 않으면 키는 조용히 비어 있다.
const composeWith = (apiLines, workerLines = '') => `services:
  v1_api:
    environment:
${apiLines}
    healthcheck:
      test: ["CMD", "true"]

  v1_game_operations_worker:
    environment:
${workerLines || '      NODE_ENV: production'}
`;

test('compose 서비스가 변수를 컨테이너로 넘기는 줄을 찾는다', () => {
  assert.equal(composeServiceDeclares(composeWith('      KAKAO_ADMIN_KEY: ${KAKAO_ADMIN_KEY:-}'), 'v1_api', 'KAKAO_ADMIN_KEY'), true);
});

test('다른 서비스에만 있거나 주석·미선언이면 넘기는 것으로 치지 않는다', () => {
  const onlyWorker = composeWith('      KAKAO_APP_ID: ${KAKAO_APP_ID:-}', '      KAKAO_ADMIN_KEY: ${KAKAO_ADMIN_KEY:-}');
  assert.equal(composeServiceDeclares(onlyWorker, 'v1_api', 'KAKAO_ADMIN_KEY'), false);
  const commented = composeWith('      # KAKAO_ADMIN_KEY: ${KAKAO_ADMIN_KEY:-}');
  assert.equal(composeServiceDeclares(commented, 'v1_api', 'KAKAO_ADMIN_KEY'), false);
  const missing = composeWith('      KAKAO_APP_ID: ${KAKAO_APP_ID:-}');
  assert.equal(composeServiceDeclares(missing, 'v1_api', 'KAKAO_ADMIN_KEY'), false);
});

test('실제 prod compose 는 API 서비스로 관리자 키를 넘긴다', () => {
  const compose = readFileSync('deploy/docker-compose.prod.yml', 'utf8');
  assert.equal(composeServiceDeclares(compose, 'v1_api', 'KAKAO_ADMIN_KEY'), true);
});

const DIGEST = `sha256:${'a'.repeat(64)}`;
const composeWithNginx = (image) => `services:
  v1_web:
    image: web

  nginx:
    image: ${image}
    container_name: teameet_nginx
`;

test('nginx 이미지는 해결 버전 이상 + 버전 태그 + digest 일 때만 통과한다', () => {
  for (const ok of ['1.31.9', '1.31.10', '1.32.0', '1.30.7', '1.30.8']) {
    assert.equal(findNginxImageProblem(composeWithNginx(`nginx:${ok}-alpine@${DIGEST}`)), null, ok);
  }
  for (const bad of ['1.31.8', '1.30.6', '1.29.9', '1.30.0']) {
    assert.match(findNginxImageProblem(composeWithNginx(`nginx:${bad}-alpine@${DIGEST}`)), /보안 수정 버전/, bad);
  }
});

test('nginx 이미지가 움직이는 태그이거나 digest 가 없으면 실패한다', () => {
  for (const image of ['nginx:alpine', 'nginx:latest', 'nginx:1.31.9-alpine', 'nginx:1.31.9-alpine@sha256:abc', `nginx:1.31.9@${DIGEST}`]) {
    assert.match(findNginxImageProblem(composeWithNginx(image)), /고정되어 있지 않습니다/, image);
  }
  assert.match(findNginxImageProblem('services:\n  v1_web:\n    image: web\n'), /찾지 못했습니다/);
});

test('실제 prod compose 의 nginx 이미지는 고정돼 있다', () => {
  assert.equal(findNginxImageProblem(readFileSync('deploy/docker-compose.prod.yml', 'utf8')), null);
});

const composeWithNginxMount = (mountLine) => `services:
  v1_web:
    volumes:
      - ./other.conf:/etc/other.conf

  nginx:
    image: nginx:1.30.7-alpine
    volumes:
${mountLine}
      - ./aasa:/etc/nginx/teameet-aasa:ro
`;

test('nginx conf.d 마운트는 :ro 일 때만 통과한다', () => {
  for (const ok of ['      - ./nginx-live/conf.d:/etc/nginx/conf.d:ro', '      - ./nginx-live/conf.d:/etc/nginx/conf.d:ro,z']) {
    assert.equal(findNginxConfMountProblem(composeWithNginxMount(ok)), null, ok);
  }
  for (const bad of ['      - ./nginx-live/conf.d:/etc/nginx/conf.d', '      - ./nginx-live/conf.d:/etc/nginx/conf.d:rw', '      - ./nginx-live/conf.d:/etc/nginx/conf.d:z']) {
    assert.match(findNginxConfMountProblem(composeWithNginxMount(bad)), /읽기 전용/, bad);
  }
});

test('nginx conf.d 마운트가 없거나 다른 서비스에만 있으면 실패한다', () => {
  assert.match(findNginxConfMountProblem(composeWithNginxMount('      - ./x:/etc/nginx/other.conf:ro')), /찾지 못했습니다/);
  const otherService = 'services:\n  v1_web:\n    volumes:\n      - ./nginx-live/conf.d:/etc/nginx/conf.d:ro\n\n  nginx:\n    image: nginx\n';
  assert.match(findNginxConfMountProblem(otherService), /찾지 못했습니다/);
});

test('실제 prod compose 의 nginx conf.d 마운트는 읽기 전용이다', () => {
  assert.equal(findNginxConfMountProblem(readFileSync('deploy/docker-compose.prod.yml', 'utf8')), null);
});

test('nginx 웹 설정 마운트는 읽기 전용 nginx-live/web 일 때만 통과한다', () => {
  assert.equal(findNginxWebMountProblem(composeWithNginxMount('      - ./nginx-live/web:/etc/nginx/teameet-web:ro')), null);
  assert.match(findNginxWebMountProblem(composeWithNginxMount('      - ./nginx-live/web:/etc/nginx/teameet-web')), /읽기 전용/);
  assert.match(findNginxWebMountProblem(composeWithNginxMount('      - ./nginx-web/${V1_WEB_REPLICAS:-1}:/etc/nginx/teameet-web:ro')), /nginx-live\/web 이 아닙니다/);
  assert.match(findNginxWebMountProblem(composeWithNginxMount('      - ./x:/etc/nginx/other:ro')), /찾지 못했습니다/);
});

test('실제 prod compose 의 nginx 웹 설정 마운트가 통과한다', () => {
  assert.equal(findNginxWebMountProblem(readFileSync('deploy/docker-compose.prod.yml', 'utf8')), null);
});

test('릴리스 소스 파일을 직접 마운트하는 nginx 볼륨만 잡는다', () => {
  const compose = composeWithNginxMount([
    '      - ./nginx-live/conf.d:/etc/nginx/conf.d:ro',
    '      - ./nginx-live/web:/etc/nginx/teameet-web',
    '      - ./robots.alpha.txt:/etc/nginx/teameet-robots/robots.txt:ro',
    '      - /home/ec2-user/.teameet-maintenance:/etc/nginx/maintenance:ro',
    '      - ./certbot/conf:/etc/letsencrypt',
  ].join('\n'));
  // composeWithNginxMount 가 붙이는 ./aasa 마운트도 릴리스 파일이다. 다른 서비스의 ./other.conf 는 보지 않는다.
  assert.deepEqual(findNginxReleasePinnedMounts(compose), [
    './nginx-live/web:/etc/nginx/teameet-web',
    './robots.alpha.txt:/etc/nginx/teameet-robots/robots.txt',
    './aasa:/etc/nginx/teameet-aasa',
  ]);
});

test('해석하지 못한 볼륨 줄과 .. 로 빠져나가는 경로는 통과시키지 않는다', () => {
  const compose = composeWithNginxMount([
    '      - "./nginx.conf:/etc/nginx/conf.d/default.conf:ro"',
    '      - ./nginx-live/conf.d:/etc/nginx/conf.d:ro # 줄 끝 주석',
    '      - type: bind',
    '      - ./nginx-live/../nginx.conf:/etc/nginx/x.conf:ro',
    '      - ./certbot/../nginx.conf:/etc/nginx/y.conf:ro',
  ].join('\n'));
  const problems = findNginxReleasePinnedMounts(compose);
  assert.equal(problems.filter((p) => p.startsWith('해석하지 못한 볼륨')).length, 3, problems.join('\n'));
  assert.ok(problems.includes('./nginx-live/../nginx.conf:/etc/nginx/x.conf'));
  assert.ok(problems.includes('./certbot/../nginx.conf:/etc/nginx/y.conf'));
});

test('flow·태그 문법의 volumes 와 점검 플래그 밖의 절대경로는 통과시키지 않는다', () => {
  const flow = 'services:\n  nginx:\n    image: nginx\n    volumes: [ "./nginx.conf:/etc/nginx/conf.d/default.conf:ro" ]\n';
  assert.match(findNginxReleasePinnedMounts(flow).join('\n'), /해석하지 못한 볼륨/);
  const tagged = 'services:\n  nginx:\n    volumes: !override\n      - ./nginx.conf:/etc/nginx/conf.d/default.conf:ro\n';
  assert.match(findNginxReleasePinnedMounts(tagged).join('\n'), /해석하지 못한 볼륨/);
  const absolute = composeWithNginxMount([
    '      - /home/ec2-user/teameet/deploy/nginx.conf:/etc/nginx/conf.d/default.conf:ro',
    '      - /home/ec2-user/.teameet-maintenance:/etc/nginx/maintenance:ro',
  ].join('\n'));
  assert.deepEqual(findNginxReleasePinnedMounts(absolute), [
    '/home/ec2-user/teameet/deploy/nginx.conf:/etc/nginx/conf.d/default.conf',
    './aasa:/etc/nginx/teameet-aasa',
  ]);
});

test('실제 prod·alpha compose 의 nginx 는 릴리스 소스 파일을 직접 마운트하지 않는다', () => {
  for (const rel of ['deploy/docker-compose.prod.yml', 'deploy/docker-compose.alpha.yml']) {
    assert.deepEqual(findNginxReleasePinnedMounts(readFileSync(rel, 'utf8')), [], rel);
  }
});

test('운영 웹 개수 기본값은 1 일 때만 통과한다', () => {
  assert.equal(findProdWebReplicasDefaultProblem('configure_web_replicas "${V1_WEB_REPLICAS}" 1 3500000\n'), null);
  assert.match(findProdWebReplicasDefaultProblem('configure_web_replicas "${V1_WEB_REPLICAS:-}" 2 3500000\n'), /1 이 아닙니다/);
  assert.match(findProdWebReplicasDefaultProblem('echo none\n'), /찾지 못했습니다/);
  for (const rel of ['deploy/deploy-prod.sh', 'deploy/rollback-prod.sh']) {
    assert.equal(findProdWebReplicasDefaultProblem(readFileSync(rel, 'utf8')), null, rel);
  }
});

test('nginx 강제 재생성은 restore_legacy_runtime 안에서만 허용한다', () => {
  const script = [
    'restore_legacy_runtime() {',
    '  "${compose[@]}" up -d --force-recreate --no-deps nginx || return 1',
    '}',
    '# "${compose[@]}" up -d --force-recreate --no-deps nginx',
    'restore_active_release() {',
    '  "${compose[@]}" up -d --force-recreate --no-deps nginx || return 1',
    '}',
    '"${compose[@]}" up -d --force-recreate --no-deps nginx',
    '"${compose[@]}" up -d --force-recreate --no-deps v1_api',
  ].join('\n');
  assert.deepEqual(findNginxForceRecreate(script), [6, 8]);
  const wrapped = [
    '"${compose[@]}" up -d --force-recreate \\',
    '  --no-deps nginx',
    '"${compose[@]}" restart nginx',
    'sudo docker restart teameet_nginx',
    'apply_nginx_config() {',
    '  "${compose[@]}" up -d --force-recreate --no-deps nginx || return 1',
    '}',
    'ln -s x deploy/nginx-live --force-recreate',
  ].join('\n');
  assert.deepEqual(findNginxForceRecreate(wrapped), [1, 3, 4]);
  for (const rel of ['deploy/deploy-prod.sh', 'deploy/rollback-prod.sh', 'deploy/prod-release-common.sh', 'deploy/deploy-alpha.sh', 'deploy/rollback-alpha.sh', 'deploy/alpha-release-common.sh', 'deploy/deploy-alpha-stage-b.sh', 'deploy/web-replicas-common.sh']) {
    assert.deepEqual(findNginxForceRecreate(readFileSync(rel, 'utf8')), [], rel);
  }
});

test('웹 컨테이너를 compose up 으로 직접 올리는 줄만 잡는다', () => {
  const script = [
    '# "${compose[@]}" up -d v1_web  (주석은 무시)',
    '"${compose[@]}" up -d --no-deps v1_api v1_web v1_game_operations_worker',
    '"${compose[@]}" up -d --no-deps v1_api v1_game_operations_worker',
    '"${compose[@]}" ps -q v1_web',
    'up_app_containers --force-recreate',
  ].join('\n');
  assert.deepEqual(findDirectWebUp(script), [2]);
});

test('배포 스크립트 어디에서도 웹을 직접 올리지 않는다', () => {
  for (const rel of ['deploy/rollback-prod.sh', 'deploy/prod-release-common.sh', 'deploy/deploy-alpha.sh', 'deploy/rollback-alpha.sh', 'deploy/alpha-release-common.sh', 'deploy/deploy-alpha-stage-b.sh']) {
    assert.deepEqual(findDirectWebUp(readFileSync(rel, 'utf8')), [], rel);
  }
});
