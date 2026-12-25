/**
 * 시드가 만드는 모든 휴대폰 번호의 단일 출처. 010-0000-XXXX 시험 대역(`isTestAddress`)에만 둔다 — alpha 에서 실제 발송 없이
 * 인증번호가 자동으로 채워지는 번호다. XXXX 배분: alpha 시드 1000~2999, QA 스크립트 9000~9999, 3000~8999 는 기존 alpha 회원.
 * 구간이 겹치면 `phone` 유니크 위반으로 alpha 배포가 막히므로 시드는 아래 구간을 `alphaTestPhone` 으로만 쓴다.
 */
export interface AlphaTestPhoneBlock {
  readonly start: number;
  readonly size: number;
}

export const ALPHA_TEST_PHONE_SEED_RANGE = { first: 1000, last: 2999 } as const;

export const ALPHA_TEST_PHONE_BLOCKS = {
  /** seed.ts 기본 계정. */
  baseUsers: { start: 1000, size: 100 },
  /** seed.ts coverage 계정. */
  coverageUsers: { start: 1100, size: 100 },
  /** seed-alpha-tournament-qa PERSONAS. */
  tournamentQa: { start: 1200, size: 100 },
  /** FEATURED_PERSONAS 와 seed-alpha-league-qa SHOWCASE_RESERVE_PERSONAS 가 이어서 쓰는 쇼케이스 선수단. */
  showcaseSquad: { start: 1300, size: 100 },
  /** seed-alpha-league-qa 리그 페르소나. */
  leagueQa: { start: 1400, size: 100 },
  /** seed-alpha-qa-squads. */
  qaSquads: { start: 1500, size: 200 },
  /** seed-alpha-kuff-demo 선수와 시연 관리자. */
  kuffDemo: { start: 1700, size: 300 },
  /** seed-event-qa-persona. */
  localEventQa: { start: 2000, size: 100 },
} as const satisfies Record<string, AlphaTestPhoneBlock>;

/** `block` 안의 `index`(0 부터) 번째 번호. 구간을 넘으면 다른 시드의 번호와 겹치기 전에 던진다. */
export function alphaTestPhone(block: AlphaTestPhoneBlock, index: number): string {
  const suffix = block.start + index;
  const insideBlock = Number.isInteger(index) && index >= 0 && index < block.size;
  const insideSeedRange = suffix >= ALPHA_TEST_PHONE_SEED_RANGE.first && suffix <= ALPHA_TEST_PHONE_SEED_RANGE.last;
  if (!insideBlock || !insideSeedRange) {
    throw new RangeError(
      `alpha test phone index ${index} is outside block ${block.start}+${block.size} (seed range ${ALPHA_TEST_PHONE_SEED_RANGE.first}-${ALPHA_TEST_PHONE_SEED_RANGE.last})`,
    );
  }
  return `0100000${String(suffix).padStart(4, '0')}`;
}
