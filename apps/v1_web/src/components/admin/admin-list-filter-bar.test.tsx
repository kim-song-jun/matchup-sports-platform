import { fireEvent, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { installMatchMedia } from '@/test/match-media';
import { AdminVisibilityFilter, adminVisibilityTags } from './admin-visibility-filter';
import { AdminDetailFilterRow, AdminListFilterBar } from './admin-list-filter-bar';

let media: ReturnType<typeof installMatchMedia>;
beforeEach(() => {
  media = installMatchMedia(390);
});
afterEach(() => media.restore());

const STATUS_OPTIONS = [
  { value: '', label: '전체' },
  { value: 'open', label: '접수 중' },
];

/** 실제 목록 화면처럼 조건 값을 들고 있는 호스트 — 패널 안 선택이 칩 줄·태그·초기화로 이어지는지 본다. */
function Host({ onReset = () => {}, withInline = true, panelNote }: { onReset?: () => void; withInline?: boolean; panelNote?: string }) {
  const [search, setSearch] = useState('');
  const [status, setStatus] = useState('');
  const [visibility, setVisibility] = useState('');
  return (
    <AdminListFilterBar
      searchLabel="이름 검색"
      searchValue={search}
      onSearchChange={setSearch}
      statusOptions={STATUS_OPTIONS}
      activeStatus={status}
      onStatusChange={setStatus}
      detailLabel="테스트 상세 필터"
      inline={withInline ? <AdminVisibilityFilter value={visibility} onChange={setVisibility} /> : undefined}
      panelNote={panelNote}
      panel={
        <AdminDetailFilterRow label="공개 여부">
          <AdminVisibilityFilter hideLabel fullWidth value={visibility} onChange={setVisibility} />
        </AdminDetailFilterRow>
      }
      tags={adminVisibilityTags(visibility, () => setVisibility(''))}
      hasAnyFilter={Boolean(search.trim() || status || visibility)}
      onReset={() => {
        setSearch('');
        setStatus('');
        setVisibility('');
        onReset();
      }}
    />
  );
}

describe('AdminListFilterBar — 폰(768 미만)', () => {
  it('검색·상태 칩·「상세 필터」 만 보이고, 칩 줄 옆에 펼쳐 두던 조건은 없다', () => {
    render(<Host />);
    expect(screen.getByLabelText('이름 검색')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '접수 중' })).toBeInTheDocument();
    const detail = screen.getByRole('button', { name: '상세 필터' });
    expect(detail).toHaveAttribute('aria-expanded', 'false');
    expect(screen.queryByLabelText('공개 여부')).not.toBeInTheDocument();
    expect(screen.queryByRole('region')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: '필터 초기화' })).not.toBeInTheDocument();
  });

  it('「상세 필터」 가 패널을 열고 닫으며, 패널 안에서 고른 값이 태그와 버튼 숫자로 남는다', async () => {
    const user = userEvent.setup();
    render(<Host />);
    const detail = screen.getByRole('button', { name: '상세 필터' });

    await user.click(detail);
    const panel = screen.getByRole('region', { name: '테스트 상세 필터' });
    expect(detail).toHaveAttribute('aria-expanded', 'true');
    expect(detail).toHaveAttribute('aria-controls', panel.id);

    await user.selectOptions(within(panel).getByLabelText('공개 여부'), 'hidden');
    expect(screen.getByRole('button', { name: '상세 필터 1' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '공개 여부: 숨김 해제' })).toBeInTheDocument();
    // 고르는 동안 패널은 닫히지 않는다 — 여러 조건을 이어 고를 수 있다.
    expect(screen.getByRole('region', { name: '테스트 상세 필터' })).toBeInTheDocument();

    await user.click(within(panel).getByRole('button', { name: '닫기' }));
    expect(screen.queryByRole('region')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: '상세 필터 1' })).toHaveAttribute('aria-expanded', 'false');
  });

  it('Esc 와 패널 밖 누름으로 닫히고, 패널 안 누름으로는 닫히지 않는다', async () => {
    const user = userEvent.setup();
    render(<Host />);
    const detail = screen.getByRole('button', { name: '상세 필터' });

    await user.click(detail);
    fireEvent.mouseDown(screen.getByRole('region', { name: '테스트 상세 필터' }));
    expect(screen.getByRole('region')).toBeInTheDocument();

    await user.keyboard('{Escape}');
    expect(screen.queryByRole('region')).not.toBeInTheDocument();

    await user.click(detail);
    fireEvent.mouseDown(document.body);
    expect(screen.queryByRole('region')).not.toBeInTheDocument();
  });

  it('태그를 누르면 그 조건만 풀리고 숫자가 줄어든다', async () => {
    const user = userEvent.setup();
    render(<Host />);
    await user.click(screen.getByRole('button', { name: '상세 필터' }));
    await user.selectOptions(screen.getByLabelText('공개 여부'), 'public');
    expect(screen.getByRole('button', { name: '상세 필터 1' })).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: '공개 여부: 공개 해제' }));
    expect(screen.getByRole('button', { name: '상세 필터' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /해제$/ })).not.toBeInTheDocument();
    expect(screen.getByLabelText('공개 여부')).toHaveValue('');
  });

  it('필터 초기화는 검색어·상태·상세 조건 중 하나라도 걸렸을 때만 보이고 셋을 모두 푼다', async () => {
    const user = userEvent.setup();
    const onReset = vi.fn();
    render(<Host onReset={onReset} />);
    expect(screen.queryByRole('button', { name: '필터 초기화' })).not.toBeInTheDocument();

    await user.type(screen.getByLabelText('이름 검색'), '가나다');
    await user.click(screen.getByRole('button', { name: '접수 중' }));
    await user.click(screen.getByRole('button', { name: '상세 필터' }));
    await user.selectOptions(screen.getByLabelText('공개 여부'), 'hidden');

    await user.click(screen.getByRole('button', { name: '필터 초기화' }));
    expect(onReset).toHaveBeenCalledTimes(1);
    expect(screen.getByLabelText('이름 검색')).toHaveValue('');
    expect(screen.getByRole('button', { name: '접수 중' })).toHaveAttribute('aria-pressed', 'false');
    expect(screen.getByLabelText('공개 여부')).toHaveValue('');
    expect(screen.queryByRole('button', { name: '필터 초기화' })).not.toBeInTheDocument();
  });

  it('검색어만 걸려도 필터 초기화가 보이지만 상세 필터 숫자는 0 이라 붙지 않는다', async () => {
    const user = userEvent.setup();
    render(<Host />);
    await user.type(screen.getByLabelText('이름 검색'), 'a');
    expect(screen.getByRole('button', { name: '필터 초기화' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '상세 필터' })).toBeInTheDocument();
  });
});

describe('AdminListFilterBar — 768px 이상', () => {
  beforeEach(() => media.setWidth(1280));

  it('펼친 조건이 칩 줄 옆에 그대로 있고 조건이 걸리면 「필터 초기화」 버튼이 표시되어 모두 초기화한다', async () => {
    const user = userEvent.setup();
    const onReset = vi.fn();
    render(<Host onReset={onReset} />);
    expect(screen.getByLabelText('이름 검색')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '접수 중' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /상세 필터/ })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: '필터 초기화' })).not.toBeInTheDocument();

    await user.selectOptions(screen.getByLabelText('공개 여부'), 'hidden');
    await user.type(screen.getByLabelText('이름 검색'), 'a');
    expect(screen.getByLabelText('공개 여부')).toHaveValue('hidden');
    expect(screen.queryByRole('button', { name: /해제$/ })).not.toBeInTheDocument();

    const resetBtn = screen.getByRole('button', { name: '필터 초기화' });
    expect(resetBtn).toBeInTheDocument();
    await user.click(resetBtn);
    expect(onReset).toHaveBeenCalledTimes(1);
    expect(screen.getByLabelText('이름 검색')).toHaveValue('');
    expect(screen.getByLabelText('공개 여부')).toHaveValue('');
    expect(screen.queryByRole('button', { name: '필터 초기화' })).not.toBeInTheDocument();
  });

  it('폭이 바뀌면 같은 조건 값을 지닌 채 배치만 바뀐다', async () => {
    const user = userEvent.setup();
    render(<Host />);
    media.setWidth(1280);
    await user.selectOptions(screen.getByLabelText('공개 여부'), 'hidden');

    media.setWidth(390);
    expect(screen.getByRole('button', { name: '상세 필터 1' })).toBeInTheDocument();
    expect(screen.queryByLabelText('공개 여부')).not.toBeInTheDocument();
  });
});

describe('AdminListFilterBar — 펼친 조건(inline)이 없을 때', () => {
  it('넓은 폭에서도 「상세 필터」 로 묶고, 패널 아래에 안내를 함께 둔다(회원 목록)', async () => {
    media.setWidth(1280);
    const user = userEvent.setup();
    render(<Host withInline={false} panelNote="여러 개 고를 수 있어요" />);
    expect(screen.queryByLabelText('공개 여부')).not.toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: '상세 필터' }));
    const panel = screen.getByRole('region', { name: '테스트 상세 필터' });
    expect(within(panel).getByText('여러 개 고를 수 있어요')).toBeInTheDocument();
    await user.selectOptions(within(panel).getByRole('combobox'), 'hidden');
    expect(screen.getByRole('button', { name: '상세 필터 1' })).toBeInTheDocument();
  });
});
