import Shift from '../models/Shift.js';
import Attendance from '../models/Attendance.js';
import User from '../models/User.js';
import { hasAllTenantsAttendanceAccess } from '../utils/attendanceAccess.js';

const timeRegex = /^([01]\d|2[0-3]):([0-5]\d)$/;

/**
 * Helper to convert HH:mm to minutes from midnight
 */
const toMins = (t) => {
  if (!t || !timeRegex.test(t)) return null;
  const [h, m] = t.split(':').map(Number);
  return h * 60 + m;
};

/**
 * Helper to get current IST minutes from midnight (Asia/Kolkata)
 */
export const getISTMinutesNow = () => {
  const shifted = new Date(Date.now() + 330 * 60 * 1000);
  return shifted.getUTCHours() * 60 + shifted.getUTCMinutes();
};

/**
 * Find all active shifts matching the current IST time (with optional buffer)
 */
export const findMatchingShiftsIST = (shifts, bufferMins = 15) => {
  const currentMins = getISTMinutesNow();
  return (shifts || []).filter((s) => {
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
 * Create a new shift
 */
export const createShift = async (req, res) => {
  try {
    const { name, displayName, startTime, endTime, gracePeriod, lateMarkingAfter, halfDayMarkingAfter, assignedInspectors, isNightShift } = req.body;
    const tenantId = req.user.tenantId;

    // Input validation
    if (!timeRegex.test(startTime) || !timeRegex.test(endTime)) {
      return res.status(400).json({ success: false, message: 'Invalid time format. Use HH:mm' });
    }
    if (startTime === endTime) {
      return res.status(400).json({ success: false, message: 'Start time and end time cannot be same' });
    }

    // Validate duplicate name
    const existingShiftName = await Shift.findOne({ tenantId, name, isActive: true });
    if (existingShiftName) {
      return res.status(400).json({ success: false, message: 'Shift name already exists' });
    }

    // Overlapping shifts (e.g. General 09:00-17:00 overlapping Morning 06:00-14:00) are allowed;
    // login/check-in prompts the user when multiple shifts match.

    const shift = await Shift.create({
      name,
      displayName,
      startTime,
      endTime,
      gracePeriod,
      lateMarkingAfter,
      halfDayMarkingAfter,
      assignedInspectors: assignedInspectors || [],
      isNightShift: isNightShift || false,
      tenantId,
      createdBy: req.user._id
    });

    res.status(201).json({ success: true, data: shift });
  } catch (error) {
    console.error('Create shift error:', error);
    res.status(500).json({ success: false, message: error.message });
  }
};

/**
 * Allow logged-in user to select/assign their active shift (e.g., when shifts overlap in IST)
 */
export const assignSelfShift = async (req, res) => {
  try {
    const { shiftId } = req.body;
    const userId = req.user._id;
    const tenantId = req.user.tenantId;

    if (!shiftId) {
      return res.status(400).json({ success: false, message: 'shiftId is required' });
    }

    const targetShift = await Shift.findOne({ _id: shiftId, ...(tenantId ? { tenantId } : {}), isActive: true });
    if (!targetShift) {
      return res.status(404).json({ success: false, message: 'Shift not found' });
    }

    await Shift.updateMany(
      { tenantId: targetShift.tenantId },
      { $pull: { assignedInspectors: userId } }
    );
    await Shift.updateOne(
      { _id: targetShift._id },
      { $addToSet: { assignedInspectors: userId } }
    );

    res.json({
      success: true,
      message: `Assigned to ${targetShift.displayName || targetShift.name} (${targetShift.startTime} - ${targetShift.endTime} IST)`,
      data: {
        _id: targetShift._id,
        name: targetShift.name,
        displayName: targetShift.displayName,
        startTime: targetShift.startTime,
        endTime: targetShift.endTime
      }
    });
  } catch (error) {
    console.error('assignSelfShift error:', error);
    res.status(500).json({ success: false, message: error.message });
  }
};

/**
 * Get all shifts for a tenant
 */
export const getShifts = async (req, res) => {
  try {
    const query = hasAllTenantsAttendanceAccess(req.user)
      ? { isActive: true }
      : { tenantId: req.user.tenantId, isActive: true };
    const shifts = await Shift.find(query)
      .populate('assignedInspectors', 'firstName lastName username email')
      .populate('tenantId', 'name companyName');
    res.json({ success: true, data: shifts });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

/**
 * Update a shift
 */
export const updateShift = async (req, res) => {
  try {
    const { id } = req.params;
    const updateData = req.body;
    const tenantId = req.user.tenantId;

    const shift = await Shift.findOne({ _id: id, tenantId });
    if (!shift) {
      return res.status(404).json({ success: false, message: 'Shift not found' });
    }

    // Input validation
    if ((updateData.startTime && !timeRegex.test(updateData.startTime)) || 
        (updateData.endTime && !timeRegex.test(updateData.endTime))) {
      return res.status(400).json({ success: false, message: 'Invalid time format. Use HH:mm' });
    }

    const nextStartTime = updateData.startTime || shift.startTime;
    const nextEndTime = updateData.endTime || shift.endTime;

    if (nextStartTime === nextEndTime) {
      return res.status(400).json({ success: false, message: 'Start time and end time cannot be same' });
    }

    const timingChanged = 
      (updateData.startTime && updateData.startTime !== shift.startTime) || 
      (updateData.endTime && updateData.endTime !== shift.endTime) ||
      (updateData.isNightShift !== undefined && updateData.isNightShift !== shift.isNightShift);

    Object.assign(shift, updateData);
    await shift.save();

    // If timing changed, the plan says reset all attendance records for this shift
    if (timingChanged) {
      // NOTE: This is a destructive operation as per plan Phase 2.2
      await Attendance.updateMany(
        { shift: id, tenantId },
        { 
          status: 'absent',
          checkInTime: null,
          checkOutTime: null,
          workingHours: 0,
          isLate: false,
          isHalfDay: false
        }
      );
    }

    res.json({ success: true, data: shift });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

/**
 * Delete a shift (Soft delete)
 */
export const deleteShift = async (req, res) => {
  try {
    const { id } = req.params;
    const tenantId = req.user.tenantId;

    const shift = await Shift.findOne({ _id: id, tenantId });
    if (!shift) {
      return res.status(404).json({ success: false, message: 'Shift not found' });
    }

    // Soft delete the shift
    shift.isActive = false;
    shift.assignedInspectors = []; // Free up inspectors
    shift.name = `${shift.name}_deleted_${Date.now()}`; // Prevent E11000 duplicate key errors if a shift with the same name is created again
    await shift.save();

    res.json({ success: true, message: 'Shift deleted successfully' });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

/**
 * Assign inspectors to shift
 */
export const assignInspectors = async (req, res) => {
  try {
    const { id } = req.params;
    const { inspectorIds } = req.body; // Array of user IDs
    const tenantId = req.user.tenantId;

    const shift = await Shift.findOne({ _id: id, tenantId });
    if (!shift) return res.status(404).json({ success: false, message: 'Shift not found' });

    // Validate users exist and belong to tenant
    const users = await User.find({ _id: { $in: inspectorIds }, tenantId });
    if (users.length !== inspectorIds.length) {
      return res.status(400).json({ success: false, message: 'Invalid users selected' });
    }

    // Remove these inspectors from ALL other shifts for this tenant
    await Shift.updateMany(
      { tenantId, _id: { $ne: id } },
      { $pull: { assignedInspectors: { $in: inspectorIds } } }
    );

    // Merge without duplicates
    const currentAssignments = shift.assignedInspectors.map(id => id.toString());
    const newAssignments = [...new Set([...currentAssignments, ...inspectorIds])];
    
    shift.assignedInspectors = newAssignments;
    await shift.save();

    res.json({ success: true, data: shift });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

/**
 * Remove inspectors from shift
 */
export const removeInspectors = async (req, res) => {
  try {
    const { id } = req.params;
    const { inspectorIds } = req.body;
    const tenantId = req.user.tenantId;

    const shift = await Shift.findOne({ _id: id, tenantId });
    if (!shift) return res.status(404).json({ success: false, message: 'Shift not found' });

    shift.assignedInspectors = shift.assignedInspectors.filter(
      insId => !inspectorIds.includes(insId.toString())
    );
    
    await shift.save();
    res.json({ success: true, data: shift });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

/**
 * Get available (unassigned) inspectors for the tenant
 */
export const getAvailableInspectors = async (req, res) => {
  try {
    const tenantId = req.user.tenantId;
    
    // Get all assigned inspector IDs from ALL shifts in this tenant
    const shifts = await Shift.find({ tenantId, isActive: true });
    const assignedIds = shifts.reduce((acc, s) => {
      return acc.concat(s.assignedInspectors.map(id => id.toString()));
    }, []);

    const unassignedInspectors = await User.find({
      tenantId,
      role: 'inspector',
      isActive: true,
      _id: { $nin: assignedIds }
    }).select('firstName lastName username email');

    res.json({ success: true, data: unassignedInspectors });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

/**
 * Get inspector's assigned shift
 */
export const getMyShift = async (req, res) => {
  try {
    const shift = await Shift.findOne({
      tenantId: req.user.tenantId,
      assignedInspectors: req.user._id,
      isActive: true
    });

    res.json({ success: true, data: shift });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};
