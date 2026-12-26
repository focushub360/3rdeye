// services/autoSendReports.js
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import ExcelJS from 'exceljs';
import PptxGenJS from 'pptxgenjs';
import sharp from 'sharp';
import Form from '../models/Form.js';
import Response from '../models/Response.js';
import Attendance from '../models/Attendance.js';
import User from '../models/User.js';
import '../models/Tenant.js';
import '../models/Shift.js';
import {
  renderDonutChartPng,
  renderDayTrendChartPng,
  renderParetoChartPng,
  renderUnitEfficiencyChartPng,
  renderInspectorEfficiencyChartPng
} from './autoSendCharts.js';

const IST_OFFSET_MS = 330 * 60 * 1000;
const __dir = path.dirname(fileURLToPath(import.meta.url));

const DEFECT_ANSWER_TOKENS = new Set([
  'rework', 'reworked', 'rework 1', 'rework 2', 'rework1', 'rework2',
  'not ok', 'not_ok', 'notok', 'nok', 'ng', 'fail', 'failed', 'defect'
]);

const sanitizeSheetName = (name, used, suffix = '') => {
  const raw = `${String(name || 'Sheet').replace(/[\\/?*[\]:]/g, '-').trim()}${suffix ? ` ${suffix}` : ''}`;
  const clean = (raw || 'Sheet').slice(0, 31);
  let candidate = clean;
  let idx = 2;
  while (used.has(candidate.toLowerCase())) {
    const s = ` ${idx++}`;
    candidate = clean.slice(0, 31 - s.length) + s;
  }
  used.add(candidate.toLowerCase());
  return candidate;
};

const THIN_BLACK = {
  top: { style: 'thin', color: { argb: 'FF000000' } },
  bottom: { style: 'thin', color: { argb: 'FF000000' } },
  left: { style: 'thin', color: { argb: 'FF000000' } },
  right: { style: 'thin', color: { argb: 'FF000000' } }
};

const styleCell = (cell, opts = {}) => {
  cell.font = {
    name: opts.fontName || 'Arial',
    size: opts.size || 10,
    bold: Boolean(opts.bold),
    color: { argb: opts.color || 'FF000000' }
  };
  if (opts.bg) {
    cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: opts.bg } };
  }
  cell.alignment = {
    horizontal: opts.align || 'center',
    vertical: 'center',
    wrapText: opts.wrapText !== undefined ? Boolean(opts.wrapText) : true
  };
  if (opts.border !== false) {
    cell.border = opts.border || THIN_BLACK;
  }
};

const extractPhotoFromVal = (v) => {
  if (!v) return null;
  if (typeof v === 'string') {
    const s = v.trim();
    if (/^https?:\/\//i.test(s) || s.startsWith('data:image/')) return s;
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
    return (
      extractPhotoFromVal(v.photoUrl) ||
      extractPhotoFromVal(v.imageUrl) ||
      extractPhotoFromVal(v.evidenceUrl) ||
      extractPhotoFromVal(v.inspectionFileUrl) ||
      extractPhotoFromVal(v.s3Url) ||
      extractPhotoFromVal(v.fileUrl) ||
      extractPhotoFromVal(v.photo) ||
      extractPhotoFromVal(v.photos) ||
      extractPhotoFromVal(v.image) ||
      extractPhotoFromVal(v.images) ||
      null
    );
  }
  return null;
};

const fetchThumbnailBase64 = async (url) => {
  try {
    if (!url) return null;
    if (url.startsWith('data:image/')) {
      const b64 = url.split(',')[1];
      if (!b64) return null;
      const buf = Buffer.from(b64, 'base64');
      const resized = await sharp(buf).resize(200, 140, { fit: 'inside', withoutEnlargement: true }).jpeg({ quality: 65 }).toBuffer();
      return { base64: resized.toString('base64'), extension: 'jpeg' };
    }
    const fetchUrl = /^https?:\/\/res\.cloudinary\.com\/.+\/image\/upload\//i.test(url) && !url.includes('/upload/w_')
      ? url.replace('/image/upload/', '/image/upload/w_240,h_180,c_limit,q_60,f_jpg/')
      : url;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 2500);
    let resp;
    try {
      resp = await fetch(fetchUrl, { signal: controller.signal });
    } finally {
      clearTimeout(timer);
    }
    if (!resp || !resp.ok) return null;
    const rawBuf = Buffer.from(await resp.arrayBuffer());
    const resized = await sharp(rawBuf).resize(200, 140, { fit: 'inside', withoutEnlargement: true }).jpeg({ quality: 65 }).toBuffer();
    if (resized.length > 220 * 1024) return null;
    return { base64: resized.toString('base64'), extension: 'jpeg' };
  } catch {
    return null;
  }
};

const deriveIstShiftNum = (utcDate, userShift) => {
  if (userShift && userShift !== 'None' && userShift !== '-' && userShift !== 'No shift') {
    const clean = String(userShift).replace(/^Shift\s*/i, '').trim().toUpperCase();
    if (clean === 'A' || clean === '1') return '1';
    if (clean === 'B' || clean === '2') return '2';
    if (clean === 'C' || clean === '3') return '3';
    if (clean) return clean;
  }
  if (!utcDate) return 'General';
  const dt = new Date(utcDate);
  if (Number.isNaN(dt.getTime())) return 'General';
  const ist = new Date(dt.getTime() + IST_OFFSET_MS);
  const h = ist.getUTCHours();
  if (h >= 6 && h < 14) return '1';
  if (h >= 14 && h < 22) return '2';
  return '3';
};

const shiftNumToLetter = (sh) => (sh === '1' ? 'A' : sh === '2' ? 'B' : sh === '3' ? 'C' : 'A');

const classifyResponseOutcome = (r) => {
  const st = String(r?.status || '').trim().toLowerCase();
  if (st === 'rejected') return 'rejected';
  if (st === 'rework accepted' || st === 'rework completed') return 'reworkCompleted';
  if (st === 'direct ok') return 'directOk';

  const ansObj = r?.answers instanceof Map ? Object.fromEntries(r.answers) : (r?.answers || {});
  let hasRewToken = false;
  let hasRejToken = false;
  for (const [k, v] of Object.entries(ansObj)) {
    if (!v || k === 'chassis_number' || k === 'chassis') continue;
    const isObj = typeof v === 'object';
    const token = isObj && v.status
      ? String(v.status).trim().toLowerCase()
      : (typeof v === 'string' ? v.trim().toLowerCase() : '');
    if (token === 'rejected' || (isObj && token === 'reject')) hasRejToken = true;
    else if (DEFECT_ANSWER_TOKENS.has(token) || token.includes('re-rework') || (isObj && token === 'no')) hasRewToken = true;
    else if (isObj && Array.isArray(v.defects) && v.defects.length > 0) hasRewToken = true;
  }

  if (st === 'accepted') return hasRewToken ? 'reworkCompleted' : 'directOk';
  if (r?.hasDefectInAnswers === true || (st.includes('rework') && !st.includes('accepted') && !st.includes('completed'))) {
    return 'reworkPending';
  }
  if (hasRejToken) return 'rejected';
  if (hasRewToken) return 'reworkPending';
  return 'directOk';
};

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

export const buildAutoSendFormQuery = (form, targetFormIds) => {
  const hasExplicitIds = Array.isArray(targetFormIds) && targetFormIds.length > 0;
  if (hasExplicitIds) {
    return {
      $or: [
        { id: { $in: targetFormIds } },
        { _id: { $in: targetFormIds.filter((x) => /^[0-9a-fA-F]{24}$/.test(String(x))) } }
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

export const collectFullAutoSendDataset = async ({
  form,
  targetFormIds,
  start,
  end,
  label,
  timestampMode = 'standard',
  fetchResponsesForWindow
}) => {
  const formQuery = buildAutoSendFormQuery(form, targetFormIds);
  const forms = await Form.find(formQuery)
    .select('id _id title tenantId sharedWithTenants isChildForm sections followUpQuestions')
    .populate('tenantId', 'name companyName')
    .populate('sharedWithTenants', 'name companyName')
    .lean();

  const titleCounts = new Map();
  for (const fm of forms) {
    const k = String(fm.title || '').trim().toLowerCase();
    titleCounts.set(k, (titleCounts.get(k) || 0) + 1);
  }
  const formatTitle = (fm) => {
    const base = String(fm.title || '').trim();
    const tenant = String(fm.tenantId?.companyName || fm.tenantId?.name || '').trim();
    const isDup = (titleCounts.get(base.toLowerCase()) || 0) > 1;
    const isChild = Boolean(fm.isChildForm);
    if (!tenant || (!isDup && !isChild)) return base;
    const lowTitle = base.toLowerCase();
    const lowTenant = tenant.toLowerCase();
    if (lowTitle.includes(`(${lowTenant})`) || lowTitle.endsWith(` ${lowTenant}`) || lowTitle === lowTenant) return base;
    return `${base} (${tenant})`;
  };

  const formResults = [];
  const overallUsersMap = new Map();
  const overallDayContribMap = new Map();
  const dashboardSummary = {
    totalChecked: 0,
    totalAccepted: 0,
    directOkCount: 0,
    reworkAcceptedCount: 0,
    totalRework1: 0,
    rejectedCount: 0,
    totalDefects: 0,
    totalDispatched: 0,
    pendingDispatch: 0,
    totalBiwReviewed: 0,
    biwAcceptCount: 0,
    biwDefectCount: 0,
    tvsReviewedCount: 0,
    tvsAcceptCount: 0,
    tvsReworkCount: 0,
    tvsRejectCount: 0,
    pendingTvsReview: 0,
    exemplaryCount: 0
  };

  for (const f of forms) {
    const fTitle = formatTitle(f);
    const ownerTenantName = f.tenantId?.companyName || f.tenantId?.name || 'TVS / Plant';
    const assignedTenantNames = Array.isArray(f.sharedWithTenants)
      ? f.sharedWithTenants.map((t) => t?.companyName || t?.name).filter(Boolean)
      : [];

    const qMap = {};
    const addQs = (qs) => {
      if (!Array.isArray(qs)) return;
      for (const q of qs) {
        if (q?.id) qMap[q.id] = q.title || q.text || q.id;
        if (Array.isArray(q?.followUpQuestions)) addQs(q.followUpQuestions);
      }
    };
    (f.sections || []).forEach((s) => addQs(s.questions));
    addQs(f.followUpQuestions);

    const fIds = [f.id, f._id?.toString()].filter(Boolean);
    const resps = await fetchResponsesForWindow(
      fIds,
      start,
      end,
      timestampMode,
      'answers status hasDefectInAnswers isDispatched submittedBy createdAt shift'
    );

    const formInspectorMap = new Map();
    const dailyEffMap = new Map();
    const dailyInspMap = new Map();
    const shiftBuckets = {
      A: { inspected: 0, rework: 0, rejected: 0, inspectors: new Set() },
      B: { inspected: 0, rework: 0, rejected: 0, inspectors: new Set() },
      C: { inspected: 0, rework: 0, rejected: 0, inspectors: new Set() },
      General: { inspected: 0, rework: 0, rejected: 0, inspectors: new Set() }
    };
    const defectsByShiftMap = new Map();
    const defectMatrixMap = new Map();
    const dailyTotals = {};
    let grandTotalDefects = 0;

    let fTotal = 0, fDirectOk = 0, fRewComp = 0, fRewPend = 0, fRej = 0, fDisp = 0;
    let fBiwAcc = 0, fBiwRew = 0, fBiwRej = 0;
    let fTvsAcc = 0, fTvsRew = 0, fTvsRej = 0;

    for (const r of resps) {
      const effDate = r._effectiveAt || r.createdAt;
      const ist = new Date(new Date(effDate).getTime() + IST_OFFSET_MS);
      const dayNum = ist.getUTCDate();
      const dateStr = `${String(dayNum).padStart(2, '0')}-${String(ist.getUTCMonth() + 1).padStart(2, '0')}-${ist.getUTCFullYear()}`;
      const shiftNum = deriveIstShiftNum(effDate, r.shift);
      const shiftLetter = shiftNumToLetter(shiftNum);
      const inspName = String(r.submittedBy || 'Unknown').trim() || 'Unknown';

      const outcome = classifyResponseOutcome(r);
      const isOk = outcome === 'directOk';
      const isRC = outcome === 'reworkCompleted';
      const isRP = outcome === 'reworkPending';
      const isRej = outcome === 'rejected';
      const isDisp = Boolean(r.isDispatched);

      const biwSt = String(r.biwReview?.status || '').trim().toLowerCase();
      const isBiwAcc = biwSt === 'accepted';
      const isBiwRew = biwSt === 'rework' || biwSt === 'reworked';
      const isBiwRej = biwSt === 'rejected';

      const tvsSt = String(r.tvsReview?.reviewOption || r.tvsReview?.status || r.review?.reviewOption || r.review?.status || '').trim().toLowerCase();
      const isTvsAcc = tvsSt === 'accepted';
      const isTvsRew = tvsSt === 'rework' || tvsSt === 'reworked';
      const isTvsRej = tvsSt === 'rejected';

      fTotal++;
      if (isOk) fDirectOk++;
      else if (isRC) fRewComp++;
      else if (isRP) fRewPend++;
      else if (isRej) fRej++;
      if (isDisp) fDisp++;
      if (isBiwAcc) fBiwAcc++; else if (isBiwRew) fBiwRew++; else if (isBiwRej) fBiwRej++;
      if (isTvsAcc) fTvsAcc++; else if (isTvsRew) fTvsRew++; else if (isTvsRej) fTvsRej++;

      shiftBuckets[shiftLetter].inspected++;
      if (isRC || isRP) shiftBuckets[shiftLetter].rework++;
      if (isRej) shiftBuckets[shiftLetter].rejected++;
      shiftBuckets[shiftLetter].inspectors.add(inspName);

      // Form Inspector row (keyed by shiftNum + inspector)
      const fiKey = `${shiftNum}||${inspName}`;
      if (!formInspectorMap.has(fiKey)) {
        formInspectorMap.set(fiKey, {
          location: fTitle,
          shift: shiftNum,
          inspector: inspName,
          total: 0,
          directOk: 0,
          reworkCompleted: 0,
          reworkPending: 0,
          rejected: 0,
          dispatched: 0,
          biwAccepted: 0,
          biwReworked: 0,
          biwRejected: 0,
          tvsAccepted: 0,
          tvsReworked: 0,
          tvsRejected: 0
        });
      }
      const fi = formInspectorMap.get(fiKey);
      fi.total++;
      if (isOk) fi.directOk++; else if (isRC) fi.reworkCompleted++; else if (isRP) fi.reworkPending++; else if (isRej) fi.rejected++;
      if (isDisp) fi.dispatched++;
      if (isBiwAcc) fi.biwAccepted++; else if (isBiwRew) fi.biwReworked++; else if (isBiwRej) fi.biwRejected++;
      if (isTvsAcc) fi.tvsAccepted++; else if (isTvsRew) fi.tvsReworked++; else if (isTvsRej) fi.tvsRejected++;

      // Overall user row (for Performance Excel & Attendance Score)
      if (!overallUsersMap.has(inspName)) {
        overallUsersMap.set(inspName, {
          name: inspName,
          plantName: ownerTenantName,
          totalChecked: 0,
          directOk: 0,
          reworkAccepted: 0,
          reworkPending: 0,
          rejected: 0,
          dispatched: 0,
          biwAccepted: 0,
          biwRejected: 0,
          biwReworked: 0,
          tvsAccepted: 0,
          tvsRejected: 0,
          tvsReworked: 0
        });
      }
      const ou = overallUsersMap.get(inspName);
      ou.totalChecked++;
      if (isOk) ou.directOk++; else if (isRC) ou.reworkAccepted++; else if (isRP) ou.reworkPending++; else if (isRej) ou.rejected++;
      if (isDisp) ou.dispatched++;
      if (isBiwAcc) ou.biwAccepted++; else if (isBiwRej) ou.biwRejected++; else if (isBiwRew) ou.biwReworked++;
      if (isTvsAcc) ou.tvsAccepted++; else if (isTvsRej) ou.tvsRejected++; else if (isTvsRew) ou.tvsReworked++;

      // Day-wise BIW & TVS Contribution
      const dcKey = `${dateStr}||${fTitle}`;
      if (!overallDayContribMap.has(dcKey)) {
        overallDayContribMap.set(dcKey, {
          date: dateStr,
          formTitle: fTitle,
          biwTotal: 0,
          biwAccepted: 0,
          biwRejected: 0,
          biwReworked: 0,
          tvsTotal: 0,
          tvsAccepted: 0,
          tvsRejected: 0,
          tvsReworked: 0,
          total: 0
        });
      }
      const dc = overallDayContribMap.get(dcKey);
      dc.total++;
      if (isBiwAcc || isBiwRej || isBiwRew) dc.biwTotal++;
      if (isBiwAcc) dc.biwAccepted++; else if (isBiwRej) dc.biwRejected++; else if (isBiwRew) dc.biwReworked++;
      if (isTvsAcc || isTvsRej || isTvsRew) dc.tvsTotal++;
      if (isTvsAcc) dc.tvsAccepted++; else if (isTvsRej) dc.tvsRejected++; else if (isTvsRew) dc.tvsReworked++;

      // Daily efficiency
      if (!dailyEffMap.has(dateStr)) {
        dailyEffMap.set(dateStr, {
          date: dateStr,
          total: 0,
          directOk: 0,
          reworkCompleted: 0,
          reworkPending: 0,
          rejected: 0,
          dispatched: 0,
          biwDirectOk: 0,
          tvsBiwDirectOk: 0,
          tvsBiwRework: 0,
          tvsBiwRejected: 0
        });
      }
      const de = dailyEffMap.get(dateStr);
      de.total++;
      if (isOk) de.directOk++;
      else if (isRC) de.reworkCompleted++;
      else if (isRP) de.reworkPending++;
      else if (isRej) de.rejected++;
      if (isDisp) de.dispatched++;
      if (isBiwAcc) de.biwDirectOk++;
      if (isTvsAcc) de.tvsBiwDirectOk++;
      else if (isTvsRew) de.tvsBiwRework++;
      else if (isTvsRej) de.tvsBiwRejected++;

      // Daily Inspector Performance
      const diKey = `${dateStr}||${inspName}`;
      if (!dailyInspMap.has(diKey)) {
        dailyInspMap.set(diKey, {
          date: dateStr,
          shift: shiftNum,
          inspector: inspName,
          total: 0,
          directOk: 0,
          reworkCompleted: 0,
          reworkPending: 0,
          rejected: 0,
          dispatched: 0
        });
      }
      const di = dailyInspMap.get(diKey);
      di.total++;
      if (isOk) di.directOk++;
      else if (isRC) di.reworkCompleted++;
      else if (isRP) di.reworkPending++;
      else if (isRej) di.rejected++;
      if (isDisp) di.dispatched++;

      // Answer-level defects (strictly current template questions via qMap)
      const ansObj = r.answers instanceof Map ? Object.fromEntries(r.answers) : (r.answers || {});
      let fallbackPhoto = null;
      for (const [, v] of Object.entries(ansObj)) {
        const p = extractPhotoFromVal(v);
        if (p) { fallbackPhoto = p; break; }
      }
      for (const [k, v] of Object.entries(ansObj)) {
        if (!v || k === 'chassis_number' || k === 'chassis' || !qMap[k]) continue;
        const token = typeof v === 'object' && v.status ? String(v.status).trim().toLowerCase() : typeof v === 'string' ? v.trim().toLowerCase() : '';
        if (!DEFECT_ANSWER_TOKENS.has(token)) continue;
        const dName = qMap[k];
        const dPhoto = extractPhotoFromVal(v) || fallbackPhoto || null;

        const dShiftKey = `${dName}||${shiftLetter}`;
        if (!defectsByShiftMap.has(dShiftKey)) {
          defectsByShiftMap.set(dShiftKey, { desc: dName, shift: shiftLetter, count: 0, photoUrl: null });
        }
        const dsEntry = defectsByShiftMap.get(dShiftKey);
        dsEntry.count++;
        if (!dsEntry.photoUrl && dPhoto) dsEntry.photoUrl = dPhoto;

        if (!defectMatrixMap.has(dName)) {
          defectMatrixMap.set(dName, { name: dName, byDay: {}, total: 0, qty: 0, photoUrl: null });
        }
        const dm = defectMatrixMap.get(dName);
        dm.byDay[dayNum] = (dm.byDay[dayNum] || 0) + 1;
        dm.total++;
        dm.qty++;
        if (!dm.photoUrl && dPhoto) dm.photoUrl = dPhoto;

        dailyTotals[dayNum] = (dailyTotals[dayNum] || 0) + 1;
        grandTotalDefects++;
      }
    }

    dashboardSummary.totalChecked += fTotal;
    dashboardSummary.directOkCount += fDirectOk;
    dashboardSummary.reworkAcceptedCount += fRewComp;
    dashboardSummary.totalAccepted += (fDirectOk + fRewComp);
    dashboardSummary.totalRework1 += fRewPend;
    dashboardSummary.rejectedCount += fRej;
    dashboardSummary.totalDefects += (fRewComp + fRewPend + fRej);
    dashboardSummary.totalDispatched += fDisp;
    dashboardSummary.pendingDispatch += Math.max(0, (fDirectOk + fRewComp) - fDisp);
    dashboardSummary.biwAcceptCount += fBiwAcc;
    dashboardSummary.biwDefectCount += (fBiwRew + fBiwRej);
    dashboardSummary.totalBiwReviewed += (fBiwAcc + fBiwRew + fBiwRej);
    dashboardSummary.tvsAcceptCount += fTvsAcc;
    dashboardSummary.tvsReworkCount += fTvsRew;
    dashboardSummary.tvsRejectCount += fTvsRej;
    dashboardSummary.tvsReviewedCount += (fTvsAcc + fTvsRew + fTvsRej);
    dashboardSummary.pendingTvsReview += Math.max(0, fDisp - (fTvsAcc + fTvsRew + fTvsRej));

    const sortByDmy = (a, b) => {
      const [da, ma, ya] = String(a.date || '').split('-').map(Number);
      const [db, mb, yb] = String(b.date || '').split('-').map(Number);
      return Date.UTC(ya || 0, (ma || 1) - 1, da || 1) - Date.UTC(yb || 0, (mb || 1) - 1, db || 1);
    };

    const defectsSorted = Array.from(defectMatrixMap.values()).sort((a, b) => b.total - a.total);
    const formInspectorRows = Array.from(formInspectorMap.values()).sort((a, b) => b.total - a.total);

    formResults.push({
      id: f.id || f._id?.toString(),
      _id: f._id?.toString(),
      title: fTitle,
      ownerTenantName,
      assignedTenantNames,
      totalChecked: fTotal,
      directOkCount: fDirectOk,
      reworkAcceptedCount: fRewComp,
      rework1Count: fRewPend,
      rejectedCount: fRej,
      dispatchedCount: fDisp,
      biwAcceptCount: fBiwAcc,
      biwDefectCount: fBiwRew + fBiwRej,
      tvsAcceptCount: fTvsAcc,
      tvsReworkCount: fTvsRew,
      totalInspected: fTotal,
      shiftBuckets,
      inspectorRows: formInspectorRows,
      inspectors: formInspectorRows.map((r) => ({
        name: r.inspector,
        total: r.total,
        directOk: r.directOk,
        rework: r.reworkCompleted + r.reworkPending,
        rejected: r.rejected,
        dispatched: r.dispatched,
        biwAccepted: r.biwAccepted,
        biwReworked: r.biwReworked,
        tvsAccepted: r.tvsAccepted,
        tvsReworked: r.tvsReworked
      })),
      defectsByShift: Array.from(defectsByShiftMap.values()).sort((a, b) => b.count - a.count),
      defects: defectsSorted,
      topDefects: defectsSorted.slice(0, 10),
      dailyTotals,
      grandTotal: grandTotalDefects,
      dailyEfficiency: Array.from(dailyEffMap.values()).sort(sortByDmy),
      dailyInspectorPerformance: Array.from(dailyInspMap.values()).sort(sortByDmy),
      dailyInspectorRows: Array.from(dailyInspMap.values()).sort(sortByDmy)
    });
  }

  const getOrderRank = (title) => {
    const idx = PPT_SLIDE_ORDER.findIndex((rx) => rx.test(String(title || '').trim()));
    return idx === -1 ? PPT_SLIDE_ORDER.length : idx;
  };
  formResults.sort((a, b) => {
    const diff = getOrderRank(a.title) - getOrderRank(b.title);
    return diff !== 0 ? diff : String(a.title || '').localeCompare(String(b.title || ''));
  });

  dashboardSummary.overallAcceptRate = dashboardSummary.totalChecked > 0
    ? Number(((dashboardSummary.totalAccepted / dashboardSummary.totalChecked) * 100).toFixed(2))
    : 0;
  dashboardSummary.overallDefectRate = dashboardSummary.totalChecked > 0
    ? Number(((dashboardSummary.totalDefects / dashboardSummary.totalChecked) * 100).toFixed(2))
    : 0;

  const performanceUsers = Array.from(overallUsersMap.values())
    .map((u) => {
      const score = u.totalChecked > 0 ? Math.round(((u.directOk + u.reworkAccepted) / u.totalChecked) * 100) : 0;
      const category = score >= 90 ? 'Exemplary' : score >= 75 ? 'Good' : 'Needs Improvement';
      return { ...u, performanceScore: score, category };
    })
    .sort((a, b) => b.totalChecked - a.totalChecked);
  dashboardSummary.exemplaryCount = performanceUsers.filter((u) => u.performanceScore >= 90).length;

  const dayEntries = Array.from(overallDayContribMap.values()).sort((a, b) => {
    const [da, ma, ya] = String(a.date || '').split('-').map(Number);
    const [db, mb, yb] = String(b.date || '').split('-').map(Number);
    return Date.UTC(ya || 0, (ma || 1) - 1, da || 1) - Date.UTC(yb || 0, (mb || 1) - 1, db || 1);
  });

  return { label, forms: formResults, dashboardSummary, performanceUsers, dayEntries };
};

// =========================================================================
// 1. DAILY REPORT (.xlsx) — Exact match to dailyReportExcel.ts
// =========================================================================
export const buildAlignedDailyReportBuffer = async (dataset) => {
  const { label, forms } = dataset;
  const wb = new ExcelJS.Workbook();
  wb.creator = 'Focus 3rd Eye';
  wb.created = new Date();
  const usedSheetNames = new Set(['summary']);

  // SHEET 1: Summary
  const wsSum = wb.addWorksheet('Summary');
  wsSum.columns = [
    { width: 24 }, { width: 10 }, { width: 22 }, { width: 15 },
    { width: 13 }, { width: 12 }, { width: 18 }, { width: 16 },
    { width: 12 }, { width: 13 }, { width: 14 }, { width: 14 },
    { width: 14 }, { width: 14 }, { width: 14 }, { width: 14 }
  ];

  const formNamesLabel = forms.map((f) => f.title).filter(Boolean).join(', ') || 'All Forms';
  const ownerTenantsLabel = Array.from(new Set(forms.map((f) => f.ownerTenantName).filter(Boolean))).join(', ') || 'TVS / Plant';
  const assignedTenantsLabel = Array.from(new Set(forms.flatMap((f) => f.assignedTenantNames || []).filter(Boolean))).join(', ') || 'All Assigned';

  wsSum.addRow([`Form: ${formNamesLabel}`, '', '', '', `Owner Tenant: ${ownerTenantsLabel}`, '', '', '', `Assigned Tenant(s): ${assignedTenantsLabel}`, '', '', '', '', '', '', '']);
  wsSum.mergeCells('A1:D1');
  wsSum.mergeCells('E1:H1');
  wsSum.mergeCells('I1:P1');
  wsSum.getRow(1).eachCell((c) => styleCell(c, { bold: true, align: 'left', border: false }));

  wsSum.addRow(['Summary', '', '', '', '', '', '', '', '', '', '', '', `Date: ${label}`, '', '', '']);
  wsSum.mergeCells('A2:L2');
  wsSum.mergeCells('M2:P2');
  for (let c = 1; c <= 16; c++) styleCell(wsSum.getRow(2).getCell(c), { bold: true, size: 11, bg: 'FFFFFF00' });
  wsSum.getRow(2).height = 22;

  const hdrTitles = [
    'Location', 'Shifts', 'QC Inspector', 'Total Inspection', 'Direct Ok', 'Rework',
    'Rework QC Completed', 'Rework QC Pending', 'Rejected', 'Dispatched',
    'BIW Accepted', 'BIW Reworked', 'BIW Rejected', 'TVS Accepted', 'TVS Reworked', 'TVS Rejected'
  ];
  const hdrRow = wsSum.addRow(hdrTitles);
  for (let c = 1; c <= 16; c++) styleCell(hdrRow.getCell(c), { bold: true, bg: 'FFFCE4D6' });

  const totals = {
    total: 0, directOk: 0, rework: 0, reworkCompleted: 0, reworkPending: 0,
    rejected: 0, dispatched: 0, biwAcc: 0, biwRew: 0, biwRej: 0, tvsAcc: 0, tvsRew: 0, tvsRej: 0
  };

  for (const f of forms) {
    const rows = (f.inspectorRows && f.inspectorRows.length > 0)
      ? f.inspectorRows
      : [{
          location: f.title,
          shift: 'General',
          inspector: '0 Inspectors',
          total: 0, directOk: 0, reworkCompleted: 0, reworkPending: 0, rejected: 0,
          dispatched: 0, biwAccepted: 0, biwReworked: 0, biwRejected: 0,
          tvsAccepted: 0, tvsReworked: 0, tvsRejected: 0
        }];
    const startIdx = wsSum.rowCount + 1;
    for (const r of rows) {
      const totRew = (r.reworkCompleted || 0) + (r.reworkPending || 0);
      totals.total += r.total; totals.directOk += r.directOk; totals.rework += totRew;
      totals.reworkCompleted += r.reworkCompleted; totals.reworkPending += r.reworkPending;
      totals.rejected += r.rejected; totals.dispatched += r.dispatched;
      totals.biwAcc += r.biwAccepted; totals.biwRew += r.biwReworked; totals.biwRej += r.biwRejected;
      totals.tvsAcc += r.tvsAccepted; totals.tvsRew += r.tvsReworked; totals.tvsRej += r.tvsRejected;

      const added = wsSum.addRow([
        r.location, r.shift, r.inspector, r.total, r.directOk, totRew,
        r.reworkCompleted, r.reworkPending, r.rejected, r.dispatched,
        r.biwAccepted, r.biwReworked, r.biwRejected, r.tvsAccepted, r.tvsReworked, r.tvsRejected
      ]);
      for (let c = 1; c <= 16; c++) styleCell(added.getCell(c), {});
    }
    const endIdx = wsSum.rowCount;
    if (endIdx > startIdx) {
      wsSum.mergeCells(startIdx, 1, endIdx, 1);
    }
  }

  const totRow = wsSum.addRow([
    'TOTAL', '', '', totals.total, totals.directOk, totals.rework,
    totals.reworkCompleted, totals.reworkPending, totals.rejected, totals.dispatched,
    totals.biwAcc, totals.biwRew, totals.biwRej, totals.tvsAcc, totals.tvsRew, totals.tvsRej
  ]);
  const totRowNum = wsSum.rowCount;
  wsSum.mergeCells(totRowNum, 1, totRowNum, 3);
  for (let c = 1; c <= 16; c++) styleCell(totRow.getCell(c), { bold: true, bg: 'FFFCE4D6' });

  // SHEETS 2+: Per-Form Sheets (Shift A/B/C + Defect Details & Embedded Photos)
  const photoFetchCache = new Map();
  let embeddedPhotoCount = 0;
  const MAX_EMBEDDED_PHOTOS = 40;

  for (const f of forms) {
    const sName = sanitizeSheetName(f.title, usedSheetNames);
    const ws = wb.addWorksheet(sName);
    ws.columns = [
      { width: 34 }, { width: 28 }, { width: 14 }, { width: 12 }, { width: 24 }, { width: 28 }
    ];

    ws.addRow([`Part name: ${f.title}`, '', '', '', '', '']);
    ws.mergeCells('A1:F1');
    for (let c = 1; c <= 6; c++) styleCell(ws.getRow(1).getCell(c), { bold: true, size: 12, align: 'left', bg: 'FFC6EFCE' });

    ws.addRow([`Part number: ${f.id || f._id || ''}`, '', '', '', '', '']);
    ws.mergeCells('A2:F2');
    for (let c = 1; c <= 6; c++) styleCell(ws.getRow(2).getCell(c), { bold: true, size: 12, align: 'left', bg: 'FFC6EFCE' });

    const r3 = ws.addRow(['Location:', f.title, '', '', 'Date:', label]);
    styleCell(r3.getCell(1), { bold: true }); styleCell(r3.getCell(2), { bold: true });
    styleCell(r3.getCell(5), { bold: true }); styleCell(r3.getCell(6), { bold: true });

    const fAssigned = (f.assignedTenantNames || []).join(', ') || 'All Assigned';
    const r4 = ws.addRow(['Owner Tenant:', f.ownerTenantName || 'TVS / Plant', '', '', 'Assigned Tenant(s):', fAssigned]);
    styleCell(r4.getCell(1), { bold: true }); styleCell(r4.getCell(2), {});
    styleCell(r4.getCell(5), { bold: true }); styleCell(r4.getCell(6), {});

    const r5 = ws.addRow(['', 'Shift A', 'Shift B', 'Shift C', 'General / Total', 'Inspectors']);
    for (let c = 2; c <= 6; c++) styleCell(r5.getCell(c), { bold: true });

    const allInsp = Array.from(new Set([
      ...f.shiftBuckets.A.inspectors,
      ...f.shiftBuckets.B.inspectors,
      ...f.shiftBuckets.C.inspectors,
      ...f.shiftBuckets.General.inspectors
    ])).join(', ') || '-';
    const totalRew = f.reworkAcceptedCount + f.rework1Count;

    const r6 = ws.addRow(['Total inspected numbers', f.shiftBuckets.A.inspected, f.shiftBuckets.B.inspected, f.shiftBuckets.C.inspected, f.totalChecked, allInsp]);
    for (let c = 1; c <= 6; c++) styleCell(r6.getCell(c), {});

    const r7 = ws.addRow(['Total Rejected & reworked numbers', f.shiftBuckets.A.rework, f.shiftBuckets.B.rework, f.shiftBuckets.C.rework, totalRew, '']);
    for (let c = 1; c <= 5; c++) styleCell(r7.getCell(c), {});

    const r8 = ws.addRow(['Total Rejected & non reworkable numbers', f.shiftBuckets.A.rejected, f.shiftBuckets.B.rejected, f.shiftBuckets.C.rejected, f.rejectedCount, '']);
    for (let c = 1; c <= 5; c++) styleCell(r8.getCell(c), {});

    ws.addRow([]);
    const bannerIdx = ws.rowCount + 1;
    ws.addRow(['Defect details summary for the shift', '', '', '', '', '']);
    ws.mergeCells(bannerIdx, 1, bannerIdx, 6);
    for (let c = 1; c <= 6; c++) styleCell(ws.getRow(bannerIdx).getCell(c), { bold: true, size: 11, bg: 'FFC6EFCE' });

    const defHdr = ws.addRow(['Sl.no', 'Defect description', 'Shift (A/B)', "No's", 'Defect photos', 'Defect category (NEW/REPEATED)']);
    for (let c = 1; c <= 6; c++) styleCell(defHdr.getCell(c), { bold: true, bg: 'FFFCE4D6' });

    const entries = f.defectsByShift || [];
    if (entries.length === 0) {
      const emptyRow = ws.addRow([1, 'No defects recorded', '-', 0, '-', '-']);
      for (let c = 1; c <= 6; c++) styleCell(emptyRow.getCell(c), {});
    } else {
      for (let idx = 0; idx < entries.length; idx++) {
        const d = entries[idx];
        const row = ws.addRow([idx + 1, d.desc, d.shift, d.count, d.photoUrl ? '' : 'No photo uploaded', d.count > 1 ? 'Repeated' : 'New']);
        const rNum = ws.rowCount;
        for (let c = 1; c <= 6; c++) styleCell(row.getCell(c), {});

        if (d.photoUrl) {
          row.getCell(5).value = { text: d.photoUrl, hyperlink: d.photoUrl };
          row.getCell(5).font = { name: 'Arial', size: 9, color: { argb: 'FF2563EB' }, underline: true };

          if (embeddedPhotoCount < MAX_EMBEDDED_PHOTOS) {
            if (!photoFetchCache.has(d.photoUrl)) {
              photoFetchCache.set(d.photoUrl, fetchThumbnailBase64(d.photoUrl));
            }
            const img = await photoFetchCache.get(d.photoUrl);
            if (img) {
              embeddedPhotoCount++;
              row.height = 68;
              const imgId = wb.addImage({ base64: img.base64, extension: img.extension });
              ws.addImage(imgId, {
                tl: { col: 4.08, row: rNum - 0.92 },
                ext: { width: 135, height: 80 }
              });
            }
          }
        }
      }
    }
  }

  const buf = Buffer.from(await wb.xlsx.writeBuffer());
  return {
    filename: `Daily_Report_${label.replace(/\s+/g, '_')}.xlsx`,
    content: buf,
    contentType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
  };
};

// =========================================================================
// 2. DEFECT TRACKER (.xlsx) — Dashboard + <Form> Summary + <Tenant> Data
//    (Legacy Day 1–31 count sheets intentionally omitted)
// =========================================================================
export const buildAlignedDefectTrackerBuffer = async (dataset) => {
  const { label, forms, dashboardSummary: ds } = dataset;
  const wb = new ExcelJS.Workbook();
  wb.creator = 'Focus 3rd Eye';
  wb.created = new Date();
  const usedNames = new Set(['dashboard']);

  // SHEET 1: Dashboard
  const wsDash = wb.addWorksheet('Dashboard');
  wsDash.columns = [
    { width: 28 }, { width: 14 }, { width: 14 }, { width: 4 },
    { width: 24 }, { width: 14 }, { width: 14 }, { width: 14 },
    { width: 14 }, { width: 14 }, { width: 14 }
  ];

  wsDash.mergeCells('A1:G1');
  wsDash.getCell('A1').value = 'Quality & Performance Dashboard — Summary';
  wsDash.mergeCells('H1:K1');
  wsDash.getCell('H1').value = `Period: ${label}`;
  for (let c = 1; c <= 11; c++) styleCell(wsDash.getRow(1).getCell(c), { bold: true, size: 12, bg: 'FFFFFF00' });
  wsDash.getRow(1).height = 24;

  wsDash.getCell('A3').value = 'Inspection KPIs';
  wsDash.getCell('B3').value = 'Count';
  wsDash.getCell('C3').value = 'Rate / Share';
  wsDash.getCell('E3').value = 'Review & Dispatch KPIs';
  wsDash.getCell('F3').value = 'Count';
  wsDash.getCell('G3').value = 'Rate / Share';
  [1, 2, 3, 5, 6, 7].forEach((c) => styleCell(wsDash.getRow(3).getCell(c), { bold: true, bg: 'FFFCE4D6' }));

  const totChk = ds.totalChecked || 0;
  const pct = (v) => (totChk > 0 ? `${((v / totChk) * 100).toFixed(1)}%` : '0%');
  const kpiPairs = [
    ['Total Checked', totChk, '100%', 'Dispatched', ds.totalDispatched, pct(ds.totalDispatched)],
    ['Total Accepted', ds.totalAccepted, `${ds.overallAcceptRate}%`, 'Pending Dispatch', ds.pendingDispatch, pct(ds.pendingDispatch)],
    ['Direct Ok', ds.directOkCount, pct(ds.directOkCount), 'Total BIW Review', ds.totalBiwReviewed, pct(ds.totalBiwReviewed)],
    ['Rework Accepted', ds.reworkAcceptedCount, pct(ds.reworkAcceptedCount), 'BIW Accepted', ds.biwAcceptCount, pct(ds.biwAcceptCount)],
    ['Rework (Active)', ds.totalRework1, pct(ds.totalRework1), 'BIW Defects / Rework', ds.biwDefectCount, pct(ds.biwDefectCount)],
    ['Rejected', ds.rejectedCount, pct(ds.rejectedCount), 'Total TVS Review', ds.tvsReviewedCount, pct(ds.tvsReviewedCount)],
    ['Total Defects', ds.totalDefects, `${ds.overallDefectRate}%`, 'TVS Accepted', ds.tvsAcceptCount, pct(ds.tvsAcceptCount)],
    ['Exemplary Staff', ds.exemplaryCount, '-', 'TVS Defects / Rework', ds.tvsReworkCount + ds.tvsRejectCount, pct(ds.tvsReworkCount + ds.tvsRejectCount)],
    ['', '', '', 'Pending TVS Review', ds.pendingTvsReview, pct(ds.pendingTvsReview)]
  ];
  kpiPairs.forEach(([l1, v1, p1, l2, v2, p2], idx) => {
    const row = wsDash.getRow(4 + idx);
    if (l1) {
      row.getCell(1).value = l1; row.getCell(2).value = v1; row.getCell(3).value = p1;
      styleCell(row.getCell(1), { align: 'left' }); styleCell(row.getCell(2), { bold: true }); styleCell(row.getCell(3), {});
    }
    row.getCell(5).value = l2; row.getCell(6).value = v2; row.getCell(7).value = p2;
    styleCell(row.getCell(5), { align: 'left' }); styleCell(row.getCell(6), { bold: true }); styleCell(row.getCell(7), {});
  });

  const fHdrRow = 14;
  ['Form Name', 'Total Checked', 'Direct Ok', 'Rework Accepted', 'Rework', 'Rejected', 'Dispatched', 'BIW Accepted', 'BIW Defects', 'TVS Accepted', 'TVS Rework'].forEach((h, i) => {
    const c = wsDash.getRow(fHdrRow).getCell(i + 1);
    c.value = h;
    styleCell(c, { bold: true, bg: 'FFFFFF00' });
  });
  forms.forEach((f, idx) => {
    const row = wsDash.getRow(fHdrRow + 1 + idx);
    [
      f.title, f.totalChecked, f.directOkCount, f.reworkAcceptedCount, f.rework1Count,
      f.rejectedCount, f.dispatchedCount, f.biwAcceptCount, f.biwDefectCount, f.tvsAcceptCount, f.tvsReworkCount
    ].forEach((v, i) => {
      row.getCell(i + 1).value = v;
      styleCell(row.getCell(i + 1), { align: i === 0 ? 'left' : 'center' });
    });
  });

  const chartStartRow = fHdrRow + forms.length + 2;
  const donutB64 = await renderDonutChartPng({
    title: 'Overall Inspection Trend',
    directOk: ds.directOkCount,
    reworkAccepted: ds.reworkAcceptedCount,
    rework: ds.totalRework1,
    rejected: ds.rejectedCount
  });
  if (donutB64) {
    const imgId = wb.addImage({ base64: donutB64, extension: 'png' });
    wsDash.addImage(imgId, { tl: { col: 0, row: chartStartRow }, ext: { width: 480, height: 260 } });
  }

  const allTopMap = new Map();
  forms.forEach((f) => (f.topDefects || []).forEach((t) => allTopMap.set(t.name, (allTopMap.get(t.name) || 0) + t.qty)));
  const overallTop = Array.from(allTopMap.entries()).map(([name, qty]) => ({ name, qty })).sort((a, b) => b.qty - a.qty).slice(0, 10);
  const paretoAllB64 = await renderParetoChartPng({ title: 'Overall Top Defects', monthLabel: label, topDefects: overallTop });
  if (paretoAllB64) {
    const imgId = wb.addImage({ base64: paretoAllB64, extension: 'png' });
    wsDash.addImage(imgId, { tl: { col: 5, row: chartStartRow }, ext: { width: 540, height: 260 } });
  }

  // PER-FORM SUMMARY SHEETS (Unit Efficiency & Inspector Charts + 4 Blue Tables)
  const styleBlue = (cell) => styleCell(cell, { bold: true, color: 'FFFFFFFF', bg: 'FF1E40AF' });
  const styleGrand = (cell, align = 'center') => styleCell(cell, { bold: true, bg: 'FFDBEAFE', align });

  for (const f of forms) {
    const sumTabName = sanitizeSheetName(String(f.title || 'Form').slice(0, 22), usedNames, 'Summary');
    const wsSum = wb.addWorksheet(sumTabName);
    wsSum.columns = [
      { width: 14 }, { width: 15 }, { width: 13 }, { width: 13 }, { width: 13 }, { width: 3 },
      { width: 22 }, { width: 14 }, { width: 13 }, { width: 12 }, { width: 12 }, { width: 12 }, { width: 13 }, { width: 13 }, { width: 14 }, { width: 4 },
      { width: 14 }, { width: 22 }, { width: 14 }, { width: 12 }, { width: 16 }, { width: 15 }, { width: 11 }, { width: 12 }
    ];
    for (let r = 1; r <= 14; r++) wsSum.getRow(r).height = 18;

    const [unitPng, inspPng] = await Promise.all([
      renderUnitEfficiencyChartPng({ title: f.title, dailyEfficiency: f.dailyEfficiency }),
      renderInspectorEfficiencyChartPng({ title: f.title, inspectors: f.inspectors })
    ]);
    if (unitPng) {
      const id1 = wb.addImage({ base64: unitPng, extension: 'png' });
      wsSum.addImage(id1, { tl: { col: 0, row: 0 }, ext: { width: 580, height: 240 } });
    }
    if (inspPng) {
      const id2 = wb.addImage({ base64: inspPng, extension: 'png' });
      wsSum.addImage(id2, { tl: { col: 6, row: 0 }, ext: { width: 620, height: 240 } });
    }

    const tblStart = 16;
    wsSum.mergeCells(`A${tblStart}:E${tblStart}`);
    wsSum.getCell(`A${tblStart}`).value = `${f.title} Daily Status %`;
    for (let c = 1; c <= 5; c++) styleBlue(wsSum.getRow(tblStart).getCell(c));
    ['Date', 'Total Inspection', 'Direct Pass %', 'Rejection %', 'Dispatch %'].forEach((h, i) => {
      const c = wsSum.getRow(tblStart + 1).getCell(i + 1);
      c.value = h; styleBlue(c);
    });

    const effList = f.dailyEfficiency || [];
    let sTot = 0, sDir = 0, sRej = 0, sDisp = 0, sRC = 0, sRP = 0;
    effList.forEach((d, idx) => {
      const r = tblStart + 2 + idx;
      const row = wsSum.getRow(r);
      sTot += d.total; sDir += d.directOk; sRej += d.rejected; sDisp += d.dispatched;
      sRC += d.reworkCompleted || 0; sRP += d.reworkPending || 0;
      const dirP = d.total > 0 ? `${Math.round((d.directOk / d.total) * 100)}%` : '0%';
      const rejP = d.total > 0 ? `${Math.round((d.rejected / d.total) * 100)}%` : '0%';
      const dispP = d.total > 0 ? `${Math.round((d.dispatched / d.total) * 100)}%` : '0%';
      [d.date, d.total, dirP, rejP, dispP].forEach((v, i) => {
        row.getCell(i + 1).value = v; styleCell(row.getCell(i + 1), {});
      });
    });
    const leftGt = tblStart + 2 + effList.length;
    [
      'Grand Total', sTot,
      sTot > 0 ? `${Math.round((sDir / sTot) * 100)}%` : '0%',
      sTot > 0 ? `${Math.round((sRej / sTot) * 100)}%` : '0%',
      sTot > 0 ? `${Math.round((sDisp / sTot) * 100)}%` : '0%'
    ].forEach((v, i) => {
      const c = wsSum.getRow(leftGt).getCell(i + 1);
      c.value = v; styleGrand(c, i === 0 ? 'left' : 'center');
    });

    // Below: Daily Status (Counts + %)
    const dsStart = leftGt + 2;
    wsSum.mergeCells(`A${dsStart}:I${dsStart}`);
    wsSum.getCell(`A${dsStart}`).value = `${f.title} Daily Status`;
    for (let c = 1; c <= 9; c++) styleBlue(wsSum.getRow(dsStart).getCell(c));
    ['Date', 'Total Inspection', 'Direct Ok', 'Rework QC Completed', 'Rework QC Pending', 'Rejected', 'Dispatched', 'Direct Pass %', 'Dispatch %'].forEach((h, i) => {
      const c = wsSum.getRow(dsStart + 1).getCell(i + 1);
      c.value = h; styleBlue(c);
    });
    effList.forEach((d, idx) => {
      const r = dsStart + 2 + idx;
      const row = wsSum.getRow(r);
      const dirP = d.total > 0 ? `${Math.round((d.directOk / d.total) * 100)}%` : '0%';
      const dispP = d.total > 0 ? `${Math.round((d.dispatched / d.total) * 100)}%` : '0%';
      [d.date, d.total, d.directOk, d.reworkCompleted || 0, d.reworkPending || 0, d.rejected, d.dispatched, dirP, dispP].forEach((v, i) => {
        row.getCell(i + 1).value = v; styleCell(row.getCell(i + 1), {});
      });
    });
    const dsGt = dsStart + 2 + effList.length;
    [
      'Grand Total', sTot, sDir, sRC, sRP, sRej, sDisp,
      sTot > 0 ? `${Math.round((sDir / sTot) * 100)}%` : '0%',
      sTot > 0 ? `${Math.round((sDisp / sTot) * 100)}%` : '0%'
    ].forEach((v, i) => {
      const c = wsSum.getRow(dsGt).getCell(i + 1);
      c.value = v; styleGrand(c, i === 0 ? 'left' : 'center');
    });

    // Right Table: Inspector Performance
    wsSum.mergeCells(`G${tblStart}:O${tblStart}`);
    wsSum.getCell(`G${tblStart}`).value = `${f.title} Inspector Performance`;
    for (let c = 7; c <= 15; c++) styleBlue(wsSum.getRow(tblStart).getCell(c));
    ['QC Inspector', 'Total Inspection', 'Direct Ok', 'Rework', 'Rejected', 'BIW Accepted', 'BIW Rework', 'TVS Accepted', 'TVS Rework'].forEach((h, i) => {
      const c = wsSum.getRow(tblStart + 1).getCell(7 + i);
      c.value = h; styleBlue(c);
    });
    const inspList = (f.inspectors || []).filter((i) => i.total > 0);
    let iTot = 0, iDir = 0, iRew = 0, iRej = 0, iBiwA = 0, iBiwR = 0, iTvsA = 0, iTvsR = 0;
    inspList.forEach((ins, idx) => {
      const row = wsSum.getRow(tblStart + 2 + idx);
      iTot += ins.total; iDir += ins.directOk; iRew += ins.rework; iRej += ins.rejected;
      iBiwA += ins.biwAccepted; iBiwR += ins.biwReworked; iTvsA += ins.tvsAccepted; iTvsR += ins.tvsReworked;
      [ins.name, ins.total, ins.directOk, ins.rework, ins.rejected, ins.biwAccepted, ins.biwReworked, ins.tvsAccepted, ins.tvsReworked].forEach((v, i) => {
        row.getCell(7 + i).value = v; styleCell(row.getCell(7 + i), { align: i === 0 ? 'left' : 'center' });
      });
    });
    const rightGt = tblStart + 2 + inspList.length;
    ['Grand Total', iTot, iDir, iRew, iRej, iBiwA, iBiwR, iTvsA, iTvsR].forEach((v, i) => {
      const c = wsSum.getRow(rightGt).getCell(7 + i);
      c.value = v; styleGrand(c, i === 0 ? 'left' : 'center');
    });

    // Far-Right Table (Col Q..X): Daily Performance Tracker
    const dptCol = 17;
    wsSum.mergeCells(tblStart, dptCol, tblStart, dptCol + 7);
    wsSum.getCell(tblStart, dptCol).value = `Daily Performance Tracker - ${f.title}`;
    for (let c = dptCol; c <= dptCol + 7; c++) styleBlue(wsSum.getRow(tblStart).getCell(c));
    ['Date', 'QC Inspector', 'Total Inspection', 'Direct Ok', 'Rework QC Completed', 'Rework QC Pending', 'Rejected', 'Dispatched'].forEach((h, i) => {
      const c = wsSum.getRow(tblStart + 1).getCell(dptCol + i);
      c.value = h; styleBlue(c);
    });
    const byDate = new Map();
    (f.dailyInspectorPerformance || []).forEach((it) => {
      if (!byDate.has(it.date)) byDate.set(it.date, []);
      byDate.get(it.date).push(it);
    });
    let curR = tblStart + 2;
    let gTot = 0, gDir = 0, gRC = 0, gRP = 0, gRej = 0, gDisp = 0;
    for (const [dStr, items] of byDate.entries()) {
      let dT = 0, dD = 0, dRC = 0, dRP = 0, dR = 0, dSp = 0;
      items.forEach((it, idx) => {
        const row = wsSum.getRow(curR++);
        dT += it.total; dD += it.directOk; dRC += it.reworkCompleted; dRP += it.reworkPending; dR += it.rejected; dSp += it.dispatched;
        [idx === 0 ? dStr : '', it.inspector, it.total, it.directOk, it.reworkCompleted, it.reworkPending, it.rejected, it.dispatched].forEach((v, i) => {
          row.getCell(dptCol + i).value = v; styleCell(row.getCell(dptCol + i), { align: i === 1 ? 'left' : 'center' });
        });
      });
      const subRow = wsSum.getRow(curR++);
      [`${dStr} Total`, '', dT, dD, dRC, dRP, dR, dSp].forEach((v, i) => {
        styleCell(subRow.getCell(dptCol + i), { bold: true, bg: 'FFEFF6FF', align: i === 0 ? 'left' : 'center' });
        subRow.getCell(dptCol + i).value = v;
      });
      gTot += dT; gDir += dD; gRC += dRC; gRP += dRP; gRej += dR; gDisp += dSp;
    }
    ['Grand Total', '', gTot, gDir, gRC, gRP, gRej, gDisp].forEach((v, i) => {
      const c = wsSum.getRow(curR).getCell(dptCol + i);
      c.value = v; styleGrand(c, i === 0 ? 'left' : 'center');
    });
  }

  // TENANT-WISE DATA SHEETS (e.g., LMPL Data, Saify Data)
  const tenantMap = new Map();
  forms.forEach((f) => {
    const tName = String(f.ownerTenantName || 'General').trim() || 'General';
    if (!tenantMap.has(tName)) tenantMap.set(tName, []);
    tenantMap.get(tName).push(f);
  });
  for (const [tName, tForms] of tenantMap.entries()) {
    const tab = sanitizeSheetName(tName, usedNames, 'Data');
    const wsData = wb.addWorksheet(tab);
    wsData.columns = [
      { width: 14 }, { width: 28 }, { width: 12 }, { width: 22 }, { width: 16 },
      { width: 14 }, { width: 18 }, { width: 16 }, { width: 12 }, { width: 14 }
    ];
    ['Date', 'Location', 'Shifts', 'QC Inspector', 'Total Inspection', 'Direct Ok', 'Rework Completed', 'Rework Pending', 'Rejected', 'Dispatched'].forEach((h, i) => {
      const c = wsData.getRow(1).getCell(i + 1);
      c.value = h; styleBlue(c);
    });
    let rIdx = 2;
    for (const f of tForms) {
      for (const item of (f.dailyInspectorRows || [])) {
        const row = wsData.getRow(rIdx++);
        [item.date, f.title, item.shift || 'General', item.inspector, item.total, item.directOk, item.reworkCompleted, item.reworkPending, item.rejected, item.dispatched].forEach((v, i) => {
          row.getCell(i + 1).value = v; styleCell(row.getCell(i + 1), { align: i <= 3 ? 'left' : 'center' });
        });
      }
    }
  }

  const buf = Buffer.from(await wb.xlsx.writeBuffer());
  return {
    filename: `TVS_Hosur_Defect_Tracker_${label.replace(/\s+/g, '_')}.xlsx`,
    content: buf,
    contentType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
  };
};

// =========================================================================
// 3. DEFECT & EFFICIENCY PPT (.pptx) — Embedded PNG Charts via sharp
// =========================================================================
const readPublicLogoDataUrl = (fileName) => {
  try {
    const p = path.resolve(__dir, '../../3W-WHEELERTVS-FRONTEND/public', fileName);
    if (!fs.existsSync(p)) return null;
    return `data:image/png;base64,${fs.readFileSync(p).toString('base64')}`;
  } catch {
    return null;
  }
};

export const buildAlignedDefectPptBuffer = async (dataset) => {
  const { label, forms } = dataset;
  const pptx = new PptxGenJS();
  pptx.layout = 'LAYOUT_16x9';

  const focusLogoData = readPublicLogoDataUrl('focus-logo.png');
  const tvsLogoData = readPublicLogoDataUrl('tvs-logo.png');

  // Slide 1: Cover Slide matching defectTrackPpt.ts (#004A98 + red/white footer + Location bullets)
  const s1 = pptx.addSlide();
  s1.background = { color: '004A98' };
  s1.addShape('rect', { x: 0, y: 4.85, w: 10, h: 0.14, fill: { color: 'E11D48' }, line: { color: 'E11D48' } });
  s1.addShape('rect', { x: 0, y: 4.99, w: 10, h: 0.64, fill: { color: 'FFFFFF' }, line: { color: 'FFFFFF' } });

  if (focusLogoData) {
    s1.addShape('roundRect', { x: 0.35, y: 0.25, w: 1.32, h: 0.88, rectRadius: 0.08, fill: { color: 'FFFFFF' }, line: { color: 'FFFFFF' } });
    s1.addImage({ data: focusLogoData, x: 0.45, y: 0.31, w: 1.12, h: 0.76 });
  }
  if (tvsLogoData) {
    s1.addShape('roundRect', { x: 8.55, y: 0.25, w: 1.1, h: 0.88, rectRadius: 0.08, fill: { color: 'FFFFFF' }, line: { color: 'FFFFFF' } });
    s1.addImage({ data: tvsLogoData, x: 8.7, y: 0.3, w: 0.8, h: 0.78 });
  }
  s1.addText('Location :', {
    x: 3.1, y: 0.55, w: 4.2, h: 0.55,
    fontFace: 'Georgia', fontSize: 24, italic: true, bold: true, color: 'E11D48'
  });

  const makeBullet = (f) => ({
    text: `➢   ${f.title}`,
    options: {
      breakLine: true, fontFace: 'Georgia', fontSize: forms.length > 8 ? 13 : 16,
      italic: true, bold: true, color: 'FFFFFF', paraSpaceAfter: forms.length > 8 ? 5 : 8
    }
  });
  if (forms.length > 6) {
    const mid = Math.ceil(forms.length / 2);
    s1.addText(forms.slice(0, mid).map(makeBullet), { x: 0.65, y: 1.32, w: 4.35, h: 3.35, valign: 'top', wrap: true });
    s1.addText(forms.slice(mid).map(makeBullet), { x: 5.1, y: 1.32, w: 4.35, h: 3.35, valign: 'top', wrap: true });
  } else if (forms.length > 0) {
    s1.addText(forms.map(makeBullet), { x: 2.6, y: 1.35, w: 6.8, h: 3.3, valign: 'top', wrap: true });
  }

  const addSlideChrome = (slide, headerTitle) => {
    slide.background = { color: 'FFFFFF' };
    if (tvsLogoData) slide.addImage({ data: tvsLogoData, x: 0.25, y: 0.06, w: 0.48, h: 0.48 });
    if (focusLogoData) slide.addImage({ data: focusLogoData, x: 9.0, y: 0.08, w: 0.66, h: 0.44 });
    slide.addText(headerTitle, { x: 0.85, y: 0.12, w: 8.0, h: 0.42, fontFace: 'Arial', fontSize: 14, bold: true, color: '0F2C67' });
    slide.addShape('rect', { x: 0.85, y: 0.56, w: 8.0, h: 0.03, fill: { color: 'E11D48' }, line: { color: 'E11D48' } });
    slide.addShape('rect', { x: 0.3, y: 5.18, w: 9.4, h: 0.02, fill: { color: '0F2C67' }, line: { color: '0F2C67' } });
    slide.addText('Classification: Internal', { x: 0.3, y: 5.23, w: 3.0, h: 0.28, fontFace: 'Arial', fontSize: 9, color: '1E3A8A' });
  };

  for (const f of forms) {
    const [trendB64, paretoB64, unitEffB64, inspEffB64] = await Promise.all([
      renderDayTrendChartPng({ title: f.title, dailyTotals: f.dailyTotals }),
      renderParetoChartPng({ title: f.title, monthLabel: label, topDefects: f.topDefects }),
      renderUnitEfficiencyChartPng({ title: f.title, dailyEfficiency: f.dailyEfficiency }),
      renderInspectorEfficiencyChartPng({ title: f.title, inspectors: f.inspectors })
    ]);

    // Slide A: Defect Tracking (PNG Line Chart + Pareto Note + PNG Pareto Bar Chart)
    const sa = pptx.addSlide();
    addSlideChrome(sa, `${f.title} defect tracking (${label})`);
    if (trendB64) {
      sa.addImage({ data: `data:image/png;base64,${trendB64}`, x: 0.3, y: 0.68, w: 6.45, h: 2.22 });
    }
    const top3 = (f.topDefects || []).slice(0, 3).map((t) => t?.name || 'Defect');
    const paretoNote = top3.length > 0
      ? `Top Pareto (${label})\n\n• ${top3.join(', ')} are the major defects.`
      : `Top Pareto (${label})\n\n• No major defects recorded in this period.`;
    sa.addShape('rect', { x: 6.85, y: 0.72, w: 0.02, h: 2.15, fill: { color: '9CA3AF' }, line: { color: '9CA3AF' } });
    sa.addText(paretoNote, { x: 7.0, y: 0.78, w: 2.7, h: 2.0, fontFace: 'Arial', fontSize: 11, color: '111827', valign: 'top' });
    if (paretoB64) {
      sa.addImage({ data: `data:image/png;base64,${paretoB64}`, x: 0.3, y: 2.98, w: 9.4, h: 2.12 });
    }

    // Slide B: Efficiency Tracker (PNG Unit Efficiency Chart + PNG Inspector Chart + Compact Summary Table)
    const sb = pptx.addSlide();
    addSlideChrome(sb, `${f.title} Efficiency Tracker (${label})`);
    if (unitEffB64) {
      sb.addImage({ data: `data:image/png;base64,${unitEffB64}`, x: 0.3, y: 0.66, w: 9.4, h: 2.05 });
    }
    if (inspEffB64) {
      sb.addImage({ data: `data:image/png;base64,${inspEffB64}`, x: 0.3, y: 2.76, w: 9.4, h: 2.34 });
    }
  }

  const buf = await pptx.write({ outputType: 'nodebuffer' });
  return {
    filename: `Defect_Track_${label.replace(/\s+/g, '_')}.pptx`,
    content: buf,
    contentType: 'application/vnd.openxmlformats-officedocument.presentationml.presentation'
  };
};

// =========================================================================
// 4. ATTENDANCE REPORT (.xlsx) — Exact match to attendanceReportExcel.ts
// =========================================================================
export const buildAlignedAttendanceBuffer = async ({ tenantId, start, end, label, performanceUsers = [] }) => {
  const MAX_CAL_DAYS_MS = 62 * 24 * 60 * 60 * 1000;
  const calStart = end.getTime() - start.getTime() > MAX_CAL_DAYS_MS
    ? new Date(end.getTime() - 30 * 24 * 60 * 60 * 1000)
    : start;

  const norm = (s) => String(s || '').replace(/\s+/g, ' ').trim().toLowerCase();
  const perfMap = new Map();
  (performanceUsers || []).forEach((u) => {
    perfMap.set(norm(u.name), { score: u.performanceScore, category: u.category });
  });

  const [users, attDocs] = await Promise.all([
    User.find({ tenantId, isActive: true, role: { $in: ['inspector', 'admin', 'subadmin'] } })
      .select('firstName lastName username tenantId')
      .populate('tenantId', 'companyName name')
      .lean(),
    Attendance.find({ tenantId, date: { $gte: calStart, $lte: end } })
      .populate('inspector', 'firstName lastName username')
      .populate('shift', 'name displayName startTime endTime')
      .lean()
  ]);

  const byUserDate = new Map();
  const attNameSet = new Map();
  for (const doc of attDocs) {
    const uid = String(doc.inspector?._id || doc.inspector || doc.user || doc.userId || '');
    const ist = new Date(new Date(doc.date).getTime() + IST_OFFSET_MS);
    const dStr = ist.toISOString().slice(0, 10);
    if (uid) byUserDate.set(`${uid}||${dStr}`, doc);
    const inspFullName = doc.inspector && typeof doc.inspector === 'object'
      ? `${doc.inspector.firstName || ''} ${doc.inspector.lastName || ''}`.trim() || doc.inspector.username
      : '';
    const resolvedName = doc.userName || inspFullName;
    if (resolvedName) attNameSet.set(`${norm(resolvedName)}||${dStr}`, doc);
  }

  const nowIst = new Date(Date.now() + IST_OFFSET_MS);
  const todayIso = nowIst.toISOString().slice(0, 10);
  const dateCols = [];
  for (let ms = calStart.getTime(); ms <= end.getTime(); ms += 24 * 60 * 60 * 1000) {
    const ist = new Date(ms + IST_OFFSET_MS);
    const iso = ist.toISOString().slice(0, 10);
    dateCols.push({
      iso,
      label: `${String(ist.getUTCDate()).padStart(2, '0')}/${String(ist.getUTCMonth() + 1).padStart(2, '0')}`,
      isFuture: iso > todayIso
    });
  }
  const orgWorkingDays = Math.max(1, dateCols.filter((d) => !d.isFuture).length);
  const fromStr = dateCols[0]?.iso.split('-').reverse().join('/') || label;
  const toStr = dateCols[dateCols.length - 1]?.iso.split('-').reverse().join('/') || label;

  const fmtHm = (hrs) => {
    const m = Math.round(Math.max(0, hrs) * 60);
    return `${Math.floor(m / 60)}h ${m % 60}m`;
  };
  const fmtOt = (hrs) => {
    const m = Math.round(Math.max(0, hrs) * 60);
    const d = Math.floor(m / 480);
    return d > 0 ? `${Math.floor(m / 60)}h ${m % 60}m (${d}d)` : `${Math.floor(m / 60)}h ${m % 60}m`;
  };

  const wb = new ExcelJS.Workbook();
  wb.creator = 'Focus 3rd Eye';
  wb.created = new Date();

  const wsSum = wb.addWorksheet('Attendance Summary');
  wsSum.columns = [
    { width: 6 }, { width: 20 }, { width: 24 }, { width: 16 },
    { width: 12 }, { width: 12 }, { width: 16 },
    { width: 10 }, { width: 10 }, { width: 10 },
    { width: 12 }, { width: 16 }, { width: 18 }, { width: 18 }
  ];
  wsSum.addRow([`Attendance & Performance Summary (${fromStr} to ${toStr})`]);
  wsSum.mergeCells('A1:N1');
  styleCell(wsSum.getCell('A1'), { bold: true, size: 13, color: 'FF1E3A8A', align: 'left', border: false });
  wsSum.addRow([]);

  const sumHdrs = [
    'S.No', 'Vendor Name', 'Name', 'Shift Allotment', 'From', 'To',
    'Org Working Days', 'Present', 'Half Day', 'Absent', 'Hours', 'OT Hrs',
    'Performance Score', 'Performance Tier'
  ];
  const sumHdrRow = wsSum.addRow(sumHdrs);
  for (let c = 1; c <= 14; c++) {
    styleCell(sumHdrRow.getCell(c), { bold: true, color: 'FFFFFFFF', bg: 'FF1F2937', border: { top: { style: 'thin', color: { argb: 'FFD1D5DB' } }, bottom: { style: 'thin', color: { argb: 'FFD1D5DB' } }, left: { style: 'thin', color: { argb: 'FFD1D5DB' } }, right: { style: 'thin', color: { argb: 'FFD1D5DB' } } } });
  }

  const wsCal = wb.addWorksheet('Attendance Calendar');
  wsCal.addRow([`Attendance Calendar (${fromStr} to ${toStr})`]);
  wsCal.mergeCells(1, 1, 1, 9 + dateCols.length);
  styleCell(wsCal.getCell('A1'), { bold: true, size: 13, color: 'FF1E3A8A', align: 'left', border: false });
  wsCal.addRow([]);
  const calHdrRow = wsCal.addRow(['S.No', 'Vendor Name', 'Name', 'Shift', ...dateCols.map((d) => d.label), 'Present', 'Half Day', 'Absent', 'Hours', 'OT Hrs']);
  for (let c = 1; c <= 9 + dateCols.length; c++) {
    styleCell(calHdrRow.getCell(c), { bold: true, color: 'FFFFFFFF', bg: 'FF1F2937' });
  }

  let totPres = 0, totHalf = 0, totAbs = 0, totHrs = 0, totOt = 0;
  const sortedUsers = [...users].sort((a, b) => {
    const na = `${a.firstName || ''} ${a.lastName || ''}`.trim() || a.username || '';
    const nb = `${b.firstName || ''} ${b.lastName || ''}`.trim() || b.username || '';
    return na.localeCompare(nb);
  });

  sortedUsers.forEach((u, idx) => {
    const uid = String(u._id);
    const name = `${u.firstName || ''} ${u.lastName || ''}`.trim() || u.username || 'Unknown';
    const vendor = u.tenantId?.companyName || u.tenantId?.name || 'No Vendor';
    let present = 0, halfDay = 0, absent = 0, hrs = 0, ot = 0;
    const shiftCounts = {};
    const codes = [];

    for (const dc of dateCols) {
      if (dc.isFuture) {
        codes.push('-');
        continue;
      }
      const rec = byUserDate.get(`${uid}||${dc.iso}`) || attNameSet.get(`${norm(name)}||${dc.iso}`);
      if (rec) {
        let wHrs = Number(rec.workingHours || (rec.workingMinutes ? rec.workingMinutes / 60 : 0) || 0);
        if (wHrs <= 0 && rec.checkInTime && rec.checkOutTime) {
          wHrs = Math.max(0, (new Date(rec.checkOutTime).getTime() - new Date(rec.checkInTime).getTime()) / 3600000);
        }
        hrs += wHrs;
        ot += wHrs > 11 ? wHrs - 8 : 0;
        const sName = rec.shiftName || rec.shift?.displayName || rec.shift?.name;
        if (sName && sName !== 'No shift') shiftCounts[sName] = (shiftCounts[sName] || 0) + 1;

        const pSt = String(rec.presentStatus || rec.status || '').toLowerCase();
        if (pSt === 'half-day' || pSt === 'halfday' || rec.isHalfDay) { halfDay++; codes.push('HA'); }
        else if (rec.isPresent || pSt === 'present' || pSt === 'late' || Boolean(rec.checkInTime) || wHrs > 0) { present++; codes.push('P'); }
        else if (pSt === 'weekly-off' || pSt === 'weekly_off') { codes.push('WO'); }
        else { absent++; codes.push('A'); }
      } else {
        absent++;
        codes.push('A');
      }
    }

    const topShift = Object.entries(shiftCounts).sort((a, b) => b[1] - a[1])[0]?.[0] || 'No shift';
    const perf = perfMap.get(norm(name));
    const scoreVal = perf?.score !== undefined ? `${perf.score}%` : '-';
    const tierVal = perf?.category || '-';

    totPres += present; totHalf += halfDay; totAbs += absent; totHrs += hrs; totOt += ot;

    const rSum = wsSum.addRow([idx + 1, vendor, name, topShift, fromStr, toStr, orgWorkingDays, present, halfDay, absent, fmtHm(hrs), fmtOt(ot), scoreVal, tierVal]);
    for (let c = 1; c <= 14; c++) styleCell(rSum.getCell(c), { align: (c === 2 || c === 3) ? 'left' : 'center' });

    const rCal = wsCal.addRow([idx + 1, vendor, name, topShift, ...codes, present, halfDay, absent, fmtHm(hrs), fmtOt(ot)]);
    for (let c = 1; c <= 9 + dateCols.length; c++) styleCell(rCal.getCell(c), { align: (c === 2 || c === 3) ? 'left' : 'center' });
  });

  const totRow = wsSum.addRow(['', '', 'TOTAL', '', '', '', '', totPres, totHalf, totAbs, fmtHm(totHrs), fmtOt(totOt), '', '']);
  for (let c = 1; c <= 14; c++) styleCell(totRow.getCell(c), { bold: true, bg: 'FFF3F4F6' });

  const buf = Buffer.from(await wb.xlsx.writeBuffer());
  return {
    filename: `Attendance_Summary_${label.replace(/\s+/g, '_')}.xlsx`,
    content: buf,
    contentType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
  };
};

// =========================================================================
// 5. PERFORMANCE & DAY-WISE EXCEL (.xlsx) — Match performanceCycleExcel.ts
// =========================================================================
export const buildAlignedPerformanceBuffer = async (dataset) => {
  const { label, performanceUsers: users = [], dayEntries = [] } = dataset;

  let sumChecked = 0, sumDir = 0, sumRewAcc = 0, sumRewPend = 0, sumRej = 0, sumDisp = 0;
  let sumBiwRev = 0, sumBiwAcc = 0, sumBiwRej = 0, sumBiwRew = 0;
  let sumTvsRev = 0, sumTvsAcc = 0, sumTvsRej = 0, sumTvsRew = 0;

  const wb = new ExcelJS.Workbook();
  wb.creator = 'Focus 3rd Eye';
  wb.created = new Date();

  const wsPt = wb.addWorksheet('Performance Table');
  wsPt.columns = [
    { width: 24 }, { width: 18 }, { width: 13 }, { width: 11 }, { width: 15 }, { width: 14 },
    { width: 10 }, { width: 12 }, { width: 13 }, { width: 13 }, { width: 13 }, { width: 13 },
    { width: 13 }, { width: 13 }, { width: 13 }, { width: 13 }, { width: 10 }
  ];

  const dataRows = users.map((u) => {
    const chk = u.totalChecked || 0;
    const dir = u.directOk || 0;
    const ra = u.reworkAccepted || 0;
    const rp = u.reworkPending || 0;
    const rej = u.rejected || 0;
    const disp = u.dispatched || 0;
    const bAcc = u.biwAccepted || 0;
    const bRej = u.biwRejected || 0;
    const bRew = u.biwReworked || 0;
    const bRev = bAcc + bRej + bRew;
    const tAcc = u.tvsAccepted || 0;
    const tRej = u.tvsRejected || 0;
    const tRew = u.tvsReworked || 0;
    const tRev = tAcc + tRej + tRew;

    sumChecked += chk; sumDir += dir; sumRewAcc += ra; sumRewPend += rp; sumRej += rej; sumDisp += disp;
    sumBiwRev += bRev; sumBiwAcc += bAcc; sumBiwRej += bRej; sumBiwRew += bRew;
    sumTvsRev += tRev; sumTvsAcc += tAcc; sumTvsRej += tRej; sumTvsRew += tRew;

    return [
      u.name || 'Unknown', u.plantName || '', chk, dir, ra, rp, rej, disp,
      bRev, bAcc, bRej, bRew, tRev, tAcc, tRej, tRew,
      u.performanceScore != null ? `${u.performanceScore}%` : '-'
    ];
  });

  wsPt.addRow([`Performance Table & Dashboard (${label})`]);
  wsPt.mergeCells('A1:Q1');
  styleCell(wsPt.getCell('A1'), { fontName: 'Calibri', bold: true, size: 13, color: 'FFFFFFFF', bg: 'FF1E3A8A' });
  wsPt.getRow(1).height = 26;

  const r2 = wsPt.addRow(['Total Staff', users.length, 'Total Checked', sumChecked, 'Direct Ok', sumDir, 'Dispatched', sumDisp, 'BIW Reviewed', sumBiwRev, 'TVS Reviewed', sumTvsRev]);
  for (let c = 1; c <= 12; c++) styleCell(r2.getCell(c), { fontName: 'Calibri', bold: true, bg: 'FFF8FAFC' });
  wsPt.addRow([]);

  const ptHdr = wsPt.addRow([
    'Inspector / User', 'Plant / Tenant', 'Total Checked', 'Direct Ok', 'Rework Accepted', 'Rework Pending',
    'Rejected', 'Dispatched', 'BIW Reviewed', 'BIW Accepted', 'BIW Rejected', 'BIW Reworked',
    'TVS Reviewed', 'TVS Accepted', 'TVS Rejected', 'TVS Reworked', 'Score %'
  ]);
  for (let c = 1; c <= 17; c++) styleCell(ptHdr.getCell(c), { fontName: 'Calibri', bold: true, color: 'FFFFFFFF', bg: 'FF2563EB' });

  dataRows.forEach((vals) => {
    const row = wsPt.addRow(vals);
    for (let c = 1; c <= 17; c++) styleCell(row.getCell(c), { fontName: 'Calibri', align: c <= 2 ? 'left' : 'center' });
  });

  const totPt = wsPt.addRow([
    'TOTAL', `${users.length} Staff`, sumChecked, sumDir, sumRewAcc, sumRewPend, sumRej, sumDisp,
    sumBiwRev, sumBiwAcc, sumBiwRej, sumBiwRew, sumTvsRev, sumTvsAcc, sumTvsRej, sumTvsRew,
    sumChecked > 0 ? `${Math.round((sumDir / sumChecked) * 100)}%` : '-'
  ]);
  for (let c = 1; c <= 17; c++) styleCell(totPt.getCell(c), { fontName: 'Calibri', bold: true, bg: 'FFDBEAFE', color: 'FF1E3A8A' });

  // Sheet 2: Day-Wise Contribution
  const wsDw = wb.addWorksheet('Day-Wise Breakdown');
  wsDw.columns = [
    { width: 14 }, { width: 28 }, { width: 12 }, { width: 12 }, { width: 12 },
    { width: 12 }, { width: 12 }, { width: 12 }, { width: 12 }, { width: 12 }, { width: 12 }
  ];
  wsDw.addRow([`Day-Wise BIW & TVS Contribution (${label})`]);
  wsDw.mergeCells('A1:K1');
  styleCell(wsDw.getCell('A1'), { fontName: 'Calibri', bold: true, size: 13, color: 'FFFFFFFF', bg: 'FF1E3A8A' });
  wsDw.addRow([]);
  const dwHdr = wsDw.addRow(['Date', 'Form / Tenant', 'BIW Entered', 'BIW Acc', 'BIW Rej', 'BIW Rew', 'TVS Entered', 'TVS Acc', 'TVS Rej', 'TVS Rew', 'Total']);
  for (let c = 1; c <= 11; c++) styleCell(dwHdr.getCell(c), { fontName: 'Calibri', bold: true, color: 'FFFFFFFF', bg: 'FF2563EB' });

  dayEntries.forEach((d) => {
    const row = wsDw.addRow([
      d.date, d.formTitle, d.biwTotal, d.biwAccepted, d.biwRejected, d.biwReworked,
      d.tvsTotal, d.tvsAccepted, d.tvsRejected, d.tvsReworked, d.total
    ]);
    for (let c = 1; c <= 11; c++) styleCell(row.getCell(c), { fontName: 'Calibri', align: c === 2 ? 'left' : 'center' });
  });

  const buf = Buffer.from(await wb.xlsx.writeBuffer());
  return {
    filename: `Performance_Summary_${label.replace(/\s+/g, '_')}.xlsx`,
    content: buf,
    contentType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
  };
};
