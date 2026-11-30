import { act, render, screen } from '@testing-library/react';
import { useCallback } from 'react';
import { describe, expect, it } from 'vitest';
import { useScrollEdges } from './use-scroll-edges';

// jsdom has no layout: each box reports the height its data attribute declares.
function sizeBox(node: HTMLElement, clientHeight: number, scrollHeight: () => number) {
  Object.defineProperty(node, 'clientHeight', { configurable: true, get: () => clientHeight });
  Object.defineProperty(node, 'scrollHeight', { configurable: true, get: scrollHeight });
}

function Sheet({ loading }: { loading: boolean }) {
  const { ref, more } = useScrollEdges<HTMLDivElement>();
  // Stable callback ref: React must not re-run the hook's ref on every render, or the re-run would hide the bug.
  const boxRef = useCallback((node: HTMLDivElement | null) => {
    if (node) sizeBox(node, 100, () => (node.querySelector('[data-loaded]') ? 400 : 60));
    return ref(node);
  }, [ref]);
  return (
    <div>
      <p>{more ? '아래 더 있음' : '끝까지 보임'}</p>
      <div
        data-testid="box"
        ref={boxRef}
      >
        {loading ? <div key="skeleton">불러오는 중</div> : <ul key="list" data-loaded><li>첫 항목</li></ul>}
      </div>
    </div>
  );
}

describe('useScrollEdges', () => {
  it('바뀐 내용으로 상자가 길어지면 스크롤하기 전에도 아래쪽 선 상태를 다시 계산한다', async () => {
    const { rerender } = render(<Sheet loading />);
    expect(screen.getByText('끝까지 보임')).toBeInTheDocument();

    await act(async () => {
      rerender(<Sheet loading={false} />);
      await Promise.resolve();
    });

    expect(screen.getByText('아래 더 있음')).toBeInTheDocument();
  });
});
