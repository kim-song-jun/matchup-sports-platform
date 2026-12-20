import { EventEmitter } from 'node:events';
import { generateKeyPairSync } from 'node:crypto';
import { connect, constants } from 'node:http2';
import { ApnsPushService } from './apns-push.service';
import type { PinoLogger } from 'nestjs-pino';
import type { PushDeviceService } from './push-device.service';
import { PUSH_REQUEST_TIMEOUT_MS, type PushTarget } from './native-push.types';

jest.mock('node:http2', () => {
  const actual = jest.requireActual('node:http2');
  return { ...actual, connect: jest.fn() };
});

/** One APNs response, replayed through the event shape node's http2 client uses. */
interface Scripted {
  status: number;
  body?: string;
  /** The gateway never answers; only the request timeout ends it. */
  hang?: boolean;
}

/**
 * A stand-in for the HTTP/2 session, recording the headers it was asked to send.
 *
 * The request shape matters more than it looks: `apns-topic` addresses the app,
 * `apns-collapse-id` is what stops a second copy of the same notification stacking, and the
 * path carries the device token. Apple answers a wrong one with a bare 4xx and a reason
 * string, never an exception.
 */
class FakeSession extends EventEmitter {
  closed = false;
  destroyed = false;
  readonly sent: Record<string, unknown>[] = [];
  readonly bodies: string[] = [];
  readonly cancelled: number[] = [];
  /** One queue for every request, or one per device token (devices of a send go concurrently, so order across devices is not fixed). */
  private readonly script: Scripted[] | Record<string, Scripted[]>;

  constructor(script: Scripted[] | Record<string, Scripted[]>) {
    super();
    this.script = Array.isArray(script)
      ? [...script]
      : Object.fromEntries(Object.entries(script).map(([token, answers]) => [token, [...answers]]));
  }

  request(headers: Record<string, unknown>) {
    this.sent.push(headers);
    const token = String(headers[':path']).replace('/3/device/', '');
    const queue = Array.isArray(this.script) ? this.script : this.script[token] ?? [];
    const scripted = queue.shift() ?? { status: 200 };
    const stream = new EventEmitter() as EventEmitter & {
      setEncoding(encoding: string): void;
      close(code: number): void;
      end(body: string): void;
    };
    stream.setEncoding = () => {};
    stream.close = (code) => {
      this.cancelled.push(code);
    };
    stream.end = (body: string) => {
      this.bodies.push(body);
      if (scripted.hang) return;
      setImmediate(() => {
        stream.emit('response', { ':status': scripted.status });
        if (scripted.body) stream.emit('data', scripted.body);
        stream.emit('end');
      });
    };
    return stream;
  }

  close() {
    this.closed = true;
  }
}

describe('ApnsPushService', () => {
  const { privateKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' });
  const pem = privateKey.export({ type: 'pkcs8', format: 'pem' }).toString();
  const logger = { warn: jest.fn(), error: jest.fn() };
  const pushDevices = {
    recordSuccessfulDeliveries: jest.fn().mockResolvedValue(undefined),
    revokeTokens: jest.fn().mockResolvedValue(undefined),
    recordTransientFailures: jest.fn().mockResolvedValue(undefined),
  };
  // The same two stubs, named as what the constructor takes. Asserting to the real types
  // once — rather than `as never` at each call site — means a changed signature fails to
  // compile here instead of being silently accepted; `never` is assignable to anything.
  // The untyped originals stay in use for the `.mock` assertions below.
  const pushDeviceStub = pushDevices as unknown as PushDeviceService;
  const loggerStub = logger as unknown as PinoLogger;
  const originalEnv = { ...process.env };

  function configure(overrides: Record<string, string> = {}) {
    process.env.V1_PUSH_ENVIRONMENT = 'alpha';
    process.env.APNS_KEY_ID = 'ABC1234DEF';
    process.env.APNS_TEAM_ID = 'TEAM123456';
    process.env.APNS_BUNDLE_ID = 'kr.co.teameet.alpha';
    process.env.APNS_PRIVATE_KEY = pem;
    Object.assign(process.env, overrides);
  }

  let nowMs = 1_700_000_000_000;

  function build(script: Scripted[] | Record<string, Scripted[]> = []) {
    const session = new FakeSession(script);
    (connect as jest.Mock).mockReturnValue(session);
    const service = new ApnsPushService(pushDeviceStub, loggerStub, () => nowMs);
    service.onModuleInit();
    return { service, session };
  }

  const iosDevice = (id: string, token: string) =>
    ({ id, token, platform: 'ios' }) as PushTarget;

  beforeEach(() => {
    jest.clearAllMocks();
    nowMs = 1_700_000_000_000;
    process.env = { ...originalEnv };
    for (const key of ['APNS_KEY_ID', 'APNS_TEAM_ID', 'APNS_BUNDLE_ID', 'APNS_PRIVATE_KEY']) {
      delete process.env[key];
    }
  });

  afterAll(() => {
    process.env = originalEnv;
  });

  // MARK: - Configuration

  it('stays disabled, not broken, when no credentials are present', async () => {
    process.env.V1_PUSH_ENVIRONMENT = 'alpha';
    const service = new ApnsPushService(pushDeviceStub, loggerStub);
    service.onModuleInit();

    await expect(service.send([iosDevice('d1', 'token')], { notificationId: 'n', title: 't' }))
      .resolves.toEqual({ devices: 0, delivered: 0, failed: 0, disabled: true });
    expect(connect).not.toHaveBeenCalled();
  });

  it('fails startup when credentials are only partially configured', () => {
    process.env.V1_PUSH_ENVIRONMENT = 'alpha';
    process.env.APNS_KEY_ID = 'ABC1234DEF';
    const service = new ApnsPushService(pushDeviceStub, loggerStub);
    expect(() => service.onModuleInit()).toThrow('partially configured');
  });

  /**
   * Fail-closed, and loudly. A deployment that supplies the APNs key but forgets
   * V1_PUSH_ENVIRONMENT cannot be allowed to start: there would be no way to tell the
   * sandbox gateway from the production one, and the wrong choice delivers nothing while
   * looking healthy. Nest propagates a throw from onModuleInit, so this stops the boot.
   */
  it('fails startup when credentials are present but the push environment is not set', () => {
    configure();
    delete process.env.V1_PUSH_ENVIRONMENT;
    const service = new ApnsPushService(pushDeviceStub, loggerStub);
    expect(() => service.onModuleInit()).toThrow('앱 푸시 환경이 설정되지 않았어요');
  });

  /**
   * Environment isolation, the same guarantee the Firebase adapter makes about its project.
   * The bundle id decides which app a notification is addressed to, so a production build
   * carrying the alpha bundle would deliver alpha notifications to production users.
   */
  it('fails startup when the bundle id belongs to the other environment', () => {
    configure({ V1_PUSH_ENVIRONMENT: 'production', APNS_BUNDLE_ID: 'kr.co.teameet.alpha' });
    expect(() => new ApnsPushService(pushDeviceStub, loggerStub).onModuleInit())
      .toThrow('does not match V1_PUSH_ENVIRONMENT');

    configure({ V1_PUSH_ENVIRONMENT: 'alpha', APNS_BUNDLE_ID: 'kr.co.teameet' });
    expect(() => new ApnsPushService(pushDeviceStub, loggerStub).onModuleInit())
      .toThrow('does not match V1_PUSH_ENVIRONMENT');
  });

  /** An alpha token must never be handed to Apple's production gateway, or the reverse. */
  it('talks to the gateway that belongs to its environment', async () => {
    configure();
    const alpha = build([{ status: 200 }]);
    await alpha.service.send([iosDevice('d1', 'token')], { notificationId: 'n', title: 't' });
    expect(connect).toHaveBeenCalledWith(`https://${ApnsPushService.SANDBOX_HOST}`);

    jest.clearAllMocks();
    configure({ V1_PUSH_ENVIRONMENT: 'production', APNS_BUNDLE_ID: 'kr.co.teameet' });
    const production = build([{ status: 200 }]);
    await production.service.send([iosDevice('d1', 'token')], { notificationId: 'n', title: 't' });
    expect(connect).toHaveBeenCalledWith(`https://${ApnsPushService.PRODUCTION_HOST}`);
  });

  // MARK: - Request shape

  it('addresses the device, the app and the notification', async () => {
    configure();
    const { service, session } = build([{ status: 200 }]);

    await service.send([iosDevice('d1', 'device-token-abc')], {
      notificationId: 'notification-1',
      title: '문의 답변이 등록되었습니다',
      body: '문의 내용을 확인해 주세요.',
      route: '/my/inquiries/inquiry-1',
    });

    const [headers] = session.sent;
    expect(headers[':method']).toBe('POST');
    expect(headers[':path']).toBe('/3/device/device-token-abc');
    expect(headers['apns-topic']).toBe('kr.co.teameet.alpha');
    expect(headers['apns-push-type']).toBe('alert');
    expect(headers['apns-priority']).toBe('10');
    // Replaces an earlier copy of the same notification instead of stacking a second one.
    expect(headers['apns-collapse-id']).toBe('notification-1');
    expect(String(headers.authorization)).toMatch(/^bearer eyJ/);

    const body = JSON.parse(session.bodies[0]) as Record<string, unknown>;
    expect(body.aps).toEqual({
      alert: { title: '문의 답변이 등록되었습니다', body: '문의 내용을 확인해 주세요.' },
      sound: 'default',
    });
    // The tap handler reads these two; they must survive as top-level custom keys.
    expect(body.notificationId).toBe('notification-1');
    expect(body.route).toBe('/my/inquiries/inquiry-1');
  });

  it('defaults a missing route to the notification list', async () => {
    configure();
    const { service, session } = build([{ status: 200 }]);
    await service.send([iosDevice('d1', 't')], { notificationId: 'n', title: 't' });
    expect((JSON.parse(session.bodies[0]) as { route: string }).route).toBe('/notifications');
  });

  // MARK: - Failure classification

  it('revokes a token Apple says is gone and keeps a transient failure registered', async () => {
    configure();
    const { service } = build({
      'token-1': [{ status: 410, body: JSON.stringify({ reason: 'Unregistered' }) }],
      // Twice, because `BadDeviceToken` costs a second request: the service asks the other
      // gateway before believing a token is dead. Rejected at both gateways is what makes `bad`
      // permanent — apns-gateway-selfheal.spec.ts covers the case where the other gateway accepts.
      'token-2': [
        { status: 400, body: JSON.stringify({ reason: 'BadDeviceToken' }) },
        { status: 400, body: JSON.stringify({ reason: 'BadDeviceToken' }) },
      ],
      'token-3': [{ status: 503, body: JSON.stringify({ reason: 'ServiceUnavailable' }) }],
      'token-4': [{ status: 429, body: JSON.stringify({ reason: 'TooManyRequests' }) }],
      'token-5': [{ status: 200 }],
    });

    const summary = await service.send(
      [
        iosDevice('gone', 'token-1'),
        iosDevice('bad', 'token-2'),
        iosDevice('unavailable', 'token-3'),
        iosDevice('throttled', 'token-4'),
        iosDevice('ok', 'token-5'),
      ],
      { notificationId: 'n', title: 't' },
    );

    expect(summary).toEqual({ devices: 5, delivered: 1, failed: 4, disabled: false });
    // Permanent: the device will never receive again, so stop addressing it.
    expect(pushDevices.revokeTokens).toHaveBeenCalledWith(['gone', 'bad']);
    // Transient: Apple is busy, not the device. Revoking here would lose a live subscriber.
    expect(pushDevices.recordTransientFailures).toHaveBeenCalledWith(['unavailable', 'throttled']);
    expect(pushDevices.recordSuccessfulDeliveries).toHaveBeenCalledWith(['ok']);
  });

  it('never writes a device token into the log', async () => {
    configure();
    const secret = 'sensitive-apns-device-token';
    const { service } = build([{ status: 503, body: JSON.stringify({ reason: 'ServiceUnavailable' }) }]);
    await service.send([iosDevice('d1', secret)], { notificationId: 'n', title: 't' });
    expect(JSON.stringify(logger.warn.mock.calls)).not.toContain(secret);
  });

  /**
   * A rejected provider token is our credential's problem, not the device's — retrying the
   * same request with a fresh token is the correct recovery, and doing it more than once
   * would trade one rejection for a rate-limit ban.
   */
  it('re-signs once when Apple rejects a token old enough to re-issue', async () => {
    configure();
    const { service, session } = build([
      { status: 200 },
      { status: 403, body: JSON.stringify({ reason: 'ExpiredProviderToken' }) },
      { status: 200 },
    ]);

    // First send mints the token; time then moves past Apple's minimum re-issue interval so
    // the refresh is actually allowed.
    await service.send([iosDevice('warm', 'token')], { notificationId: 'warm', title: 't' });
    nowMs += 25 * 60_000;

    const summary = await service.send([iosDevice('d1', 'token')], { notificationId: 'n', title: 't' });

    expect(summary.delivered).toBe(1);
    // The warm-up request plus the rejected one plus the retry.
    expect(session.sent).toHaveLength(3);
  });

  it('devices rejected together for an expired provider token all retry with the one re-signed token', async () => {
    configure();
    const expired = { status: 403, body: JSON.stringify({ reason: 'ExpiredProviderToken' }) };
    const { service, session } = build({ warm: [{ status: 200 }], t1: [expired, { status: 200 }], t2: [expired, { status: 200 }] });
    await service.send([iosDevice('warm', 'warm')], { notificationId: 'warm', title: 't' });
    nowMs += 25 * 60_000;

    const summary = await service.send([iosDevice('d1', 't1'), iosDevice('d2', 't2')], { notificationId: 'n', title: 't' });

    expect(summary).toMatchObject({ delivered: 2, failed: 0 });
    const retries = session.sent.slice(3).map((headers) => headers.authorization);
    expect(retries).toHaveLength(2);
    expect(retries[0]).toBe(retries[1]);
    expect(retries[0]).not.toBe(session.sent[1].authorization);
  });

  it('does not retry a provider-token rejection when re-signing is still rate limited', async () => {
    configure();
    // Two 403s: the first triggers a refresh that the token object refuses (too soon after
    // the initial signing), so no second request is made.
    const { service, session } = build([
      { status: 403, body: JSON.stringify({ reason: 'InvalidProviderToken' }) },
    ]);

    const summary = await service.send([iosDevice('d1', 'token')], { notificationId: 'n', title: 't' });

    expect(summary.failed).toBe(1);
    expect(session.sent).toHaveLength(1);
    expect(pushDevices.recordTransientFailures).toHaveBeenCalledWith(['d1']);
  });

  it('treats a connection error as transient rather than losing the device', async () => {
    configure();
    const service = new ApnsPushService(pushDeviceStub, loggerStub);
    (connect as jest.Mock).mockReturnValue({
      closed: false,
      destroyed: false,
      on: jest.fn(),
      close: jest.fn(),
      request: () => {
        throw new Error('socket hang up');
      },
    });
    service.onModuleInit();

    const summary = await service.send([iosDevice('d1', 'token')], { notificationId: 'n', title: 't' });
    expect(summary).toEqual({ devices: 1, delivered: 0, failed: 1, disabled: false });
    expect(pushDevices.revokeTokens).toHaveBeenCalledWith([]);
    expect(pushDevices.recordTransientFailures).toHaveBeenCalledWith(['d1']);
  });

  it('gives up on a request the gateway (or the connection) never answers, cancels it, and counts the device as a transient failure', async () => {
    configure();
    const { service, session } = build([{ status: 0, hang: true }]);
    jest.useFakeTimers({ doNotFake: ['setImmediate', 'nextTick'] });
    try {
      let settled = false;
      const sending = service.send([iosDevice('d1', 'token')], { notificationId: 'n', title: 't' }).finally(() => { settled = true; });
      await jest.advanceTimersByTimeAsync(PUSH_REQUEST_TIMEOUT_MS - 1);
      expect(settled).toBe(false);
      await jest.advanceTimersByTimeAsync(1);

      await expect(sending).resolves.toEqual({ devices: 1, delivered: 0, failed: 1, disabled: false });
      expect(session.cancelled).toEqual([constants.NGHTTP2_CANCEL]);
      expect(pushDevices.recordTransientFailures).toHaveBeenCalledWith(['d1']);
    } finally {
      jest.useRealTimers();
    }
  });

  it('sends to a user\'s devices concurrently: four unresponsive devices take one timeout, not four', async () => {
    configure();
    const hang = { status: 0, hang: true };
    const { service, session } = build([hang, hang, hang, hang]);
    jest.useFakeTimers({ doNotFake: ['setImmediate', 'nextTick'] });
    try {
      let settled = false;
      const devices = ['d1', 'd2', 'd3', 'd4'].map((id) => iosDevice(id, `token-${id}`));
      const sending = service.send(devices, { notificationId: 'n', title: 't' }).finally(() => { settled = true; });
      await jest.advanceTimersByTimeAsync(PUSH_REQUEST_TIMEOUT_MS);

      expect(settled).toBe(true);
      await expect(sending).resolves.toEqual({ devices: 4, delivered: 0, failed: 4, disabled: false });
      expect(session.sent).toHaveLength(4);
      expect(pushDevices.recordTransientFailures).toHaveBeenCalledWith(['d1', 'd2', 'd3', 'd4']);
    } finally {
      jest.useRealTimers();
    }
  });

  it('starts no request once the caller aborted, and leaves the devices\' registration alone', async () => {
    configure();
    const { service, session } = build();
    const abort = new AbortController();
    abort.abort();

    await expect(service.send([iosDevice('d1', 'token')], { notificationId: 'n', title: 't' }, abort.signal))
      .resolves.toEqual({ devices: 1, delivered: 0, failed: 1, disabled: false });
    expect(session.sent).toEqual([]);
    expect(pushDevices.recordTransientFailures).toHaveBeenCalledWith([]);
  });

  it('cancels a request in flight on abort; a device Apple already answered still counts as delivered', async () => {
    configure();
    const { service, session } = build({ t1: [{ status: 200 }], t2: [{ status: 0, hang: true }] });
    const abort = new AbortController();

    const sending = service.send([iosDevice('ok', 't1'), iosDevice('slow', 't2')], { notificationId: 'n', title: 't' }, abort.signal);
    await new Promise(setImmediate);
    await new Promise(setImmediate);
    abort.abort();

    // Cancelled now, not at the request timeout.
    const promptly = new Promise((resolve) => { setTimeout(() => resolve('still waiting'), 1_000).unref(); });
    await expect(Promise.race([sending, promptly])).resolves.toEqual({ devices: 2, delivered: 1, failed: 1, disabled: false });
    expect(session.cancelled).toEqual([constants.NGHTTP2_CANCEL]);
    expect(pushDevices.recordSuccessfulDeliveries).toHaveBeenCalledWith(['ok']);
    expect(pushDevices.recordTransientFailures).toHaveBeenCalledWith([]);
  });

  it('sorts each concurrently sent device into its own result bucket', async () => {
    configure();
    const { service } = build({
      t1: [{ status: 200 }],
      t2: [{ status: 410, body: JSON.stringify({ reason: 'Unregistered' }) }],
      t3: [{ status: 429, body: JSON.stringify({ reason: 'TooManyRequests' }) }],
    });

    const summary = await service.send([iosDevice('ok', 't1'), iosDevice('gone', 't2'), iosDevice('busy', 't3')], { notificationId: 'n', title: 't' });

    expect(summary).toEqual({ devices: 3, delivered: 1, failed: 2, disabled: false });
    expect(pushDevices.recordSuccessfulDeliveries).toHaveBeenCalledWith(['ok']);
    expect(pushDevices.revokeTokens).toHaveBeenCalledWith(['gone']);
    expect(pushDevices.recordTransientFailures).toHaveBeenCalledWith(['busy']);
  });

  // MARK: - Connection reuse

  /**
   * APNs has no multicast endpoint, so every device is its own request. Opening a
   * connection per request would throw away the one thing HTTP/2 is here for.
   */
  it('reuses a single connection across devices and across pushes', async () => {
    configure();
    const { service } = build([{ status: 200 }, { status: 200 }, { status: 200 }]);

    await service.send([iosDevice('d1', 't1'), iosDevice('d2', 't2')], {
      notificationId: 'n-1',
      title: 't',
    });
    await service.send([iosDevice('d3', 't3')], { notificationId: 'n-2', title: 't' });

    expect(connect).toHaveBeenCalledTimes(1);
  });

  it('opens a new connection after the old one closed', async () => {
    configure();
    const { service, session } = build([{ status: 200 }, { status: 200 }]);

    await service.send([iosDevice('d1', 't1')], { notificationId: 'n-1', title: 't' });
    session.closed = true;
    (connect as jest.Mock).mockReturnValue(new FakeSession([{ status: 200 }]));
    await service.send([iosDevice('d2', 't2')], { notificationId: 'n-2', title: 't' });

    expect(connect).toHaveBeenCalledTimes(2);
  });

  describe('Live Activity', () => {
    const state = { state: 'LIVE', score: { mine: 1, opponent: 0 } };

    it('addresses the activity topic with the liveactivity push type and no collapse id', async () => {
      configure();
      const { service, session } = build([{ status: 200 }]);

      const outcome = await service.sendLiveActivity('abc123', { event: 'update', contentState: state });

      expect(outcome).toBe('delivered');
      expect(session.sent[0]).toMatchObject({
        ':path': '/3/device/abc123',
        'apns-topic': 'kr.co.teameet.alpha.push-type.liveactivity',
        'apns-push-type': 'liveactivity',
      });
      expect(session.sent[0]).not.toHaveProperty('apns-collapse-id');
      expect(JSON.parse(session.bodies[0]!)).toEqual({
        aps: { timestamp: nowMs / 1000, event: 'update', 'content-state': state },
      });
    });

    it('sends the dismissal date, in seconds, only when the activity ends', async () => {
      configure();
      const { service, session } = build([{ status: 200 }]);

      await service.sendLiveActivity('abc123', { event: 'end', contentState: state, dismissalDate: 1_700_000_900 });

      expect(JSON.parse(session.bodies[0]!).aps).toMatchObject({ event: 'end', 'dismissal-date': 1_700_000_900 });
    });

    it('reports a token rejected at both gateways as permanent, so the caller can drop it', async () => {
      configure();
      const bad = JSON.stringify({ reason: 'BadDeviceToken' });
      const { service } = build([{ status: 400, body: bad }, { status: 400, body: bad }]);

      expect(await service.sendLiveActivity('abc123', { event: 'update', contentState: state })).toBe('permanent');
    });

    it('does nothing without credentials', async () => {
      const { service } = build();
      expect(await service.sendLiveActivity('abc123', { event: 'update', contentState: state })).toBe('disabled');
    });
  });

  it('serves ios and nothing else', () => {
    configure();
    const { service } = build();
    expect(service.platform).toBe('ios');
  });
});
