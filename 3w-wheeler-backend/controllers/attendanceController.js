import Attendance from '../models/Attendance.js';
import Shift from '../models/Shift.js';
import User from '../models/User.js';
import Response from '../models/Response.js';
import Form from '../models/Form.js';
import SwapLog from '../models/SwapLog.js';
import { reverseGeocode } from '../utils/geocode.js';
import mongoose from 'mongoose';
import XLSX from 'xlsx';
import smsService from '../services/smsService.js';
import { v4 as uuidv4 } from 'uuid';
import appCache from '../utils/cache.js';
import { hasAllTenantsAttendanceAccess, canUserEditAttendanceTime } from '../utils/attendanceAccess.js';

const clearAttendanceReportCache = () => {
  try {
    appCache.keys().forEach((k) => {
      if (k.includes('/hr/attendance') || k.includes('/attendance/')) {
        appCache.del(k);
      }
    });
  } catch (_) { }
};

const resolveShiftMetadata = async (tenantId, rawShiftName) => {
  const trimmed = String(rawShiftName || '').trim();
  if (!trimmed || trimmed.toLowerCase() === 'no shift') {
    return { shiftId: undefined, shiftName: 'No shift', shiftStartTime: undefined, shiftEndTime: undefined };
  }
  const low = trimmed.toLowerCase();
  const presetMap = {
    'general shift': { aliases: ['general shift', 'general'], start: '09:00', end: '18:00' },
    'general': { aliases: ['general shift', 'general'], start: '09:00', end: '18:00' },
    'morning': { aliases: ['morning', 'shift a', 'morning / shift a', 'a'], start: '06:00', end: '14:00' },
    'shift a': { aliases: ['morning', 'shift a', 'morning / shift a', 'a'], start: '06:00', end: '14:00' },
    'afternoon': { aliases: ['afternoon', 'shift b', 'afternoon / shift b', 'b'], start: '14:00', end: '22:00' },
    'shift b': { aliases: ['afternoon', 'shift b', 'afternoon / shift b', 'b'], start: '14:00', end: '22:00' },
    'night': { aliases: ['night', 'shift c', 'night / shift c', 'c'], start: '22:00', end: '06:00' },
    'shift c': { aliases: ['night', 'shift c', 'night / shift c', 'c'], start: '22:00', end: '06:00' }
  };
  const preset = presetMap[low];
  const candidateNames = new Set([low, ...(preset?.aliases || [])]);
  const allShifts = tenantId ? await Shift.find({ tenantId, isActive: true }).lean() : [];
  const matched = allShifts.find((s) =>
    candidateNames.has(String(s.name || '').trim().toLowerCase()) ||
    candidateNames.has(String(s.displayName || '').trim().toLowerCase())
  );
  return {
    shiftId: matched?._id || undefined,
    shiftName: trimmed,
    shiftStartTime: matched?.startTime || preset?.start || undefined,
    shiftEndTime: matched?.endTime || preset?.end || undefined
  };
};

// Timezone-safe IST helpers (+05:30) independent of server host timezone (UTC vs local)
const IST_OFFSET_MS = 330 * 60 * 1000;

const getISTMinutes = (date = new Date()) => {
  const shifted = new Date(date.getTime() + IST_OFFSET_MS);
  return shifted.getUTCHours() * 60 + shifted.getUTCMinutes();
};

const getISTNow = (date = new Date()) => {
  return new Date(date.getTime() + IST_OFFSET_MS);
};

// Helper to get today's midnight boundary in IST (as real UTC epoch Date)
const getISTToday = (date = new Date()) => {
  const shifted = new Date(date.getTime() + IST_OFFSET_MS);
  return new Date(Date.UTC(shifted.getUTCFullYear(), shifted.getUTCMonth(), shifted.getUTCDate(), 0, 0, 0, 0) - IST_OFFSET_MS);
};

const getISTDate = (date = new Date()) => getISTToday(date);

// Helper to convert HH:mm to minutes
const toMins = (t) => {
  if (!t || typeof t !== 'string' || !t.includes(':')) return null;
  const [h, m] = t.split(':').map(Number);
  if (Number.isNaN(h) || Number.isNaN(m)) return null;
  return h * 60 + m;
};

const getISTDateKey = (d) => {
  const dt = new Date(new Date(d).getTime() + 330 * 60 * 1000);
  return dt.toISOString().slice(0, 10);
};

const getShiftDurationHours = (att) => {
  const sMins = toMins(att?.shiftStartTime);
  const eMins = toMins(att?.shiftEndTime);
  if (sMins !== null && eMins !== null) {
    let diff = eMins - sMins;
    if (diff <= 0) diff += 24 * 60;
    const hrs = diff / 60;
    if (hrs > 0 && hrs <= 16) return parseFloat(hrs.toFixed(2));
  }
  return 8;
};

const AUTO_CLOSE_MS = 19 * 60 * 60 * 1000;

/**
 * Auto-close any open check-in >= 19 hours old so users aren't stuck
 * unable to check in for today when they missed yesterday's check-out.
 * Sessions under 19h remain open for Overtime (OT) check-out.
 */
const autoCloseStaleCheckIns = async (inspectorId, now = new Date()) => {
  const cutoff = new Date(now.getTime() - AUTO_CLOSE_MS);
  const staleDocs = await Attendance.find({
    inspector: inspectorId,
    checkInTime: { $exists: true, $ne: null, $lte: cutoff },
    checkOutTime: null
  }).sort({ checkInTime: -1 });

  const closed = [];
  for (const att of staleDocs) {
    const shiftHrs = getShiftDurationHours(att);
    const inMs = new Date(att.checkInTime).getTime();
    const autoOut = new Date(Math.min(inMs + shiftHrs * 60 * 60 * 1000, now.getTime()));
    const sessionHrs = parseFloat(Math.max(0, (autoOut.getTime() - inMs) / (1000 * 60 * 60)).toFixed(2));

    att.checkOutTime = autoOut;
    att.checkOutPlace = 'Auto-closed after 19h (Did not check out)';
    att.workingHours = parseFloat(((att.workingHours || 0) + sessionHrs).toFixed(2));
    att.autoClosed = true;
    att.autoClosedReason = "Didn't check out yesterday (auto-closed after 19 hours)";
    att.isOnLunchBreak = false;
    att.notes = att.notes
      ? `${att.notes} | Auto-closed after 19h`
      : 'Auto-closed after 19h (Did not check out)';
    if (att.workingHours < 4) {
      att.status = 'half-day';
      att.isHalfDay = true;
    } else if (!att.isLate) {
      att.status = 'present';
      att.isHalfDay = false;
    }
    att.markModified('workingHours');
    att.punches = att.punches || [];
    att.punches.push({
      type: 'out',
      time: autoOut,
      place: 'Auto-closed after 19h (Missed Check-Out)'
    });
    await att.save();
    closed.push(att);
  }
  return closed;
};

/**
 * Centered Shift Detection Logic with Buffer
 */
const findMatchingShifts = (currentMins, shifts, bufferMins = 15) => {
  return (shifts || []).filter(s => {
    const startMins = toMins(s.startTime);
    const endMins = toMins(s.endTime);
    if (startMins === null || endMins === null) return false;
    const isOvernight = startMins > endMins;
    const bufferedStart = (startMins - bufferMins + 1440) % 1440;

    if (isOvernight || bufferedStart > endMins) {
      return currentMins >= bufferedStart || currentMins < endMins;
    }
    return currentMins >= bufferedStart && currentMins < endMins;
  });
};

/**
 * Resolve the single best active shift at the current IST minute without blocking check-in
 * when shifts overlap (e.g. General + Afternoon, or Morning/Afternoon handoff buffer).
 */
const findShiftByTime = (currentMins, shifts, bufferMins = 30, inspectorId = null) => {
  const matches = findMatchingShifts(currentMins, shifts, bufferMins);
  if (matches.length === 0) return null;
  if (matches.length === 1) return matches[0];

  const inspStr = inspectorId ? inspectorId.toString() : null;
  const assignedMatches = inspStr
    ? matches.filter(s => (s.assignedInspectors || []).some(id => id.toString() === inspStr))
    : [];

  let pool = assignedMatches.length > 0 ? assignedMatches : matches;
  if (pool.length === 1) return pool[0];

  const strictPool = findMatchingShifts(currentMins, pool, 0);
  if (strictPool.length === 1) return strictPool[0];
  if (strictPool.length > 1) pool = strictPool;

  return [...pool].sort((a, b) => {
    const aStart = toMins(a.startTime) ?? 0;
    const bStart = toMins(b.startTime) ?? 0;
    const aElapsed = (currentMins - aStart + 1440) % 1440;
    const bElapsed = (currentMins - bStart + 1440) % 1440;
    if (aElapsed !== bElapsed) return aElapsed - bElapsed;

    const aGeneral = String(a.name || '').toLowerCase().includes('general') ? 1 : 0;
    const bGeneral = String(b.name || '').toLowerCase().includes('general') ? 1 : 0;
    return aGeneral - bGeneral;
  })[0];
};

/**
 * Check-in process for inspectors (HRM Logic)
 */
export const checkIn = async (req, res) => {
  try {
    const { lat, lng, accuracy, otp, shiftId: requestedShiftId } = req.body || {};
    const safeLat = typeof lat === 'number' && Number.isFinite(lat) ? lat : 0;
    const safeLng = typeof lng === 'number' && Number.isFinite(lng) ? lng : 0;
    const safeAccuracy = typeof accuracy === 'number' && Number.isFinite(accuracy) ? accuracy : 0;
    const inspectorId = req.user._id;
    let tenantId = req.user.tenantId;
    if (!tenantId) {
      try {
        const Tenant = mongoose.model('Tenant');
        const firstTenant = await Tenant.findOne({ isActive: true }) || await Tenant.findOne();
        if (firstTenant) {
          tenantId = firstTenant._id;
        }
      } catch (err) {
        console.warn('Could not resolve fallback tenantId:', err.message);
      }
    }

    // Verify OTP if provided
    if (otp) {
      const user = await User.findById(inspectorId);
      if (!user || user.attendanceOTP !== otp) {
        return res.status(400).json({ success: false, message: 'Invalid OTP' });
      }
      // Clear OTP after use
      user.attendanceOTP = null;
      user.attendanceOTPVerified = true;
      await user.save();
    }

    // 2. Auto-close any open session >= 19h old, then check for active open session or today's record
    const now = new Date();
    const today = getISTToday(now);
    const todayEnd = new Date(today.getTime() + 24 * 60 * 60 * 1000 - 1);
    await autoCloseStaleCheckIns(inspectorId, now);

    const openAttendance = await Attendance.findOne({
      inspector: inspectorId,
      checkInTime: { $exists: true, $ne: null },
      checkOutTime: null
    }).sort({ checkInTime: -1, date: -1 });

    if (openAttendance) {
      return res.status(400).json({ success: false, message: 'Already checked in' });
    }

    let existingAttendance = await Attendance.findOne({
      inspector: inspectorId,
      $or: [
        { date: { $gte: today, $lte: todayEnd } },
        { date: { $gte: today } }
      ]
    }).sort({ date: -1 });

    if (existingAttendance && existingAttendance.checkInTime && !existingAttendance.checkOutTime) {
      return res.status(400).json({ success: false, message: 'Already checked in' });
    }

    const CHECKIN_COOLDOWN_MS = 8 * 60 * 60 * 1000;
    if (
      existingAttendance &&
      existingAttendance.checkOutTime &&
      !existingAttendance.autoClosed &&
      existingAttendance.status !== 'absent'
    ) {
      const elapsedSinceCheckout = now.getTime() - new Date(existingAttendance.checkOutTime).getTime();
      if (elapsedSinceCheckout >= 0 && elapsedSinceCheckout < CHECKIN_COOLDOWN_MS) {
        const remainingMs = CHECKIN_COOLDOWN_MS - elapsedSinceCheckout;
        const totalRemainingMins = Math.ceil(remainingMs / (1000 * 60));
        const hrs = Math.floor(totalRemainingMins / 60);
        const mins = totalRemainingMins % 60;
        return res.status(400).json({
          success: false,
          message: `Check-in is locked for 8 hours after check-out. Available again in ${hrs}h ${mins}m.`
        });
      }
    }

    // 2.5 Auto Shift Detection based on current IST punch time
    const allShifts = tenantId ? await Shift.find({ tenantId, isActive: true }) : await Shift.find({ isActive: true });
    const currentMins = getISTMinutes(now);

    let shift = null;
    if (requestedShiftId) {
      shift = allShifts.find(s => s._id.toString() === String(requestedShiftId)) || await Shift.findById(requestedShiftId);
    }

    if (!shift) {
      shift = findShiftByTime(currentMins, allShifts, 30, inspectorId);
    }

    // Overtime/Fallback Shift lookup
    if (!shift && existingAttendance && existingAttendance.shift) {
      shift = await Shift.findById(existingAttendance.shift);
    }
    if (!shift && tenantId) {
      shift = await Shift.findOne({
        tenantId,
        assignedInspectors: inspectorId,
        isActive: true
      });
    }
    if (!shift && tenantId) {
      // Fallback to any active shift for this tenant to avoid blocking the user
      shift = await Shift.findOne({ tenantId, isActive: true });
    }
    if (!shift) {
      shift = await Shift.findOne({ isActive: true });
    }

    // Auto-provision a default General Shift if no shift exists yet
    if (!shift && tenantId) {
      try {
        shift = await Shift.create({
          tenantId,
          name: 'General',
          displayName: 'General',
          startTime: '09:00',
          endTime: '17:00',
          gracePeriod: 15,
          lateMarkingAfter: 30,
          halfDayMarkingAfter: 120,
          isActive: true,
          assignedInspectors: [inspectorId]
        });
        console.log('Auto-created standard General Shift for tenant:', tenantId);
      } catch (shiftErr) {
        console.warn('Failed to auto-create shift:', shiftErr.message);
      }
    }

    if (!shift) {
      return res.status(400).json({
        success: false,
        message: 'No shift available for current time. Please configure an active shift.'
      });
    }

    // Automatically bind user to the matched shift if not already assigned
    if (shift && (!shift.assignedInspectors || !shift.assignedInspectors.some(id => id.toString() === inspectorId.toString()))) {
      shift.assignedInspectors = shift.assignedInspectors || [];
      shift.assignedInspectors.push(inspectorId);
      await shift.save().catch(e => console.warn('Could not auto-bind user to shift:', e.message));
    }

    // 3. Validate timing against shift (Late/Half-day marking) - only if it's the FIRST check-in today
    let status = 'present';
    let isLate = false;
    let isHalfDay = false;

    if (existingAttendance && existingAttendance.checkInTime) {
      // Preserve first check-in details for status
      status = existingAttendance.status;
      isLate = existingAttendance.isLate;
      isHalfDay = existingAttendance.isHalfDay;
    } else {
      const shiftStartMins = toMins(shift.startTime);
      const shiftEndMins = toMins(shift.endTime);

      // Calculate diff for status marking
      let diff;
      if (shiftStartMins > shiftEndMins) {
        if (currentMins >= shiftStartMins) {
          diff = currentMins - shiftStartMins;
        } else if (currentMins < shiftEndMins) {
          // Checked in after midnight
          diff = currentMins + (1440 - shiftStartMins);
        } else {
          // Within the buffer before start (e.g. 21:50 for 22:00 start)
          diff = currentMins - shiftStartMins;
        }
      } else {
        diff = currentMins - shiftStartMins;
      }

      if (diff > shift.halfDayMarkingAfter) {
        status = 'half-day';
        isHalfDay = true;
      } else if (diff > shift.lateMarkingAfter) {
        status = 'late';
        isLate = true;
      }
    }

    const place = await Promise.race([
      reverseGeocode(safeLat, safeLng).catch(() => null),
      new Promise((resolve) => setTimeout(() => resolve(null), 2500))
    ]);

    const attendanceData = {
      inspector: inspectorId,
      tenantId,
      shift: shift._id,
      shiftName: shift.displayName || shift.name,
      shiftStartTime: shift.startTime,
      shiftEndTime: shift.endTime,
      date: today,
      checkInTime: now,
      checkInLat: safeLat,
      checkInLng: safeLng,
      checkInPlace: place || 'Position Captured',
      checkInAccuracy: safeAccuracy,
      status,
      isLate,
      isHalfDay,
      autoClosed: false,
      autoClosedReason: null,
      checkOutTime: null,
      checkOutLat: null,
      checkOutLng: null,
      checkOutPlace: null,
      checkOutAccuracy: null,
      lunchBreakStart: null,
      lunchBreakEnd: null,
      lunchBreakMinutes: 0,
      isOnLunchBreak: false
    };

    console.log('checkIn - creating/updating attendance:', attendanceData);

    const newPunch = {
      type: 'in',
      time: now,
      lat: safeLat,
      lng: safeLng,
      place: attendanceData.checkInPlace,
      accuracy: safeAccuracy
    };

    if (existingAttendance) {
      // If we are checking in again, preserve the accumulated workingHours and original date index key
      const accumulatedHours = existingAttendance.workingHours || 0;
      const preservedDate = existingAttendance.date || today;
      Object.assign(existingAttendance, attendanceData, { date: preservedDate });
      existingAttendance.workingHours = accumulatedHours;
      if (!existingAttendance.punches) {
        existingAttendance.punches = [];
      }
      existingAttendance.punches.push(newPunch);
      await existingAttendance.save();
      console.log('checkIn - updated existing attendance:', existingAttendance);
    } else {
      attendanceData.punches = [newPunch];
      try {
        existingAttendance = await Attendance.create(attendanceData);
        console.log('checkIn - created new attendance:', existingAttendance);
      } catch (createErr) {
        if (createErr?.code === 11000) {
          const collided = await Attendance.findOne({ inspector: inspectorId, date: today });
          if (!collided) throw createErr;
          if (collided.checkInTime && !collided.checkOutTime) {
            return res.status(400).json({ success: false, message: 'Already checked in' });
          }
          const accumulatedHours = collided.workingHours || 0;
          Object.assign(collided, attendanceData);
          collided.workingHours = accumulatedHours;
          collided.punches = collided.punches || [];
          collided.punches.push(newPunch);
          await collided.save();
          existingAttendance = collided;
        } else {
          throw createErr;
        }
      }
    }

    clearAttendanceReportCache();
    res.status(201).json({ success: true, data: existingAttendance });
  } catch (error) {
    console.error('Check-in error:', error);
    res.status(500).json({ success: false, message: error.message });
  }
};

/**
 * Check-out process for inspectors (HRM Logic)
 */
export const checkOut = async (req, res) => {
  try {
    const { lat = 0, lng = 0, accuracy = 0 } = req.body || {};
    const safeLat = typeof lat === 'number' && Number.isFinite(lat) ? lat : 0;
    const safeLng = typeof lng === 'number' && Number.isFinite(lng) ? lng : 0;
    const safeAccuracy = typeof accuracy === 'number' && Number.isFinite(accuracy) ? accuracy : 0;
    const inspectorId = req.user._id;
    const now = new Date();
    const today = getISTToday(now);

    const autoClosedList = await autoCloseStaleCheckIns(inspectorId, now);

    let attendance = await Attendance.findOne({
      inspector: inspectorId,
      date: { $gte: today },
      checkInTime: { $exists: true, $ne: null },
      checkOutTime: null
    }).sort({ checkInTime: -1 }).populate('shift');

    // Fallback for night-shift or unclosed previous-day check-ins within 19h (includes OT hours)
    if (!attendance) {
      attendance = await Attendance.findOne({
        inspector: inspectorId,
        checkInTime: { $exists: true, $ne: null },
        checkOutTime: null
      })
        .sort({ checkInTime: -1, date: -1 })
        .populate('shift');
    }

    if (!attendance) {
      if (autoClosedList.length > 0) {
        return res.status(400).json({
          success: false,
          autoClosed: true,
          message: "You didn't check out yesterday — previous shift was auto-closed after 19 hours. Check-In is now enabled for today!"
        });
      }
      return res.status(400).json({ success: false, message: 'No active check-in found for today' });
    }

    const place = await Promise.race([
      reverseGeocode(safeLat, safeLng).catch(() => null),
      new Promise((resolve) => setTimeout(() => resolve(null), 2500))
    ]);

    attendance.checkOutTime = now;
    attendance.checkOutLat = safeLat;
    attendance.checkOutLng = safeLng;
    attendance.checkOutPlace = place || 'Position Captured';
    attendance.checkOutAccuracy = safeAccuracy;

    if (attendance.isOnLunchBreak && attendance.lunchBreakStart) {
      attendance.lunchBreakEnd = now;
      const lunchMs = Math.max(0, now.getTime() - new Date(attendance.lunchBreakStart).getTime());
      attendance.lunchBreakMinutes = Math.round(lunchMs / 60000);
      attendance.isOnLunchBreak = false;
    }

    // Calculate working hours and add to previously accumulated hours
    const workingHoursMs = Math.max(0, attendance.checkOutTime - attendance.checkInTime);
    const rawSessionHours = workingHoursMs / (1000 * 60 * 60);
    const currentSessionHours = Number.isFinite(rawSessionHours) ? parseFloat(rawSessionHours.toFixed(2)) : 0;
    attendance.workingHours = parseFloat(((attendance.workingHours || 0) + currentSessionHours).toFixed(2));

    const shiftStartStr = attendance.shiftStartTime || attendance.shift?.startTime;
    const shiftEndStr = attendance.shiftEndTime || attendance.shift?.endTime;
    const currentMins = getISTMinutes(now);
    const shiftStartMins = toMins(shiftStartStr);
    const shiftEndMins = toMins(shiftEndStr);

    const isNight = shiftStartMins !== null && shiftEndMins !== null && shiftStartMins > shiftEndMins;

    if (shiftEndMins !== null) {
      if (isNight) {
        if (currentMins < shiftEndMins) {
          attendance.isEarlyCheckout = false;
        } else if (shiftStartMins !== null && currentMins >= shiftStartMins) {
          attendance.isEarlyCheckout = true;
        } else {
          attendance.isEarlyCheckout = false;
        }
      } else {
        if (currentMins < shiftEndMins) {
          attendance.isEarlyCheckout = true;
        } else {
          attendance.isEarlyCheckout = false;
        }
      }
    }

    // Update status based on working hours
    if (attendance.workingHours < 4) {
      attendance.status = 'half-day';
      attendance.isHalfDay = true;
    } else {
      attendance.isHalfDay = false;
      if (attendance.isLate) {
        attendance.status = 'late';
      } else {
        attendance.status = 'present';
      }
    }

    // Explicitly mark workingHours as modified to skip the pre-save recalculation hook
    attendance.markModified('workingHours');

    const newPunch = {
      type: 'out',
      time: now,
      lat: safeLat,
      lng: safeLng,
      place: attendance.checkOutPlace,
      accuracy: safeAccuracy
    };
    if (!attendance.punches) {
      attendance.punches = [];
    }
    attendance.punches.push(newPunch);

    await attendance.save();
    clearAttendanceReportCache();

    res.json({ success: true, data: attendance });
  } catch (error) {
    console.error('Check-out error:', error);
    res.status(500).json({ success: false, message: error.message });
  }
};

/**
 * Start 45-minute lunch break during active shift
 */
export const startLunchBreak = async (req, res) => {
  try {
    const inspectorId = req.user._id;
    const now = new Date();
    const today = getISTToday();

    let attendance = await Attendance.findOne({
      inspector: inspectorId,
      date: { $gte: today },
      checkInTime: { $exists: true, $ne: null },
      checkOutTime: null
    });

    if (!attendance) {
      attendance = await Attendance.findOne({
        inspector: inspectorId,
        checkInTime: { $exists: true, $ne: null },
        checkOutTime: null
      }).sort({ date: -1, checkInTime: -1 });
    }

    if (!attendance) {
      return res.status(400).json({ success: false, message: 'Please check in first before starting lunch break' });
    }

    if (attendance.isOnLunchBreak) {
      return res.status(400).json({ success: false, message: 'Lunch break is already active' });
    }

    if (attendance.lunchBreakStart && attendance.lunchBreakEnd) {
      return res.status(400).json({ success: false, message: 'Lunch break already taken for this shift' });
    }

    attendance.lunchBreakStart = now;
    attendance.lunchBreakEnd = null;
    attendance.isOnLunchBreak = true;
    attendance.punches = attendance.punches || [];
    attendance.punches.push({
      type: 'lunch-start',
      time: now,
      place: 'Lunch Break Started (45 mins)'
    });

    await attendance.save();
    res.json({ success: true, data: attendance });
  } catch (error) {
    console.error('Start lunch break error:', error);
    res.status(500).json({ success: false, message: error.message });
  }
};

/**
 * End lunch break during active shift
 */
export const endLunchBreak = async (req, res) => {
  try {
    const inspectorId = req.user._id;
    const now = new Date();
    const today = getISTToday();

    let attendance = await Attendance.findOne({
      inspector: inspectorId,
      date: { $gte: today },
      checkInTime: { $exists: true, $ne: null },
      checkOutTime: null
    });

    if (!attendance) {
      attendance = await Attendance.findOne({
        inspector: inspectorId,
        checkInTime: { $exists: true, $ne: null },
        checkOutTime: null
      }).sort({ date: -1, checkInTime: -1 });
    }

    if (!attendance || !attendance.isOnLunchBreak || !attendance.lunchBreakStart) {
      return res.status(400).json({ success: false, message: 'No active lunch break found' });
    }

    attendance.lunchBreakEnd = now;
    const lunchMs = Math.max(0, now.getTime() - new Date(attendance.lunchBreakStart).getTime());
    attendance.lunchBreakMinutes = Math.round(lunchMs / 60000);
    attendance.isOnLunchBreak = false;
    attendance.punches = attendance.punches || [];
    attendance.punches.push({
      type: 'lunch-end',
      time: now,
      place: `Lunch Break Ended (${attendance.lunchBreakMinutes} mins)`
    });

    await attendance.save();
    res.json({ success: true, data: attendance });
  } catch (error) {
    console.error('End lunch break error:', error);
    res.status(500).json({ success: false, message: error.message });
  }
};

/**
 * Get today's status for the inspector
 */
export const getMyStatus = async (req, res) => {
  try {
    const inspectorId = req.user._id;
    let tenantId = req.user.tenantId;
    if (!tenantId) {
      try {
        const Tenant = mongoose.model('Tenant');
        const firstTenant = await Tenant.findOne({ isActive: true }) || await Tenant.findOne();
        if (firstTenant) {
          tenantId = firstTenant._id;
        }
      } catch (err) {
        console.warn('Could not resolve fallback tenantId:', err.message);
      }
    }

    console.log('getMyStatus - inspectorId:', inspectorId, 'tenantId:', tenantId);

    const today = getISTToday();
    const now = new Date();
    const todayIstKey = getISTDateKey(now);

    // Auto-close any open shift >= 19h old before computing live status
    const autoClosedNow = await autoCloseStaleCheckIns(inspectorId, now);

    // Prioritize any currently open check-in (< 19h, includes shift + OT hours & cross-midnight night shifts)
    let attendance = await Attendance.findOne({
      inspector: inspectorId,
      checkInTime: { $exists: true, $ne: null },
      checkOutTime: null
    }).sort({ checkInTime: -1, date: -1 });

    // Fallback to today's active/manually checked-out record (exclude autoClosed so check-in enables immediately after 19h)
    if (!attendance) {
      attendance = await Attendance.findOne({
        inspector: inspectorId,
        date: { $gte: today },
        autoClosed: { $ne: true }
      }).sort({ date: -1, checkInTime: -1 });
    }

    let missedCheckoutAlert = null;
    if (attendance && !attendance.checkOutTime && attendance.checkInTime) {
      const inIstKey = getISTDateKey(attendance.checkInTime);
      if (inIstKey < todayIstKey) {
        const inLabel = new Date(attendance.checkInTime).toLocaleString('en-IN', {
          timeZone: 'Asia/Kolkata',
          day: '2-digit',
          month: 'short',
          hour: '2-digit',
          minute: '2-digit',
          hour12: true
        });
        const unlockAtLabel = new Date(new Date(attendance.checkInTime).getTime() + AUTO_CLOSE_MS).toLocaleTimeString('en-IN', {
          timeZone: 'Asia/Kolkata',
          hour: '2-digit',
          minute: '2-digit',
          hour12: true
        });
        missedCheckoutAlert = `You didn't check out yesterday (checked in ${inLabel}). Please check out first — today's Check-In enables automatically at ${unlockAtLabel} (19 hrs after check-in).`;
      }
    } else if (!attendance) {
      const recentAutoClosed = autoClosedNow[0] || await Attendance.findOne({
        inspector: inspectorId,
        autoClosed: true,
        updatedAt: { $gte: new Date(now.getTime() - 48 * 60 * 60 * 1000) }
      }).sort({ checkInTime: -1 });
      if (recentAutoClosed) {
        const prevLabel = new Date(recentAutoClosed.checkInTime || recentAutoClosed.date).toLocaleDateString('en-IN', {
          timeZone: 'Asia/Kolkata',
          day: '2-digit',
          month: 'short'
        });
        missedCheckoutAlert = `You didn't check out yesterday (${prevLabel}) — previous shift was auto-closed after 19 hours. Check-In is now enabled for today!`;
      }
    }

    // Auto Shift Detection for "Potential" shift if not checked in
    let shift = null;
    if (attendance && attendance.shift) {
      shift = await Shift.findById(attendance.shift);
    } else {
      const allShifts = tenantId ? await Shift.find({ tenantId, isActive: true }) : await Shift.find({ isActive: true });
      const currentMins = getISTMinutes(now);
      console.log(`getMyStatus - current IST mins: ${currentMins}, shifts found: ${allShifts.length}`);
      shift = findShiftByTime(currentMins, allShifts, 30, inspectorId);

      if (!shift && tenantId) {
        shift = await Shift.findOne({
          tenantId,
          assignedInspectors: inspectorId,
          isActive: true
        });
      }
      if (!shift && tenantId) {
        shift = await Shift.findOne({ tenantId, isActive: true });
      }
      if (!shift) {
        shift = await Shift.findOne({ isActive: true });
      }
    }

    // 8-hour cooldown after check-out before Check-In reappears (bypassed if auto-closed after 19h)
    const CHECKIN_COOLDOWN_MS = 8 * 60 * 60 * 1000;
    let nextCheckInAt = null;
    let checkInCooldownRemainingMs = 0;
    if (attendance && attendance.checkOutTime && !attendance.autoClosed) {
      const checkOutMs = new Date(attendance.checkOutTime).getTime();
      const unlockMs = checkOutMs + CHECKIN_COOLDOWN_MS;
      if (now.getTime() < unlockMs) {
        checkInCooldownRemainingMs = unlockMs - now.getTime();
        nextCheckInAt = new Date(unlockMs).toISOString();
      }
    }

    let canCheckIn = !!shift && (!attendance || !attendance.checkInTime || (!!attendance.checkOutTime && checkInCooldownRemainingMs === 0));
    let canCheckOut = !!attendance && !!attendance.checkInTime && !attendance.checkOutTime;
    const isOnLunchBreak = !!(canCheckOut && attendance?.isOnLunchBreak);
    const lunchBreakTaken = !!(attendance?.lunchBreakStart && attendance?.lunchBreakEnd);
    const lunchElapsedSeconds = isOnLunchBreak && attendance?.lunchBreakStart
      ? Math.max(0, Math.floor((now.getTime() - new Date(attendance.lunchBreakStart).getTime()) / 1000))
      : 0;

    res.json({
      success: true,
      data: {
        shift,
        attendance,
        canCheckIn,
        canCheckOut,
        nextCheckInAt,
        checkInCooldownRemainingMs,
        missedCheckoutAlert,
        isOnLunchBreak,
        lunchBreakTaken,
        lunchElapsedSeconds
      }
    });
  } catch (error) {
    console.error('getMyStatus error:', error);
    res.status(500).json({ success: false, message: error.message });
  }
};

/**
 * Get personal attendance history (Renamed to fulfill getMyHistory requests)
 */
export const getMyHistory = async (req, res) => {
  try {
    const { page = 1, limit = 10 } = req.query;
    const skip = (page - 1) * limit;

    const userId = req.user._id;
    console.log('=== getMyHistory ===');
    console.log('User:', req.user.firstName, req.user.lastName);
    console.log('userId:', userId);

    const history = await Attendance.find({ inspector: userId })
      .populate('shift', 'name displayName startTime endTime')
      .sort({ date: -1 })
      .skip(skip)
      .limit(parseInt(limit));

    const total = await Attendance.countDocuments({ inspector: userId });

    console.log('Found history records:', total);

    res.json({
      success: true,
      data: {
        history,
        pagination: {
          total,
          page: parseInt(page),
          limit: parseInt(limit),
          pages: Math.ceil(total / limit)
        }
      }
    });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

/**
 * Get monthly attendance summary and day-by-day working hours log for user
 */
export const getMyMonthlySummary = async (req, res) => {
  try {
    const isElevated = ['admin', 'superadmin'].includes(req.user.role);
    const targetUserId = (req.query.inspectorId && isElevated)
      ? req.query.inspectorId
      : req.user._id;

    const now = new Date();
    const month = parseInt(req.query.month) || (now.getMonth() + 1); // 1-indexed (1 to 12)
    const year = parseInt(req.query.year) || now.getFullYear();

    // Start and end of month in IST
    const startOfMonth = new Date(year, month - 1, 1, 0, 0, 0, 0);
    const endOfMonth = new Date(year, month, 0, 23, 59, 59, 999);

    const userObjId = mongoose.Types.ObjectId.isValid(targetUserId)
      ? new mongoose.Types.ObjectId(String(targetUserId))
      : null;

    const inspectorCondition = userObjId
      ? { $in: [targetUserId, String(targetUserId), userObjId] }
      : targetUserId;

    // Fetch records for the selected month
    const records = await Attendance.find({
      inspector: inspectorCondition,
      $or: [
        { date: { $gte: startOfMonth, $lte: endOfMonth } },
        { checkInTime: { $gte: startOfMonth, $lte: endOfMonth } }
      ]
    })
      .populate('shift', 'name displayName startTime endTime')
      .sort({ date: -1 })
      .lean();

    let totalWorkingHours = 0;
    let presentDays = 0;
    let halfDays = 0;
    let lateDays = 0;
    let earlyCheckoutDays = 0;

    const formattedRecords = records.map(r => {
      let hours = r.workingHours || 0;
      // If currently checked in and hasn't checked out today, compute live working hours
      if (r.checkInTime && !r.checkOutTime) {
        const checkInDate = new Date(r.checkInTime);
        const liveHours = Math.max(0, (Date.now() - checkInDate.getTime()) / (1000 * 60 * 60));
        hours = parseFloat(liveHours.toFixed(2));
      } else if (typeof hours === 'number') {
        hours = parseFloat(hours.toFixed(2));
      }

      totalWorkingHours += hours;

      if (r.status === 'present' || r.checkInTime) {
        presentDays++;
      }
      if (r.isHalfDay || r.status === 'half-day') {
        halfDays++;
      }
      if (r.isLate) {
        lateDays++;
      }
      if (r.isEarlyCheckout) {
        earlyCheckoutDays++;
      }

      return {
        ...r,
        workingHours: hours
      };
    });

    totalWorkingHours = parseFloat(totalWorkingHours.toFixed(2));
    const avgDailyHours = presentDays > 0 ? parseFloat((totalWorkingHours / presentDays).toFixed(2)) : 0;
    const daysInMonth = new Date(year, month, 0).getDate();
    const isCurrentMonth = (year === now.getFullYear() && month === (now.getMonth() + 1));
    const currentDay = isCurrentMonth ? now.getDate() : daysInMonth;

    // Count weekdays (excluding Sundays) as working days up to currentDay
    let workingDaysSoFar = 0;
    let totalWorkingDaysInMonth = 0;
    for (let d = 1; d <= daysInMonth; d++) {
      const dayOfWeek = new Date(year, month - 1, d).getDay();
      if (dayOfWeek !== 0) { // Exclude Sundays
        totalWorkingDaysInMonth++;
        if (d <= currentDay) {
          workingDaysSoFar++;
        }
      }
    }

    const attendanceRate = workingDaysSoFar > 0
      ? Math.min(100, Math.round((presentDays / workingDaysSoFar) * 100))
      : (currentDay > 0 ? Math.min(100, Math.round((presentDays / currentDay) * 100)) : 0);

    const targetMonthlyHours = totalWorkingDaysInMonth * 8; // 8 hours per working day
    const expectedHoursSoFar = workingDaysSoFar * 8;

    const monthNames = [
      'January', 'February', 'March', 'April', 'May', 'June',
      'July', 'August', 'September', 'October', 'November', 'December'
    ];

    res.json({
      success: true,
      data: {
        month,
        year,
        monthName: monthNames[month - 1] || 'Current Month',
        totalWorkingHours,
        targetMonthlyHours,
        expectedHoursSoFar,
        presentDays,
        halfDays,
        lateDays,
        earlyCheckoutDays,
        avgDailyHours,
        daysInMonth,
        currentDay,
        workingDaysSoFar,
        totalWorkingDaysInMonth,
        attendanceRate,
        records: formattedRecords
      }
    });
  } catch (error) {
    console.error('getMyMonthlySummary error:', error);
    res.status(500).json({ success: false, message: error.message });
  }
};

/**
 * Legacy Compatibility: getMyAttendance (requested by attendanceRoutes.js)
 */
export const getMyAttendance = getMyHistory;

/**
 * Legacy Compatibility: Export attendance report (requested by attendanceRoutes.js)
 */
export const exportAttendance = async (req, res) => {
  try {
    const { startDate, endDate } = req.query;
    const tenantId = req.user.tenantId;

    // Parse dates in local timezone
    const parseLocalDate = (dateStr) => {
      const parts = dateStr.split('-').map(Number);
      return new Date(parts[0], parts[1] - 1, parts[2]);
    };

    const query = { tenantId };
    if (startDate && endDate) {
      const start = parseLocalDate(startDate);
      const end = parseLocalDate(endDate);
      start.setHours(0, 0, 0, 0);
      end.setHours(23, 59, 59, 999);
      query.date = { $gte: start, $lte: end };
    }

    const logs = await Attendance.find(query)
      .populate('inspector', 'firstName lastName email')
      .populate('shift', 'name displayName startTime endTime')
      .sort({ date: 1 });

    const workbook = XLSX.utils.book_new();
    const worksheet = XLSX.utils.json_to_sheet(logs.map(att => ({
      Date: att.date.toISOString().split('T')[0],
      Inspector: `${att.inspector?.firstName || ''} ${att.inspector?.lastName || ''}`,
      Email: att.inspector?.email || 'N/A',
      Shift: att.shift?.displayName || 'N/A',
      CheckIn: att.checkInTime ? att.checkInTime.toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: true, timeZone: 'Asia/Kolkata' }) : 'N/A',
      CheckOut: att.checkOutTime ? att.checkOutTime.toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: true, timeZone: 'Asia/Kolkata' }) : 'N/A',
      WorkingHours: att.workingHours,
      Status: att.status,
      Late: att.isLate ? 'Yes' : 'No'
    })));

    XLSX.utils.book_append_sheet(workbook, worksheet, 'Attendance');
    const buffer = XLSX.write(workbook, { bookType: 'xlsx', type: 'buffer' });

    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.setHeader('Content-Disposition', 'attachment; filename=attendance_report.xlsx');
    res.send(buffer);
  } catch (error) {
    console.error('Export error:', error);
    res.status(500).json({ success: false, message: error.message });
  }
};

/**
 * Legacy Compatibility: getAttendance (requested by attendanceRoutes.js)
 */
const getAccessibleAttendanceTenantIds = async (reqUser) => {
  if (!reqUser) return [];
  if (hasAllTenantsAttendanceAccess(reqUser)) return null; // null = all tenants
  const tenantId = reqUser.tenantId;
  if (!tenantId) return [];
  const idSet = new Set([String(tenantId)]);
  try {
    const relatedForms = await mongoose.model('Form').find({
      $or: [
        { tenantId },
        { sharedWithTenants: tenantId },
        { 'chassisTenantAssignments.assignedTenants': tenantId },
        { 'chassisTenantAssignments.assignedTenants': String(tenantId) }
      ]
    }).select('tenantId sharedWithTenants chassisTenantAssignments.assignedTenants').lean();
    for (const f of relatedForms) {
      if (f.tenantId) idSet.add(String(f.tenantId));
      if (Array.isArray(f.sharedWithTenants)) f.sharedWithTenants.forEach((t) => { if (t) idSet.add(String(t)); });
      if (Array.isArray(f.chassisTenantAssignments)) {
        f.chassisTenantAssignments.forEach((a) => {
          if (Array.isArray(a?.assignedTenants)) a.assignedTenants.forEach((t) => { if (t) idSet.add(String(t)); });
        });
      }
    }
  } catch (e) {
    console.warn('getAccessibleAttendanceTenantIds error:', e.message);
  }
  return Array.from(idSet)
    .filter((id) => mongoose.Types.ObjectId.isValid(id))
    .map((id) => new mongoose.Types.ObjectId(id));
};

const buildAttendanceExprFilter = (accessibleTenantIds, start, end) => {
  const andConds = [];
  if (accessibleTenantIds !== null) {
    const strIds = [...new Set((accessibleTenantIds || []).map((id) => String(id)))];
    if (strIds.length === 0) return { _id: null };
    andConds.push({ $in: [{ $toString: '$tenantId' }, strIds] });
  }
  if (start || end) {
    const dateExpr = { $convert: { input: '$date', to: 'date', onError: null, onNull: null } };
    if (start) andConds.push({ $gte: [dateExpr, start] });
    if (end) andConds.push({ $lte: [dateExpr, end] });
  }
  if (andConds.length === 0) return {};
  return { $expr: andConds.length === 1 ? andConds[0] : { $and: andConds } };
};

export const getAttendance = async (req, res) => {
  try {
    const { startDate, endDate, inspectorId, status } = req.query;
    const tenantIds = await getAccessibleAttendanceTenantIds(req.user);

    console.log('getAttendance - startDate:', startDate, 'endDate:', endDate, 'accessibleTenants:', tenantIds === null ? 'ALL' : tenantIds.length);

    // Parse dates in local timezone (matching how Attendance.date is stored)
    const parseLocalDate = (dateStr) => {
      const parts = dateStr.split('-').map(Number);
      return new Date(parts[0], parts[1] - 1, parts[2]);
    };

    const now = new Date();
    const start = startDate ? parseLocalDate(startDate) : new Date(now.getFullYear(), now.getMonth(), 1);
    const end = endDate ? parseLocalDate(endDate) : new Date(now.getFullYear(), now.getMonth() + 1, 0);
    start.setHours(0, 0, 0, 0);
    end.setHours(23, 59, 59, 999);

    const query = {
      ...buildAttendanceExprFilter(tenantIds, start, end)
    };
    if (inspectorId) query.inspector = inspectorId;
    if (status) query.status = status;

    console.log('getAttendance - date range:', start.toISOString(), 'to', end.toISOString());
    console.log('getAttendance - full query:', JSON.stringify(query));

    const logs = await Attendance.find(query)
      .populate('inspector', 'firstName lastName username email')
      .populate('shift', 'name displayName')
      .sort({ date: -1 });

    console.log('getAttendance - found logs:', logs.length);
    if (logs.length > 0) {
      console.log('getAttendance - first log date:', logs[0].date);
      console.log('getAttendance - first log inspector:', logs[0].inspector);
    }

    res.json({ success: true, logs });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

/**
 * Legacy Compatibility: getAttendanceSummary (requested by attendanceRoutes.js)
 */
export const getAttendanceSummary = async (req, res) => {
  try {
    const today = getISTToday();
    const accessibleTenantIds = await getAccessibleAttendanceTenantIds(req.user);
    const tenantClause = accessibleTenantIds === null
      ? {}
      : { tenantId: accessibleTenantIds.length > 1 ? { $in: accessibleTenantIds } : (accessibleTenantIds[0] || req.user.tenantId) };
    const query = { ...tenantClause, date: { $gte: today } };

    const [totalUsers, present, late, halfDay] = await Promise.all([
      Attendance.countDocuments(query),
      Attendance.countDocuments({ ...query, status: 'present' }),
      Attendance.countDocuments({ ...query, status: 'late' }),
      Attendance.countDocuments({ ...query, status: 'half-day' })
    ]);

    res.json({
      success: true,
      data: { totalUsers, present, late, halfDay, absent: Math.max(0, totalUsers - present - late - halfDay) }
    });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

/**
 * Legacy Compatibility: getAttendanceUsers (requested by attendanceRoutes.js)
 */
export const getAttendanceUsers = async (req, res) => {
  try {
    const accessibleTenantIds = await getAccessibleAttendanceTenantIds(req.user);
    const tenantFilter = accessibleTenantIds === null
      ? {}
      : { tenantId: accessibleTenantIds.length > 1 ? { $in: accessibleTenantIds } : (accessibleTenantIds[0] || req.user.tenantId) };
    const logs = await Attendance.find(tenantFilter)
      .populate('inspector', 'firstName lastName email')
      .sort({ date: -1 });
    res.json({ success: true, users: logs }); // Old logic returned logs here
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

/**
 * Heartbeat (requested by attendanceRoutes.js)
 */
export const updateLastActive = async (req, res) => {
  try {
    const today = getISTToday();
    const attendance = await Attendance.findOne({
      inspector: req.user._id,
      date: { $gte: today },
      checkOutTime: null
    });

    if (attendance) {
      await attendance.save(); // Just trigger timestamps update or implement lastActive field
    }
    res.json({ success: true });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

/**
 * Login Location (requested by attendanceRoutes.js)
 */
export const updateLoginLocation = async (req, res) => {
  try {
    const { lat, lng, accuracy } = req.body;
    const today = getISTToday();
    const attendance = await Attendance.findOne({
      inspector: req.user._id,
      date: { $gte: today },
      checkOutTime: null
    });

    if (attendance) {
      attendance.checkInLat = lat;
      attendance.checkInLng = lng;
      attendance.checkInAccuracy = accuracy;
      await attendance.save();
    }
    res.json({ success: true });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

/**
 * Send OTP for attendance verification
 */
export const sendAttendanceOTP = async (req, res) => {
  try {
    const user = req.user;
    const mobile = user.mobile;

    if (!mobile) {
      return res.status(400).json({ success: false, message: 'No mobile number registered' });
    }

    // Generate 4-digit OTP
    const otp = Math.floor(1000 + Math.random() * 9000).toString();

    // Save OTP to user
    user.attendanceOTP = otp;
    await user.save();

    // Send OTP via SMS
    const result = await smsService.sendOTP(mobile, otp);

    if (!result.success) {
      return res.status(500).json({ success: false, message: 'Failed to send OTP' });
    }

    res.json({ success: true, message: 'OTP sent to your mobile number' });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

/**
 * Create attendance record (Admin/HR)
 */
export const createAttendance = async (req, res) => {
  try {
    if (!canUserEditAttendanceTime(req.user)) {
      return res.status(403).json({ success: false, message: 'Not authorized to create attendance records' });
    }
    const { userId, date, status, checkIn, checkOut, workingHours } = req.body;
    const requesterTenantId = req.user.tenantId;
    const accessibleTenantIds = await getAccessibleAttendanceTenantIds(req.user);

    console.log('createAttendance - received:', { userId, date, status, checkIn, checkOut, workingHours });

    // Validate required fields
    if (!userId || !date || !status) {
      return res.status(400).json({ success: false, message: 'Missing required fields: userId, date, status' });
    }

    // Resolve user - handle both ObjectId and name string across accessible tenants
    let targetUser = null;
    if (mongoose.Types.ObjectId.isValid(userId)) {
      targetUser = await User.findById(userId).select('_id tenantId');
    } else {
      const nameParts = userId.trim().split(' ');
      const firstName = nameParts[0] || '';
      const lastName = nameParts.slice(1).join(' ') || '';

      targetUser = await User.findOne({
        ...(accessibleTenantIds === null ? {} : { tenantId: { $in: accessibleTenantIds } }),
        $or: [
          { firstName, lastName },
          { username: userId }
        ]
      }).select('_id tenantId');
    }

    if (!targetUser) {
      return res.status(404).json({ success: false, message: `User "${userId}" not found` });
    }

    if (accessibleTenantIds !== null && targetUser.tenantId) {
      const allowedSet = new Set(accessibleTenantIds.map((t) => String(t)));
      if (!allowedSet.has(String(targetUser.tenantId))) {
        return res.status(403).json({ success: false, message: 'Not authorized to manage attendance for this user' });
      }
    }

    const resolvedUserId = targetUser._id;
    const tenantId = targetUser.tenantId || requesterTenantId;

    // Parse date
    const parseLocalDate = (dateStr) => {
      const parts = dateStr.split('-').map(Number);
      return new Date(Date.UTC(parts[0], parts[1] - 1, parts[2], 0, 0, 0, 0));
    };

    const attendanceDate = parseLocalDate(date);

    // Check if attendance already exists for this user and date
    let attendance = await Attendance.findOne({
      inspector: resolvedUserId,
      date: { $gte: attendanceDate, $lt: new Date(attendanceDate.getTime() + 24 * 60 * 60 * 1000) }
    });

    // Prepare attendance data
    const attendanceData = {
      inspector: resolvedUserId,
      tenantId,
      date: attendanceDate,
      status: status || 'present',
      isPresent: status === 'present' || status === 'late' || status === 'half-day'
    };

    // Handle shift type with check-in/check-out times
    if ((status === 'shift' || status === 'present' || status === 'half-day') && checkIn && checkOut) {
      // Parse ISO datetime strings (e.g., "2026-06-03T09:03")
      const checkInTime = new Date(checkIn);
      const checkOutTime = new Date(checkOut);

      if (!isNaN(checkInTime.getTime()) && !isNaN(checkOutTime.getTime())) {
        attendanceData.checkInTime = checkInTime;
        attendanceData.checkOutTime = checkOutTime;

        // Calculate working hours
        const workingHoursMs = Math.max(0, checkOutTime - checkInTime);
        attendanceData.workingHours = Math.round((workingHoursMs / (1000 * 60 * 60)) * 100) / 100;

        // Handle provided shift name or auto-detect
        if (req.body.shift) {
          const resolvedShift = await resolveShiftMetadata(tenantId, req.body.shift);
          if (resolvedShift.shiftId) attendanceData.shift = resolvedShift.shiftId;
          attendanceData.shiftName = resolvedShift.shiftName;
          if (resolvedShift.shiftStartTime) attendanceData.shiftStartTime = resolvedShift.shiftStartTime;
          if (resolvedShift.shiftEndTime) attendanceData.shiftEndTime = resolvedShift.shiftEndTime;
        } else {
          // Auto-detect shift based on check-in time
          const allShifts = await Shift.find({ tenantId, isActive: true });
          const currentMins = checkInTime.getHours() * 60 + checkInTime.getMinutes();

          const toMins = (t) => {
            if (!t) return null;
            const [h, m] = t.split(':').map(Number);
            return h * 60 + m;
          };

          const shift = allShifts.find(s => {
            const startMins = toMins(s.startTime);
            const shiftEndMins = toMins(s.endTime);
            const isNight = s.isNightShift || startMins > shiftEndMins;
            const bufferedStart = (startMins - 15 + 1440) % 1440;

            if (isNight) {
              return currentMins >= bufferedStart || currentMins < shiftEndMins;
            }
            return currentMins >= bufferedStart && currentMins < shiftEndMins;
          });

          if (shift) {
            attendanceData.shift = shift._id;
            attendanceData.shiftName = shift.displayName || shift.name;
            attendanceData.shiftStartTime = shift.startTime;
            attendanceData.shiftEndTime = shift.endTime;
          } else {
            // Default shift name when no shift found
            attendanceData.shiftName = 'General';
          }
        }
      }
    }

    if (attendance) {
      // Update existing attendance
      Object.assign(attendance, attendanceData);
      await attendance.save();
      console.log('createAttendance - updated:', attendance);
    } else {
      // Create new attendance
      attendance = await Attendance.create(attendanceData);
      console.log('createAttendance - created:', attendance);
    }

    clearAttendanceReportCache();

    // Populate and return
    const populated = await Attendance.findById(attendance._id)
      .populate('inspector', 'firstName lastName email username')
      .populate('shift', 'name displayName startTime endTime');

    res.status(201).json({ success: true, data: populated });
  } catch (error) {
    console.error('createAttendance error:', error);
    res.status(500).json({ success: false, message: error.message });
  }
};

/**
 * Fetch all inspectors, admins, and subadmins in current tenant
 */
export const getInspectors = async (req, res) => {
  try {
    const reqTenantId = req.user.tenantId ? String(req.user.tenantId) : '';
    const tenantIds = await getAccessibleAttendanceTenantIds(req.user);
    const tenantFilter = tenantIds === null
      ? {}
      : { tenantId: tenantIds.length > 1 ? { $in: tenantIds } : (tenantIds[0] || req.user.tenantId) };

    const tenantFormsMap = new Map();
    if (reqTenantId && !hasAllTenantsAttendanceAccess(req.user)) {
      const relatedForms = await mongoose.model('Form').find({
        $or: [
          { tenantId: req.user.tenantId },
          { sharedWithTenants: req.user.tenantId },
          { 'chassisTenantAssignments.assignedTenants': req.user.tenantId },
          { 'chassisTenantAssignments.assignedTenants': reqTenantId }
        ]
      }).select('title tenantId sharedWithTenants chassisTenantAssignments.assignedTenants').lean();
      for (const f of relatedForms) {
        const tIds = new Set();
        if (f.tenantId) tIds.add(String(f.tenantId));
        if (Array.isArray(f.sharedWithTenants)) f.sharedWithTenants.forEach((t) => { if (t) tIds.add(String(t)); });
        if (Array.isArray(f.chassisTenantAssignments)) {
          f.chassisTenantAssignments.forEach((a) => {
            if (Array.isArray(a?.assignedTenants)) a.assignedTenants.forEach((t) => { if (t) tIds.add(String(t)); });
          });
        }
        tIds.forEach((tid) => {
          if (!tenantFormsMap.has(tid)) tenantFormsMap.set(tid, new Set());
          if (f.title) tenantFormsMap.get(tid).add(f.title);
        });
      }
    }

    const users = await User.find({
      ...tenantFilter,
      isActive: true,
      role: { $in: ['inspector', 'admin', 'subadmin', 'superadmin'] }
    })
      .select('firstName lastName username email role tenantId')
      .populate('tenantId', 'name companyName')
      .lean();

    const enriched = users.map((u) => {
      const uTid = String(u.tenantId?._id || u.tenantId || '');
      const isOwnTenant = !reqTenantId || uTid === reqTenantId;
      const tName = u.tenantId?.name || u.tenantId?.companyName || '';
      const forms = tenantFormsMap.get(uTid) ? Array.from(tenantFormsMap.get(uTid)) : [];
      return {
        ...u,
        isOwnTenant,
        tenantName: tName,
        assignedForms: forms
      };
    });

    res.json({ success: true, data: enriched });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

/**
 * Swap inspector responses and log in SwapLog
 */
/**
 * Swap responses between two inspectors
 * POST /api/attendance/swap-responses
 */
export const swapResponses = async (req, res) => {
  try {
    const {
      sourceUserId,
      targetUserId,
      sourceDate,
      targetDate,
      formId,
      quantities
    } = req.body;

    console.log('🔄 [SWAP] Request received:', {
      sourceUserId,
      targetUserId,
      sourceDate,
      targetDate,
      formId,
      quantities
    });

    // ─── 1. VALIDATE INPUTS ──────────────────────────────────────────
    if (!sourceUserId || !targetUserId || !sourceDate || !targetDate || !formId || !quantities) {
      return res.status(400).json({
        success: false,
        message: 'Missing required fields'
      });
    }

    // Check if users exist
    const [sourceUser, targetUser] = await Promise.all([
      User.findById(sourceUserId),
      User.findById(targetUserId)
    ]);

    if (!sourceUser) {
      return res.status(404).json({ success: false, message: 'Source user not found' });
    }
    if (!targetUser) {
      return res.status(404).json({ success: false, message: 'Target user not found' });
    }

    // ─── 2. BUILD DATE RANGES ──────────────────────────────────────────
    const sourceStartDate = new Date(sourceDate);
    sourceStartDate.setHours(0, 0, 0, 0);
    const sourceEndDate = new Date(sourceDate);
    sourceEndDate.setHours(23, 59, 59, 999);

    const targetStartDate = new Date(targetDate);
    targetStartDate.setHours(0, 0, 0, 0);
    const targetEndDate = new Date(targetDate);
    targetEndDate.setHours(23, 59, 59, 999);

    // ─── 3. GET FORM ──────────────────────────────────────────────────
    const form = await Form.findOne({ id: formId }).lean();
    if (!form) {
      return res.status(404).json({ success: false, message: 'Form not found' });
    }

    // ─── 4. GET SOURCE USER'S RESPONSES ──────────────────────────────
    const sourceQuery = {
      questionId: formId,
      createdBy: sourceUserId,
      createdAt: { $gte: sourceStartDate, $lte: sourceEndDate },
      isSectionSubmit: { $ne: true }
    };

    const sourceResponses = await Response.find(sourceQuery).lean();
    console.log(`🔄 [SWAP] Found ${sourceResponses.length} responses for source user on ${sourceDate}`);

    if (sourceResponses.length === 0) {
      return res.status(400).json({
        success: false,
        message: `No responses found for source user on ${sourceDate}`
      });
    }

    // ─── 5. CATEGORIZE RESPONSES BY STATUS ────────────────────────────
    const getResponseStatus = (answers) => {
      const answersObj = answers instanceof Map ? Object.fromEntries(answers) : answers;
      const formChassisMap = {};
      // ✅ First, check if there's a chassis answer with status
      const chassisId = formChassisMap[formId]; // You need to pass this
      if (chassisId && answersObj[chassisId]) {
        const chassisAnswer = answersObj[chassisId];
        if (typeof chassisAnswer === 'object' && chassisAnswer.status) {
          const s = String(chassisAnswer.status).toLowerCase().trim();
          if (s === 'rejected') return 'Rejected';
          if (s === 'rework' || s === 'rework pending') return 'Rework QC Pending';
          if (s === 'rework completed' || s === 'rework accepted') return 'Rework QC Completed';
          if (s === 'accepted' || s === 'direct ok' || s === 'verified') return 'Direct Ok';
        }
        if (typeof chassisAnswer === 'string') {
          const s = chassisAnswer.toLowerCase().trim();
          if (s === 'rejected') return 'Rejected';
          if (s === 'rework' || s === 'rework pending') return 'Rework QC Pending';
          if (s === 'rework completed' || s === 'rework accepted') return 'Rework QC Completed';
          if (s === 'accepted' || s === 'direct ok' || s === 'verified') return 'Direct Ok';
        }
      }
      // Extract all values
      const extractAllValues = (obj, depth = 0) => {
        const values = [];
        if (depth > 5) return values;
        if (obj === null || obj === undefined) return values;
        if (typeof obj === 'string') {
          if (obj.trim()) values.push(obj.trim());
        } else if (Array.isArray(obj)) {
          obj.forEach(item => values.push(...extractAllValues(item, depth + 1)));
        } else if (typeof obj === 'object') {
          const statusFields = ['status', 'reviewOption', 'review', 'option', 'value', 'text', 'label', 'answer'];
          for (const field of statusFields) {
            if (obj[field] && typeof obj[field] === 'string') {
              values.push(obj[field]);
            }
          }
          Object.values(obj).forEach(val => {
            if (typeof val === 'string' || typeof val === 'object') {
              values.push(...extractAllValues(val, depth + 1));
            }
          });
        }
        return values;
      };

      const allValues = extractAllValues(answersObj);

      // ✅ Priority 1: Rejected
      for (const value of allValues) {
        if (!value) continue;
        const str = String(value).toLowerCase().trim();
        if (!str) continue;
        if (str === 'rejected' || str === 'reject' || str === 'no' || str === 'nok' || str === 'fail' || str === 'failed') {
          return 'Rejected';
        }
      }

      // ✅ Priority 2: Rework QC Pending
      for (const value of allValues) {
        if (!value) continue;
        const str = String(value).toLowerCase().trim();
        if (!str) continue;
        if (str === 'rework' || str === 'rework pending' || str.includes('rework')) {
          return 'Rework QC Pending';
        }
      }

      // ✅ Priority 3: Rework QC Completed
      for (const value of allValues) {
        if (!value) continue;
        const str = String(value).toLowerCase().trim();
        if (!str) continue;
        if (str === 'rework completed' || str === 'rework accepted' || str === 'rework complete' || str === 'done') {
          return 'Rework QC Completed';
        }
      }

      // ✅ Priority 4: Direct Ok
      for (const value of allValues) {
        if (!value) continue;
        const str = String(value).toLowerCase().trim();
        if (!str) continue;
        if (str === 'accepted' || str === 'direct ok' || str === 'directok' || str === 'yes' || str === 'verified' || str === 'ok') {
          return 'Direct Ok';
        }
      }

      return 'Unknown';
    };

    const categorizedResponses = {
      'Direct Ok': [],
      'Rework QC Completed': [],
      'Rework QC Pending': [],
      'Rejected': []
    };

    sourceResponses.forEach(response => {
      const status = getResponseStatus(response.answers);
      if (categorizedResponses[status]) {
        categorizedResponses[status].push(response);
      }
    });

    console.log('🔄 [SWAP] Categorized source responses:', {
      'Direct Ok': categorizedResponses['Direct Ok'].length,
      'Rework QC Completed': categorizedResponses['Rework QC Completed'].length,
      'Rework QC Pending': categorizedResponses['Rework QC Pending'].length,
      'Rejected': categorizedResponses['Rejected'].length
    });

    // ─── 6. SELECT RESPONSES TO SWAP ──────────────────────────────────
    const responsesToSwap = [];
    const statusMap = {
      'Direct Ok': quantities.directOk || 0,
      'Rework QC Completed': quantities.reworkCompleted || 0,
      'Rework QC Pending': quantities.reworkPending || 0,
      'Rejected': quantities.rejected || 0
    };

    console.log('🔄 [SWAP] Requested quantities:', statusMap);

    for (const [status, count] of Object.entries(statusMap)) {
      if (count > 0 && categorizedResponses[status]) {
        const available = categorizedResponses[status];
        if (available.length < count) {
          return res.status(400).json({
            success: false,
            message: `Not enough ${status} responses. Available: ${available.length}, Requested: ${count}`
          });
        }
        const selected = available.slice(0, count);
        responsesToSwap.push(...selected);
        console.log(`🔄 [SWAP] Selected ${selected.length} ${status} responses`);
      }
    }

    if (responsesToSwap.length === 0) {
      return res.status(400).json({
        success: false,
        message: 'No responses selected for swap.'
      });
    }

    console.log(`🔄 [SWAP] Total responses to swap: ${responsesToSwap.length}`);
    const sourceResponseIds = responsesToSwap.map(r => r._id);

    // ─── 7. DELETE TARGET USER'S EXISTING RESPONSES ON TARGET DATE ──
    const deleteTargetQuery = {
      questionId: formId,
      createdBy: targetUserId,
      createdAt: { $gte: targetStartDate, $lte: targetEndDate },
      isSectionSubmit: { $ne: true }
    };

    const deletedTargetResult = await Response.deleteMany(deleteTargetQuery);
    console.log(`🔄 [SWAP] Deleted ${deletedTargetResult.deletedCount} existing responses from target user on ${targetDate}`);

    // ─── 8. CREATE NEW RESPONSES FOR TARGET USER ──────────────────────
    const newResponses = [];

    for (const sourceResponse of responsesToSwap) {
      const originalTime = sourceResponse.createdAt;
      const timeStr = originalTime.toTimeString().split(' ')[0];
      const newCreatedAt = new Date(`${targetDate}T${timeStr}`);

      const newResponseData = {
        ...sourceResponse,
        id: uuidv4(),
        createdBy: targetUserId,
        submittedBy: `${targetUser.firstName} ${targetUser.lastName}`,
        createdAt: newCreatedAt,
        updatedAt: new Date(),
        swappedFrom: sourceUserId,
        swappedAt: new Date(),
      };

      delete newResponseData._id;
      delete newResponseData.__v;

      const saved = await Response.create(newResponseData);
      newResponses.push(saved);
    }

    console.log(`🔄 [SWAP] Created ${newResponses.length} new responses for target user on ${targetDate}`);

    // ─── ✅ 9. DELETE SOURCE RESPONSES (THIS IS THE KEY FIX!) ──────
    const deleteSourceQuery = {
      _id: { $in: sourceResponseIds }
    };

    const deletedSourceResult = await Response.deleteMany(deleteSourceQuery);
    console.log(`🔄 [SWAP] Deleted ${deletedSourceResult.deletedCount} source responses`);

    // ─── 10. LOG THE SWAP ─────────────────────────────────────────────
    try {
      const SwapLog = mongoose.model('SwapLog');
      await SwapLog.create({
        sourceUser: sourceUserId,
        targetUser: targetUserId,
        sourceDate: sourceDate,
        targetDate: targetDate,
        formId: formId,
        swappedResponses: sourceResponseIds,
        newResponses: newResponses.map(r => r._id),
        quantities: {
          directOk: quantities.directOk || 0,
          reworkCompleted: quantities.reworkCompleted || 0,
          reworkPending: quantities.reworkPending || 0,
          rejected: quantities.rejected || 0
        },
        swappedBy: req.user._id,
        tenantId: req.user.tenantId
      });
      console.log('🔄 [SWAP] Swap logged successfully');
    } catch (logError) {
      console.warn('⚠️ [SWAP] Failed to log swap:', logError);
    }

    // ─── 11. RETURN RESPONSE ──────────────────────────────────────────
    res.json({
      success: true,
      message: `Successfully swapped ${responsesToSwap.length} responses from ${sourceUser.firstName} ${sourceUser.lastName} on ${sourceDate} to ${targetUser.firstName} ${targetUser.lastName} on ${targetDate}`,
      data: {
        swappedCount: responsesToSwap.length,
        statusBreakdown: statusMap,
        sourceUser: {
          id: sourceUserId,
          name: `${sourceUser.firstName} ${sourceUser.lastName}`
        },
        targetUser: {
          id: targetUserId,
          name: `${targetUser.firstName} ${targetUser.lastName}`
        }
      }
    });

  } catch (error) {
    console.error('❌ [SWAP] Error:', error);
    res.status(500).json({
      success: false,
      message: 'Failed to swap responses: ' + error.message
    });
  }
};
/**
 * Update attendance time (Admin only)
 * PUT /api/attendance/:id/time
 */
export const updateAttendanceTime = async (req, res) => {
  try {
    if (!canUserEditAttendanceTime(req.user)) {
      return res.status(403).json({
        success: false,
        message: 'Not authorized to update attendance records'
      });
    }
    const { id } = req.params;
    const { checkIn, checkOut, status, shift } = req.body;
    const tenantId = req.user.tenantId;

    console.log('🔧 [updateAttendanceTime] Request received:', { id, checkIn, checkOut, status, shift });

    if (!mongoose.Types.ObjectId.isValid(id)) {
      return res.status(400).json({
        success: false,
        message: 'Invalid attendance record ID'
      });
    }

    // Fetch by _id first so old entries stored with string tenantId or belonging to
    // form-assigned partner tenants (LMPL, Saify, etc.) are always resolved properly.
    const attendance = await Attendance.findById(id);

    if (!attendance) {
      return res.status(404).json({
        success: false,
        message: 'Attendance record not found'
      });
    }

    if (!hasAllTenantsAttendanceAccess(req.user)) {
      const accessibleTenantIds = await getAccessibleAttendanceTenantIds(req.user);
      const allowedSet = new Set((accessibleTenantIds || []).map((t) => String(t)));
      if (attendance.tenantId && !allowedSet.has(String(attendance.tenantId))) {
        return res.status(403).json({
          success: false,
          message: 'Not authorized to update attendance for this tenant'
        });
      }
    }

    console.log('🔧 [updateAttendanceTime] Found attendance:', {
      inspector: attendance.inspector,
      date: attendance.date,
      currentStatus: attendance.status
    });

    // Update check-in time
    if (checkIn !== undefined) {
      if (checkIn === null || checkIn === '') {
        attendance.checkInTime = null;
      } else {
        const parsedCheckIn = new Date(checkIn);
        if (!isNaN(parsedCheckIn.getTime())) {
          attendance.checkInTime = parsedCheckIn;
        }
      }
    }

    // Update check-out time
    if (checkOut !== undefined) {
      if (checkOut === null || checkOut === '') {
        attendance.checkOutTime = null;
      } else {
        const parsedCheckOut = new Date(checkOut);
        if (!isNaN(parsedCheckOut.getTime())) {
          attendance.checkOutTime = parsedCheckOut;
        }
      }
    }

    // Update status
    if (status) {
      attendance.status = status;
      attendance.isPresent = status === 'present' || status === 'late' || status === 'half-day';
      attendance.isHalfDay = status === 'half-day';
      if (status === 'absent') {
        attendance.checkInTime = null;
        attendance.checkOutTime = null;
        attendance.workingHours = 0;
        if (Array.isArray(attendance.punches)) attendance.punches = [];
      }
    }

    // Keep punches array synced with manually edited checkInTime / checkOutTime
    if (attendance.status !== 'absent' && Array.isArray(attendance.punches) && attendance.punches.length > 0) {
      if (attendance.checkInTime) {
        const firstInIdx = attendance.punches.findIndex((p) => p.type === 'in');
        if (firstInIdx >= 0) attendance.punches[firstInIdx].time = attendance.checkInTime;
        else attendance.punches.unshift({ type: 'in', time: attendance.checkInTime, place: attendance.checkInPlace || 'Edited by Admin' });
      }
      if (attendance.checkOutTime) {
        let lastOutIdx = -1;
        for (let i = attendance.punches.length - 1; i >= 0; i--) {
          if (attendance.punches[i].type === 'out') { lastOutIdx = i; break; }
        }
        if (lastOutIdx >= 0) attendance.punches[lastOutIdx].time = attendance.checkOutTime;
        else attendance.punches.push({ type: 'out', time: attendance.checkOutTime, place: attendance.checkOutPlace || 'Edited by Admin' });
      } else {
        attendance.punches = attendance.punches.filter((p) => p.type !== 'out');
      }
      attendance.markModified('punches');
    }

    // Update shift name & linked shift metadata
    if (shift !== undefined) {
      const resolvedShift = await resolveShiftMetadata(attendance.tenantId || tenantId, shift);
      attendance.shift = resolvedShift.shiftId;
      attendance.shiftName = resolvedShift.shiftName;
      attendance.shiftStartTime = resolvedShift.shiftStartTime;
      attendance.shiftEndTime = resolvedShift.shiftEndTime;
    }

    // Recalculate working hours if both check-in and check-out exist
    if (attendance.checkInTime && attendance.checkOutTime) {
      const workingHoursMs = Math.max(0, attendance.checkOutTime.getTime() - attendance.checkInTime.getTime());
      attendance.workingHours = parseFloat((workingHoursMs / (1000 * 60 * 60)).toFixed(2));
    } else if (attendance.checkInTime && !attendance.checkOutTime) {
      // If only check-in exists, calculate from check-in to now
      const now = new Date();
      const workingHoursMs = Math.max(0, now.getTime() - attendance.checkInTime.getTime());
      attendance.workingHours = parseFloat((workingHoursMs / (1000 * 60 * 60)).toFixed(2));
    } else {
      attendance.workingHours = 0;
    }

    await attendance.save();
    clearAttendanceReportCache();

    console.log('🔧 [updateAttendanceTime] Updated attendance:', {
      id: attendance._id,
      status: attendance.status,
      checkIn: attendance.checkInTime,
      checkOut: attendance.checkOutTime,
      workingHours: attendance.workingHours
    });

    // Populate and return
    const populated = await Attendance.findById(attendance._id)
      .populate('inspector', 'firstName lastName email username')
      .populate('shift', 'name displayName startTime endTime');

    res.json({
      success: true,
      message: 'Attendance updated successfully',
      data: populated
    });

  } catch (error) {
    console.error('❌ [updateAttendanceTime] Error:', error);
    res.status(500).json({
      success: false,
      message: 'Failed to update attendance: ' + error.message
    });
  }
};
