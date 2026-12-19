'use client';

import { useRef, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { AdminButton } from '@/components/admin';
import { useV1DataSource } from '@/components/providers/v1-data-source';
import { invalidateStagePlanRelatedQueries } from '@/hooks/use-stage-plan';
import { extractErrorMessage } from '@/lib/error-message';
import { randomUuid } from '@/lib/uuid';
import type { StagePlanView } from '@/types/stage-plan';
import type { readStageWorkbook } from '@/lib/stage-workbook';
import type { readEmptyBracket } from '@/lib/empty-bracket-workbook';
import { ChevronDown } from 'lucide-react';

type Preview = { kind: 'stage'; data: ReturnType<typeof readStageWorkbook> } |
  { kind: 'empty'; fixtures: ReturnType<typeof readEmptyBracket>; requestId: string };

export function BracketStructureWorkbook({ id, stage, format, canWrite }: {
  id: string; stage?: StagePlanView; format: string; canWrite: boolean;
}) {
  const input = useRef<HTMLInputElement>(null);
  const { v1Get, v1Post, v1Put } = useV1DataSource();
  const client = useQueryClient();
  const [preview, setPreview] = useState<Preview | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const base = '/admin/tournaments/' + encodeURIComponent(id);
  async function run(action: () => Promise<void>) {
    setBusy(true); setMessage('');
    try { await action(); } catch (err) { setMessage(extractErrorMessage(err, '엑셀 작업을 완료하지 못했어요.')); }
    finally { setBusy(false); }
  }
  async function download() {
    const book = stage ? (await import('@/lib/stage-workbook')).writeStageWorkbook(id, stage) :
      (await import('@/lib/empty-bracket-workbook')).emptyBracketWorkbook(id, format);
    const url = URL.createObjectURL(new Blob([await book.xlsx.writeBuffer()]));
    const a = document.createElement('a'); a.href = url; a.download = (stage ? '단계와-진출-' : '빈-대진-') + id + '.xlsx'; a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
  async function inspect(file: File) {
    setPreview(null);
    if (file.size > 5 * 1024 * 1024) throw new Error('5MB 이하 파일을 선택해 주세요.');
    const { Workbook } = await import('exceljs');
    const book = new Workbook();
    await book.xlsx.load(await file.arrayBuffer());
    if (stage) {
      const fresh = await v1Get<StagePlanView>(base + '/stages');
      const data = (await import('@/lib/stage-workbook')).readStageWorkbook(book, id, fresh);
      if (!data.changes.length) { setMessage('변경된 진출 규칙이 없어요.'); return; }
      await v1Post(base + '/stages/workbook/preview', { expectedRevision: data.expectedRevision, plan: data.plan });
      setPreview({ kind: 'stage', data });
    } else {
      const fixtures = (await import('@/lib/empty-bracket-workbook')).readEmptyBracket(book, id, format);
      setPreview({ kind: 'empty', fixtures, requestId: randomUuid() });
    }
  }
  async function apply() {
    if (!preview || !canWrite) return;
    if (preview.kind === 'empty') {
      await v1Post(base + '/bracket/workbook', { requestId: preview.requestId, fixtures: preview.fixtures });
    } else {
      const { generated, plan, expectedRevision } = preview.data;
      const data = generated ? await v1Put<StagePlanView>(base + '/stages/structure', { expectedRevision, plan, reason: '엑셀에서 자리별 진출 규칙 변경' }) :
        await v1Post<StagePlanView>(base + '/stages/generate', { expectedRevision, plan });
      client.setQueryData(['stages', id], data);
    }
    setPreview(null);
    await invalidateStagePlanRelatedQueries(client, id);
    setMessage('대진에 반영했어요.');
  }
  const descriptions = !preview ? [] : preview.kind === 'stage' ? preview.data.changes : preview.fixtures.map(f =>
    [f.key, f.group, f.round, f.homeSource, f.awaySource].filter(Boolean).join(' · '));
  return <details className="group rounded-xl border border-[var(--list-row-border)] bg-[var(--card-surface)] px-4 py-1"><summary className="flex min-h-11 cursor-pointer list-none items-center justify-between gap-3 font-semibold [&::-webkit-details-marker]:hidden"><span>{stage ? '단계·진출 규칙 엑셀' : '빈 대진 엑셀로 만들기'}</span><ChevronDown className="size-4 shrink-0 transition-transform group-open:rotate-180 motion-reduce:transition-none" aria-hidden="true" /></summary>
    <div className="mt-2 flex flex-wrap gap-2"><AdminButton variant="secondary" disabled={busy} onClick={() => void run(download)}>양식 다운로드</AdminButton>
      {canWrite && <AdminButton variant="secondary" disabled={busy} onClick={() => input.current?.click()}>작성한 양식 불러오기</AdminButton>}</div>
    <input type="file" hidden accept=".xlsx" ref={input} onChange={e => {
      const f = e.target.files?.[0]; e.target.value = ''; if (f) void run(() => inspect(f));
    }} />
    {preview && <div><ul className="max-h-60 overflow-auto">{descriptions.map((d, i) => <li key={i}>{d}</li>)}</ul>
      <AdminButton disabled={busy || !canWrite} onClick={() => void run(apply)}>{preview.kind === 'empty' || !preview.data.generated ? '대진 생성' : '진출 규칙 반영'}</AdminButton>
      <AdminButton variant="secondary" disabled={busy} onClick={() => setPreview(null)}>취소</AdminButton></div>}
    <p role="status" className="pb-3">{message}</p>
  </details>;
}
