import { CONTAINERS, HEAP_CONTAINERS, splitsByContainer } from './thresholds.mjs';

// docker container name -> short label used as the `Container` dimension.
export const CONTAINER_LABELS = {
  teameet_v1_web: 'web',
  teameet_v1_api: 'api',
  teameet_v1_game_operations_worker: 'worker',
  teameet_nginx: 'nginx',
};

/** Exists only during an API swap, or after a deploy died in one and left it serving (deploy/web-replicas-common.sh). */
export const API_HANDOFF_CONTAINER = 'teameet_v1_api_next';

// Alpha publishes only what its alarms read: heartbeat, restarts, heap deaths, disk and log-archive successes.
const ALPHA_METRICS = new Set(['ErrorLogWriteFailures', 'Heartbeat', 'Restarts', 'HeapOom', 'DiskUsedPct', 'NginxLogArchiveSuccess']);

/**
 * Steps whose failure makes a published zero meaningless (restart and heap counters come from them).
 * Every other step only owns its own metric, which is skipped when the step fails.
 */
export const isCriticalStep = (name) => name === 'docker-inspect' || name.startsWith('docker-logs-');

/**
 * sample -> CloudWatch PutMetricData entries. Zero counts are published on purpose: an alarm that
 * never sees a datapoint cannot tell "nothing happened" from "collector is down".
 * Heartbeat is published only when the critical steps succeeded: a collector that cannot see containers
 * goes silent. An optional step that fails (certificate, nginx log, df) surfaces as StepFailures instead,
 * so it never looks like a stopped server.
 */
export function buildMetricData(env, sample, { botNames = false } = {}) {
  const ts = new Date(sample.nowMs).toISOString();
  // A step that failed leaves its value null: skip the metric instead of publishing a made-up 0.
  const entry = (MetricName, Value, Unit = 'Count', Dimensions) =>
    Value === null || Value === undefined || Number.isNaN(Value)
      ? null
      : { MetricName, Value, Unit, Timestamp: ts, ...(Dimensions ? { Dimensions } : {}) };
  const counter = (name, names, values) => (splitsByContainer(env)
    ? names.map((c) => entry(name, values[c] ?? 0, 'Count', [{ Name: 'Container', Value: c }]))
    : [entry(name, names.reduce((sum, c) => sum + (values[c] ?? 0), 0))]);

  const data = [
    ...counter('Restarts', CONTAINERS, sample.restarts),
    ...counter('HeapOom', HEAP_CONTAINERS, sample.heapOom),
    entry('ErrorLogWriteFailures', sample.errorLogWriteFailures),
    entry('Deploys', sample.deploys),
    entry('DeployWindow', sample.deployWindow),
    entry('Nginx5xx', sample.nginx?.errors5xx),
    entry('NginxRequests', sample.nginx?.requests),
    entry('NginxRateLimited', sample.nginx?.rateLimited),
    entry('BotRequests', sample.nginx?.bots),
    entry('WebMemPct', sample.webMemPct, 'Percent'),
    entry('MemAvailableMB', sample.memAvailableMB, 'Megabytes'),
    entry('SwapUsedMB', sample.swapUsedMB, 'Megabytes'),
    entry('DiskUsedPct', sample.diskUsedPct, 'Percent'),
    entry('CollectorSeconds', sample.collectorSeconds, 'Seconds'),
    entry('StepFailures', sample.failed.length),
  ];
  if (botNames && sample.nginx) {
    for (const [bot, n] of Object.entries(sample.nginx.botsByName)) {
      data.push(entry('BotRequests', n, 'Count', [{ Name: 'Bot', Value: bot }]));
    }
  }
  if (sample.originCertDays !== undefined) data.push(entry('OriginCertDays', sample.originCertDays, 'Count'));
  // Sent once per archive success, at the time of that success (not of this minute).
  if (sample.nginxLogArchiveSuccessMs) {
    data.push({ MetricName: 'NginxLogArchiveSuccess', Value: 1, Unit: 'Count', Timestamp: new Date(sample.nginxLogArchiveSuccessMs).toISOString() });
  }
  if (!sample.failed.some(isCriticalStep)) data.push(entry('Heartbeat', 1));

  const present = data.filter(Boolean);
  return env === 'alpha' ? present.filter((d) => ALPHA_METRICS.has(d.MetricName)) : present;
}
