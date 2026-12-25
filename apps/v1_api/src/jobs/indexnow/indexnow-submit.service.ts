import { Logger } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import { escapeSlackText, postSlackWebhook } from '../../common/slack/slack-webhook';
import type { PrismaService } from '../../prisma/prisma.service';
import type { GameOperationClaim, GameOperationHandler } from '../v1-game-operations-worker.service';

export const INDEXNOW_SUBMIT_SCAN_TYPE = 'INDEXNOW_SUBMIT_SCAN';
export const INDEXNOW_ENDPOINT = 'https://api.indexnow.org/indexnow';
/** The only host IndexNow submissions are sent for; the key file is served from its root. */
export const INDEXNOW_HOST = 'teameet.co.kr';
/** IndexNow accepts at most this many URLs per request. */
export const INDEXNOW_MAX_URLS_PER_REQUEST = 10_000;
/** Same shape the web serves the key file for (`apps/v1_web/src/lib/indexnow-key.ts`). */
const INDEXNOW_KEY_PATTERN = /^[A-Za-z0-9-]{8,128}$/;

const DAY_MS = 24 * 60 * 60_000;
/** 03:00 KST. The window each run covers is the 24 hours before it. */
const SCAN_SLOT_OFFSET_MS = 18 * 60 * 60_000;
const SITEMAP_TIMEOUT_MS = 60_000;
const SUBMIT_TIMEOUT_MS = 15_000;

export type IndexNowConfig =
  | { status: 'enabled'; key: string; host: string; sitemapUrl: string; keyLocation: string }
  | { status: 'disabled'; reason: string }
  | { status: 'misconfigured'; reason: string };

/**
 * Production only (`V1_PUSH_ENVIRONMENT`, which every worker already receives). The key is public by protocol,
 * but it still comes from deploy configuration rather than the source.
 */
export function resolveIndexNowConfig(env: NodeJS.ProcessEnv): IndexNowConfig {
  if (env.V1_PUSH_ENVIRONMENT !== 'production') {
    return { status: 'disabled', reason: `V1_PUSH_ENVIRONMENT is ${env.V1_PUSH_ENVIRONMENT || 'unset'}, not production` };
  }
  const key = env.INDEXNOW_KEY?.trim();
  if (!key) return { status: 'misconfigured', reason: 'INDEXNOW_KEY is not set' };
  if (!INDEXNOW_KEY_PATTERN.test(key)) {
    return { status: 'misconfigured', reason: 'INDEXNOW_KEY must be 8-128 letters, digits or dashes' };
  }
  return {
    status: 'enabled',
    key,
    host: INDEXNOW_HOST,
    sitemapUrl: `https://${INDEXNOW_HOST}/sitemap.xml`,
    keyLocation: `https://${INDEXNOW_HOST}/${key}.txt`,
  };
}

export type SitemapEntry = { loc: string; lastmod: string | null };

const XML_ENTITIES: Record<string, string> = { '&amp;': '&', '&lt;': '<', '&gt;': '>', '&quot;': '"', '&apos;': "'" };

function xmlText(body: string, tag: string): string | null {
  const match = new RegExp(`<${tag}>([\\s\\S]*?)</${tag}>`).exec(body);
  if (!match) return null;
  return match[1].trim().replace(/&(?:amp|lt|gt|quot|apos);/g, (entity) => XML_ENTITIES[entity]);
}

/** Reads the `<url>` entries of the sitemap the web app publishes. An unexpected document is an error, never an empty list. */
export function parseSitemapEntries(xml: string): SitemapEntry[] {
  if (!/<urlset[\s>]/.test(xml)) throw new Error('Sitemap response is not a <urlset> document');
  const entries: SitemapEntry[] = [];
  for (const [, body] of xml.matchAll(/<url>([\s\S]*?)<\/url>/g)) {
    const loc = xmlText(body, 'loc');
    if (loc) entries.push({ loc, lastmod: xmlText(body, 'lastmod') });
  }
  if (entries.length === 0) throw new Error('Sitemap response has no <url> entries');
  return entries;
}

/**
 * The addresses to announce: sitemap entries (so exactly the public ones) whose `lastmod` falls in
 * `(since, until]`. An entry without a usable `lastmod` is never sent; nothing is guessed.
 */
export function selectChangedUrls(
  entries: readonly SitemapEntry[],
  window: { host: string; since: Date; until: Date },
): string[] {
  const urls = new Set<string>();
  for (const { loc, lastmod } of entries) {
    if (!lastmod) continue;
    const changedAt = Date.parse(lastmod);
    if (Number.isNaN(changedAt) || changedAt <= window.since.getTime() || changedAt > window.until.getTime()) continue;
    let url: URL;
    try {
      url = new URL(loc);
    } catch {
      continue;
    }
    if (url.protocol === 'https:' && url.hostname === window.host) urls.add(loc);
  }
  return [...urls];
}

export function buildIndexNowBody(config: Extract<IndexNowConfig, { status: 'enabled' }>, urlList: readonly string[]) {
  return { host: config.host, key: config.key, keyLocation: config.keyLocation, urlList };
}

type IndexNowSubmitOptions = {
  env?: NodeJS.ProcessEnv;
  slackWebhookUrl?: string;
  fetchFn?: typeof fetch;
  now?: () => Date;
};

/**
 * Once a day, tells IndexNow (Bing and other participating engines) which public pages changed in the last
 * 24 hours. The pages come from the published sitemap's `lastmod`, so the public/private decision is the
 * sitemap's own — it is not re-derived here. Self-rescheduling like the other worker scans.
 *
 * The network work runs after the claim commits: reading the sitemap can outlast the worker's transaction limit.
 * A failure is logged and alerted once; the next day's run is the retry and covers its own window.
 */
export class IndexNowSubmitService {
  private readonly logger = new Logger(IndexNowSubmitService.name);
  private readonly env: NodeJS.ProcessEnv;
  private readonly slackWebhookUrl: string | undefined;
  private readonly fetchFn: typeof fetch;
  private readonly now: () => Date;

  constructor(private readonly prisma: PrismaService, options: IndexNowSubmitOptions = {}) {
    this.env = options.env ?? process.env;
    this.slackWebhookUrl = options.slackWebhookUrl?.trim() || undefined;
    this.fetchFn = options.fetchFn ?? fetch;
    this.now = options.now ?? (() => new Date());
  }

  /** The next slot is committed in its own transaction first, so a failing run cannot break the chain. */
  readonly scanHandler: GameOperationHandler = async (claim: GameOperationClaim) => {
    const now = this.now();
    await this.prisma.$transaction((scheduleTx) => scheduleNextIndexNowScan(scheduleTx, now));
    const config = resolveIndexNowConfig(this.env);
    if (config.status === 'disabled') {
      this.logger.log(`IndexNow submission skipped: ${config.reason}`);
      return;
    }
    if (config.status === 'misconfigured') {
      this.logger.warn(`IndexNow submission is off: ${config.reason}`);
      return;
    }
    const effect = () => this.submitChangedUrls(config, now);
    if (claim.afterCommit) claim.afterCommit.push(effect);
    else await effect();
  };

  private async submitChangedUrls(config: Extract<IndexNowConfig, { status: 'enabled' }>, now: Date): Promise<void> {
    try {
      const entries = parseSitemapEntries(await this.readSitemap(config.sitemapUrl));
      const urls = selectChangedUrls(entries, { host: config.host, since: new Date(now.getTime() - DAY_MS), until: now });
      for (let start = 0; start < urls.length; start += INDEXNOW_MAX_URLS_PER_REQUEST) {
        await this.submit(buildIndexNowBody(config, urls.slice(start, start + INDEXNOW_MAX_URLS_PER_REQUEST)));
      }
      this.logger.log(`IndexNow: submitted ${urls.length} changed URLs out of ${entries.length} sitemap entries`);
    } catch (error) {
      const reason = error instanceof Error ? error.message : String(error);
      this.logger.error(`IndexNow submission failed; the next daily run is the retry: ${reason}`);
      await this.alertFailure(reason);
    }
  }

  private async readSitemap(sitemapUrl: string): Promise<string> {
    const response = await this.fetchFn(sitemapUrl, {
      headers: { 'user-agent': 'teameet-indexnow/1.0' },
      signal: AbortSignal.timeout(SITEMAP_TIMEOUT_MS),
    });
    if (!response.ok) throw new Error(`Sitemap request failed (${response.status})`);
    return response.text();
  }

  private async submit(body: ReturnType<typeof buildIndexNowBody>): Promise<void> {
    const response = await this.fetchFn(INDEXNOW_ENDPOINT, {
      method: 'POST',
      headers: { 'content-type': 'application/json; charset=utf-8' },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(SUBMIT_TIMEOUT_MS),
    });
    // 200: accepted. 202: accepted, key validation still pending.
    if (response.status !== 200 && response.status !== 202) {
      const detail = (await response.text()).trim().slice(0, 300);
      throw new Error(`IndexNow responded ${response.status}${detail ? `: ${detail}` : ''}`);
    }
  }

  private async alertFailure(reason: string): Promise<void> {
    if (!this.slackWebhookUrl) return;
    const title = '[검색] IndexNow 전송 실패';
    try {
      await postSlackWebhook({
        webhookUrl: this.slackWebhookUrl,
        label: 'indexnow',
        fetchFn: this.fetchFn,
        body: {
          text: `${title}\n${reason}`,
          blocks: [
            { type: 'header', text: { type: 'plain_text', text: title, emoji: true } },
            { type: 'section', text: { type: 'mrkdwn', text: escapeSlackText(reason) } },
            {
              type: 'section',
              text: { type: 'mrkdwn', text: '바뀐 주소를 검색엔진에 알리지 못했어요. 내일 같은 시각에 다시 시도해요. 키 파일(`/<키>.txt`)이 열리는지도 확인해 주세요.' },
            },
          ],
        },
      });
    } catch (alertError) {
      this.logger.error(`IndexNow failure alert could not be delivered: ${alertError instanceof Error ? alertError.message : String(alertError)}`);
    }
  }
}

/** Same slot key means one row, so worker restarts and replicas never multiply the chain. */
export async function scheduleNextIndexNowScan(tx: Prisma.TransactionClient, now: Date): Promise<void> {
  const latestSlot = Math.floor((now.getTime() - SCAN_SLOT_OFFSET_MS) / DAY_MS) * DAY_MS + SCAN_SLOT_OFFSET_MS;
  const nextSlot = new Date(latestSlot + DAY_MS);
  await tx.v1OutboxEvent.createMany({
    data: [
      {
        businessKey: `indexnow-submit-scan:${nextSlot.toISOString()}`,
        aggregateType: 'SEO',
        aggregateId: 'indexnow-submit-scan',
        type: INDEXNOW_SUBMIT_SCAN_TYPE,
        payload: { scheduledFor: nextSlot.toISOString() },
        availableAt: nextSlot,
      },
    ],
    skipDuplicates: true,
  });
}
