'use client';

import { Ellipsis } from 'lucide-react';
import { ActionMenu } from '@/components/v1-ui/action-menu';
import type { ActionSheetAction } from '@/components/v1-ui/action-sheet';
import { useAppBackNavigate } from '@/components/v1-ui/app-back-link';
import { closeOverlayThenNavigate } from '@/lib/overlay-history';
import { useDemoReturnHref } from './demo-return-link';
import styles from './demo.module.css';

/** 체험 머리의 ⋯ 메뉴 — 운영 화면으로 돌아가기, 안내 다시 보기, 체험 초기화. */
export function DemoHeadMenu({ onGuide, onReset }: { onGuide: () => void; onReset: () => void }) {
  const goBack = useAppBackNavigate(useDemoReturnHref());
  const actions: ActionSheetAction[] = [
    // ActionMenu 가 메뉴를 먼저 닫는다 — 그 닫기가 쌓은 history 항목을 걷은 뒤에 이동해야 뒤로가기 규칙이 직전 항목을 바로 본다.
    { key: 'return', label: '대회 운영으로 돌아가기', onSelect: () => void closeOverlayThenNavigate(() => {}, goBack) },
    { key: 'guide', label: '안내 다시 보기', onSelect: onGuide },
    { key: 'reset', label: '체험 초기화', onSelect: onReset },
  ];
  return (
    <ActionMenu
      label="체험 메뉴"
      align="end"
      actions={actions}
      trigger={({ onToggle, 'aria-expanded': expanded, 'aria-haspopup': haspopup }) => (
        <button type="button" className={styles.menuTrigger} aria-label="체험 메뉴" aria-expanded={expanded} aria-haspopup={haspopup} onClick={onToggle}>
          <Ellipsis size={18} aria-hidden="true" />
        </button>
      )}
    />
  );
}
