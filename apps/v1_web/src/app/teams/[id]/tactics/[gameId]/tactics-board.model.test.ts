import { describe, expect, it } from 'vitest';
import type { V1LineupConfig } from '@/types/api';
import { offRosterKeys, slotLegendFor, type BoardEntryDraft } from './tactics-board.model';

const entry = (key: string, userId: string | null): BoardEntryDraft => ({
  key, userId, displayName: key, jerseyNumber: null, goalkeeper: false, position: null,
  positionX: null, positionY: null, started: false,
});

describe('offRosterKeys', () => {
  it('출전 명단에 없는 팀원만 고르고, 명단에 오를 수 없는 게스트는 가르지 않는다', () => {
    const people = [entry('member-u1', 'u1'), entry('member-u2', 'u2'), entry('guest-0', null)];
    expect(offRosterKeys(people, new Set(['u1']))).toEqual(new Set(['member-u2']));
  });

  it('명단이 비어 있으면 모든 팀원이 명단 밖이다', () => {
    expect(offRosterKeys([entry('member-u1', 'u1')], new Set())).toEqual(new Set(['member-u1']));
  });
});

describe('slotLegendFor', () => {
  const config: V1LineupConfig = {
    positions: [
      { code: 'GOLEIRO', label: '골레이로', short: 'GK', goalkeeper: true },
      { code: 'FIXO', label: '픽소', short: 'FX' },
      { code: 'ALA', label: '아라', short: 'AL' },
    ],
    formations: [],
    minPlayers: 3,
    maxPlayers: 6,
  };
  const preset = (positionCodes: string[]) => ({
    code: 'p', label: 'p', outfield: positionCodes.length,
    slots: positionCodes.map((positionCode) => ({ positionCode, label: positionCode, x: 50, y: 50 })),
  });

  it('골키퍼와 고른 대형에 나오는 자리만, 자리 사전 순서로 적는다', () => {
    expect(slotLegendFor(config, preset(['ALA', 'ALA']))).toBe('GK 골레이로 · AL 아라');
    expect(slotLegendFor(config, preset(['ALA', 'FIXO']))).toBe('GK 골레이로 · FX 픽소 · AL 아라');
  });

  it('대형이 없는 자유 배치나 자리 사전이 없는 응답에는 적을 게 없다', () => {
    expect(slotLegendFor(config, null)).toBeNull();
    expect(slotLegendFor(undefined, preset(['ALA']))).toBeNull();
  });
});
