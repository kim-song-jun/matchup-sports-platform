import { addWorkbookExample } from './workbook-example';
import { Workbook, type Worksheet } from 'exceljs';
import { assignmentPatch, fixtureCourtKey, type CourtChoice } from './fixture-assignment';
import { isoToKstDatetimeLocal, kstDatetimeLocalToIso } from './kst-calendar';
import { isFixtureLinkable, wouldCreateBracketCycle } from './bracket-fixture-tools';
import { buildSideLabelContext, fixtureSideLabel } from './bracket-canvas-layout';
import type { V1AdminTournamentRegistration, V1AdminTournamentBracket, V1UpdateFixturePayload } from '@/types/api';

const headers = ['경기 ID', '갱신 시각', '경기', '홈', '원정', '시작 시각 (한국시간)', '구장'];
const ruleHeaders = ['대상 경기 ID', '대상 경기', '자리', '조·자리 기준', '선행 경기 ID', '승자 또는 패자'];
const format = 'teameet-bracket-v1';
type Teams = readonly Pick<V1AdminTournamentRegistration, 'id' | 'teamName' | 'status'>[];
export type FixtureEdit = { fixtureId: string; patch: V1UpdateFixturePayload;
  sources?: { homeSourceFixtureId: string | null; awaySourceFixtureId: string | null; homeSourceOutcome?: 'WINNER' | 'LOSER'; awaySourceOutcome?: 'WINNER' | 'LOSER' };
  description: string };

function sheet(book: Workbook, name: string, labels: string[], widths: number[]) {
  const ws = book.addWorksheet(name, { views: [{ state: 'frozen', ySplit: 1 }] });
  ws.columns = widths.map(width => ({ width }));
  ws.addRow(labels).font = { bold: true };
  return ws;
}

function courtName(key: string | null, courts: CourtChoice[]) {
  return courts.find(c => c.key === key)?.name ?? '';
}

export function createBracketWorkbook(id: string, bracket: V1AdminTournamentBracket, courts: CourtChoice[], teams: Teams = []) {
  const book = new Workbook();
  const display = sheet(book, '대진표', ['경기', '홈', '원정', '시작 시각 (한국시간)', '구장'], [28, 24, 24, 26, 24]);
  display.pageSetup = { orientation: 'landscape', fitToPage: true, fitToWidth: 1, fitToHeight: 0, printTitlesRow: '1:1' };
  const schedule = sheet(book, '경기 입력', headers, [39, 28, 28, 24, 24, 26, 24]);
  const rules = sheet(book, '진출 규칙', ruleHeaders, [39, 32, 12, 28, 39, 18]);
  const teamSheet = sheet(book, '참가팀', ['확정 팀명', '신청 ID'], [30, 39]);
  teams.filter(t => t.status === 'confirmed').forEach(t => teamSheet.addRow([t.teamName, t.id]));
  const fields = sheet(book, '구장 목록', ['선택 가능한 구장'], [32]);
  courts.filter(c => c.active).forEach(c => fields.addRow([c.name]));
  const context = buildSideLabelContext(bracket.groups, bracket.fixtures, bracket.slots);
  const title = (fid: string) => {
    const f = bracket.fixtures.find(row => row.id === fid);
    return f?.displayTitle || (f ? [bracket.groups.find(g => g.id === f.groupId)?.name, f.fixtureNumber + '경기'].filter(Boolean).join(' ') : fid);
  };
  for (const f of bracket.fixtures) {
    const row = schedule.addRow([f.id, f.updatedAt, title(f.id), fixtureSideLabel(f, 'HOME', context),
      fixtureSideLabel(f, 'AWAY', context), isoToKstDatetimeLocal(f.scheduledAt).replace('T', ' '), courtName(fixtureCourtKey(f), courts)]);
    display.addRow([3, 4, 5, 6, 7].map(index => row.getCell(index).value));
    row.getCell(6).numFmt = '@';
    for (const side of ['HOME', 'AWAY'] as const) {
      const source = f.bracketSources?.find(s => s.side === side);
      const slot = bracket.slots.find(s => s.id === (side === 'HOME' ? f.homeSlotId : f.awaySlotId));
      rules.addRow([f.id, title(f.id), side === 'HOME' ? '홈' : '원정', slot?.automaticLabel || slot?.label || '',
        source?.fixtureId ?? '', source ? (source.outcome === 'WINNER' ? '승자' : '패자') : '']);
    }
  }
  const meta = book.addWorksheet('양식 정보');
  meta.columns = [{ width: 100 }, { width: 40 }];
  meta.addRow([format, id]);
  meta.addRow(['1. 대진표는 인쇄용이에요. 변경할 값은 경기 입력 또는 진출 규칙 시트에 입력하세요.']);
  meta.addRow(['2. 경기 입력의 A~C열은 현재 값을 유지하세요. 동명 팀은 참가팀 시트의 신청 ID를 사용하세요.']);
  meta.addRow(['3. 시작 시각은 한국시간 YYYY-MM-DD HH:mm, 구장은 구장 목록의 이름을 입력하세요.']);
  meta.addRow(['4. 파일을 불러와 변경 전후를 확인하고 반영하세요. 일부 저장 후 실패하면 최신 파일을 다시 받으세요.']);
  meta.addRow(['예시 시트는 작성법을 보여줘요. 실제 경기 ID·팀·구장 값은 이 대회의 시트에서 복사하세요.']);
  addWorkbookExample(book, '경기 입력 예시', headers, [
    ['현재 행 ID 유지', '현재 값 유지', '준결승 1', '블루', '레드', '2026-12-12 13:00', '1번 코트'],
  ]);
  addWorkbookExample(book, '진출 규칙 예시', ruleHeaders, [
    ['결승 경기 ID', '결승', '홈', '', '준결승 1 경기 ID', '승자'],
    ['결승 경기 ID', '결승', '원정', '', '준결승 2 경기 ID', '승자'],
  ]);
  meta.addRow(['경기 입력 시트의 시작 시각·구장·직접 배정 팀을 수정하세요. 시간이나 구장을 비우면 배정이 해제돼요.']);
  meta.addRow(['진출 규칙 시트에서 선행 경기 ID와 승자 또는 패자를 함께 수정하세요. 조·자리 기준은 조회할 수 있어요.']);
  return book;
}

function cell(ws: Worksheet, row: number, column: number) {
  const value = ws.getCell(row, column).value;
  if (value == null) return '';
  if (typeof value === 'string' || typeof value === 'number') return String(value).trim();
  if (column === 6 && value instanceof Date) return value.toISOString().slice(0, 16).replace('T', ' ');
  throw new Error(row + '행에 지원하지 않는 셀 값이 있어요.');
}

export function previewBracketWorkbook(book: Workbook, id: string, bracket: V1AdminTournamentBracket, courts: CourtChoice[], teams: Teams = []): FixtureEdit[] {
  const meta = book.getWorksheet('양식 정보');
  const ws = book.getWorksheet('경기 입력');
  if (meta?.getCell('A1').value !== format || meta.getCell('B1').value !== id || !ws ||
      headers.some((h, i) => ws.getCell(1, i + 1).value !== h)) throw new Error('이 대회에서 내려받은 양식을 사용해 주세요.');
  const context = buildSideLabelContext(bracket.groups, bracket.fixtures, bracket.slots);
  const seen = new Set<string>();
  const edits: FixtureEdit[] = [];
  const projected = new Map(bracket.fixtures.map(f => [f.id, { time: f.scheduledAt, court: fixtureCourtKey(f) }]));
  ws.eachRow((_, n) => {
    if (n === 1) return;
    const fid = cell(ws, n, 1);
    const f = bracket.fixtures.find(x => x.id === fid);
    if (!f || seen.has(fid)) throw new Error(n + '행의 경기 ID가 없거나 중복돼요.');
    seen.add(fid);
    if (cell(ws, n, 2) !== f.updatedAt) throw new Error(n + '행 경기가 변경됐어요. 최신 파일을 내려받아 주세요.');
    const beforeTime = isoToKstDatetimeLocal(f.scheduledAt);
    const time = cell(ws, n, 6).replace(' ', 'T');
    const beforeCourt = courtName(fixtureCourtKey(f), courts);
    const name = cell(ws, n, 7);
    const changes: string[] = [];
    const patch: V1UpdateFixturePayload = {};
    const next = projected.get(fid)!;
    for (const side of ['HOME', 'AWAY'] as const) {
      const home = side === 'HOME';
      const previous = fixtureSideLabel(f, side, context);
      const name = cell(ws, n, home ? 4 : 5);
      if (name === previous) continue;
      if ((home ? f.homeSlotId : f.awaySlotId) || f.bracketSources?.some(source => source.side === side)) {
        throw new Error(n + '행의 자동 배정 자리는 팀명을 직접 변경할 수 없어요.');
      }
      const matching = teams.filter(t => t.status === 'confirmed' && (t.teamName === name || t.id === name));
      if (matching.length !== 1) throw new Error(n + '행의 팀을 참가팀 시트에서 확인해 주세요. 동명 팀은 신청 ID로 입력하세요.');
      patch[home ? 'homeRegistrationId' : 'awayRegistrationId'] = matching[0].id;
      changes.push((home ? '홈 ' : '원정 ') + previous + ' → ' + matching[0].teamName);
    }
    const homeTeam = patch.homeRegistrationId ?? f.homeRegistrationId;
    if ((patch.homeRegistrationId || patch.awayRegistrationId) && homeTeam && homeTeam === (patch.awayRegistrationId ?? f.awayRegistrationId)) throw new Error(n + '행의 홈·원정 팀이 같아요.');
    if (time !== beforeTime) {
      const iso = kstDatetimeLocalToIso(time);
      if (time && (!iso || isoToKstDatetimeLocal(iso) !== time)) throw new Error(n + '행 시작 시각을 YYYY-MM-DD HH:mm 형식으로 입력해 주세요.');
      patch.scheduledAt = next.time = iso;
      changes.push((beforeTime || '시간 미정') + ' → ' + (time || '시간 미정'));
    }
    if (name !== beforeCourt) {
      const matches = courts.filter(c => c.active && c.name === name);
      if (name && matches.length !== 1) throw new Error(n + '행 구장을 구장 목록에서 확인해 주세요.');
      Object.assign(patch, assignmentPatch('court', matches[0] ?? null));
      next.court = matches[0]?.key ?? null;
      changes.push((beforeCourt || '구장 미정') + ' → ' + (name || '구장 미정'));
    }
    if (!changes.length) return;
    if (f.status !== 'scheduled' || f.result || (f.game && f.game.state !== 'SCHEDULED')) throw new Error(n + '행은 시작 전 경기만 수정할 수 있어요.');
    edits.push({ fixtureId: fid, patch, description: n + '행 · ' + cell(ws, n, 3) + ' · ' + changes.join(', ') });
  });
  for (const edit of edits) {
    const next = projected.get(edit.fixtureId)!;
    if (next.time && next.court && bracket.fixtures.some(f => {
      const other = projected.get(f.id)!;
      return f.id !== edit.fixtureId && f.game?.state !== 'CANCELLED' && other.court === next.court &&
        other.time && Date.parse(other.time) === Date.parse(next.time!);
    })) throw new Error(edit.description + ' · 같은 시간과 구장에 다른 경기가 있어요.');
  }
  const rules = book.getWorksheet('진출 규칙');
  if (!rules || ruleHeaders.some((label, i) => rules.getCell(1, i + 1).value !== label)) throw new Error('진출 규칙 시트의 이름과 첫 행을 확인해 주세요.');
  const projectedFixtures = bracket.fixtures.map(f => ({ ...f, bracketSources: [...(f.bracketSources ?? [])] }));
  const destinations = new Set<string>();
  const changed = new Set<string>();
  rules.eachRow((_, n) => {
    if (n === 1) return;
    const target = projectedFixtures.find(f => f.id === cell(rules, n, 1));
    const label = cell(rules, n, 3);
    if (!target || !seen.has(target.id) || !['홈', '원정'].includes(label)) throw new Error('진출 규칙 ' + n + '행 대상 경기를 확인해 주세요.');
    const side = label === '홈' ? 'HOME' : 'AWAY';
    const key = target.id + side;
    if (destinations.has(key)) throw new Error('진출 규칙 ' + n + '행 자리가 중복돼요.');
    destinations.add(key);
    const sourceId = cell(rules, n, 5);
    const outcomeText = cell(rules, n, 6);
    const slot = bracket.slots.find(s => s.id === (side === 'HOME' ? target.homeSlotId : target.awaySlotId));
    if (cell(rules, n, 4) !== (slot?.automaticLabel || slot?.label || '')) throw new Error('진출 규칙 ' + n + '행의 조·자리 기준은 조회용이에요.');
    const current = target.bracketSources.find(s => s.side === side);
    if (sourceId === (current?.fixtureId ?? '') && outcomeText === (current ? current.outcome === 'WINNER' ? '승자' : '패자' : '')) return;
    const source = projectedFixtures.find(f => f.id === sourceId);
    if (!isFixtureLinkable(target) || slot?.kind === 'GROUP_RANK' || (sourceId ? !source || !isFixtureLinkable(source) || !['승자','패자'].includes(outcomeText) : !!outcomeText)) {
      throw new Error('진출 규칙 ' + n + '행의 선행 경기와 승자·패자 입력을 확인해 주세요.');
    }
    target.bracketSources = target.bracketSources.filter(s => s.side !== side);
    if (sourceId) target.bracketSources.push({ fixtureId: sourceId, side, outcome: outcomeText === '승자' ? 'WINNER' : 'LOSER' });
    changed.add(target.id);
  });
  for (const target of projectedFixtures.filter(f => changed.has(f.id))) {
    if (target.bracketSources.some(s => wouldCreateBracketCycle(target.id, s.fixtureId, projectedFixtures))) throw new Error('진출 규칙이 순환해요.');
    const home = target.bracketSources.find(s => s.side === 'HOME');
    const away = target.bracketSources.find(s => s.side === 'AWAY');
    if (edits.some(e => e.fixtureId === target.id)) throw new Error('같은 경기의 일정·팀 변경과 진출 규칙 변경은 따로 반영해 주세요.');
    const describe = (source: typeof home) => source ? (bracket.fixtures.find(f => f.id === source.fixtureId)?.fixtureNumber + '경기 ' + (source.outcome === 'WINNER' ? '승자' : '패자')) : '연결 없음';
    edits.push({ fixtureId: target.id, patch: {}, sources: { homeSourceFixtureId: home?.fixtureId ?? null, awaySourceFixtureId: away?.fixtureId ?? null,
      homeSourceOutcome: home?.outcome, awaySourceOutcome: away?.outcome }, description: target.fixtureNumber + '경기 진출 규칙 · 홈 ' + describe(home) + ' / 원정 ' + describe(away) });
  }
  return edits;
}
