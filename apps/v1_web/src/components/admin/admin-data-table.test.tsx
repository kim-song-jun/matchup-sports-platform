/**
 * 행 클릭(onRowClick) 계약. 데스크톱 <tr>에만 배선돼 있고 <lg 모바일 카드 스택에는
 * 없어서, 모바일(본무대)에서는 어느 목록도 행으로 상세 진입이 안 됐다 — 카드에도
 * 같은 계약을 배선하면서 그 계약을 여기 고정한다.
 *
 * jsdom 은 미디어쿼리로 숨겨진 데스크톱 표와 모바일 카드를 둘 다 렌더하므로,
 * 모바일 검증은 <ul role="list"> 안쪽으로 스코프를 좁혀서 본다.
 */
import { fireEvent, render, screen, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { AdminDataTable } from './admin-data-table';

interface Row {
  id: string;
  title: string;
}

const columns = [{ key: 'title', header: '제목', render: (row: Row) => row.title }];
const rows: Row[] = [{ id: 'r1', title: '첫 행' }];

function mobileCard() {
  const list = screen.getByRole('list');
  return within(list).getAllByRole('button', { name: '첫 행 상세 보기' })[0];
}

describe('AdminDataTable onRowClick', () => {
  it('모바일 카드도 role=button + 라벨을 갖고 클릭하면 onRowClick 이 호출된다', () => {
    const onRowClick = vi.fn();
    render(
      <AdminDataTable<Row>
        columns={columns}
        rows={rows}
        keyExtractor={(row) => row.id}
        onRowClick={onRowClick}
        rowClickLabel={(row) => `${row.title} 상세 보기`}
      />,
    );
    fireEvent.click(mobileCard());
    expect(onRowClick).toHaveBeenCalledWith(rows[0]);
  });

  it('키보드 Enter 로도 카드 행 진입이 된다', () => {
    const onRowClick = vi.fn();
    render(
      <AdminDataTable<Row>
        columns={columns}
        rows={rows}
        keyExtractor={(row) => row.id}
        onRowClick={onRowClick}
        rowClickLabel={(row) => `${row.title} 상세 보기`}
      />,
    );
    fireEvent.keyDown(mobileCard(), { key: 'Enter' });
    expect(onRowClick).toHaveBeenCalledTimes(1);
  });

  it('액션 버튼 클릭은 행 클릭으로 전파되지 않는다 — 버튼을 눌렀는데 상세로 이동하면 안 된다', () => {
    const onRowClick = vi.fn();
    const onAction = vi.fn();
    render(
      <AdminDataTable<Row>
        columns={columns}
        rows={rows}
        keyExtractor={(row) => row.id}
        onRowClick={onRowClick}
        rowClickLabel={(row) => `${row.title} 상세 보기`}
        renderActions={() => (
          <button type="button" onClick={onAction}>
            상태 변경
          </button>
        )}
      />,
    );
    // 데스크톱 표 + 모바일 카드 양쪽의 액션 버튼 전부 — 어느 쪽에서도 전파되면 안 된다.
    for (const button of screen.getAllByRole('button', { name: '상태 변경' })) {
      fireEvent.click(button);
    }
    expect(onAction).toHaveBeenCalledTimes(2);
    expect(onRowClick).not.toHaveBeenCalled();
  });

  it('onRowClick 이 없으면 카드는 눌리는 요소가 아니다', () => {
    render(<AdminDataTable<Row> columns={columns} rows={rows} keyExtractor={(row) => row.id} />);
    const list = screen.getByRole('list');
    expect(within(list).queryByRole('button')).not.toBeInTheDocument();
  });
});

describe('AdminDataTable 데스크톱 표 폭', () => {
  // 기본값을 바꾸면 이 표를 쓰는 어드민 화면 전부의 열 배치가 함께 바뀐다.
  it('기본은 콘텐츠 폭(w-max)이고, fitContainer 를 켜면 카드 폭(w-full)에 맞춘다', () => {
    const { rerender } = render(
      <AdminDataTable<Row> columns={columns} rows={rows} keyExtractor={(row) => row.id} />,
    );
    expect(screen.getByRole('table')).toHaveClass('w-max');
    expect(screen.getByRole('table')).not.toHaveClass('w-full');

    rerender(<AdminDataTable<Row> columns={columns} rows={rows} keyExtractor={(row) => row.id} fitContainer />);
    expect(screen.getByRole('table')).toHaveClass('w-full');
    expect(screen.getByRole('table')).not.toHaveClass('w-max');
  });
});

describe('AdminDataTable rowTone', () => {
  // 한쪽만 두꺼운 색 띠(R-K3)는 상태를 색으로만 말한다 — 상태는 열의 글자가 맡고 행은 배경 틴트만 쓴다.
  it.each(['active', 'danger', 'warning'] as const)('rowTone=%s 는 배경 틴트만 쓰고 한쪽 색 띠를 만들지 않는다 — 상태는 글자로 남는다', (tone) => {
    const { container } = render(
      <AdminDataTable<{ id: string; name: string; status: string }>
        columns={[
          { key: 'n', header: '이름', render: (row) => row.name },
          { key: 's', header: '상태', render: (row) => row.status },
        ]}
        rows={[{ id: 'a', name: '가', status: '취소됨' }]}
        keyExtractor={(row) => row.id}
        rowTone={() => tone}
      />,
    );
    expect(screen.getAllByText('취소됨').length).toBeGreaterThan(0);
    for (const element of container.querySelectorAll('tr, td, li')) expect(element.className).not.toMatch(/border-l-/);
    const expectedClass =
      tone === 'active'
        ? 'bg-[var(--blue50)]/45'
        : tone === 'danger'
          ? 'bg-[var(--red50)]/30'
          : 'bg-[var(--tint-orange)]/45';
    expect(container.querySelector('tbody tr')!.className).toContain(expectedClass);
    expect(container.querySelector('li')!.className).toContain(expectedClass);
  });

  it('기본값은 stickyActions=false 라 작업 셀이 sticky 나 세로 경계선으로 분리되지 않는다', () => {
    const { container } = render(
      <AdminDataTable<Row>
        columns={columns}
        rows={rows}
        keyExtractor={(row) => row.id}
        renderActions={() => <button type="button">보기</button>}
      />,
    );
    for (const cell of container.querySelectorAll('th, td')) {
      expect(cell.className).not.toContain('sticky');
      expect(cell.className).not.toContain('border-l');
    }
  });

  it('stickyActions=true 면 작업 셀이 오른쪽에 sticky 로 고정된다', () => {
    const { container } = render(
      <AdminDataTable<Row>
        columns={columns}
        rows={rows}
        keyExtractor={(row) => row.id}
        stickyActions
        renderActions={() => <button type="button">보기</button>}
      />,
    );
    expect(container.querySelectorAll('th.sticky, td.sticky').length).toBeGreaterThan(0);
  });

  it('에러 상태에서는 다시 시도하기 버튼과 헤어라인 경계를 렌더한다', () => {
    const onRetry = vi.fn();
    const { container } = render(
      <AdminDataTable<Row>
        columns={columns}
        rows={[]}
        keyExtractor={(row) => row.id}
        error="불러오지 못했어요."
        onRetry={onRetry}
      />,
    );
    expect(container.firstElementChild?.className).toContain('border-y');
    fireEvent.click(screen.getByRole('button', { name: '다시 시도하기' }));
    expect(onRetry).toHaveBeenCalledTimes(1);
  });
});

describe('AdminDataTable renderMobileCard', () => {
  it('renderMobileCard 가 주어지면 모바일 목록에서 기본 dl 스택 대신 커스텀 카드를 렌더한다', () => {
    render(
      <AdminDataTable<Row>
        columns={columns}
        rows={rows}
        keyExtractor={(row) => row.id}
        renderMobileCard={(row) => <div data-testid="custom-mobile-card">{row.title} 컴팩트</div>}
      />,
    );
    const list = screen.getByRole('list');
    expect(within(list).getByTestId('custom-mobile-card')).toHaveTextContent('첫 행 컴팩트');
    expect(list.querySelector('dl')).toBeNull();
  });
});

describe('AdminDataTable 기본 밀도', () => {
  it('데스크톱 머리·셀 여백은 어드민 변수에서 오고, 변수가 없는 운영자 화면에서는 예전 여백(14px·12px)으로 돌아간다', () => {
    render(<AdminDataTable<Row> columns={columns} rows={rows} keyExtractor={(row) => row.id} />);
    const table = screen.getByRole('table');
    const header = within(table).getByRole('columnheader');
    const cell = within(table).getByRole('cell');
    expect(header).toHaveClass('px-[var(--admin-cell-px,0.875rem)]', 'py-[var(--admin-head-py,0.75rem)]');
    expect(cell).toHaveClass('px-[var(--admin-cell-px,0.875rem)]', 'py-[var(--admin-cell-py,0.875rem)]');
  });
});

describe('AdminDataTable 정렬 및 일괄 선택', () => {
  const twoRows: Row[] = [
    { id: 'r1', title: '가나다' },
    { id: 'r2', title: '마바사' },
  ];

  it('sortable 컬럼은 aria-sort 를 노출하고 클릭 시 asc/desc 방향을 토글한다', () => {
    const onSortChange = vi.fn();
    const { rerender } = render(
      <AdminDataTable<Row>
        columns={[{ key: 'title', header: '제목', sortable: true, render: (row) => row.title }]}
        rows={twoRows}
        keyExtractor={(row) => row.id}
        sortKey="title"
        sortDirection="asc"
        onSortChange={onSortChange}
      />,
    );

    const header = within(screen.getByRole('table')).getByRole('columnheader', { name: '제목' });
    expect(header).toHaveAttribute('aria-sort', 'ascending');
    fireEvent.click(within(header).getByRole('button', { name: '제목' }));
    expect(onSortChange).toHaveBeenCalledWith('title', 'desc');

    rerender(
      <AdminDataTable<Row>
        columns={[{ key: 'title', header: '제목', sortable: true, render: (row) => row.title }]}
        rows={twoRows}
        keyExtractor={(row) => row.id}
        sortKey="title"
        sortDirection="desc"
        onSortChange={onSortChange}
      />,
    );
    expect(within(screen.getByRole('table')).getByRole('columnheader', { name: '제목' })).toHaveAttribute('aria-sort', 'descending');
  });

  it('일괄 선택 시 상단 툴바와 전체 선택이 동작하고 체크박스 클릭은 onRowClick 으로 전파되지 않는다', () => {
    const onSelectionChange = vi.fn();
    const onRowClick = vi.fn();
    render(
      <AdminDataTable<Row>
        columns={columns}
        rows={twoRows}
        keyExtractor={(row) => row.id}
        selectable
        selectedKeys={['r1']}
        onSelectionChange={onSelectionChange}
        onRowClick={onRowClick}
        rowClickLabel={(row) => row.title}
        bulkActions={<button type="button">일괄 승인</button>}
      />,
    );

    const region = screen.getByRole('region', { name: '선택된 항목 작업' });
    expect(within(region).getByText('1건 선택됨')).toBeInTheDocument();
    expect(within(region).getByRole('button', { name: '일괄 승인' })).toBeInTheDocument();

    const table = screen.getByRole('table');
    fireEvent.click(within(table).getByRole('checkbox', { name: '마바사 선택' }));
    expect(onSelectionChange).toHaveBeenCalledWith(['r1', 'r2']);
    expect(onRowClick).not.toHaveBeenCalled();

    fireEvent.click(within(table).getByRole('checkbox', { name: '현재 목록 전체 선택' }));
    expect(onSelectionChange).toHaveBeenCalledWith(['r1', 'r2']);

    // 모바일 영역에도 44px 터치 타깃의 전체 선택 및 개별 선택 라벨이 존재한다
    const allSelectAlls = screen.getAllByRole('checkbox', { name: '현재 목록 전체 선택' });
    expect(allSelectAlls.length).toBeGreaterThanOrEqual(2);
    const mobileList = screen.getByRole('list');
    expect(within(mobileList).getByRole('checkbox', { name: '마바사 선택' }).closest('label')).toHaveClass('min-h-[44px]');

    fireEvent.click(within(region).getByRole('button', { name: '선택 해제' }));
    expect(onSelectionChange).toHaveBeenCalledWith([]);
  });
});

describe('AdminDataTable Power-Grid (내장 정렬 · 너비 조절 · 순서 변경 · 컬럼 설정)', () => {
  interface Item {
    id: string;
    name: string;
    fee: number;
    teams: number;
  }

  const gridCols = [
    { key: 'name', header: '대회명', render: (r: Item) => r.name },
    {
      key: 'fee',
      header: '참가비',
      align: 'right' as const,
      sortValue: (r: Item) => r.fee,
      render: (r: Item) => (r.fee === 0 ? '무료' : `${r.fee.toLocaleString('ko-KR')}원`),
    },
    { key: 'teams', header: '참가팀', align: 'center' as const, render: (r: Item) => `${r.teams}팀` },
  ];

  const gridRows: Item[] = [
    { id: '1', name: '다 대회', fee: 100000, teams: 12 },
    { id: '2', name: '가 대회', fee: 0, teams: 3 },
    { id: '3', name: '나 대회', fee: 20000, teams: 20 },
  ];

  beforeEach(() => {
    window.localStorage.clear();
  });

  it('onSortChange 없이도 모든 컬럼 헤더 클릭으로 오름차순 → 내림차순 → 해제가 동작한다', () => {
    render(<AdminDataTable<Item> tableId="test-sort" columns={gridCols} rows={gridRows} keyExtractor={(r) => r.id} />);
    const table = screen.getByRole('table');
    const feeHeader = within(table).getByRole('columnheader', { name: '참가비' });

    expect(feeHeader).toHaveAttribute('aria-sort', 'none');

    // 1st click: asc (무료 -> 20,000원 -> 100,000원)
    fireEvent.click(within(feeHeader).getByRole('button', { name: '참가비' }));
    expect(feeHeader).toHaveAttribute('aria-sort', 'ascending');
    const ascNames = within(table)
      .getAllByRole('row')
      .slice(1)
      .map((tr) => within(tr).getAllByRole('cell')[0].textContent);
    expect(ascNames).toEqual(['가 대회', '나 대회', '다 대회']);

    // 2nd click: desc (100,000원 -> 20,000원 -> 무료)
    fireEvent.click(within(feeHeader).getByRole('button', { name: '참가비' }));
    expect(feeHeader).toHaveAttribute('aria-sort', 'descending');
    const descNames = within(table)
      .getAllByRole('row')
      .slice(1)
      .map((tr) => within(tr).getAllByRole('cell')[0].textContent);
    expect(descNames).toEqual(['다 대회', '나 대회', '가 대회']);

    // 3rd click: none (original order restored)
    fireEvent.click(within(feeHeader).getByRole('button', { name: '참가비' }));
    expect(feeHeader).toHaveAttribute('aria-sort', 'none');
    const origNames = within(table)
      .getAllByRole('row')
      .slice(1)
      .map((tr) => within(tr).getAllByRole('cell')[0].textContent);
    expect(origNames).toEqual(['다 대회', '가 대회', '나 대회']);
  });

  it('컬럼 경계선 드래그로 너비를 조절하고 2차 축소·원복·취소 및 더블클릭 초기화를 일관되게 처리한다', () => {
    const { container } = render(
      <AdminDataTable<Item> tableId="test-resize" columns={gridCols} rows={gridRows} keyExtractor={(r) => r.id} />,
    );
    const table = screen.getByRole('table');
    const nameHeader = within(table).getByRole('columnheader', { name: '대회명' });
    const resizer = container.querySelector('[data-col-resize="name"]') as HTMLElement;
    expect(resizer).toBeTruthy();

    // jsdom에는 PointerEvent가 없어 clientX가 보존되는 MouseEvent로 pointer 이벤트를 발송한다.
    // jsdom width=0 fallback은 140px -> +60px 드래그 시 200px
    fireEvent(resizer, new MouseEvent('pointerdown', { bubbles: true, cancelable: true, clientX: 100 }));
    fireEvent(window, new MouseEvent('pointermove', { bubbles: true, clientX: 160 }));
    fireEvent(window, new MouseEvent('pointerup', { bubbles: true }));
    expect(nameHeader.style.width).toBe('200px');
    expect(table.style.getPropertyValue('--tm-col-w-name')).toBe('200px');

    // <td>는 고정 min-width를 두지 않고 CSS 변수로 폭을 받아 2차 축소 드래그를 막지 않는다.
    const firstNameCell = within(table).getAllByRole('row')[1].querySelector('td') as HTMLElement;
    expect(firstNameCell.style.minWidth).toBe('');

    // 200px -> 260px -> 다시 200px로 되돌려 놓아도(React bail-out) DOM 폭이 260px에 남지 않고 200px로 flush된다.
    fireEvent(resizer, new MouseEvent('pointerdown', { bubbles: true, cancelable: true, clientX: 100 }));
    fireEvent(window, new MouseEvent('pointermove', { bubbles: true, clientX: 160 }));
    fireEvent(window, new MouseEvent('pointermove', { bubbles: true, clientX: 100 }));
    fireEvent(window, new MouseEvent('pointerup', { bubbles: true }));
    expect(nameHeader.style.width).toBe('200px');
    expect(table.style.getPropertyValue('--tm-col-w-name')).toBe('200px');

    // pointercancel 시 드래그 중 임시 폭은 커밋하지 않고 직전 200px로 복원한다.
    fireEvent(resizer, new MouseEvent('pointerdown', { bubbles: true, cancelable: true, clientX: 100 }));
    fireEvent(window, new MouseEvent('pointermove', { bubbles: true, clientX: 40 }));
    fireEvent(window, new MouseEvent('pointercancel', { bubbles: true }));
    expect(nameHeader.style.width).toBe('200px');
    expect(table.style.getPropertyValue('--tm-col-w-name')).toBe('200px');

    // 2차 축소 드래그(200px -> 120px) 커밋
    fireEvent(resizer, new MouseEvent('pointerdown', { bubbles: true, cancelable: true, clientX: 100 }));
    fireEvent(window, new MouseEvent('pointermove', { bubbles: true, clientX: 20 }));
    fireEvent(window, new MouseEvent('pointerup', { bubbles: true }));
    expect(nameHeader.style.width).toBe('120px');
    expect(table.style.getPropertyValue('--tm-col-w-name')).toBe('120px');

    // 더블클릭 시 기본 너비 복원
    fireEvent.doubleClick(resizer);
    expect(nameHeader.style.width).toBe('');
    expect(table.style.getPropertyValue('--tm-col-w-name')).toBe('');
  });

  it('컬럼 설정 팝오버로 순서 이동·표시/숨김·전체 초기화를 수행하고 마지막 1개 컬럼 숨김은 차단한다', () => {
    render(<AdminDataTable<Item> tableId="test-columns" columns={gridCols} rows={gridRows} keyExtractor={(r) => r.id} />);
    const table = screen.getByRole('table');
    const getHeaders = () => within(table).getAllByRole('columnheader').map((th) => th.textContent?.trim());

    expect(getHeaders()).toEqual(['대회명', '참가비', '참가팀']);

    fireEvent.click(screen.getByRole('button', { name: '컬럼 설정' }));
    const dialog = screen.getByRole('dialog', { name: '테이블 컬럼 설정' });

    // 참가비를 왼쪽으로 이동 -> ['참가비', '대회명', '참가팀']
    fireEvent.click(within(dialog).getByRole('button', { name: '참가비 왼쪽으로 이동' }));
    expect(getHeaders()).toEqual(['참가비', '대회명', '참가팀']);

    // 참가팀 숨기기
    const teamsCheckbox = within(dialog).getByRole('checkbox', { name: '참가팀' });
    fireEvent.click(teamsCheckbox);
    expect(getHeaders()).toEqual(['참가비', '대회명']);

    // 대회명도 숨기면 남은 1개(참가비)는 체크박스가 비활성화된다
    fireEvent.click(within(dialog).getByRole('checkbox', { name: '대회명' }));
    expect(getHeaders()).toEqual(['참가비']);
    expect(within(dialog).getByRole('checkbox', { name: '참가비' })).toBeDisabled();

    // 모든 설정 초기화
    fireEvent.click(within(dialog).getByRole('button', { name: '모든 설정 초기화' }));
    expect(getHeaders()).toEqual(['대회명', '참가비', '참가팀']);
  });

  it('헤더 드래그 시 left/right data-drop-side가 정확히 계산되고 인접 열 경계에서 지워지지 않으며 드롭 시 순서가 바뀐다', () => {
    render(<AdminDataTable<Item> tableId="test-dnd" columns={gridCols} rows={gridRows} keyExtractor={(r) => r.id} />);
    const table = screen.getByRole('table');
    const getHeaders = () => within(table).getAllByRole('columnheader').map((th) => th.textContent?.trim());
    const nameTh = within(table).getByRole('columnheader', { name: '대회명' });
    const feeTh = within(table).getByRole('columnheader', { name: '참가비' });
    const teamsTh = within(table).getByRole('columnheader', { name: '참가팀' });

    const mockRect = (left: number, width: number): DOMRect =>
      ({ left, right: left + width, width, top: 0, bottom: 40, height: 40, x: left, y: 0, toJSON: () => ({}) }) as DOMRect;
    vi.spyOn(nameTh, 'getBoundingClientRect').mockReturnValue(mockRect(0, 100));
    vi.spyOn(feeTh, 'getBoundingClientRect').mockReturnValue(mockRect(100, 100));
    vi.spyOn(teamsTh, 'getBoundingClientRect').mockReturnValue(mockRect(200, 100));

    fireEvent.dragStart(nameTh);
    expect(nameTh).toHaveAttribute('data-dragging', 'true');

    // jsdom에는 DragEvent가 없어 clientX·relatedTarget이 보존되는 MouseEvent로 dragover/dragleave를 발송한다.
    // feeTh 중심(150) 왼쪽(120) -> left, teamsTh 중심(250) 오른쪽(280) -> right
    fireEvent(feeTh, new MouseEvent('dragover', { bubbles: true, cancelable: true, clientX: 120 }));
    expect(feeTh).toHaveAttribute('data-drop-side', 'left');
    fireEvent(teamsTh, new MouseEvent('dragover', { bubbles: true, cancelable: true, clientX: 280 }));
    expect(feeTh).not.toHaveAttribute('data-drop-side');
    expect(teamsTh).toHaveAttribute('data-drop-side', 'right');
    fireEvent(feeTh, new MouseEvent('dragleave', { bubbles: true, relatedTarget: teamsTh }));
    expect(teamsTh).toHaveAttribute('data-drop-side', 'right');

    fireEvent.drop(teamsTh);
    expect(nameTh).not.toHaveAttribute('data-dragging');
    expect(teamsTh).not.toHaveAttribute('data-drop-side');
    expect(getHeaders()).toEqual(['참가비', '참가팀', '대회명']);
  });
});
