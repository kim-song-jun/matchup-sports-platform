/**
 * KST 달력 계산의 **공통 규칙**. 리그 일정을 다루는 모듈들이 전부 이걸 쓴다.
 *
 * ## 왜 한 곳에 모으나
 * 같은 규칙을 두 벌 두면 한쪽만 고쳐져 갈린다 — 요일 전개(`league-fixture-dates.ts`)와
 * 달력 선택(`league-fixture-calendar.ts`)이 **서로 다른 날짜를 만들면**, 운영자가 달력에서
 * 본 날짜와 "요일로 채우기" 가 넣은 날짜가 어긋난다. 그 어긋남은 저장 후에야 드러난다.
 *
 * ## 왜 브라우저 타임존을 안 쓰나
 * `'YYYY-MM-DD'` 는 **한국 달력의 그 날**이고 `time` 은 그 날의 KST 벽시계 시각이다.
 * 브라우저 타임존으로 계산하면 해외에서 접속한 운영자와 국내 운영자가 **다른 날짜를
 * 보내게 된다** — 서버와 같은 관례로 오프셋을 명시적으로 더하고 뺀다.
 */

/** KST(+09:00). 이 저장소의 리그 일정은 전부 이 기준이다. */
export const KST_OFFSET_MS = 9 * 60 * 60 * 1000;
export const DAY_MS = 24 * 60 * 60 * 1000;

/** `<input type="date">` 의 max. 없으면 브라우저가 연도를 6자리까지 받아 `202609-03-01` 같은 값이 만들어진다. */
export const DATE_INPUT_MAX = '9999-12-31';

/** UTC 인스턴트를 KST 달력 날짜 `'YYYY-MM-DD'` 로. */
export function toKstDateString(instant: Date): string {
  return new Date(instant.getTime() + KST_OFFSET_MS).toISOString().slice(0, 10);
}

/** `'12/20'` — KST 날짜를 연도·요일 없이 짧게. */
export function shortKstDate(instantMs: number): string {
  const [, month, day] = toKstDateString(new Date(instantMs)).split('-').map(Number);
  return `${month}/${day}`;
}

/** `'YYYY-MM-DD'`(KST 자정)의 UTC 인스턴트 밀리초. */
export function kstMidnightMs(date: string): number {
  return Date.parse(`${date}T00:00:00.000Z`) - KST_OFFSET_MS;
}

/**
 * `<input type="datetime-local">` 값(`YYYY-MM-DDTHH:mm[:ss]`, 오프셋 없음)을 KST 벽시계로 읽어 ISO(UTC)로.
 * 비었거나 깨졌으면 `null`. 서버에 보내는 값은 항상 이 함수를 거친다.
 */
export function kstDatetimeLocalToIso(value: string): string | null {
  if (!value) return null;
  const withSeconds = /T\d{2}:\d{2}$/.test(value) ? `${value}:00` : value;
  const parsed = new Date(`${withSeconds}+09:00`);
  return Number.isNaN(parsed.getTime()) ? null : parsed.toISOString();
}

/** ISO 인스턴트를 `datetime-local` 입력값(KST 벽시계 `YYYY-MM-DDTHH:mm`)으로. 비었거나 깨졌으면 `''`. */
export function isoToKstDatetimeLocal(iso: string | null | undefined): string {
  if (!iso) return '';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '';
  return new Date(date.getTime() + KST_OFFSET_MS).toISOString().slice(0, 16);
}
