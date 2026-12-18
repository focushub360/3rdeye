import * as XLSX from 'xlsx-js-style';
import * as ExcelJSNS from 'exceljs';
import type * as ExcelJSTypes from 'exceljs';

const ExcelJS: typeof ExcelJSTypes =
  (ExcelJSNS as any)?.Workbook
    ? (ExcelJSNS as any)
    : (ExcelJSNS as any)?.default?.Workbook
      ? (ExcelJSNS as any).default
      : (window as any).ExcelJS;

export interface DailyReportInput {
  summary: any;
  formsSummary: any[];
  inspectors: any[];
  defectBreakdown: any[];
  rawResponses: any[];
  performanceUsers?: any[];
  defectTrackerForms?: any[];
  selectedFormNames?: string;
  dateLabel?: string;
}

const THIN_BORDER = {
  top: { style: 'thin', color: { rgb: '000000' } },
  bottom: { style: 'thin', color: { rgb: '000000' } },
  left: { style: 'thin', color: { rgb: '000000' } },
  right: { style: 'thin', color: { rgb: '000000' } }
};

const STYLE_YELLOW_BANNER = {
  font: { name: 'Arial', sz: 11, bold: true, color: { rgb: '000000' } },
  fill: { patternType: 'solid', fgColor: { rgb: 'FFFF00' } },
  alignment: { horizontal: 'center', vertical: 'center' },
  border: THIN_BORDER
};

const STYLE_GREEN_BANNER = {
  font: { name: 'Arial', sz: 12, bold: true, color: { rgb: '000000' } },
  fill: { patternType: 'solid', fgColor: { rgb: 'C6EFCE' } },
  alignment: { horizontal: 'left', vertical: 'center' },
  border: THIN_BORDER
};

const STYLE_GREEN_CENTER = {
  font: { name: 'Arial', sz: 11, bold: true, color: { rgb: '000000' } },
  fill: { patternType: 'solid', fgColor: { rgb: 'C6EFCE' } },
  alignment: { horizontal: 'center', vertical: 'center' },
  border: THIN_BORDER
};

const STYLE_PEACH_HEADER = {
  font: { name: 'Arial', sz: 10, bold: true, color: { rgb: '000000' } },
  fill: { patternType: 'solid', fgColor: { rgb: 'FCE4D6' } },
  alignment: { horizontal: 'center', vertical: 'center', wrapText: true },
  border: THIN_BORDER
};

const STYLE_CELL_CENTER = {
  font: { name: 'Arial', sz: 10, color: { rgb: '000000' } },
  alignment: { horizontal: 'center', vertical: 'center', wrapText: true },
  border: THIN_BORDER
};

const STYLE_CELL_LEFT = {
  font: { name: 'Arial', sz: 10, color: { rgb: '000000' } },
  alignment: { horizontal: 'left', vertical: 'center', wrapText: true },
  border: THIN_BORDER
};

const STYLE_CELL_BOLD = {
  font: { name: 'Arial', sz: 10, bold: true, color: { rgb: '000000' } },
  alignment: { horizontal: 'center', vertical: 'center', wrapText: true },
  border: THIN_BORDER
};

function applyCellStyles(ws: any, range: { s: { r: number; c: number }; e: { r: number; c: number } }, style: any) {
  for (let r = range.s.r; r <= range.e.r; r++) {
    for (let c = range.s.c; c <= range.e.c; c++) {
      const ref = XLSX.utils.encode_cell({ r, c });
      if (!ws[ref]) ws[ref] = { t: 's', v: '' };
      ws[ref].s = style;
    }
  }
}

function deriveShift(dateStr?: string, userShift?: string): string {
  if (userShift && userShift !== 'None' && userShift !== '-') {
    return String(userShift).replace(/^Shift\s*/i, '');
  }
  if (!dateStr) return 'General';
  const d = new Date(dateStr);
  if (isNaN(d.getTime())) return 'General';
  const h = d.getHours();
  if (h >= 6 && h < 14) return '1';
  if (h >= 14 && h < 22) return '2';
  return '3';
}

function isPaintedForm(title: string): boolean {
  const t = String(title || '').toLowerCase();
  return t.includes('paint') || t.includes('saify') || t.includes('aft') || t.includes('ed ');
}

function sanitizeSheetName(name: string, used: Set<string>): string {
  let clean = String(name || 'Sheet')
    .replace(/[\\/?*[\]:]/g, '-')
    .trim()
    .slice(0, 31);
  if (!clean) clean = 'Form';
  let candidate = clean;
  let idx = 2;
  while (used.has(candidate.toLowerCase())) {
    const suffix = ` ${idx++}`;
    candidate = clean.slice(0, 31 - suffix.length) + suffix;
  }
  used.add(candidate.toLowerCase());
  return candidate;
}

export function buildDailyReportWorkbook(input: DailyReportInput) {
  const wb = XLSX.utils.book_new();
  const usedSheetNames = new Set<string>(['summary']);
  const dateLabel = input.dateLabel || new Date().toLocaleDateString('en-GB').replace(/\//g, '-');

  const forms = input.formsSummary || [];
  const perfUsers = input.performanceUsers || [];
  const rawResponses = input.rawResponses || [];
  const trackerForms = input.defectTrackerForms || [];

  // Build per-form inspector rows from performanceUsers.formBreakdown (or fallback to formsSummary)
  const formRowsMap = new Map<string, any[]>();
  forms.forEach(f => formRowsMap.set(f.title, []));

  if (perfUsers.length > 0) {
    for (const u of perfUsers) {
      const breakdown = u.formBreakdown || {};
      for (const [fId, stats] of Object.entries(breakdown) as Array<[string, any]>) {
        const matchedForm = forms.find(f => f.id === fId || f._id === fId || f.title === stats.formTitle);
        if (!matchedForm) continue;
        const arr = formRowsMap.get(matchedForm.title) || [];
        const totalVal = stats.totalSubmitted ?? stats.totalChecked ?? 0;
        if (totalVal <= 0) continue;
        arr.push({
          location: matchedForm.title,
          shift: deriveShift(undefined, u.shift),
          inspector: u.name || u.username || 'Unknown',
          total: totalVal,
          directOk: stats.directOk ?? stats.accepted ?? 0,
          reworkCompleted: stats.reworkQcCompleted ?? stats.reworkAccepted ?? 0,
          reworkPending: stats.reworkQcPending ?? stats.reworkPending ?? 0,
          rejected: stats.rejected ?? 0,
          dispatched: stats.dispatched ?? 0,
          biwAccepted: stats.biwAccepted ?? 0,
          biwReworked: stats.biwReworked ?? 0,
          biwRejected: stats.biwRejected ?? 0,
          tvsAccepted: stats.tvsAccepted ?? 0,
          tvsReworked: stats.tvsReworked ?? 0,
          tvsRejected: stats.tvsRejected ?? 0
        });
        formRowsMap.set(matchedForm.title, arr);
      }
    }
  }

  // Fallback if performanceUsers wasn't loaded or had no breakdown for a form
  for (const f of forms) {
    const existing = formRowsMap.get(f.title) || [];
    if (existing.length === 0) {
      existing.push({
        location: f.title,
        shift: 'General',
        inspector: `${f.totalInspectors || 0} Inspectors`,
        total: f.totalChecked ?? 0,
        directOk: f.directOkCount ?? f.acceptCount ?? 0,
        reworkCompleted: f.reworkAcceptedCount ?? 0,
        reworkPending: f.rework1Count ?? 0,
        rejected: f.rejectedCount ?? 0,
        dispatched: f.dispatchedCount ?? 0,
        biwAccepted: f.biwAcceptCount ?? 0,
        biwReworked: f.biwDefectCount ?? 0,
        biwRejected: 0,
        tvsAccepted: f.tvsAcceptCount ?? 0,
        tvsReworked: f.tvsReworkCount ?? 0,
        tvsRejected: f.tvsRejectCount ?? 0
      });
      formRowsMap.set(f.title, existing);
    }
  }

  // =========================================================================
  // SHEET 1: Summary (Daily Report_Hosur style)
  // =========================================================================
  const summaryRows: any[][] = [];
  const summaryMerges: any[] = [];
  const summaryStylesToApply: Array<{ r: number; cStart: number; cEnd: number; style: any }> = [];

  // Blank top row + Yellow Title Banner
  // Row 1: Form Name, Owner Tenant, and Assigned Tenant(s) metadata
  const formNamesLabel = forms.map((f: any) => f.title).filter(Boolean).join(', ') || 'All Forms';
  const ownerTenantsLabel = Array.from(new Set(forms.map((f: any) => f.ownerTenantName || f.tenantName || f.ownerTenant || '').filter(Boolean))).join(', ') || 'TVS / Plant';
  const assignedTenantsLabel = Array.from(new Set(forms.flatMap((f: any) => {
    if (Array.isArray(f.assignedTenantNames)) return f.assignedTenantNames;
    if (Array.isArray(f.sharedWithTenants)) return f.sharedWithTenants.map((t: any) => t?.name || t?.businessName || t).filter(Boolean);
    return f.assignedTenantName ? [f.assignedTenantName] : [];
  }).filter(Boolean))).join(', ') || 'All Assigned';
  summaryRows.push([
    `Form: ${formNamesLabel}`,
    '',
    '',
    `Owner Tenant: ${ownerTenantsLabel}`,
    '',
    `Assigned Tenant(s): ${assignedTenantsLabel}`,
    '', '', '', '', '', '', '', '', '', ''
  ]);
  summaryMerges.push({ s: { r: 0, c: 0 }, e: { r: 0, c: 3 } });
  summaryMerges.push({ s: { r: 0, c: 4 }, e: { r: 0, c: 7 } });
  summaryMerges.push({ s: { r: 0, c: 8 }, e: { r: 0, c: 15 } });
  const titleRowIdx = summaryRows.length;
  summaryRows.push(['Summary', '', '', '', '', '', '', '', '', '', '', '', `Date: ${dateLabel}`, '', '', '']);
  summaryMerges.push({ s: { r: titleRowIdx, c: 0 }, e: { r: titleRowIdx, c: 11 } });
  summaryMerges.push({ s: { r: titleRowIdx, c: 12 }, e: { r: titleRowIdx, c: 15 } });
  summaryStylesToApply.push({ r: titleRowIdx, cStart: 0, cEnd: 15, style: STYLE_YELLOW_BANNER });

  const hdrRow = summaryRows.length;
  summaryRows.push([
    'Location',
    'Shifts',
    'QC Inspector',
    'Total Inspection',
    'Direct Ok',
    'Rework',
    'Rework QC Completed',
    'Rework QC Pending',
    'Rejected',
    'Dispatched',
    'BIW Accepted',
    'BIW Reworked',
    'BIW Rejected',
    'TVS Accepted',
    'TVS Reworked',
    'TVS Rejected'
  ]);
  summaryStylesToApply.push({ r: hdrRow, cStart: 0, cEnd: 15, style: STYLE_PEACH_HEADER });

  const sumTotals = {
    total: 0, directOk: 0, rework: 0, reworkCompleted: 0, reworkPending: 0,
    rejected: 0, dispatched: 0, biwAccepted: 0, biwReworked: 0, biwRejected: 0,
    tvsAccepted: 0, tvsReworked: 0, tvsRejected: 0
  };

  for (const f of forms) {
    const rows = formRowsMap.get(f.title) || [];
    const startRow = summaryRows.length;
    for (const r of rows) {
      const rowIdx = summaryRows.length;
      const totRew = (r.reworkCompleted || 0) + (r.reworkPending || 0);
      sumTotals.total += r.total || 0;
      sumTotals.directOk += r.directOk || 0;
      sumTotals.rework += totRew;
      sumTotals.reworkCompleted += r.reworkCompleted || 0;
      sumTotals.reworkPending += r.reworkPending || 0;
      sumTotals.rejected += r.rejected || 0;
      sumTotals.dispatched += r.dispatched || 0;
      sumTotals.biwAccepted += r.biwAccepted || 0;
      sumTotals.biwReworked += r.biwReworked || 0;
      sumTotals.biwRejected += r.biwRejected || 0;
      sumTotals.tvsAccepted += r.tvsAccepted || 0;
      sumTotals.tvsReworked += r.tvsReworked || 0;
      sumTotals.tvsRejected += r.tvsRejected || 0;

      summaryRows.push([
        r.location,
        r.shift,
        r.inspector,
        r.total,
        r.directOk,
        totRew,
        r.reworkCompleted,
        r.reworkPending,
        r.rejected,
        r.dispatched,
        r.biwAccepted,
        r.biwReworked,
        r.biwRejected,
        r.tvsAccepted,
        r.tvsReworked,
        r.tvsRejected
      ]);
      summaryStylesToApply.push({ r: rowIdx, cStart: 0, cEnd: 15, style: STYLE_CELL_CENTER });
    }
    if (rows.length > 1) {
      summaryMerges.push({ s: { r: startRow, c: 0 }, e: { r: summaryRows.length - 1, c: 0 } });
    }
  }

  const grandRowIdx = summaryRows.length;
  summaryRows.push([
    'TOTAL',
    '',
    '',
    sumTotals.total,
    sumTotals.directOk,
    sumTotals.rework,
    sumTotals.reworkCompleted,
    sumTotals.reworkPending,
    sumTotals.rejected,
    sumTotals.dispatched,
    sumTotals.biwAccepted,
    sumTotals.biwReworked,
    sumTotals.biwRejected,
    sumTotals.tvsAccepted,
    sumTotals.tvsReworked,
    sumTotals.tvsRejected
  ]);
  summaryMerges.push({ s: { r: grandRowIdx, c: 0 }, e: { r: grandRowIdx, c: 2 } });
  summaryStylesToApply.push({ r: grandRowIdx, cStart: 0, cEnd: 15, style: STYLE_PEACH_HEADER });

  const wsSummary = XLSX.utils.aoa_to_sheet(summaryRows);
  wsSummary['!merges'] = summaryMerges;
  wsSummary['!cols'] = [
    { wch: 24 }, { wch: 10 }, { wch: 22 }, { wch: 15 },
    { wch: 13 }, { wch: 12 }, { wch: 18 }, { wch: 16 },
    { wch: 12 }, { wch: 13 }, { wch: 14 }, { wch: 14 },
    { wch: 14 }, { wch: 14 }, { wch: 14 }, { wch: 14 }
  ];
  for (const s of summaryStylesToApply) {
    applyCellStyles(wsSummary, { s: { r: s.r, c: s.cStart }, e: { r: s.r, c: s.cEnd } }, s.style);
  }
  XLSX.utils.book_append_sheet(wb, wsSummary, 'Summary');

  // =========================================================================
  // INDIVIDUAL FORM SHEETS (Chassis - LMPL, Load body - sreedevi, etc.)
  // =========================================================================
  for (const f of forms) {
    const sheetName = sanitizeSheetName(f.title, usedSheetNames);
    const formRaw = rawResponses.filter(r => r.formId === f.id || r.formId === f._id || r.formTitle === f.title);

    // Aggregate shift counts from rawResponses if available, else put totals under General
    const trackerMatch = trackerForms.find(
      tf => tf.id === f.id || tf._id === f._id || tf.title === f.title
    );

    const shiftBuckets: Record<string, { inspected: number; rework: number; rejected: number; inspectors: Set<string> }> = {
      A: {
        inspected: trackerMatch?.shiftStats?.A?.inspected ?? 0,
        rework: trackerMatch?.shiftStats?.A?.rework ?? 0,
        rejected: trackerMatch?.shiftStats?.A?.rejected ?? 0,
        inspectors: new Set()
      },
      B: {
        inspected: trackerMatch?.shiftStats?.B?.inspected ?? 0,
        rework: trackerMatch?.shiftStats?.B?.rework ?? 0,
        rejected: trackerMatch?.shiftStats?.B?.rejected ?? 0,
        inspectors: new Set()
      },
      C: {
        inspected: trackerMatch?.shiftStats?.C?.inspected ?? 0,
        rework: trackerMatch?.shiftStats?.C?.rework ?? 0,
        rejected: trackerMatch?.shiftStats?.C?.rejected ?? 0,
        inspectors: new Set()
      },
      General: { inspected: 0, rework: 0, rejected: 0, inspectors: new Set() }
    };

    const formInspectorRows = formRowsMap.get(f.title) || [];
    for (const r of formInspectorRows) {
      const key = r.shift === '1' ? 'A' : r.shift === '2' ? 'B' : r.shift === '3' ? 'C' : 'General';
      if (!trackerMatch?.shiftStats) {
        shiftBuckets[key].inspected += r.total || 0;
        shiftBuckets[key].rework += (r.reworkCompleted || 0) + (r.reworkPending || 0);
        shiftBuckets[key].rejected += r.rejected || 0;
      }
      if (r.inspector) shiftBuckets[key].inspectors.add(r.inspector);
    }

    // Build real per-form defect details table (no global cross-form fallback)
    const defectMap = new Map<string, { desc: string; shift: string; count: number; photo: string; photoUrl?: string | null }>();
    if (trackerMatch?.defectsByShift && Array.isArray(trackerMatch.defectsByShift)) {
      for (const item of trackerMatch.defectsByShift) {
        if (!item?.desc || !item?.count) continue;
        const key = `${item.desc}||${item.shift || 'A'}`;
        defectMap.set(key, {
          desc: item.desc,
          shift: item.shift || 'A',
          count: item.count,
          photo: 'No photo uploaded',
          photoUrl: item.photoUrl || null
        });
      }
    } else {
      for (const r of formRaw) {
        const sh = deriveShift(r.date);
        const shiftLetter = sh === '1' ? 'A' : sh === '2' ? 'B' : sh === '3' ? 'C' : 'A';
        const defs: string[] = Array.isArray(r.defects) ? r.defects : [];
        for (const d of defs) {
          const key = `${d}||${shiftLetter}`;
          const existing = defectMap.get(key);
          if (existing) {
            existing.count += 1;
          } else {
            defectMap.set(key, { desc: d, shift: shiftLetter, count: 1, photo: 'No photo uploaded' });
          }
        }
      }
    }

    const rows: any[][] = [];
    const merges: any[] = [];
    const styles: Array<{ r: number; cStart: number; cEnd: number; style: any }> = [];

    rows.push([`Part name: ${f.title}`, '', '', '', '', '']);
    merges.push({ s: { r: 0, c: 0 }, e: { r: 0, c: 5 } });
    styles.push({ r: 0, cStart: 0, cEnd: 5, style: STYLE_GREEN_BANNER });

    rows.push([`Part number: ${f.id || f._id || ''}`, '', '', '', '', '']);
    merges.push({ s: { r: 1, c: 0 }, e: { r: 1, c: 5 } });
    styles.push({ r: 1, cStart: 0, cEnd: 5, style: STYLE_GREEN_BANNER });

    rows.push(['Location:', f.title, '', '', 'Date:', dateLabel]);
    const fOwner = f.ownerTenantName || f.tenantName || f.ownerTenant || 'TVS / Plant';
    const fAssigned = Array.isArray(f.assignedTenantNames)
      ? f.assignedTenantNames.join(', ')
      : Array.isArray(f.sharedWithTenants)
        ? f.sharedWithTenants.map((t: any) => t?.name || t?.businessName || t).filter(Boolean).join(', ')
        : (f.assignedTenantName || 'All Assigned');
    rows.push(['Owner Tenant:', fOwner, '', '', 'Assigned Tenant(s):', fAssigned || 'All Assigned']);
    styles.push({ r: 2, cStart: 0, cEnd: 1, style: STYLE_CELL_BOLD });
    styles.push({ r: 2, cStart: 4, cEnd: 5, style: STYLE_CELL_BOLD });

    rows.push(['', 'Shift A', 'Shift B', 'Shift C', 'General / Total', 'Inspectors']);
    styles.push({ r: 3, cStart: 1, cEnd: 5, style: STYLE_CELL_BOLD });

    const totalInspected = f.totalChecked ?? (shiftBuckets.A.inspected + shiftBuckets.B.inspected + shiftBuckets.C.inspected + shiftBuckets.General.inspected);
    const totalRework = (f.rework1Count ?? 0) + (f.reworkAcceptedCount ?? 0);
    const totalRejected = f.rejectedCount ?? 0;

    rows.push([
      'Total inspected numbers',
      shiftBuckets.A.inspected,
      shiftBuckets.B.inspected,
      shiftBuckets.C.inspected,
      totalInspected,
      Array.from(new Set([
        ...shiftBuckets.A.inspectors,
        ...shiftBuckets.B.inspectors,
        ...shiftBuckets.C.inspectors,
        ...shiftBuckets.General.inspectors
      ])).join(', ') || '-'
    ]);
    styles.push({ r: 4, cStart: 0, cEnd: 5, style: STYLE_CELL_CENTER });

    rows.push([
      'Total Rejected & reworked numbers',
      shiftBuckets.A.rework,
      shiftBuckets.B.rework,
      shiftBuckets.C.rework,
      totalRework,
      ''
    ]);
    styles.push({ r: 5, cStart: 0, cEnd: 4, style: STYLE_CELL_CENTER });

    rows.push([
      'Total Rejected & non reworkable numbers',
      shiftBuckets.A.rejected,
      shiftBuckets.B.rejected,
      shiftBuckets.C.rejected,
      totalRejected,
      ''
    ]);
    styles.push({ r: 6, cStart: 0, cEnd: 4, style: STYLE_CELL_CENTER });

    rows.push([]);
    const bannerRow = rows.length;
    rows.push(['Defect details summary for the shift', '', '', '', '', '']);
    merges.push({ s: { r: bannerRow, c: 0 }, e: { r: bannerRow, c: 5 } });
    styles.push({ r: bannerRow, cStart: 0, cEnd: 5, style: STYLE_GREEN_CENTER });

    const defHdrRow = rows.length;
    rows.push([
      'Sl.no',
      'Defect description',
      'Shift (A/B)',
      "No's",
      'Defect photos',
      'Defect category (NEW/REPEATED)'
    ]);
    styles.push({ r: defHdrRow, cStart: 0, cEnd: 5, style: STYLE_PEACH_HEADER });

    const defectEntries = Array.from(defectMap.values());
    const photoPlacements: Array<{ sheetName: string; row1Based: number; photoUrl: string }> =
      (wb as any).__photoPlacements || [];
    (wb as any).__photoPlacements = photoPlacements;

    if (defectEntries.length === 0) {
      const rIdx = rows.length;
      rows.push([1, 'No defects recorded', '-', 0, '-', '-']);
      styles.push({ r: rIdx, cStart: 0, cEnd: 5, style: STYLE_CELL_CENTER });
    } else {
      defectEntries.forEach((d, idx) => {
        const rIdx = rows.length;
        rows.push([
          idx + 1,
          d.desc,
          d.shift,
          d.count,
          d.photoUrl ? '' : d.photo,
          d.count > 1 ? 'Repeated' : 'New'
        ]);
        if (d.photoUrl) {
          photoPlacements.push({ sheetName, row1Based: rIdx + 1, photoUrl: d.photoUrl });
        }
        styles.push({ r: rIdx, cStart: 0, cEnd: 5, style: STYLE_CELL_CENTER });
      });
    }

    const wsForm = XLSX.utils.aoa_to_sheet(rows);
    wsForm['!merges'] = merges;
    wsForm['!cols'] = [
      { wch: 34 }, { wch: 28 }, { wch: 14 }, { wch: 12 }, { wch: 22 }, { wch: 28 }
    ];
    for (const s of styles) {
      applyCellStyles(wsForm, { s: { r: s.r, c: s.cStart }, e: { r: s.r, c: s.cEnd } }, s.style);
    }
    XLSX.utils.book_append_sheet(wb, wsForm, sheetName);
  }

  return wb;
}

const uint8ToBase64 = (bytes: Uint8Array): string => {
  let binary = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
};

async function compressToJpegThumbnail(
  blobOrDataUrl: Blob | string,
  maxW = 220,
  maxH = 150,
  quality = 0.62
): Promise<{ base64: string; extension: 'jpeg' } | null> {
  if (typeof document === 'undefined' || typeof Image === 'undefined') return null;
  let objectUrl: string | null = null;
  try {
    const srcUrl = typeof blobOrDataUrl === 'string'
      ? blobOrDataUrl
      : (objectUrl = URL.createObjectURL(blobOrDataUrl));
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      const t = setTimeout(() => reject(new Error('Image decode timeout')), 2500);
      el.crossOrigin = 'anonymous';
      el.onload = () => { clearTimeout(t); resolve(el); };
      el.onerror = () => { clearTimeout(t); reject(new Error('Image decode failed')); };
      el.src = srcUrl;
    });
    const ratio = Math.min(maxW / Math.max(1, img.width), maxH / Math.max(1, img.height), 1);
    const w = Math.max(1, Math.round(img.width * ratio));
    const h = Math.max(1, Math.round(img.height * ratio));
    const canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, w, h);
    ctx.drawImage(img, 0, 0, w, h);
    const dataUrl = canvas.toDataURL('image/jpeg', quality);
    const b64 = dataUrl.split(',')[1];
    return b64 ? { base64: b64, extension: 'jpeg' } : null;
  } catch {
    return null;
  } finally {
    if (objectUrl) URL.revokeObjectURL(objectUrl);
  }
}

function toOptimizedPhotoFetchUrl(url: string): string {
  // Ask Cloudinary CDN to serve a lightweight 240x180 JPEG thumbnail instead of multi-MB camera originals
  if (/^https?:\/\/res\.cloudinary\.com\/.+\/image\/upload\//i.test(url) && !url.includes('/upload/w_')) {
    return url.replace('/image/upload/', '/image/upload/w_240,h_180,c_limit,q_60,f_jpg/');
  }
  return url;
}

export async function fetchImageAsBase64(url: string): Promise<{ base64: string; extension: 'png' | 'jpeg' } | null> {
  try {
    if (!url) return null;
    if (url.startsWith('data:image/')) {
      const compressed = await compressToJpegThumbnail(url);
      if (compressed) return compressed;
      const ext = url.startsWith('data:image/png') ? 'png' : 'jpeg';
      const b64 = url.split(',')[1];
      return b64 ? { base64: b64, extension: ext } : null;
    }
    const fetchUrl = toOptimizedPhotoFetchUrl(url);
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 1500);
    let blob: Blob;
    let contentType = '';
    try {
      const resp = await fetch(fetchUrl, { signal: controller.signal });
      if (!resp.ok) return null;
      contentType = resp.headers.get('content-type') || '';
      blob = await resp.blob();
    } finally {
      clearTimeout(timer);
    }
    const compressed = await compressToJpegThumbnail(blob);
    if (compressed) return compressed;
    // Skip raw oversized (>250KB) uncompressed fallbacks so emails stay within attachment limits
    if (blob.size > 250 * 1024) return null;
    contentType = contentType || blob.type || '';
    const ext: 'png' | 'jpeg' = contentType.includes('png') || url.toLowerCase().endsWith('.png') ? 'png' : 'jpeg';
    const buf = new Uint8Array(await blob.arrayBuffer());
    return { base64: uint8ToBase64(buf), extension: ext };
  } catch {
    return null;
  }
}

export async function buildDailyReportBase64WithPhotos(
  input: DailyReportInput,
  opts?: { maxEmbeddedPhotos?: number }
): Promise<{ base64: string; wb: any }> {
  const xlsxWb = buildDailyReportWorkbook(input);
  const placements: Array<{ sheetName: string; row1Based: number; photoUrl: string }> =
    (xlsxWb as any).__photoPlacements || [];

  if (!ExcelJS) {
    return {
      base64: XLSX.write(xlsxWb, { bookType: 'xlsx', type: 'base64' }),
      wb: xlsxWb
    };
  }

  const wb = new ExcelJS.Workbook();
  const toArgb = (rgb?: string) => (rgb ? `FF${rgb.replace(/^#/, '').toUpperCase()}` : undefined);

  for (const sName of xlsxWb.SheetNames) {
    const src = xlsxWb.Sheets[sName];
    const ws = wb.addWorksheet(sName);
    const ref = src['!ref'];
    if (!ref) continue;
    const range = XLSX.utils.decode_range(ref);

    if (Array.isArray(src['!cols'])) {
      ws.columns = src['!cols'].map((c: any) => ({ width: c?.wch || 14 }));
    }

    for (let r = range.s.r; r <= range.e.r; r++) {
      const targetRow = ws.getRow(r + 1);
      for (let c = range.s.c; c <= range.e.c; c++) {
        const cellRef = XLSX.utils.encode_cell({ r, c });
        const srcCell = src[cellRef];
        if (!srcCell) continue;
        const dst = targetRow.getCell(c + 1);
        dst.value = srcCell.v ?? '';
        const s = srcCell.s;
        if (s) {
          if (s.font) {
            dst.font = {
              name: s.font.name || 'Arial',
              size: s.font.sz || 10,
              bold: !!s.font.bold,
              color: s.font.color?.rgb ? { argb: toArgb(s.font.color.rgb) } : undefined
            };
          }
          if (s.fill?.fgColor?.rgb) {
            dst.fill = {
              type: 'pattern',
              pattern: 'solid',
              fgColor: { argb: toArgb(s.fill.fgColor.rgb) }
            };
          }
          if (s.alignment) {
            dst.alignment = {
              horizontal: s.alignment.horizontal || 'center',
              vertical: s.alignment.vertical || 'center',
              wrapText: !!s.alignment.wrapText
            };
          }
          if (s.border) {
            dst.border = {
              top: { style: 'thin', color: { argb: 'FF000000' } },
              bottom: { style: 'thin', color: { argb: 'FF000000' } },
              left: { style: 'thin', color: { argb: 'FF000000' } },
              right: { style: 'thin', color: { argb: 'FF000000' } }
            };
          }
        }
      }
    }

    if (Array.isArray(src['!merges'])) {
      for (const m of src['!merges']) {
        ws.mergeCells(m.s.r + 1, m.s.c + 1, m.e.r + 1, m.e.c + 1);
      }
    }
  }

  // Embed compressed defect photo thumbnails with a strict 3.5s budget & URL deduplication
  const maxPhotos = opts?.maxEmbeddedPhotos ?? 20;
  const toFetch = placements.slice(0, maxPhotos);
  const remaining = placements.slice(maxPhotos);
  const urlCache = new Map<string, Promise<{ base64: string; extension: 'png' | 'jpeg' } | null>>();
  const deadline = Date.now() + 3500;
  const fetched: Array<{ sheetName: string; row1Based: number; photoUrl: string; img: { base64: string; extension: 'png' | 'jpeg' } | null }> = [];
  const BATCH_SIZE = 12;
  for (let i = 0; i < toFetch.length; i += BATCH_SIZE) {
    if (Date.now() > deadline) {
      for (const rest of toFetch.slice(i)) fetched.push({ ...rest, img: null });
      break;
    }
    const chunk = toFetch.slice(i, i + BATCH_SIZE);
    const res = await Promise.all(
      chunk.map(async (p) => {
        let imgPromise = urlCache.get(p.photoUrl);
        if (!imgPromise) {
          imgPromise = fetchImageAsBase64(p.photoUrl);
          urlCache.set(p.photoUrl, imgPromise);
        }
        return { ...p, img: await imgPromise };
      })
    );
    fetched.push(...res);
  }
  for (const r of remaining) {
    fetched.push({ ...r, img: null });
  }

  for (const item of fetched) {
    const ws = wb.getWorksheet(item.sheetName);
    if (!ws) continue;
    if (!item.img) {
      if (item.photoUrl) {
        const cell = ws.getRow(item.row1Based).getCell(5);
        cell.value = { text: item.photoUrl, hyperlink: item.photoUrl };
        cell.font = { name: 'Arial', size: 9, color: { argb: 'FF2563EB' }, underline: true };
      }
      continue;
    }
    ws.getRow(item.row1Based).height = 85;
    const imgId = wb.addImage({ base64: item.img.base64, extension: item.img.extension });
    ws.addImage(imgId, {
      tl: { col: 4.08, row: item.row1Based - 0.92 },
      ext: { width: 135, height: 80 }
    });
  }

  const buffer = await wb.xlsx.writeBuffer();
  return {
    base64: uint8ToBase64(new Uint8Array(buffer)),
    wb: xlsxWb
  };
}
