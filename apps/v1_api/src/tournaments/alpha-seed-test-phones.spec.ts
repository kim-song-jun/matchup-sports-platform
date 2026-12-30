import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { isTestAddress } from '../verification/verification-dispatcher.service';
import {
  ALPHA_TEST_PHONE_BLOCKS,
  ALPHA_TEST_PHONE_SEED_RANGE,
  alphaTestPhone,
  type AlphaTestPhoneBlock,
} from '../../prisma/alpha-test-phone';
import {
  ALPHA_KUFF_DIRECTOR_PHONE,
  ALPHA_KUFF_PLAYERS_PER_TEAM,
  ALPHA_KUFF_TEAM_COUNT,
  kuffPhone,
} from '../../prisma/seed-alpha-kuff-demo';
import {
  LEAGUE_PLAYER_NAMES,
  LEAGUE_TEAM_NAMES,
  SHOWCASE_RESERVE_PERSONAS,
  leaguePersonaPhone,
} from '../../prisma/seed-alpha-league-qa';
import {
  ALPHA_QA_SOCCER_SQUAD_MEMBERS_PER_TEAM,
  ALPHA_QA_SOCCER_SQUAD_TEAM_COUNT,
  ALPHA_QA_SQUAD_MEMBERS_PER_TEAM,
  ALPHA_QA_SQUAD_TEAM_COUNT,
  alphaQaSoccerSquadPhone,
  alphaQaSquadPhone,
} from '../../prisma/seed-alpha-qa-squads';
import { FEATURED_PERSONAS, PERSONAS } from '../../prisma/seed-alpha-tournament-qa';
import { LOCAL_QA_USER_PHONE } from '../../prisma/seed-event-qa-persona';

type BlockName = keyof typeof ALPHA_TEST_PHONE_BLOCKS;

const range = (count: number): number[] => Array.from({ length: count }, (_, i) => i + 1);

/** 시드 코드가 실제로 만드는 번호를 구간별로 모은다. seed.ts 는 import 하면 바로 실행돼 아래 소스 검사로 막는다. */
const SEED_PHONES: ReadonlyArray<{ block: BlockName; phones: string[] }> = [
  { block: 'tournamentQa', phones: PERSONAS.map((persona) => persona.phone) },
  {
    block: 'showcaseSquad',
    phones: [...FEATURED_PERSONAS, ...SHOWCASE_RESERVE_PERSONAS].map((persona) => persona.phone),
  },
  {
    block: 'leagueQa',
    phones: range(LEAGUE_TEAM_NAMES.length).flatMap((team) =>
      range(LEAGUE_PLAYER_NAMES[team - 1].length).map((player) => leaguePersonaPhone(team, player)),
    ),
  },
  {
    block: 'qaSquads',
    phones: [
      ...range(ALPHA_QA_SQUAD_TEAM_COUNT).flatMap((team) =>
        range(ALPHA_QA_SQUAD_MEMBERS_PER_TEAM).map((player) => alphaQaSquadPhone(team, player)),
      ),
      ...range(ALPHA_QA_SOCCER_SQUAD_TEAM_COUNT).flatMap((squad) =>
        range(ALPHA_QA_SOCCER_SQUAD_MEMBERS_PER_TEAM).map((player) => alphaQaSoccerSquadPhone(squad, player)),
      ),
    ],
  },
  {
    block: 'kuffDemo',
    phones: [
      ...range(ALPHA_KUFF_TEAM_COUNT).flatMap((team) =>
        range(ALPHA_KUFF_PLAYERS_PER_TEAM).map((player) => kuffPhone(team, player)),
      ),
      ALPHA_KUFF_DIRECTOR_PHONE,
    ],
  },
  { block: 'localEventQa', phones: [LOCAL_QA_USER_PHONE] },
];

const suffixOf = (phone: string): number => Number(phone.slice(-4));

describe('alpha 시드 휴대폰 번호 구간', () => {
  it('구간이 모두 시드 범위(1000~2999) 안에 있고 서로 겹치지 않는다', () => {
    const blocks = Object.entries(ALPHA_TEST_PHONE_BLOCKS)
      .map(([name, block]) => ({ name, ...(block as AlphaTestPhoneBlock) }))
      .sort((a, b) => a.start - b.start);

    for (const block of blocks) {
      expect(block.start).toBeGreaterThanOrEqual(ALPHA_TEST_PHONE_SEED_RANGE.first);
      expect(block.start + block.size - 1).toBeLessThanOrEqual(ALPHA_TEST_PHONE_SEED_RANGE.last);
    }
    const overlapping = blocks
      .slice(1)
      .filter((block, i) => block.start < blocks[i].start + blocks[i].size)
      .map((block) => block.name);
    expect(overlapping).toEqual([]);
  });

  it('시드가 만드는 모든 번호가 시험 대역 판정을 통과하고 자기 구간 안에 있다', () => {
    for (const { block, phones } of SEED_PHONES) {
      const { start, size } = ALPHA_TEST_PHONE_BLOCKS[block];
      expect(phones.length).toBeGreaterThan(0);
      for (const phone of phones) {
        expect({ block, phone, isTestPhone: isTestAddress('phone', phone) }).toEqual({ block, phone, isTestPhone: true });
        expect(suffixOf(phone)).toBeGreaterThanOrEqual(start);
        expect(suffixOf(phone)).toBeLessThan(start + size);
      }
    }
  });

  it('시드 사이에 같은 번호가 없다(phone 유니크 위반으로 alpha 배포가 막히지 않는다)', () => {
    const all = SEED_PHONES.flatMap(({ phones }) => phones);
    const duplicates = all.filter((phone, index) => all.indexOf(phone) !== index);
    expect(duplicates).toEqual([]);
  });

  it('prisma 시드 소스가 휴대폰 번호 문자열을 직접 쓰지 않는다 — seed.ts 도 도우미를 거친다', () => {
    const prismaDir = join(__dirname, '../../prisma');
    const offenders = readdirSync(prismaDir)
      .filter((file) => file.endsWith('.ts') && file !== 'alpha-test-phone.ts')
      .filter((file) => /['"`]010[\d$]/.test(readFileSync(join(prismaDir, file), 'utf8')));
    expect(offenders).toEqual([]);
  });
});

describe('alphaTestPhone', () => {
  const block: AlphaTestPhoneBlock = { start: 1500, size: 3 };

  it('구간 시작 번호부터 010-0000-XXXX 11자리를 만든다', () => {
    expect(alphaTestPhone(block, 0)).toBe('01000001500');
    expect(alphaTestPhone(block, 2)).toBe('01000001502');
  });

  it.each([-1, 3, 1.5, Number.NaN])('구간 밖 인덱스 %s 는 던진다', (index) => {
    expect(() => alphaTestPhone(block, index)).toThrow(RangeError);
  });

  it('시드 범위(1000~2999) 밖으로 나가는 구간은 던진다', () => {
    expect(() => alphaTestPhone({ start: 2998, size: 10 }, 2)).toThrow(RangeError);
    expect(() => alphaTestPhone({ start: 990, size: 10 }, 0)).toThrow(RangeError);
  });
});
