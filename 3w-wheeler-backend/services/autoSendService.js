import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import cron from 'node-cron';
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
import {
  collectFullAutoSendDataset,
  buildAlignedDailyReportBuffer,
  buildAlignedDefectTrackerBuffer,
  buildAlignedDefectPptBuffer,
  buildAlignedAttendanceBuffer,
  buildAlignedPerformanceBuffer
} from './autoSendReports.js';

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

const parseYmd = (str) => {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(str || '').trim());
  if (!m) return null;
  return { y: Number(m[1]), mo: Number(m[2]) - 1, d: Number(m[3]) };
};

const parseIstYmdBoundsUTC = (startIso, endIso) => {
  const IST_OFFSET_MS = 330 * 60 * 1000;
  const s = parseYmd(startIso);
  const e = parseYmd(endIso || startIso);
  if (!s || !e) return null;
  const start = new Date(Date.UTC(s.y, s.mo, s.d, 0, 0, 0, 0) - IST_OFFSET_MS);
  const end = new Date(Date.UTC(e.y, e.mo, e.d, 23, 59, 59, 999) - IST_OFFSET_MS);
  const fmt = (p) => `${String(p.d).padStart(2, '0')}-${String(p.mo + 1).padStart(2, '0')}-${p.y}`;
  const sFmt = fmt(s);
  const eFmt = fmt(e);
  return {
    start,
    end,
    label: sFmt === eFmt ? sFmt : `${sFmt} to ${eFmt}`
  };
};

const getWindowBoundsUTC = (dateWindow = 'yesterday', customStartDate = '', customEndDate = '') => {
  const IST_OFFSET_MS = 330 * 60 * 1000;
  const nowIst = new Date(Date.now() + IST_OFFSET_MS);
  const y = nowIst.getUTCFullYear();
  const m = nowIst.getUTCMonth();
  const d = nowIst.getUTCDate();

  const endTodayUtc = new Date(Date.UTC(y, m, d, 23, 59, 59, 999) - IST_OFFSET_MS);
  const startTodayUtc = new Date(Date.UTC(y, m, d, 0, 0, 0, 0) - IST_OFFSET_MS);
  const fmtIst = (utcDate) => {
    const ist = new Date(utcDate.getTime() + IST_OFFSET_MS);
    return `${String(ist.getUTCDate()).padStart(2, '0')}-${String(ist.getUTCMonth() + 1).padStart(2, '0')}-${ist.getUTCFullYear()}`;
  };
  const makeRange = (startUtc, endUtc) => {
    const sLbl = fmtIst(startUtc);
    const eLbl = fmtIst(endUtc);
    return { start: startUtc, end: endUtc, label: sLbl === eLbl ? sLbl : `${sLbl} to ${eLbl}` };
  };

  if (dateWindow === 'today') {
    return makeRange(startTodayUtc, endTodayUtc);
  }
  if (dateWindow === 'last7') {
    const start = new Date(startTodayUtc.getTime() - 7 * 24 * 60 * 60 * 1000);
    return makeRange(start, endTodayUtc);
  }
  if (dateWindow === 'last30') {
    const start = new Date(startTodayUtc.getTime() - 30 * 24 * 60 * 60 * 1000);
    return makeRange(start, endTodayUtc);
  }
  if (dateWindow === 'last60') {
    const start = new Date(startTodayUtc.getTime() - 60 * 24 * 60 * 60 * 1000);
    return makeRange(start, endTodayUtc);
  }
  if (dateWindow === 'last90') {
    const start = new Date(startTodayUtc.getTime() - 90 * 24 * 60 * 60 * 1000);
    return makeRange(start, endTodayUtc);
  }
  if (dateWindow === 'this_month') {
    const start = new Date(Date.UTC(y, m, 1, 0, 0, 0, 0) - IST_OFFSET_MS);
    return makeRange(start, endTodayUtc);
  }
  if (dateWindow === 'last_month') {
    const start = new Date(Date.UTC(y, m - 1, 1, 0, 0, 0, 0) - IST_OFFSET_MS);
    const end = new Date(Date.UTC(y, m, 0, 23, 59, 59, 999) - IST_OFFSET_MS);
    return makeRange(start, end);
  }
  if (dateWindow === 'cycle_24') {
    const start = d <= 24
      ? new Date(Date.UTC(y, m - 1, 24, 0, 0, 0, 0) - IST_OFFSET_MS)
      : new Date(Date.UTC(y, m, 24, 0, 0, 0, 0) - IST_OFFSET_MS);
    return makeRange(start, endTodayUtc);
  }
  if (dateWindow === 'month_wise') {
    if (customStartDate) {
      const mbStart = parseYmd(customStartDate);
      const mbEnd = parseYmd(customEndDate || customStartDate);
      if (mbStart && mbEnd) {
        const sIso = `${mbStart.y}-${String(mbStart.mo + 1).padStart(2, '0')}-01`;
        const lastDay = new Date(Date.UTC(mbEnd.y, mbEnd.mo + 1, 0)).getUTCDate();
        const eIso = `${mbEnd.y}-${String(mbEnd.mo + 1).padStart(2, '0')}-${String(lastDay).padStart(2, '0')}`;
        const customBounds = parseIstYmdBoundsUTC(sIso, eIso);
        if (customBounds) return customBounds;
      }
    }
    const start = new Date(Date.UTC(y, m, 1, 0, 0, 0, 0) - IST_OFFSET_MS);
    const end = new Date(Date.UTC(y, m + 1, 0, 23, 59, 59, 999) - IST_OFFSET_MS);
    return makeRange(start, end);
  }
  if ((dateWindow === 'custom' || dateWindow === 'single_day') && customStartDate) {
    const customBounds = parseIstYmdBoundsUTC(
      customStartDate,
      dateWindow === 'single_day' ? customStartDate : (customEndDate || customStartDate)
    );
    if (customBounds) return customBounds;
  }
  if (dateWindow === 'all') {
    const start = new Date(Date.UTC(2020, 0, 1, 0, 0, 0, 0) - IST_OFFSET_MS);
    return { start, end: endTodayUtc, label: 'All Time' };
  }
  // Default: yesterday
  const startYest = new Date(startTodayUtc.getTime() - 24 * 60 * 60 * 1000);
  const endYest = new Date(startTodayUtc.getTime() - 1);
  return makeRange(startYest, endYest);
};

const fetchResponsesForWindow = async (fIds, start, end, timestampMode = 'standard', selectFields = '') => {
  const baseCond = {
    $or: [{ questionId: { $in: fIds } }, { formId: { $in: fIds } }],
    isSectionSubmit: { $ne: true }
  };
  if (timestampMode === 'dispatched') {
    baseCond.isDispatched = true;
    baseCond.dispatchedAt = { $gte: start, $lte: end };
  } else if (timestampMode === 'responsive') {
    baseCond.$and = [{
      $or: [
        { 'tvsReview.reviewedAt': { $gte: start, $lte: end } },
        { 'review.reviewedAt': { $gte: start, $lte: end } },
        { 'biwReview.reviewedAt': { $gte: start, $lte: end } }
      ]
    }];
  } else {
    baseCond.createdAt = { $gte: start, $lte: end };
  }

  const resps = await Response.find(baseCond)
    .select(`${selectFields} dispatchedAt tvsReview review biwReview`.trim())
    .lean();

  if (timestampMode !== 'responsive') {
    return resps.map(r => ({
      ...r,
      _effectiveAt: timestampMode === 'dispatched' ? (r.dispatchedAt || r.createdAt) : r.createdAt
    }));
  }

  const startMs = start.getTime();
  const endMs = end.getTime();
  return resps
    .map(r => {
      const times = [r.tvsReview?.reviewedAt, r.review?.reviewedAt, r.biwReview?.reviewedAt]
        .map(dt => (dt ? new Date(dt).getTime() : NaN))
        .filter(t => !Number.isNaN(t));
      if (times.length === 0) return null;
      const latestMs = Math.max(...times);
      if (latestMs < startMs || latestMs > endMs) return null;
      return { ...r, _effectiveAt: new Date(latestMs) };
    })
    .filter(Boolean);
};

const buildAutoSendFormQuery = (form, targetFormIds) => {
  const hasExplicitIds = Array.isArray(targetFormIds) && targetFormIds.length > 0;
  if (hasExplicitIds) {
    return {
      $or: [
        { id: { $in: targetFormIds } },
        { _id: { $in: targetFormIds.filter(x => /^[0-9a-fA-F]{24}$/.test(String(x))) } }
      ],
      isDeleted: { $ne: true },
      isActive: { $ne: false }
    };
  }
  return {
    isDeleted: { $ne: true },
    isActive: { $ne: false },
    $or: [
      { tenantId: form.tenantId },
      { isGlobal: true },
      { sharedWithTenants: form.tenantId },
      { 'chassisTenantAssignments.assignedTenants': form.tenantId }
    ]
  };
};

const DEFECT_ANSWER_TOKENS = new Set(['rework', 'reworked', 'rework 1', 'rework 2', 'rework1', 'rework2', 'not ok', 'not_ok', 'notok', 'nok', 'ng', 'fail', 'failed', 'defect']);

const classifyResponseStatus = (r) => {
  const st = String(r?.status || '').trim().toLowerCase();
  if (st === 'rejected') return 'rejected';
  if (st === 'rework accepted' || st === 'rework completed' || st === 'direct ok' || st === 'accepted') {
    return 'directOk';
  }
  if (r?.hasDefectInAnswers === true || (st.includes('rework') && !st.includes('accepted') && !st.includes('completed'))) {
    return 'rework';
  }
  const ansObj = r?.answers instanceof Map ? Object.fromEntries(r.answers) : (r?.answers || {});
  let hasRew = false;
  let hasRej = false;
  for (const [k, v] of Object.entries(ansObj)) {
    if (!v || k === 'chassis_number' || k === 'chassis') continue;
    const isObj = typeof v === 'object';
    const token = isObj && v.status
      ? String(v.status).trim().toLowerCase()
      : (typeof v === 'string' ? v.trim().toLowerCase() : '');
    if (token === 'rejected' || (isObj && token === 'reject')) hasRej = true;
    else if (DEFECT_ANSWER_TOKENS.has(token) || token.includes('re-rework') || (isObj && token === 'no')) hasRew = true;
    else if (isObj && Array.isArray(v.defects) && v.defects.length > 0) hasRew = true;
  }
  if (hasRej) return 'rejected';
  if (hasRew) return 'rework';
  return 'directOk';
};

const buildScheduledExcelBuffer = async (form, targetFormIds, dateWindow, customStartDate = '', customEndDate = '', timestampMode = 'standard') => {
  const { start, end, label } = getWindowBoundsUTC(dateWindow, customStartDate, customEndDate);
  const formQuery = buildAutoSendFormQuery(form, targetFormIds);

  const forms = await Form.find(formQuery).select('id _id title').lean();

  const wb = new ExcelJS.Workbook();
  wb.creator = 'Focus 3rd Eye';
  wb.created = new Date();
  const usedSheetNames = new Set(['summary']);
  const wsSum = wb.addWorksheet('Summary');
  wsSum.columns = [
    { width: 32 },
    { width: 15 },
    { width: 13 },
    { width: 13 },
    { width: 13 },
    { width: 13 },
    { width: 14 },
    { width: 14 },
    { width: 14 },
    { width: 14 },
    { width: 14 }
  ];
  wsSum.mergeCells('A1:K1');
  const titleCell = wsSum.getCell('A1');
  titleCell.value = `Daily Inspection Report — ${label}`;
  titleCell.font = { name: 'Arial', bold: true, size: 12, color: { argb: 'FF000000' } };
  titleCell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFFFFF00' } };
  titleCell.alignment = { horizontal: 'center', vertical: 'center' };
  wsSum.getRow(1).height = 24;

  wsSum.mergeCells('A2:K2');
  const subCell = wsSum.getCell('A2');
  subCell.value = `Summary Breakdown (${label})`;
  subCell.font = { name: 'Arial', bold: true, size: 11, color: { argb: 'FF000000' } };
  subCell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFC6EFCE' } };
  subCell.alignment = { horizontal: 'left', vertical: 'center' };
  wsSum.getRow(2).height = 20;

  const sumHdr = wsSum.getRow(3);
  [
    'Location / Form',
    'Total Checked',
    'Direct Ok',
    'Rework',
    'Rejected',
    'Pass Rate %',
    'Dispatched',
    'TVS Accepted',
    'TVS Rework',
    'BIW Accepted',
    'BIW Rework'
  ].forEach((h, i) => {
    const c = sumHdr.getCell(i + 1);
    c.value = h;
    c.font = { name: 'Arial', bold: true, size: 10, color: { argb: 'FF000000' } };
    c.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFFCE4D6' } };
    c.alignment = { horizontal: i === 0 ? 'left' : 'center', vertical: 'center', wrapText: true };
    c.border = {
      top: { style: 'thin', color: { argb: 'FF000000' } },
      bottom: { style: 'thin', color: { argb: 'FF000000' } },
      left: { style: 'thin', color: { argb: 'FF000000' } },
      right: { style: 'thin', color: { argb: 'FF000000' } }
    };
  });
  let sumRowIdx = 4;
  let grandTotal = 0, grandOk = 0, grandRew = 0, grandRej = 0, grandDisp = 0;
  let grandTvsOk = 0, grandTvsRew = 0, grandBiwOk = 0, grandBiwRew = 0;

  for (const f of forms) {
    const fIds = [f.id, f._id?.toString()].filter(Boolean);
    const resps = await fetchResponsesForWindow(
      fIds,
      start,
      end,
      timestampMode,
      'answers status hasDefectInAnswers isDispatched submittedBy createdAt'
    );

    let directOk = 0, rework = 0, rejected = 0, dispatched = 0;
    let tvsOk = 0, tvsRew = 0, biwOk = 0, biwRew = 0;
    const byInspector = new Map();
    for (const r of resps) {
      const outcome = classifyResponseStatus(r);
      const isRej = outcome === 'rejected';
      const isRew = outcome === 'rework';
      if (isRej) rejected++;
      else if (isRew) rework++;
      else directOk++;
      if (r.isDispatched) dispatched++;

      const biwSt = String(r.biwReview?.status || '').trim().toLowerCase();
      if (biwSt === 'accepted') biwOk++;
      else if (biwSt === 'rework' || biwSt === 'reworked') biwRew++;

      const tvsSt = String(r.tvsReview?.reviewOption || r.tvsReview?.status || r.review?.reviewOption || r.review?.status || '').trim().toLowerCase();
      if (tvsSt === 'accepted') tvsOk++;
      else if (tvsSt === 'rework' || tvsSt === 'reworked') tvsRew++;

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

    grandTotal += resps.length;
    grandOk += directOk;
    grandRew += rework;
    grandRej += rejected;
    grandDisp += dispatched;
    grandTvsOk += tvsOk;
    grandTvsRew += tvsRew;
    grandBiwOk += biwOk;
    grandBiwRew += biwRew;

    const passRate = resps.length > 0 ? `${Math.round((directOk / resps.length) * 1000) / 10}%` : '0%';
    const sr = wsSum.getRow(sumRowIdx++);
    [f.title, resps.length, directOk, rework, rejected, passRate, dispatched, tvsOk, tvsRew, biwOk, biwRew].forEach((val, idx) => {
      const cell = sr.getCell(idx + 1);
      cell.value = val;
      cell.alignment = { horizontal: idx === 0 ? 'left' : 'center', vertical: 'center' };
    });

    let cleanName = String(f.title || 'Form').replace(/[\\/?*[\]:]/g, '-').trim().slice(0, 31) || 'Form';
    let sufIdx = 2;
    while (usedSheetNames.has(cleanName.toLowerCase())) {
      const suf = ` ${sufIdx++}`;
      cleanName = cleanName.slice(0, 31 - suf.length) + suf;
    }
    usedSheetNames.add(cleanName.toLowerCase());
    const wsForm = wb.addWorksheet(cleanName);
    wsForm.columns = [
      { width: 28 },
      { width: 18 },
      { width: 14 },
      { width: 14 },
      { width: 14 },
      { width: 14 }
    ];
    wsForm.mergeCells('A1:D1');
    wsForm.getCell('A1').value = `Part name: ${f.title}`;
    wsForm.getCell('A1').font = { bold: true, size: 11 };
    wsForm.mergeCells('E1:F1');
    wsForm.getCell('E1').value = `Date: ${label}`;
    wsForm.getCell('E1').font = { bold: true, size: 11 };

    const fHdr = wsForm.getRow(3);
    ['QC Inspector', 'Total Inspection', 'Direct Ok', 'Rework', 'Rejected', 'Dispatched'].forEach((h, i) => {
      const c = fHdr.getCell(i + 1);
      c.value = h;
      c.font = { bold: true, size: 10, color: { argb: 'FFFFFFFF' } };
      c.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF2563EB' } };
      c.alignment = { horizontal: i === 0 ? 'left' : 'center', vertical: 'center' };
    });
    let fRowIdx = 4;
    for (const [insp, st] of byInspector.entries()) {
      if (st.total > 0) {
        const fr = wsForm.getRow(fRowIdx++);
        [insp, st.total, st.directOk, st.rework, st.rejected, st.dispatched].forEach((val, idx) => {
          const cell = fr.getCell(idx + 1);
          cell.value = val;
          cell.alignment = { horizontal: idx === 0 ? 'left' : 'center', vertical: 'center' };
        });
      }
    }
  }

  const grandPassRate = grandTotal > 0 ? `${Math.round((grandOk / grandTotal) * 1000) / 10}%` : '0%';
  const totRow = wsSum.getRow(sumRowIdx);
  ['TOTAL', grandTotal, grandOk, grandRew, grandRej, grandPassRate, grandDisp, grandTvsOk, grandTvsRew, grandBiwOk, grandBiwRew].forEach((val, idx) => {
    const cell = totRow.getCell(idx + 1);
    cell.value = val;
    cell.font = { bold: true, size: 10, color: { argb: 'FF1E3A8A' } };
    cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFDBEAFE' } };
    cell.alignment = { horizontal: idx === 0 ? 'left' : 'center', vertical: 'center' };
  });

  const rawBuf = await wb.xlsx.writeBuffer();
  const buf = Buffer.from(rawBuf);
  const fileName = `Daily_Report_${label.replace(/\s+/g, '_')}.xlsx`;
  return {
    filename: fileName,
    content: buf,
    contentType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
  };
};

const buildScheduledAttendanceBuffer = async (tenantId, dateWindow, customStartDate = '', customEndDate = '') => {
  const { start: rawStart, end, label } = getWindowBoundsUTC(dateWindow, customStartDate, customEndDate);
  const MAX_CAL_DAYS_MS = 62 * 24 * 60 * 60 * 1000;
  const start = end.getTime() - rawStart.getTime() > MAX_CAL_DAYS_MS
    ? new Date(end.getTime() - 30 * 24 * 60 * 60 * 1000)
    : rawStart;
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
        ot += wHrs > 11 ? wHrs - 8 : 0;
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

  const wb = new ExcelJS.Workbook();
  wb.creator = 'Focus 3rd Eye';
  wb.created = new Date();

  const wsSum = wb.addWorksheet('Attendance Summary');
  wsSum.addRows(sumRows);
  wsSum.getRow(1).font = { bold: true, size: 12, color: { argb: 'FF1E3A8A' } };
  const sumHdrRow = wsSum.getRow(3);
  sumHdrRow.font = { bold: true, size: 10, color: { argb: 'FFFFFFFF' } };
  sumHdrRow.eachCell((c) => {
    c.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF2563EB' } };
  });
  wsSum.columns = [
    { width: 8 }, { width: 22 }, { width: 26 }, { width: 16 },
    { width: 10 }, { width: 10 }, { width: 10 }, { width: 14 }, { width: 16 }
  ];

  const wsCal = wb.addWorksheet('Attendance Calendar');
  wsCal.addRows(calRows);
  wsCal.getRow(1).font = { bold: true, size: 12, color: { argb: 'FF1E3A8A' } };
  const calHdrRow = wsCal.getRow(3);
  calHdrRow.font = { bold: true, size: 10, color: { argb: 'FFFFFFFF' } };
  calHdrRow.eachCell((c) => {
    c.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF2563EB' } };
  });

  const buf = Buffer.from(await wb.xlsx.writeBuffer());
  return {
    filename: `Attendance_Summary_${label.replace(/\s+/g, '_')}.xlsx`,
    content: buf,
    contentType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
  };
};

const buildScheduledPerformanceBuffer = async (form, targetFormIds, dateWindow, customStartDate = '', customEndDate = '', timestampMode = 'standard') => {
  const { start, end, label } = getWindowBoundsUTC(dateWindow, customStartDate, customEndDate);
  const formQuery = buildAutoSendFormQuery(form, targetFormIds);
  const forms = await Form.find(formQuery).select('id _id title').lean();
  const fIds = [];
  forms.forEach(f => {
    if (f.id) fIds.push(f.id);
    if (f._id) fIds.push(f._id.toString());
  });
  if (fIds.length === 0) return null;

  const resps = await fetchResponsesForWindow(
    fIds,
    start,
    end,
    timestampMode,
    'answers status hasDefectInAnswers isDispatched submittedBy createdAt'
  );

  const IST_OFFSET_MS = 330 * 60 * 1000;
  const byInspector = new Map();
  const byDay = new Map();

  for (const r of resps) {
    const outcome = classifyResponseStatus(r);
    const isRej = outcome === 'rejected';
    const isRew = outcome === 'rework';
    const isOk = outcome === 'directOk';
    const isDisp = Boolean(r.isDispatched);
    const biwSt = String(r.biwReview?.status || '').trim().toLowerCase();
    const tvsSt = String(r.tvsReview?.reviewOption || r.tvsReview?.status || r.review?.reviewOption || r.review?.status || '').trim().toLowerCase();

    const insp = r.submittedBy || 'Unknown';
    if (!byInspector.has(insp)) {
      byInspector.set(insp, { total: 0, directOk: 0, rework: 0, rejected: 0, dispatched: 0, biwAcc: 0, biwDef: 0, tvsAcc: 0, tvsDef: 0 });
    }
    const uRow = byInspector.get(insp);
    uRow.total++;
    if (isRej) uRow.rejected++;
    else if (isRew) uRow.rework++;
    else uRow.directOk++;
    if (isDisp) uRow.dispatched++;
    if (biwSt === 'accepted') uRow.biwAcc++;
    else if (biwSt === 'rework' || biwSt === 'reworked' || biwSt === 'rejected') uRow.biwDef++;
    if (tvsSt === 'accepted') uRow.tvsAcc++;
    else if (tvsSt === 'rework' || tvsSt === 'reworked' || tvsSt === 'rejected') uRow.tvsDef++;

    const ist = new Date(new Date(r._effectiveAt || r.createdAt).getTime() + IST_OFFSET_MS);
    const dayIso = ist.toISOString().slice(0, 10);
    const dayDisp = `${dayIso.slice(8, 10)}-${dayIso.slice(5, 7)}-${dayIso.slice(0, 4)}`;
    if (!byDay.has(dayIso)) {
      byDay.set(dayIso, { dayDisp, total: 0, directOk: 0, rework: 0, rejected: 0, dispatched: 0, biwAcc: 0, tvsAcc: 0 });
    }
    const dRow = byDay.get(dayIso);
    dRow.total++;
    if (isRej) dRow.rejected++;
    else if (isRew) dRow.rework++;
    else if (isOk) dRow.directOk++;
    if (isDisp) dRow.dispatched++;
    if (biwSt === 'accepted') dRow.biwAcc++;
    if (tvsSt === 'accepted') dRow.tvsAcc++;
  }

  const wb = new ExcelJS.Workbook();
  wb.creator = 'Focus 3rd Eye';
  wb.created = new Date();

  const wsPerf = wb.addWorksheet('Performance Summary');
  wsPerf.columns = [
    { width: 28 }, { width: 14 }, { width: 12 }, { width: 12 }, { width: 12 },
    { width: 13 }, { width: 13 }, { width: 14 }, { width: 13 }, { width: 14 }, { width: 13 }
  ];
  wsPerf.mergeCells('A1:K1');
  wsPerf.getCell('A1').value = `Performance & Quality Summary (${label})`;
  wsPerf.getCell('A1').font = { bold: true, size: 12, color: { argb: 'FFFFFFFF' } };
  wsPerf.getCell('A1').fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF1E3A8A' } };
  wsPerf.getRow(1).height = 24;

  const pHdr = wsPerf.getRow(3);
  ['Inspector', 'Total Checked', 'Direct Ok', 'Rework', 'Rejected', 'Pass Rate %', 'Dispatched', 'BIW Accepted', 'BIW Defects', 'TVS Accepted', 'TVS Defects'].forEach((h, i) => {
    const c = pHdr.getCell(i + 1);
    c.value = h;
    c.font = { bold: true, size: 10, color: { argb: 'FFFFFFFF' } };
    c.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF2563EB' } };
    c.alignment = { horizontal: i === 0 ? 'left' : 'center', vertical: 'center' };
  });

  let rIdx = 4;
  let gt = 0, gok = 0, grew = 0, grej = 0, gdisp = 0, gba = 0, gbd = 0, gta = 0, gtd = 0;
  const sortedUsers = Array.from(byInspector.entries()).sort((a, b) => b[1].total - a[1].total);
  for (const [insp, st] of sortedUsers) {
    gt += st.total; gok += st.directOk; grew += st.rework; grej += st.rejected;
    gdisp += st.dispatched; gba += st.biwAcc; gbd += st.biwDef; gta += st.tvsAcc; gtd += st.tvsDef;
    const pct = st.total > 0 ? `${Math.round((st.directOk / st.total) * 1000) / 10}%` : '0%';
    const row = wsPerf.getRow(rIdx++);
    [insp, st.total, st.directOk, st.rework, st.rejected, pct, st.dispatched, st.biwAcc, st.biwDef, st.tvsAcc, st.tvsDef].forEach((val, i) => {
      const c = row.getCell(i + 1);
      c.value = val;
      c.alignment = { horizontal: i === 0 ? 'left' : 'center', vertical: 'center' };
    });
  }
  const gPct = gt > 0 ? `${Math.round((gok / gt) * 1000) / 10}%` : '0%';
  const totRow = wsPerf.getRow(rIdx);
  ['TOTAL', gt, gok, grew, grej, gPct, gdisp, gba, gbd, gta, gtd].forEach((val, i) => {
    const c = totRow.getCell(i + 1);
    c.value = val;
    c.font = { bold: true, size: 10, color: { argb: 'FF1E3A8A' } };
    c.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFDBEAFE' } };
    c.alignment = { horizontal: i === 0 ? 'left' : 'center', vertical: 'center' };
  });

  const wsDay = wb.addWorksheet('Day-Wise Breakdown');
  wsDay.columns = [
    { width: 16 }, { width: 15 }, { width: 13 }, { width: 12 }, { width: 12 }, { width: 13 }, { width: 14 }, { width: 14 }
  ];
  wsDay.mergeCells('A1:H1');
  wsDay.getCell('A1').value = `Day-Wise Inspection Breakdown (${label})`;
  wsDay.getCell('A1').font = { bold: true, size: 12, color: { argb: 'FFFFFFFF' } };
  wsDay.getCell('A1').fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF1E3A8A' } };
  const dHdr = wsDay.getRow(3);
  ['Date (IST)', 'Total Checked', 'Direct Ok', 'Rework', 'Rejected', 'Dispatched', 'BIW Accepted', 'TVS Accepted'].forEach((h, i) => {
    const c = dHdr.getCell(i + 1);
    c.value = h;
    c.font = { bold: true, size: 10, color: { argb: 'FFFFFFFF' } };
    c.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF2563EB' } };
    c.alignment = { horizontal: 'center', vertical: 'center' };
  });
  let dIdx = 4;
  for (const [, d] of Array.from(byDay.entries()).sort((a, b) => a[0].localeCompare(b[0]))) {
    const row = wsDay.getRow(dIdx++);
    [d.dayDisp, d.total, d.directOk, d.rework, d.rejected, d.dispatched, d.biwAcc, d.tvsAcc].forEach((val, i) => {
      const c = row.getCell(i + 1);
      c.value = val;
      c.alignment = { horizontal: 'center', vertical: 'center' };
    });
  }

  const buf = Buffer.from(await wb.xlsx.writeBuffer());
  return {
    filename: `Performance_Summary_${label.replace(/\s+/g, '_')}.xlsx`,
    content: buf,
    contentType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
  };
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
      if (!base64 || Math.ceil((base64.length * 3) / 4) > 250 * 1024) return null;
      return { base64, extension: ext };
    }
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 3000);
    let resp;
    try {
      resp = await fetch(url, { signal: controller.signal });
    } finally {
      clearTimeout(timer);
    }
    if (!resp || !resp.ok) return null;
    const ct = resp.headers.get('content-type') || '';
    const ext = ct.includes('png') || url.toLowerCase().endsWith('.png') ? 'png' : 'jpeg';
    const buf = Buffer.from(await resp.arrayBuffer());
    // Skip oversized raw images (>250KB) so automated email attachments stay under Hostinger's 25MB SMTP limit
    if (buf.length > 250 * 1024) return null;
    return { base64: buf.toString('base64'), extension: ext };
  } catch {
    return null;
  }
};

const collectFormDefectData = async (form, targetFormIds, dateWindow, customStartDate = '', customEndDate = '', timestampMode = 'standard') => {
  const { start, end, label } = getWindowBoundsUTC(dateWindow, customStartDate, customEndDate);
  const formQuery = buildAutoSendFormQuery(form, targetFormIds);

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
    const resps = await fetchResponsesForWindow(
      fIds,
      start,
      end,
      timestampMode,
      'answers status hasDefectInAnswers isDispatched createdAt'
    );

    const defectMap = new Map();
    const dailyTotals = {};
    let grandTotalDefects = 0;
    const dailyEffMap = new Map();

    for (const r of resps) {
      const ist = new Date(new Date(r._effectiveAt || r.createdAt).getTime() + IST_OFFSET_MS);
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
      const outcome = classifyResponseStatus(r);
      if (outcome === 'rejected') dEff.rejected++;
      else if (outcome === 'directOk') dEff.directOk++;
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
        // Skip questions that were removed from the form template so deleted defects do not reappear
        if (!qMap[k]) continue;
        const token = typeof v === 'object' && v.status ? String(v.status).trim().toLowerCase() : typeof v === 'string' ? v.trim().toLowerCase() : '';
        if (!DEFECT_TOKENS.has(token)) continue;
        const dName = qMap[k];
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
    const sortedDailyEfficiency = Array.from(dailyEffMap.values()).sort((a, b) => {
      const [da, ma, ya] = String(a.date || '').split('-').map(Number);
      const [db, mb, yb] = String(b.date || '').split('-').map(Number);
      return Date.UTC(ya || 0, (ma || 1) - 1, da || 1) - Date.UTC(yb || 0, (mb || 1) - 1, db || 1);
    });
    results.push({
      title: formatAutoSendFormTitle(f),
      totalInspected: resps.length,
      defects,
      topDefects: defects.slice(0, 10),
      dailyTotals,
      grandTotal: grandTotalDefects,
      dailyEfficiency: sortedDailyEfficiency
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

const buildScheduledDefectTrackerBuffer = async (form, targetFormIds, dateWindow, customStartDate = '', customEndDate = '', timestampMode = 'standard') => {
  const { label, forms } = await collectFormDefectData(form, targetFormIds, dateWindow, customStartDate, customEndDate, timestampMode);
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

const buildScheduledDefectPptBuffer = async (form, targetFormIds, dateWindow, tenantName, customStartDate = '', customEndDate = '', timestampMode = 'standard') => {
  const { label, forms } = await collectFormDefectData(form, targetFormIds, dateWindow, customStartDate, customEndDate, timestampMode);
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
    // --- Slide A: Defect Tracking (Day-wise Trend Line Chart + Pareto Note + Top Defect Pareto Bar Chart) ---
    const sa = pptx.addSlide();
    if (tvsLogoData) sa.addImage({ data: tvsLogoData, x: 0.35, y: 0.14, w: 0.55, h: 0.55 });
    if (focusLogoData) sa.addImage({ data: focusLogoData, x: 12.15, y: 0.16, w: 0.8, h: 0.52 });
    sa.addText(`${f.title} defect tracking (${label})`, {
      x: 1.05, y: 0.18, w: 10.9, h: 0.45, fontSize: 18, bold: true, color: '1E3A8A'
    });

    const dayLabels = Array.from({ length: 31 }, (_, i) => String(i + 1));
    const dayValues = dayLabels.map((d) => Number(f.dailyTotals?.[Number(d)] || 0));
    sa.addChart(
      pptx.ChartType.line,
      [{ name: 'Defects', labels: dayLabels, values: dayValues }],
      {
        x: 0.4,
        y: 0.82,
        w: 8.6,
        h: 2.85,
        showTitle: true,
        title: `${f.title} — Day wise Trend`,
        titleFontSize: 11,
        chartColors: ['DC2626'],
        showLegend: false,
        showValue: true,
        dataLabelFontSize: 8,
        valAxisMinVal: 0,
        valGridLine: { style: 'none' }
      }
    );

    const top3 = (f.topDefects || []).slice(0, 3).map((t) => t?.name || 'Defect');
    const paretoNote = top3.length > 0
      ? `Top Pareto (${label})\n\n• ${top3.join(', ')} are the major defects.`
      : `Top Pareto (${label})\n\n• No major defects recorded in this period.`;
    sa.addShape('rect', { x: 9.15, y: 0.85, w: 0.02, h: 2.8, fill: { color: '9CA3AF' }, line: { color: '9CA3AF' } });
    sa.addText(paretoNote, {
      x: 9.3, y: 0.9, w: 3.6, h: 2.7, fontSize: 12, color: '111827', valign: 'top'
    });

    const paretoItems = (f.topDefects || []).slice(0, 10);
    if (paretoItems.length > 0) {
      sa.addChart(
        pptx.ChartType.bar,
        [{
          name: 'Defects',
          labels: paretoItems.map((p) => String(p?.name || 'Defect').slice(0, 24)),
          values: paretoItems.map((p) => Number(p?.total || p?.qty || 0))
        }],
        {
          x: 0.4,
          y: 3.85,
          w: 12.5,
          h: 3.15,
          barDir: 'col',
          showTitle: true,
          title: `Top Defect Pareto (${f.title}) - ${label}`,
          titleFontSize: 11,
          chartColors: ['DC2626'],
          showLegend: false,
          showValue: true,
          dataLabelFontSize: 9,
          catAxisLabelFontSize: 8,
          valAxisMinVal: 0,
          valGridLine: { style: 'none' }
        }
      );
    } else {
      sa.addText('No defects recorded in this period.', {
        x: 0.4, y: 4.8, w: 12.5, h: 0.6, fontSize: 12, color: '6B7280', align: 'center'
      });
    }

    // --- Slide B: Efficiency Tracker (Unit Efficiency Combo Chart) ---
    const sb = pptx.addSlide();
    if (tvsLogoData) sb.addImage({ data: tvsLogoData, x: 0.35, y: 0.14, w: 0.55, h: 0.55 });
    if (focusLogoData) sb.addImage({ data: focusLogoData, x: 12.15, y: 0.16, w: 0.8, h: 0.52 });
    sb.addText(`${f.title} Efficiency Tracker (${label})`, {
      x: 1.05, y: 0.18, w: 10.9, h: 0.45, fontSize: 18, bold: true, color: '1E3A8A'
    });

    const isTvs603604 = /(?:^|[^a-z0-9])n?60[34](?:[^a-z0-9]|$)/i.test(String(f.title || '').trim());
    const effDays = f.dailyEfficiency || [];
    if (effDays.length > 0) {
      const labels = effDays.map((d) => String(d?.date || ''));
      const totVals = effDays.map((d) => Number(d?.total || 0));
      const dispPctVals = effDays.map((d) => (d?.total > 0 ? Math.round((Number(d.dispatched || 0) / d.total) * 100) : 0));
      const dirPctVals = effDays.map((d) => (d?.total > 0 ? Math.round((Number(d.directOk || 0) / d.total) * 100) : 0));
      const rejPctVals = effDays.map((d) => (d?.total > 0 ? Math.round((Number(d.rejected || 0) / d.total) * 100) : 0));

      sb.addChart(
        [
          {
            type: pptx.ChartType.bar,
            data: [{ name: 'Total Inspection', labels, values: totVals }],
            options: {
              barDir: 'col',
              chartColors: ['9CA3AF'],
              showValue: true,
              dataLabelPosition: 'ctr',
              dataLabelFontSize: 8
            }
          },
          {
            type: pptx.ChartType.line,
            data: [
              { name: 'Dispatch %', labels, values: dispPctVals },
              { name: 'Direct Pass %', labels, values: dirPctVals },
              { name: 'Rejection %', labels, values: rejPctVals }
            ],
            options: {
              chartColors: ['3B82F6', '65A30D', 'B91C1C'],
              secondaryValAxis: true,
              showValue: false
            }
          }
        ],
        {
          x: 0.4,
          y: 0.85,
          w: 12.5,
          h: isTvs603604 ? 3.3 : 5.8,
          showTitle: true,
          title: `${f.title} — Unit Efficiency & Inspection Volume`,
          titleFontSize: 11,
          showLegend: true,
          legendPos: 'b',
          catAxisLabelFontSize: 8
        }
      );
    } else {
      sb.addText(`Total Inspected: ${f.totalInspected || 0} (No daily breakdown in this period)`, {
        x: 0.4, y: 2.8, w: 12.5, h: 0.6, fontSize: 12, color: '6B7280', align: 'center'
      });
    }

    if (isTvs603604 && effDays.length > 0) {
      const sliceEff = effDays.slice(-10);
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
        ...sliceEff.map((e) => [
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
      sb.addTable(tvsBoxRows, { x: 0.4, y: 4.3, w: 12.5, fontSize: 9, border: { pt: 1, color: 'CBD5E1' } });
    }
  }

  const buf = await pptx.write({ outputType: 'nodebuffer' });
  return {
    filename: `Defect_Track_${label.replace(/\s+/g, '_')}.pptx`,
    content: buf,
    contentType: 'application/vnd.openxmlformats-officedocument.presentationml.presentation'
  };
};

const runningAutoSendForms = new Set();

export const initAutoSendJob = () => {
  // Check every minute in IST so time-wise schedules (e.g. 09:00, 18:30) fire on time
  cron.schedule('* * * * *', async () => {
    try {
      const now = new Date();
      const candidateForms = await Form.find({
        'autoSendConfig.enabled': true,
        'autoSendConfig.status': 'active',
        'autoSendConfig.nextScheduledTime': { $lte: now },
        isDeleted: { $ne: true }
      }).select('_id id autoSendConfig.scheduleTime autoSendConfig.frequency');

      for (const candidate of candidateForms) {
        const lockKey = String(candidate._id || candidate.id);
        if (runningAutoSendForms.has(lockKey)) {
          console.log(`[AUTOSEND] Skipping ${lockKey} (previous run still in progress)`);
          continue;
        }
        // Atomic distributed claim across PM2 cluster workers: only 1 worker can advance nextScheduledTime
        const nextRun = computeNextISTRun(
          candidate.autoSendConfig?.scheduleTime || '09:00',
          new Date(now.getTime() + 60_000),
          candidate.autoSendConfig?.frequency || 'daily'
        );
        const claimedForm = await Form.findOneAndUpdate(
          {
            _id: candidate._id,
            'autoSendConfig.enabled': true,
            'autoSendConfig.status': 'active',
            'autoSendConfig.nextScheduledTime': { $lte: now }
          },
          { $set: { 'autoSendConfig.nextScheduledTime': nextRun } },
          { new: true }
        );
        if (!claimedForm) {
          continue; // Another PM2 worker already claimed this scheduled run
        }

        runningAutoSendForms.add(lockKey);
        try {
          console.log(`[AUTOSEND] Claimed scheduled run for ${claimedForm.title || lockKey}`);
          await processAutoSend(claimedForm);
        } catch (formErr) {
          console.error(`[AUTOSEND] Error processing form ${claimedForm.id || lockKey}:`, formErr);
        } finally {
          runningAutoSendForms.delete(lockKey);
        }
      }
    } catch (error) {
      console.error('[AUTOSEND] Error in cron job:', error);
    }
  }, { timezone: 'Asia/Kolkata' });
};

export const processAutoSend = async (form, options = {}) => {
  const { isManualRun = false } = options;
  const { autoSendConfig, id: formId, tenantId } = form;
  const {
    recipients = [],
    includePdf = false,
    includeLink = false,
    includeExcel = true,
    customSubject = '',
    customEmailBody = '',
    customMessage = '',
    dateWindow = 'yesterday',
    customStartDate = '',
    customEndDate = '',
    timestampMode = 'standard',
    formIds = [],
    scheduleTime = '09:00',
    frequency = 'daily'
  } = autoSendConfig;

  const { start, end, label: dataRangeLabel } = getWindowBoundsUTC(dateWindow, customStartDate, customEndDate);
  console.log(`[AUTOSEND] Processing form ${formId} for ${recipients.length} recipients (${dateWindow}: ${dataRangeLabel})`);

  const tenant = await Tenant.findById(tenantId);
  const tenantName = tenant ? (tenant.companyName || tenant.name) : 'Focus Engineering';

  let excelAttachment = null;
  const extraAttachments = [];
  if (includeExcel !== false) {
    let dataset = null;
    try {
      dataset = await collectFullAutoSendDataset({
        form,
        targetFormIds: formIds,
        start,
        end,
        label: dataRangeLabel,
        timestampMode,
        fetchResponsesForWindow
      });
    } catch (dsErr) {
      console.error(`[AUTOSEND] Failed to collect aligned report dataset for form ${formId}:`, dsErr);
    }

    if (dataset) {
      try {
        excelAttachment = await buildAlignedDailyReportBuffer(dataset);
      } catch (excelErr) {
        console.error(`[AUTOSEND] Failed to generate Daily Report Excel for form ${formId}:`, excelErr);
      }
      try {
        const trackerAtt = await buildAlignedDefectTrackerBuffer(dataset);
        if (trackerAtt) extraAttachments.push(trackerAtt);
      } catch (trackerErr) {
        console.error(`[AUTOSEND] Failed to generate Defect Tracker Excel for form ${formId}:`, trackerErr);
      }
      try {
        const pptAtt = await buildAlignedDefectPptBuffer(dataset);
        if (pptAtt) extraAttachments.push(pptAtt);
      } catch (pptErr) {
        console.error(`[AUTOSEND] Failed to generate Defect Track PPT for form ${formId}:`, pptErr);
      }
    }
    try {
      const attAttachment = await buildAlignedAttendanceBuffer({
        tenantId,
        start,
        end,
        label: dataRangeLabel,
        performanceUsers: dataset?.performanceUsers || []
      });
      if (attAttachment) extraAttachments.push(attAttachment);
    } catch (attErr) {
      console.error(`[AUTOSEND] Failed to generate Attendance Excel for form ${formId}:`, attErr);
    }
    if (dataset) {
      try {
        const perfAttachment = await buildAlignedPerformanceBuffer(dataset);
        if (perfAttachment) extraAttachments.push(perfAttachment);
      } catch (perfErr) {
        console.error(`[AUTOSEND] Failed to generate Performance Excel for form ${formId}:`, perfErr);
      }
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
            <p>Period: ${dataRangeLabel}</p>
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

  // Guard total attachment payload against Hostinger 25MB SMTP limit (18MB raw ~ 24MB base64 MIME)
  const MAX_RAW_ATTACH_BYTES = 18 * 1024 * 1024;
  const getAttBytes = (att) => (att?.content ? Buffer.byteLength(att.content) : 0);
  let totalRawBytes = getAttBytes(excelAttachment) + getAttBytes(pdfAttachment) + extraAttachments.reduce((s, a) => s + getAttBytes(a), 0);
  console.log(`[AUTOSEND] Prepared attachments for ${formId}: total ${(totalRawBytes / 1048576).toFixed(2)} MB (excel=${(getAttBytes(excelAttachment) / 1048576).toFixed(2)}MB, extra=${extraAttachments.length})`);
  while (totalRawBytes > MAX_RAW_ATTACH_BYTES && extraAttachments.length > 0) {
    let maxIdx = 0;
    for (let i = 1; i < extraAttachments.length; i++) {
      if (getAttBytes(extraAttachments[i]) > getAttBytes(extraAttachments[maxIdx])) maxIdx = i;
    }
    const removed = extraAttachments.splice(maxIdx, 1)[0];
    totalRawBytes -= getAttBytes(removed);
    console.warn(`[AUTOSEND] Dropped oversized attachment "${removed?.filename}" (${(getAttBytes(removed) / 1048576).toFixed(2)} MB) to stay under SMTP 25MB limit`);
  }
  const ccEmails = [...new Set(recipients.filter(r => r.type === 'email_cc' && r.value).map(r => String(r.value).trim()))];
  const primaryEmails = recipients.filter(r => r.type === 'email' && r.value);
  const effectiveMessage = customMessage?.trim()
    ? `${customMessage.trim()} (Period: ${dataRangeLabel})`
    : `Automated inspection report (${dataRangeLabel}). Please review the attached report(s).`;

  let sentCount = 0;
  let failedCount = 0;
  let ccSentWithPrimary = false;
  let primaryEmailSucceeded = false;
  let primaryEmailError = '';

  // Process primary emails first, then WhatsApp, and evaluate email_cc LAST
  // so CC status always reflects whether a primary email with CC attached succeeded.
  const orderedRecipients = [
    ...recipients.filter(r => r.type === 'email'),
    ...recipients.filter(r => r.type !== 'email' && r.type !== 'email_cc'),
    ...recipients.filter(r => r.type === 'email_cc')
  ];

  for (const recipient of orderedRecipients) {
    try {
      if (recipient.type === 'email') {
        const ccToAttach = !ccSentWithPrimary ? ccEmails : [];
        const sendRes = await mailService.sendAnalyticsInvite(
          recipient.value,
          form.title,
          inviteLink,
          null, // otp
          tenantName,
          effectiveMessage,
          false, // isOTPRequest
          pdfAttachment,
          includeLink,
          ccToAttach,
          excelAttachment,
          extraAttachments,
          customSubject,
          dataRangeLabel,
          customEmailBody
        );
        if (sendRes && sendRes.success === false) {
          throw new Error(sendRes.error || 'Email delivery failed');
        }
        ccSentWithPrimary = true;
        primaryEmailSucceeded = true;
        sentCount++;
      } else if (recipient.type === 'whatsapp') {
        const waRes = await whatsappService.sendAnalyticsInvite(
          recipient.value,
          form.title,
          inviteLink,
          null, // otp
          tenantName,
          recipient.value, // email placeholder
          `Automated analytics report (${dataRangeLabel}).`,
          false, // isOTPRequest
          includeLink
        );
        if (waRes && waRes.success === false) {
          throw new Error(waRes.error || 'WhatsApp delivery failed');
        }
        sentCount++;
      } else if (recipient.type === 'email_cc') {
        if (primaryEmails.length === 0) {
          throw new Error('Cannot send CC without a primary email recipient (To)');
        }
        if (!primaryEmailSucceeded) {
          throw new Error(primaryEmailError || 'Primary email delivery did not succeed');
        }
        sentCount++;
      }
      await AutoSendHistory.create({
        formId,
        formTitle: form.title || 'Untitled Form',
        tenantId,
        type: recipient.type,
        recipient: recipient.value,
        reportWindow: dateWindow,
        dataRangeLabel,
        status: 'success',
        details: { includePdf, includeLink }
      });
    } catch (error) {
      failedCount++;
      if (recipient.type === 'email' && !primaryEmailError) {
        primaryEmailError = error.message;
      }
      console.error(`[AUTOSEND] Failed to send to ${recipient.value}:`, error);
      await AutoSendHistory.create({
        formId,
        formTitle: form.title || 'Untitled Form',
        tenantId,
        type: recipient.type,
        recipient: recipient.value,
        reportWindow: dateWindow,
        dataRangeLabel,
        status: 'failed',
        errorMessage: error.message,
        details: {
          includePdf,
          includeLink,
          error: error.message
        }
      });
    }
  }

  // Always advance nextScheduledTime after scheduled run so failed email doesn't loop every minute;
  // for manual "Send Now" runs, preserve future scheduled time if still ahead.
  if (sentCount > 0) {
    form.autoSendConfig.lastSent = new Date();
  }
  const existingNext = form.autoSendConfig.nextScheduledTime ? new Date(form.autoSendConfig.nextScheduledTime) : null;
  if (!isManualRun || !existingNext || existingNext.getTime() <= Date.now()) {
    form.autoSendConfig.nextScheduledTime = computeNextISTRun(scheduleTime, new Date(Date.now() + 60_000), frequency);
  }
  await form.save();

  const attachmentsCount = (excelAttachment ? 1 : 0) + extraAttachments.length + (pdfAttachment ? 1 : 0);
  return {
    success: sentCount > 0 && failedCount === 0,
    sentCount,
    failedCount,
    attachmentsCount,
    label: dataRangeLabel
  };
};
