import { CalendarDays } from 'lucide-react';
import { AvatarImage } from '@/components/v1-ui/user-avatar';
import { reportTargetSubLabel, type ReportTarget } from '@/lib/report-target';
import type { ReportTargetSummary } from './use-report-target-summary';

/** 신고 양식 안에서 무엇을 신고하는지 읽어 주는 카드. 못 불러오면 그 사실과 다시 불러오기를 보인다. */
export function ReportTargetCard({ target, summary }: { target: ReportTarget; summary: ReportTargetSummary }) {
  return (
    <div className="tm-create-field">
      <div className="tm-text-label" id="report-target-label">신고 대상</div>
      <div
        role="group"
        aria-labelledby="report-target-label"
        className="tm-on-tint"
        style={{
          display: 'flex',
          alignItems: 'center',
          gap: 12,
          minHeight: 64,
          padding: '12px 14px',
          borderRadius: 'var(--radius-control)',
          background: 'var(--surface-soft)',
        }}
      >
        <TargetMark target={target} summary={summary} />
        <div style={{ minWidth: 0, flex: 1 }}>
          {summary.status === 'ready' ? (
            <>
              <div className="tm-text-body-lg" style={{ overflowWrap: 'anywhere' }}>{summary.name}</div>
              <div className="tm-text-caption">{reportTargetSubLabel(target)}</div>
            </>
          ) : summary.status === 'loading' ? (
            <div className="tm-text-caption" role="status">신고 대상을 불러오고 있어요.</div>
          ) : (
            <div role="alert">
              <div className="tm-text-caption">신고 대상을 불러오지 못했어요.</div>
              <button type="button" className="tm-btn tm-btn-sm tm-btn-outline" style={{ marginTop: 8 }} onClick={summary.retry}>다시 불러오기</button>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

function TargetMark({ target, summary }: { target: ReportTarget; summary: ReportTargetSummary }) {
  if (target.type === 'user' || target.type === 'team') {
    return <AvatarImage kind={target.type} imageUrl={summary.status === 'ready' ? summary.imageUrl : null} size={40} />;
  }
  return (
    <span
      aria-hidden="true"
      className="tm-on-tint"
      style={{ display: 'grid', placeItems: 'center', width: 40, height: 40, borderRadius: 'var(--radius-circle)', background: 'var(--tint-blue)', color: 'var(--blue500)', flexShrink: 0 }}
    >
      <CalendarDays size={20} aria-hidden="true" />
    </span>
  );
}
