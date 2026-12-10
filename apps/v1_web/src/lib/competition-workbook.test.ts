import { Workbook } from 'exceljs';
import { expect, it } from 'vitest';
import { leagueWorkbook, leagueEdits, sixWorkbook, sixSeats, finalsWorkbook, finalsDraft, rankWorkbook, rankChanges } from './competition-workbook';
import type { V1LeagueFixture } from '@/types/league-match';

const fixture: V1LeagueFixture = { teamMatchId: 'f', title: '개막전', homeTeamId: null, awayTeamId: null, placeName: '', status: 'matched', startAt: '', gameState: 'SCHEDULED' };
it('정규 리그의 수정·추가를 구분하고 stale·잘못된 리그·동일 팀을 거부한다', async () => {
  const teams = [{ teamId: 'blue', name: '블루' }];
  const book = new Workbook(); await book.xlsx.load(await leagueWorkbook('league',[fixture], teams).xlsx.writeBuffer());
  const sheet = book.getWorksheet('리그 일정')!;
  sheet.getCell('E2').value = '2026-12-12 13:00';
  sheet.addRow(['','추가 경기','blue','','','A구장']);
  const plan = leagueEdits(book,'league',[fixture],teams);
  expect(plan.edits).toEqual([{teamMatchId:'f',body:{startsAt:'2026-12-12T04:00:00.000Z'}}]);
  expect(plan.creates[0]).toMatchObject({homeTeamId:'blue',placeName:'A구장'});
  expect(() => leagueEdits(book,'other',[fixture],teams)).toThrow('최신');
  expect(() => leagueEdits(book,'league',[],teams)).toThrow('변경');
  sheet.getCell('D3').value = 'blue';
  expect(() => leagueEdits(book,'league',[fixture],teams)).toThrow('참가팀');
});
it('6강 파일은 여섯 자리와 중복 없는 확정 참가팀을 요구한다', () => {
  const book = sixWorkbook('cup',Array(6).fill(''),[{id:'blue',teamName:'블루'}]);
  const ws = book.getWorksheet('6강 시드')!; ws.getCell('B3').value = 'blue';
  expect(sixSeats(book,'cup',['blue'])[1]).toBe('blue');
  ws.getCell('B2').value = 'blue'; expect(() => sixSeats(book,'cup',['blue'])).toThrow('중복');
});
it('복수 결선의 조별 목적지를 복원하고 동일한 순위의 이중 배정을 거부한다', () => {
  const groups = [{id:'A',name:'A조',capacity:4,legs:1 as const}];
  const finals = [{id:'upper',name:'상위',capacity:2,thirdPlace:false,rules:[{groupId:'A',rank:1},{groupId:'A',rank:2}]}];
  const book = finalsWorkbook('cup',2,groups,finals);
  expect(finalsDraft(book,'cup',2,groups,finals,true,true)).toEqual({groups,finals});
  book.getWorksheet('진출 규칙')!.getCell('C3').value = 1;
  expect(() => finalsDraft(book,'cup',2,groups,finals,true,true)).toThrow('중복');
});
it('일반 예선 조별 진출권을 원본과 비교해 일괄 교환한다', () => {
  const seats = [{slotId:'h',game:'홈',groupId:'A',rank:1},{slotId:'a',game:'원정',groupId:'B',rank:1}];
  const book = rankWorkbook('cup', seats, []);
  const ws = book.getWorksheet('진출권 자리')!; ws.getCell('C2').value = 'B';
  expect(() => rankChanges(book,'cup',seats)).toThrow('중복');
  ws.getCell('C3').value = 'A';
  expect(rankChanges(book,'cup',seats).map(c => c.groupId)).toEqual(['B','A']);
});
