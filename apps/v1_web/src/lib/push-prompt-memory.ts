/**
 * The Android app's notification ask, remembered on this phone only. Counts and intervals follow the iOS shell's
 * `PushPromptPolicy`, except that the third "나중에" is the last one.
 */

const STORAGE_KEY = 'teameet:v1:push-prompt';
const DAY_MS = 24 * 60 * 60 * 1000;
export const PUSH_PROMPT_MAX_DEFERRALS = 3;
/** Wait after the 1st and after the 2nd "나중에". */
const BACKOFF_DAYS = [1, 3];
const REFUSAL_REST_DAYS = 1;

export interface PushPromptState {
  deferrals: number;
  /** Last "나중에". */
  lastDeferredAt: number | null;
  /** Last refusal of the permission dialog elsewhere in the app. Rests one day, whatever the number of "나중에". */
  refusedAt: number | null;
  /**
   * 알림 받기·설정 열기 was pressed, or push was seen on. The member is never asked again, and this is kept even when
   * registration did not finish: the phone is then registered silently once the permission is there.
   */
  accepted: boolean;
  /** Switched off in 마이 → 알림 설정. Outranks everything else. */
  turnedOff: boolean;
  guideShown: boolean;
}

export type PushPromptDecision = 'ask' | 'guide' | 'silent-register' | 'none';

const INITIAL_STATE: PushPromptState = {
  deferrals: 0,
  lastDeferredAt: null,
  refusedAt: null,
  accepted: false,
  turnedOff: false,
  guideShown: false,
};

function parseState(raw: string | null): PushPromptState {
  if (!raw) return INITIAL_STATE;
  try {
    const value = JSON.parse(raw) as Partial<PushPromptState>;
    return { ...INITIAL_STATE, ...value };
  } catch (error) {
    console.warn('알림 안내 기록이 깨져 있어 새로 시작해요.', error);
    return INITIAL_STATE;
  }
}

/** `null` when the phone cannot keep a record — asking then could repeat forever, so nothing is asked. */
export function readPushPromptState(): PushPromptState | null {
  try {
    const state = parseState(window.localStorage.getItem(STORAGE_KEY));
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
    return state;
  } catch (error) {
    console.warn('알림 안내 기록을 쓸 수 없어요.', error);
    return null;
  }
}

function updatePushPromptState(patch: (state: PushPromptState) => Partial<PushPromptState>): void {
  const state = readPushPromptState();
  if (!state) return;
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify({ ...state, ...patch(state) }));
  } catch (error) {
    console.warn('알림 안내 기록을 저장하지 못했어요.', error);
  }
}

/** The member switched push on. Never call it for push that was merely seen on: a late answer would erase `turnedOff`. */
export const rememberPushOn = () => updatePushPromptState(() => ({ accepted: true, turnedOff: false }));
export const rememberPushAccepted = () => updatePushPromptState(() => ({ accepted: true }));
export const rememberPushTurnedOff = () => updatePushPromptState(() => ({ turnedOff: true }));
export const rememberPushRefused = (now = Date.now()) => updatePushPromptState(() => ({ refusedAt: now }));
export const rememberPushGuideShown = () => updatePushPromptState(() => ({ guideShown: true }));
export const rememberPushDeferred = (now = Date.now()) =>
  updatePushPromptState((state) => ({ deferrals: state.deferrals + 1, lastDeferredAt: now }));

export function decidePushPrompt({ permission, subscribed, state, now }: {
  permission: NotificationPermission;
  subscribed: boolean;
  state: PushPromptState | null;
  now: number;
}): PushPromptDecision {
  if (subscribed || !state || state.turnedOff) return 'none';
  // With the permission already granted, registering shows no system dialog.
  if (state.accepted) return permission === 'granted' ? 'silent-register' : 'none';
  if (state.deferrals >= PUSH_PROMPT_MAX_DEFERRALS) return 'none';
  const within = (since: number | null, days: number) => since !== null && now - since < days * DAY_MS;
  if (within(state.lastDeferredAt, BACKOFF_DAYS[Math.max(state.deferrals - 1, 0)])) return 'none';
  if (within(state.refusedAt, REFUSAL_REST_DAYS)) return 'none';
  if (permission !== 'denied') return 'ask';
  return state.guideShown ? 'none' : 'guide';
}
