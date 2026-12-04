import { Ellipsis } from 'lucide-react';
import { ActionMenu } from '@/components/v1-ui/action-menu';
import type { BoardCard } from './ops-board-model';

interface BoardCardMenuProps {
  card: BoardCard;
  /** 없으면 메뉴를 그리지 않는다 — 시간·구장을 저장할 수 없는 사람에게는 항목 자체를 보이지 않는다. */
  onEditFixtureTime: ((card: BoardCard) => void) | undefined;
}

/** 카드·목록 행의 「⋯」 — 지금은 시간·구장 바꾸기 하나. */
export function BoardCardMenu({ card, onEditFixtureTime }: BoardCardMenuProps) {
  if (onEditFixtureTime === undefined) return null;
  return (
    <ActionMenu
      label={card.title}
      subtitle={[card.timeLabel ?? '시간 미정', card.fieldName ?? '구장 미정'].join(' · ')}
      align="end"
      actions={[{ key: 'edit-fixture-time', label: '시간·구장 바꾸기', onSelect: () => onEditFixtureTime(card) }]}
      trigger={(trigger) => (
        <button
          type="button"
          aria-label={`${card.title} 더보기`}
          aria-expanded={trigger['aria-expanded']}
          aria-haspopup={trigger['aria-haspopup']}
          onClick={trigger.onToggle}
          className="tm-tap-44 inline-flex h-9 w-9 md:h-7 md:w-7 shrink-0 items-center justify-center rounded-lg text-[var(--text-muted)] transition-colors hover:bg-[var(--surface-soft)] hover:text-[var(--text-strong)] focus-visible:outline-2 focus-visible:outline-blue-500 focus-visible:outline-offset-2"
        >
          <Ellipsis size={18} aria-hidden="true" />
        </button>
      )}
    />
  );
}
