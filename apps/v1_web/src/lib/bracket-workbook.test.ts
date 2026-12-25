import { describe, expect, it } from 'vitest';
import { Workbook } from 'exceljs';
import { makeBracket, makeFixture, makeRegistration } from '@/test/bracket-canvas-fixtures';
import { createBracketWorkbook, previewBracketWorkbook } from './bracket-workbook';

const fixture = makeFixture({ id: 'match', groupId: null, fixtureNumber: 1 });
const bracket = makeBracket({ fixtures: [fixture] });
const teams = [makeRegistration({ id: 't1', teamName: '블루' })];

describe('대진표 엑셀', () => {
  it('xlsx 왕복 후 변경된 한국 시각과 확정 팀만 보낸다', async () => {
    const exported = createBracketWorkbook('cup', bracket, [], teams);
    const book = new Workbook();
    await book.xlsx.load(await exported.xlsx.writeBuffer());
    expect(previewBracketWorkbook(book, 'cup', bracket, [], teams)).toEqual([]);
    const sheet = book.getWorksheet('경기 입력')!;
    sheet.getCell('F2').value = '2026-12-12 13:00';
    sheet.getCell('D2').value = '블루';
    expect(previewBracketWorkbook(book, 'cup', bracket, [], teams)[0].patch).toEqual({
      scheduledAt: '2026-12-12T04:00:00.000Z', homeRegistrationId: 't1',
    });
    expect(() => previewBracketWorkbook(book, 'another', bracket, [])).toThrow('이 대회');
    sheet.getCell('B2').value = 'old';
    expect(() => previewBracketWorkbook(book, 'cup', bracket, [])).toThrow('최신 파일');
  });
});

it('선행 경기 승자를 배정하고 순환 연결을 차단한다', () => {
  const game = { id: 'game', state: 'SCHEDULED' as const, version: 1, hasLiveRecords: false, hasOnlyCancelledRecords: false, hasOfficialResult: false, latestRevision: null };
  const b = makeBracket({ fixtures: [{ ...fixture, game }, { ...fixture, id: 'final', fixtureNumber: 2, game: { ...game, id: 'final-game' } }] });
  const book = createBracketWorkbook('cup', b, []);
  const rules = book.getWorksheet('진출 규칙')!;
  rules.getCell('E4').value = 'match';
  rules.getCell('F4').value = '승자';
  expect(previewBracketWorkbook(book, 'cup', b, [])[0].sources?.homeSourceFixtureId).toBe('match');
  rules.getCell('E2').value = 'final';
  rules.getCell('F2').value = '승자';
  expect(() => previewBracketWorkbook(book, 'cup', b, [])).toThrow('순환');
});

it('진출 규칙 열 순서가 바뀐 파일은 다른 경기 연결로 해석하기 전에 거부한다', () => {
  const book = createBracketWorkbook('cup', bracket, []);
  book.getWorksheet('진출 규칙')!.getCell('E1').value = '대상 경기 ID';
  expect(() => previewBracketWorkbook(book, 'cup', bracket, [])).toThrow('첫 행');
});
