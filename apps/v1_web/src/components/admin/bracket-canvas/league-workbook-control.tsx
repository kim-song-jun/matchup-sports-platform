'use client';
import { useState } from 'react';
import type { Workbook } from 'exceljs';
import { AdminButton, useAdminPageActionItems } from '@/components/admin';
import { SideSheet } from '@/components/v1-ui/side-sheet';
import type { leagueEdits } from '@/lib/competition-workbook';
import { extractErrorMessage } from '@/lib/error-message';
import type { V1LeagueFixture } from '@/types/league-match';
import { WorkbookFileButtons } from './workbook-file-buttons';

type Preview = ReturnType<typeof leagueEdits>;
export function LeagueWorkbookControl({ id, fixtures, teams, canWrite, refresh, update, create }: {
  id: string; fixtures: V1LeagueFixture[]; teams: { teamId: string; name: string }[]; canWrite: boolean;
  refresh: () => Promise<V1LeagueFixture[]>; update: (patch: Preview['edits'][number]) => Promise<unknown>;
  create: (rows: Preview['creates'], expectedCount: number) => Promise<unknown>;
}) {
  const [pending, setPending] = useState<{ book: Workbook; preview: Preview } | null>(null);
  const [message,setMessage] = useState(''), [busy,setBusy] = useState(false);
  const [open, setOpen] = useState(false);
  useAdminPageActionItems(
    'excel-league',
    [{ key: 'excel-league', label: '일정 엑셀', description: '시간·구장·팀을 엑셀로 한 번에 고쳐요.', groupLabel: '엑셀', onSelect: () => setOpen(true) }],
    10,
  );
  async function apply() {
    if (!pending || busy || !canWrite) return;
    setBusy(true); setPending(null);
    let saved = 0;
    try {
      const { leagueEdits } = await import('@/lib/competition-workbook');
      const current = await refresh();
      const preview = leagueEdits(pending.book, id, current, teams);
      for (const patch of preview.edits) { await update(patch); saved++; }
      if (preview.creates.length) { await create(preview.creates, current.length); saved += preview.creates.length; }
      setMessage(saved + '경기를 반영했어요.');
    } catch (e) { setMessage(saved + '경기 저장 확인 · ' + extractErrorMessage(e, '최신 일정을 다시 확인해 주세요.')); }
    finally { setBusy(false); }
  }
  return (
    <SideSheet open={open} title="일정 엑셀" onClose={() => setOpen(false)} dirty={pending !== null} pending={busy}>
      <WorkbookFileButtons name="리그 일정" disabled={busy} write={async () => (await import('@/lib/competition-workbook')).leagueWorkbook(id, fixtures, teams)}
        read={canWrite ? async book => {
          setPending(null); setMessage('');
          const preview = (await import('@/lib/competition-workbook')).leagueEdits(book, id, await refresh(), teams);
          if (preview.descriptions.length) setPending({ book, preview }); else setMessage('변경된 경기가 없어요.');
        } : undefined} />
      {pending && <div><ul>{pending.preview.descriptions.map(text => <li key={text}>{text}</li>)}</ul>
        <AdminButton onClick={() => void apply()} disabled={!canWrite || busy}>변경 반영</AdminButton>
        <AdminButton variant="secondary" onClick={() => setPending(null)}>취소</AdminButton></div>}
      {message && <p role="status" className="pb-3">{message}</p>}
    </SideSheet>
  );
}
