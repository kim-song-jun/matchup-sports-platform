'use client';

import { useRef, useState } from 'react';
import type { Workbook } from 'exceljs';
import type { CourtChoice } from '@/lib/fixture-assignment';
import type { FixtureEdit } from '@/lib/bracket-workbook';
import { extractErrorMessage } from '@/lib/error-message';
import { useV1AdminTournamentRegistrations } from '@/hooks/use-v1-api';
import { AdminButton, useAdminPageActionItems } from '@/components/admin';
import { SideSheet } from '@/components/v1-ui/side-sheet';
import type { V1AdminTournamentBracket } from '@/types/api';

export function BracketWorkbookControl({ tournamentId, bracket, courts, canWrite, refresh, save }: {
  tournamentId: string; bracket: V1AdminTournamentBracket; courts: CourtChoice[]; canWrite: boolean;
  refresh: () => Promise<V1AdminTournamentBracket>; save: (edit: FixtureEdit) => Promise<unknown>;
}) {
  const registrations = useV1AdminTournamentRegistrations(tournamentId);
  const teams = registrations.data?.items ?? [];
  const file = useRef<HTMLInputElement>(null);
  const [preview, setPreview] = useState<{ book: Workbook; edits: FixtureEdit[] } | null>(null);
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);
  const [open, setOpen] = useState(false);
  useAdminPageActionItems(
    'excel-bracket',
    [{ key: 'excel-bracket', label: '대진표 엑셀', description: '시간·구장·팀을 엑셀로 한 번에 고쳐요.', groupLabel: '엑셀', onSelect: () => setOpen(true) }],
    10,
  );
  async function run(action: () => Promise<void>) {
    setBusy(true); setMessage('');
    try { await action(); } catch (err) { setMessage(extractErrorMessage(err, '엑셀 작업을 완료하지 못했어요.')); }
    finally { setBusy(false); }
  }
  async function download() {
    const { createBracketWorkbook } = await import('@/lib/bracket-workbook');
    const bytes = await createBracketWorkbook(tournamentId, bracket, courts, teams).xlsx.writeBuffer();
    const url = URL.createObjectURL(new Blob([bytes]));
    const a = document.createElement('a');
    a.href = url; a.download = '대진표-' + tournamentId + '.xlsx'; a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
  async function inspect(selected: File) {
    setPreview(null);
    if (selected.size > 5 * 1024 * 1024) throw new Error('5MB 이하의 대진표 파일을 선택해 주세요.');
    const { Workbook } = await import('exceljs');
    const { previewBracketWorkbook } = await import('@/lib/bracket-workbook');
    const book = new Workbook();
    await book.xlsx.load(await selected.arrayBuffer());
    const edits = previewBracketWorkbook(book, tournamentId, await refresh(), courts, teams);
    if (edits.length) setPreview({ book, edits });
    else setMessage('변경된 경기가 없어요.');
  }
  async function apply() {
    if (!preview || !canWrite) return;
    const { previewBracketWorkbook } = await import('@/lib/bracket-workbook');
    const edits = previewBracketWorkbook(preview.book, tournamentId, await refresh(), courts, teams);
    setPreview(null);
    let saved = 0;
    for (const edit of edits) {
      try { await save(edit); saved++; }
      catch (err) { throw new Error(saved + '경기 저장 후 중단 · ' + edit.description + ' · ' + extractErrorMessage(err, '저장 실패')); }
    }
    setMessage(saved + '경기를 반영했어요.');
  }
  return (
    <SideSheet open={open} title="대진표 엑셀" onClose={() => setOpen(false)} dirty={preview !== null} pending={busy}>
      <p className="mb-2 tm-text-caption">경기 입력 시트에서 시간·구장·팀을, 진출 규칙 시트에서 선행 경기의 승자·패자 연결을 수정하세요.</p>
      <div className="flex flex-wrap gap-2">
        <AdminButton variant="secondary" disabled={busy} onClick={() => void run(download)}>엑셀 다운로드</AdminButton>
        {canWrite && <AdminButton variant="secondary" disabled={busy} onClick={() => file.current?.click()}>수정한 엑셀 불러오기</AdminButton>}
        <input ref={file} hidden type="file" accept=".xlsx" onChange={event => {
          const selected = event.target.files?.[0]; event.target.value = '';
          if (selected) void run(() => inspect(selected));
        }} />
      </div>
      {preview && <div className="mt-3"><ul>{preview.edits.map(edit => <li key={edit.fixtureId}>{edit.description}</li>)}</ul>
        <AdminButton disabled={busy} onClick={() => void run(apply)}>{preview.edits.length}경기 반영</AdminButton>
        <AdminButton variant="secondary" disabled={busy} onClick={() => setPreview(null)}>취소</AdminButton></div>}
      <p role="status" className="pb-3">{message}</p>
    </SideSheet>
  );
}
