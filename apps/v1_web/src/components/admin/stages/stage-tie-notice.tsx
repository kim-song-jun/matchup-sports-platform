'use client';
import { TriangleAlert } from 'lucide-react';
import { ScopedLink as Link } from '@/components/providers/navigation-scope';
import type { StageTieDecision } from '@/lib/stage-ties';

const ROW = 'flex flex-wrap items-center gap-x-3 gap-y-2 rounded-xl bg-[var(--tint-orange)] px-3 py-2 text-[length:var(--font-size-label)] text-[var(--orange700)]';
const ACTION = 'tm-btn tm-btn-sm tm-btn-outline shrink-0 focus-visible:outline-2 focus-visible:outline-blue-500 focus-visible:outline-offset-2';

/** One line per pool waiting for a tie decision; the action opens that pool in the stage manager. */
export function StageTieNotice({ ties, decideHref, onDecide }: {
  ties: StageTieDecision[];
  decideHref?: (poolKey: string) => string;
  onDecide?: (poolKey: string) => void;
}) {
  if (ties.length === 0) return null;
  return (
    <ul aria-label="동률 결정" className="flex flex-col gap-2">
      {ties.map(tie => {
        const label = `${tie.poolName} 동률 정하기`;
        return (
          <li key={tie.poolKey} className={ROW}>
            <TriangleAlert size={16} aria-hidden="true" className="shrink-0" />
            <span className="min-w-0 flex-1 font-semibold">동률 결정이 필요해요 · {tie.poolName}</span>
            {decideHref
              ? <Link href={decideHref(tie.poolKey)} aria-label={label} className={ACTION}>정하기</Link>
              : <button type="button" aria-label={label} onClick={() => onDecide?.(tie.poolKey)} className={ACTION}>정하기</button>}
          </li>
        );
      })}
    </ul>
  );
}

/** Where the decision is made: the bracket tab opens the stage manager on the `tie` pool. */
export const stageTieDecideHref = (managementBasePath: string, poolKey: string) => `${managementBasePath}/bracket?tie=${encodeURIComponent(poolKey)}`;
