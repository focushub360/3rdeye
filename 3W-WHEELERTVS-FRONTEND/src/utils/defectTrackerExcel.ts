import * as XLSX from 'xlsx-js-style';
import * as ExcelJSNS from 'exceljs';
import type * as ExcelJSTypes from 'exceljs';
import {
  renderDonutChartPng,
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
    const summaryTabName = sanitizeSheetName(
      f.title.slice(0, 22) + ' Summary',
      usedNames
    ).replace(/\s+Defects(\s*\d*)?$/i, '');
    const rows: any[][] = [];
    rows.push([`${f.title} Summary — ${monthLabel}`]);
    rows.push([]);
    rows.push(['Date', 'Total Inspection', 'Direct Ok', 'Rework QC Completed', 'Rework QC Pending', 'Rejected', 'Dispatched', 'Direct Pass %', 'Dispatch %']);
    (f.dailyEfficiency || []).forEach(d => {
      const dirPct = d.total > 0 ? `${Math.round((d.directOk / d.total) * 100)}%` : '0%';
      const dispPct = d.total > 0 ? `${Math.round((d.dispatched / d.total) * 100)}%` : '0%';
      rows.push([d.date, d.total, d.directOk, d.reworkCompleted || 0, d.reworkPending || 0, d.rejected, d.dispatched, dirPct, dispPct]);
    });
    rows.push([]);
    rows.push(['QC Inspector', 'Total Inspection', 'Direct Ok', 'Rework', 'Rejected', 'BIW Accepted', 'BIW Rework', 'TVS Accepted', 'TVS Rework']);
    (f.inspectors || []).filter(i => i.total > 0).forEach(ins => {
      rows.push([ins.name, ins.total, ins.directOk, ins.rework, ins.rejected, ins.biwAccepted, ins.biwReworked, ins.tvsAccepted, ins.tvsReworked]);
    });

    const ws = XLSX.utils.aoa_to_sheet(rows);
    applyRangeStyle(ws, 0, 0, 0, 8, STYLE_YELLOW_BOLD);
    applyRangeStyle(ws, 2, 0, 2, 8, STYLE_HEADER_BOLD);
    ws['!cols'] = [{ wch: 22 }, { wch: 15 }, { wch: 12 }, { wch: 18 }, { wch: 17 }, { wch: 12 }, { wch: 13 }, { wch: 14 }, { wch: 12 }];
    XLSX.utils.book_append_sheet(wb, ws, summaryTabName);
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
  // PER-FORM SUMMARY & DATA TABS (Day 1–31 defect matrix sheet removed)
  // =========================================================================
  for (const f of forms) {
    // =========================================================================
    // <Form> Summary Tab (Unit Efficiency % + Efficiency % + Blue Tables)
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
      dailyEfficiency: f.dailyEfficiency || [],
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
