export type TeamMatchCosts = { cost: number | null; opponentCost: number | null };

const FREE_INVITE = '무료초청';
const TOTAL_AMOUNT = /총\s*([\d,]+)\s*원/;
const OPPONENT_AMOUNT = /상대팀\s*([\d,]+)\s*원/;

function readAmount(note: string, pattern: RegExp): number | null {
  const digits = pattern.exec(note)?.[1].replace(/,/g, '');
  return digits ? Number(digits) : null;
}

/**
 * Reads only the labelled amounts `formatCostNote` writes. costNote can also be free text typed
 * elsewhere (e.g. "구장비 N분의 1"), whose digits are not amounts; unknown stays null, never 0.
 */
export function parseCostNote(costNote: string | null | undefined): TeamMatchCosts {
  const note = costNote?.trim() ?? '';
  if (note === FREE_INVITE) return { cost: 0, opponentCost: 0 };
  return { cost: readAmount(note, TOTAL_AMOUNT), opponentCost: readAmount(note, OPPONENT_AMOUNT) };
}

/** A side left unset is omitted: writing it as 0원 would claim it is free. */
export function formatCostNote({ cost, opponentCost }: TeamMatchCosts): string | null {
  if (cost === 0 && opponentCost === 0) return FREE_INVITE;
  const parts = [
    cost === null ? null : `총 ${cost.toLocaleString('ko-KR')}원`,
    opponentCost === null ? null : `상대팀 ${opponentCost.toLocaleString('ko-KR')}원`,
  ].filter((part) => part !== null);
  return parts.length ? parts.join(' · ') : null;
}
