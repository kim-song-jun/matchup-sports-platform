import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  ALPHA_KUFF_PLAYERS_PER_TEAM,
  ALPHA_KUFF_TEAM_COUNT,
  ALPHA_KUFF_TEAM_NAMES,
  kuffPlayerName,
  kuffTeamId,
  kuffUserId,
} from '../../prisma/seed-alpha-kuff-demo';

describe('KUFF 시연용 시드 이름·ID', () => {
  it('팀 이름 16개가 서로 다르고 팀 수와 같다', () => {
    expect(ALPHA_KUFF_TEAM_NAMES).toHaveLength(ALPHA_KUFF_TEAM_COUNT);
    expect(new Set(ALPHA_KUFF_TEAM_NAMES).size).toBe(ALPHA_KUFF_TEAM_COUNT);
  });

  it('한 팀 안의 선수 이름이 겹치지 않는다', () => {
    for (let team = 1; team <= ALPHA_KUFF_TEAM_COUNT; team += 1) {
      const names = Array.from({ length: ALPHA_KUFF_PLAYERS_PER_TEAM }, (_, i) => kuffPlayerName(team, i + 1));
      expect(new Set(names).size).toBe(ALPHA_KUFF_PLAYERS_PER_TEAM);
    }
  });

  it('팀·선수 ID 가 전부 다르다(다른 시드와도 접두사가 다르다)', () => {
    const ids = new Set<string>();
    for (let team = 1; team <= ALPHA_KUFF_TEAM_COUNT; team += 1) {
      ids.add(kuffTeamId(team));
      for (let p = 1; p <= ALPHA_KUFF_PLAYERS_PER_TEAM; p += 1) ids.add(kuffUserId(team, p));
    }
    expect(ids.size).toBe(ALPHA_KUFF_TEAM_COUNT * (ALPHA_KUFF_PLAYERS_PER_TEAM + 1));
  });

  it('전화번호는 배정되지 않는 010-0 대역만 쓴다(실제 가입자와 유니크 충돌 방지)', () => {
    const source = readFileSync(join(__dirname, '../../prisma/seed-alpha-kuff-demo.ts'), 'utf8');
    expect(source).toContain('`01003${');
    expect(source).not.toContain('`0103${');
  });
});
