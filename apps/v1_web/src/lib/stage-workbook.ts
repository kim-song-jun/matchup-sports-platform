import { addWorkbookExample } from './workbook-example';
import { Workbook, type Worksheet } from 'exceljs';
import type { CompetitionStage, StagePlan, StagePlanView, StagePool, StageSource } from '@/types/stage-plan';

const poolHeader = ['단계 코드', '단계명', '편성 코드', '편성명', '경기 방식', '팀 수', '회전 수'];
const sourceHeader = ['대상 편성 코드', '자리 번호', '출처 편성 코드 (여러 조는 쉼표)', '조 순위', '조 간 비교 순위'];
const codePattern = /^[a-zA-Z0-9_-]{1,40}$/;

function table(book: Workbook, name: string, columns: string[]) {
  const ws = book.addWorksheet(name, { views: [{ state: 'frozen', ySplit: 1 }] });
  ws.columns = columns.map(label => ({ width: Math.max(18, label.length * 2 + 2) }));
  ws.addRow(columns).font = { bold: true };
  return ws;
}

export function writeStageWorkbook(id: string, view: StagePlanView) {
  const book = new Workbook();
  const pools = table(book, '단계 편성', poolHeader);
  const sources = table(book, '자리별 진출', sourceHeader);
  for (const stage of view.config.stages) for (const p of stage.pools) {
    pools.addRow([stage.key, stage.name, p.key, p.name, p.format === 'league' ? '풀리그' : '토너먼트', p.capacity, p.legs]);
    p.sources.forEach((s, index) => sources.addRow([p.key, index + 1,
      s.directEntry ? '직행' : (s.comparisonPoolKeys ?? [s.poolKey]).join(','), s.directEntry ? '' : s.rank, s.comparisonPosition ?? '']));
  }
  const info = book.addWorksheet('사용 안내');
  info.columns = [{ width: 85 }, { width: 40 }, { width: 16 }];
  info.addRow(['teameet-stage-v1', id, view.revision]);
  info.addRow(['첫 단계는 직접 배정해요. 다음 단계는 자리마다 이전 편성 코드와 순위를 입력하세요.']);
  info.addRow(['예: A,B / 2 / 1 → A조와 B조 2위 중 성적이 높은 첫 번째 팀']);
  info.addRow(['새 편성은 단계 편성 시트 끝에 추가하세요. 생성된 대회에서는 자리별 진출만 수정할 수 있어요.']);
  info.addRow(['자동 진출은 대회의 자동 배정 설정을 따라요. 동률은 운영자가 결정해요.']);
  info.addRow(['자리 번호는 대상 편성에서 1부터 세요. 단일 조의 순위는 비교 순위를 비우고, 조 간 비교는 1부터 입력하세요.']);
  info.addRow(['직행 자리는 출처에 직행을 쓰고 두 순위를 비우세요. 이미 만든 대진은 편성 구조를 유지하세요.']);
  info.addRow(['예시 시트의 A와 B는 이전 단계 편성 코드예요. 운영 중인 대회의 코드로 바꿔 입력하세요.']);
  addWorkbookExample(book, '단계 편성 예시', poolHeader, [
    ['pre', '예선', 'A', 'A조', '풀리그', 4, 1], ['pre', '예선', 'B', 'B조', '풀리그', 4, 1],
    ['main', '결선', 'K', '4강', '토너먼트', 4, 1],
  ]);
  addWorkbookExample(book, '자리별 진출 예시', sourceHeader, [
    ['K', 1, 'A', 1, ''], ['K', 2, 'A,B', 2, 2],
    ['K', 3, 'B', 1, ''], ['K', 4, 'A,B', 2, 1],
  ]);
  return book;
}

function rows(book: Workbook, name: string, header: string[]) {
  const ws = book.getWorksheet(name);
  if (!ws || header.some((h, i) => ws.getCell(1, i + 1).value !== h)) throw new Error(name + ' 시트의 첫 행을 확인해 주세요.');
  return ws;
}

function values(ws: Worksheet, n: number, length: number) {
  return Array.from({ length }, (_, i) => {
    const v = ws.getCell(n, i + 1).value;
    if (v == null) return '';
    if (typeof v === 'number' || typeof v === 'string') return String(v).trim();
    throw new Error(ws.name + ' ' + n + '행에는 문자나 숫자를 입력해 주세요.');
  });
}

export function readStageWorkbook(book: Workbook, id: string, view: StagePlanView) {
  const info = book.getWorksheet('사용 안내');
  if (info?.getCell('A1').value !== 'teameet-stage-v1' || info.getCell('B1').value !== id || info.getCell('C1').value !== view.revision)
    throw new Error('현재 대회의 최신 단계 양식을 내려받아 주세요.');
  const generated = view.pools.some(p => p.generated);
  const previous = new Map(view.config.stages.flatMap(s => s.pools.map(p => [p.key, p] as const)));
  const stages = new Map<string, CompetitionStage>();
  const pools = new Map<string, StagePool>();
  const changes: string[] = [];
  const structure = rows(book, '단계 편성', poolHeader);
  structure.eachRow((_, n) => {
    if (n === 1) return;
    const [stageKey, stageName, key, name, kind, seats, rounds] = values(structure, n, 7);
    const capacity = Number(seats), legs = Number(rounds);
    if (![key, stageKey].every(k => codePattern.test(k)) || !name || !stageName || pools.has(key) || !['풀리그', '토너먼트'].includes(kind)
      || !Number.isInteger(capacity) || capacity < 2 || capacity > 128 || (legs !== 1 && legs !== 2)) throw new Error('단계 편성 ' + n + '행의 코드·이름·경기 방식을 확인해 주세요.');
    const stage = stages.get(stageKey) ?? { key: stageKey, name: stageName, pools: [] };
    if (stage.name !== stageName) throw new Error(n + '행의 단계명이 같은 단계 코드의 이름과 달라요.');
    const pool: StagePool = { ...previous.get(key), key, name, format: kind === '풀리그' ? 'league' : 'knockout', capacity, legs, sources: [] };
    stage.pools.push(pool); stages.set(stageKey, stage); pools.set(key, pool);
  });
  const plan: StagePlan = { ...view.config, stages: [...stages.values()] };
  const shape = (p: StagePlan) => JSON.stringify(p.stages.map(s => [s.key, s.name, s.pools.map(v => [v.key, v.name, v.format, v.capacity, v.legs])]));
  if (generated && shape(plan) !== shape(view.config)) throw new Error('이미 생성된 대진에서는 자리별 진출만 변경할 수 있어요.');
  const order = new Map(plan.stages.flatMap((s, i) => s.pools.map(p => [p.key, i] as const)));
  const sourceSheet = rows(book, '자리별 진출', sourceHeader);
  sourceSheet.eachRow((_, n) => {
    if (n === 1) return;
    const [key, seat, from, standing, pos] = values(sourceSheet, n, 5);
    const target = pools.get(key), position = Number(seat), rank = Number(standing);
    const fail = () => new Error('자리별 진출 ' + n + '행의 대상 자리·출처·순위를 확인해 주세요.');
    if (!target || !order.get(key) || !Number.isInteger(position) || position < 1 || position > target.capacity || target.sources[position - 1]) throw fail();
    let source: StageSource;
    if (from === '직행' && !standing && !pos) source = { poolKey: '', rank: 1, directEntry: true };
    else {
      const keys = from.split(',').map(v => v.trim());
      if (!Number.isInteger(rank) || rank < 1 || keys.some(k => !pools.has(k) || order.get(k)! >= order.get(key)! || rank > pools.get(k)!.capacity)) throw fail();
      if (keys.length === 1 && !pos) source = { poolKey: keys[0], rank };
      else {
        const comparisonPosition = Number(pos);
        if (keys.length < 2 || new Set(keys).size !== keys.length || !Number.isInteger(comparisonPosition) || comparisonPosition < 1 || comparisonPosition > keys.length ||
          keys.some(k => pools.get(k)?.format !== 'league' || order.get(k) !== order.get(keys[0]))) throw fail();
        source = { poolKey: keys[0], rank, comparisonPoolKeys: keys, comparisonPosition };
      }
    }
    const prior = previous.get(key)?.sources[position - 1];
    const label = (s?: StageSource) => !s ? '미지정' : s.directEntry ? '직행' : (s.comparisonPoolKeys ?? [s.poolKey]).join(',') + ' ' + s.rank + '위' + (s.comparisonPosition ? ' 중 ' + s.comparisonPosition + '위' : '');
    if (label(prior) === label(source) && prior) target.sources[position - 1] = prior;
    else {
      target.sources[position - 1] = source;
      changes.push(target.name + ' ' + seat + '번 자리 · ' + label(prior) + ' → ' + label(source));
    }
  });
  for (const stage of plan.stages.slice(1)) for (const pool of stage.pools) {
    if (pool.sources.filter(Boolean).length !== pool.capacity) throw new Error(pool.name + '의 모든 자리 출처를 입력해 주세요.');
  }
  if (!plan.stages.length) throw new Error('단계 편성을 입력해 주세요.');
  if (!generated) changes.unshift(...plan.stages.flatMap(s => s.pools.map(p => s.name + ' · ' + p.name + ' ' + p.capacity + '팀')));
  return { plan, changes, generated, expectedRevision: view.revision };
}
