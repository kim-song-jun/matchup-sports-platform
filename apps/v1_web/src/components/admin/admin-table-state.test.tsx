import { describe, expect, it } from 'vitest';
import {
  ADMIN_TABLE_MAX_COL_WIDTH,
  ADMIN_TABLE_MIN_COL_WIDTH,
  clampColumnWidth,
  compareAdminValues,
  extractReactText,
  parseSortableScalar,
  reconcileColumnOrder,
  reorderKeys,
  sortAdminRows,
} from './admin-table-state';

function PropOnlyText({ text }: { text: string }) {
  return <>{text}</>;
}

function PropOnlyLabel({ label }: { label: string }) {
  return <>{label}</>;
}

describe('admin-table-state 순수 유틸', () => {
  it('ReactNode에서 중첩 텍스트 및 text/label prop을 안전하게 추출한다', () => {
    expect(extractReactText('서울 오픈')).toBe('서울 오픈');
    expect(extractReactText(42)).toBe('42');
    expect(extractReactText(null)).toBe('');
    expect(extractReactText(<PropOnlyText text="1,234" />)).toBe('1,234');
    expect(extractReactText(<PropOnlyLabel label="진행 중" />)).toBe('진행 중');
    expect(
      extractReactText(
        <div>
          <span>10,000원</span>
          <strong>확정</strong>
        </div>,
      ),
    ).toBe('10,000원 확정');
  });

  it('한국어 금액·단위 숫자·천단위 소수·무료를 숫자 크기로 정렬하고 빈 값은 항상 아래로 보낸다', () => {
    const fees = ['100,000원', '—', '무료', '20,000원', null];
    const asc = [...fees].sort((a, b) => compareAdminValues(a, b, 'asc'));
    expect(asc).toEqual(['무료', '20,000원', '100,000원', '—', null]);

    const desc = [...fees].sort((a, b) => compareAdminValues(a, b, 'desc'));
    expect(desc).toEqual(['100,000원', '20,000원', '무료', '—', null]);

    const decimals = ['1,234.56원', '999.9원', '1,234.5원'];
    expect([...decimals].sort((a, b) => compareAdminValues(a, b, 'asc'))).toEqual([
      '999.9원',
      '1,234.5원',
      '1,234.56원',
    ]);

    const counts = ['12팀', '3팀', '20팀'];
    expect([...counts].sort((a, b) => compareAdminValues(a, b, 'asc'))).toEqual(['3팀', '12팀', '20팀']);
  });

  it('ISO 날짜와 한국어 단축 날짜를 시간순으로 정렬하고 버전 문자열은 날짜로 오인하지 않는다', () => {
    expect(parseSortableScalar('10.2.3').kind).toBe('string');
    expect(parseSortableScalar('2026.05.01').kind).toBe('date');
    expect(parseSortableScalar('26.05.01').kind).toBe('date');
    const iso = ['2027-01-10T10:00:00Z', '2026-12-31T15:00:00Z', '2027-01-02T08:00:00Z'];
    expect([...iso].sort((a, b) => compareAdminValues(a, b, 'asc'))).toEqual([
      '2026-12-31T15:00:00Z',
      '2027-01-02T08:00:00Z',
      '2027-01-10T10:00:00Z',
    ]);

    const shortKo = ['12.31 15:19', '1.10 10:00', '5.23 09:00'];
    expect([...shortKo].sort((a, b) => compareAdminValues(a, b, 'asc'))).toEqual([
      '1.10 10:00',
      '5.23 09:00',
      '12.31 15:19',
    ]);
  });

  it('컬럼 너비를 최소/최대 범위로 제한한다', () => {
    expect(clampColumnWidth(20)).toBe(ADMIN_TABLE_MIN_COL_WIDTH);
    expect(clampColumnWidth(999)).toBe(ADMIN_TABLE_MAX_COL_WIDTH);
    expect(clampColumnWidth(185.6)).toBe(186);
  });

  it('저장된 컬럼 순서를 현재 컬럼 목록에 맞춰 정합화한다', () => {
    expect(reconcileColumnOrder(['c', 'removed', 'a'], ['a', 'b', 'c', 'd'])).toEqual(['c', 'a', 'b', 'd']);
    expect(reconcileColumnOrder(undefined, ['a', 'b'])).toEqual(['a', 'b']);
  });

  it('컬럼 위치를 좌/우 지정 방향에 따라 정확히 이동한다', () => {
    expect(reorderKeys(['a', 'b', 'c', 'd'], 'c', 'a', 'left')).toEqual(['c', 'a', 'b', 'd']);
    expect(reorderKeys(['a', 'b', 'c', 'd'], 'a', 'c', 'right')).toEqual(['b', 'c', 'a', 'd']);
    expect(reorderKeys(['a', 'b', 'c'], 'a', 'c')).toEqual(['b', 'c', 'a']);
  });

  it('sortAdminRows는 행당 1회만 값을 추출(Schwartzian)하고 동점 행의 원래 순서를 보존한다', () => {
    const rows = [
      { id: 'r1', fee: '30,000원' },
      { id: 'r2', fee: '10,000원' },
      { id: 'r3', fee: '30,000원' },
      { id: 'r4', fee: null as string | null },
    ];
    let extractCalls = 0;
    const asc = sortAdminRows(
      rows,
      (row) => {
        extractCalls += 1;
        return row.fee;
      },
      'asc',
    );
    expect(extractCalls).toBe(rows.length);
    expect(asc.map((r) => r.id)).toEqual(['r2', 'r1', 'r3', 'r4']);

    const desc = sortAdminRows(rows, (row) => row.fee, 'desc');
    expect(desc.map((r) => r.id)).toEqual(['r1', 'r3', 'r2', 'r4']);
  });
});
