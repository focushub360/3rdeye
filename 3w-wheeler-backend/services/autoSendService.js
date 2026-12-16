import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import cron from 'node-cron';
import XLSX from 'xlsx';
import ExcelJS from 'exceljs';
import PptxGenJS from 'pptxgenjs';
import Form from '../models/Form.js';
import Response from '../models/Response.js';
import Attendance from '../models/Attendance.js';
import User from '../models/User.js';
import AutoSendHistory from '../models/AutoSendHistory.js';
import mailService from './mailService.js';
import whatsappService from './whatsappService.js';
import pdfService from './pdfService.js';
import Tenant from '../models/Tenant.js';

/**
 * Compute the next UTC Date corresponding to HH:MM in IST (UTC+05:30) and frequency.
 */
export const computeNextISTRun = (scheduleTime = '09:00', fromDate = new Date(), frequency = 'daily') => {
  if (frequency === 'hourly') {
    return new Date(fromDate.getTime() + 60 * 60 * 1000);
  }

  const [hhStr, mmStr] = String(scheduleTime || '09:00').split(':');
  const hh = Math.min(23, Math.max(0, parseInt(hhStr, 10) || 9));
  const mm = Math.min(59, Math.max(0, parseInt(mmStr, 10) || 0));

  const IST_OFFSET_MS = 330 * 60 * 1000;
  const nowIst = new Date(fromDate.getTime() + IST_OFFSET_MS);
  const candidateUtcMs = Date.UTC(
    nowIst.getUTCFullYear(),
    nowIst.getUTCMonth(),
    nowIst.getUTCDate(),
    hh,
    mm,
    0,
    0
  ) - IST_OFFSET_MS;

  if (candidateUtcMs > fromDate.getTime()) {
    return new Date(candidateUtcMs);
  }
  const stepDays = frequency === 'weekly' ? 7 : frequency === 'monthly' ? 30 : 1;
  return new Date(candidateUtcMs + stepDays * 24 * 60 * 60 * 1000);
};

const getWindowBoundsUTC = (dateWindow = 'yesterday') => {
  const IST_OFFSET_MS = 330 * 60 * 1000;
  const nowIst = new Date(Date.now() + IST_OFFSET_MS);
  const y = nowIst.getUTCFullYear();
  const m = nowIst.getUTCMonth();
  const d = nowIst.getUTCDate();

  const endTodayUtc = new Date(Date.UTC(y, m, d, 23, 59, 59, 999) - IST_OFFSET_MS);
  const startTodayUtc = new Date(Date.UTC(y, m, d, 0, 0, 0, 0) - IST_OFFSET_MS);

  if (dateWindow === 'today') {
    return { start: startTodayUtc, end: endTodayUtc, label: `${String(d).padStart(2, '0')}-${String(m + 1).padStart(2, '0')}-${y}` };
  }
  if (dateWindow === 'last7') {
    const start = new Date(startTodayUtc.getTime() - 6 * 24 * 60 * 60 * 1000);
    return { start, end: endTodayUtc, label: 'Last 7 Days' };
  }
  if (dateWindow === 'last30') {
    const start = new Date(startTodayUtc.getTime() - 29 * 24 * 60 * 60 * 1000);
    return { start, end: endTodayUtc, label: 'Last 30 Days' };
  }
  // Default: yesterday
  const startYest = new Date(startTodayUtc.getTime() - 24 * 60 * 60 * 1000);
  const endYest = new Date(startTodayUtc.getTime() - 1);
  const yIst = new Date(startYest.getTime() + IST_OFFSET_MS);
  const yLabel = `${String(yIst.getUTCDate()).padStart(2, '0')}-${String(yIst.getUTCMonth() + 1).padStart(2, '0')}-${yIst.getUTCFullYear()}`;
  return { start: startYest, end: endYest, label: yLabel };
};

const buildScheduledExcelBuffer = async (form, targetFormIds, dateWindow) => {
  const { start, end, label } = getWindowBoundsUTC(dateWindow);
  const hasExplicitIds = Array.isArray(targetFormIds) && targetFormIds.length > 0;

  const formQuery = hasExplicitIds
    ? {
        $or: [
          { id: { $in: targetFormIds } },
          { _id: { $in: targetFormIds.filter(x => /^[0-9a-fA-F]{24}$/.test(String(x))) } }
        ],
        isDeleted: { $ne: true }
      }
    : {
        $or: [
          { tenantId: form.tenantId },
          { sharedWithTenants: form.tenantId }
        ],
        isDeleted: { $ne: true }
      };

  const forms = await Form.find(formQuery).select('id _id title').lean();

  const wb = XLSX.utils.book_new();
  const usedSheetNames = new Set(['summary']);
  const summaryRows = [
    [`Daily Inspection Summary (${label})`],
    [],
    ['Location / Form', 'Total Inspection', 'Direct Ok', 'Rework', 'Rejected', 'Dispatched']
  ];

  for (const f of forms) {
    const fIds = [f.id, f._id?.toString()].filter(Boolean);
    const resps = await Response.find({
      $or: [{ questionId: { $in: fIds } }, { formId: { $in: fIds } }],
      isSectionSubmit: { $ne: true },
      createdAt: { $gte: start, $lte: end }
    }).select('status hasDefectInAnswers isDispatched submittedBy createdAt').lean();

    let directOk = 0, rework = 0, rejected = 0, dispatched = 0;
    const byInspector = new Map();
    for (const r of resps) {
      const st = String(r.status || '').toLowerCase();
      const isRej = st === 'rejected';
      const isRew = !isRej && (r.hasDefectInAnswers === true || st.includes('rework'));
      if (isRej) rejected++;
      else if (isRew) rework++;
      else directOk++;
      if (r.isDispatched) dispatched++;

      const insp = r.submittedBy || 'Unknown';
      if (!byInspector.has(insp)) {
        byInspector.set(insp, { total: 0, directOk: 0, rework: 0, rejected: 0, dispatched: 0 });
      }
      const row = byInspector.get(insp);
      row.total++;
      if (isRej) row.rejected++;
      else if (isRew) row.rework++;
      else row.directOk++;
      if (r.isDispatched) row.dispatched++;
    }

    summaryRows.push([f.title, resps.length, directOk, rework, rejected, dispatched]);

    const formRows = [
      [`Part name: ${f.title}`, '', '', '', `Date: ${label}`],
      [],
      ['QC Inspector', 'Total Inspection', 'Direct Ok', 'Rework', 'Rejected', 'Dispatched']
    ];
    for (const [insp, st] of byInspector.entries()) {
      if (st.total > 0) {
        formRows.push([insp, st.total, st.directOk, st.rework, st.rejected, st.dispatched]);
      }
    }
    const wsForm = XLSX.utils.aoa_to_sheet(formRows);
    let cleanName = String(f.title || 'Form').replace(/[\\/?*[\]:]/g, '-').trim().slice(0, 31) || 'Form';
    let sufIdx = 2;
    while (usedSheetNames.has(cleanName.toLowerCase())) {
      const suf = ` ${sufIdx++}`;
      cleanName = cleanName.slice(0, 31 - suf.length) + suf;
    }
    usedSheetNames.add(cleanName.toLowerCase());
    XLSX.utils.book_append_sheet(wb, wsForm, cleanName);
  }

  const wsSum = XLSX.utils.aoa_to_sheet(summaryRows);
  XLSX.utils.book_append_sheet(wb, wsSum, 'Summary');
  // Move Summary sheet to front
  wb.SheetNames.unshift(wb.SheetNames.pop());

  const buf = XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' });
  const fileName = `Daily_Report_${label.replace(/\s+/g, '_')}.xlsx`;
  return { filename: fileName, content: buf };
};

const buildScheduledAttendanceBuffer = async (tenantId, dateWindow) => {
  const { start, end, label } = getWindowBoundsUTC(dateWindow);
  const IST_OFFSET_MS = 330 * 60 * 1000;
  const users = await User.find({
    tenantId,
    isActive: true,
    role: { $in: ['inspector', 'admin', 'subadmin'] }
  }).select('firstName lastName username tenantId').populate('tenantId', 'companyName name').lean();

  const attDocs = await Attendance.find({
    tenantId,
    date: { $gte: start, $lte: end }
  }).populate('shift', 'name displayName startTime endTime').lean();

  const byUserDate = new Map();
  for (const doc of attDocs) {
    const uid = String(doc.user || doc.userId || '');
    const ist = new Date(new Date(doc.date).getTime() + IST_OFFSET_MS);
    const dStr = ist.toISOString().slice(0, 10);
    byUserDate.set(`${uid}||${dStr}`, doc);
  }

  const dateCols = [];
  for (let ms = start.getTime(); ms <= end.getTime(); ms += 24 * 60 * 60 * 1000) {
    const ist = new Date(ms + IST_OFFSET_MS);
    dateCols.push({
      iso: ist.toISOString().slice(0, 10),
      label: `${String(ist.getUTCDate()).padStart(2, '0')}/${String(ist.getUTCMonth() + 1).padStart(2, '0')}`
    });
  }

  const fmtHm = (hrs) => {
    const m = Math.round(Math.max(0, hrs) * 60);
    return `${Math.floor(m / 60)}h ${m % 60}m`;
  };
  const fmtOt = (hrs) => {
    const m = Math.round(Math.max(0, hrs) * 60);
    const d = Math.floor(m / 480);
    return d > 0 ? `${Math.floor(m / 60)}h ${m % 60}m (${d}d)` : `${Math.floor(m / 60)}h ${m % 60}m`;
  };

  const sumRows = [
    [`Attendance Summary (${label})`],
    [],
    ['S.No', 'Vendor Name', 'Name', 'Shift', 'Present', 'Half Day', 'Absent', 'Hours', 'OT Hrs']
  ];
  const calRows = [
    [`Attendance Calendar (${label})`],
    [],
    ['S.No', 'Vendor Name', 'Name', ...dateCols.map(d => d.label), 'Present', 'Half Day', 'Absent', 'Hours', 'OT Hrs']
  ];

  users.forEach((u, idx) => {
    const uid = String(u._id);
    const name = `${u.firstName || ''} ${u.lastName || ''}`.trim() || u.username || 'Unknown';
    const vendor = u.tenantId?.companyName || u.tenantId?.name || 'No Vendor';
    let present = 0, halfDay = 0, absent = 0, hrs = 0, ot = 0;
    const shiftCounts = {};
    const codes = [];

    for (const dc of dateCols) {
      const rec = byUserDate.get(`${uid}||${dc.iso}`);
      if (rec) {
        const wHrs = Number(rec.workingHours || (rec.workingMinutes ? rec.workingMinutes / 60 : 0) || 0);
        hrs += wHrs;
        ot += wHrs > 8.5 ? Math.min(wHrs, 11.5) - 8.5 : 0;
        const sName = rec.shiftName || rec.shift?.displayName || rec.shift?.name;
        if (sName && sName !== 'No shift') shiftCounts[sName] = (shiftCounts[sName] || 0) + 1;

        const pSt = String(rec.presentStatus || rec.status || '').toLowerCase();
        if (pSt === 'half-day' || pSt === 'halfday') { halfDay++; codes.push('HA'); }
        else if (rec.isPresent || pSt === 'present' || wHrs > 0) { present++; codes.push('P'); }
        else { absent++; codes.push('A'); }
      } else {
        absent++;
        codes.push('A');
      }
    }
    const topShift = Object.entries(shiftCounts).sort((a, b) => b[1] - a[1])[0]?.[0] || 'No shift';
    sumRows.push([idx + 1, vendor, name, topShift, present, halfDay, absent, fmtHm(hrs), fmtOt(ot)]);
    calRows.push([idx + 1, vendor, name, ...codes, present, halfDay, absent, fmtHm(hrs), fmtOt(ot)]);
  });

  const wb = XLSX.utils.book_new();
  const usedSheetNames = new Set(['summary']);
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(sumRows), 'Attendance Summary');
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(calRows), 'Attendance Calendar');
  const buf = XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' });
  return { filename: `Attendance_Summary_${label.replace(/\s+/g, '_')}.xlsx`, content: buf };
};

const DEFECT_TOKENS = new Set([
  'no', 'not ok', 'not_ok', 'notok', 'nok', 'fail', 'failed', 'defect',
  'rework', 'rework 1', 'rework 2', 'rework1', 'rework2', 'rejected', 'reject', 'ng'
]);

const extractPhotoFromVal = (v) => {
  if (!v) return null;
  if (typeof v === 'string') {
    if (v.startsWith('data:image/') || /^https?:\/\/.+/i.test(v) || v.includes('/uploads/')) return v;
    return null;
  }
  if (Array.isArray(v)) {
    for (const item of v) {
      const p = extractPhotoFromVal(item);
      if (p) return p;
    }
    return null;
  }
  if (typeof v === 'object') {
    return extractPhotoFromVal(v.photoUrl) || extractPhotoFromVal(v.imageUrl) ||
      extractPhotoFromVal(v.s3Url) || extractPhotoFromVal(v.fileUrl) ||
      extractPhotoFromVal(v.photo) || extractPhotoFromVal(v.photos) ||
      extractPhotoFromVal(v.image) || extractPhotoFromVal(v.images) ||
      extractPhotoFromVal(v.evidenceUrl) || extractPhotoFromVal(v.url) ||
      extractPhotoFromVal(v.src) || extractPhotoFromVal(v.attachments) ||
      extractPhotoFromVal(v.files) || extractPhotoFromVal(v.data);
  }
  return null;
};

const fetchPhotoBase64 = async (url) => {
  try {
    if (!url) return null;
    if (url.startsWith('data:image/')) {
      const ext = url.startsWith('data:image/png') ? 'png' : 'jpeg';
      const base64 = url.split(',')[1];
      return base64 ? { base64, extension: ext } : null;
    }
    const resp = await fetch(url);
    if (!resp.ok) return null;
    const ct = resp.headers.get('content-type') || '';
    const ext = ct.includes('png') || url.toLowerCase().endsWith('.png') ? 'png' : 'jpeg';
    const buf = Buffer.from(await resp.arrayBuffer());
    return { base64: buf.toString('base64'), extension: ext };
  } catch {
    return null;
  }
};

const collectFormDefectData = async (form, targetFormIds, dateWindow) => {
  const { start, end, label } = getWindowBoundsUTC(dateWindow);
  const hasExplicitIds = Array.isArray(targetFormIds) && targetFormIds.length > 0;
  const formQuery = hasExplicitIds
    ? {
        $or: [
          { id: { $in: targetFormIds } },
          { _id: { $in: targetFormIds.filter(x => /^[0-9a-fA-F]{24}$/.test(String(x))) } }
        ],
        isDeleted: { $ne: true }
      }
    : {
        $or: [{ tenantId: form.tenantId }, { sharedWithTenants: form.tenantId }],
        isDeleted: { $ne: true }
      };

  const forms = await Form.find(formQuery)
    .select('id _id title tenantId isChildForm sections followUpQuestions')
    .populate('tenantId', 'name companyName')
    .lean();
  const titleCounts = new Map();
  for (const fm of forms) {
    const k = String(fm.title || '').trim().toLowerCase();
    titleCounts.set(k, (titleCounts.get(k) || 0) + 1);
  }
  const formatAutoSendFormTitle = (fm) => {
    const base = String(fm.title || '').trim();
    const tenant = String(fm.tenantId?.name || fm.tenantId?.companyName || '').trim();
    const isDup = (titleCounts.get(base.toLowerCase()) || 0) > 1;
    const isChild = Boolean(fm.isChildForm);
    if (!tenant || (!isDup && !isChild)) return base;
    const lowTitle = base.toLowerCase();
    const lowTenant = tenant.toLowerCase();
    if (lowTitle.includes(`(${lowTenant})`) || lowTitle.endsWith(` ${lowTenant}`) || lowTitle === lowTenant) {
      return base;
    }
    return `${base} (${tenant})`;
  };
  const IST_OFFSET_MS = 330 * 60 * 1000;
  const results = [];

  for (const f of forms) {
    const qMap = {};
    const addQs = (qs) => {
      if (!Array.isArray(qs)) return;
      for (const q of qs) {
        if (q?.id) qMap[q.id] = q.title || q.text || q.id;
        if (Array.isArray(q?.followUpQuestions)) addQs(q.followUpQuestions);
      }
    };
    (f.sections || []).forEach(s => addQs(s.questions));
    addQs(f.followUpQuestions);

    const fIds = [f.id, f._id?.toString()].filter(Boolean);
    const resps = await Response.find({
      $or: [{ questionId: { $in: fIds } }, { formId: { $in: fIds } }],
      isSectionSubmit: { $ne: true },
      createdAt: { $gte: start, $lte: end }
    }).select('answers status hasDefectInAnswers isDispatched createdAt review tvsReview biwReview').lean();

    const defectMap = new Map();
    const dailyTotals = {};
    let grandTotalDefects = 0;
    const dailyEffMap = new Map();

    for (const r of resps) {
      const ist = new Date(new Date(r.createdAt).getTime() + IST_OFFSET_MS);
      const day = ist.getUTCDate();
      const dateStr = `${String(day).padStart(2, '0')}-${String(ist.getUTCMonth() + 1).padStart(2, '0')}-${ist.getUTCFullYear()}`;
      if (!dailyEffMap.has(dateStr)) {
        dailyEffMap.set(dateStr, {
          date: dateStr,
          total: 0,
          directOk: 0,
          rejected: 0,
          dispatched: 0,
          biwDirectOk: 0,
          tvsBiwDirectOk: 0,
          tvsBiwRework: 0,
          tvsBiwRejected: 0
        });
      }
      const dEff = dailyEffMap.get(dateStr);
      dEff.total++;
      const st = String(r.status || '').toLowerCase();
      const isRej = st === 'rejected';
      const isRew = !isRej && (r.hasDefectInAnswers === true || st.includes('rework'));
      if (isRej) dEff.rejected++;
      else if (!isRew) dEff.directOk++;
      if (r.isDispatched) dEff.dispatched++;

      const biwSt = String(r.biwReview?.status || '').trim().toLowerCase();
      if (biwSt === 'accepted') dEff.biwDirectOk++;
      const tvsRevOpt = String(
        r.tvsReview?.reviewOption ||
        r.tvsReview?.status ||
        r.review?.reviewOption ||
        r.review?.status ||
        ''
      ).trim().toLowerCase();
      if (tvsRevOpt === 'accepted') dEff.tvsBiwDirectOk++;
      else if (tvsRevOpt === 'rework' || tvsRevOpt === 'reworked') dEff.tvsBiwRework++;
      else if (tvsRevOpt === 'rejected') dEff.tvsBiwRejected++;

      const ansObj = r.answers instanceof Map ? Object.fromEntries(r.answers) : (r.answers || {});
      let fallbackPhoto = null;
      for (const [, v] of Object.entries(ansObj)) {
        const p = extractPhotoFromVal(v);
        if (p) { fallbackPhoto = p; break; }
      }
      for (const [k, v] of Object.entries(ansObj)) {
        if (!v || k === 'chassis_number' || k === 'chassis') continue;
        const token = typeof v === 'object' && v.status ? String(v.status).trim().toLowerCase() : typeof v === 'string' ? v.trim().toLowerCase() : '';
        if (!DEFECT_TOKENS.has(token)) continue;
        const dName = qMap[k] || k;
        if (!defectMap.has(dName)) defectMap.set(dName, { name: dName, byDay: {}, total: 0, photoUrl: null });
        const row = defectMap.get(dName);
        row.byDay[day] = (row.byDay[day] || 0) + 1;
        row.total++;
        if (!row.photoUrl) row.photoUrl = extractPhotoFromVal(v) || fallbackPhoto || null;
        dailyTotals[day] = (dailyTotals[day] || 0) + 1;
        grandTotalDefects++;
      }
    }

    const defects = Array.from(defectMap.values()).sort((a, b) => b.total - a.total);
    results.push({
      title: formatAutoSendFormTitle(f),
      totalInspected: resps.length,
      defects,
      topDefects: defects.slice(0, 10),
      dailyTotals,
      grandTotal: grandTotalDefects,
      dailyEfficiency: Array.from(dailyEffMap.values())
    });
  }
  const PPT_SLIDE_ORDER = [
    /(?:chassis.*(?:biw.*n604|n604.*biw)|n604.*biw)(?!.*saify)(?!.*paint)/i,
    /chassis.*n603(?!.*saify)(?!.*paint)/i,
    /torque\s*rod\s*link\s*assy/i,
    /pt\s*mount\s*cradd?le\s*assy/i,
    /rear\s*torque\s*rod\s*assy/i,
    /bracket\s*intermediate/i,
    /lb\s*(?:bef|before)\s*paint/i,
    /(?:lb|la)\s*(?:aft|after)\s*paint/i,
    /(?:chassis\s*)?n604.*saify/i,
    /(?:chassis\s*)?n603.*saify/i
  ];
  const getOrderRank = (title) => {
    const idx = PPT_SLIDE_ORDER.findIndex(rx => rx.test(String(title || '').trim()));
    return idx === -1 ? PPT_SLIDE_ORDER.length : idx;
  };
  results.sort((a, b) => {
    const diff = getOrderRank(a.title) - getOrderRank(b.title);
    return diff !== 0 ? diff : String(a.title || '').localeCompare(String(b.title || ''));
  });

  return { label, forms: results };
};

const buildScheduledDefectTrackerBuffer = async (form, targetFormIds, dateWindow) => {
  const { label, forms } = await collectFormDefectData(form, targetFormIds, dateWindow);
  const wb = new ExcelJS.Workbook();
  const usedNames = new Set();
  const dayCols = Array.from({ length: 31 }, (_, i) => i + 1);

  for (const f of forms) {
    let sName = `${String(f.title || 'Form').replace(/[\\/?*[\]:]/g, '-').trim()} Defects`.slice(0, 31);
    let idxSuffix = 2;
    while (usedNames.has(sName.toLowerCase())) {
      const suf = ` ${idxSuffix++}`;
      sName = sName.slice(0, 31 - suf.length) + suf;
    }
    usedNames.add(sName.toLowerCase());
    const ws = wb.addWorksheet(sName);

    ws.columns = [
      { width: 8 },
      { width: 32 },
      ...dayCols.map(() => ({ width: 4.5 })),
      { width: 8 },
      { width: 3 },
      { width: 30 },
      { width: 8 },
      { width: 20 }
    ];

    ws.mergeCells('A1:H1');
    ws.getCell('A1').value = `${f.title} — Defect Tracker (${label})`;
    ws.getCell('A1').font = { bold: true, size: 12 };
    ws.getCell('A1').fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFFFFF00' } };

    const hdrRow = ws.getRow(3);
    ['Sl.No', 'Defect Description', ...dayCols, 'Total'].forEach((h, i) => {
      const c = hdrRow.getCell(i + 1);
      c.value = h;
      c.font = { bold: true, size: 10 };
      c.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFFFFF00' } };
      c.alignment = { horizontal: 'center', vertical: 'center' };
    });
    // Side Top Defects + Defect Photo columns (Cols 36, 37, 38)
    ['Defect', 'Qty', 'Defect Photo'].forEach((h, i) => {
      const c = hdrRow.getCell(36 + i);
      c.value = h;
      c.font = { bold: true, size: 10 };
      c.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFFFFF00' } };
      c.alignment = { horizontal: 'center', vertical: 'center' };
    });

    const top10 = (f.topDefects || []).slice(0, 10);
    const totalRowsCount = Math.max(f.defects.length, top10.length, 1);

    for (let i = 0; i < totalRowsCount; i++) {
      const rNum = 4 + i;
      const row = ws.getRow(rNum);
      const d = f.defects[i];
      if (d) {
        row.getCell(1).value = i + 1;
        row.getCell(2).value = d.name;
        dayCols.forEach((day, dIdx) => {
          const val = d.byDay[day] || 0;
          if (val > 0) row.getCell(3 + dIdx).value = val;
        });
        row.getCell(34).value = d.total;
      }

      const sideTop = top10[i];
      if (sideTop) {
        row.getCell(36).value = sideTop.name;
        row.getCell(37).value = sideTop.total;
        if (sideTop.photoUrl) {
          const img = await fetchPhotoBase64(sideTop.photoUrl);
          if (img) {
            row.height = 65;
            const imgId = wb.addImage({ base64: img.base64, extension: img.extension });
            ws.addImage(imgId, {
              tl: { col: 37.08, row: rNum - 0.92 },
              ext: { width: 110, height: 60 }
            });
          } else {
            row.getCell(38).value = { text: sideTop.photoUrl, hyperlink: sideTop.photoUrl };
            row.getCell(38).font = { color: { argb: 'FF2563EB' }, underline: true, size: 9 };
          }
        } else {
          row.getCell(38).value = 'No photo uploaded';
        }
      }
    }

    const totRow = ws.getRow(4 + totalRowsCount);
    totRow.getCell(2).value = 'TOTAL';
    dayCols.forEach((day, dIdx) => {
      totRow.getCell(3 + dIdx).value = f.dailyTotals[day] || 0;
    });
    totRow.getCell(34).value = f.grandTotal;
    for (let c = 1; c <= 34; c++) {
      totRow.getCell(c).font = { bold: true };
      totRow.getCell(c).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFFFFF00' } };
    }
  }

  const buf = await wb.xlsx.writeBuffer();
  return {
    filename: `TVS_Hosur_Defect_Tracker_${label.replace(/\s+/g, '_')}.xlsx`,
    content: Buffer.from(buf),
    contentType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
  };
};

const __autoSendDir = path.dirname(fileURLToPath(import.meta.url));
const readPublicLogoDataUrl = (fileName) => {
  try {
    const p = path.resolve(__autoSendDir, '../../3W-WHEELERTVS-FRONTEND/public', fileName);
    if (!fs.existsSync(p)) return null;
    return `data:image/png;base64,${fs.readFileSync(p).toString('base64')}`;
  } catch {
    return null;
  }
};

const buildScheduledDefectPptBuffer = async (form, targetFormIds, dateWindow, tenantName) => {
  const { label, forms } = await collectFormDefectData(form, targetFormIds, dateWindow);
  const pptx = new PptxGenJS();
  pptx.layout = 'LAYOUT_WIDE';

  const focusLogoData = readPublicLogoDataUrl('focus-logo.png');
  const tvsLogoData = readPublicLogoDataUrl('tvs-logo.png');

  // Cover slide
  const cover = pptx.addSlide();
  cover.background = { color: '1E3A8A' };
  if (focusLogoData) {
    cover.addShape('roundRect', { x: 0.45, y: 0.35, w: 1.5, h: 1.0, rectRadius: 0.08, fill: { color: 'FFFFFF' }, line: { color: 'FFFFFF' } });
    cover.addImage({ data: focusLogoData, x: 0.56, y: 0.42, w: 1.28, h: 0.86 });
  }
  if (tvsLogoData) {
    cover.addShape('roundRect', { x: 11.4, y: 0.35, w: 1.4, h: 1.0, rectRadius: 0.08, fill: { color: 'FFFFFF' }, line: { color: 'FFFFFF' } });
    cover.addImage({ data: tvsLogoData, x: 11.65, y: 0.42, w: 0.9, h: 0.86 });
  }
  cover.addText(`${tenantName || 'Focus Engineering'} — Defect & Efficiency Tracker`, {
    x: 0.7, y: 2.0, w: 11.8, h: 1.0, fontSize: 30, bold: true, color: 'FFFFFF'
  });
  cover.addText(`Period: ${label}  •  Forms: ${forms.length}`, {
    x: 0.7, y: 3.2, w: 11.8, h: 0.6, fontSize: 16, color: 'DBEAFE'
  });

  for (const f of forms) {
    const slide = pptx.addSlide();
    if (tvsLogoData) slide.addImage({ data: tvsLogoData, x: 0.35, y: 0.2, w: 0.55, h: 0.55 });
    if (focusLogoData) slide.addImage({ data: focusLogoData, x: 12.15, y: 0.22, w: 0.8, h: 0.52 });
    slide.addText(`${f.title} — Top Defects & Daily Summary (${label})`, {
      x: 1.05, y: 0.28, w: 10.9, h: 0.5, fontSize: 18, bold: true, color: '1E3A8A'
    });
    const tableRows = [
      [
        { text: 'Sl.No', options: { bold: true, fill: { color: '1E40AF' }, color: 'FFFFFF' } },
        { text: 'Defect Description', options: { bold: true, fill: { color: '1E40AF' }, color: 'FFFFFF' } },
        { text: 'Qty', options: { bold: true, fill: { color: '1E40AF' }, color: 'FFFFFF' } }
      ],
      ...(f.topDefects.length > 0
        ? f.topDefects.map((d, idx) => [String(idx + 1), d.name, String(d.total)])
        : [['1', 'No defects recorded', '0']])
    ];
    slide.addTable(tableRows, { x: 0.5, y: 1.0, w: 6.2, fontSize: 10, border: { pt: 1, color: 'CBD5E1' } });

    const isTvs603604 = /(?:^|[^a-z0-9])n?60[34](?:[^a-z0-9]|$)/i.test(String(f.title || '').trim());
    const effRows = [
      [
        { text: 'Date', options: { bold: true, fill: { color: '047857' }, color: 'FFFFFF' } },
        { text: 'Checked', options: { bold: true, fill: { color: '047857' }, color: 'FFFFFF' } },
        { text: 'Direct Ok', options: { bold: true, fill: { color: '047857' }, color: 'FFFFFF' } },
        { text: 'Dispatched', options: { bold: true, fill: { color: '047857' }, color: 'FFFFFF' } }
      ],
      ...(f.dailyEfficiency.length > 0
        ? f.dailyEfficiency.slice(0, 12).map(e => [e.date, String(e.total), String(e.directOk), String(e.dispatched)])
        : [['-', String(f.totalInspected), '-', '-']])
    ];
    slide.addTable(effRows, { x: 7.0, y: 1.0, w: 5.8, fontSize: 10, border: { pt: 1, color: 'CBD5E1' } });

    if (isTvs603604 && f.dailyEfficiency.length > 0) {
      const sliceEff = f.dailyEfficiency.slice(-12);
      const tTot = sliceEff.reduce((s, e) => s + (e.total || 0), 0);
      const tOk = sliceEff.reduce((s, e) => s + (e.tvsBiwDirectOk || 0), 0);
      const tRew = sliceEff.reduce((s, e) => s + (e.tvsBiwRework || 0), 0);
      const tRej = sliceEff.reduce((s, e) => s + (e.tvsBiwRejected || 0), 0);
      const tPct = tTot > 0 ? Math.round((tOk / tTot) * 100) : 0;

      const tvsBoxRows = [
        [
          { text: 'Date', options: { bold: true, fill: { color: '1E3A8A' }, color: 'FFFFFF' } },
          { text: 'Total Insp', options: { bold: true, fill: { color: '1E3A8A' }, color: 'FFFFFF' } },
          { text: 'TVS BIW Direct OK', options: { bold: true, fill: { color: '1E3A8A' }, color: 'FFFFFF' } },
          { text: 'Rework', options: { bold: true, fill: { color: '1E3A8A' }, color: 'FFFFFF' } },
          { text: 'Reject', options: { bold: true, fill: { color: '1E3A8A' }, color: 'FFFFFF' } },
          { text: 'Efficiency %', options: { bold: true, fill: { color: '1E3A8A' }, color: 'FFFFFF' } }
        ],
        ...sliceEff.map(e => [
          e.date,
          String(e.total || 0),
          String(e.tvsBiwDirectOk || 0),
          String(e.tvsBiwRework || 0),
          String(e.tvsBiwRejected || 0),
          `${e.total > 0 ? Math.round(((e.tvsBiwDirectOk || 0) / e.total) * 100) : 0}%`
        ]),
        [
          { text: 'Total', options: { bold: true, fill: { color: 'DBEAFE' } } },
          { text: String(tTot), options: { bold: true, fill: { color: 'DBEAFE' } } },
          { text: String(tOk), options: { bold: true, fill: { color: 'DBEAFE' } } },
          { text: String(tRew), options: { bold: true, fill: { color: 'DBEAFE' } } },
          { text: String(tRej), options: { bold: true, fill: { color: 'DBEAFE' } } },
          { text: `${tPct}%`, options: { bold: true, fill: { color: 'DBEAFE' }, color: '1E3A8A' } }
        ]
      ];
      slide.addTable(tvsBoxRows, { x: 0.5, y: 4.3, w: 12.3, fontSize: 9, border: { pt: 1, color: 'CBD5E1' } });
    }
  }

  const buf = await pptx.write({ outputType: 'nodebuffer' });
  return {
    filename: `Defect_Track_${label.replace(/\s+/g, '_')}.pptx`,
    content: buf,
    contentType: 'application/vnd.openxmlformats-officedocument.presentationml.presentation'
  };
};

export const initAutoSendJob = () => {
  // Check every minute in IST so time-wise schedules (e.g. 09:00, 18:30) fire on time
  cron.schedule('* * * * *', async () => {
    try {
      const now = new Date();
      const formsToProcess = await Form.find({
        'autoSendConfig.enabled': true,
        'autoSendConfig.status': 'active',
        'autoSendConfig.nextScheduledTime': { $lte: now },
        isDeleted: { $ne: true }
      });

      if (formsToProcess.length > 0) {
        console.log(`[AUTOSEND] Processing ${formsToProcess.length} scheduled form(s)`);
      }

      for (const form of formsToProcess) {
        await processAutoSend(form);
      }
    } catch (error) {
      console.error('[AUTOSEND] Error in cron job:', error);
    }
  }, { timezone: 'Asia/Kolkata' });
};

export const processAutoSend = async (form) => {
  const { autoSendConfig, id: formId, tenantId } = form;
  const {
    recipients = [],
    includePdf = false,
    includeLink = false,
    includeExcel = true,
    customMessage = '',
    dateWindow = 'yesterday',
    formIds = [],
    scheduleTime = '09:00',
    frequency = 'daily'
  } = autoSendConfig;

  console.log(`[AUTOSEND] Processing form ${formId} for ${recipients.length} recipients`);

  const tenant = await Tenant.findById(tenantId);
  const tenantName = tenant ? (tenant.companyName || tenant.name) : 'Focus Engineering';

  let excelAttachment = null;
  const extraAttachments = [];
  if (includeExcel !== false) {
    try {
      excelAttachment = await buildScheduledExcelBuffer(form, formIds, dateWindow);
    } catch (excelErr) {
      console.error(`[AUTOSEND] Failed to generate Daily Report Excel for form ${formId}:`, excelErr);
    }
    try {
      const trackerAtt = await buildScheduledDefectTrackerBuffer(form, formIds, dateWindow);
      if (trackerAtt) extraAttachments.push(trackerAtt);
    } catch (trackerErr) {
      console.error(`[AUTOSEND] Failed to generate Defect Tracker Excel for form ${formId}:`, trackerErr);
    }
    try {
      const pptAtt = await buildScheduledDefectPptBuffer(form, formIds, dateWindow, tenantName);
      if (pptAtt) extraAttachments.push(pptAtt);
    } catch (pptErr) {
      console.error(`[AUTOSEND] Failed to generate Defect Track PPT for form ${formId}:`, pptErr);
    }
    try {
      const attAttachment = await buildScheduledAttendanceBuffer(tenantId, dateWindow);
      if (attAttachment) extraAttachments.push(attAttachment);
    } catch (attErr) {
      console.error(`[AUTOSEND] Failed to generate Attendance Excel for form ${formId}:`, attErr);
    }
  }

  let pdfAttachment = null;
  if (includePdf) {
    try {
      // For now, we generate a basic summary HTML if we don't have a full report generator on server
      // Ideally, we'd reuse the same logic as the frontend but that's hard on server without a browser-like environment for React
      const summaryHtml = `
        <html>
          <body>
            <h1>Analytics Summary: ${form.title}</h1>
            <p>Date: ${new Date().toLocaleDateString()}</p>
            <p>This is an automated report for ${form.title}.</p>
            <p>Please visit the dashboard for full details.</p>
          </body>
        </html>
      `;
      const pdfBuffer = await pdfService.generatePDFWithA4Portrait(summaryHtml);
      if (pdfBuffer && pdfBuffer.length > 0) {
        pdfAttachment = {
          filename: `${form.title.replace(/\s+/g, '_')}_Analytics.pdf`,
          content: pdfBuffer
        };
      }
    } catch (error) {
      console.error(`[AUTOSEND] Failed to generate PDF for form ${formId}:`, error);
    }
  }

  const baseUrl = process.env.FRONTEND_URL || 'http://localhost:5173';
  const singleBaseUrl = baseUrl.split(',')[0].trim();
  const formattedBaseUrl = singleBaseUrl.endsWith('/') ? singleBaseUrl : `${singleBaseUrl}/`;
  const inviteLink = `${formattedBaseUrl}forms/${formId}/analytics/login`;
  const ccEmails = recipients.filter(r => r.type === 'email_cc').map(r => r.value);
  const primaryEmails = recipients.filter(r => r.type === 'email');

  for (const recipient of recipients) {
    try {
      if (recipient.type === 'email') {
        await mailService.sendAnalyticsInvite(
          recipient.value,
          form.title,
          inviteLink,
          null, // otp
          tenantName,
          customMessage || 'Please review the inspection responses report.',
          false, // isOTPRequest
          pdfAttachment,
          includeLink,
          ccEmails,
          excelAttachment,
          extraAttachments
        );
      } else if (recipient.type === 'whatsapp') {
        await whatsappService.sendAnalyticsInvite(
          recipient.value,
          form.title,
          inviteLink,
          null, // otp
          tenantName,
          recipient.value, // email placeholder
          "Automated daily analytics report.",
          false, // isOTPRequest
          includeLink
        );
      } else if (recipient.type === 'email_cc') {
        if (primaryEmails.length === 0) {
          throw new Error("Cannot send CC without a primary email recipient (To)");
        }
      }
      // Log success
      await AutoSendHistory.create({
        formId,
        tenantId,
        type: recipient.type,
        recipient: recipient.value,
        status: 'success',
        details: { includePdf, includeLink }
      });

    } catch (error) {
      console.error(`[AUTOSEND] Failed to send to ${recipient.value}:`, error);
      
      // Log failure
      await AutoSendHistory.create({
        formId,
        tenantId,
        type: recipient.type,
        recipient: recipient.value,
        status: 'failed',
        details: { 
          includePdf, 
          includeLink,
          error: error.message 
        }
      });
    }
  }

  // Update lastSent and nextScheduledTime (next occurrence of scheduleTime IST)
  form.autoSendConfig.lastSent = new Date();
  form.autoSendConfig.nextScheduledTime = computeNextISTRun(scheduleTime, new Date(Date.now() + 60_000), frequency);
  await form.save();
};
