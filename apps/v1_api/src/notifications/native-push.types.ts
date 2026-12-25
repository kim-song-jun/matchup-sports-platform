import { V1ApnsEnvironment, V1PushPlatform } from '@prisma/client';

/** Upper bound for one push request to a provider, so a hung connection cannot hold a send (or its retry) open. */
export const PUSH_REQUEST_TIMEOUT_MS = 10_000;
/** A request that would have less than this left before the caller's deadline is not started. */
export const PUSH_REQUEST_MIN_TIMEOUT_MS = 1_000;

/** One registered device a notification can be addressed to. */
export interface PushTarget {
  id: string;
  token: string;
  platform: V1PushPlatform;
  /**
   * Which APNs gateway issued this token, when the device said so.
   *
   * Null for Android, which has no such axis, and for an iOS registration made before the
   * app reported it — those fall back to the server's own environment. Carried on the target
   * rather than read from configuration because a single deployment now legitimately serves
   * both: a TestFlight build of the alpha app is production-signed while a build installed
   * from Xcode is not.
   */
  apnsEnvironment?: V1ApnsEnvironment | null;
}

/** The notification content, identical for every platform. */
export interface NativePushPayload {
  notificationId: string;
  title: string;
  body?: string;
  route?: string;
  /** 알림 없이 앱에 데이터만 보낸다(안드로이드 위젯 새로고침). 있으면 `title`·`body` 는 쓰지 않는다. */
  dataOnly?: Record<string, string>;
  /** 아이폰 실시간 카드(Live Activity) 갱신·종료. 있으면 알림이 아니라 카드로 간다. `dismissalDate` 는 초 단위. */
  liveActivity?: { event: 'update' | 'end'; contentState: Record<string, unknown>; dismissalDate?: number };
}

export interface NativeDeliverySummary {
  devices: number;
  delivered: number;
  failed: number;
  /** True when the adapter has no credentials, so nothing was even attempted. */
  disabled: boolean;
  /**
   * Set when the user's devices could not be looked up or routed (not "no devices"): devices may exist that were never
   * tried, so a caller that retries must treat this as a failure.
   */
  errored?: true;
}

/**
 * What the dispatcher needs from a platform adapter.
 *
 * Device selection lives in the dispatcher rather than in each adapter so that a platform
 * with no adapter is visible there — a registered device nobody routes must be a loud
 * failure, not a silent zero.
 */
export interface NativePushAdapter {
  readonly platform: V1PushPlatform;
  /**
   * Whether this adapter has credentials. The dispatcher checks it before looking up
   * devices at all: with no adapter configured there is nothing to route to, and resolving
   * the push environment would then throw on a deployment that simply has push turned off.
   */
  readonly isConfigured: boolean;
  /**
   * `signal`: once aborted, no further provider request starts and requests in flight are cancelled; those devices
   * count as failed but their registration state is left alone (the device did nothing wrong).
   */
  send(devices: PushTarget[], payload: NativePushPayload, signal?: AbortSignal): Promise<NativeDeliverySummary>;
}
