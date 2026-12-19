import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { parseArgs } from '../install.mjs';
import {
  alarmMetrics, buildInstallPlan, buildTeardownPlan, DEFAULTS, lambdaPolicy, RETIRED_ALARMS, serverPolicy,
} from '../lib/plan.mjs';
import { buildMetricData } from '../lib/metrics.mjs';
import { assertApplicable, firstLine, normalizeCapture, renderCommand, runPlan } from '../lib/run-plan.mjs';
import { EDGE_WAF_ALARMS, RULES, rulesFor, HEALTH_CHECKS } from '../lib/thresholds.mjs';

const ids = { prodInstanceId: 'i-prod', alphaInstanceId: 'i-alpha', rdsId: 'rds-main' };
const INSTALL = fileURLToPath(new URL('../install.mjs', import.meta.url));

const isAwsWrite = (step) => step.args && !step.readonly;

test('the dry-run CLI prints a plan and exits 0 without calling aws', () => {
  // PATH holds no `aws`: if the dry run tried to call it, the run would fail.
  const res = spawnSync(process.execPath, [INSTALL], { encoding: 'utf8', env: { PATH: '', HOME: '/nonexistent' } });
  assert.equal(res.status, 0, res.stderr);
  assert.match(res.stdout, /미리보기/);
  assert.match(res.stdout, /aws iam put-role-policy/);
  assert.match(res.stdout, /aws cloudwatch put-metric-alarm/);
  assert.doesNotMatch(res.stdout, /실제로 만들어요/);
});

test('--apply is the only way to leave dry-run', () => {
  assert.equal(parseArgs([]).apply, false);
  assert.equal(parseArgs(['--dry-run']).apply, false);
  assert.equal(parseArgs(['--apply']).apply, true);
  assert.throws(() => parseArgs(['--aply']), /unknown argument/);
  assert.throws(() => parseArgs(['--rds-id']), /needs a value/);
});

test('dry run never invokes exec or the zip builder', async () => {
  const calls = [];
  const out = [];
  await runPlan(buildInstallPlan({}), {
    apply: false, exec: async (a) => { calls.push(a); return ''; }, log: (l) => out.push(l),
    buildZip: async () => { calls.push('zip'); return '/x'; },
  });
  assert.deepEqual(calls, []);
  assert.ok(out.length > 40);
});

test('apply refuses before the first call while instance/RDS ids are still placeholders', async () => {
  const calls = [];
  await assert.rejects(
    runPlan(buildInstallPlan({}), { apply: true, exec: async (a) => { calls.push(a); return ''; }, log() {}, buildZip: async () => '/x' }),
    /--prod-instance-id/,
  );
  assert.deepEqual(calls, [], 'nothing may be created when the plan is incomplete');
});

test('apply runs steps in order and threads captured values (account, health check ids, zip)', async () => {
  const calls = [];
  const exec = async (args) => {
    calls.push(args);
    if (args[0] === 'sts') return '111122223333\n';
    if (args[0] === 'route53') return `hc-${args.includes('teameet-ops-health-api') ? 'api' : 'web'}\n`;
    return '';
  };
  await runPlan(buildInstallPlan(ids), { apply: true, exec, log() {}, buildZip: async () => '/tmp/lambda.zip' });
  assert.equal(calls[0][0], 'sts');
  const flat = calls.map((c) => c.join(' '));
  assert.ok(!flat.some((c) => c.includes('{{')), 'every token was substituted');
  assert.ok(flat.some((c) => c.includes('fileb:///tmp/lambda.zip')));
  assert.ok(flat.some((c) => c.includes('arn:aws:iam::111122223333:role/teameet-ops-slack-lambda')));
  const healthAlarm = calls.find((c) => c.includes('teameet-prod-health-api'));
  assert.ok(healthAlarm.join(' ').includes('"Value":"hc-'));
  const order = (needle) => flat.findIndex((c) => c.includes(needle));
  assert.ok(order('ssm get-parameter') < order('iam create-role'), 'webhook check comes before anything is created');
  assert.ok(order('lambda create-function') < order('sns subscribe'));
  assert.ok(order('route53 create-health-check') < order('teameet-prod-health-api'));
});

const aws = (calls, over = {}) => async (args) => {
  calls.push(args.join(' '));
  if (args[0] === 'sts') return '111122223333';
  if (args[1] === 'get-metric-statistics') {
    const ns = args.at(args.indexOf('--namespace') + 1);
    return over[`${ns}:${args.at(args.indexOf('--metric-name') + 1)}`] ?? over[ns] ?? 'None\n';
  }
  return '';
};

test('collector-silent is only created for an environment whose Heartbeat already arrived', async () => {
  const calls = [];
  const logs = [];
  await runPlan(buildInstallPlan(ids), {
    apply: true, exec: aws(calls, { 'Teameet/Ops/Alpha': '15.0\n' }), log: (l) => logs.push(l), buildZip: async () => '/x',
  });
  assert.ok(calls.some((c) => c.includes('teameet-alpha-collector-silent')), 'alpha reported, alarm created');
  assert.ok(!calls.some((c) => c.includes('teameet-prod-collector-silent')), 'prod never reported, alarm withheld');
  assert.ok(logs.some((l) => /prod 서버의 Heartbeat 숫자가 아직 없어요/.test(l)));
  assert.ok(calls.some((c) => c.includes('teameet-prod-web-restart')), 'every other alarm is still created');
});

test('the Heartbeat check is read-only, looks at the last 15 minutes of the right namespace, and precedes its alarm', () => {
  const now = Date.parse('2026-11-21T03:00:00Z');
  const plan = buildInstallPlan({ ...ids, now });
  const gate = plan.find((s) => s.id === 'heartbeat-prod');
  assert.equal(gate.readonly, true);
  const arg = (name) => gate.args[gate.args.indexOf(name) + 1];
  assert.equal(arg('--namespace'), 'Teameet/Ops/Prod');
  assert.equal(arg('--metric-name'), 'Heartbeat');
  assert.equal(arg('--start-time'), '2026-11-21T02:45:00.000Z');
  assert.equal(arg('--end-time'), '2026-11-21T03:00:00.000Z');
  assert.ok(plan.findIndex((s) => s.id === 'heartbeat-prod') < plan.findIndex((s) => s.id === 'alarm-prod-collector-silent'));
  assert.equal(plan.find((s) => s.id === 'alarm-prod-collector-silent').requires, 'heartbeat-prod');
  assert.deepEqual(plan.filter((s) => s.requires).map((s) => s.id).sort(), [
    'alarm-alpha-collector-silent', 'alarm-alpha-nginx-log-archive', 'alarm-prod-collector-silent', 'alarm-prod-nginx-log-archive',
  ], 'no other alarm is gated');
});

test('the log archive alarm is only created once a success is in the completed hours of the last day', async () => {
  const now = Date.parse('2026-11-30T04:20:00Z');
  const plan = buildInstallPlan({ ...ids, now });
  const gate = plan.find((s) => s.id === 'archive-prod');
  assert.equal(gate.readonly, true);
  const arg = (name) => gate.args[gate.args.indexOf(name) + 1];
  assert.deepEqual([arg('--namespace'), arg('--metric-name'), arg('--statistics')], ['Teameet/Ops/Prod', 'NginxLogArchiveSuccess', 'Sum']);
  // The current hour (04:00-04:20) is left out: the alarm's hourly evaluation may not count it yet.
  assert.deepEqual([arg('--start-time'), arg('--end-time'), arg('--period')], ['2026-11-29T04:00:00.000Z', '2026-11-30T04:00:00.000Z', '86400']);
  assert.ok(plan.findIndex((s) => s.id === 'archive-prod') < plan.findIndex((s) => s.id === 'alarm-prod-nginx-log-archive'));

  const calls = [];
  const logs = [];
  await runPlan(plan, {
    apply: true, exec: aws(calls, { 'Teameet/Ops/Prod:NginxLogArchiveSuccess': '1.0\n' }), log: (l) => logs.push(l), buildZip: async () => '/x',
  });
  assert.ok(calls.some((c) => c.includes('--alarm-name teameet-prod-nginx-log-archive')), 'prod reported a success, alarm created');
  assert.ok(!calls.some((c) => c.includes('--alarm-name teameet-alpha-nginx-log-archive')), 'alpha reported none, alarm withheld');
  assert.ok(logs.some((l) => /alpha 서버의 nginx 로그 보관 성공 숫자가/.test(l)));
});

test('the dry run shows which alarm is gated on the Heartbeat check', async () => {
  const logs = [];
  await runPlan(buildInstallPlan(ids), { apply: false, exec: async () => { throw new Error('no aws in a dry run'); }, log: (l) => logs.push(l), buildZip: async () => '/x' });
  assert.ok(logs.some((l) => l.includes('teameet-prod-collector-silent') && l.includes('heartbeat-prod 확인이 통과할 때만 만들어요')));
});

test('a missing webhook parameter does not stop the install; the Lambda is pointed at the mail topic', async () => {
  const calls = [];
  const logs = [];
  const exec = async (args) => {
    calls.push(args);
    if (args[0] === 'sts') return '111122223333';
    if (args[0] === 'ssm') throw Object.assign(new Error('x'), { stderr: 'An error occurred (ParameterNotFound)' });
    return '';
  };
  await runPlan(buildInstallPlan(ids), { apply: true, exec, log: (l) => logs.push(l), buildZip: async () => '/x' });
  assert.ok(logs.some((l) => /아직 없어요.*메일 주제 teameet-prod-ops-alerts/.test(l)));
  assert.ok(calls.some((c) => c[1] === 'create-function'), 'the Lambda is still created');
  const config = calls.find((c) => c[1] === 'update-function-configuration');
  const vars = JSON.parse(config[config.indexOf('--environment') + 1]).Variables;
  assert.equal(vars.MAIL_TOPIC_ARN, 'arn:aws:sns:ap-northeast-2:111122223333:teameet-prod-ops-alerts');
});

test('apply stops at the first real failure and reports which step', async () => {
  const denied = async (args) => {
    if (args[0] === 'ssm') throw Object.assign(new Error('x'), { stderr: 'AccessDeniedException' });
    return '';
  };
  await assert.rejects(
    runPlan(buildInstallPlan(ids), { apply: true, exec: denied, log() {}, buildZip: async () => '/x' }),
    /webhook-exists 실패: AccessDeniedException/,
  );
  const calls = [];
  const noMailTopic = async (args) => {
    calls.push(args[1]);
    if (args[0] === 'sns' && args[1] === 'get-topic-attributes') throw Object.assign(new Error('x'), { stderr: 'NotFound' });
    return args[0] === 'sts' ? '111122223333' : '';
  };
  await assert.rejects(
    runPlan(buildInstallPlan(ids), { apply: true, exec: noMailTopic, log() {}, buildZip: async () => '/x' }),
    /mail-topic-exists 실패/,
  );
  assert.ok(!calls.includes('create-topic'), 'nothing is created without the mail topic');
});

test('a failure message shows the first non-empty line of the aws CLI error', async () => {
  assert.equal(firstLine('\nAn error occurred (InvalidParameterValueException)\nmore'), 'An error occurred (InvalidParameterValueException)');
  const exec = async (args) => {
    if (args[1] === 'create-role') throw Object.assign(new Error('Command failed'), { stderr: '\nAn error occurred (AccessDenied) when calling CreateRole\n' });
    return args[0] === 'sts' ? '111122223333' : '';
  };
  await assert.rejects(runPlan(buildInstallPlan(ids), { apply: true, exec, log() {}, buildZip: async () => '/x' }),
    /role 실패: An error occurred \(AccessDenied\)/);
});

test('a second apply tolerates "already exists" but not other errors', async () => {
  const calls = [];
  const exec = async (args) => {
    calls.push(args[1]);
    if (args[1] === 'create-role') throw Object.assign(new Error('boom'), { stderr: 'EntityAlreadyExists: role exists' });
    return args[0] === 'sts' ? '111122223333' : '';
  };
  await runPlan(buildInstallPlan(ids), { apply: true, exec, log() {}, buildZip: async () => '/x' });
  assert.ok(calls.includes('put-role-policy'), 'continues after the tolerated error');
  const bad = async (args) => { if (args[1] === 'create-role') throw Object.assign(new Error('AccessDenied'), { stderr: 'AccessDenied' }); return ''; };
  await assert.rejects(runPlan(buildInstallPlan(ids), { apply: true, exec: bad, log() {}, buildZip: async () => '/x' }), /role 실패/);
});

test('plan creates one alarm per rule (prod + alpha subset) plus Lambda-errors, 2 health and 2 edge WAF alarms', () => {
  const alarms = buildInstallPlan(ids).filter((s) => s.args?.[1] === 'put-metric-alarm');
  assert.equal(alarms.length, rulesFor('prod').length + rulesFor('alpha').length + 1 + HEALTH_CHECKS.length + EDGE_WAF_ALARMS.length);
  assert.equal(buildInstallPlan({ ...ids, includeAlpha: false }).filter((s) => s.id.startsWith('alarm-alpha')).length, 0);
  for (const a of alarms) {
    assert.ok(a.args.includes('--alarm-actions') && a.args.includes('--ok-actions'), 'recovery must notify too');
  }
});

test('the Route 53 checks probe the API health endpoint and the static web manifest, not a rendered page', () => {
  const probed = Object.fromEntries(buildInstallPlan(ids).filter((s) => s.args?.[1] === 'create-health-check').map((s) => {
    const config = JSON.parse(s.args[s.args.indexOf('--health-check-config') + 1]);
    return [s.id, config.ResourcePath];
  }));
  assert.deepEqual(probed, { 'health-api': '/api/v1/health', 'health-web': '/manifest.webmanifest' });
});

test('the Route 53 checks run from the three regions the live checks use, not the default eight', () => {
  const checks = buildInstallPlan(ids).filter((s) => s.args?.[1] === 'create-health-check');
  assert.equal(checks.length, 2);
  for (const s of checks) {
    const config = JSON.parse(s.args[s.args.indexOf('--health-check-config') + 1]);
    assert.deepEqual(config.Regions, ['ap-northeast-1', 'ap-southeast-1', 'us-east-1'], s.id);
  }
});

test('a health check whose create is refused as existing still gets its alarm, on the id found by CallerReference', async () => {
  const puts = [];
  const exec = async (args) => {
    if (args[0] === 'sts') return '111122223333';
    if (args[1] === 'list-health-checks') return args.some((a) => a.includes("'teameet-ops-health-web'")) ? 'hc-web\n' : 'hc-api\n';
    if (args[1] === 'create-health-check') throw Object.assign(new Error('boom'), { stderr: 'An error occurred (HealthCheckAlreadyExists)' });
    if (args[1] === 'put-metric-alarm') puts.push(args);
    return '';
  };
  await runPlan(buildInstallPlan(ids), { apply: true, exec, log() {}, buildZip: async () => '/x' });
  const checkId = (name) => {
    const a = puts.find((x) => x[x.indexOf('--alarm-name') + 1] === name);
    assert.ok(a, `${name} was not put`);
    return JSON.parse(a[a.indexOf('--metrics') + 1])[0].MetricStat.Metric.Dimensions[0].Value;
  };
  assert.equal(checkId('teameet-prod-health-web'), 'hc-web');
  assert.equal(checkId('teameet-prod-health-api'), 'hc-api');
});

test('the two edge WAF alarms read the shared web ACL in us-east-1, page the us-east-1 topic and are torn down with the stack', () => {
  const plan = buildInstallPlan(ids);
  const alarm = (name) => {
    const s = plan.find((x) => x.args?.[1] === 'put-metric-alarm' && x.args[x.args.indexOf('--alarm-name') + 1] === name);
    assert.ok(s, name);
    const a = (flag) => s.args[s.args.indexOf(flag) + 1];
    return {
      shape: [a('--region'), a('--comparison-operator'), a('--threshold'), a('--evaluation-periods'), a('--datapoints-to-alarm'), a('--treat-missing-data')],
      actions: [a('--alarm-actions'), a('--ok-actions')], metrics: JSON.parse(a('--metrics')),
    };
  };
  const USE1 = 'arn:aws:sns:us-east-1:{{account}}:teameet-ops-alerts-use1';
  const series = (m) => [m.MetricStat.Metric.Namespace, m.MetricStat.Metric.MetricName,
    ...m.MetricStat.Metric.Dimensions.map((d) => `${d.Name}=${d.Value}`), m.MetricStat.Period, m.MetricStat.Stat];
  const ip = alarm('teameet-edge-waf-ip3000-blocked');
  const auth = alarm('teameet-edge-waf-auth-rate-matched');
  for (const x of [ip, auth]) {
    assert.deepEqual(x.shape, ['us-east-1', 'GreaterThanThreshold', '0', '1', '1', 'notBreaching']);
    assert.deepEqual(x.actions, [USE1, USE1]);
  }
  assert.deepEqual(ip.metrics.map(series), [['AWS/WAFV2', 'BlockedRequests', 'WebACL=teameet-edge-waf', 'Rule=edge-RateLimitPerIp', 300, 'Sum']]);
  assert.deepEqual(auth.metrics.filter((m) => m.MetricStat).map(series), [
    ['AWS/WAFV2', 'BlockedRequests', 'WebACL=teameet-edge-waf', 'Rule=edge-RateLimitAuthEndpoints', 300, 'Sum'],
    ['AWS/WAFV2', 'CountedRequests', 'WebACL=teameet-edge-waf', 'Rule=edge-RateLimitAuthEndpoints', 300, 'Sum'],
  ]);
  assert.deepEqual(auth.metrics.filter((m) => m.ReturnData).map((m) => m.Expression), ['FILL(m1, 0) + FILL(m2, 0)']);
  const torn = buildTeardownPlan(ids).find((s) => s.id === 'delete-alarms-us-east-1').args;
  for (const name of ['teameet-edge-waf-ip3000-blocked', 'teameet-edge-waf-auth-rate-matched']) assert.ok(torn.includes(name), name);
});

test('the webhook is only ever referenced by parameter name', () => {
  const text = JSON.stringify(buildInstallPlan(ids));
  assert.ok(!/hooks\.slack\.com/.test(text));
  assert.ok(text.includes(DEFAULTS.webhookParam));
  const read = buildInstallPlan(ids).find((s) => s.id === 'webhook-exists');
  assert.ok(!read.args.includes('--with-decryption'), 'existence check must not read the secret');
});

test('Lambda role: reads exactly one SSM parameter, decrypt only via SSM, publishes only to the mail topic', () => {
  const policy = lambdaPolicy({ ...DEFAULTS });
  const statements = Object.fromEntries(policy.Statement.map((s) => [s.Sid, s]));
  assert.equal(statements.ReadWebhook.Resource, 'arn:aws:ssm:ap-northeast-2:{{account}}:parameter/teameet/ops/slack-webhook');
  assert.deepEqual(statements.DecryptWebhook.Condition.StringEquals, { 'kms:ViaService': 'ssm.ap-northeast-2.amazonaws.com' });
  assert.equal(statements.MailWithoutWebhook.Action, 'sns:Publish');
  assert.equal(statements.MailWithoutWebhook.Resource, 'arn:aws:sns:ap-northeast-2:{{account}}:teameet-prod-ops-alerts');
  const others = policy.Statement.filter((s) => s.Sid !== 'MailWithoutWebhook');
  const actions = others.flatMap((s) => [s.Action].flat());
  assert.ok([...actions, 'sns:Publish'].every((a) => !/^(\*|.*:\*)$/.test(a)), 'no wildcard actions');
  assert.ok(!actions.some((a) => /Put|Delete|Create(?!Log)|Update|Publish|Invoke/.test(a.split(':')[1]) && !a.startsWith('logs:')));
});

test('server policy can publish only into its own namespace', () => {
  for (const [env, ns] of [['prod', 'Teameet/Ops/Prod'], ['alpha', 'Teameet/Ops/Alpha']]) {
    const [s] = serverPolicy(env).Statement;
    assert.equal(s.Action, 'cloudwatch:PutMetricData');
    assert.deepEqual(s.Condition.StringEquals, { 'cloudwatch:namespace': ns });
  }
  assert.notEqual(JSON.stringify(serverPolicy('prod')), JSON.stringify(serverPolicy('alpha')));
});

test('the server policies are printed for the operator, never applied by the script', () => {
  const notes = buildInstallPlan(ids).filter((s) => s.note);
  assert.equal(notes.length, 2);
  assert.ok(notes.every((s) => !s.args));
});

test('alarm metrics: restarts sum the four containers, FILLing gaps with 0', () => {
  const m = alarmMetrics('prod', RULES.find((r) => r.id === 'web-restart'), { instanceIds: {}, rdsId: '' });
  const containers = m.filter((x) => x.MetricStat).map((x) => x.MetricStat.Metric.Dimensions[0].Value);
  assert.deepEqual(containers, ['web', 'api', 'worker', 'nginx']);
  assert.equal(m.at(-1).Expression, 'FILL(m1,0)+FILL(m2,0)+FILL(m3,0)+FILL(m4,0)');
  assert.deepEqual(m.filter((x) => x.ReturnData).map((x) => x.Id), ['e1']);
});

test('every container-summing alarm adds up exactly the containers the collector publishes that metric for', () => {
  const published = (metricName) => buildMetricData('prod', { nowMs: 0, restarts: {}, heapOom: {}, failed: [] })
    .filter((d) => d.MetricName === metricName).map((d) => d.Dimensions[0].Value);
  const summing = RULES.filter((r) => r.source.kind === 'sum-containers');
  for (const id of ['web-restart', 'heap-oom', 'restart-loop']) assert.ok(summing.some((r) => r.id === id), `${id} sums containers`);
  for (const rule of summing) {
    const m = alarmMetrics('prod', rule, { instanceIds: {}, rdsId: '' });
    const summed = m.filter((x) => x.MetricStat).map((x) => x.MetricStat.Metric.Dimensions[0].Value);
    const expected = published(rule.source.metricName);
    assert.ok(expected.length >= 3, `${rule.id}: the collector publishes ${rule.source.metricName} per container`);
    assert.deepEqual(summed, expected, rule.id);
    assert.equal(m.at(-1).Expression, expected.map((_, i) => `FILL(m${i + 1},0)`).join('+'), rule.id);
  }
});

test('alpha restart and heap alarms read the one total the alpha collector publishes, with no metric math', () => {
  const published = buildMetricData('alpha', { nowMs: 0, restarts: {}, heapOom: {}, failed: [] });
  for (const rule of rulesFor('alpha').filter((r) => r.source.kind === 'sum-containers')) {
    const m = alarmMetrics('alpha', rule, { instanceIds: {}, rdsId: '' });
    assert.equal(m.length, 1, rule.id);
    const { Namespace, MetricName, Dimensions } = m[0].MetricStat.Metric;
    assert.equal(Namespace, 'Teameet/Ops/Alpha');
    assert.equal(Dimensions, undefined, rule.id);
    assert.ok(published.some((d) => d.MetricName === MetricName && !d.Dimensions), `${rule.id}: the collector publishes ${MetricName}`);
  }
});

test('every alpha alarm reads a metric the alpha collector publishes', () => {
  const sample = { nowMs: 0, restarts: {}, heapOom: {}, diskUsedPct: 50, errorLogWriteFailures: 0, nginxLogArchiveSuccessMs: 1, failed: [] };
  const published = new Set(buildMetricData('alpha', sample).map((d) => d.MetricName));
  for (const rule of rulesFor('alpha')) {
    for (const m of alarmMetrics('alpha', rule, { instanceIds: {}, rdsId: '' }).filter((x) => x.MetricStat)) {
      assert.ok(published.has(m.MetricStat.Metric.MetricName), `${rule.id} reads ${m.MetricStat.Metric.MetricName}`);
    }
  }
});

test('alarm metrics: EC2 and RDS rules carry their own dimension values, alpha never reads prod namespaces', () => {
  const p = { instanceIds: { prod: 'i-prod', alpha: 'i-alpha' }, rdsId: 'rds-main' };
  const ec2 = alarmMetrics('prod', RULES.find((r) => r.id === 'ec2-cpu-high'), p)[0].MetricStat.Metric;
  assert.deepEqual(ec2.Dimensions, [{ Name: 'InstanceId', Value: 'i-prod' }]);
  const rds = alarmMetrics('prod', RULES.find((r) => r.id === 'rds-memory-low'), p)[0].MetricStat.Metric;
  assert.deepEqual(rds.Dimensions, [{ Name: 'DBInstanceIdentifier', Value: 'rds-main' }]);
  const alpha = alarmMetrics('alpha', rulesFor('alpha').find((r) => r.id === 'disk-high'), p)[0].MetricStat.Metric;
  assert.equal(alpha.Namespace, 'Teameet/Ops/Alpha');
});

test('install deletes the alarms of removed rules, and none of them is an alarm the plan still creates', () => {
  const plan = buildInstallPlan(ids);
  const retire = plan.filter((s) => s.args?.[1] === 'delete-alarms');
  assert.equal(retire.length, 1);
  const names = retire[0].args.slice(retire[0].args.indexOf('--alarm-names') + 1);
  assert.deepEqual(names, RETIRED_ALARMS.map((a) => a.name));
  assert.equal(retire[0].args[retire[0].args.indexOf('--region') + 1], 'ap-northeast-2');
  const created = new Set(plan.filter((s) => s.args?.[1] === 'put-metric-alarm').map((s) => s.args[s.args.indexOf('--alarm-name') + 1]));
  for (const n of names) assert.ok(!created.has(n), `${n} would be created and deleted in one run`);
  assert.ok(!names.some((n) => /backup|slack-errors/.test(n)), 'hand-made and delivery-failure alarms are never retired');
  const prodOnly = buildInstallPlan({ ...ids, includeAlpha: false }).find((s) => s.id === 'retire-alarms').args;
  assert.ok(!prodOnly.some((a) => a.includes('alpha')), '--no-alpha leaves alpha alarms alone');
});

test('teardown also removes alarms of removed rules', () => {
  const seoul = buildTeardownPlan(ids).find((s) => s.id === 'delete-alarms-ap-northeast-2').args;
  for (const { name } of RETIRED_ALARMS) assert.ok(seoul.includes(name), name);
});

test('the CPU surplus alarm sums one day of charged credits', () => {
  const a = buildInstallPlan(ids).find((s) => s.id === 'alarm-prod-ec2-credit-surplus').args;
  const [m] = JSON.parse(a[a.indexOf('--metrics') + 1]);
  assert.equal(m.MetricStat.Metric.MetricName, 'CPUSurplusCreditsCharged');
  assert.equal(m.MetricStat.Period, 86400);
  assert.equal(m.MetricStat.Stat, 'Sum');
  assert.equal(a[a.indexOf('--threshold') + 1], '300');
  assert.equal(buildInstallPlan(ids).find((s) => s.id === 'alarm-prod-ec2-credit-low'), undefined);
});

test('the collector-silent alarm treats missing data as breaching, a counter alarm does not', () => {
  const arg = (id) => {
    const a = buildInstallPlan(ids).find((s) => s.id === id).args;
    return a[a.indexOf('--treat-missing-data') + 1];
  };
  assert.equal(arg('alarm-prod-collector-silent'), 'breaching');
  assert.equal(arg('alarm-prod-nginx-log-archive'), 'breaching', 'a stopped archive timer sends nothing at all');
  assert.equal(arg('alarm-prod-web-restart'), 'notBreaching');
});

test('teardown removes only what the stack made: the mail topic and backup alarm are never touched', () => {
  const plan = buildTeardownPlan(ids);
  assert.ok(!JSON.stringify(plan).includes('backup-missing'));
  assert.ok(!JSON.stringify(plan).includes('teameet-prod-ops-alerts'), 'the mail topic is not deleted or unsubscribed');
  const topics = plan.filter((s) => s.args?.[1] === 'delete-topic').map((s) => s.args.at(-1));
  assert.deepEqual(topics, [
    'arn:aws:sns:ap-northeast-2:{{account}}:teameet-prod-ops-slack',
    'arn:aws:sns:us-east-1:{{account}}:teameet-ops-alerts-use1',
  ]);
  assert.equal(plan.filter((s) => s.args?.[1] === 'delete-alarms').length, 2);
});

test('the stack alarms go to the Slack topic, which the Lambda alone subscribes to; only the delivery-failure alarm uses the mail topic', () => {
  const plan = buildInstallPlan(ids);
  const SLACK = 'arn:aws:sns:ap-northeast-2:{{account}}:teameet-prod-ops-slack';
  const MAIL = 'arn:aws:sns:ap-northeast-2:{{account}}:teameet-prod-ops-alerts';
  const regional = plan.filter((s) => s.args?.[1] === 'put-metric-alarm' && s.args.includes('ap-northeast-2'));
  assert.ok(regional.length > 20);
  for (const s of regional) {
    const actions = [s.args[s.args.indexOf('--alarm-actions') + 1], s.args[s.args.indexOf('--ok-actions') + 1]];
    const expected = s.id === 'alarm-lambda-errors' ? MAIL : SLACK;
    assert.deepEqual(actions, [expected, expected], s.id);
  }
  const subscribes = plan.filter((s) => s.args?.[1] === 'subscribe');
  assert.deepEqual(subscribes.map((s) => s.args[s.args.indexOf('--topic-arn') + 1]).filter((a) => a.includes('ap-northeast-2')), [SLACK]);
  assert.ok(!JSON.stringify(plan).includes('"--protocol","email"'));
  const perm = plan.find((s) => s.id === 'perm-sns');
  assert.equal(perm.args[perm.args.indexOf('--source-arn') + 1], SLACK);
});

test('the mail topic is checked read-only before anything is created', () => {
  const plan = buildInstallPlan(ids);
  const check = plan.find((s) => s.id === 'mail-topic-exists');
  assert.equal(check.readonly, true);
  assert.equal(check.args[1], 'get-topic-attributes');
  assert.ok(plan.indexOf(check) < plan.findIndex((s) => s.id === 'role'));
});

test('teardown skips a step whose target does not exist instead of calling with an empty id', async () => {
  const calls = [];
  const exec = async (args) => { calls.push(args); return args[0] === 'sts' ? '111122223333' : ''; };
  await runPlan(buildTeardownPlan(ids), { apply: true, exec, log() {}, buildZip: async () => '/x' });
  assert.ok(!calls.some((c) => c[1] === 'delete-health-check'));
});

test('renderCommand quotes JSON so a printed command can be pasted into a shell', () => {
  assert.equal(renderCommand(['x', 'y z', `it's`]), `aws x 'y z' 'it'\\''s'`);
  assert.doesNotThrow(() => assertApplicable(buildInstallPlan(ids)));
  assert.throws(() => assertApplicable(buildInstallPlan({})), /--prod-instance-id/);
});

test('every put-metric-alarm uses --metrics JSON that parses and has exactly one returned series', () => {
  for (const s of buildInstallPlan(ids).filter((x) => x.args?.[1] === 'put-metric-alarm')) {
    const metrics = JSON.parse(s.args[s.args.indexOf('--metrics') + 1]);
    assert.equal(metrics.filter((m) => m.ReturnData).length, 1, s.id);
  }
});

test('teardown: the CLI text output "None" means nothing was found, so no delete runs', async () => {
  const calls = [];
  const exec = async (args) => {
    calls.push(args);
    if (args[0] === 'sts') return '111122223333\n';
    return args[1] === 'list-health-checks' ? 'None\n' : '';
  };
  await runPlan(buildTeardownPlan(ids), { apply: true, exec, log() {}, buildZip: async () => '/x' });
  assert.ok(!calls.some((c) => c[1] === 'delete-health-check'));
  assert.ok(calls.some((c) => c[1] === 'delete-alarms'), 'unrelated steps still run');
});

test('teardown: several matches stop the run instead of deleting an arbitrary one', async () => {
  const exec = async (args) => (args[0] === 'sts' ? '111122223333' : args[1] === 'list-health-checks' ? 'hc-1\thc-2\n' : '');
  await assert.rejects(runPlan(buildTeardownPlan(ids), { apply: true, exec, log() {}, buildZip: async () => '/x' }), /여러 개/);
  assert.equal(normalizeCapture('  hc-1\n', 'x'), 'hc-1');
});
