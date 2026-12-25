'use client';
import { useState } from 'react';
import { AdminDialog } from '@/components/admin';
import { StagePlanManager } from './stage-plan-manager';
import { StageRankConfirmation } from './stage-rank-confirmation';
import { useIsMutating } from '@tanstack/react-query';
import { useConfirm } from '@/components/v1-ui/confirm-modal';

/** Match the existing bracket tools: keep the canvas visible and edit in an accessible panel. */
export function StagePlanDialog({ open, onClose, tournamentId, canWrite, canOverride, tournamentStatus, initialPoolKey, mode = 'assignment' }: {
  open: boolean; onClose: () => void; tournamentId: string; canWrite: boolean; canOverride: boolean; tournamentStatus?: string; initialPoolKey?: string;
  mode?: 'assignment' | 'ranks';
}) {
  const [edited, setEdited] = useState(false), pending = useIsMutating() > 0;
  const { confirm, ConfirmModal } = useConfirm();
  async function close() {
    if (pending || (edited && !await confirm({ title: '저장하지 않고 닫을까요?', message: '저장하지 않은 입력은 닫으면 사라져요.', confirmLabel: '닫기' }))) return;
    setEdited(false);
    onClose();
  }
  return (
    <>
      <AdminDialog
        open={open}
        title={mode === 'ranks' ? '팀 순위 확정' : '단계·진출팀 관리'}
        size="xl"
        className="max-w-5xl"
        bodyClassName="p-4"
        pending={pending}
        closeLabel="단계 관리 닫기"
        onRequestClose={() => void close()}
        onClose={onClose}
      >
        <div
          onChangeCapture={event => {
            const target = event.target;
            if (target instanceof HTMLElement && (target.dataset.stageRankPool !== undefined || target.dataset.stageNav !== undefined)) return;
            setEdited(true);
          }}
        >
          {mode === 'ranks'
            ? <StageRankConfirmation tournamentId={tournamentId} canWrite={canWrite && tournamentStatus !== 'completed' && tournamentStatus !== 'cancelled'} onSaved={() => setEdited(false)} />
            : <StagePlanManager tournamentId={tournamentId} tournamentStatus={tournamentStatus} canWrite={canWrite} canOverride={canOverride} compactNavigation initialPoolKey={initialPoolKey} onSaved={() => setEdited(false)} />}
        </div>
      </AdminDialog>
      {ConfirmModal}
    </>
  );
}
