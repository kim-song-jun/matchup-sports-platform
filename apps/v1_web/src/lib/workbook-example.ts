import type { Workbook } from 'exceljs';

/** Examples share the input sheet's columns but are never read by the importer. */
export function addWorkbookExample(book: Workbook, name: string, headers: string[], rows: (string | number)[][]) {
  const sheet = book.addWorksheet(name, { views: [{ state: 'frozen', ySplit: 1 }] });
  sheet.columns = headers.map((label, index) => ({
    width: Math.max(16, label.length * 2 + 4, ...rows.map(row => String(row[index] ?? '').length * 2 + 2)),
  }));
  sheet.addRow(headers).font = { bold: true };
  rows.forEach(row => sheet.addRow(row));
}
