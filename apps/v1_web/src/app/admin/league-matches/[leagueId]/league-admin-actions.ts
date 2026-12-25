import type { ActionSheetAction } from '@/components/v1-ui/action-sheet';

/** 접수 시작·마감 항목(`league-registration-actions.tsx`)도 이 묶음에 들어 상태 항목과 한 덩어리가 된다. */
export const LEAGUE_STATUS_GROUP = '상태 바꾸기';
const SHOW_GROUP = '공개·화면';
const OPS_GROUP = '운영';

export interface LeagueActionContext {
  canWrite: boolean;
  /** 보류 중에는 공개 여부를 따로 바꾸지 않는다 — 보류 해제가 공개 여부까지 되돌린다. */
  isOnHold: boolean;
  isPublic: boolean;
  visibilityPending: boolean;
  /** 초안이라 「리그 시작하기」를 낼 수 있다. */
  canStart: boolean;
  /** 768px 이상 — 머리에 펼친 버튼이 이미 있는 항목은 목록에서 뺀다. */
  expanded: boolean;
  /** 전체 화면 보기를 낼 수 있다(공개 리그 + 경기 있음). 펼친 폭에서는 머리 버튼이 이 일을 한다. */
  scoreboard: boolean;
  /** 리그 체계에 속하면 승강 관리 화면 주소. 펼친 폭에서는 머리 링크가 이 일을 한다. */
  seriesHref: string | null;
  ops: { base: string; reasonLabel: string | undefined };
  onToggleVisibility: (next: boolean) => void;
  onChangeState: () => void;
  onStartLeague: () => void;
  onOpenScoreboard: () => void;
}

export interface LeagueActionItems {
  /** 폰 「설정」 시트와 펼친 폭 ⋯ 팝오버의 항목 — 같은 배열이다. */
  panel: ActionSheetAction[];
  /** 펼친 폭의 상태 칩 메뉴 항목(상태 변경·참가자 공개). `panel` 에서 빠진 만큼이라 어느 항목도 두 곳에 나오지 않는다. 폰은 칩이 글자라 비어 있다. */
  chip: ActionSheetAction[];
}

/**
 * 리그 머리 항목 — 폰 시트와 데스크톱 ⋯ 팝오버가 `panel` 하나를 같이 쓰고, 펼친 폭의 상태 칩 메뉴는 같은 항목에서 떼어 간 `chip` 이다.
 * 펼친 머리 버튼이 이미 하는 일(리그 시작하기·전체 화면 보기·리그 체계 링크)도 펼친 폭의 목록에서 뺀다.
 */
export function buildLeagueActionItems(ctx: LeagueActionContext): LeagueActionItems {
  const status: ActionSheetAction[] = [
    ...(ctx.canWrite && ctx.canStart && !ctx.expanded
      ? [{ key: 'start-league', label: '리그 시작하기', description: '리그를 진행 중으로 바꿔요.', groupLabel: LEAGUE_STATUS_GROUP, onSelect: ctx.onStartLeague }]
      : []),
    ...(ctx.canWrite
      ? [{ key: 'change-state', label: '상태 변경', description: '진행 중 · 보류 · 종료 등 리그 상태를 바꿔요.', groupLabel: LEAGUE_STATUS_GROUP, onSelect: ctx.onChangeState }]
      : []),
  ];

  const visibilityItems: ActionSheetAction[] = [
    ...(!ctx.isOnHold
      ? [{
          key: 'visibility',
          label: '참가자에게 공개',
          description: ctx.isPublic ? '목록·검색·홈에 보여요.' : '일반 사용자에게 숨겨져요. 관리자 운영과 대진 정보는 유지돼요.',
          groupLabel: SHOW_GROUP,
          checked: ctx.isPublic,
          disabled: !ctx.canWrite || ctx.visibilityPending,
          disabledReason: !ctx.canWrite
            ? '현재 계정은 공개 상태를 변경할 권한이 없어요.'
            : ctx.visibilityPending
              ? '저장 중이에요.'
              : null,
          onSelect: () => ctx.onToggleVisibility(!ctx.isPublic),
        }]
      : []),
  ];
  const scoreboardItems: ActionSheetAction[] =
    ctx.scoreboard && !ctx.expanded
      ? [{ key: 'scoreboard', label: '전체 화면 보기', description: '현장 TV에 띄워요.', groupLabel: SHOW_GROUP, onSelect: ctx.onOpenScoreboard }]
      : [];

  const ops: ActionSheetAction[] = [
    ctx.ops.reasonLabel
      ? { key: 'staff', label: '스태프 배정 콘솔', groupLabel: OPS_GROUP, disabled: true, disabledReason: ctx.ops.reasonLabel, onSelect: () => {} }
      : { key: 'staff', label: '스태프 배정 콘솔', groupLabel: OPS_GROUP, href: `${ctx.ops.base}/staff` },
    ...(ctx.seriesHref !== null && !ctx.expanded
      ? [{ key: 'series', label: '리그 체계 · 승강 관리', groupLabel: OPS_GROUP, href: ctx.seriesHref }]
      : []),
  ];

  // 펼친 폭은 상태 칩이 상태 변경·공개를 맡고 ⋯ 는 나머지를 낸다. 폰은 칩이 글자라 전부 패널에 든다.
  if (ctx.expanded) return { panel: [...scoreboardItems, ...ops], chip: [...status, ...visibilityItems] };
  return { panel: [...status, ...visibilityItems, ...scoreboardItems, ...ops], chip: [] };
}
