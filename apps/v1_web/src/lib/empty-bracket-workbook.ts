import { addWorkbookExample } from './workbook-example';
import { Workbook } from 'exceljs';
const header = ['경기 코드', '단계 코드', '조 또는 단계명', '라운드', '홈 선행 경기', '원정 선행 경기'];
const phases = ['group', 'round128', 'round64', 'round32', 'round16', 'round12', 'quarter', 'semi', 'final', 'third_place'];

export function emptyBracketWorkbook(id: string, format = 'knockout') {
  const book = new Workbook();
  const ws = book.addWorksheet('경기 생성');
  ws.columns = header.map(() => ({ width: 24 }));
  ws.addRow(header).font = { bold: true };
  const guide = book.addWorksheet('작성 방법');
  guide.columns = [{ width: 88 }, { width: 40 }];
  guide.addRow(['teameet-empty-v1', id]);
  guide.addRow(['경기 생성 시트에 한 행씩 입력하세요. 경기 코드는 파일 안에서 고유한 영문·숫자·밑줄·하이픈이에요.']);
  guide.addRow(['단계 코드: ' + phases.join(', ')]);
  guide.addRow(['선행 경기에는 앞쪽 행의 경기 코드와 결과를 입력하세요. 예: SF1:WINNER 또는 SF2:LOSER']);
  guide.addRow(['경기 코드·단계 코드·조 또는 단계명·라운드는 필수예요. 선행 경기가 없는 자리는 비우세요.']);
  guide.addRow(['리그는 group을, 단독 토너먼트는 결선 단계 코드를 사용하세요. 최대 240경기까지 한 번에 생성해요.']);
  guide.addRow(['경기 생성 예시 시트에서 필요한 행을 경기 생성 시트로 복사하고 이 대회에 맞게 수정하세요.']);
  const examples = format === 'league' ? [['G1', 'group', 'A조', '1라운드', '', '']] : [
    ['SF1', 'semi', '준결승', '4강', '', ''], ['SF2', 'semi', '준결승', '4강', '', ''],
    ['F', 'final', '결승', '결승전', 'SF1:WINNER', 'SF2:WINNER'],
    ['P3', 'third_place', '3·4위전', '순위전', 'SF1:LOSER', 'SF2:LOSER'],
  ];
  addWorkbookExample(book, '경기 생성 예시', header, examples);
  return book;
}
export function readEmptyBracket(book: Workbook, id: string, format: string) {
  const guide = book.getWorksheet('작성 방법'), ws = book.getWorksheet('경기 생성');
  if (guide?.getCell('A1').value !== 'teameet-empty-v1' || guide.getCell('B1').value !== id || !ws ||
    header.some((v, i) => ws.getCell(1, i + 1).value !== v)) throw new Error('이 대회의 빈 대진 양식을 선택해 주세요.');
  const keys = new Set<string>(), refs = new Set<string>(), groups = new Map<string, string>();
  const fixtures: { key: string; phase: string; group: string; round: string; homeSource?: string; awaySource?: string }[] = [];
  ws.eachRow((row, n) => {
    if (n === 1) return;
    const [key, phase, group, round, homeSource, awaySource] = header.map((_, i) => {
      const v = row.getCell(i + 1).value;
      if (v == null) return '';
      if (typeof v !== 'string' && typeof v !== 'number') throw new Error(n + '행은 문자나 숫자로 입력해 주세요.');
      return String(v).trim();
    });
    if (!/^[A-Za-z0-9_-]{1,40}$/.test(key) || keys.has(key) || !phases.includes(phase) || !group || group.length > 60 || !round || round.length > 40 ||
      (groups.has(group) && groups.get(group) !== phase) || (format === 'league' && phase !== 'group') || (format === 'knockout' && phase === 'group')) throw new Error(n + '행의 경기 코드·단계·라운드를 확인해 주세요.');
    for (const ref of [homeSource, awaySource].filter(Boolean)) {
      if (!/^[A-Za-z0-9_-]{1,40}:(WINNER|LOSER)$/.test(ref) || !keys.has(ref.split(':')[0]) || refs.has(ref) || phase === 'group') throw new Error(n + '행의 선행 경기 연결을 확인해 주세요.');
      refs.add(ref);
    }
    keys.add(key); groups.set(group, phase);
    fixtures.push({ key, phase, group, round, ...(homeSource ? { homeSource } : {}), ...(awaySource ? { awaySource } : {}) });
  });
  if (!fixtures.length || fixtures.length > 240) throw new Error('1~240경기를 입력해 주세요.');
  return fixtures;
}
