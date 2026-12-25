import { ADMIN_DANGER_GROUP } from '@/components/admin/admin-page-actions';
import { tournamentVisibilityAction } from '@/components/admin/tournaments/tournament-visibility-control';
import type { ActionSheetAction } from '@/components/v1-ui/action-sheet';
import type { V1TournamentStatus } from '@/types/api';
import { statusActions, type StatusAction } from './tournament-status-model';

const STATUS_GROUP = '상태 바꾸기';
const SHOW_GROUP = '공개·화면';
const OPS_GROUP = '운영';

export interface TournamentActionContext {
  status: V1TournamentStatus;
  isPublic: boolean;
  canWrite: boolean;
  canRevertStart: boolean;
  /** 상태를 바꾸는 요청이 진행 중이면 상태 바꾸기·취소 항목을 잠근다. */
  statusPending: boolean;
  visibilityPending: boolean;
  /** 768px 이상 — 머리에 펼친 버튼이 이미 있는 항목은 목록에서 뺀다. */
  expanded: boolean;
  /** 펼친 머리의 주 버튼(다음 단계)이 하는 상태 전환의 키 — 같은 항목을 패널에서 뺀다. 폰은 개요 카드에만 있어 null. */
  headerAdvanceKey: string | null;
  /** 폰 머리에 「현장 운영」이 주 버튼으로 있다. */
  phoneLiveOps: boolean;
  /** 경기가 있어 머리에 「현장 운영」이 펼쳐져 있다. */
  expandedLiveOps: boolean;
  /** 전체 화면 보기를 낼 수 있다(공개 대회 + 경기 있음). 펼친 폭에서는 머리 버튼이 이 일을 한다. */
  scoreboard: boolean;
  ops: { base: string; reasonLabel: string | undefined };
  onStatusAction: (action: StatusAction) => void;
  onToggleVisibility: (next: boolean) => void;
  onOpenScoreboard: () => void;
}

export interface TournamentActionItems {
  /** 폰 「설정」 시트와 펼친 폭 ⋯ 팝오버의 항목 — 같은 배열이다. */
  panel: ActionSheetAction[];
  /** 펼친 폭의 상태 칩 메뉴 항목(상태 바꾸기·대회 공개). `panel` 에서 빠진 만큼이라 어느 항목도 두 곳에 나오지 않는다. 폰은 칩이 글자라 비어 있다. */
  chip: ActionSheetAction[];
}

/**
 * 대회 머리 항목 — 폰 시트와 데스크톱 ⋯ 팝오버가 `panel` 하나를 같이 쓰고, 펼친 폭의 상태 칩 메뉴는 같은 항목에서 떼어 간 `chip` 이다.
 * 펼친 머리 버튼이 이미 하는 일(다음 단계·현장 운영·전체 화면 보기)도 펼친 폭의 목록에서 뺀다.
 */
export function buildTournamentActionItems(ctx: TournamentActionContext): TournamentActionItems {
  const actions = ctx.canWrite ? statusActions(ctx.status, { canRevertStart: ctx.canRevertStart }) : [];
  const toItem = (action: StatusAction, groupLabel: string): ActionSheetAction => ({
    key: action.key,
    label: action.label,
    description: action.description,
    groupLabel,
    destructive: action.kind === 'cancel',
    disabled: ctx.statusPending,
    disabledReason: ctx.statusPending ? '변경 중이에요.' : null,
    onSelect: () => ctx.onStatusAction(action),
  });
  // 「대회 완료하기」는 개요 「지금 할 일」 카드(폰)와 머리 주 버튼(펼친 폭)에만 둔다.
  const isCompleteAction = (action: StatusAction) => action.kind === 'forward' && action.target === 'completed';

  const status = actions
    .filter((action) => (action.kind === 'forward' || action.kind === 'reopen') && !isCompleteAction(action) && action.key !== ctx.headerAdvanceKey)
    .map((action) => toItem(action, STATUS_GROUP));
  const visibility = tournamentVisibilityAction({
    isPublic: ctx.isPublic,
    status: ctx.status,
    canWrite: ctx.canWrite,
    pending: ctx.visibilityPending,
    onToggle: ctx.onToggleVisibility,
  });
  const visibilityItems: ActionSheetAction[] = visibility ? [{ ...visibility, groupLabel: SHOW_GROUP }] : [];
  const scoreboardItems: ActionSheetAction[] =
    ctx.scoreboard && !ctx.expanded
      ? [{ key: 'scoreboard', label: '전체 화면 보기', description: '현장 TV에 띄워요.', groupLabel: SHOW_GROUP, onSelect: ctx.onOpenScoreboard }]
      : [];

  const opsAction = (key: string, label: string, path: string): ActionSheetAction =>
    ctx.ops.reasonLabel
      ? { key, label, groupLabel: OPS_GROUP, disabled: true, disabledReason: ctx.ops.reasonLabel, onSelect: () => {} }
      : { key, label, groupLabel: OPS_GROUP, href: `${ctx.ops.base}/${path}` };
  const liveOpsVisible = ctx.expanded ? ctx.expandedLiveOps : ctx.phoneLiveOps;
  const ops = [...(liveOpsVisible ? [] : [opsAction('live-ops', '현장 운영', 'operations')]), opsAction('staff', '스태프 배정', 'staff')];

  const danger = actions.filter((action) => action.kind === 'revert' || action.kind === 'cancel').map((action) => toItem(action, ADMIN_DANGER_GROUP));

  // 펼친 폭은 상태 칩이 상태 바꾸기·대회 공개를 맡고 ⋯ 는 나머지를 낸다. 폰은 칩이 글자라 전부 패널에 든다.
  if (ctx.expanded) return { panel: [...scoreboardItems, ...ops, ...danger], chip: [...status, ...visibilityItems] };
  return { panel: [...status, ...visibilityItems, ...scoreboardItems, ...ops, ...danger], chip: [] };
}
