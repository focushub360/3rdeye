import * as XLSX from 'xlsx-js-style';
import * as ExcelJSNS from 'exceljs';
import type * as ExcelJSTypes from 'exceljs';

const ExcelJS: typeof ExcelJSTypes =
  (ExcelJSNS as any)?.Workbook
    ? (ExcelJSNS as any)
    : (ExcelJSNS as any)?.default?.Workbook
      ? (ExcelJSNS as any).default
      : (window as any).ExcelJS;

const stripInvalidXmlChars = (val: unknown): string | number => {
  if (typeof val === 'number') return Number.isFinite(val) ? val : 0;
  if (val === null || val === undefined) return '';
  return String(val).replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\uFFFE\uFFFF]/g, '');
};

const uint8ToBase64 = (bytes: Uint8Array): string => {
  const chunkSize = 0x8000;
  const parts: string[] = [];
  for (let i = 0; i < bytes.length; i += chunkSize) {
    parts.push(String.fromCharCode(...bytes.subarray(i, i + chunkSize)));
  }
  return btoa(parts.join(''));
};

const applyCellStyle = (
  cell: ExcelJSTypes.Cell,
  opts: {
    bold?: boolean;
    sz?: number;
    color?: string;
    bg?: string;
    align?: 'left' | 'center' | 'right';
    wrapText?: boolean;
  }
) => {
  cell.font = {
    name: 'Calibri',
    size: opts.sz || 10,
    bold: Boolean(opts.bold),
    color: { argb: opts.color || 'FF0F172A' }
  };
  if (opts.bg) {
    cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: opts.bg } };
  }
  cell.alignment = {
    horizontal: opts.align || 'center',
    vertical: 'center',
    wrapText: Boolean(opts.wrapText)
  };
  cell.border = {
    top: { style: 'thin', color: { argb: 'FFE2E8F0' } },
    bottom: { style: 'thin', color: { argb: 'FFE2E8F0' } },
    left: { style: 'thin', color: { argb: 'FFE2E8F0' } },
    right: { style: 'thin', color: { argb: 'FFE2E8F0' } }
  };
};

export async function buildPerformanceCycleExcelBase64(params: {
  cycleStart: string;
  cycleEnd: string;
  fileName: string;
  users: any[];
  dayEntries: any[];
  previewOnly?: boolean;
}): Promise<{ base64: string; fileName: string; wb: any }> {
  const { cycleStart, cycleEnd, fileName, users = [], dayEntries = [], previewOnly } = params;

  let sumChecked = 0, sumDir = 0, sumRewAcc = 0, sumRewPend = 0, sumRej = 0, sumDisp = 0;
  let sumBiwRev = 0, sumBiwAcc = 0, sumBiwRej = 0, sumBiwRew = 0;
  let sumTvsRev = 0, sumTvsAcc = 0, sumTvsRej = 0, sumTvsRew = 0;

  const ptDataRows: any[][] = [];
  users.forEach((u: any) => {
    const chk = Number(u.totalChecked ?? u.totalSubmitted ?? 0);
    const dir = Number(u.directOk ?? u.accepted ?? 0);
    const ra = Number(u.reworkAccepted ?? u.reworkQcCompleted ?? 0);
    const rp = Number(u.reworkPending ?? u.reworkQcPending ?? 0);
    const rej = Number(u.rejected ?? 0);
    const disp = Number(u.dispatched ?? 0);
    const bRev = Number(u.biwTotalReviewed ?? ((u.biwAccepted || 0) + (u.biwRejected || 0) + (u.biwReworked || 0)));
    const bAcc = Number(u.biwAccepted ?? 0);
    const bRej = Number(u.biwRejected ?? 0);
    const bRew = Number(u.biwReworked ?? 0);
    const tRev = Number(u.tvsTotalReviewed ?? ((u.tvsAccepted || 0) + (u.tvsRejected || 0) + (u.tvsReworked || 0)));
    const tAcc = Number(u.tvsAccepted ?? 0);
    const tRej = Number(u.tvsRejected ?? 0);
    const tRew = Number(u.tvsReworked ?? 0);

    sumChecked += chk; sumDir += dir; sumRewAcc += ra; sumRewPend += rp; sumRej += rej; sumDisp += disp;
    sumBiwRev += bRev; sumBiwAcc += bAcc; sumBiwRej += bRej; sumBiwRew += bRew;
    sumTvsRev += tRev; sumTvsAcc += tAcc; sumTvsRej += tRej; sumTvsRew += tRew;

    ptDataRows.push([
      stripInvalidXmlChars(u.name || u.username || 'Unknown'),
      stripInvalidXmlChars(u.tenantName || u.plantName || ''),
      chk, dir, ra, rp, rej, disp,
      bRev, bAcc, bRej, bRew,
      tRev, tAcc, tRej, tRew,
      u.performanceScore != null ? `${u.performanceScore}%` : '-'
    ]);
  });

  const ptRows: any[][] = [
    [`Performance Table & Dashboard (${cycleStart} to ${cycleEnd})`],
    ['Total Staff', users.length, 'Total Checked', sumChecked, 'Direct Ok', sumDir, 'Dispatched', sumDisp, 'BIW Reviewed', sumBiwRev, 'TVS Reviewed', sumTvsRev],
    [],
    [
      'Inspector / User', 'Plant / Tenant', 'Total Checked', 'Direct Ok', 'Rework Accepted', 'Rework Pending',
      'Rejected', 'Dispatched', 'BIW Reviewed', 'BIW Accepted', 'BIW Rejected', 'BIW Reworked',
      'TVS Reviewed', 'TVS Accepted', 'TVS Rejected', 'TVS Reworked', 'Score %'
    ],
    ...ptDataRows,
    [
      'TOTAL', `${users.length} Staff`, sumChecked, sumDir, sumRewAcc, sumRewPend, sumRej, sumDisp,
      sumBiwRev, sumBiwAcc, sumBiwRej, sumBiwRew, sumTvsRev, sumTvsAcc, sumTvsRej, sumTvsRew,
      sumChecked > 0 ? `${Math.round((sumDir / sumChecked) * 100)}%` : '-'
    ]
  ];

  const dwRows: any[][] = [
    [`Day-Wise BIW & TVS Contribution (${cycleStart} to ${cycleEnd})`],
    [],
    ['Date', 'Form / Tenant', 'BIW Entered', 'BIW Acc', 'BIW Rej', 'BIW Rew', 'TVS Entered', 'TVS Acc', 'TVS Rej', 'TVS Rew', 'Total']
  ];
  let dwBiwEnt = 0, dwBiwAcc = 0, dwBiwRej = 0, dwBiwRew = 0, dwTvsEnt = 0, dwTvsAcc = 0, dwTvsRej = 0, dwTvsRew = 0;

  dayEntries.forEach((d: any) => {
    const dateLabel = stripInvalidXmlChars(d.date || d._id || '');
    const biwEnt = Number(d.biwTotal ?? d.biwEntered ?? d.biwCount ?? 0);
    const biwAcc = Number(d.biwAccepted ?? 0);
    const biwRej = Number(d.biwRejected ?? 0);
    const biwRew = Number(d.biwReworked ?? 0);
    const tvsEnt = Number(d.tvsTotal ?? d.tvsEntered ?? d.tvsCount ?? 0);
    const tvsAcc = Number(d.tvsAccepted ?? 0);
    const tvsRej = Number(d.tvsRejected ?? 0);
    const tvsRew = Number(d.tvsReworked ?? 0);

    dwBiwEnt += biwEnt; dwBiwAcc += biwAcc; dwBiwRej += biwRej; dwBiwRew += biwRew;
    dwTvsEnt += tvsEnt; dwTvsAcc += tvsAcc; dwTvsRej += tvsRej; dwTvsRew += tvsRew;

    dwRows.push([
      dateLabel,
      stripInvalidXmlChars(d.formTitle || d.tenantName || 'All'),
      biwEnt, biwAcc, biwRej, biwRew,
      tvsEnt, tvsAcc, tvsRej, tvsRew,
      biwEnt + tvsEnt
    ]);
  });

  dwRows.push([
    'TOTAL', `${dayEntries.length} Days`,
    dwBiwEnt, dwBiwAcc, dwBiwRej, dwBiwRew,
    dwTvsEnt, dwTvsAcc, dwTvsRej, dwTvsRew,
    dwBiwEnt + dwTvsEnt
  ]);

  // Build SheetJS workbook for modal preview grid
  const previewWb = XLSX.utils.book_new();
  const wsPtPreview = XLSX.utils.aoa_to_sheet(ptRows);
  wsPtPreview['!merges'] = [{ s: { r: 0, c: 0 }, e: { r: 0, c: 16 } }];
  wsPtPreview['!cols'] = [{ wch: 24 }, { wch: 16 }, ...Array(15).fill({ wch: 15 })];
  XLSX.utils.book_append_sheet(previewWb, wsPtPreview, 'Performance Table');

  const wsDwPreview = XLSX.utils.aoa_to_sheet(dwRows);
  wsDwPreview['!merges'] = [{ s: { r: 0, c: 0 }, e: { r: 0, c: 10 } }];
  wsDwPreview['!cols'] = [{ wch: 16 }, { wch: 26 }, ...Array(9).fill({ wch: 13 })];
  XLSX.utils.book_append_sheet(previewWb, wsDwPreview, 'Day-Wise Contribution');

  if (previewOnly) {
    return { base64: '', fileName, wb: previewWb };
  }

  // Build standards-compliant OOXML workbook via ExcelJS for reliable Microsoft Excel opening
  const wb = new ExcelJS.Workbook();
  wb.creator = 'Focus Engineering';
  wb.created = new Date();

  const populateSheet = (
    name: string,
    rows: any[][],
    colWidths: number[],
    headerRowIdx: number,
    summaryRowIdx: number | null
  ) => {
    const ws = wb.addWorksheet(name);
    ws.columns = colWidths.map((width) => ({ width }));
    rows.forEach((rVals, rIdx) => {
      const row = ws.getRow(rIdx + 1);
      rVals.forEach((v, cIdx) => {
        const cell = row.getCell(cIdx + 1);
        cell.value = stripInvalidXmlChars(v);
        if (rIdx === 0) {
          applyCellStyle(cell, { bold: true, sz: 12, color: 'FFFFFFFF', bg: 'FF1E3A8A', align: 'left' });
        } else if (summaryRowIdx !== null && rIdx === summaryRowIdx) {
          applyCellStyle(cell, { bold: true, sz: 10, color: 'FF1E293B', bg: 'FFE0E7FF', align: 'center' });
        } else if (rIdx === headerRowIdx) {
          applyCellStyle(cell, { bold: true, sz: 10, color: 'FFFFFFFF', bg: 'FF334155', align: 'center', wrapText: true });
        } else if (rIdx === rows.length - 1) {
          applyCellStyle(cell, { bold: true, sz: 10, color: 'FF0F172A', bg: 'FFFEF08A', align: cIdx <= 1 ? 'left' : 'center' });
        } else if (rVals.length > 0) {
          applyCellStyle(cell, { sz: 10, align: cIdx <= 1 ? 'left' : 'center' });
        }
      });
    });
    ws.mergeCells(1, 1, 1, colWidths.length);
  };

  populateSheet('Performance Table', ptRows, [24, 16, ...Array(15).fill(15)], 3, 1);
  populateSheet('Day-Wise Contribution', dwRows, [16, 26, ...Array(9).fill(13)], 2, null);

  const buffer = await wb.xlsx.writeBuffer();
  const base64 = uint8ToBase64(new Uint8Array(buffer));
  return { base64, fileName, wb: previewWb };
}
