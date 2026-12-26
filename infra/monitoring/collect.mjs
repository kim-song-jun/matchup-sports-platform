#!/usr/bin/env node
// Runs on the server once a minute (systemd timer). Reads docker/proc/df, prints a sample as JSON or
// publishes it with `aws cloudwatch put-metric-data`. Holds no secret: the Slack webhook lives only
// in the Lambda that formats alerts.
import { execFile } from 'node:child_process';
import { realpathSync } from 'node:fs';
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { API_HANDOFF_CONTAINER, buildMetricData, CONTAINER_LABELS } from './lib/metrics.mjs';
import { NAMESPACES } from './lib/thresholds.mjs';
import {
  countNewHeapOom, diffContainers, linesAfter, parseArchiveSuccess, parseCertDaysLeft, parseDfUsedPct, parseMemPerc,
  parseMeminfo, summarizeNginx,
} from './lib/parse.mjs';

const execFileAsync = promisify(execFile);
const STEP_TIMEOUT_MS = 15_000;
const TOTAL_TIMEOUT_MS = 40_000;
const CERT_DOMAIN = 'teameet.co.kr';
const CERT_MOUNT = '/etc/letsencrypt';
// docker logs reads a json-file log from its start even with --since; --tail makes it read from the end, so
// a long log does not slow the minute down. A read that hits the cap is reported, not hidden.
const NGINX_TAIL_LINES = 20_000;
const HEAP_TAIL_LINES = 20_000;
/** Written by deploy/nginx-log-archive.sh (NGINX_LOG_SUCCESS_FILE) after a run where nothing failed. */
export const ARCHIVE_SUCCESS_FILE = '/var/lib/teameet-nginx-logs/last-success';
// PutMetricData rejects the whole batch when one timestamp is more than two weeks old.
const ARCHIVE_MAX_AGE_MS = 13 * 86_400_000;

const NAME_BY_LABEL = Object.fromEntries(Object.entries(CONTAINER_LABELS).map(([n, l]) => [l, n]));

export async function realExec(file, args) {
  const { stdout, stderr } = await execFileAsync(file, args, { timeout: STEP_TIMEOUT_MS, maxBuffer: 32 * 1024 * 1024 });
  return { stdout, stderr };
}

const splitLines = ({ stdout, stderr }) => `${stdout}\n${stderr}`.split('\n').filter(Boolean);

/**
 * One collection pass. Every step is isolated: a failing step is recorded in `failed` (and the
 * Heartbeat is withheld) instead of aborting the others or being swallowed.
 */
export async function collectSample({ exec, readText, nowMs, state, env, certPath }) {
  const failed = [];
  const step = async (name, fn) => {
    try { return await fn(); } catch (err) {
      failed.push(name);
      console.error(`[collector] ${name} failed: ${String(err.message ?? err).split('\n')[0].slice(0, 200)}`);
      return null;
    }
  };
  const started = Date.now();
  const next = { ...state };

  // The certificate directory is whatever nginx actually has mounted, so no host path is assumed.
  let certDir = null;
  const containers = await step('docker-inspect', async () => {
    // Not having it is normal, and `docker inspect` fails as a whole for one missing name: ask first.
    const handoff = (await exec('docker', ['ps', '-a', '--filter', `name=^${API_HANDOFF_CONTAINER}$`, '--format', '{{.Names}}'])).stdout.trim();
    const { stdout } = await exec('docker', ['inspect', ...Object.keys(CONTAINER_LABELS), ...(handoff ? [handoff] : [])]);
    const inspected = JSON.parse(stdout);
    certDir = inspected.find((c) => c.Name === '/teameet_nginx')?.Mounts
      ?.find((m) => m.Destination === CERT_MOUNT)?.Source ?? null;
    return inspected.map((c) => {
      const name = c.Name.replace(/^\//, '');
      return {
        name: CONTAINER_LABELS[name] ?? name,
        label: name === API_HANDOFF_CONTAINER ? CONTAINER_LABELS.teameet_v1_api : undefined,
        id: c.Id,
        startedAt: c.State.StartedAt,
        oomKilled: Boolean(c.State.OOMKilled),
      };
    });
  });
  const diff = containers ? diffContainers(state, containers, nowMs) : null;
  if (diff) {
    next.containers = diff.containers;
    next.deployUntilMs = diff.deployUntilMs;
  }

  let errorLogWriteFailures = null;
  const heapOom = { web: 0, api: 0, worker: 0 };
  next.heapLast = { ...(state.heapLast ?? {}) };
  for (const label of Object.keys(heapOom)) {
    const logs = await step(`docker-logs-${label}`, () =>
      exec('docker', ['logs', '--since', '70s', '--tail', String(HEAP_TAIL_LINES), '--timestamps', NAME_BY_LABEL[label]]));
    if (!logs) continue;
    const lines = splitLines(logs);
    if (label === 'api') {
      const fresh = linesAfter(lines, state.errorLogCursor ?? null);
      errorLogWriteFailures = fresh.lines.filter((line) => {
        try { return JSON.parse(line.slice(line.indexOf(' ') + 1)).event === 'error_log_write_failed'; }
        catch { return false; }
      }).length;
      next.errorLogCursor = fresh.newest;
    }
    // Not a `docker-logs-*` name: a cut-off read can miss a heap line, but the server is not down.
    if (lines.length >= HEAP_TAIL_LINES) {
      failed.push(`heap-logs-${label}-truncated`);
      console.error(`[collector] heap-logs-${label}-truncated: ${lines.length} lines in 70s, heap deaths are a lower bound`);
    }
    const { count, lastCounted } = countNewHeapOom(lines, state.heapLast?.[label] ?? null);
    heapOom[label] = count;
    if (lastCounted) next.heapLast[label] = lastCounted;
  }
  // A cgroup OOM kill leaves no heap line; count it once, on the restart it caused.
  if (diff?.oomKilledRestarts) heapOom.web = Math.max(heapOom.web, diff.restarts.web ?? 0);

  const nginx = await step('nginx-logs', async () => {
    const logs = await exec('docker', ['logs', '--since', '60s', '--tail', String(NGINX_TAIL_LINES), '--timestamps', NAME_BY_LABEL.nginx]);
    const lines = splitLines(logs);
    if (lines.length >= NGINX_TAIL_LINES) {
      failed.push('nginx-logs-truncated');
      console.error(`[collector] nginx-logs-truncated: ${lines.length} lines in a minute, counts are a lower bound`);
    }
    const fresh = linesAfter(lines, state.nginxLast ?? null);
    if (fresh.newest) next.nginxLast = fresh.newest;
    return summarizeNginx(fresh.lines);
  });

  const webMemPct = await step('docker-stats', async () =>
    parseMemPerc((await exec('docker', ['stats', '--no-stream', '--format', '{{.MemPerc}}', NAME_BY_LABEL.web])).stdout));
  const mem = await step('meminfo', async () => parseMeminfo(await readText('/proc/meminfo')));
  const diskUsedPct = await step('df', async () => parseDfUsedPct((await exec('df', ['-P', '/'])).stdout));

  // No file means the archive is not installed or never succeeded here: not a collector fault. The archive
  // alarm is only created after a first success, and from then on it is what notices successes stopping.
  const archiveSuccessMs = await step('nginx-log-archive', async () => {
    try { return parseArchiveSuccess(await readText(ARCHIVE_SUCCESS_FILE), nowMs); } catch (err) {
      if (err.code === 'ENOENT') return null;
      throw err;
    }
  });
  // One datapoint per success, stamped with the success time: a lost state file then re-sends an old success
  // into its own hour instead of making it look recent.
  let nginxLogArchiveSuccessMs = null;
  if (archiveSuccessMs !== null && archiveSuccessMs > (state.archiveReportedMs ?? 0)
    && nowMs - archiveSuccessMs < ARCHIVE_MAX_AGE_MS) {
    nginxLogArchiveSuccessMs = archiveSuccessMs;
    next.archiveReportedMs = archiveSuccessMs;
  }

  let originCertDays;
  const today = new Date(nowMs).toISOString().slice(0, 10);
  if (env === 'prod' && state.certDay !== today) {
    originCertDays = await step('origin-cert', async () => {
      const file = certPath ?? (certDir ? join(certDir, 'live', CERT_DOMAIN, 'fullchain.pem') : null);
      if (!file) throw new Error(`nginx has no ${CERT_MOUNT} mount; pass --cert-path`);
      const { stdout } = await exec('openssl', ['x509', '-enddate', '-noout', '-in', file]);
      return parseCertDaysLeft(stdout, nowMs);
    });
    if (originCertDays !== null) next.certDay = today;
    else originCertDays = undefined;
  }

  return {
    sample: {
      nowMs,
      restarts: diff?.restarts ?? {},
      deploys: diff?.deploys ?? null,
      deployWindow: diff?.deployWindow ?? null,
      heapOom,
      errorLogWriteFailures,
      nginx,
      webMemPct,
      memAvailableMB: mem?.memAvailableMB ?? null,
      swapUsedMB: mem?.swapUsedMB ?? null,
      diskUsedPct,
      nginxLogArchiveSuccessMs,
      originCertDays,
      collectorSeconds: Number(((Date.now() - started) / 1000).toFixed(2)),
      failed,
    },
    nextState: next,
  };
}

function parseArgs(argv) {
  const opts = { output: 'json', region: 'ap-northeast-2', stateFile: '/var/lib/teameet-ops/state.json', botNames: false };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--bot-names') opts.botNames = true;
    else if (['--env', '--output', '--region', '--state-file', '--cert-path'].includes(arg)) {
      const value = argv[(i += 1)];
      if (value === undefined) throw new Error(`${arg} needs a value`);
      opts[arg.slice(2).replace(/-(\w)/g, (_, c) => c.toUpperCase())] = value;
    } else throw new Error(`unknown argument: ${arg}`);
  }
  if (!['prod', 'alpha'].includes(opts.env)) throw new Error('--env must be prod or alpha');
  if (!['json', 'cloudwatch'].includes(opts.output)) throw new Error('--output must be json or cloudwatch');
  return opts;
}

async function readState(file) {
  try { return JSON.parse(await readFile(file, 'utf8')); } catch (err) {
    if (err.code === 'ENOENT') return {};
    throw new Error(`state file ${file} is unreadable: ${err.message}`);
  }
}

async function writeState(file, state) {
  await mkdir(dirname(file), { recursive: true, mode: 0o700 });
  await writeFile(`${file}.tmp`, JSON.stringify(state), { mode: 0o600 });
  await rename(`${file}.tmp`, file);
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  setTimeout(() => { console.error('[collector] exceeded 40s, giving up'); process.exit(2); }, TOTAL_TIMEOUT_MS).unref();
  const state = await readState(opts.stateFile);
  const { sample, nextState } = await collectSample({
    exec: realExec, readText: (p) => readFile(p, 'utf8'), nowMs: Date.now(), state, env: opts.env,
    certPath: opts.certPath,
  });
  const metricData = buildMetricData(opts.env, sample, { botNames: opts.botNames });
  if (opts.output === 'json') {
    console.log(JSON.stringify({ namespace: NAMESPACES[opts.env], failed: sample.failed, metricData }, null, 2));
  } else {
    await realExec('aws', ['cloudwatch', 'put-metric-data', '--region', opts.region,
      '--namespace', NAMESPACES[opts.env], '--metric-data', JSON.stringify(metricData)]);
  }
  // State moves forward only after the sample was delivered, so a failed publish is re-counted next minute.
  if (opts.output === 'cloudwatch') await writeState(opts.stateFile, nextState);
  if (sample.failed.length > 0) process.exitCode = 1;
}

// realpath: the install dir or tmp dir may sit behind a symlink, which would make a plain URL compare fail.
if (process.argv[1] && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((err) => { console.error(`[collector] ${err.message}`); process.exit(1); });
}
