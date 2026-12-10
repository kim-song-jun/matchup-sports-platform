import { Workbook } from 'exceljs';
import { describe, expect, it } from 'vitest';
import { emptyBracketWorkbook, readEmptyBracket } from './empty-bracket-workbook';
import { readStageWorkbook, writeStageWorkbook } from './stage-workbook';
import type { StagePlanView } from '@/types/stage-plan';

const view: StagePlanView = {
  revision: 3, registrations: [], pools: [], config: { version: 1, autoAdvance: true, stages: [
    { key: 'pre', name: '예선', pools: ['a', 'b'].map(key => ({ key, name: key, format: 'league', capacity: 4, legs: 1, sources: [] })) },
    { key: 'final', name: '결선', pools: [{ key: 'upper', name: '상위', format: 'knockout', capacity: 2, legs: 1,
      sources: [{ poolKey: 'a', rank: 1 }, { poolKey: 'b', rank: 1 }] }] },
  ] },
};
describe('단계와 빈 대진 엑셀', () => {
  it('실제 파일로 순위와 비교 출처를 복원하고 다른 revision을 거부한다', async () => {
    const original = writeStageWorkbook('cup', view);
    const book = new Workbook();
    await book.xlsx.load(await original.xlsx.writeBuffer());
    expect(readStageWorkbook(book, 'cup', view).plan).toEqual(view.config);
    const sources = book.getWorksheet('자리별 진출')!;
    for (const n of [2, 3]) {
      sources.getCell(n, 3).value = 'a,b';
      sources.getCell(n, 4).value = 2;
      sources.getCell(n, 5).value = n - 1;
    }
    const result = readStageWorkbook(book, 'cup', view);
    expect(result.plan.stages[1].pools[0].sources).toEqual([1, 2].map(comparisonPosition => ({
      poolKey: 'a', rank: 2, comparisonPoolKeys: ['a', 'b'], comparisonPosition,
    })));
    expect(() => readStageWorkbook(book, 'cup', { ...view, revision: 4 })).toThrow('최신');
    sources.getCell('C2').value = 'missing';
    expect(() => readStageWorkbook(book, 'cup', view)).toThrow('2행');
  });
  it('경기 임시 코드로 승자·패자를 연결하고 잘못된 참조는 행 번호로 알려준다', () => {
    const book = emptyBracketWorkbook('cup'), ws = book.getWorksheet('경기 생성')!;
    ws.addRow(['S1', 'semi', '준결승', '4강']);
    ws.addRow(['F', 'final', '결승', '결승전', 'S1:WINNER']);
    expect(readEmptyBracket(book, 'cup', 'knockout')[1].homeSource).toBe('S1:WINNER');
    ws.getCell('E3').value = 'F:WINNER';
    expect(() => readEmptyBracket(book, 'cup', 'knockout')).toThrow('3행');
  });
});

it.each(['league', 'knockout'])('%s 빈 양식의 예시 행은 복사했을 때만 생성 입력이 된다', async format => {
  const exported = emptyBracketWorkbook('cup', format);
  const book = new Workbook();
  await book.xlsx.load(await exported.xlsx.writeBuffer());
  expect(() => readEmptyBracket(book, 'cup', format)).toThrow('1~240');
  const input = book.getWorksheet('경기 생성')!;
  book.getWorksheet('경기 생성 예시')!.eachRow((row, n) => {
    if (n > 1) input.addRow(row.values);
  });
  expect(readEmptyBracket(book, 'cup', format)).toHaveLength(format === 'league' ? 1 : 4);
});
