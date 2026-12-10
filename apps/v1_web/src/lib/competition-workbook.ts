import { Workbook } from 'exceljs';
import { isoToKstDatetimeLocal, kstDatetimeLocalToIso } from './kst-calendar';
import type { V1LeagueFixture } from '@/types/league-match';
import type { V1CreateManualLeagueFixtureExtendedPayload, V1UpdateLeagueFixtureExtendedPayload } from '@/hooks/use-league-fixture-mutations';
import type { MultiFinalDefinition, MultiFinalGroup } from '@/hooks/use-multi-finals';

type Row = (string | number)[];
function init(kind: string, id: string, version: string, guide: string) {
  const book = new Workbook();
  add(book, '사용 안내', ['양식', '대회 또는 리그 ID', '버전'], [[kind, id, version], [guide]]);
  return book;
}
function add(book: Workbook, name: string, headers: string[], rows: Row[]) {
  const sheet = book.addWorksheet(name, { views: [{ state: 'frozen', ySplit: 1 }] });
  sheet.columns = headers.map(header => ({ width: Math.max(24, header.length * 2 + 2) }));
  sheet.addRow(headers).font = { bold: true };
  rows.forEach(row => sheet.addRow(row));
  return sheet;
}
function verify(book: Workbook, kind: string, id: string, version: string) {
  const meta = book.getWorksheet('사용 안내');
  if ([kind, id, version].some((v, i) => meta?.getRow(2).getCell(i + 1).value !== v)) throw new Error('현재 대회·리그에서 최신 양식을 다시 내려받아 주세요.');
}
function read(book: Workbook, name: string, headers: string[]) {
  const sheet = book.getWorksheet(name);
  if (!sheet || headers.some((h, i) => sheet.getRow(1).getCell(i + 1).value !== h)) throw new Error(name + ' 시트의 첫 행을 확인해 주세요.');
  const result: string[][] = [];
  sheet.eachRow((row, index) => {
    if (index === 1) return;
    result.push(headers.map((_, i) => {
      const value = row.getCell(i + 1).value;
      if (value == null) return '';
      if (typeof value === 'string' || typeof value === 'number') return String(value).trim();
      throw new Error(name + ' ' + index + '행은 문자나 숫자로 입력해 주세요.');
    }));
  });
  return result;
}
const leagueCols = ['경기 ID (추가는 빈칸)', '경기명', '홈 팀 ID', '원정 팀 ID', '시작 시각 (한국시간)', '장소'];
type Team = { teamId: string; name: string };
function leagueRow(f: V1LeagueFixture) {
  return [f.teamMatchId, f.title, f.homeTeamId ?? '', f.awayTeamId ?? '', isoToKstDatetimeLocal(f.startAt).replace('T', ' '), f.placeName ?? ''];
}
function snapshot(f: V1LeagueFixture) {
  return JSON.stringify([leagueRow(f), f.startAt, f.status, f.gameState, f.resultStage, f.homeSlotId, f.awaySlotId, f.fieldId, f.place]);
}
export function leagueWorkbook(id: string, fixtures: V1LeagueFixture[], teams: Team[]) {
  const book = init('league-v1', id, '1', '기존 행을 수정하거나 경기 ID가 빈 새 행을 추가하세요. 팀 ID는 참가팀 시트에서 복사하고 시간은 YYYY-MM-DD HH:mm으로 입력하세요.');
  const sheet = add(book, '리그 일정', leagueCols, fixtures.map(leagueRow));
  sheet.getColumn(5).numFmt = '@';
  add(book, '참가팀', ['팀 ID', '팀명'], teams.map(t => [t.teamId, t.name]));
  add(book, '다운로드 기준', ['경기 ID', '상태'], fixtures.map(f => [f.teamMatchId, snapshot(f)])).state = 'hidden';
  return book;
}
export function leagueEdits(book: Workbook, id: string, fixtures: V1LeagueFixture[], teams: Team[]) {
  verify(book, 'league-v1', id, '1');
  const original = new Map(read(book, '다운로드 기준', ['경기 ID', '상태']).map(([key, value]) => [key, value] as const));
  if (original.size !== fixtures.length || fixtures.some(f => original.get(f.teamMatchId) !== snapshot(f))) throw new Error('리그 일정이 변경됐어요. 최신 양식을 내려받아 주세요.');
  const creates: V1CreateManualLeagueFixtureExtendedPayload[] = [];
  const edits: { teamMatchId: string; body: V1UpdateLeagueFixtureExtendedPayload }[] = [];
  const descriptions: string[] = [];
  const seen = new Set<string>();
  for (const [index, row] of read(book, '리그 일정', leagueCols).entries()) {
    const [key, title, home, away, time, place] = row;
    const f = fixtures.find(item => item.teamMatchId === key);
    const before = f ? leagueRow(f) : Array(6).fill('');
    const fail = (msg: string) => new Error('리그 일정 ' + (index + 2) + '행 · ' + msg);
    if (key && (!f || seen.has(key))) throw fail('경기 ID를 확인해 주세요.');
    seen.add(key);
    if (f && row.every((v, i) => v === before[i])) continue;
    if (f && (f.status === 'cancelled' || f.gameState && f.gameState !== 'SCHEDULED' || ['official','voided'].includes(f.resultStage ?? ''))) throw fail('시작 전 경기만 변경할 수 있어요.');
    if ((home && home === away) || [home, away].some((v, i) => v && v !== before[i + 2] && !teams.some(t => t.teamId === v))) throw fail('서로 다른 리그 참가팀을 선택하세요.');
    if (f && (f.homeSlotId || f.awaySlotId) && (home !== before[2] || away !== before[3])) throw fail('자리 방식의 팀은 일정 보드에서 변경해 주세요.');
    const local = time.replace(' ', 'T'), iso = kstDatetimeLocalToIso(local);
    if (time && (!iso || isoToKstDatetimeLocal(iso) !== local)) throw fail('한국시간 YYYY-MM-DD HH:mm으로 입력하세요.');
    if (title.length > 100 || place.length > 100) throw fail('경기명과 장소는 100자까지 입력해 주세요.');
    const differences = row.flatMap((v,i) => i && v !== before[i] ? [leagueCols[i] + ' ' + (before[i] || '미정') + ' → ' + (v || '미정')] : []);
    if (!f) creates.push({ homeTeamId: home || null, awayTeamId: away || null, startsAt: iso, ...(title && { title }), ...(place && { placeName: place }) });
    else {
      const body: V1UpdateLeagueFixtureExtendedPayload = {};
      if (title !== before[1]) { if (!title) throw fail('경기명을 입력하세요.'); body.title = title; }
      if (home !== before[2]) body.homeTeamId = home || null;
      if (away !== before[3]) body.awayTeamId = away || null;
      if (time !== before[4]) body.startsAt = iso;
      if (place !== before[5]) { if (!place) throw fail('변경할 장소를 입력하세요.'); body.placeName = place; body.fieldId = null; }
      edits.push({ teamMatchId: f.teamMatchId, body });
    }
    descriptions.push((index + 2) + '행 ' + (f ? '수정' : '추가') + ' · ' + differences.join(', '));
  }
  if (creates.length > 30) throw new Error('리그 경기는 한 번에 30개까지 추가할 수 있어요.');
  return { creates, edits, descriptions };
}
const sixCols = ['시드 (1~6)', '참가 신청 ID'];
export function sixWorkbook(id: string, seats: string[], teams: { id: string; teamName?: string | null }[]) {
  const book = init('six-v1', id, '1', '여섯 시드에 확정 참가 신청 ID를 입력하세요. 비워 둔 자리는 팀 미정으로 남아요.');
  add(book, '6강 시드', sixCols, seats.map((s, i) => [i + 1, s]));
  add(book, '참가팀', ['참가 신청 ID', '팀명'], teams.map(t => [t.id, t.teamName ?? '']));
  return book;
}
export function sixSeats(book: Workbook, id: string, ids: string[]) {
  verify(book, 'six-v1', id, '1');
  const rows = read(book, '6강 시드', sixCols);
  const seats = new Map(rows.map(([n, v]) => [Number(n), v]));
  const selected = rows.map(([,v]) => v).filter(Boolean);
  if (rows.length !== 6 || !Array.from({ length: 6 }, (_, i) => seats.has(i + 1)).every(Boolean) || selected.some(v => !ids.includes(v)) || new Set(selected).size !== selected.length) throw new Error('1~6번 시드에 확정 팀을 중복 없이 입력하세요.');
  return Array.from({ length: 6 }, (_, i) => seats.get(i + 1)!);
}
const groupCols = ['조 코드','조 이름','정원','회전 수'];
const finalCols = ['결선 이름','정원','3·4위전 (예/아니오)'];
const ruleCols = ['결선 이름','출처 조 코드','조 순위'];
export function finalsWorkbook(id: string, revision: number, groups: MultiFinalGroup[], finals: MultiFinalDefinition[]) {
  const book = init('finals-v1', id, String(revision), '예선 조·결선·진출 규칙을 입력한 뒤 설정 화면에서 확인하세요. 기존 결선 이름은 그대로 사용하세요.');
  add(book, '예선 조', groupCols, groups.map(g => [g.id,g.name,g.capacity,g.legs]));
  add(book, '결선', finalCols, finals.map(f => [f.name,f.capacity ?? f.rules.length,f.thirdPlace ? '예' : '아니오']));
  add(book, '진출 규칙', ruleCols, finals.flatMap(f => f.rules.map(r => [f.name,r.groupId,r.rank])));
  return book;
}
export function finalsDraft(book: Workbook, id: string, revision: number, priorGroups: MultiFinalGroup[], priorFinals: MultiFinalDefinition[], lockGroups: boolean, rulesOnly: boolean) {
  verify(book, 'finals-v1', id, String(revision));
  const groups = read(book, '예선 조', groupCols).map(([key,name,count,legs]) => {
    const capacity = Number(count), old = priorGroups.find(g => g.id === key);
    if (!key || !name || !Number.isInteger(capacity) || capacity < 2 || !['1','2'].includes(legs) || (old?.registrationIds?.slice(capacity).some(Boolean))) throw new Error('예선 조 코드·이름·정원·회전 수를 확인해 주세요.');
    return { ...old, id: key, name, capacity, legs: Number(legs) as 1 | 2 };
  });
  if (!groups.length || new Set(groups.map(g => g.id)).size !== groups.length || new Set(groups.map(g => g.name)).size !== groups.length) throw new Error('예선 조를 중복 없이 입력하세요.');
  if (lockGroups && (groups.length !== priorGroups.length || groups.some((g,i) => ['id','name','capacity','legs'].some(k => g[k as keyof MultiFinalGroup] !== priorGroups[i][k as keyof MultiFinalGroup])))) throw new Error('현재 단계에서는 예선 조를 변경할 수 없어요.');
  const finals = read(book, '결선', finalCols).map(([name,count,third]) => {
    const capacity = Number(count), old = priorFinals.find(f => f.name === name);
    if (!name || !Number.isInteger(capacity) || capacity < 2 || !['예','아니오'].includes(third)) throw new Error('결선 이름·정원·3·4위전을 확인해 주세요.');
    if (rulesOnly && (!old || capacity !== old.capacity || (third === '예') !== old.thirdPlace)) throw new Error('규칙 변경 단계에서는 기존 결선 구성을 유지하세요.');
    return { ...old, name, capacity, thirdPlace: third === '예', rules: [] as MultiFinalDefinition['rules'] };
  });
  if (!finals.length || new Set(finals.map(f => f.name)).size !== finals.length || rulesOnly && finals.length !== priorFinals.length) throw new Error('결선 목록을 확인해 주세요.');
  const used = new Set<string>();
  for (const [name,groupId,position] of read(book, '진출 규칙', ruleCols)) {
    const final = finals.find(f => f.name === name), group = groups.find(g => g.id === groupId), rank = Number(position);
    const token = JSON.stringify([groupId,rank]);
    if (!final || !group || !Number.isInteger(rank) || rank < 1 || rank > group.capacity || used.has(token)) throw new Error('진출 출처와 중복 순위를 확인해 주세요.');
    used.add(token); final.rules.push({ groupId, rank });
  }
  return { groups, finals };
}

type RankSeat = { slotId: string; game: string; groupId: string; rank: number };
const rankCols = ['자리 ID','대상 경기·자리','출처 조 ID','조 순위'];
export function rankWorkbook(id: string, seats: RankSeat[], groups: { id: string; name: string }[]) {
  const book = init('rank-v1', id, '1', '미배정 진출권의 출처 조 ID와 순위를 서로 바꾸세요. 참가팀이 배정된 자리는 변경할 수 없어요.');
  add(book, '진출권 자리', rankCols, seats.map(s => [s.slotId,s.game,s.groupId,s.rank]));
  add(book, '출처 조', ['조 ID','이름'], groups.map(g => [g.id,g.name]));
  add(book, '기준 자리', rankCols, seats.map(s => [s.slotId,s.game,s.groupId,s.rank])).state = 'hidden';
  return book;
}
export function rankChanges(book: Workbook, id: string, seats: RankSeat[]) {
  verify(book, 'rank-v1', id, '1');
  const original = read(book, '기준 자리', rankCols);
  if (original.length !== seats.length || original.some(([key,,group,rank]) => !seats.some(s => s.slotId === key && s.groupId === group && s.rank === Number(rank)))) throw new Error('진출권이 변경됐어요. 최신 파일을 확인해 주세요.');
  const rows = read(book, '진출권 자리', rankCols);
  if (rows.length !== seats.length || new Set(rows.map(r => r[0])).size !== seats.length) throw new Error('모든 진출권 자리를 한 번씩 입력하세요.');
  const changes = rows.flatMap(([slotId,,groupId,value]) => {
    const seat = seats.find(s => s.slotId === slotId);
    if (!seat) throw new Error('자리 ID를 확인해 주세요.');
    const rank = Number(value);
    return groupId === seat.groupId && rank === seat.rank ? [] : [{ slotId, expectedGroupId: seat.groupId, expectedRank: seat.rank, groupId, rank }];
  });
  const before = changes.map(c => c.expectedGroupId + ':' + c.expectedRank).sort();
  const after = changes.map(c => c.groupId + ':' + c.rank).sort();
  if (JSON.stringify(before) !== JSON.stringify(after)) throw new Error('기존 진출권을 중복 없이 다른 자리에 배정해 주세요.');
  return changes;
}
