'use client';

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
  type RefObject,
} from 'react';
import { Ellipsis, SlidersHorizontal } from 'lucide-react';
import { ACTION_MENU_DESKTOP_QUERY, ActionMenu } from '@/components/v1-ui/action-menu';
import type { ActionSheetAction } from '@/components/v1-ui/action-sheet';
import { useMediaQuery } from '@/hooks/use-media-query';
import { AdminButton } from './admin-button';

/** 되돌리기 어려운 동작 묶음 — 어떤 화면이든 목록 맨 아래에 놓고, 그 안에서도 빨간 항목이 마지막이다. */
export const ADMIN_DANGER_GROUP = '되돌리기 어려운 동작';

const MENU_LABEL = '설정·더보기';

/**
 * 같은 `groupLabel` 을 한 묶음으로 모아 처음 나온 순서대로 놓고, 위험 묶음은 맨 아래로 보낸다.
 * `ActionSheet`·팝오버가 앞 항목과 묶음 이름이 달라질 때마다 소제목을 여는 규칙과 맞추려면 같은 묶음이 이어져야 한다.
 */
export function arrangeAdminActionItems(items: readonly ActionSheetAction[]): ActionSheetAction[] {
  const groups = new Map<string | undefined, ActionSheetAction[]>();
  for (const item of items) {
    const bucket = groups.get(item.groupLabel);
    if (bucket) bucket.push(item);
    else groups.set(item.groupLabel, [item]);
  }
  const danger = groups.get(ADMIN_DANGER_GROUP) ?? [];
  groups.delete(ADMIN_DANGER_GROUP);
  // 빨간 항목은 묶음 안에서도 뒤로 — 안전한 되돌리기가 취소·초기화 사이에 끼지 않게.
  const orderedDanger = [...danger.filter((item) => !item.destructive), ...danger.filter((item) => item.destructive)];
  return [...[...groups.values()].flat(), ...orderedDanger];
}

interface Contribution {
  readonly items: readonly ActionSheetAction[];
  readonly order: number;
}

interface AdminActionsHostValue {
  readonly contributed: readonly ActionSheetAction[];
  readonly register: (id: string, contribution: Contribution | null) => void;
}

const HostContext = createContext<AdminActionsHostValue | null>(null);

/**
 * 한 화면의 「설정」 패널 하나를 여러 곳이 나눠 채우는 자리. 헤더가 패널을 열고, 탭 안의 도구·엑셀 같은
 * 항목은 `useAdminPageActionItems` 로 여기에 올려 같은 패널에 들어간다 — 화면에 설정 버튼이 둘이 되지 않게 한다.
 */
export function AdminActionsHost({ children }: { children: ReactNode }) {
  const [contributions, setContributions] = useState<ReadonlyMap<string, Contribution>>(() => new Map());
  const register = useCallback((id: string, contribution: Contribution | null) => {
    setContributions((previous) => {
      const next = new Map(previous);
      if (contribution === null) next.delete(id);
      else next.set(id, contribution);
      return next;
    });
  }, []);
  const contributed = useMemo(
    () => [...contributions.values()].sort((left, right) => left.order - right.order).flatMap((entry) => entry.items),
    [contributions],
  );
  const value = useMemo(() => ({ contributed, register }), [contributed, register]);
  return <HostContext.Provider value={value}>{children}</HostContext.Provider>;
}

function itemSignature(item: ActionSheetAction): string {
  return JSON.stringify([
    item.key,
    item.label,
    item.description,
    item.groupLabel,
    item.destructive,
    item.disabled,
    item.disabledReason,
    item.checked,
    item.href,
    item.externalHref,
    'newTab' in item ? item.newTab : undefined,
  ]);
}

/** 올라간 항목은 화면이 다시 그려져도 같은 항목이다 — 눌렀을 때 그 시점의 최신 `onSelect` 를 부른다. */
function withLatestSelect(
  items: readonly ActionSheetAction[],
  latest: RefObject<readonly ActionSheetAction[]>,
): ActionSheetAction[] {
  return items.map((item) => {
    if (item.onSelect === undefined) return item;
    const { key } = item;
    return {
      ...item,
      onSelect: () => latest.current.find((candidate) => candidate.key === key)?.onSelect?.(),
    };
  });
}

/**
 * 이 화면 헤더의 「설정」 패널에 항목을 올린다. 헤더가 없는 면(`AdminActionsHost` 밖)에서는 올릴 곳이 없어 아무 일도 없다.
 * `items` 는 매 렌더 새로 만들어도 된다 — 보이는 값(이름·설명·묶음·상태)이 바뀔 때만 패널이 다시 그려진다.
 * `order` 가 작은 쪽이 먼저 놓인다.
 */
export function useAdminPageActionItems(id: string, items: readonly ActionSheetAction[], order = 0): void {
  const host = useContext(HostContext);
  const register = host?.register;
  const latest = useRef(items);
  latest.current = items;
  const signature = items.map(itemSignature).join('|');
  useEffect(() => {
    if (!register) return;
    register(id, { items: withLatestSelect(latest.current, latest), order });
    return () => register(id, null);
    // 항목 본문은 signature 로만 갈아 끼운다 — 렌더마다 새로 만드는 배열·함수가 효과를 다시 돌리면 패널이 끝없이 다시 그려진다.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [register, id, order, signature]);
}

export interface AdminPageActionsProps {
  /** 이 화면의 항목 배열 하나 — 폰 시트와 데스크톱 팝오버가 같은 배열을 쓴다. 호스트에 올라온 항목이 앞에 붙는다. */
  readonly items: readonly ActionSheetAction[];
  /** 폰(768px 미만)에서 「설정」 옆에 두는 주 버튼. 없으면 「설정」만 남는다. */
  readonly primary?: ReactNode;
  /** 768px 이상에서 ⋯ 앞에 펼쳐 두는 버튼들 — 무엇을 펼칠지는 화면이 정한다. */
  readonly expanded?: ReactNode;
  /** 시트·팝오버 제목 아래, 항목 위의 읽기 전용 영역. */
  readonly header?: ReactNode;
  readonly className?: string;
}

/**
 * 어드민 화면의 행동 줄. 폰은 주 버튼 0~1개 + 「설정」 하나이고, 나머지 보조·드문·되돌리기 어려운 동작은 전부
 * 「설정」이 여는 시트에 묶음별로 든다. 768px 이상은 펼친 버튼 + ⋯ 팝오버이고 목록은 같다.
 */
export function AdminPageActions({ items, primary, expanded, header, className }: AdminPageActionsProps) {
  const wide = useMediaQuery(ACTION_MENU_DESKTOP_QUERY);
  const host = useContext(HostContext);
  const arranged = arrangeAdminActionItems([...(host?.contributed ?? []), ...items]);

  return (
    <div className={['flex shrink-0 items-center gap-2', className ?? ''].filter(Boolean).join(' ')}>
      {wide ? expanded : primary}
      {arranged.length > 0 ? (
        <ActionMenu
          label={MENU_LABEL}
          align="end"
          header={header}
          actions={arranged}
          trigger={({ onToggle, 'aria-expanded': isOpen, 'aria-haspopup': popup }) =>
            wide ? (
              <button
                type="button"
                aria-label={MENU_LABEL}
                aria-expanded={isOpen}
                aria-haspopup={popup}
                onClick={onToggle}
                className="tm-admin-hit relative inline-flex h-[var(--admin-control-h,40px)] w-[var(--admin-control-h,40px)] items-center justify-center rounded-xl border border-[var(--list-row-border)] text-[var(--text-strong)] transition-colors hover:bg-[var(--surface-soft)] focus-visible:outline-2 focus-visible:outline-blue-500 focus-visible:outline-offset-2"
              >
                <Ellipsis size={18} aria-hidden="true" />
              </button>
            ) : (
              <AdminButton
                variant="secondary"
                aria-expanded={isOpen}
                aria-haspopup={popup}
                onClick={onToggle}
                icon={<SlidersHorizontal size={16} aria-hidden="true" />}
              >
                설정
              </AdminButton>
            )
          }
        />
      ) : null}
    </div>
  );
}
