/**
 * 행 클릭(onRowClick) 계약. 데스크톱 <tr>에만 배선돼 있고 <lg 모바일 카드 스택에는
 * 없어서, 모바일(본무대)에서는 어느 목록도 행으로 상세 진입이 안 됐다 — 카드에도
 * 같은 계약을 배선하면서 그 계약을 여기 고정한다.
 *
 * jsdom 은 미디어쿼리로 숨겨진 데스크톱 표와 모바일 카드를 둘 다 렌더하므로,
 * 모바일 검증은 <ul role="list"> 안쪽으로 스코프를 좁혀서 본다.
 */
import { fireEvent, render, screen, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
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
