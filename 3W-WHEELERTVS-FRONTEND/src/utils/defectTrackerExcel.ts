import * as XLSX from 'xlsx-js-style';
import * as ExcelJSNS from 'exceljs';
import type * as ExcelJSTypes from 'exceljs';
import {
  renderDonutChartPng,
  renderDayTrendChartPng,
  renderParetoChartPng,
  renderUnitEfficiencyChartPng,
  renderInspectorEfficiencyChartPng
} from './excelChartRenderer';

const ExcelJS: typeof ExcelJSTypes =
  (ExcelJSNS as any)?.Workbook
    ? (ExcelJSNS as any)
    : (ExcelJSNS as any)?.default?.Workbook
      ? (ExcelJSNS as any).default
      : (window as any).ExcelJS;

export interface DefectTrackerForm {
  id: string;
  _id: string;
  title: string;
  defects: Array<{ name: string; byDay: Record<number, number>; total: number }>;
  dailyTotals: Record<number, number>;
  grandTotal: number;
  topDefects: Array<{ name: string; qty: number; photoUrl?: string | null }>;
  dailyEfficiency?: Array<{
    date: string;
    total: number;
    dispatched: number;
    rejected: number;
    reworkCompleted?: number;
    reworkPending?: number;
    directOk: number;
  }>;
  dailyInspectorPerformance?: Array<{
    date: string;
    inspector: string;
    total: number;
    directOk: number;
    reworkCompleted: number;
    reworkPending: number;
    rejected: number;
    dispatched: number;
  }>;
  inspectors?: Array<{
    name: string;
    total: number;
    directOk: number;
    rework: number;
    rejected: number;
    dispatched: number;
    biwAccepted: number;
    biwReworked: number;
    tvsAccepted: number;
    tvsReworked: number;
  }>;
}

export interface DefectTrackerInput {
  forms: DefectTrackerForm[];
  monthLabel?: string;
  dashboardSummary?: any;
  formsSummary?: any[];
}

const THIN_BORDER = {
  top: { style: 'thin', color: { rgb: '000000' } },
  bottom: { style: 'thin', color: { rgb: '000000' } },
  left: { style: 'thin', color: { rgb: '000000' } },
  right: { style: 'thin', color: { rgb: '000000' } }
};

const STYLE_YELLOW_BOLD = {
  font: { name: 'Arial', sz: 11, bold: true, color: { rgb: '000000' } },
  fill: { patternType: 'solid', fgColor: { rgb: 'FFFF00' } },
  alignment: { horizontal: 'center', vertical: 'center' },
  border: THIN_BORDER
};

const STYLE_HEADER_BOLD = {
  font: { name: 'Arial', sz: 11, bold: true, color: { rgb: '000000' } },
  alignment: { horizontal: 'center', vertical: 'center', wrapText: true },
  border: THIN_BORDER
};

const STYLE_CELL_CENTER = {
  font: { name: 'Arial', sz: 10, color: { rgb: '000000' } },
  alignment: { horizontal: 'center', vertical: 'center' },
  border: THIN_BORDER
};

const STYLE_CELL_LEFT = {
  font: { name: 'Arial', sz: 10, color: { rgb: '000000' } },
  alignment: { horizontal: 'left', vertical: 'center' },
  border: THIN_BORDER
};

const STYLE_TOTAL_RED = {
  font: { name: 'Arial', sz: 10, bold: true, color: { rgb: 'DC2626' } },
  alignment: { horizontal: 'center', vertical: 'center' },
  border: THIN_BORDER
};

const STYLE_PARETO_HEADER = {
  font: { name: 'Arial', sz: 10, bold: true, color: { rgb: 'FFFFFF' } },
  fill: { patternType: 'solid', fgColor: { rgb: 'B91C1C' } },
  alignment: { horizontal: 'center', vertical: 'center' },
  border: THIN_BORDER
};

function sanitizeSheetName(name: string, used: Set<string>): string {
  const base = `${String(name || 'Form').replace(/[\\/?*[\]:]/g, '-').trim()} Defects`;
  let clean = base.slice(0, 31);
  let candidate = clean;
  let idx = 2;
  while (used.has(candidate.toLowerCase())) {
    const suffix = ` ${idx++}`;
    candidate = clean.slice(0, 31 - suffix.length) + suffix;
  }
  used.add(candidate.toLowerCase());
  return candidate;
}

function applyRangeStyle(ws: any, rStart: number, cStart: number, rEnd: number, cEnd: number, style: any) {
  for (let r = rStart; r <= rEnd; r++) {
    for (let c = cStart; c <= cEnd; c++) {
      const ref = XLSX.utils.encode_cell({ r, c });
      if (!ws[ref]) ws[ref] = { t: 's', v: '' };
      ws[ref].s = style;
    }
  }
}

export function buildDefectTrackerWorkbook(input: DefectTrackerInput) {
  const wb = XLSX.utils.book_new();
  const usedNames = new Set<string>(['dashboard']);
  const monthLabel = input.monthLabel || new Date().toLocaleDateString('en-GB', { month: 'short', year: '2-digit' }).replace(' ', ' - ');

  // =========================================================================
  // SHEET 1: Dashboard (Quality & Performance Dashboard KPIs + Form Breakdown)
  // =========================================================================
  const ds = input.dashboardSummary || {};
  const fsList = input.formsSummary || [];
  const dashRows: any[][] = [];
  const dashMerges: any[] = [];
  const dashStyles: Array<{ r1: number; c1: number; r2: number; c2: number; s: any }> = [];

  dashRows.push([`Quality & Performance Dashboard — Summary`, '', '', '', '', '', '', `Period: ${monthLabel}`, '', '', '']);
  dashMerges.push({ s: { r: 0, c: 0 }, e: { r: 0, c: 6 } });
  dashMerges.push({ s: { r: 0, c: 7 }, e: { r: 0, c: 10 } });
  dashStyles.push({ r1: 0, c1: 0, r2: 0, c2: 10, s: STYLE_YELLOW_BOLD });

  dashRows.push([]);

  // KPI Overview Table
  dashRows.push(['Inspection KPIs', 'Count', 'Rate / Share', '', 'Review & Dispatch KPIs', 'Count', 'Rate / Share', '', '', '', '']);
  dashStyles.push({ r1: 2, c1: 0, r2: 2, c2: 2, s: STYLE_HEADER_BOLD });
  dashStyles.push({ r1: 2, c1: 4, r2: 2, c2: 6, s: STYLE_HEADER_BOLD });

  const totalChecked = ds.totalChecked ?? 0;
  const biwAccVal = (ds.biwAcceptCount || ds.biwAcceptedCount)
    ? (ds.biwAcceptCount ?? ds.biwAcceptedCount ?? 0)
    : fsList.reduce((s: number, f: any) => s + (f.biwAcceptCount ?? 0), 0);
  const biwDefVal = ds.biwDefectCount
    ? ds.biwDefectCount
    : fsList.reduce((s: number, f: any) => s + (f.biwDefectCount ?? 0), 0);
  const pct = (v: number) => totalChecked > 0 ? `${((v / totalChecked) * 100).toFixed(1)}%` : '0%';
  const kpiPairs: Array<[string, number, string, string, number, string]> = [
    ['Total Checked', totalChecked, '100%', 'Dispatched', ds.totalDispatched ?? 0, pct(ds.totalDispatched ?? 0)],
    ['Total Accepted', ds.totalAccepted ?? 0, `${ds.overallAcceptRate ?? 0}%`, 'Pending Dispatch', ds.pendingDispatch ?? 0, pct(ds.pendingDispatch ?? 0)],
    ['Direct Ok', ds.directOkCount ?? 0, pct(ds.directOkCount ?? 0), 'Total BIW Review', ds.totalBiwReviewed ?? (biwAccVal + biwDefVal), pct(ds.totalBiwReviewed ?? (biwAccVal + biwDefVal))],
    ['Rework Accepted', ds.reworkAcceptedCount ?? 0, pct(ds.reworkAcceptedCount ?? 0), 'BIW Accepted', biwAccVal, pct(biwAccVal)],
    ['Rework (Active)', ds.totalRework1 ?? 0, pct(ds.totalRework1 ?? 0), 'BIW Defects / Rework', biwDefVal, pct(biwDefVal)],
    ['Rejected', ds.rejectedCount ?? 0, pct(ds.rejectedCount ?? 0), 'Total TVS Review', ds.tvsReviewedCount ?? 0, pct(ds.tvsReviewedCount ?? 0)],
    ['Total Defects', ds.totalDefects ?? 0, `${ds.overallDefectRate ?? 0}%`, 'TVS Accepted', ds.tvsAcceptCount ?? 0, pct(ds.tvsAcceptCount ?? 0)],
    ['Exemplary Staff', ds.exemplaryCount ?? 0, '-', 'TVS Defects / Rework', (ds.tvsReworkCount ?? 0) + (ds.tvsRejectCount ?? 0), pct((ds.tvsReworkCount ?? 0) + (ds.tvsRejectCount ?? 0))],
    ['', 0, '', 'Pending TVS Review', ds.pendingTvsReview ?? 0, pct(ds.pendingTvsReview ?? 0)],
  ];

  kpiPairs.forEach(([l1, v1, p1, l2, v2, p2]) => {
    const rIdx = dashRows.length;
    dashRows.push([l1, l1 ? v1 : '', p1, '', l2, v2, p2, '', '', '', '']);
    if (l1) {
      dashStyles.push({ r1: rIdx, c1: 0, r2: rIdx, c2: 0, s: STYLE_CELL_LEFT });
      dashStyles.push({ r1: rIdx, c1: 1, r2: rIdx, c2: 2, s: STYLE_CELL_CENTER });
    }
    dashStyles.push({ r1: rIdx, c1: 4, r2: rIdx, c2: 4, s: STYLE_CELL_LEFT });
    dashStyles.push({ r1: rIdx, c1: 5, r2: rIdx, c2: 6, s: STYLE_CELL_CENTER });
  });

  dashRows.push([]);

  // Form-Wise Breakdown Table
  const fHdrIdx = dashRows.length;
  dashRows.push(['Form Name', 'Total Checked', 'Direct Ok', 'Rework Accepted', 'Rework', 'Rejected', 'Dispatched', 'BIW Accepted', 'BIW Defects', 'TVS Accepted', 'TVS Rework']);
  dashStyles.push({ r1: fHdrIdx, c1: 0, r2: fHdrIdx, c2: 10, s: STYLE_YELLOW_BOLD });

  fsList.forEach(f => {
    const rIdx = dashRows.length;
    dashRows.push([
      f.title,
      f.totalChecked ?? 0,
      f.directOkCount ?? f.acceptCount ?? 0,
      f.reworkAcceptedCount ?? 0,
      f.rework1Count ?? 0,
      f.rejectedCount ?? 0,
      f.dispatchedCount ?? 0,
      f.biwAcceptCount ?? 0,
      f.biwDefectCount ?? 0,
      f.tvsAcceptCount ?? 0,
      f.tvsReworkCount ?? 0
    ]);
    dashStyles.push({ r1: rIdx, c1: 0, r2: rIdx, c2: 0, s: STYLE_CELL_LEFT });
    dashStyles.push({ r1: rIdx, c1: 1, r2: rIdx, c2: 10, s: STYLE_CELL_CENTER });
  });

  const wsDash = XLSX.utils.aoa_to_sheet(dashRows);
  wsDash['!merges'] = dashMerges;
  wsDash['!cols'] = [
    { wch: 28 }, { wch: 14 }, { wch: 14 }, { wch: 16 },
    { wch: 24 }, { wch: 14 }, { wch: 14 }, { wch: 14 },
    { wch: 14 }, { wch: 14 }, { wch: 14 }
  ];
  for (const st of dashStyles) {
    applyRangeStyle(wsDash, st.r1, st.c1, st.r2, st.c2, st.s);
  }
  XLSX.utils.book_append_sheet(wb, wsDash, 'Dashboard');

  const forms = input.forms || [];
  if (forms.length === 0) {
    return wb;
  }

  for (const f of forms) {
    const sheetName = sanitizeSheetName(f.title, usedNames);
    const days = Array.from({ length: 31 }, (_, i) => i + 1);
    const rows: any[][] = [];
    const merges: any[] = [];
    const styles: Array<{ r1: number; c1: number; r2: number; c2: number; s: any }> = [];

    // Row 0: Yellow Form Banner + Month label
    // Columns: 0=Sl.No, 1=Defect, 2=Date, 3..33=Days 1..31, 34=Total, 35=spacer, 36=Top Defect, 37=Qty
    const row0 = new Array(38).fill('');
    row0[0] = f.title;
    row0[30] = `Month: ${monthLabel}`;
    rows.push(row0);
    merges.push({ s: { r: 0, c: 0 }, e: { r: 0, c: 4 } });
    merges.push({ s: { r: 0, c: 30 }, e: { r: 0, c: 34 } });
    styles.push({ r1: 0, c1: 0, r2: 0, c2: 4, s: STYLE_YELLOW_BOLD });
    styles.push({ r1: 0, c1: 30, r2: 0, c2: 34, s: STYLE_HEADER_BOLD });

    // Row 1: Top Trend & Pareto section header
    const row1 = new Array(38).fill('');
    row1[0] = 'Day wise Trend (UOM: No of defects)';
    row1[18] = `Top Defect Pareto (${f.title}) - ${monthLabel}`;
    rows.push(row1);
    merges.push({ s: { r: 1, c: 0 }, e: { r: 1, c: 15 } });
    merges.push({ s: { r: 1, c: 18 }, e: { r: 1, c: 34 } });
    styles.push({ r1: 1, c1: 0, r2: 1, c2: 15, s: STYLE_HEADER_BOLD });
    styles.push({ r1: 1, c1: 18, r2: 1, c2: 34, s: STYLE_PARETO_HEADER });

    // Row 2: Top Defect Pareto labels + Qty (compact summary at top)
    const top10 = (f.topDefects || []).slice(0, 10);
    const row2 = new Array(38).fill('');
    row2[0] = 'Day';
    days.slice(0, 15).forEach((d, idx) => { row2[idx + 1] = d; });
    top10.forEach((t, idx) => { row2[18 + idx] = t.name; });
    rows.push(row2);
    styles.push({ r1: 2, c1: 0, r2: 2, c2: 15, s: STYLE_CELL_CENTER });
    styles.push({ r1: 2, c1: 18, r2: 2, c2: 27, s: STYLE_CELL_CENTER });

    const row3 = new Array(38).fill('');
    row3[0] = 'Defects';
    days.slice(0, 15).forEach((d, idx) => { row3[idx + 1] = f.dailyTotals?.[d] || 0; });
    top10.forEach((t, idx) => { row3[18 + idx] = t.qty; });
    rows.push(row3);
    styles.push({ r1: 3, c1: 0, r2: 3, c2: 15, s: STYLE_TOTAL_RED });
    styles.push({ r1: 3, c1: 18, r2: 3, c2: 27, s: STYLE_TOTAL_RED });

    rows.push(new Array(38).fill('')); // Row 4 spacer

    // Row 5: Main Matrix Header ("Defects" + "Date" + Days 1..31 + Total + Side Top Defects)
    const hdrRow = rows.length;
    const row5 = new Array(38).fill('');
    row5[0] = 'Defects';
    row5[2] = 'Date';
    days.forEach((d, idx) => { row5[3 + idx] = d; });
    row5[34] = 'Total';
    row5[36] = 'Defect';
    row5[37] = 'Qty';
    rows.push(row5);
    merges.push({ s: { r: hdrRow, c: 0 }, e: { r: hdrRow, c: 1 } });
    styles.push({ r1: hdrRow, c1: 0, r2: hdrRow, c2: 2, s: STYLE_HEADER_BOLD });
    styles.push({ r1: hdrRow, c1: 3, r2: hdrRow, c2: 34, s: STYLE_YELLOW_BOLD });
    styles.push({ r1: hdrRow, c1: 36, r2: hdrRow, c2: 37, s: STYLE_YELLOW_BOLD });

    // Row 6: Subheader ("Sl. No", "% of rework")
    const subHdrRow = rows.length;
    const row6 = new Array(38).fill('');
    row6[0] = 'Sl. No';
    row6[1] = '% of rework';
    rows.push(row6);
    styles.push({ r1: subHdrRow, c1: 0, r2: subHdrRow, c2: 34, s: STYLE_HEADER_BOLD });

    // Defect Matrix Rows
    const defects = f.defects || [];
    const totalRowsCount = Math.max(defects.length, top10.length, 1);

    for (let i = 0; i < totalRowsCount; i++) {
      const rIdx = rows.length;
      const row = new Array(38).fill('');
      const d = defects[i];
      if (d) {
        row[0] = i + 1;
        row[1] = d.name;
        row[2] = '';
        days.forEach((dayNum, idx) => {
          const val = d.byDay?.[dayNum] || 0;
          row[3 + idx] = val > 0 ? val : '';
        });
        row[34] = d.total || 0;
      }
      const sideTop = top10[i];
      if (sideTop) {
        row[36] = sideTop.name;
        row[37] = sideTop.qty;
      }
      rows.push(row);

      if (d) {
        styles.push({ r1: rIdx, c1: 0, r2: rIdx, c2: 0, s: STYLE_CELL_CENTER });
        styles.push({ r1: rIdx, c1: 1, r2: rIdx, c2: 1, s: STYLE_CELL_LEFT });
        styles.push({ r1: rIdx, c1: 2, r2: rIdx, c2: 33, s: STYLE_CELL_CENTER });
        styles.push({ r1: rIdx, c1: 34, r2: rIdx, c2: 34, s: STYLE_TOTAL_RED });
      }
      if (sideTop) {
        styles.push({ r1: rIdx, c1: 36, r2: rIdx, c2: 36, s: STYLE_CELL_LEFT });
        styles.push({ r1: rIdx, c1: 37, r2: rIdx, c2: 37, s: STYLE_YELLOW_BOLD });
      }
    }

    // Bottom Yellow Total Row
    const totRowIdx = rows.length;
    const totRow = new Array(38).fill('');
    totRow[0] = 'Total';
    days.forEach((dayNum, idx) => {
      totRow[3 + idx] = f.dailyTotals?.[dayNum] || 0;
    });
    totRow[34] = f.grandTotal || 0;
    rows.push(totRow);
    merges.push({ s: { r: totRowIdx, c: 0 }, e: { r: totRowIdx, c: 2 } });
    styles.push({ r1: totRowIdx, c1: 0, r2: totRowIdx, c2: 34, s: STYLE_YELLOW_BOLD });

    const ws = XLSX.utils.aoa_to_sheet(rows);
    ws['!merges'] = merges;
    const cols: any[] = [
      { wch: 8 },
      { wch: 36 },
      { wch: 8 },
      ...days.map(() => ({ wch: 4.5 })),
      { wch: 8 },
      { wch: 3 },
      { wch: 32 },
      { wch: 8 }
    ];
    ws['!cols'] = cols;

    for (const st of styles) {
      applyRangeStyle(ws, st.r1, st.c1, st.r2, st.c2, st.s);
    }

    (ws as any)['!chartData'] = {
      title: f.title,
      monthLabel,
      dailyTotals: f.dailyTotals || {},
      topDefects: top10
    };

    XLSX.utils.book_append_sheet(wb, ws, sheetName);
  }

  return wb;
}

function uint8ToBase64(bytes: Uint8Array): string {
  let binary = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}

const EXCELJS_THIN_BORDER: Partial<ExcelJSTypes.Borders> = {
  top: { style: 'thin', color: { argb: 'FF000000' } },
  bottom: { style: 'thin', color: { argb: 'FF000000' } },
  left: { style: 'thin', color: { argb: 'FF000000' } },
  right: { style: 'thin', color: { argb: 'FF000000' } }
};

function styleExcelJsCell(cell: ExcelJSTypes.Cell, opts: {
  bold?: boolean;
  size?: number;
  color?: string;
  bg?: string;
  align?: 'left' | 'center' | 'right';
  border?: boolean;
}) {
  cell.font = {
    name: 'Arial',
    size: opts.size || 10,
    bold: Boolean(opts.bold),
    color: { argb: opts.color || 'FF000000' }
  };
  if (opts.bg) {
    cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: opts.bg } };
  }
  cell.alignment = { horizontal: opts.align || 'center', vertical: 'center', wrapText: true };
  if (opts.border !== false) {
    cell.border = EXCELJS_THIN_BORDER;
  }
}

export async function buildDefectTrackerBase64WithCharts(input: DefectTrackerInput): Promise<string> {
  const wb = new ExcelJS.Workbook();
  const usedNames = new Set<string>(['dashboard']);
  const monthLabel = input.monthLabel || new Date().toLocaleDateString('en-GB', { month: 'short', year: '2-digit' }).replace(' ', ' - ');

  const ds = input.dashboardSummary || {};
  const fsList = input.formsSummary || [];
  const forms = input.forms || [];

  // =========================================================================
  // SHEET 1: Dashboard (KPIs + Form-Wise Table + Embedded Charts)
  // =========================================================================
  const wsDash = wb.addWorksheet('Dashboard');
  wsDash.columns = [
    { width: 28 }, { width: 14 }, { width: 14 }, { width: 4 },
    { width: 24 }, { width: 14 }, { width: 14 }, { width: 14 },
    { width: 14 }, { width: 14 }, { width: 14 }
  ];

  wsDash.mergeCells('A1:G1');
  wsDash.getCell('A1').value = 'Quality & Performance Dashboard — Summary';
  wsDash.mergeCells('H1:K1');
  wsDash.getCell('H1').value = `Period: ${monthLabel}`;
  for (let c = 1; c <= 11; c++) {
    styleExcelJsCell(wsDash.getRow(1).getCell(c), { bold: true, size: 12, bg: 'FFFFFF00' });
  }
  wsDash.getRow(1).height = 24;

  // KPI Table Header (Row 3)
  wsDash.getCell('A3').value = 'Inspection KPIs';
  wsDash.getCell('B3').value = 'Count';
  wsDash.getCell('C3').value = 'Rate / Share';
  wsDash.getCell('E3').value = 'Review & Dispatch KPIs';
  wsDash.getCell('F3').value = 'Count';
  wsDash.getCell('G3').value = 'Rate / Share';
  [1, 2, 3, 5, 6, 7].forEach(c => styleExcelJsCell(wsDash.getRow(3).getCell(c), { bold: true, bg: 'FFFCE4D6' }));

  const totalChecked = ds.totalChecked ?? 0;
  const biwAccVal = (ds.biwAcceptCount || ds.biwAcceptedCount)
    ? (ds.biwAcceptCount ?? ds.biwAcceptedCount ?? 0)
    : fsList.reduce((s: number, f: any) => s + (f.biwAcceptCount ?? 0), 0);
  const biwDefVal = ds.biwDefectCount
    ? ds.biwDefectCount
    : fsList.reduce((s: number, f: any) => s + (f.biwDefectCount ?? 0), 0);
  const pct = (v: number) => totalChecked > 0 ? `${((v / totalChecked) * 100).toFixed(1)}%` : '0%';

  const kpiPairs: Array<[string, number, string, string, number, string]> = [
    ['Total Checked', totalChecked, '100%', 'Dispatched', ds.totalDispatched ?? 0, pct(ds.totalDispatched ?? 0)],
    ['Total Accepted', ds.totalAccepted ?? 0, `${ds.overallAcceptRate ?? 0}%`, 'Pending Dispatch', ds.pendingDispatch ?? 0, pct(ds.pendingDispatch ?? 0)],
    ['Direct Ok', ds.directOkCount ?? 0, pct(ds.directOkCount ?? 0), 'Total BIW Review', ds.totalBiwReviewed ?? (biwAccVal + biwDefVal), pct(ds.totalBiwReviewed ?? (biwAccVal + biwDefVal))],
    ['Rework Accepted', ds.reworkAcceptedCount ?? 0, pct(ds.reworkAcceptedCount ?? 0), 'BIW Accepted', biwAccVal, pct(biwAccVal)],
    ['Rework (Active)', ds.totalRework1 ?? 0, pct(ds.totalRework1 ?? 0), 'BIW Defects / Rework', biwDefVal, pct(biwDefVal)],
    ['Rejected', ds.rejectedCount ?? 0, pct(ds.rejectedCount ?? 0), 'Total TVS Review', ds.tvsReviewedCount ?? 0, pct(ds.tvsReviewedCount ?? 0)],
    ['Total Defects', ds.totalDefects ?? 0, `${ds.overallDefectRate ?? 0}%`, 'TVS Accepted', ds.tvsAcceptCount ?? 0, pct(ds.tvsAcceptCount ?? 0)],
    ['Exemplary Staff', ds.exemplaryCount ?? 0, '-', 'TVS Defects / Rework', (ds.tvsReworkCount ?? 0) + (ds.tvsRejectCount ?? 0), pct((ds.tvsReworkCount ?? 0) + (ds.tvsRejectCount ?? 0))],
    ['', 0, '', 'Pending TVS Review', ds.pendingTvsReview ?? 0, pct(ds.pendingTvsReview ?? 0)]
  ];

  kpiPairs.forEach(([l1, v1, p1, l2, v2, p2], idx) => {
    const r = 4 + idx;
    const row = wsDash.getRow(r);
    if (l1) {
      row.getCell(1).value = l1;
      row.getCell(2).value = v1;
      row.getCell(3).value = p1;
      styleExcelJsCell(row.getCell(1), { align: 'left' });
      styleExcelJsCell(row.getCell(2), { bold: true });
      styleExcelJsCell(row.getCell(3), {});
    }
    row.getCell(5).value = l2;
    row.getCell(6).value = v2;
    row.getCell(7).value = p2;
    styleExcelJsCell(row.getCell(5), { align: 'left' });
    styleExcelJsCell(row.getCell(6), { bold: true });
    styleExcelJsCell(row.getCell(7), {});
  });

  // Form-Wise Breakdown Table (Row 14+)
  const fHdrRow = 14;
  const fHeaders = ['Form Name', 'Total Checked', 'Direct Ok', 'Rework Accepted', 'Rework', 'Rejected', 'Dispatched', 'BIW Accepted', 'BIW Defects', 'TVS Accepted', 'TVS Rework'];
  fHeaders.forEach((h, i) => {
    const cell = wsDash.getRow(fHdrRow).getCell(i + 1);
    cell.value = h;
    styleExcelJsCell(cell, { bold: true, bg: 'FFFFFF00' });
  });
  fsList.forEach((f, idx) => {
    const r = fHdrRow + 1 + idx;
    const row = wsDash.getRow(r);
    const vals = [
      f.title,
      f.totalChecked ?? 0,
      f.directOkCount ?? f.acceptCount ?? 0,
      f.reworkAcceptedCount ?? 0,
      f.rework1Count ?? 0,
      f.rejectedCount ?? 0,
      f.dispatchedCount ?? 0,
      f.biwAcceptCount ?? 0,
      f.biwDefectCount ?? 0,
      f.tvsAcceptCount ?? 0,
      f.tvsReworkCount ?? 0
    ];
    vals.forEach((v, i) => {
      row.getCell(i + 1).value = v;
      styleExcelJsCell(row.getCell(i + 1), { align: i === 0 ? 'left' : 'center' });
    });
  });

  // Embed Dashboard Charts below Form-Wise table
  const chartStartRow = fHdrRow + fsList.length + 2;
  const donutPng = renderDonutChartPng({
    title: 'Overall Inspection Trend',
    directOk: ds.directOkCount ?? 0,
    reworkAccepted: ds.reworkAcceptedCount ?? 0,
    rework: ds.totalRework1 ?? 0,
    rejected: ds.rejectedCount ?? 0
  });
  if (donutPng) {
    const imgId = wb.addImage({ base64: donutPng, extension: 'png' });
    wsDash.addImage(imgId, {
      tl: { col: 0, row: chartStartRow },
      ext: { width: 480, height: 260 }
    });
  }

  const allTopMap = new Map<string, number>();
  forms.forEach(f => {
    (f.topDefects || []).forEach(t => {
      allTopMap.set(t.name, (allTopMap.get(t.name) || 0) + t.qty);
    });
  });
  const overallTop = Array.from(allTopMap.entries())
    .map(([name, qty]) => ({ name, qty }))
    .sort((a, b) => b.qty - a.qty)
    .slice(0, 10);

  const paretoAllPng = renderParetoChartPng({
    title: 'Overall Top Defects',
    monthLabel,
    topDefects: overallTop
  });
  if (paretoAllPng) {
    const imgId = wb.addImage({ base64: paretoAllPng, extension: 'png' });
    wsDash.addImage(imgId, {
      tl: { col: 5, row: chartStartRow },
      ext: { width: 540, height: 260 }
    });
  }

  // =========================================================================
  // PER-FORM DEFECT TRACKER SHEETS (with Embedded Day Trend + Pareto Charts)
  // =========================================================================
  const days = Array.from({ length: 31 }, (_, i) => i + 1);
  for (const f of forms) {
    const sheetName = sanitizeSheetName(f.title, usedNames);
    const ws = wb.addWorksheet(sheetName);

    ws.columns = [
      { width: 8 },
      { width: 34 },
      { width: 7 },
      ...days.map(() => ({ width: 4.2 })),
      { width: 7.5 },
      { width: 3 },
      { width: 30 },
      { width: 8 },
      { width: 20 }
    ];

    // Row 1: Yellow Form Banner + Month
    ws.mergeCells('A1:E1');
    ws.getCell('A1').value = f.title;
    for (let c = 1; c <= 5; c++) styleExcelJsCell(ws.getRow(1).getCell(c), { bold: true, size: 12, bg: 'FFFFFF00' });
    ws.mergeCells('AE1:AI1');
    ws.getCell('AE1').value = `Month: ${monthLabel}`;
    for (let c = 31; c <= 35; c++) styleExcelJsCell(ws.getRow(1).getCell(c), { bold: true, size: 11 });
    ws.getRow(1).height = 22;

    // Rows 2..11: Space for embedded Day wise Trend & Top Defect Pareto charts
    for (let r = 2; r <= 12; r++) ws.getRow(r).height = 18;

    const trendPng = renderDayTrendChartPng({
      title: f.title,
      dailyTotals: f.dailyTotals || {}
    });
    if (trendPng) {
      const imgId = wb.addImage({ base64: trendPng, extension: 'png' });
      ws.addImage(imgId, {
        tl: { col: 0, row: 1 },
        ext: { width: 640, height: 220 }
      });
    }

    const top10 = (f.topDefects || []).slice(0, 10);
    const paretoPng = renderParetoChartPng({
      title: f.title,
      monthLabel,
      topDefects: top10
    });
    if (paretoPng) {
      const imgId = wb.addImage({ base64: paretoPng, extension: 'png' });
      ws.addImage(imgId, {
        tl: { col: 16, row: 1 },
        ext: { width: 640, height: 220 }
      });
    }

    // Row 13: Main Matrix Header ("Defects", "Date", Days 1..31, Total, Side Top Defects)
    const hdrRow = 13;
    ws.mergeCells(`A${hdrRow}:B${hdrRow}`);
    ws.getCell(`A${hdrRow}`).value = 'Defects';
    styleExcelJsCell(ws.getCell(`A${hdrRow}`), { bold: true, size: 11 });
    styleExcelJsCell(ws.getCell(`B${hdrRow}`), { bold: true, size: 11 });
    ws.getCell(`C${hdrRow}`).value = 'Date';
    styleExcelJsCell(ws.getCell(`C${hdrRow}`), { bold: true });

    days.forEach((d, idx) => {
      const cell = ws.getRow(hdrRow).getCell(4 + idx);
      cell.value = d;
      styleExcelJsCell(cell, { bold: true, bg: 'FFFFFF00' });
    });
    ws.getRow(hdrRow).getCell(35).value = 'Total';
    styleExcelJsCell(ws.getRow(hdrRow).getCell(35), { bold: true, bg: 'FFFFFF00' });

    ws.getRow(hdrRow).getCell(37).value = 'Defect';
    ws.getRow(hdrRow).getCell(38).value = 'Qty';
    ws.getRow(hdrRow).getCell(39).value = 'Defect Photo';
    styleExcelJsCell(ws.getRow(hdrRow).getCell(37), { bold: true, bg: 'FFFFFF00' });
    styleExcelJsCell(ws.getRow(hdrRow).getCell(38), { bold: true, bg: 'FFFFFF00' });
    styleExcelJsCell(ws.getRow(hdrRow).getCell(39), { bold: true, bg: 'FFFFFF00' });

    // Row 14: Subheader ("Sl. No", "% of rework")
    const subRow = 14;
    ws.getRow(subRow).getCell(1).value = 'Sl. No';
    ws.getRow(subRow).getCell(2).value = '% of rework';
    for (let c = 1; c <= 35; c++) styleExcelJsCell(ws.getRow(subRow).getCell(c), { bold: true });

    // Matrix Rows
    const defects = f.defects || [];
    const totalRowsCount = Math.max(defects.length, top10.length, 1);
    for (let i = 0; i < totalRowsCount; i++) {
      const r = 15 + i;
      const row = ws.getRow(r);
      const d = defects[i];
      if (d) {
        row.getCell(1).value = i + 1;
        row.getCell(2).value = d.name;
        styleExcelJsCell(row.getCell(1), {});
        styleExcelJsCell(row.getCell(2), { align: 'left' });
        styleExcelJsCell(row.getCell(3), {});
        days.forEach((dayNum, idx) => {
          const val = d.byDay?.[dayNum] || 0;
          const c = row.getCell(4 + idx);
          if (val > 0) c.value = val;
          styleExcelJsCell(c, {});
        });
        row.getCell(35).value = d.total || 0;
        styleExcelJsCell(row.getCell(35), { bold: true, color: 'FFDC2626' });
      }
      const sideTop = top10[i];
      if (sideTop) {
        row.getCell(37).value = sideTop.name;
        row.getCell(38).value = sideTop.qty;
        styleExcelJsCell(row.getCell(37), { align: 'left' });
        styleExcelJsCell(row.getCell(38), { bold: true, bg: 'FFFFFF00' });
        styleExcelJsCell(row.getCell(39), {});
        if (sideTop.photoUrl) {
          try {
            let imgB64 = '';
            let ext: 'png' | 'jpeg' = 'jpeg';
            if (sideTop.photoUrl.startsWith('data:image/')) {
              ext = sideTop.photoUrl.startsWith('data:image/png') ? 'png' : 'jpeg';
              imgB64 = sideTop.photoUrl.split(',')[1] || '';
            } else {
              const resp = await fetch(sideTop.photoUrl);
              if (resp.ok) {
                const ct = resp.headers.get('content-type') || '';
                ext = ct.includes('png') || sideTop.photoUrl.toLowerCase().endsWith('.png') ? 'png' : 'jpeg';
                imgB64 = uint8ToBase64(new Uint8Array(await resp.arrayBuffer()));
              }
            }
            if (imgB64) {
              row.height = 65;
              const imgId = wb.addImage({ base64: imgB64, extension: ext });
              ws.addImage(imgId, {
                tl: { col: 38.08, row: r - 0.92 },
                ext: { width: 110, height: 60 }
              });
            } else {
              row.getCell(39).value = { text: sideTop.photoUrl, hyperlink: sideTop.photoUrl };
              row.getCell(39).font = { name: 'Arial', size: 9, color: { argb: 'FF2563EB' }, underline: true };
            }
          } catch {
            row.getCell(39).value = { text: sideTop.photoUrl, hyperlink: sideTop.photoUrl };
            row.getCell(39).font = { name: 'Arial', size: 9, color: { argb: 'FF2563EB' }, underline: true };
          }
        } else {
          row.getCell(39).value = 'No photo uploaded';
        }
      }
    }

    // Bottom Yellow Total Row
    const totRowNum = 15 + totalRowsCount;
    ws.mergeCells(`A${totRowNum}:C${totRowNum}`);
    ws.getCell(`A${totRowNum}`).value = 'Total';
    for (let c = 1; c <= 3; c++) styleExcelJsCell(ws.getRow(totRowNum).getCell(c), { bold: true, bg: 'FFFFFF00' });
    days.forEach((dayNum, idx) => {
      const cell = ws.getRow(totRowNum).getCell(4 + idx);
      cell.value = f.dailyTotals?.[dayNum] || 0;
      styleExcelJsCell(cell, { bold: true, bg: 'FFFFFF00' });
    });
    ws.getRow(totRowNum).getCell(35).value = f.grandTotal || 0;
    styleExcelJsCell(ws.getRow(totRowNum).getCell(35), { bold: true, bg: 'FFFFFF00' });

    // =========================================================================
    // <Form> Summary Tab (Unit Efficiency % + Inspector Efficiency % + Blue Tables)
    // =========================================================================
    const summaryTabName = sanitizeSheetName(
      f.title.slice(0, 22) + ' Summary',
      usedNames
    ).replace(/\s+Defects(\s*\d*)?$/i, '');
    const wsSum = wb.addWorksheet(summaryTabName);
    wsSum.columns = [
      { width: 14 }, { width: 15 }, { width: 13 }, { width: 13 }, { width: 13 },
      { width: 3 },
      { width: 22 }, { width: 14 }, { width: 13 }, { width: 12 }, { width: 12 }, { width: 12 }, { width: 13 }, { width: 13 }, { width: 14 },
      { width: 4 },
      { width: 14 }, { width: 22 }, { width: 14 }, { width: 12 }, { width: 16 }, { width: 15 }, { width: 11 }, { width: 12 }
    ];

    for (let r = 1; r <= 14; r++) wsSum.getRow(r).height = 18;

    const unitEffPng = renderUnitEfficiencyChartPng({
      title: f.title,
      dailyEfficiency: f.dailyEfficiency || []
    });
    if (unitEffPng) {
      const imgId = wb.addImage({ base64: unitEffPng, extension: 'png' });
      wsSum.addImage(imgId, { tl: { col: 0, row: 0 }, ext: { width: 580, height: 240 } });
    }

    const inspEffPng = renderInspectorEfficiencyChartPng({
      title: f.title,
      inspectors: (f.inspectors || []).map(i => ({ name: i.name, total: i.total, directOk: i.directOk }))
    });
    if (inspEffPng) {
      const imgId = wb.addImage({ base64: inspEffPng, extension: 'png' });
      wsSum.addImage(imgId, { tl: { col: 6, row: 0 }, ext: { width: 620, height: 240 } });
    }

    // Blue Header Style
    const styleBlueHeader = (cell: ExcelJS.Cell) =>
      styleExcelJsCell(cell, { bold: true, size: 10, color: 'FFFFFFFF', bg: 'FF1E40AF' });
    const styleGrandTotal = (cell: ExcelJS.Cell, align: 'left' | 'center' = 'center') =>
      styleExcelJsCell(cell, { bold: true, size: 10, bg: 'FFDBEAFE', align });

    // Left Table (Row 16): Daily Status %
    const tblStart = 16;
    wsSum.mergeCells(`A${tblStart}:E${tblStart}`);
    wsSum.getCell(`A${tblStart}`).value = `${f.title} Daily Status %`;
    for (let c = 1; c <= 5; c++) styleBlueHeader(wsSum.getRow(tblStart).getCell(c));

    const leftHdrs = ['Date', 'Total Inspection', 'Direct Pass %', 'Rejection %', 'Dispatch %'];
    leftHdrs.forEach((h, i) => {
      const c = wsSum.getRow(tblStart + 1).getCell(i + 1);
      c.value = h;
      styleBlueHeader(c);
    });

    const effList = f.dailyEfficiency || [];
    let sumTot = 0, sumDir = 0, sumRej = 0, sumDisp = 0;
    effList.forEach((d, idx) => {
      const r = tblStart + 2 + idx;
      const row = wsSum.getRow(r);
      const dirPct = d.total > 0 ? `${Math.round((d.directOk / d.total) * 100)}%` : '0%';
      const rejPct = d.total > 0 ? `${Math.round((d.rejected / d.total) * 100)}%` : '0%';
      const dispPct = d.total > 0 ? `${Math.round((d.dispatched / d.total) * 100)}%` : '0%';
      sumTot += d.total; sumDir += d.directOk; sumRej += d.rejected; sumDisp += d.dispatched;
      [d.date, d.total, dirPct, rejPct, dispPct].forEach((v, i) => {
        row.getCell(i + 1).value = v;
        styleExcelJsCell(row.getCell(i + 1), {});
      });
    });

    const leftGtRow = tblStart + 2 + effList.length;
    [
      'Grand Total',
      sumTot,
      sumTot > 0 ? `${Math.round((sumDir / sumTot) * 100)}%` : '0%',
      sumTot > 0 ? `${Math.round((sumRej / sumTot) * 100)}%` : '0%',
      sumTot > 0 ? `${Math.round((sumDisp / sumTot) * 100)}%` : '0%'
    ].forEach((v, i) => {
      const c = wsSum.getRow(leftGtRow).getCell(i + 1);
      c.value = v;
      styleGrandTotal(c, i === 0 ? 'left' : 'center');
    });

    // Below Left Table: Daily Status (Counts + %)
    const dsStart = leftGtRow + 2;
    wsSum.mergeCells(`A${dsStart}:I${dsStart}`);
    wsSum.getCell(`A${dsStart}`).value = `${f.title} Daily Status`;
    for (let c = 1; c <= 9; c++) styleBlueHeader(wsSum.getRow(dsStart).getCell(c));

    const dsHdrs = [
      'Date',
      'Total Inspection',
      'Direct Ok',
      'Rework QC Completed',
      'Rework QC Pending',
      'Rejected',
      'Dispatched',
      'Direct Pass %',
      'Dispatch %'
    ];
    dsHdrs.forEach((h, i) => {
      const c = wsSum.getRow(dsStart + 1).getCell(i + 1);
      c.value = h;
      styleBlueHeader(c);
    });

    let sumRewComp = 0, sumRewPend = 0;
    effList.forEach((d, idx) => {
      const r = dsStart + 2 + idx;
      const row = wsSum.getRow(r);
      const rewComp = d.reworkCompleted || 0;
      const rewPend = d.reworkPending || 0;
      sumRewComp += rewComp;
      sumRewPend += rewPend;
      const dirPct = d.total > 0 ? `${Math.round((d.directOk / d.total) * 100)}%` : '0%';
      const dispPct = d.total > 0 ? `${Math.round((d.dispatched / d.total) * 100)}%` : '0%';
      [d.date, d.total, d.directOk, rewComp, rewPend, d.rejected, d.dispatched, dirPct, dispPct].forEach((v, i) => {
        row.getCell(i + 1).value = v;
        styleExcelJsCell(row.getCell(i + 1), {});
      });
    });

    const dsGtRow = dsStart + 2 + effList.length;
    [
      'Grand Total',
      sumTot,
      sumDir,
      sumRewComp,
      sumRewPend,
      sumRej,
      sumDisp,
      sumTot > 0 ? `${Math.round((sumDir / sumTot) * 100)}%` : '0%',
      sumTot > 0 ? `${Math.round((sumDisp / sumTot) * 100)}%` : '0%'
    ].forEach((v, i) => {
      const c = wsSum.getRow(dsGtRow).getCell(i + 1);
      c.value = v;
      styleGrandTotal(c, i === 0 ? 'left' : 'center');
    });

    // Right Table (Row 16): Inspector Performance
    wsSum.mergeCells(`G${tblStart}:O${tblStart}`);
    wsSum.getCell(`G${tblStart}`).value = `${f.title} Inspector Performance`;
    for (let c = 7; c <= 15; c++) styleBlueHeader(wsSum.getRow(tblStart).getCell(c));

    const inspHdrs = ['QC Inspector', 'Total Inspection', 'Direct Ok', 'Rework', 'Rejected', 'BIW Accepted', 'BIW Rework', 'TVS Accepted', 'TVS Rework'];
    inspHdrs.forEach((h, i) => {
      const c = wsSum.getRow(tblStart + 1).getCell(7 + i);
      c.value = h;
      styleBlueHeader(c);
    });

    const inspList = (f.inspectors || []).filter(i => i.total > 0);
    let iTot = 0, iDir = 0, iRew = 0, iRej = 0, iBiwA = 0, iBiwR = 0, iTvsA = 0, iTvsR = 0;
    inspList.forEach((ins, idx) => {
      const r = tblStart + 2 + idx;
      const row = wsSum.getRow(r);
      iTot += ins.total; iDir += ins.directOk; iRew += ins.rework; iRej += ins.rejected;
      iBiwA += ins.biwAccepted; iBiwR += ins.biwReworked; iTvsA += ins.tvsAccepted; iTvsR += ins.tvsReworked;
      [ins.name, ins.total, ins.directOk, ins.rework, ins.rejected, ins.biwAccepted, ins.biwReworked, ins.tvsAccepted, ins.tvsReworked].forEach((v, i) => {
        row.getCell(7 + i).value = v;
        styleExcelJsCell(row.getCell(7 + i), { align: i === 0 ? 'left' : 'center' });
      });
    });

    const rightGtRow = tblStart + 2 + inspList.length;
    ['Grand Total', iTot, iDir, iRew, iRej, iBiwA, iBiwR, iTvsA, iTvsR].forEach((v, i) => {
      const c = wsSum.getRow(rightGtRow).getCell(7 + i);
      c.value = v;
      styleGrandTotal(c, i === 0 ? 'left' : 'center');
    });

    // Far-Right Table (Row 16, Col Q-X): Daily Performance Tracker (Date x QC Inspector with daily totals)
    const dptCol = 17; // Column Q
    wsSum.mergeCells(tblStart, dptCol, tblStart, dptCol + 7);
    wsSum.getCell(tblStart, dptCol).value = `Daily Performance Tracker - ${f.title}`;
    for (let c = dptCol; c <= dptCol + 7; c++) styleBlueHeader(wsSum.getRow(tblStart).getCell(c));

    const dptHdrs = [
      'Date',
      'QC Inspector',
      'Total Inspection',
      'Direct Ok',
      'Rework QC Completed',
      'Rework QC Pending',
      'Rejected',
      'Dispatched'
    ];
    dptHdrs.forEach((h, i) => {
      const c = wsSum.getRow(tblStart + 1).getCell(dptCol + i);
      c.value = h;
      styleBlueHeader(c);
    });

    const dptRows = f.dailyInspectorPerformance || [];
    const dptByDate = new Map<string, typeof dptRows>();
    dptRows.forEach((item) => {
      if (!dptByDate.has(item.date)) dptByDate.set(item.date, []);
      dptByDate.get(item.date)!.push(item);
    });

    let curDptRow = tblStart + 2;
    let dptGrandTot = 0, dptGrandDir = 0, dptGrandRC = 0, dptGrandRP = 0, dptGrandRej = 0, dptGrandDisp = 0;

    Array.from(dptByDate.entries()).forEach(([dateStr, items]) => {
      let dayTot = 0, dayDir = 0, dayRC = 0, dayRP = 0, dayRej = 0, dayDisp = 0;
      items.forEach((item, idx) => {
        const row = wsSum.getRow(curDptRow);
        dayTot += item.total;
        dayDir += item.directOk;
        dayRC += item.reworkCompleted;
        dayRP += item.reworkPending;
        dayRej += item.rejected;
        dayDisp += item.dispatched;
        [
          idx === 0 ? dateStr : '',
          item.inspector,
          item.total,
          item.directOk,
          item.reworkCompleted,
          item.reworkPending,
          item.rejected,
          item.dispatched
        ].forEach((v, i) => {
          row.getCell(dptCol + i).value = v;
          styleExcelJsCell(row.getCell(dptCol + i), { align: i === 1 ? 'left' : 'center' });
        });
        curDptRow++;
      });

      // Per-date Total row
      const subRow = wsSum.getRow(curDptRow);
      [
        `${dateStr} Total`,
        '',
        dayTot,
        dayDir,
        dayRC,
        dayRP,
        dayRej,
        dayDisp
      ].forEach((v, i) => {
        const c = subRow.getCell(dptCol + i);
        c.value = v;
        styleExcelJsCell(c, { bold: true, bg: 'FFEFF6FF', align: i === 0 ? 'left' : 'center' });
      });
      curDptRow++;

      dptGrandTot += dayTot;
      dptGrandDir += dayDir;
      dptGrandRC += dayRC;
      dptGrandRP += dayRP;
      dptGrandRej += dayRej;
      dptGrandDisp += dayDisp;
    });

    const dptGtRow = wsSum.getRow(curDptRow);
    ['Grand Total', '', dptGrandTot, dptGrandDir, dptGrandRC, dptGrandRP, dptGrandRej, dptGrandDisp].forEach((v, i) => {
      const c = dptGtRow.getCell(dptCol + i);
      c.value = v;
      styleGrandTotal(c, i === 0 ? 'left' : 'center');
    });
  }

  // Tenant-Wise Data Sheets (e.g., LMPL Data, Saify Data, Sridevi Data)
  const tenantFormsMap = new Map<string, typeof forms>();
  forms.forEach((f: any) => {
    const tName = String(f.ownerTenantName || f.tenantName || f.ownerTenant || 'General').trim() || 'General';
    if (!tenantFormsMap.has(tName)) tenantFormsMap.set(tName, []);
    tenantFormsMap.get(tName)!.push(f);
  });

  for (const [tenantName, tForms] of tenantFormsMap.entries()) {
    let dataTabName = `${tenantName} Data`.replace(/[\\/?*[\]:]/g, '-').trim().slice(0, 31) || 'Tenant Data';
    let tIdx = 2;
    while (usedNames.has(dataTabName.toLowerCase())) {
      const suf = ` ${tIdx++}`;
      dataTabName = dataTabName.slice(0, 31 - suf.length) + suf;
    }
    usedNames.add(dataTabName.toLowerCase());
    const wsData = wb.addWorksheet(dataTabName);
    wsData.columns = [
      { width: 14 }, // Date
      { width: 28 }, // Location
      { width: 12 }, // Shifts
      { width: 22 }, // QC Inspector
      { width: 16 }, // Total Inspection
      { width: 14 }, // Direct Ok
      { width: 18 }, // Rework Completed
      { width: 16 }, // Rework Pending
      { width: 12 }, // Rejected
      { width: 14 }  // Dispatched
    ];

    const dataHdrs = [
      'Date',
      'Location',
      'Shifts',
      'QC Inspector',
      'Total Inspection',
      'Direct Ok',
      'Rework Completed',
      'Rework Pending',
      'Rejected',
      'Dispatched'
    ];
    const hdrRow = wsData.getRow(1);
    dataHdrs.forEach((h, i) => {
      const c = hdrRow.getCell(i + 1);
      c.value = h;
      styleExcelJsCell(c, { bold: true, size: 10, color: 'FFFFFFFF', bg: 'FF1E40AF' });
    });

    let rIdx = 2;
    tForms.forEach((f: any) => {
      const rows = Array.isArray(f.dailyInspectorRows) && f.dailyInspectorRows.length > 0
        ? f.dailyInspectorRows
        : (f.dailyEfficiency || []).map((d: any) => ({
            date: d.date,
            shift: 'General',
            inspector: 'All Inspectors',
            total: d.total || 0,
            directOk: d.directOk || 0,
            reworkCompleted: 0,
            reworkPending: 0,
            rejected: d.rejected || 0,
            dispatched: d.dispatched || 0
          }));

      rows.forEach((rowItem: any) => {
        const row = wsData.getRow(rIdx++);
        [
          rowItem.date || '',
          f.title || '',
          rowItem.shift || 'General',
          rowItem.inspector || 'Unknown',
          rowItem.total || 0,
          rowItem.directOk || 0,
          rowItem.reworkCompleted || 0,
          rowItem.reworkPending || 0,
          rowItem.rejected || 0,
          rowItem.dispatched || 0
        ].forEach((v, i) => {
          const c = row.getCell(i + 1);
          c.value = v;
          styleExcelJsCell(c, { align: i <= 3 ? 'left' : 'center' });
        });
      });
    });
  }

  const buffer = await wb.xlsx.writeBuffer();
  return uint8ToBase64(new Uint8Array(buffer));
}
