// ── Shell ─────────────────────────────────────────────────────────────────
export { AdminShell } from './admin-shell';

// ── Page primitives ───────────────────────────────────────────────────────
export { AdminButton, AdminLinkButton } from './admin-button';
export type { AdminButtonProps, AdminLinkButtonProps, AdminButtonVariant, AdminButtonSize } from './admin-button';
export { AdminPageHeader } from './admin-page-header';
export { ADMIN_DANGER_GROUP, AdminActionsHost, AdminPageActions, useAdminPageActionItems } from './admin-page-actions';
export { AdminStatusChipMenu } from './admin-status-chip-menu';
export type { AdminStatusChipMenuProps } from './admin-status-chip-menu';
export { AdminToolDisclosure } from './admin-tool-disclosure';
export type { AdminToolDisclosureProps } from './admin-tool-disclosure';
export { AdminUnderlineTabs } from './admin-underline-tabs';
export type { AdminUnderlineTabItem, AdminUnderlineTabsProps } from './admin-underline-tabs';
export { AdminKpiCard } from './admin-kpi-card';
export { AdminDetailRow, AdminSummaryItem } from './admin-detail-row';

// ── Data display ──────────────────────────────────────────────────────────
export { AdminDataTable } from './admin-data-table';
export type { AdminTableColumn, AdminTablePagination, AdminTableSortDirection } from './admin-data-table';
export { AdminTableColumnPopover, AdminInteractiveTh } from './admin-table-column-popover';
export type { AdminTableColumnPopoverProps, AdminInteractiveThProps } from './admin-table-column-popover';
export {
  ADMIN_TABLE_MIN_COL_WIDTH,
  ADMIN_TABLE_MAX_COL_WIDTH,
  adminTableColWidthVar,
  compareAdminValues,
  compareParsedScalars,
  extractReactText,
  getAdminTableCellWidthStyle,
  sortAdminRows,
  useAdminTableState,
} from './admin-table-state';
export type { AdminTableBaseColumn, AdminTableSortState } from './admin-table-state';
export { AdminRankingCard } from './admin-ranking-card';
export type { AdminRankingRow, AdminRankingBarTone } from './admin-ranking-card';
export { AdminRowMenu } from './admin-row-menu';
export { AdminCardList } from './admin-card-list';
export type { AdminCardModel, AdminCardMeta } from './admin-card-list';
export { AdminInquiryStatusPill, AdminLeagueStatePill, AdminMatchPhasePill, AdminStatusPill, STATUS_META, leagueStatePillLabel } from './admin-status-pill';
export type { StatusMeta } from './admin-status-pill';

// ── Filter / search ───────────────────────────────────────────────────────
export { AdminFilterBar } from './admin-filter-bar';
export type { StatusOption } from './admin-filter-bar';
export { AdminDetailFilterRow, AdminListFilterBar } from './admin-list-filter-bar';
export type { AdminDetailFilterTag, AdminListFilterBarProps } from './admin-list-filter-bar';
export { AdminSearchInput } from './admin-search-input';
export { AdminSelect } from './admin-select';
export type { AdminSelectOption } from './admin-select';
export {
  ADMIN_INPUT_CLASS,
  ADMIN_READONLY_INPUT_CLASS,
  ADMIN_TEXTAREA_CLASS,
  ADMIN_FIELD_LABEL_BASE_CLASS,
  ADMIN_FIELD_LABEL_CLASS,
} from './admin-form-styles';

// ── Modals & Drawers ──────────────────────────────────────────────────────
export { AdminDialog } from './admin-dialog';
export type { AdminDialogProps, AdminDialogSize } from './admin-dialog';
export { AdminSlideDrawer } from './admin-slide-drawer';
export type { AdminSlideDrawerProps, AdminSlideDrawerSize } from './admin-slide-drawer';
export { AdminReasonConfirmDialog } from './admin-reason-confirm-dialog';
export { AdminReasonModal } from './admin-reason-modal';
export type { ReasonStatusOption } from './admin-reason-modal';
export { AdminTeamRenameModal } from './admin-team-rename-modal';

// ── Ops tools ─────────────────────────────────────────────────────────────
export { OperationFlagTogglePanel } from './operation-flag-toggle-panel';

// ── Empty / error / loading ───────────────────────────────────────────────
export { AdminEmpty } from './admin-empty';
export { AdminInlineError } from './admin-inline-error';
export {
  AdminKpiGridSkeleton,
  AdminListSkeleton,
  AdminTableSkeleton,
  AdminBoardListSkeleton,
  AdminPageSkeleton,
  AdminDetailSkeleton,
} from './admin-skeleton';

// ── Toast ─────────────────────────────────────────────────────────────────────
export { useAdminToast, AdminToasts } from './admin-toast';
export type { AdminToastItem, AdminToastVariant } from './admin-toast';

