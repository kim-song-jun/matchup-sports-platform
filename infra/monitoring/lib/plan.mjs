// Builds the list of AWS CLI steps that create (or remove) the alerting stack, as data.
// install.mjs prints them (default) or runs them (--apply). Nothing here touches AWS.
import {
  alarmName, EDGE_WAF_ACL, EDGE_WAF_ALARMS, HEALTH_CHECKS, LAMBDA_TIMEOUT_S, NAMESPACES, rulesFor, SPIKE_5XX_EXPRESSION,
  splitsByContainer,
} from './thresholds.mjs';

/** Three is the Route 53 minimum (unset means all eight). Sorted, the order get-health-check returns. */
export const HEALTH_CHECK_REGIONS = ['ap-northeast-1', 'ap-southeast-1', 'us-east-1'];

export const DEFAULTS = {
  region: 'ap-northeast-2',
  healthRegion: 'us-east-1',
  host: 'teameet.co.kr',
  webhookParam: '/teameet/ops/slack-webhook',
  // Alarms of this stack and the Slack Lambda only: no mail subscription, so mail never sees every transition.
  topicName: 'teameet-prod-ops-slack',
  // Existing topic with the mail subscription: backup alarm and the Slack-delivery-failure alarm only.
  mailTopicName: 'teameet-prod-ops-alerts',
  healthTopicName: 'teameet-ops-alerts-use1',
  lambdaName: 'teameet-ops-slack',
  lambdaRole: 'teameet-ops-slack-lambda',
  schedulerRole: 'teameet-ops-summary-scheduler',
  scheduleName: 'teameet-ops-daily-summary',
  includeAlpha: true,
};

const q = (name) => `<${name}>`;
export const hasPlaceholder = (text) => /<[A-Z_]+>/.test(text);

/** Resource policy of the Lambda role. The webhook parameter is the only secret it can read. */
export function lambdaPolicy(p) {
  return {
    Version: '2012-10-17',
    Statement: [
      { Sid: 'Logs', Effect: 'Allow', Action: ['logs:CreateLogGroup', 'logs:CreateLogStream', 'logs:PutLogEvents'],
        Resource: `arn:aws:logs:${p.region}:{{account}}:log-group:/aws/lambda/${p.lambdaName}:*` },
      { Sid: 'ReadWebhook', Effect: 'Allow', Action: 'ssm:GetParameter',
        Resource: `arn:aws:ssm:${p.region}:{{account}}:parameter${p.webhookParam}` },
      { Sid: 'DecryptWebhook', Effect: 'Allow', Action: 'kms:Decrypt',
        Resource: `arn:aws:kms:${p.region}:{{account}}:key/*`,
        Condition: { StringEquals: { 'kms:ViaService': `ssm.${p.region}.amazonaws.com` } } },
      { Sid: 'ReadMetricsForSummary', Effect: 'Allow',
        Action: ['cloudwatch:GetMetricData', 'cloudwatch:DescribeAlarms', 'cloudwatch:DescribeAlarmHistory'], Resource: '*' },
      { Sid: 'ReadCost', Effect: 'Allow', Action: ['ce:GetCostAndUsage', 'ce:GetCostForecast'], Resource: '*' },
      { Sid: 'MailWithoutWebhook', Effect: 'Allow', Action: 'sns:Publish',
        Resource: `arn:aws:sns:${p.region}:{{account}}:${p.mailTopicName}` },
    ],
  };
}

/** What the server's instance role needs, per environment: publish into its own namespace only. */
export function serverPolicy(env) {
  return {
    Version: '2012-10-17',
    Statement: [{
      Sid: 'PublishOpsMetrics', Effect: 'Allow', Action: 'cloudwatch:PutMetricData', Resource: '*',
      Condition: { StringEquals: { 'cloudwatch:namespace': NAMESPACES[env] } },
    }],
  };
}

const trust = (service) => ({
  Version: '2012-10-17',
  Statement: [{ Effect: 'Allow', Principal: { Service: service }, Action: 'sts:AssumeRole' }],
});

const metric = (id, namespace, metricName, period, stat, dimensions) => ({
  Id: id,
  MetricStat: { Metric: { Namespace: namespace, MetricName: metricName, ...(dimensions ? { Dimensions: dimensions } : {}) }, Period: period, Stat: stat },
  ReturnData: true,
});

export function alarmMetrics(env, rule, p) {
  const ns = NAMESPACES[env];
  const s = rule.source;
  if (s.kind === 'custom') return [metric('m1', ns, s.metricName, s.period, s.stat)];
  if (s.kind === 'aws') {
    const value = s.dimensionName === 'InstanceId' ? p.instanceIds[env] : p.rdsId;
    return [metric('m1', s.namespace, s.metricName, s.period, s.stat, [{ Name: s.dimensionName, Value: value }])];
  }
  if (s.kind === 'sum-containers') {
    if (!splitsByContainer(env)) return [metric('m1', ns, s.metricName, s.period, 'Sum')];
    const parts = s.containers.map((c, i) => ({
      ...metric(`m${i + 1}`, ns, s.metricName, s.period, 'Sum', [{ Name: 'Container', Value: c }]), ReturnData: false,
    }));
    const sum = s.containers.map((_, i) => `FILL(m${i + 1},0)`).join('+');
    return [...parts, { Id: 'e1', Expression: sum, Label: s.metricName, ReturnData: true }];
  }
  if (s.kind === 'spike-5xx') {
    return [
      { ...metric('m1', ns, 'Nginx5xx', s.period, 'Sum'), ReturnData: false },
      { ...metric('m2', ns, 'NginxRequests', s.period, 'Sum'), ReturnData: false },
      { ...metric('m3', ns, 'DeployWindow', s.period, 'Maximum'), ReturnData: false },
      { Id: 'e1', Expression: SPIKE_5XX_EXPRESSION, Label: '5xx spike', ReturnData: true },
    ];
  }
  throw new Error(`unknown rule source: ${s.kind}`);
}

export function edgeWafMetrics(w) {
  const dims = [{ Name: 'WebACL', Value: EDGE_WAF_ACL }, { Name: 'Rule', Value: w.rule }];
  if (w.metrics.length === 1) return [metric('m1', 'AWS/WAFV2', w.metrics[0], w.period, 'Sum', dims)];
  const parts = w.metrics.map((name, i) => ({ ...metric(`m${i + 1}`, 'AWS/WAFV2', name, w.period, 'Sum', dims), ReturnData: false }));
  const sum = parts.map((m) => `FILL(${m.Id}, 0)`).join(' + ');
  return [{ Id: 'e1', Expression: sum, Label: w.label, ReturnData: true }, ...parts];
}

/** Read-only lookup by CallerReference. A create answered with HealthCheckAlreadyExists carries no id; the alarm takes it from here. */
const findHealthCheck = (h) => ({
  id: `find-${h.id}`, title: `헬스 체크 ${h.path} 찾기(읽기)`, readonly: true, capture: h.id,
  args: ['route53', 'list-health-checks', '--query', `HealthChecks[?CallerReference=='teameet-ops-${h.id}'].Id`, '--output', 'text'],
});

function putAlarmArgs({ region, name, description, op, threshold, evaluationPeriods, datapointsToAlarm, missing, topic, metrics }) {
  return ['cloudwatch', 'put-metric-alarm', '--region', region, '--alarm-name', name,
    '--alarm-description', description, '--comparison-operator', op, '--threshold', String(threshold),
    '--evaluation-periods', String(evaluationPeriods), '--datapoints-to-alarm', String(datapointsToAlarm),
    '--treat-missing-data', missing, '--alarm-actions', topic, '--ok-actions', topic,
    '--metrics', JSON.stringify(metrics)];
}

const resolve = (p) => ({
  ...DEFAULTS,
  now: Date.now(),
  ...p,
  instanceIds: { prod: p.prodInstanceId ?? q('PROD_INSTANCE_ID'), alpha: p.alphaInstanceId ?? q('ALPHA_INSTANCE_ID') },
  rdsId: p.rdsId ?? q('RDS_INSTANCE_ID'),
});

/** Read-only: the Heartbeat Sum of the last 15 minutes ('' when the collector never reported). */
function heartbeatGate(env, region, now) {
  const end = new Date(now);
  return {
    id: `heartbeat-${env}`, title: `${env} 수집기 Heartbeat 가 들어오는지 확인(읽기)`, readonly: true, capture: `heartbeat-${env}`,
    args: ['cloudwatch', 'get-metric-statistics', '--region', region, '--namespace', NAMESPACES[env], '--metric-name', 'Heartbeat',
      '--start-time', new Date(end.getTime() - 15 * 60_000).toISOString(), '--end-time', end.toISOString(),
      '--period', '900', '--statistics', 'Sum', '--query', 'Datapoints[0].Sum', '--output', 'text'],
  };
}

/**
 * Read-only: archive successes in the 24 completed hours before now ('' when none). An alarm whose range is
 * over a day is evaluated once an hour on completed hours, so a success in the current hour may not count yet.
 */
function archiveGate(env, region, now) {
  const end = Math.floor(now / 3_600_000) * 3_600_000;
  return {
    id: `archive-${env}`, title: `${env} nginx 로그 보관 성공이 최근 24시간(지난 정시까지)에 있는지 확인(읽기)`, readonly: true,
    capture: `archive-${env}`,
    args: ['cloudwatch', 'get-metric-statistics', '--region', region, '--namespace', NAMESPACES[env], '--metric-name', 'NginxLogArchiveSuccess',
      '--start-time', new Date(end - 24 * 3_600_000).toISOString(), '--end-time', new Date(end).toISOString(),
      '--period', '86400', '--statistics', 'Sum', '--query', 'Datapoints[0].Sum', '--output', 'text'],
  };
}

/**
 * missing=breaching alarms would page at once without numbers, so each is created only after its gate saw one.
 * A rerun of the installer adds it later.
 */
const ALARM_GATES = {
  'collector-silent': { build: heartbeatGate, hint: (e) => `${e} 서버의 Heartbeat 숫자가 아직 없어요. 수집기를 깐 뒤 이 스크립트를 다시 실행하면 이 경보가 만들어져요` },
  'nginx-log-archive': { build: archiveGate, hint: (e) => `${e} 서버의 nginx 로그 보관 성공 숫자가 최근 24시간(지난 정시까지)에 없어요. 보관이 한 번 성공하고 수집기가 그 숫자를 올린 뒤 정시가 지나면 다시 실행해요` },
};

/**
 * Alarms of rules that were removed from RULES. put-metric-alarm never deletes, so install removes these
 * explicitly; CloudWatch's delete-alarms ignores names that do not exist.
 */
export const RETIRED_ALARMS = [
  { env: 'prod', name: 'teameet-prod-ec2-credit-low' },
  { env: 'alpha', name: 'teameet-alpha-web-restart' },
  { env: 'alpha', name: 'teameet-alpha-collector-step-failed' },
];
const retiredAlarms = (p) => RETIRED_ALARMS.filter((a) => p.includeAlpha || a.env === 'prod').map((a) => a.name);

export const alarmNames = (p) => {
  const r = resolve(p);
  const names = [];
  for (const env of r.includeAlpha ? ['prod', 'alpha'] : ['prod']) {
    for (const rule of rulesFor(env)) names.push({ env, name: alarmName(env, rule.id) });
  }
  for (const h of HEALTH_CHECKS) names.push({ env: 'prod', name: alarmName('prod', h.id), region: r.healthRegion });
  for (const w of EDGE_WAF_ALARMS) names.push({ env: 'prod', name: w.name, region: r.healthRegion });
  names.push({ env: 'prod', name: 'teameet-ops-slack-errors' });
  return names;
};

/**
 * Step shape: { id, title, args | notes, policy?, capture?, tolerate? }
 *  - args: aws CLI argument vector (never a shell string)
 *  - capture: name under which stdout is stored; `{{name}}` in later args is replaced by it
 *  - tolerate: stderr pattern meaning "already exists", which is fine on a second run
 *  - readonly: step only reads (safe to run before anything is created)
 */
export function buildInstallPlan(input) {
  const p = resolve(input);
  const topic = `arn:aws:sns:${p.region}:{{account}}:${p.topicName}`;
  const mailTopic = `arn:aws:sns:${p.region}:{{account}}:${p.mailTopicName}`;
  const healthTopic = `arn:aws:sns:${p.healthRegion}:{{account}}:${p.healthTopicName}`;
  const fn = `arn:aws:lambda:${p.region}:{{account}}:function:${p.lambdaName}`;
  const steps = [];
  const add = (s) => steps.push(s);

  add({ id: 'account', title: '계정 확인(읽기)', readonly: true, capture: 'account',
    args: ['sts', 'get-caller-identity', '--query', 'Account', '--output', 'text'] });
  add({ id: 'webhook-exists', title: '웹훅 매개변수가 있는지 확인(값은 읽지 않아요)', readonly: true,
    optional: 'ParameterNotFound',
    optionalHint: `${p.webhookParam} 가 아직 없어요. 그동안 Lambda 는 같은 알림을 메일 주제 ${p.mailTopicName} 로 보내요. 웹훅을 SecureString 으로 넣으면 다음 알림부터 Slack 으로 가요(다시 설치할 필요 없어요).`,
    args: ['ssm', 'get-parameter', '--region', p.region, '--name', p.webhookParam, '--query', 'Parameter.Name', '--output', 'text'] });
  add({ id: 'mail-topic-exists', title: `메일 구독이 있는 기존 주제 ${p.mailTopicName} 가 있는지 확인(읽기)`, readonly: true,
    failHint: `${p.mailTopicName} 가 없어요. Slack 전달 실패 경보를 받을 메일 주제가 먼저 있어야 해요(docs/ops/prod-backup.md).`,
    args: ['sns', 'get-topic-attributes', '--region', p.region, '--topic-arn', mailTopic, '--query', 'Attributes.TopicArn', '--output', 'text'] });
  add({ id: 'topic', title: `SNS 주제 ${p.topicName} (이 스택의 경보 · Lambda 만 써요, 이미 있으면 그대로)`,
    args: ['sns', 'create-topic', '--region', p.region, '--name', p.topicName] });
  add({ id: 'role', title: `Lambda 실행 역할 ${p.lambdaRole}`, tolerate: 'EntityAlreadyExists',
    args: ['iam', 'create-role', '--role-name', p.lambdaRole, '--assume-role-policy-document', JSON.stringify(trust('lambda.amazonaws.com'))] });
  const lambdaDoc = lambdaPolicy(p);
  add({ id: 'role-policy', title: '역할 정책(웹훅 매개변수 하나만 읽어요)', policy: lambdaDoc,
    args: ['iam', 'put-role-policy', '--role-name', p.lambdaRole, '--policy-name', 'ops-slack', '--policy-document', JSON.stringify(lambdaDoc)] });
  add({ id: 'package', title: 'Lambda 압축 파일 만들기(lambda-handler.mjs + lib/)', local: 'package' });
  const lambdaEnv = JSON.stringify({ Variables: { WEBHOOK_PARAM: p.webhookParam, MAIL_TOPIC_ARN: mailTopic, RDS_ID: p.rdsId } });
  const wait = (id, state) => ({ id, title: `Lambda 상태 기다리기(${state})`, readonly: true,
    args: ['lambda', 'wait', state, '--region', p.region, '--function-name', p.lambdaName] });
  add({ id: 'lambda', title: `Lambda ${p.lambdaName}`, tolerate: 'ResourceConflict',
    args: ['lambda', 'create-function', '--region', p.region, '--function-name', p.lambdaName, '--runtime', 'nodejs22.x',
      '--handler', 'lambda-handler.handler', '--timeout', String(LAMBDA_TIMEOUT_S), '--memory-size', '128',
      '--role', `arn:aws:iam::{{account}}:role/${p.lambdaRole}`, '--zip-file', 'fileb://{{zip}}'] });
  add(wait('lambda-wait-1', 'function-active-v2'));
  add({ id: 'lambda-code', title: 'Lambda 코드 갱신(다시 실행해도 같은 결과)',
    args: ['lambda', 'update-function-code', '--region', p.region, '--function-name', p.lambdaName, '--zip-file', 'fileb://{{zip}}'] });
  add(wait('lambda-wait-2', 'function-updated-v2'));
  add({ id: 'lambda-config', title: 'Lambda 제한 시간 · 환경 변수(웹훅 매개변수 이름 · RDS 이름만, 비밀값 없음)',
    args: ['lambda', 'update-function-configuration', '--region', p.region, '--function-name', p.lambdaName,
      '--timeout', String(LAMBDA_TIMEOUT_S), '--environment', lambdaEnv] });
  add(wait('lambda-wait-3', 'function-updated-v2'));
  add({ id: 'perm-sns', title: '서울 SNS 주제가 Lambda 를 부를 수 있게', tolerate: 'ResourceConflict',
    args: ['lambda', 'add-permission', '--region', p.region, '--function-name', p.lambdaName, '--statement-id', 'sns-seoul',
      '--action', 'lambda:InvokeFunction', '--principal', 'sns.amazonaws.com', '--source-arn', topic] });
  add({ id: 'subscribe', title: '주제 → Lambda 구독(메일 구독은 붙이지 않아요)',
    args: ['sns', 'subscribe', '--region', p.region, '--topic-arn', topic, '--protocol', 'lambda', '--notification-endpoint', fn] });

  for (const e of p.includeAlpha ? ['prod', 'alpha'] : ['prod']) {
    for (const rule of rulesFor(e)) {
      const gate = ALARM_GATES[rule.id];
      const gateStep = gate?.build(e, p.region, p.now);
      if (gateStep) add(gateStep);
      add({ id: `alarm-${e}-${rule.id}`, title: `경보 ${alarmName(e, rule.id)}`,
        ...(gateStep ? { requires: gateStep.capture, skipHint: gate.hint(e) } : {}),
        args: putAlarmArgs({ region: p.region, name: alarmName(e, rule.id), description: rule.title, op: rule.op,
          threshold: rule.threshold, evaluationPeriods: rule.evaluationPeriods, datapointsToAlarm: rule.datapointsToAlarm,
          missing: rule.missing, topic, metrics: alarmMetrics(e, rule, p) }) });
    }
  }
  const retired = retiredAlarms(p);
  if (retired.length) {
    add({ id: 'retire-alarms', title: `규칙에서 뺀 경보 ${retired.length}개 삭제(이미 없으면 그대로)`,
      args: ['cloudwatch', 'delete-alarms', '--region', p.region, '--alarm-names', ...retired] });
  }
  add({ id: 'alarm-lambda-errors', title: 'Lambda 가 실패하면 기존 메일 주제로(두 번째 길)',
    args: putAlarmArgs({ region: p.region, name: 'teameet-ops-slack-errors', description: 'Slack 전달 Lambda 오류', op: 'GreaterThanOrEqualToThreshold',
      threshold: 1, evaluationPeriods: 1, datapointsToAlarm: 1, missing: 'notBreaching', topic: mailTopic,
      metrics: [metric('m1', 'AWS/Lambda', 'Errors', 300, 'Sum', [{ Name: 'FunctionName', Value: p.lambdaName }])] }) });

  add({ id: 'health-topic', title: `us-east-1 SNS 주제 ${p.healthTopicName}`,
    args: ['sns', 'create-topic', '--region', p.healthRegion, '--name', p.healthTopicName] });
  add({ id: 'perm-sns-use1', title: 'us-east-1 주제가 서울 Lambda 를 부를 수 있게', tolerate: 'ResourceConflict',
    args: ['lambda', 'add-permission', '--region', p.region, '--function-name', p.lambdaName, '--statement-id', 'sns-use1',
      '--action', 'lambda:InvokeFunction', '--principal', 'sns.amazonaws.com', '--source-arn', healthTopic] });
  add({ id: 'subscribe-use1', title: 'us-east-1 주제 → 서울 Lambda 구독',
    args: ['sns', 'subscribe', '--region', p.healthRegion, '--topic-arn', healthTopic, '--protocol', 'lambda', '--notification-endpoint', fn] });
  for (const h of HEALTH_CHECKS) {
    const config = {
      Type: 'HTTPS', FullyQualifiedDomainName: p.host, Port: 443, ResourcePath: h.path, RequestInterval: 30, FailureThreshold: 3,
      EnableSNI: true, Regions: HEALTH_CHECK_REGIONS,
    };
    add(findHealthCheck(h));
    add({ id: h.id, title: `Route 53 헬스 체크 ${h.path}`, capture: h.id,
      args: ['route53', 'create-health-check', '--caller-reference', `teameet-ops-${h.id}`, '--health-check-config', JSON.stringify(config),
        '--query', 'HealthCheck.Id', '--output', 'text'], tolerate: 'HealthCheckAlreadyExists' });
    add({ id: `alarm-${h.id}`, title: `경보 ${alarmName('prod', h.id)}`,
      args: putAlarmArgs({ region: p.healthRegion, name: alarmName('prod', h.id), description: h.title, op: 'LessThanThreshold', threshold: 1,
        evaluationPeriods: 3, datapointsToAlarm: 3, missing: 'breaching', topic: healthTopic,
        metrics: [metric('m1', 'AWS/Route53', 'HealthCheckStatus', 60, 'Minimum', [{ Name: 'HealthCheckId', Value: `{{${h.id}}}` }])] }) });
  }
  for (const w of EDGE_WAF_ALARMS) {
    add({ id: `alarm-${w.id}`, title: `경보 ${w.name}`,
      args: putAlarmArgs({ region: p.healthRegion, name: w.name, description: w.title, op: w.op, threshold: w.threshold,
        evaluationPeriods: w.evaluationPeriods, datapointsToAlarm: w.datapointsToAlarm, missing: w.missing, topic: healthTopic,
        metrics: edgeWafMetrics(w) }) });
  }

  add({ id: 'scheduler-role', title: `하루 요약 스케줄러 역할 ${p.schedulerRole}`, tolerate: 'EntityAlreadyExists',
    args: ['iam', 'create-role', '--role-name', p.schedulerRole, '--assume-role-policy-document', JSON.stringify(trust('scheduler.amazonaws.com'))] });
  const invoke = { Version: '2012-10-17', Statement: [{ Effect: 'Allow', Action: 'lambda:InvokeFunction', Resource: fn }] };
  add({ id: 'scheduler-policy', title: '스케줄러는 이 Lambda 만 부를 수 있어요', policy: invoke,
    args: ['iam', 'put-role-policy', '--role-name', p.schedulerRole, '--policy-name', 'invoke-ops-slack', '--policy-document', JSON.stringify(invoke)] });
  const target = { Arn: fn, RoleArn: `arn:aws:iam::{{account}}:role/${p.schedulerRole}`, Input: JSON.stringify({ mode: 'daily-summary' }) };
  add({ id: 'schedule', title: '매일 09:00 KST 하루 요약', tolerate: 'ConflictException',
    args: ['scheduler', 'create-schedule', '--region', p.region, '--name', p.scheduleName, '--schedule-expression', 'cron(0 9 * * ? *)',
      '--schedule-expression-timezone', 'Asia/Seoul', '--flexible-time-window', 'Mode=OFF', '--target', JSON.stringify(target)] });

  for (const e of p.includeAlpha ? ['prod', 'alpha'] : ['prod']) {
    const doc = serverPolicy(e);
    add({ id: `server-policy-${e}`, title: `[직접 붙이기] ${e} 서버 역할에 PutMetricData(이 스크립트는 붙이지 않아요)`, policy: doc, note: true });
  }
  return steps;
}

/** Reverse order; the existing mail topic and its subscription are never touched. */
export function buildTeardownPlan(input) {
  const p = resolve(input);
  const steps = [];
  const byRegion = new Map();
  for (const a of [...alarmNames(p), ...retiredAlarms(p).map((name) => ({ name }))]) {
    const region = a.region ?? p.region;
    byRegion.set(region, [...(byRegion.get(region) ?? []), a.name]);
  }
  steps.push({ id: 'account', title: '계정 확인(읽기)', readonly: true, capture: 'account',
    args: ['sts', 'get-caller-identity', '--query', 'Account', '--output', 'text'] });
  for (const [region, names] of byRegion) {
    steps.push({ id: `delete-alarms-${region}`, title: `${region} 경보 ${names.length}개 삭제`, args: ['cloudwatch', 'delete-alarms', '--region', region, '--alarm-names', ...names] });
  }
  for (const h of HEALTH_CHECKS) {
    steps.push(findHealthCheck(h));
    steps.push({ id: `delete-${h.id}`, title: `헬스 체크 ${h.path} 삭제`, args: ['route53', 'delete-health-check', '--health-check-id', `{{${h.id}}}`] });
  }
  steps.push({ id: 'delete-schedule', title: '하루 요약 스케줄 삭제', tolerate: 'ResourceNotFound', args: ['scheduler', 'delete-schedule', '--region', p.region, '--name', p.scheduleName] });
  steps.push({ id: 'delete-lambda', title: 'Lambda 삭제', tolerate: 'ResourceNotFound', args: ['lambda', 'delete-function', '--region', p.region, '--function-name', p.lambdaName] });
  // Deleting a topic drops its subscriptions. The mail topic is not in this list: it predates the stack.
  for (const [region, topicName] of [[p.region, p.topicName], [p.healthRegion, p.healthTopicName]]) {
    steps.push({ id: `delete-topic-${region}`, title: `${region} 주제 ${topicName} 삭제(이 스택이 만든 주제)`, args: ['sns', 'delete-topic', '--region', region, '--topic-arn', `arn:aws:sns:${region}:{{account}}:${topicName}`] });
  }
  for (const [role, policy] of [[p.schedulerRole, 'invoke-ops-slack'], [p.lambdaRole, 'ops-slack']]) {
    steps.push({ id: `delete-policy-${role}`, title: `${role} 정책 삭제`, tolerate: 'NoSuchEntity', args: ['iam', 'delete-role-policy', '--role-name', role, '--policy-name', policy] });
    steps.push({ id: `delete-role-${role}`, title: `${role} 삭제`, tolerate: 'NoSuchEntity', args: ['iam', 'delete-role', '--role-name', role] });
  }
  return steps;
}
