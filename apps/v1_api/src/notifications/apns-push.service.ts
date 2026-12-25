import { Injectable, Optional, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { V1ApnsEnvironment, V1PushPlatform } from '@prisma/client';
import { connect, constants, ClientHttp2Session } from 'node:http2';
import { InjectPinoLogger, PinoLogger } from 'nestjs-pino';
import { ApnsProviderToken } from './apns-provider-token';
import { NativePushAdapter, NativePushPayload, NativeDeliverySummary, PUSH_REQUEST_TIMEOUT_MS, PushTarget } from './native-push.types';
import { PushDeviceService } from './push-device.service';
import { resolvePushEnvironment } from './push-environment';

/**
 * Sends notifications to Apple devices, talking to APNs directly rather than through a relay.
 *
 * Chosen over routing iOS through Firebase (2026-08-29, user decision) because FCM's one
 * structural advantage here — multicast — never applies: delivery is scoped to a single
 * user's own devices, so a batch is one to three tokens. Meanwhile the APNs auth key is
 * required either way, since Firebase would only be relaying to the same service.
 *
 * What Firebase Admin used to do for us and this file now owns: signing and refreshing the
 * provider token, holding the HTTP/2 connection, issuing one request per device, and
 * turning Apple's status codes into the permanent/transient buckets the device store
 * already understands.
 */
/** Devices of one send in flight at once over the shared connection (same group size as the FCM adapter). */
const APNS_HTTP_CONCURRENCY = 50;

/** Thrown instead of starting (or finishing) a request once the caller's signal is aborted. */
class PushAbortedError extends Error {}

/** What one request to one gateway came back as. */
type AttemptResult =
  | { kind: 'delivered' }
  | { kind: 'rejected'; status: number; reason: string }
  | { kind: 'error' };

/**
 * What became of one device, and — when the device was wrong about its own gateway — the
 * one that actually answered.
 */
type DeliveryOutcome =
  | { result: 'delivered'; correctedEnvironment?: V1ApnsEnvironment }
  | { result: 'permanent' }
  | { result: 'transient' };

@Injectable()
export class ApnsPushService implements NativePushAdapter, OnModuleInit, OnModuleDestroy {
  readonly platform = V1PushPlatform.ios;

  /** Apple rejects a token older than an hour and a re-issue closer than twenty minutes. */
  private providerToken: ApnsProviderToken | null = null;
  /**
   * One connection per gateway, not one overall.
   *
   * A single deployment now talks to both: a TestFlight build of the alpha app is
   * production-signed while one installed from Xcode is not, so the same user's two devices
   * can need different hosts in the same send.
   */
  private readonly sessions = new Map<string, ClientHttp2Session>();
  /** Used only for a device that did not say which gateway issued its token. */
  private defaultHost: string | null = null;
  private bundleId: string | null = null;

  constructor(
    private readonly pushDevices: PushDeviceService,
    @InjectPinoLogger(ApnsPushService.name) private readonly logger: PinoLogger,
    /**
     * Injected so the provider token's lifetime can be exercised without waiting an hour.
     * The retry-after-403 path only fires once the token is older than Apple's minimum
     * re-issue interval, which is unreachable in a test with a real clock.
     *
     * `@Optional()` is load-bearing: Nest reads the constructor's parameter types, not its
     * default values, so without it the container looks for a provider of type `Function`,
     * finds none, and refuses to build the module. That failure surfaces as every
     * integration suite failing to create the app, not as anything about push.
     */
    @Optional() private readonly clock: () => number = () => Date.now(),
  ) {}

  static readonly SANDBOX_HOST = 'api.sandbox.push.apple.com';
  static readonly PRODUCTION_HOST = 'api.push.apple.com';

  /** Apple's own reasons. Kept as data so the classification is readable and testable. */
  static readonly PERMANENT_REASONS = new Set(['Unregistered', 'BadDeviceToken', 'DeviceTokenNotForTopic']);
  static readonly PROVIDER_TOKEN_REASONS = new Set(['ExpiredProviderToken', 'InvalidProviderToken']);

  onModuleInit(): void {
    const keyId = process.env.APNS_KEY_ID;
    const teamId = process.env.APNS_TEAM_ID;
    const bundleId = process.env.APNS_BUNDLE_ID;
    const privateKey = process.env.APNS_PRIVATE_KEY;
    const configured = [keyId, teamId, bundleId, privateKey].filter(Boolean).length;

    if (configured === 0) {
      this.logger.warn('APNs credentials not configured — iOS push disabled');
      return;
    }
    if (configured !== 4) {
      // Same shape as the Firebase guard: a half-configured deployment must not start and
      // pretend push works.
      throw new Error('APNs credentials are partially configured');
    }

    const environment = resolvePushEnvironment();
    // The bundle identifier decides which app the notification is addressed to, so a build
    // pointed at the wrong environment would deliver to the wrong app. Fail closed, exactly
    // as the Firebase adapter does for a mismatched project.
    const expectedBundleId = environment === 'alpha' ? 'kr.co.teameet.alpha' : 'kr.co.teameet';
    if (bundleId !== expectedBundleId) {
      throw new Error('APNS_BUNDLE_ID does not match V1_PUSH_ENVIRONMENT');
    }

    this.bundleId = bundleId!;
    // The fallback only. Which gateway a given device needs is a property of its token, and
    // the device reports it; this is what a registration that predates that reporting gets,
    // which is the behaviour it already had.
    this.defaultHost =
      environment === 'alpha' ? ApnsPushService.SANDBOX_HOST : ApnsPushService.PRODUCTION_HOST;
    this.providerToken = new ApnsProviderToken(privateKey!, keyId!, teamId!, this.clock);
  }

  onModuleDestroy(): void {
    for (const session of this.sessions.values()) session.close();
    this.sessions.clear();
  }

  get isConfigured(): boolean {
    return this.providerToken !== null && this.defaultHost !== null;
  }

  async send(devices: PushTarget[], payload: NativePushPayload, signal?: AbortSignal): Promise<NativeDeliverySummary> {
    if (!this.isConfigured) return { devices: 0, delivered: 0, failed: 0, disabled: true };
    if (devices.length === 0) return { devices: 0, delivered: 0, failed: 0, disabled: false };

    const successIds: string[] = [];
    const permanentFailureIds: string[] = [];
    const transientFailureIds: string[] = [];
    /** Devices whose token answered at a gateway other than the one they reported. */
    const correctedIds = new Map<V1ApnsEnvironment, string[]>();
    let abortedCount = 0;

    // APNs has no multicast endpoint, so each device is its own request — but they share one
    // HTTP/2 connection, which is the whole point of the protocol here. Devices in a group go
    // concurrently, so a user's send takes about one device's worst case (bounded by the request
    // timeout), not one per device.
    const outcomes: Array<DeliveryOutcome | { result: 'aborted' }> = [];
    for (let offset = 0; offset < devices.length; offset += APNS_HTTP_CONCURRENCY) {
      const group = devices.slice(offset, offset + APNS_HTTP_CONCURRENCY);
      const settled = await Promise.allSettled(group.map((device) => this.deliver(device, payload, signal)));
      settled.forEach((result, index) => {
        if (result.status === 'fulfilled') return outcomes.push(result.value);
        if (result.reason instanceof PushAbortedError) return outcomes.push({ result: 'aborted' });
        this.logger.warn({ deviceId: group[index]!.id, err: result.reason }, 'APNs delivery failed unexpectedly');
        return outcomes.push({ result: 'transient' });
      });
    }
    devices.forEach((device, index) => {
      const outcome = outcomes[index]!;
      switch (outcome.result) {
        case 'delivered':
          successIds.push(device.id);
          if (outcome.correctedEnvironment) {
            const ids = correctedIds.get(outcome.correctedEnvironment) ?? [];
            ids.push(device.id);
            correctedIds.set(outcome.correctedEnvironment, ids);
          }
          break;
        case 'permanent':
          permanentFailureIds.push(device.id);
          break;
        case 'transient':
          transientFailureIds.push(device.id);
          break;
        case 'aborted':
          abortedCount += 1;
          break;
      }
    });

    // Same three buckets, same writers the Firebase adapter already uses — the device store
    // never needed to know which service reported the failure.
    await Promise.all([
      this.pushDevices.recordSuccessfulDeliveries(successIds),
      this.pushDevices.revokeTokens(permanentFailureIds),
      this.pushDevices.recordTransientFailures(transientFailureIds),
      ...[...correctedIds].map(([environment, ids]) =>
        this.pushDevices.correctApnsEnvironment(ids, environment),
      ),
    ]).catch((err: unknown) => {
      this.logger.error(
        { permanentFailureCount: permanentFailureIds.length, transientFailureCount: transientFailureIds.length, err },
        'APNs device failure state update failed',
      );
    });

    return {
      devices: devices.length,
      delivered: successIds.length,
      failed: permanentFailureIds.length + transientFailureIds.length + abortedCount,
      disabled: false,
    };
  }

  /**
   * One Live Activity update or end to one activity push token.
   *
   * Reuses the whole delivery path — gateway fallback, provider-token retry and the
   * permanent/transient split — but not the device store: an activity token is not a registered
   * device, so the caller owns what happens to a dead one.
   */
  async sendLiveActivity(
    pushToken: string,
    liveActivity: NonNullable<NativePushPayload['liveActivity']>,
  ): Promise<'delivered' | 'permanent' | 'transient' | 'disabled'> {
    if (!this.isConfigured) return 'disabled';
    const outcome = await this.deliver(
      { id: 'live-activity', token: pushToken, platform: V1PushPlatform.ios, apnsEnvironment: null },
      { notificationId: 'live-activity', title: '', liveActivity },
    );
    return outcome.result;
  }

  /**
   * The gateway this device's token is valid at.
   *
   * A token only works at the gateway that issued it: send a sandbox token to the production
   * host and Apple answers `BadDeviceToken`, which this service classifies as permanent and
   * the device store then revokes. So getting this wrong does not merely fail a delivery, it
   * unregisters a working device.
   */
  hostFor(device: PushTarget): string {
    switch (device.apnsEnvironment) {
      case V1ApnsEnvironment.production:
        return ApnsPushService.PRODUCTION_HOST;
      case V1ApnsEnvironment.sandbox:
        return ApnsPushService.SANDBOX_HOST;
      default:
        return this.defaultHost!;
    }
  }

  /**
   * One notification to one device, including the two retries that are worth making.
   *
   * Returns the gateway that actually answered when it is not the one the device reported,
   * so the caller can write the correction back.
   */
  private async deliver(device: PushTarget, payload: NativePushPayload, signal?: AbortSignal): Promise<DeliveryOutcome> {
    const host = this.hostFor(device);
    const first = await this.attempt(device, payload, host, signal);
    if (first.kind === 'delivered') return { result: 'delivered' };
    if (first.kind === 'error') return { result: 'transient' };

    // `BadDeviceToken` is not taken at face value for an Apple device, because it has two
    // meanings that look identical: the token is dead, or it is alive at the *other*
    // gateway. Which gateway a build talks to is something only the build itself knows, and
    // it can be wrong — measured on TestFlight 0.1.3 (5), whose registrations reported
    // `sandbox` while the build was production-signed. Every notification then went to the
    // sandbox gateway, came back `BadDeviceToken`, and was written off as a dead device.
    //
    // So the other gateway is tried exactly once. A success there settles the ambiguity in a
    // way the reason code never could: the token is alive and the report was wrong. Only a
    // token rejected at *both* gateways is genuinely gone, which is also what makes it safe
    // to keep revoking on that path — the objection that this design could not tell a dead
    // token from a misrouted one is answered by asking both.
    if (first.reason === 'BadDeviceToken' && device.platform === V1PushPlatform.ios) {
      const otherHost =
        host === ApnsPushService.PRODUCTION_HOST
          ? ApnsPushService.SANDBOX_HOST
          : ApnsPushService.PRODUCTION_HOST;
      const second = await this.attempt(device, payload, otherHost, signal);
      if (second.kind === 'delivered') {
        const corrected =
          otherHost === ApnsPushService.PRODUCTION_HOST
            ? V1ApnsEnvironment.production
            : V1ApnsEnvironment.sandbox;
        this.logger.warn(
          { deviceId: device.id, reportedHost: host, deliveredHost: otherHost, corrected },
          'APNs device reported the wrong gateway; delivered at the other one and corrected it',
        );
        return { result: 'delivered', correctedEnvironment: corrected };
      }

      // The probe is the tiebreaker, so a probe that could not answer settles nothing. If the
      // other gateway was merely busy or unreachable, revoking on the first `BadDeviceToken`
      // would unregister a device that is very likely fine — the exact failure this whole
      // path exists to prevent, arrived at from the other side. Only a second *permanent*
      // rejection means the token is gone.
      const probeSettledIt =
        second.kind === 'rejected' && ApnsPushService.PERMANENT_REASONS.has(second.reason);
      if (!probeSettledIt) {
        this.logger.warn(
          {
            deviceId: device.id,
            reportedHost: host,
            probedHost: otherHost,
            probe: second.kind,
            // Carried through when the probe answered, because "it was rejected for reason X"
            // and "it never answered" send a postmortem to different places.
            probeStatus: second.kind === 'rejected' ? second.status : undefined,
            probeReason: second.kind === 'rejected' ? second.reason : undefined,
          },
          'APNs probe of the other gateway was inconclusive; keeping the device registered',
        );
        return { result: 'transient' };
      }
    }

    if (ApnsPushService.PERMANENT_REASONS.has(first.reason)) {
      // Logged, and that is the point. This branch used to return in silence, so a fleet of
      // devices failing on every notification produced no line anywhere — indistinguishable
      // from a server that never tried. Two days of "the phone is broken" came from that.
      this.logger.warn(
        { deviceId: device.id, host, status: first.status, reason: first.reason },
        'APNs permanently rejected a device; revoking its registration',
      );
      return { result: 'permanent' };
    }

    this.logger.warn(
      { deviceId: device.id, host, status: first.status, reason: first.reason },
      'APNs rejected a notification',
    );
    return { result: 'transient' };
  }

  /**
   * A single POST to one gateway, with the one provider-token re-sign Apple's rules allow.
   *
   * A rejected provider token is our problem, not the device's: re-sign and try once. The
   * token object refuses to re-issue inside Apple's minimum interval, so a retry storm
   * cannot turn one rejection into a rate-limit ban — which also means a token signed
   * moments ago is not retried at all. That is the right trade: a brand-new token being
   * rejected points at the key or team id, not at expiry.
   */
  private async attempt(
    device: PushTarget,
    payload: NativePushPayload,
    host: string,
    signal: AbortSignal | undefined,
    isProviderRetry = false,
  ): Promise<AttemptResult> {
    if (signal?.aborted) throw new PushAbortedError();
    try {
      const providerToken = this.providerToken!.current();
      const response = await this.request(host, device.token, payload, providerToken, signal);
      if (response.status === 200) return { kind: 'delivered' };

      const reason = this.reasonOf(response.body);
      if (!isProviderRetry && ApnsPushService.PROVIDER_TOKEN_REASONS.has(reason)) {
        // Concurrent devices share one token: if another device's rejection already re-signed it,
        // retry with that one instead of giving up because this refresh came too soon.
        const refreshed = this.providerToken!.refresh();
        if (refreshed.reissued || refreshed.token !== providerToken) return this.attempt(device, payload, host, signal, true);
      }
      return { kind: 'rejected', status: response.status, reason };
    } catch (err) {
      if (signal?.aborted) throw new PushAbortedError();
      this.logger.warn({ deviceId: device.id, host, err }, 'APNs request failed');
      return { kind: 'error' };
    }
  }

  private reasonOf(body: string): string {
    try {
      return (JSON.parse(body) as { reason?: string }).reason ?? '';
    } catch {
      return '';
    }
  }

  private request(
    host: string,
    deviceToken: string,
    payload: NativePushPayload,
    providerToken: string,
    signal?: AbortSignal,
  ): Promise<{ status: number; body: string }> {
    const session = this.openSession(host);
    const live = payload.liveActivity;
    const body = JSON.stringify(
      live
        ? {
            aps: {
              timestamp: Math.floor(this.clock() / 1000),
              event: live.event,
              'content-state': live.contentState,
              ...(live.dismissalDate === undefined ? {} : { 'dismissal-date': live.dismissalDate }),
            },
          }
        : {
            aps: { alert: { title: payload.title, body: payload.body }, sound: 'default' },
            notificationId: payload.notificationId,
            route: payload.route ?? '/notifications',
          },
    );

    return new Promise((resolve, reject) => {
      const request = session.request({
        [constants.HTTP2_HEADER_METHOD]: 'POST',
        [constants.HTTP2_HEADER_PATH]: `/3/device/${deviceToken}`,
        [constants.HTTP2_HEADER_AUTHORIZATION]: `bearer ${providerToken}`,
        // A Live Activity is addressed to a topic of its own and is never collapsed: every
        // score change must reach the card, not replace an earlier one that is still queued.
        'apns-topic': live ? `${this.bundleId!}.push-type.liveactivity` : this.bundleId!,
        'apns-push-type': live ? 'liveactivity' : 'alert',
        'apns-priority': '10',
        // Replaces an earlier notification about the same thing instead of stacking a
        // second copy — the counterpart of the Android notification tag.
        ...(live ? {} : { 'apns-collapse-id': payload.notificationId }),
      });

      let status = 0;
      let received = '';
      request.setEncoding('utf8');
      request.on('response', (headers) => {
        status = Number(headers[constants.HTTP2_HEADER_STATUS] ?? 0);
      });
      request.on('data', (chunk: string) => {
        received += chunk;
      });
      // A plain timer, not the stream's idle timeout: it also covers a connection that never finishes setting up.
      const cancel = (error: Error) => {
        settle();
        request.close(constants.NGHTTP2_CANCEL);
        reject(error);
      };
      const timer = setTimeout(() => cancel(new Error('APNs request timed out')), PUSH_REQUEST_TIMEOUT_MS);
      timer.unref();
      const onAbort = () => cancel(new PushAbortedError());
      signal?.addEventListener('abort', onAbort, { once: true });
      const settle = () => {
        clearTimeout(timer);
        signal?.removeEventListener('abort', onAbort);
      };
      request.on('end', () => {
        settle();
        resolve({ status, body: received });
      });
      request.on('error', (error: Error) => {
        settle();
        reject(error);
      });
      request.end(body);
    });
  }

  /** Reuses one connection per gateway across pushes; only a closed session is replaced. */
  private openSession(host: string): ClientHttp2Session {
    const existing = this.sessions.get(host);
    if (existing && !existing.closed && !existing.destroyed) return existing;
    const session = connect(`https://${host}`);
    session.on('error', (err) => {
      this.logger.warn({ host, err }, 'APNs connection error');
      if (this.sessions.get(host) === session) this.sessions.delete(host);
    });
    session.on('close', () => {
      if (this.sessions.get(host) === session) this.sessions.delete(host);
    });
    this.sessions.set(host, session);
    return session;
  }
}
