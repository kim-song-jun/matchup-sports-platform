import type { ActionSheetAction } from '@/components/v1-ui/action-sheet';

/** 참가자 화면이 열리면 링크, 404 가 되는 대회(비공개 등)면 그 이유. */
export type ParticipantView = { readonly href: string } | { readonly blockedReason: string };

const VIEW_GROUP = '화면 보기';
const BOARD_GROUP = '보드';
const OPS_GROUP = '운영';

export interface OperationsBoardActionContext {
  /** 768px 이상 — 머리에 펼친 버튼이 이미 있는 항목은 목록에서 뺀다. */
  expanded: boolean;
  /** `null` = 공개 상세를 읽는 중. */
  publicView: ParticipantView | null;
  /** 스태프·구장 화면을 열 수 있는 역할인지. 이 화면의 다른 스태프 링크와 같은 판정이다. */
  canManageStaff: boolean;
  staffHref: string;
  isRefreshing: boolean;
  onOpenScoreboard: () => void;
  onRefresh: () => void;
}

/**
 * 운영 보드 머리 「설정」 패널의 항목 — 폰 시트와 데스크톱 ⋯ 팝오버가 이 배열 하나를 같이 쓴다.
 * 펼친 머리 버튼이 이미 하는 일(참가자 화면 보기·전체 화면 보기·새로고침)은 펼친 폭의 목록에서 뺀다.
 */
export function buildOperationsBoardItems(ctx: OperationsBoardActionContext): ActionSheetAction[] {
  const view = ctx.publicView;
  const participant: ActionSheetAction =
    view !== null && 'href' in view
      ? { key: 'participant-view', label: '참가자 화면 보기', description: '새 탭에서 열려요.', groupLabel: VIEW_GROUP, externalHref: view.href, newTab: true }
      : {
          key: 'participant-view',
          label: '참가자 화면 보기',
          groupLabel: VIEW_GROUP,
          disabled: true,
          disabledReason: view === null ? '불러오는 중이에요.' : view.blockedReason,
          onSelect: () => {},
        };
  const scoreboard: ActionSheetAction[] =
    view !== null && 'href' in view
      ? [{ key: 'scoreboard', label: '전체 화면 보기', description: '현장 TV에 띄워요.', groupLabel: VIEW_GROUP, onSelect: ctx.onOpenScoreboard }]
      : [];
  const refresh: ActionSheetAction = {
    key: 'refresh',
    label: '새로고침',
    groupLabel: BOARD_GROUP,
    disabled: ctx.isRefreshing,
    disabledReason: ctx.isRefreshing ? '새로 고치는 중이에요.' : null,
    onSelect: ctx.onRefresh,
  };
  const staff: ActionSheetAction[] = ctx.canManageStaff
    ? [{ key: 'staff', label: '스태프·구장', description: '구장 담당자를 정해요.', groupLabel: OPS_GROUP, href: ctx.staffHref }]
    : [];

  return ctx.expanded ? staff : [participant, ...scoreboard, refresh, ...staff];
}
