'use client';
import { useRef, useState } from 'react';
import type { Workbook } from 'exceljs';
import { AdminButton } from '@/components/admin';
import { extractOperatorErrorMessage } from '@/lib/error-message';

export function WorkbookFileButtons({ name, disabled, write, read }: {
  name: string; disabled?: boolean; write: () => Promise<Workbook>; read?: (book: Workbook) => Promise<void>;
}) {
  const file = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false), [error, setError] = useState('');
  async function run(fn: () => Promise<void>) {
    setBusy(true); setError('');
    try { await fn(); } catch (e) { setError(extractOperatorErrorMessage(e, '엑셀 작업을 완료하지 못했어요.')); }
    finally { setBusy(false); }
  }
  return <div className="flex flex-wrap items-center gap-2">
    <AdminButton variant="secondary" disabled={busy || disabled} onClick={() => void run(async () => {
      const book = await write();
      const url = URL.createObjectURL(new Blob([await book.xlsx.writeBuffer()]));
      const link = document.createElement('a'); link.href = url; link.download = name + '.xlsx'; link.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    })}>{name} 다운로드</AdminButton>
    {read && <AdminButton variant="secondary" disabled={busy || disabled} onClick={() => file.current?.click()}>엑셀 불러오기</AdminButton>}
    <input hidden type="file" accept=".xlsx" ref={file} onChange={event => {
      const selected = event.target.files?.[0]; event.target.value = '';
      if (!selected || !read || disabled) return;
      void run(async () => {
        if (selected.size > 5 * 1024 * 1024) throw new Error('5MB 이하 파일을 선택해 주세요.');
        const { Workbook } = await import('exceljs'); const book = new Workbook();
        await book.xlsx.load(await selected.arrayBuffer()); await read(book);
      });
    }} />
    {error && <p role="alert">{error}</p>}
  </div>;
}
