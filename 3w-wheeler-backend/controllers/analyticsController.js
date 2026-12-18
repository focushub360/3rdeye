import mongoose from 'mongoose';
import Form from '../models/Form.js';
import Response from '../models/Response.js';
import User from '../models/User.js';
import FormSession from '../models/FormSession.js';
import ActivityLog from '../models/ActivityLog.js';
import Tenant from '../models/Tenant.js';
import Shift from '../models/Shift.js';
import Review from '../models/Review.js';
import LoginLog from '../models/LoginLog.js';
import { calculateUserActiveMinutes } from './activityController.js';
import { appCache } from '../utils/cache.js';

// ─── Date Parser Helper ──────────────────────────────────────────────────────
const parseDate = (dateStr) => {
  if (!dateStr) return null;
  const d = new Date(dateStr);
  if (!isNaN(d.getTime())) return d;

  // Try DD-MM-YYYY or DD/MM/YYYY
  const parts = dateStr.split(/[-/]/);
  if (parts.length === 3) {
    // If year is the first part (YYYY-MM-DD), it would have been caught by new Date() 
    // unless it's a weird format. Let's assume DD is parts[0] or parts[2].
    let y, m, d_part;
    if (parts[2].length === 4) { // DD-MM-YYYY
      y = parts[2]; m = parts[1]; d_part = parts[0];
    } else if (parts[0].length === 4) { // YYYY-MM-DD (already tried but just in case)
      y = parts[0]; m = parts[1]; d_part = parts[2];
    }

    if (y) {
      const isoStr = `${y}-${m.padStart(2, '0')}-${d_part.padStart(2, '0')}`;
      const d2 = new Date(isoStr);
      if (!isNaN(d2.getTime())) return d2;
    }
  }
  return null;
};

// ─── Active Hours Calculator - Session Based (Server Side) ───────────────────
const calculateActiveMinutes = (activities, adminData = null, dateRange = {}) => {
  const { start, end } = dateRange;
  const startTime = start instanceof Date ? start.getTime() : (parseDate(start)?.getTime() || 0);
  let inclusiveEndTime = end instanceof Date ? end.getTime() : (parseDate(end)?.getTime() || Infinity);

  if (inclusiveEndTime !== Infinity) {
    const e = new Date(inclusiveEndTime);
    if (e.getUTCHours() === 0 && e.getUTCMinutes() === 0) {
      e.setHours(23, 59, 59, 999);
      inclusiveEndTime = e.getTime();
    }
  }

  const allTimestamps = activities
    .map(a => new Date(a.verifiedAt || a.updatedAt || a.createdAt).getTime())
    .filter(t => !isNaN(t) && t >= startTime && t <= inclusiveEndTime)
    .sort((a, b) => a - b);

  if (allTimestamps.length === 0) return 0;

  let totalMinutes = 0;
  const days = {};

  allTimestamps.forEach(t => {
    try {
      const dayStr = new Date(t).toISOString().split('T')[0];
      if (!days[dayStr]) days[dayStr] = [];
      days[dayStr].push(t);
    } catch (e) { /* ignore invalid dates */ }
  });

  for (const day in days) {
    const ts = days[day];
    if (ts.length === 1) {
      totalMinutes += 1; // ✅ Changed from 2 to 1 minute for single action
    } else {
      const spanMs = ts[ts.length - 1] - ts[0];
      // Calculate actual minutes without buffer
      const actualMinutes = Math.ceil(spanMs / 60000);
      totalMinutes += Math.max(actualMinutes, 1); // ✅ Minimum 1 minute
    }
  }

  return totalMinutes;
};

export const getDashboardStats = async (req, res) => {
  try {
    const { period = '30d' } = req.query;

    // Calculate date range
    const now = new Date();
    let startDate;

    switch (period) {
      case '7d':
        startDate = new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000);
        break;
      case '30d':
        startDate = new Date(now.getTime() - 30 * 24 * 60 * 60 * 1000);
        break;
      case '90d':
        startDate = new Date(now.getTime() - 90 * 24 * 60 * 60 * 1000);
        break;
      case '1y':
        startDate = new Date(now.getTime() - 365 * 24 * 60 * 60 * 1000);
        break;
      default:
        startDate = new Date(now.getTime() - 30 * 24 * 60 * 60 * 1000);
    }

    // Get basic counts with tenant filter
    // For forms, we also include global forms shared with this tenant
    let effectiveFormFilter = { ...req.tenantFilter };
    if (req.user.role !== 'superadmin' && req.user.tenantId) {
      const tenantId = req.user.tenantId instanceof mongoose.Types.ObjectId
        ? req.user.tenantId
        : new mongoose.Types.ObjectId(req.user.tenantId);

      effectiveFormFilter = {
        $or: [
          { tenantId: tenantId },
          { sharedWithTenants: tenantId },
          { "chassisTenantAssignments.assignedTenants": tenantId.toString() }
        ]
      };
    }

    // All of the following are independent reads (none depend on another's
    // result), so they run concurrently instead of as 10 sequential round
    // trips to Mongo - this was the single biggest latency source in this
    // handler.
    const [
      totalForms,
      totalResponses,
      totalUsers,
      publicForms,
      formsInPeriod,
      responsesInPeriod,
      statusDistribution,
      topForms,
      dailyResponses,
      recentForms,
      recentResponses,
    ] = await Promise.all([
      Form.countDocuments(effectiveFormFilter),
      Response.countDocuments(req.tenantFilter),
      User.countDocuments({ ...req.tenantFilter, role: { $ne: 'admin' } }),
      Form.countDocuments({ ...effectiveFormFilter, isVisible: true }),
      Form.countDocuments({
        ...effectiveFormFilter,
        createdAt: { $gte: startDate }
      }),
      Response.countDocuments({
        ...req.tenantFilter,
        createdAt: { $gte: startDate }
      }),
      Response.aggregate([
        { $match: req.tenantFilter },
        {
          $group: {
            _id: '$status',
            count: { $sum: 1 }
          }
        }
      ]),
      Response.aggregate([
        { $match: req.tenantFilter },
        {
          $group: {
            _id: '$questionId',
            responseCount: { $sum: 1 }
          }
        },
        {
          $sort: { responseCount: -1 }
        },
        {
          $limit: 5
        },
        {
          $lookup: {
            from: 'forms',
            localField: '_id',
            foreignField: 'id',
            as: 'form'
          }
        },
        {
          $unwind: '$form'
        },
        {
          $project: {
            formId: '$_id',
            title: '$form.title',
            responseCount: 1
          }
        }
      ]),
      Response.aggregate([
        {
          $match: {
            ...req.tenantFilter,
            createdAt: { $gte: startDate }
          }
        },
        {
          $group: {
            _id: {
              $dateToString: {
                format: '%Y-%m-%d',
                date: {
                  $convert: {
                    input: '$createdAt',
                    to: 'date',
                    onError: new Date(0),
                    onNull: new Date(0)
                  }
                }
              }
            },
            count: { $sum: 1 }
          }
        },
        {
          $sort: { '_id': 1 }
        }
      ]),
      Form.find(effectiveFormFilter)
        .sort({ createdAt: -1 })
        .limit(5)
        .populate('createdBy', 'username firstName lastName')
        .select('id title description createdAt createdBy'),
      Response.find(req.tenantFilter)
        .sort({ createdAt: -1 })
        .limit(5)
        .populate('assignedTo', 'username firstName lastName')
        .select('id questionId submittedBy status createdAt assignedTo'),
    ]);

    res.json({
      success: true,
      data: {
        overview: {
          totalForms,
          totalResponses,
          totalUsers,
          publicForms,
          formsInPeriod,
          responsesInPeriod
        },
        statusDistribution: statusDistribution.reduce((acc, item) => {
          acc[item._id] = item.count;
          return acc;
        }, {}),
        topForms,
        dailyResponses: dailyResponses.reduce((acc, item) => {
          acc[item._id] = item.count;
          return acc;
        }, {}),
        recentActivity: {
          forms: recentForms,
          responses: recentResponses.map(response => ({
            ...response.toObject(),
            answers: response.answers ? Object.fromEntries(response.answers) : {}
          }))
        },
        period
      }
    });

  } catch (error) {
    console.error('Get dashboard stats error:', error);
    res.status(500).json({
      success: false,
      message: 'Internal server error'
    });
  }
};

export const getFormAnalytics = async (req, res) => {
  try {
    const { formId } = req.params;
    const { period = '30d' } = req.query;

    console.log('[getFormAnalytics] Looking for form with ID:', formId);
    // Verify form exists (support both id and _id)
    let form;
    if (mongoose.Types.ObjectId.isValid(formId)) {
      form = await Form.findById(formId);
      console.log('[getFormAnalytics] Found by findById:', !!form);
    } else {
      form = await Form.findOne({ id: formId });
      console.log('[getFormAnalytics] Found by findOne(id):', !!form);
    }

    if (!form) {
      console.log('[getFormAnalytics] Form not found in database');
      return res.status(404).json({
        success: false,
        message: 'Form not found'
      });
    }

    // Tenant check: Ensure user has access to this form
    let isOwner = false;
    let isShared = false;
    let hasChassisShare = false;

    if (req.user.role !== 'superadmin' && !req.user.isGuest) {
      const userTenantId = req.user.tenantId instanceof mongoose.Types.ObjectId
        ? req.user.tenantId
        : new mongoose.Types.ObjectId(req.user.tenantId);

      isOwner = form.tenantId && form.tenantId.toString() === userTenantId.toString();
      isShared = form.sharedWithTenants && form.sharedWithTenants.some(t => t.toString() === userTenantId.toString());
      hasChassisShare = Array.isArray(form.chassisTenantAssignments) && form.chassisTenantAssignments.some(
        a => a.assignedTenants && a.assignedTenants.includes(userTenantId.toString())
      );

      if (!isOwner && !isShared && !hasChassisShare) {
        return res.status(403).json({
          success: false,
          message: 'Access denied. You do not have permission to view analytics for this form.'
        });
      }
    } else if (req.user.isGuest) {
      // Guest already verified via guestAccessControl middleware
      isOwner = false;
    } else {
      isOwner = true; // Superadmin sees everything
    }

    // Calculate date range
    const now = new Date();
    let startDate;

    switch (period) {
      case '7d':
        startDate = new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000);
        break;
      case '30d':
        startDate = new Date(now.getTime() - 30 * 24 * 60 * 60 * 1000);
        break;
      case '90d':
        startDate = new Date(now.getTime() - 90 * 24 * 60 * 60 * 1000);
        break;
      default:
        startDate = new Date(now.getTime() - 30 * 24 * 60 * 60 * 1000);
    }

    // Get all responses for this form (not just period) 
    // If it's a chassis share, we need to bypass the tenantFilter and manually filter by chassis
    const baseQuery = {
      $or: [{ questionId: formId }, { questionId: form._id?.toString() }]
    };

    // If not owner/superadmin, and only have chassis share or regular share
    // We only need to bypass tenantFilter if we are NOT the owner.
    let responseQuery = { ...baseQuery };
    if (!isOwner && req.user.role !== 'superadmin') {
      // We can't use req.tenantFilter because the responses belong to the owner
    } else {
      responseQuery = { ...responseQuery, ...req.tenantFilter };
    }

    let allResponses = await Response.find(responseQuery)
      .sort({ createdAt: -1 })
      .populate('assignedTo', 'firstName lastName email')
      .lean();

    // Filter responses for chassis sharing if applicable
    if (!isOwner && req.user.role !== 'superadmin' && hasChassisShare && !isShared) {
      const userTenantIdStr = req.user.tenantId.toString();
      const myAssignedChassis = (form.chassisTenantAssignments || [])
        .filter(a => a.assignedTenants && a.assignedTenants.includes(userTenantIdStr))
        .map(a => a.chassisNumber)
        .filter(Boolean);

      if (myAssignedChassis.length > 0) {
        // Find the question ID that has type 'chassisNumber'
        const chassisQuestion = form.sections?.flatMap(s => s.questions || []).find(q => q.type === 'chassisNumber')
          || form.followUpQuestions?.find(q => q.type === 'chassisNumber');
        const chassisFieldId = chassisQuestion?.id || 'chassis_number';

        allResponses = allResponses.filter(r => {
          const rAnswers = r.answers instanceof Map ? Object.fromEntries(r.answers) : (r.answers || {});
          // Specifically check for the detected chassis field ID or 'chassis_number' fallback
          return myAssignedChassis.includes(rAnswers[chassisFieldId] || rAnswers['chassis_number']);
        });
      } else {
        allResponses = [];
      }
    }

    // Filter responses for timeline (within period)
    const periodResponses = allResponses.filter(r => new Date(r.createdAt) >= startDate);

    // Basic metrics
    const totalResponses = allResponses.length;

    // Status distribution
    const statusDistribution = allResponses.reduce((acc, response) => {
      acc[response.status] = (acc[response.status] || 0) + 1;
      return acc;
    }, {});

    // Map status to frontend expected format
    const responseStats = {
      completed: statusDistribution.verified || 0,
      pending: statusDistribution.pending || 0,
      inProgress: statusDistribution.inProgress || 0
    };

    // Create timeline data (daily grouping within period)
    const timelineMap = periodResponses.reduce((acc, response) => {
      const date = new Date(response.createdAt).toISOString().split('T')[0];
      if (!acc[date]) {
        acc[date] = { date, count: 0, status: response.status };
      }
      acc[date].count++;
      return acc;
    }, {});

    const timeline = Object.values(timelineMap).sort((a, b) => new Date(a.date).getTime() - new Date(b.date).getTime());

    // Recent responses (last 10)
    const recentResponses = allResponses.slice(0, 10).map(response => ({
      _id: response._id,
      status: response.status === 'verified' ? 'completed' :
        response.status === 'pending' ? 'pending' :
          response.status === 'inProgress' ? 'in-progress' : response.status,
      createdAt: response.createdAt,
      updatedAt: response.updatedAt,
      assignedTo: response.assignedTo ? {
        name: `${response.assignedTo.firstName} ${response.assignedTo.lastName}`,
        email: response.assignedTo.email
      } : null,
      data: response.answers instanceof Map ? Object.fromEntries(response.answers) : response.answers
    }));

    res.json({
      success: true,
      data: {
        form: {
          _id: form._id,
          title: form.title,
          description: form.description,
          createdAt: form.createdAt
        },
        totalResponses,
        responseStats,
        responses: recentResponses,
        timeline,
        questionInsights: {
          sections: form.sections || [],
          followUpQuestions: form.followUpQuestions || [],
          responses: allResponses.map((response) => ({
            id: response.id,
            questionId: response.questionId,
            answers:
              response.answers instanceof Map
                ? Object.fromEntries(response.answers)
                : response.answers,
            status: response.status,
            createdAt: response.createdAt,
          })),
        },
      },
    });

  } catch (error) {
    console.error('Get form analytics error:', error);
    res.status(500).json({
      success: false,
      message: 'Internal server error'
    });
  }
};

export const getUserAnalytics = async (req, res) => {
  try {
    const { period = '30d' } = req.query;

    // Calculate date range
    const now = new Date();
    let startDate;

    switch (period) {
      case '7d':
        startDate = new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000);
        break;
      case '30d':
        startDate = new Date(now.getTime() - 30 * 24 * 60 * 60 * 1000);
        break;
      case '90d':
        startDate = new Date(now.getTime() - 90 * 24 * 60 * 60 * 1000);
        break;
      default:
        startDate = new Date(now.getTime() - 30 * 24 * 60 * 60 * 1000);
    }

    // User role distribution with tenant filter
    const roleDistribution = await User.aggregate([
      ...(req.tenantFilter.tenantId ? [{ $match: req.tenantFilter }] : []),
      {
        $group: {
          _id: '$role',
          count: { $sum: 1 }
        }
      }
    ]);

    // New users in period
    const newUsers = await User.countDocuments({
      ...req.tenantFilter,
      createdAt: { $gte: startDate }
    });

    // Active users (users who logged in recently)
    const activeUsers = await User.countDocuments({
      ...req.tenantFilter,
      lastLogin: { $gte: startDate }
    });

    // User activity by day
    const dailyActivity = await User.aggregate([
      {
        $match: {
          ...req.tenantFilter,
          lastLogin: { $gte: startDate }
        }
      },
      {
        $group: {
          _id: {
            $dateToString: {
              format: '%Y-%m-%d',
              date: {
                $convert: {
                  input: '$lastLogin',
                  to: 'date',
                  onError: new Date(0),
                  onNull: new Date(0)
                }
              }
            }
          },
          count: { $sum: 1 }
        }
      },
      {
        $sort: { '_id': 1 }
      }
    ]);

    res.json({
      success: true,
      data: {
        metrics: {
          totalUsers: await User.countDocuments(req.tenantFilter),
          newUsers,
          activeUsers,
          period
        },
        roleDistribution: roleDistribution.reduce((acc, item) => {
          acc[item._id] = item.count;
          return acc;
        }, {}),
        dailyActivity: dailyActivity.reduce((acc, item) => {
          acc[item._id] = item.count;
          return acc;
        }, {})
      }
    });

  } catch (error) {
    console.error('Get user analytics error:', error);
    res.status(500).json({
      success: false,
      message: 'Internal server error'
    });
  }
};

export const exportAnalytics = async (req, res) => {
  try {
    const { type = 'dashboard', period = '30d', formId } = req.query;

    let data;

    switch (type) {
      case 'dashboard':
        // Get dashboard analytics
        await getDashboardStats(req, {
          json: (result) => { data = result.data; }
        });
        break;

      case 'form':
        if (!formId) {
          return res.status(400).json({
            success: false,
            message: 'Form ID is required for form analytics export'
          });
        }
        // Get form analytics
        // We need to merge query formId into params for getFormAnalytics
        const originalParams = req.params;
        req.params = { ...req.params, formId };
        await getFormAnalytics(req, {
          json: (result) => { data = result.data; }
        });
        req.params = originalParams; // Restore params
        break;

      case 'users':
        // Get user analytics
        await getUserAnalytics(req, {
          json: (result) => { data = result.data; }
        });
        break;

      default:
        return res.status(400).json({
          success: false,
          message: 'Invalid analytics type'
        });
    }

    const exportData = {
      type,
      period,
      exportedAt: new Date().toISOString(),
      data
    };

    const filename = `analytics_${type}_${period}.json`;
    const safeFilename = filename.replace(/[^\x20-\x7E]/g, '_').replace(/"/g, "'");
    const encodedFilename = encodeURIComponent(filename);

    res.json(exportData);

  } catch (error) {
    console.error('Export analytics error:', error);
    res.status(500).json({
      success: false,
      message: 'Internal server error'
    });
  }
};

export const getAdminPerformance = async (req, res) => {
  try {
    const { adminId } = req.params;
    const { startDate, endDate } = req.query;

    const pipeline = [];

    // Base match for the user's tenant
    const match = { ...req.tenantFilter };

    // Standardized date objects for matching and range mapping
    const startD = parseDate(startDate);
    const endD = parseDate(endDate);

    if (startD || endD) {
      match.createdAt = {};
      if (startD) match.createdAt.$gte = startD;
      if (endD) {
        const d = new Date(endD);
        d.setHours(23, 59, 59, 999);
        match.createdAt.$lte = d;
      }
    } else {
      const thirtyDaysAgo = new Date();
      thirtyDaysAgo.setDate(thirtyDaysAgo.getDate() - 30);
      match.createdAt = { $gte: thirtyDaysAgo };
    }

    const admin = await User.findById(adminId);
    if (!admin) {
      return res.status(404).json({ success: false, message: 'Admin not found' });
    }

    // 1. Get process metrics (forms they verified/rejected)
    // Here we consider "processed" as forms assigned to them and verified/rejected by them.
    const assignmentsMatch = {
      ...match,
      assignedTo: new mongoose.Types.ObjectId(adminId)
    };

    const processStats = await Response.aggregate([
      { $match: assignmentsMatch },
      {
        $group: {
          _id: null,
          totalFormsProcessed: { $sum: { $cond: [{ $in: ['$status', ['verified', 'rejected']] }, 1, 0] } },
          formsApproved: { $sum: { $cond: [{ $eq: ['$status', 'verified'] }, 1, 0] } },
          formsRejected: { $sum: { $cond: [{ $eq: ['$status', 'rejected'] }, 1, 0] } },
          pendingForms: { $sum: { $cond: [{ $eq: ['$status', 'pending'] }, 1, 0] } },
          // Response time in MINUTES
          totalResponseTime: {
            $sum: {
              $cond: [
                { $and: [{ $in: ['$status', ['verified', 'rejected']] }, { $not: [{ $eq: ['$verifiedAt', null] }] }] },
                { $divide: [{ $subtract: ['$verifiedAt', { $ifNull: ['$assignedAt', '$createdAt'] }] }, 60000] },
                0
              ]
            }
          }
        }
      }
    ]);

    // 2. Count all responses this admin has touched:
    //    - Responses currently assigned to them (their active workload)
    //    - Responses they verified/processed (their completed work)
    const adminObjectId = mongoose.Types.ObjectId.isValid(adminId)
      ? new mongoose.Types.ObjectId(adminId)
      : null;

    if (!adminObjectId && adminId.length === 24) {
      // Fallback if it's 24 chars but not 'valid' ObjectId for some reason
      try {
        new mongoose.Types.ObjectId(adminId);
      } catch (e) {
        return res.status(400).json({ success: false, message: 'Invalid admin ID format' });
      }
    }

    // Reuse the 'admin' variable fetched at line 607
    const adminName = admin ? `${admin.firstName} ${admin.lastName}` : null;
    const adminEmail = admin ? admin.email : null;

    const allAssignedForms = await Response.countDocuments({
      ...match,
      $or: [
        { assignedTo: adminObjectId },
        { verifiedBy: adminObjectId },
        { submittedBy: adminName },
        { "submitterContact.email": adminEmail }
      ].filter(cond => Object.values(cond)[0] !== null)
    });

    const stats = processStats[0] || {
      totalFormsProcessed: 0,
      formsApproved: 0,
      formsRejected: 0,
      pendingForms: 0,
      totalResponseTime: 0
    };

    const avgResponseTime = stats.totalFormsProcessed > 0 ? stats.totalResponseTime / stats.totalFormsProcessed : 0;

    // 3. New: Calculate active minutes server-side for the given period (High-Fidelity)
    const startDateObj = startDate ? new Date(startDate) : new Date(new Date().setMonth(new Date().getMonth() - 1));
    const endDateObj = endDate ? new Date(endDate) : new Date();
    if (endDate) endDateObj.setHours(23, 59, 59, 999);

    // Use the official helper for consistency
    const activeMinutes = await calculateUserActiveMinutes(
      adminId,
      req.user.tenantId,
      startDateObj,
      endDateObj
    );

    // Calculate session-based stats (Secondary metrics)
    const allLogs = await ActivityLog.find({
      userId: new mongoose.Types.ObjectId(adminId),
      tenantId: req.user.tenantId,
      createdAt: { $gte: startDateObj, $lte: endDateObj }
    }).sort({ createdAt: 1 }).lean();

    let sessionCount = 0;
    let totalSessionDurationMs = 0;
    const SESSION_TIMEOUT = 30 * 60 * 1000;

    if (allLogs.length > 0) {
      sessionCount = 1;
      let sessionStart = allLogs[0].createdAt;
      let lastActivity = allLogs[0].createdAt;

      for (let i = 1; i < allLogs.length; i++) {
        const current = allLogs[i].createdAt;
        if (current - lastActivity > SESSION_TIMEOUT) {
          totalSessionDurationMs += (lastActivity - sessionStart);
          sessionCount++;
          sessionStart = current;
        }
        lastActivity = current;
      }
      totalSessionDurationMs += (lastActivity - sessionStart);
    }

    const avgSessionDuration = sessionCount > 0
      ? Math.round((totalSessionDurationMs / 60000) / sessionCount)
      : 0;

    res.json({
      success: true,
      data: {
        totalFormsProcessed: stats.totalFormsProcessed,
        formsApproved: stats.formsApproved,
        formsRejected: stats.formsRejected,
        pendingForms: stats.pendingForms,
        formsSubmitted: allAssignedForms,
        averageResponseTime: avgResponseTime,
        lastActive: (allLogs.length > 0 ? allLogs[allLogs.length - 1].createdAt : admin.lastLogin) || admin.updatedAt,
        totalCustomersAssigned: stats.totalFormsProcessed + stats.pendingForms,
        activeDurationMinutes: activeMinutes,
        activeHours: activeMinutes / 60,
        sessionCount,
        avgSessionDuration
      }
    });

  } catch (error) {
    console.error('getAdminPerformance error:', error);
    res.status(500).json({ success: false, message: 'Internal server error' });
  }
};

export const getAdminActivity = async (req, res) => {
  try {
    const { adminId } = req.params;
    const { startDate, endDate, limit = 10 } = req.query;

    // Fetch admin email to track their direct submissions
    const adminUser = await User.findById(adminId).select('email').lean();
    const adminEmail = adminUser?.email;

    // Find responses where the admin ACTED (verified/rejected) OR SUBMITTED OR ASSIGNED
    const match = {
      ...req.tenantFilter,
      $or: [
        { verifiedBy: new mongoose.Types.ObjectId(adminId) }, // Reviews they performed
        { assignedTo: new mongoose.Types.ObjectId(adminId) }, // Assigned to them
      ]
    };

    if (adminEmail) {
      match.$or.push({ "submitterContact.email": adminEmail }); // Direct submissions
    }

    if (startDate || endDate) {
      match.$or = match.$or.map(cond => {
        // Apply date filter to the specific timestamp of each activity type
        return { ...cond };
      });

      // We'll filter the whole query by updatedAt/verifiedAt range for simplicity
      match.$or = match.$or.map(cond => {
        const dateFilter = {};
        if (startDate) dateFilter.$gte = new Date(startDate);
        if (endDate) {
          const end = new Date(endDate);
          end.setHours(23, 59, 59, 999);
          dateFilter.$lte = end;
        }

        // Use a generic updatedAt check for date range since verifiedAt/createdAt 
        // will both be reflected in updatedAt
        return { ...cond, updatedAt: dateFilter };
      });
    }

    const recentResponses = await Response.find(match)
      .sort({ updatedAt: -1 })
      .limit(parseInt(limit))
      .lean();

    // Get form titles
    const formIds = [...new Set(recentResponses.map(r => r.questionId))];
    const forms = await Form.find(
      { $or: formIds.map(id => ({ id: id })) },
      { id: 1, title: 1 }
    ).lean();

    const formTitleMap = {};
    forms.forEach(form => {
      formTitleMap[form.id] = form.title;
    });

    // Enrich activities with FormSession data for precise timing
    const recentActivity = await Promise.all(recentResponses.map(async (r) => {
      let durationMinutes = 0;

      // NEW: Improved matching logic
      let session = null;
      const metaSessionId = r.submissionMetadata?.formSessionId;

      if (metaSessionId) {
        session = await FormSession.findOne({ sessionId: metaSessionId }).lean();
      }

      if (!session) {
        // Fallback to existing timestamp-based logic
        session = await FormSession.findOne({
          userId: new mongoose.Types.ObjectId(adminId),
          formId: r.questionId,
          // Match approximate time (within 1 hour of response creation)
          startedAt: {
            $lte: new Date(r.createdAt),
            $gte: new Date(new Date(r.createdAt).getTime() - 60 * 60 * 1000)
          }
        }).lean();
      }

      if (session) {
        let timeSpent = session.timeSpent;
        if (!timeSpent && session.startedAt) {
          const end = new Date(session.completedAt || session.lastActivityAt || session.updatedAt || r.createdAt);
          const start = new Date(session.startedAt);
          timeSpent = Math.max(0, Math.floor((end.getTime() - start.getTime()) / 1000));
        }
        if (timeSpent) durationMinutes = Math.floor(timeSpent / 60);
      } else if (r.status !== 'pending') {
        // Fallback to estimation
        const end = new Date(r.verifiedAt || r.updatedAt);
        const start = new Date(r.assignedAt || r.createdAt);
        const diffMs = end.getTime() - start.getTime();
        if (diffMs > 0) durationMinutes = Math.floor(diffMs / 60000);
      }

      return {
        id: r.id || r._id.toString(),
        type: r.status === 'verified' ? 'approve' : r.status === 'rejected' ? 'reject' : 'review',
        formId: r.questionId,
        formName: formTitleMap[r.questionId] || 'Unknown Form',
        customerName: r.submittedBy || r.submitterContact?.email || 'Unknown Customer',
        timestamp: r.verifiedAt || r.updatedAt || r.createdAt,
        durationMinutes
      };
    }));

    res.json({
      success: true,
      data: {
        recent: recentActivity
      }
    });
  } catch (error) {
    console.error('getAdminActivity error:', error);
    res.status(500).json({ success: false, message: 'Internal server error' });
  }
};

export const getTenantSubmissionStats = async (req, res) => {
  try {
    const { startDate, endDate } = req.query;
    const match = { ...req.tenantFilter };

    // Add date filtering if provided
    if (startDate || endDate) {
      match.createdAt = {};
      if (startDate) {
        match.createdAt.$gte = new Date(startDate);
      }
      if (endDate) {
        const end = new Date(endDate);
        end.setHours(23, 59, 59, 999);
        match.createdAt.$lte = end;
      }
    }

    const totalForms = await Form.countDocuments({ ...req.tenantFilter });
    const totalSubmissions = await Response.countDocuments(match);

    // Group by WHO ACTUALLY SUBMITTED (submittedBy or submitterContact.email)
    const userWiseSubmissions = await Response.aggregate([
      { $match: match },
      {
        $group: {
          _id: {
            // Use submittedBy field if available, otherwise use email from submitterContact
            submittedBy: "$submittedBy",
            email: "$submitterContact.email"
          },
          count: { $sum: 1 },
          responses: {
            $push: {
              id: "$id",
              formId: "$questionId",
              submittedAt: "$createdAt",
              status: "$status"
            }
          }
        }
      },
      {
        $project: {
          _id: 0,
          userId: "$_id.submittedBy", // This is the submitter's name/ID
          userEmail: "$_id.email",
          userName: {
            $cond: {
              if: {
                $and: [
                  { $ne: ["$_id.submittedBy", null] },
                  { $ne: ["$_id.submittedBy", ""] },
                  { $ne: ["$_id.submittedBy", "undefined"] }
                ]
              },
              then: "$_id.submittedBy",
              else: {
                $cond: {
                  if: { $ne: ["$_id.email", null] },
                  then: "$_id.email",
                  else: "Anonymous"
                }
              }
            }
          },
          count: 1,
          forms: { $slice: ["$responses", 10] } // Last 10 responses
        }
      },
      { $sort: { count: -1 } }
    ]);


    res.json({
      success: true,
      data: {
        totalForms,
        totalSubmissions,
        userWiseSubmissions
      }
    });
  } catch (error) {
    console.error('getTenantSubmissionStats error:', error);
    res.status(500).json({ success: false, message: 'Internal server error' });
  }
};


const extractFollowUpTree = (forms) => {
  const result = {};

  forms.forEach(form => {
    const formKey = form.id || form._id.toString();
    const formFollowUpData = {
      formId: formKey,
      formTitle: form.title,
      mainQuestion: null,
      followUpTree: [] // [{questionText, triggeredBy, level, children:[]}]
    };

    if (!form.sections || form.sections.length === 0) {
      result[formKey] = formFollowUpData;
      return;
    }

    // Find main question (first question with options, no showWhen)
    let mainQuestion = null;
    for (const section of form.sections) {
      if (!section.questions) continue;
      mainQuestion = section.questions.find(q =>
        q.options && q.options.length > 0 && !q.showWhen
      );
      if (mainQuestion) break;
    }

    if (!mainQuestion) {
      result[formKey] = formFollowUpData;
      return;
    }

    formFollowUpData.mainQuestion = {
      id: mainQuestion.id,
      text: mainQuestion.text,
      options: mainQuestion.options || []
    };

    // Target options: anything that is NOT the first option (usually "Approved")
    // i.e. Rejected, Rework, No, etc.
    const triggerOptions = (mainQuestion.options || []).filter((_, idx) => idx > 0);

    // Build a flat map of ALL questions across all sections
    const allQuestionsMap = {};
    for (const section of form.sections) {
      for (const q of (section.questions || [])) {
        allQuestionsMap[q.id] = { ...q, _sectionId: section.id };
        // Also include nested followUpQuestions
        const processNested = (questions, parentId) => {
          (questions || []).forEach(fq => {
            allQuestionsMap[fq.id] = { ...fq, _parentId: parentId };
            processNested(fq.followUpQuestions, fq.id);
          });
        };
        processNested(q.followUpQuestions, q.id);
      }
    }

    // Also process form-level followUpQuestions
    (form.followUpQuestions || []).forEach(fq => {
      allQuestionsMap[fq.id] = { ...fq };
      const processNested = (questions, parentId) => {
        (questions || []).forEach(nested => {
          allQuestionsMap[nested.id] = { ...nested, _parentId: parentId };
          processNested(nested.followUpQuestions, nested.id);
        });
      };
      processNested(fq.followUpQuestions, fq.id);
    });

    // Recursively build tree for a given parentQuestionId + triggerValue
    const buildTree = (parentQuestionId, triggerValue, level) => {
      const children = [];

      Object.values(allQuestionsMap).forEach(q => {
        if (
          q.showWhen &&
          q.showWhen.questionId === parentQuestionId &&
          (
            q.showWhen.value === triggerValue ||
            (Array.isArray(q.showWhen.value) && q.showWhen.value.includes(triggerValue)) ||
            triggerValue === null // no trigger filter — include all
          )
        ) {
          const node = {
            id: q.id,
            text: q.text || q.id,
            type: q.type,
            options: q.options || [],
            triggeredBy: triggerValue,
            level,
            children: buildTree(q.id, null, level + 1) // nested follow-ups
          };
          children.push(node);
        }

        // Also check inline followUpQuestions on the parent
        const parentQ = allQuestionsMap[parentQuestionId];
        if (parentQ && Array.isArray(parentQ.followUpQuestions)) {
          parentQ.followUpQuestions.forEach(fq => {
            if (!children.find(c => c.id === fq.id)) {
              children.push({
                id: fq.id,
                text: fq.text || fq.id,
                type: fq.type,
                options: fq.options || [],
                triggeredBy: triggerValue,
                level,
                children: []
              });
            }
          });
        }
      });

      return children;
    };

    // Build tree per trigger option
    triggerOptions.forEach(option => {
      const tree = buildTree(mainQuestion.id, option, 1);
      if (tree.length > 0) {
        formFollowUpData.followUpTree.push({
          triggerOption: option,
          questions: tree
        });
      }
    });

    result[formKey] = formFollowUpData;
  });

  return result;
};
export const getAdminResponseDetails = async (req, res) => {
  try {
    const { adminId } = req.params;

    if (!mongoose.Types.ObjectId.isValid(adminId)) {
      return res.status(400).json({ success: false, message: 'Invalid admin ID' });
    }

    const adminObjectId = new mongoose.Types.ObjectId(adminId);
    const admin = await User.findById(adminId).select('firstName lastName email');
    if (!admin) {
      return res.status(404).json({ success: false, message: 'Admin not found' });
    }
    const adminName = `${admin.firstName} ${admin.lastName}`;
    const adminEmail = admin.email;
    const { startDate, endDate } = req.query;
    const match = { ...req.tenantFilter };

    if (startDate || endDate) {
      match.createdAt = {};
      if (startDate) match.createdAt.$gte = new Date(startDate);
      if (endDate) {
        const end = new Date(endDate);
        end.setHours(23, 59, 59, 999);
        match.createdAt.$lte = end;
      }
    } else {
      // Default to last 30 days
      const thirtyDaysAgo = new Date();
      thirtyDaysAgo.setDate(thirtyDaysAgo.getDate() - 30);
      match.createdAt = { $gte: thirtyDaysAgo };
    }

    // Fetch all responses this admin has touched
    const responses = await Response.find({
      ...match,
      $or: [
        { assignedTo: adminObjectId },
        { verifiedBy: adminObjectId },
        { submittedBy: adminName },
        { "submitterContact.email": adminEmail }
      ]
    }).sort({ createdAt: -1 }).lean();

    const totalResponses = responses.length;

    // Status breakdown
    const statusBreakdown = { pending: 0, verified: 0, rejected: 0 };
    responses.forEach(r => {
      if (r.status === 'pending') statusBreakdown.pending++;
      else if (r.status === 'verified') statusBreakdown.verified++;
      else if (r.status === 'rejected') statusBreakdown.rejected++;
    });

    // ========== FIX: Only count MAIN QUESTION answers ==========
    const overallAnswerDistribution = {};
    const formMap = {};

    // Get all forms to identify main questions
    const formIds = [...new Set(responses.map(r => r.questionId))];
    const forms = await Form.find(
      { $or: [{ id: { $in: formIds } }, { _id: { $in: formIds.filter(id => mongoose.Types.ObjectId.isValid(id)) } }] },
      { id: 1, _id: 1, title: 1, sections: 1 }
    ).lean();

    // Create a map of formId -> main question ID and options
    const formMainQuestionMap = {};
    forms.forEach(form => {
      const formKey = form.id || form._id.toString();

      // Find the main question (first question in first section that has options)
      let mainQuestionId = null;
      let mainQuestionOptions = [];

      if (form.sections && form.sections.length > 0) {
        for (const section of form.sections) {
          if (section.questions && section.questions.length > 0) {
            // Find the first question that has options (main question)
            const mainQuestion = section.questions.find(q =>
              q.options && q.options.length > 0 && !q.showWhen
            );
            if (mainQuestion) {
              mainQuestionId = mainQuestion.id;
              mainQuestionOptions = mainQuestion.options;
              break;
            }
          }
        }
      }

      formMainQuestionMap[formKey] = {
        mainQuestionId,
        mainQuestionOptions,
        title: form.title
      };
    });

    // Get sessions for time tracking
    const sessions = await FormSession.find({
      tenantId: req.user.tenantId,
      status: { $in: ['completed', 'in-progress'] },
      startedAt: { $gte: startDate ? new Date(new Date(startDate).getTime() - 60 * 60 * 1000) : new Date(Date.now() - 30 * 24 * 60 * 60 * 1000) }
    }).lean();

    const sessionMap = {};
    sessions.forEach(s => {
      if (!sessionMap[s.formId]) sessionMap[s.formId] = [];
      if (s.status === 'in-progress' && (!s.timeSpent || s.timeSpent === 0)) {
        const end = s.completedAt || s.lastActivityAt || s.updatedAt || new Date();
        const start = s.startedAt;
        s.timeSpent = Math.max(1, Math.floor((new Date(end) - new Date(start)) / 1000));
      }
      sessionMap[s.formId].push(s);
    });

    responses.forEach(r => {
      const formId = r.questionId;
      const formKey = formId;
      const formInfo = formMainQuestionMap[formKey];

      // Only process if we have main question info
      if (!formInfo || !formInfo.mainQuestionId) {
        console.log(`No main question found for form: ${formId}`);
        return;
      }

      if (!formMap[formId]) {
        formMap[formId] = {
          formId,
          formTitle: formInfo.title || formId,
          answerDistribution: {},
          responseCount: 0,
          totalDuration: 0,
          durationCount: 0,
          avgTimeSpent: 0
        };
      }

      formMap[formId].responseCount++;

      // ========== ONLY process the MAIN QUESTION answer ==========
      const answers = r.answers instanceof Map ? Object.fromEntries(r.answers) : (r.answers || {});

      // Get the answer for the main question only
      const mainAnswer = answers[formInfo.mainQuestionId];

      if (mainAnswer !== null && mainAnswer !== undefined) {
        const answerValue = String(mainAnswer).trim();

        // Count in overall distribution
        overallAnswerDistribution[answerValue] = (overallAnswerDistribution[answerValue] || 0) + 1;

        // Count in form-specific distribution
        formMap[formId].answerDistribution[answerValue] =
          (formMap[formId].answerDistribution[answerValue] || 0) + 1;
      }

      // Time tracking (keep existing logic)
      const formSessions = sessionMap[formId] || [];
      const metaSessionId = r.submissionMetadata?.formSessionId;
      let matchingSession = null;

      if (metaSessionId) {
        matchingSession = formSessions.find(s => s.sessionId === metaSessionId);
      }
      if (!matchingSession) {
        matchingSession = formSessions.find(s => {
          const sessionTime = new Date(s.completedAt || s.lastActivityAt || s.updatedAt).getTime();
          const responseTime = new Date(r.createdAt || r.timestamp).getTime();
          const timeDiff = Math.abs(sessionTime - responseTime);
          const isSameUser = s.userId && adminObjectId && s.userId.toString() === adminObjectId.toString();
          const isAdminSubmission = r.submittedBy === adminName || r.submitterContact?.email === adminEmail;
          if (isSameUser || isAdminSubmission) {
            return timeDiff < 60 * 1000;
          }
          return timeDiff < 10 * 1000;
        });
      }

      if (matchingSession && matchingSession.timeSpent > 0) {
        formMap[formId].totalDuration += matchingSession.timeSpent;
        formMap[formId].durationCount++;
      } else if (r.status !== 'pending' && r.verifiedBy && r.verifiedBy.toString() === adminObjectId.toString() && r.verifiedAt) {
        const start = r.assignedAt || r.createdAt;
        const diffSeconds = Math.floor((new Date(r.verifiedAt) - new Date(start)) / 1000);
        if (diffSeconds > 0) {
          formMap[formId].totalDuration += Math.min(diffSeconds, 1800);
          formMap[formId].durationCount++;
        }
      }
    });

    // Calculate average time for each form
    Object.keys(formMap).forEach(id => {
      const f = formMap[id];
      f.totalTimeSpent = f.totalDuration;
      if (f.durationCount === 0) {
        const globalSessions = sessionMap[id] || [];
        const completedSessions = globalSessions.filter(s => s.timeSpent > 0);
        if (completedSessions.length > 0) {
          const total = completedSessions.reduce((sum, s) => sum + s.timeSpent, 0);
          f.avgTimeSpent = Math.round(total / completedSessions.length);
        }
      } else {
        f.avgTimeSpent = Math.round(f.totalDuration / f.durationCount);
      }
    });

    // Sort by response count descending
    const formBreakdown = Object.values(formMap).sort((a, b) => b.responseCount - a.responseCount);
    const followUpAnswers = {};

    responses.forEach(r => {
      const formId = r.questionId;
      const formInfo = formMainQuestionMap[formId];
      if (!formInfo || !formInfo.mainQuestionId) return;

      const answers = r.answers instanceof Map ? Object.fromEntries(r.answers) : (r.answers || {});
      const mainAnswer = answers[formInfo.mainQuestionId];
      if (!mainAnswer) return;

      const mainAnswerStr = String(mainAnswer).trim();

      // Only collect follow-up answers for non-first-option answers (Rejected/Rework etc.)
      const mainOptions = formInfo.mainQuestionOptions || [];
      const isNonApproved = mainOptions.indexOf(mainAnswerStr) > 0;
      if (!isNonApproved) return;

      if (!followUpAnswers[formId]) followUpAnswers[formId] = [];

      // Collect all answers for this response (excluding main question)
      const followUpData = {};
      Object.entries(answers).forEach(([questionId, value]) => {
        if (questionId !== formInfo.mainQuestionId) {
          followUpData[questionId] = value;
        }
      });

      followUpAnswers[formId].push({
        responseId: r._id.toString(),
        mainAnswer: mainAnswerStr,
        followUpData,
        submittedBy: r.submittedBy || r.submitterContact?.email || 'Unknown',
        createdAt: r.createdAt
      });
    });
    // Personal submissions (only count main question responses)
    const personalSubmissions = responses
      .filter(r => (r.submittedBy === adminName || r.submitterContact?.email === adminEmail))
      .slice(0, 10)
      .map(r => ({
        id: r._id.toString(),
        formTitle: formMainQuestionMap[r.questionId]?.title || r.questionId,
        submittedAt: r.createdAt,
        status: r.status
      }));

    // Return the updated response with ONLY main question answers
    const followUpTreeData = extractFollowUpTree(forms);

    res.json({
      success: true,
      data: {
        totalResponses,
        statusBreakdown,
        answerDistribution: overallAnswerDistribution,
        formBreakdown,
        followUpTree: followUpTreeData,
        personalSubmissions,
        followUpAnswers,
      }
    });

  } catch (error) {
    console.error('getAdminResponseDetails error:', error);
    res.status(500).json({ success: false, message: 'Internal server error' });
  }
};

// SuperAdmin: Get response details for a specific tenant
export const getTenantResponseDetails = async (req, res) => {
  try {
    const { tenantId } = req.params;
    const { startDate, endDate } = req.query;

    if (!tenantId) {
      return res.status(400).json({ success: false, message: 'Tenant ID is required' });
    }

    // Build date filter
    const start = startDate ? new Date(startDate) : new Date(Date.now() - 30 * 24 * 60 * 60 * 1000);
    const end = endDate ? new Date(endDate) : new Date();
    end.setHours(23, 59, 59, 999);

    // Get all responses for this tenant in the date range
    const responses = await Response.find({
      tenantId: tenantId,
      createdAt: { $gte: start, $lte: end }
    }).sort({ createdAt: -1 }).lean();

    const totalResponses = responses.length;

    // Status breakdown
    const statusBreakdown = { pending: 0, verified: 0, rejected: 0 };
    responses.forEach(r => {
      if (r.status === 'pending') statusBreakdown.pending++;
      else if (r.status === 'verified') statusBreakdown.verified++;
      else if (r.status === 'rejected') statusBreakdown.rejected++;
    });

    // Yes / No / N/A answer counts
    const yesNoNA = { yes: 0, no: 0, na: 0 };
    const formMap = {};

    // Get sessions for all users in this tenant
    const sessions = await FormSession.find({
      tenantId: tenantId,
      status: { $in: ['completed', 'in-progress'] },
      startedAt: { $gte: new Date(start.getTime() - 60 * 60 * 1000) }
    }).lean();

    const sessionMap = {};
    sessions.forEach(s => {
      if (!sessionMap[s.formId]) sessionMap[s.formId] = [];

      if (s.status === 'in-progress' && (!s.timeSpent || s.timeSpent === 0)) {
        const endTime = s.completedAt || s.lastActivityAt || s.updatedAt || new Date();
        const startTime = s.startedAt;
        s.timeSpent = Math.max(1, Math.floor((new Date(endTime) - new Date(startTime)) / 1000));
      }

      sessionMap[s.formId].push(s);
    });

    responses.forEach(r => {
      const formId = r.questionId;
      const formMainQuestionMap = {};
      const formKey = formId;
      const formInfo = formMainQuestionMap[formKey];

      // ✅ Always initialize formMap entry FIRST
      if (!formMap[formId]) {
        formMap[formId] = {
          formId,
          formTitle: formInfo?.title || formId,
          answerDistribution: {},
          responseCount: 0,
          totalDuration: 0,
          durationCount: 0,
          avgTimeSpent: 0
        };
      }

      // ✅ Always increment responseCount BEFORE early return
      formMap[formId].responseCount++;

      // Now safe to return early if no main question found
      if (!formInfo || !formInfo.mainQuestionId) {
        console.log(`No main question found for form: ${formId}`);
        return;
      }
      // Try to match with session for time tracking
      const formSessions = sessionMap[formId] || [];
      const metaSessionId = r.submissionMetadata?.formSessionId;

      let matchingSession = null;
      if (metaSessionId) {
        matchingSession = formSessions.find(s => s.sessionId === metaSessionId);
      }

      if (!matchingSession) {
        matchingSession = formSessions.find(s => {
          const sessionTime = new Date(s.completedAt || s.lastActivityAt || s.updatedAt).getTime();
          const responseTime = new Date(r.createdAt || r.timestamp).getTime();
          return Math.abs(sessionTime - responseTime) < 60 * 1000;
        });
      }

      let timeSpent = 0;

      // Try to get time from various sources
      if (matchingSession && matchingSession.timeSpent > 0) {
        timeSpent = matchingSession.timeSpent;
      } else if (r.timeSpent > 0) {
        // Use response's own timeSpent field
        timeSpent = r.timeSpent;
      } else if (r.startedAt && r.completedAt) {
        // Calculate from startedAt and completedAt
        timeSpent = Math.floor((new Date(r.completedAt) - new Date(r.startedAt)) / 1000);
      } else if (r.startedAt) {
        // If only startedAt exists, calculate until submission
        timeSpent = Math.floor((new Date(r.createdAt) - new Date(r.startedAt)) / 1000);
      }

      if (timeSpent > 0) {
        formMap[formId].totalDuration += timeSpent;
        formMap[formId].durationCount++;
      }

      // Process answers - handle various formats
      const answers = r.answers instanceof Map ? Object.fromEntries(r.answers) : (r.answers || {});
      Object.values(answers).forEach(val => {
        if (val === null || val === undefined) return;
        const strVal = String(val).toLowerCase().trim();
        if (strVal === 'yes' || strVal === 'y' || strVal === 'true' || strVal === '1') {
          yesNoNA.yes++;
          formMap[formId].yes++;
        }
        else if (strVal === 'no' || strVal === 'n' || strVal === 'false' || strVal === '0') {
          yesNoNA.no++;
          formMap[formId].no++;
        }
        else if (strVal === 'n/a' || strVal === 'na' || strVal === 'n or na' || strVal === 'not applicable') {
          yesNoNA.na++;
          formMap[formId].na++;
        }
      });
    });

    // Calculate average time for each form
    Object.keys(formMap).forEach(id => {
      const f = formMap[id];
      f.totalTimeSpent = f.totalDuration;
      if (f.durationCount > 0) {
        f.avgTimeSpent = Math.round(f.totalDuration / f.durationCount);
      }
    });

    // Enrich form titles
    const formIds = Object.keys(formMap);
    if (formIds.length > 0) {
      const forms = await Form.find(
        { $or: [{ id: { $in: formIds } }, { _id: { $in: formIds.filter(id => mongoose.Types.ObjectId.isValid(id)) } }] },
        { id: 1, _id: 1, title: 1 }
      ).lean();

      forms.forEach(f => {
        const key = f.id || f._id.toString();
        if (formMap[key]) {
          formMap[key].formTitle = f.title || key;
        }
      });
    }

    // Sort by response count
    const formBreakdown = Object.values(formMap).sort((a, b) => b.responseCount - a.responseCount);

    res.json({
      success: true,
      data: {
        totalResponses,
        statusBreakdown,
        yesNoNA,
        formBreakdown
      }
    });
  } catch (error) {
    console.error('getTenantResponseDetails error:', error);
    res.status(500).json({ success: false, message: 'Internal server error' });
  }
};

export const getResponseTimeAnalytics = async (req, res) => {
  try {
    const { formId } = req.params;
    const { startDate, endDate, groupBy = 'day' } = req.query;

    // Build match conditions
    const match = {
      questionId: formId,
      ...req.tenantFilter,
      isSectionSubmit: { $ne: true }
    };

    if (startDate || endDate) {
      match.createdAt = {};
      if (startDate) match.createdAt.$gte = new Date(startDate);
      if (endDate) {
        const end = new Date(endDate);
        end.setHours(23, 59, 59, 999);
        match.createdAt.$lte = end;
      }
    }

    // Get responses with timing data
    const responses = await Response.find(match)
      .populate('assignedTo', 'firstName lastName email')
      .sort({ createdAt: -1 })
      .lean();

    // Calculate time statistics
    const times = responses
      .map(r => r.submissionMetadata?.timeSpent)
      .filter(t => t > 0);

    const stats = {
      totalResponses: responses.length,
      responsesWithTiming: times.length,
      averageTime: times.length > 0
        ? Math.round(times.reduce((a, b) => a + b, 0) / times.length)
        : 0,
      medianTime: times.length > 0
        ? calculateMedian(times)
        : 0,
      minTime: times.length > 0 ? Math.min(...times) : 0,
      maxTime: times.length > 0 ? Math.max(...times) : 0,
      timeDistribution: calculateTimeDistribution(times),
      byDay: groupResponsesByDay(responses, groupBy),
      byHour: groupResponsesByHour(responses)
    };

    // Get question-level timings from FormSession
    const sessions = await FormSession.find({
      formId: formId,
      status: 'completed',
      questionTimings: { $exists: true, $ne: [] }
    }).lean();

    const questionTimings = {};
    sessions.forEach(session => {
      if (session.questionTimings) {
        session.questionTimings.forEach(q => {
          if (!questionTimings[q.questionId]) {
            questionTimings[q.questionId] = {
              questionId: q.questionId,
              questionText: q.questionText,
              questionType: q.questionType,
              times: [],
              averageTime: 0,
              totalTime: 0,
              responseCount: 0
            };
          }
          if (q.timeSpent) {
            questionTimings[q.questionId].times.push(q.timeSpent);
            questionTimings[q.questionId].totalTime += q.timeSpent;
            questionTimings[q.questionId].responseCount++;
          }
        });
      }
    });

    // Calculate averages for questions
    Object.values(questionTimings).forEach(q => {
      q.averageTime = q.responseCount > 0
        ? Math.round(q.totalTime / q.responseCount)
        : 0;
      q.timeSpentSeconds = q.averageTime;
      q.timeSpentFormatted = formatTimeDuration(q.averageTime);
    });

    // Get fastest and slowest submissions
    const fastestSubmissions = [...responses]
      .filter(r => r.submissionMetadata?.timeSpent > 0)
      .sort((a, b) => (a.submissionMetadata?.timeSpent || 0) - (b.submissionMetadata?.timeSpent || 0))
      .slice(0, 5)
      .map(r => ({
        id: r.id,
        submittedBy: r.submittedBy,
        timeSpent: r.submissionMetadata?.timeSpent,
        timeSpentFormatted: formatTimeDuration(r.submissionMetadata?.timeSpent),
        createdAt: r.createdAt
      }));

    const slowestSubmissions = [...responses]
      .filter(r => r.submissionMetadata?.timeSpent > 0)
      .sort((a, b) => (b.submissionMetadata?.timeSpent || 0) - (a.submissionMetadata?.timeSpent || 0))
      .slice(0, 5)
      .map(r => ({
        id: r.id,
        submittedBy: r.submittedBy,
        timeSpent: r.submissionMetadata?.timeSpent,
        timeSpentFormatted: formatTimeDuration(r.submissionMetadata?.timeSpent),
        createdAt: r.createdAt
      }));

    res.json({
      success: true,
      data: {
        summary: stats,
        questionTimings: Object.values(questionTimings).sort((a, b) => b.averageTime - a.averageTime),
        fastestSubmissions,
        slowestSubmissions,
        recentResponses: responses.slice(0, 20).map(r => ({
          id: r.id,
          submittedBy: r.submittedBy,
          timeSpent: r.submissionMetadata?.timeSpent,
          timeSpentFormatted: formatTimeDuration(r.submissionMetadata?.timeSpent),
          createdAt: r.createdAt,
          status: r.status
        }))
      }
    });

  } catch (error) {
    console.error('Get response time analytics error:', error);
    res.status(500).json({
      success: false,
      message: 'Internal server error'
    });
  }
};
function calculateMedian(arr) {
  if (arr.length === 0) return 0;
  const sorted = [...arr].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  if (sorted.length % 2 === 0) {
    return (sorted[middle - 1] + sorted[middle]) / 2;
  }
  return sorted[middle];
}

function calculateTimeDistribution(times) {
  if (times.length === 0) return {};

  const buckets = {
    '0-30s': 0,
    '30s-1m': 0,
    '1-2m': 0,
    '2-5m': 0,
    '5-10m': 0,
    '10-20m': 0,
    '20-30m': 0,
    '30m+': 0
  };

  times.forEach(time => {
    if (time <= 30) buckets['0-30s']++;
    else if (time <= 60) buckets['30s-1m']++;
    else if (time <= 120) buckets['1-2m']++;
    else if (time <= 300) buckets['2-5m']++;
    else if (time <= 600) buckets['5-10m']++;
    else if (time <= 1200) buckets['10-20m']++;
    else if (time <= 1800) buckets['20-30m']++;
    else buckets['30m+']++;
  });

  return buckets;
}

function groupResponsesByDay(responses, groupBy) {
  const grouped = {};

  responses.forEach(response => {
    const date = new Date(response.createdAt);
    let key;

    if (groupBy === 'hour') {
      key = `${date.toISOString().split('T')[0]} ${date.getHours()}:00`;
    } else if (groupBy === 'week') {
      const weekStart = new Date(date);
      weekStart.setDate(date.getDate() - date.getDay());
      key = weekStart.toISOString().split('T')[0];
    } else {
      key = date.toISOString().split('T')[0];
    }

    if (!grouped[key]) {
      grouped[key] = {
        date: key,
        count: 0,
        totalTime: 0,
        averageTime: 0,
        responses: []
      };
    }

    const timeSpent = response.submissionMetadata?.timeSpent || 0;
    grouped[key].count++;
    grouped[key].totalTime += timeSpent;
    grouped[key].responses.push(timeSpent);
  });

  // Calculate averages
  Object.values(grouped).forEach(day => {
    day.averageTime = day.count > 0 ? Math.round(day.totalTime / day.count) : 0;
    day.averageTimeFormatted = formatTimeDuration(day.averageTime);
    delete day.responses;
  });

  return Object.values(grouped).sort((a, b) => new Date(a.date) - new Date(b.date));
}

function groupResponsesByHour(responses) {
  const hourly = {};

  for (let i = 0; i < 24; i++) {
    hourly[i] = { hour: i, count: 0, totalTime: 0, averageTime: 0 };
  }

  responses.forEach(response => {
    const hour = new Date(response.createdAt).getHours();
    const timeSpent = response.submissionMetadata?.timeSpent || 0;

    hourly[hour].count++;
    hourly[hour].totalTime += timeSpent;
  });

  // Calculate averages
  Object.values(hourly).forEach(h => {
    h.averageTime = h.count > 0 ? Math.round(h.totalTime / h.count) : 0;
    h.averageTimeFormatted = formatTimeDuration(h.averageTime);
  });

  return Object.values(hourly);
}

export const getInspectorSummary = async (req, res) => {
  try {
    const { role, _id: userId, tenantId: userTenantId } = req.user;
    const { startDate, endDate, formId, tenantId: queryTenantId } = req.query;

    const shouldBypassCache = req.query.forceNetwork === 'true' || req.query.bypassCache === 'true';
    const cacheKey = 'insp_summary_' + (userTenantId || 'superadmin') + '_' + (formId || 'all') + '_' + (startDate || '') + '_' + (endDate || '') + '_' + (queryTenantId || '');
    if (!shouldBypassCache) {
      const cached = appCache.get(cacheKey);
      if (cached) {
        return res.json(cached);
      }
    }

    let matchFilter = {};

    // Helper to get array of [string, ObjectId] for any tenantId
    const getTenantValues = (tId) => {
      if (!tId) return [];
      const tIdStr = tId.toString();
      const tIdObj = mongoose.Types.ObjectId.isValid(tIdStr) ? new mongoose.Types.ObjectId(tIdStr) : null;
      return [tIdStr, tIdObj].filter(Boolean);
    };

    // Internal Tracking: Check for cross-tenant access first
    if (queryTenantId && queryTenantId !== userTenantId?.toString()) {
      let hasAccess = false;
      if (role === 'superadmin') {
        hasAccess = true;
      } else if (userTenantId) {
        const currentUserTenant = await Tenant.findById(userTenantId).lean();
        if (currentUserTenant && currentUserTenant.internalTrackingEnabled) {
          const allowedIds = (currentUserTenant.allowedTenantIds || []).map(id => id.toString());
          if (allowedIds.includes(queryTenantId)) {
            hasAccess = true;
          }
        }
      }

      if (hasAccess) {
        const vals = getTenantValues(queryTenantId);
        matchFilter = { tenantId: vals.length === 1 ? vals[0] : { $in: vals } };
      } else {
        return res.status(403).json({ success: false, message: 'Access to this tenant is denied for Inspector Summary.' });
      }
    } else {
      // Default behavior if no tenantId is specified in query
      if (role === 'superadmin') {
        // No initial filter for superadmin, can see all
      } else if (role === 'admin' || role === 'subadmin') {
        const vals = getTenantValues(userTenantId);
        matchFilter.tenantId = vals.length === 1 ? vals[0] : { $in: vals };
      } else if (role === 'inspector') {
        matchFilter.createdBy = new mongoose.Types.ObjectId(userId);
      } else {
        const vals = getTenantValues(userTenantId);
        matchFilter.tenantId = vals.length === 1 ? vals[0] : { $in: vals };
      }
    }

    if (formId) {
      matchFilter.questionId = formId;
    }

    // Date filtering - handle inclusive days and IST timezone boundaries
    if (startDate || endDate) {
      matchFilter.createdAt = {};
      if (startDate) {
        const s = new Date(startDate.includes('T') ? startDate : `${startDate}T00:00:00.000Z`);
        matchFilter.createdAt.$gte = s;
      }
      if (endDate) {
        const e = new Date(endDate.includes('T') ? endDate : `${endDate}T23:59:59.999Z`);
        matchFilter.createdAt.$lte = e;
      }
    }

    // Fetch all relevant responses (capped with maxTimeMS to prevent server blocking)
    console.log('getInspectorSummary - matchFilter:', JSON.stringify(matchFilter, null, 2));
    const responses = await Response.find(matchFilter)
      .sort({ createdAt: -1 })
      .limit(5000)
      .maxTimeMS(15000)
      .select('_id questionId formId status answers chassisNumber createdBy submittedBy createdAt biwReview tenantId isDispatched')
      .lean();
    console.log(`getInspectorSummary - found: ${responses?.length || 0} responses`);

    if (!responses || responses.length === 0) {
      return res.json({ success: true, data: { summary: [], allStatuses: [] } });
    }

    // Get all unique form IDs from these responses
    const formIds = [...new Set(responses.map(r => r.questionId?.toString()).filter(Boolean))];
    const forms = await Form.find({
      $or: [
        { id: { $in: formIds } },
        { _id: { $in: formIds.filter(id => mongoose.Types.ObjectId.isValid(id)) } }
      ]
    }).lean();

    // Create a map of formId -> chassisQuestionId
    const formChassisMap = {};
    forms.forEach(f => {
      let chassisId = null;
      // ✅ FIX: Use 'f' instead of 'form'
      if (f.sections) {
        for (const section of f.sections) {
          if (section.questions) {
            for (const q of section.questions) {
              if (
                q.type === 'chassis' ||
                q.type === 'chassisWithZone' ||
                q.type === 'chassisWithoutZone' ||
                q.type === 'zone-in' ||
                q.type === 'zone-out' ||
                q.text?.toLowerCase().includes('chassis') ||
                q.trackResponseRank === true ||
                q.trackResponseRank === 'true' ||
                q.trackResponseQuestion === true ||
                q.trackResponseQuestion === 'true'
              ) {
                chassisId = q.id;
                break;
              }
            }
          }
          if (chassisId) break;
        }
      }
      if (f.id) formChassisMap[f.id] = chassisId;
      if (f._id) formChassisMap[f._id.toString()] = chassisId;
    });

    console.log('🔄 [getInspectorSummary] formChassisMap:', formChassisMap);

    // Group responses by item (Chassis) for status calculation
    const itemGroups = {};
    responses.forEach(r => {
      const formId = r.questionId?.toString();
      const chassisId = formChassisMap[formId];
      let itemId = `unknown_${r._id}`;

      if (chassisId && r.answers) {
        const answersObj = r.answers instanceof Map ? Object.fromEntries(r.answers) : r.answers;
        const answer = answersObj[chassisId];
        if (answer) {
          if (typeof answer === 'object') {
            itemId = `${formId}_${answer.chassisNumber || JSON.stringify(answer)}`;
          } else {
            itemId = `${formId}_${String(answer)}`;
          }
        }
      } else {
        itemId = `${formId}_untracked_${r._id}`;
      }

      if (!itemGroups[itemId]) itemGroups[itemId] = [];
      itemGroups[itemId].push(r);
    });

    // Calculate status for each response
    const calculatedStatuses = {};
    Object.values(itemGroups).forEach(group => {
      let reworkCount = 0;
      let hasBeenReworked = false;

      group.forEach((r, index) => {
        let isRework = false;
        let isAccepted = false;
        let isRejected = false;
        let foundStatus = null;

        if (r.review?.status || r.review?.reviewOption) {
          const rs = String(r.review.status || r.review.reviewOption).toLowerCase();
          if (rs.includes('reject')) isRejected = true;
          else if (rs.includes('rework')) isRework = true;
          else if (rs.includes('accept') || rs.includes('ok')) isAccepted = true;
        }
        if (r.status) {
          const st = String(r.status).toLowerCase();
          if (st.includes('reject')) isRejected = true;
          else if (st.includes('rework')) isRework = true;
        }

        const answersObj = r.answers instanceof Map ? Object.fromEntries(r.answers) : r.answers;
        if (answersObj) {
          Object.values(answersObj).forEach(ans => {
            if (ans === null || ans === undefined) return;

            let s = '';
            if (typeof ans === 'object' && ans.status) {
              s = String(ans.status).trim();
            } else if (typeof ans === 'string') {
              s = ans.trim();
            }

            if (!s) return;
            const sl = s.toLowerCase();

            if (sl === 'rework' || sl === 'reworked' || sl.includes('re-rework')) {
              isRework = true;
            } else if (
              sl === 'accepted' ||
              sl === 'rework completed' ||
              sl === 'verified' ||
              sl === 'yes' ||
              sl === 'direct ok' ||
              sl === 'rework accepted'
            ) {
              isAccepted = true;
            } else if (sl === 'rejected' || sl === 'no') {
              isRejected = true;
            } else {
              foundStatus = s;
            }
          });
        }

        let finalStatus = 'Pending';
        if (isRejected) {
          finalStatus = 'Rejected';
        } else if (isRework) {
          reworkCount++;
          hasBeenReworked = true;
          finalStatus = 'Rework QC Pending';
        } else if (isAccepted) {
          if (index === 0 && !hasBeenReworked) {
            finalStatus = 'Direct Ok';
          } else {
            finalStatus = 'Rework QC Completed';
          }
        } else if (foundStatus) {
          finalStatus = foundStatus;
        }

        calculatedStatuses[r._id.toString()] = finalStatus;
      });
    });

    // First, lookup all users matching submitter names across these responses
    const submitterNames = [...new Set(
      responses
        .map(r => (r.submittedBy || '').replace(/\u00a0/g, ' ').replace(/\s+/g, ' ').trim())
        .filter(n => n && n.toLowerCase() !== 'excel import' && n.toLowerCase() !== 'anonymous')
    )];

    let submitterUsers = [];
    if (submitterNames.length > 0) {
      const orClauses = [];
      submitterNames.forEach(name => {
        const cleanLower = name.toLowerCase();
        orClauses.push({ email: cleanLower });
        orClauses.push({ username: { $regex: new RegExp(`^${name}$`, 'i') } });
        orClauses.push({ $expr: { $eq: [{ $toLower: { $concat: ['$firstName', ' ', '$lastName'] } }, cleanLower] } });
        orClauses.push({ $expr: { $eq: [{ $toLower: { $concat: ['$firstName', '$lastName'] } }, cleanLower.replace(/\s+/g, '')] } });

        const parts = name.split(' ').filter(Boolean);
        if (parts.length >= 2) {
          const first = parts.slice(0, -1).join(' ');
          const last = parts[parts.length - 1];
          orClauses.push({
            firstName: { $regex: new RegExp(`^${first}`, 'i') },
            lastName: { $regex: new RegExp(`^${last}`, 'i') }
          });
        }
      });
      submitterUsers = await User.find({ $or: orClauses }).lean();
    }

    const nameToUserMap = {};
    submitterUsers.forEach(u => {
      const fn = `${u.firstName || ''} ${u.lastName || ''}`.replace(/\u00a0/g, ' ').replace(/\s+/g, ' ').trim().toLowerCase();
      if (fn) nameToUserMap[fn] = u;
      if (u.username) nameToUserMap[u.username.toLowerCase()] = u;
      if (u.email) nameToUserMap[u.email.toLowerCase()] = u;
      if (u.firstName) nameToUserMap[u.firstName.toLowerCase()] = u;
    });

    // Now aggregate per inspector and date
    const inspectorData = {};
    for (const r of responses) {
      const rawSub = (r.submittedBy || '').replace(/\u00a0/g, ' ').replace(/\s+/g, ' ').trim();
      let matchedInspUser = null;
      if (rawSub && rawSub.toLowerCase() !== 'excel import') {
        matchedInspUser = nameToUserMap[rawSub.toLowerCase()];
      }

      const inspectorId = matchedInspUser ? matchedInspUser._id.toString() : (r.createdBy?.toString() || rawSub || 'unknown');
      const inspectorName = matchedInspUser
        ? `${matchedInspUser.firstName} ${matchedInspUser.lastName}`.trim()
        : (rawSub || 'Unknown Inspector');

      if (!inspectorId || inspectorId === 'unknown') continue;

      // Extract date string YYYY-MM-DD in IST (Asia/Kolkata)
      const rawDate = r.effectiveTs ? new Date(r.effectiveTs) : (r.createdAt ? new Date(r.createdAt) : new Date());
      const validTime = !isNaN(rawDate.getTime()) ? rawDate.getTime() : Date.now();
      const istDate = new Date(validTime + (5.5 * 60 * 60 * 1000));
      const dateIST = istDate.toISOString().split('T')[0];
      const formId = r.questionId?.toString() || 'unknown';
      const key = `${inspectorId}_${dateIST}_${formId}`;

      if (!inspectorData[key]) {
        inspectorData[key] = {
          userId: inspectorId,
          inspectorName: inspectorName,
          matchedUser: matchedInspUser,
          date: dateIST,
          formId: formId,
          tenantId: matchedInspUser?.tenantId || r.tenantId,
          totalInspection: 0,
          statusCounts: {
            'Direct Ok': 0,
            'Rework QC Completed': 0,
            'Rework QC Pending': 0,
            'Rejected': 0,
            'Dispatched': 0
          }
        };
      }

      const stats = inspectorData[key];
      const status = calculatedStatuses[r._id.toString()];
      stats.totalInspection++;

      if (stats.statusCounts.hasOwnProperty(status)) {
        stats.statusCounts[status]++;
      } else {
        stats.statusCounts[status] = (stats.statusCounts[status] || 0) + 1;
      }

      // Increment Dispatched count separately if it's dispatched
      if (r.isDispatched) {
        stats.statusCounts['Dispatched']++;
      }
    }

    // Join with User, Tenant, and Shift details
    const finalSummary = [];
    const entryKeys = Object.keys(inspectorData);
    const userIds = [...new Set(entryKeys.map(k => inspectorData[k].userId).filter(id => mongoose.Types.ObjectId.isValid(id)))];
    const formIdsToFetch = [...new Set(entryKeys.map(k => inspectorData[k].formId))].filter(id => id !== 'unknown');

    const users = await User.find({ _id: { $in: userIds } }).lean();
    const fetchedForms = await Form.find({
      $or: [
        { id: { $in: formIdsToFetch } },
        { _id: { $in: formIdsToFetch.filter(id => mongoose.Types.ObjectId.isValid(id)) } }
      ]
    }).lean();

    const tenantIds = [...new Set([...users.map(u => u.tenantId), ...submitterUsers.map(u => u.tenantId)].filter(Boolean))];
    const tenants = await Tenant.find({ _id: { $in: tenantIds } }).lean();
    const shifts = await Shift.find({ tenantId: { $in: tenantIds }, isActive: true }).lean();

    for (const key of entryKeys) {
      const stats = inspectorData[key];
      const user = users.find(u => u._id.toString() === stats.userId) || stats.matchedUser;

      const tenant = user ? tenants.find(t => t._id.toString() === user.tenantId?.toString()) : null;
      const shift = user ? shifts.find(s => s.assignedInspectors.some(id => id.toString() === stats.userId)) : null;
      const formInfo = fetchedForms.find(f => f.id === stats.formId || f._id.toString() === stats.formId);

      finalSummary.push({
        tenantName: tenant ? (tenant.companyName || tenant.name) : 'N/A',
        date: stats.date,
        shift: shift ? shift.displayName : 'N/A',
        formTitle: formInfo ? formInfo.title : 'N/A',
        qcInspector: user ? `${user.firstName} ${user.lastName}`.trim() : (stats.inspectorName || 'Unknown Inspector'),
        role: user ? user.role : 'inspector',
        username: user ? user.username : '',
        email: user ? user.email : '',
        isActive: user ? user.isActive : true,
        status: user ? user.status : 'active',
        totalInspection: stats.totalInspection,
        statusCounts: stats.statusCounts,
        userId: stats.userId,
        formId: stats.formId
      });
    }

    // Sort by date descending
    finalSummary.sort((a, b) => new Date(b.date) - new Date(a.date));

    // Static display order for the main columns
    const allStatuses = ['Direct Ok', 'Rework QC Completed', 'Rework QC Pending', 'Rejected', 'Dispatched'];

    const responsePayload = {
      success: true,
      data: {
        summary: finalSummary,
        allStatuses
      }
    };
    appCache.set(cacheKey, responsePayload, 180);
    res.json(responsePayload);
  } catch (error) {
    console.error('getInspectorSummary error:', error);
    res.status(500).json({ success: false, message: 'Internal server error' });
  }
};

function formatTimeDuration(seconds) {
  if (!seconds) return '0s';
  const h = Math.floor(seconds / 3600);
  const m = Math.floor((seconds % 3600) / 60);
  const s = Math.floor(seconds % 60);

  if (h > 0) return `${h}h ${m}m ${s}s`;
  if (m > 0) return `${m}m ${s}s`;
  return `${s}s`;
}

export const getMyReviewStats = async (req, res) => {
  try {
    const userId = req.user._id;
    const userEmail = req.user.email;
    const userUsername = req.user.username;

    // Get total responses by this user
    // We match by createdBy (ObjectId) or submittedBy (email/username)
    const totalResponses = await Response.countDocuments({
      $or: [
        { createdBy: userId },
        { submittedBy: userEmail },
        { submittedBy: userUsername }
      ]
    });

    // Find all reviews for this user to calculate accurate stats
    // submitterId can be stored as ObjectId string or email/name
    const reviews = await Review.find({
      $or: [
        { submitterId: userId.toString() },
        { submitterId: userEmail },
        { submitterId: userUsername }
      ]
    });

    const total = reviews.length;
    const accepted = reviews.filter(r => r.reviewOption === 'Accepted').length;
    const rejected = reviews.filter(r => r.reviewOption === 'Rejected').length;
    const rework = reviews.filter(r => r.reviewOption === 'Rework').length;

    // Calculate score from actual review data: (Accepted / Total) * 100
    const performanceScore = total > 0 ? Math.round((accepted / total) * 100) : 0;

    const stats = {
      totalResponses,
      reviewed: total,
      accepted,
      rejected,
      rework,
      performanceScore
    };

    res.json({
      success: true,
      data: stats
    });
  } catch (error) {
    console.error('Error in getMyReviewStats:', error);
    res.status(500).json({
      success: false,
      message: 'Failed to fetch review statistics'
    });
  }
};

// ─── Shared appCache for the performance table (5 min TTL, auto-invalidated on mutations) ───
const PERFORMANCE_TABLE_CACHE_TTL_SEC = 300; // 5 minutes
const inFlightAnalyticsRequests = new Map();

const runCoalesced = async (key, fn) => {
  if (inFlightAnalyticsRequests.has(key)) {
    console.log(`[Analytics Coalesce] Joining in-flight computation for ${key}`);
    return inFlightAnalyticsRequests.get(key);
  }
  const promise = (async () => {
    try {
      return await fn();
    } finally {
      inFlightAnalyticsRequests.delete(key);
    }
  })();
  inFlightAnalyticsRequests.set(key, promise);
  return promise;
};

const buildPerformanceTableCacheKey = ({
  tenantKey, startDate, endDate, formId, queryTenantId, page, limit, timestampMode
}) => `performance_table_v32_${JSON.stringify({ tenantKey, startDate, endDate, formId, queryTenantId, page, limit, timestampMode })}`;

const IGNORED_UNIT_TOKENS = new Set([
  'TVS', 'SAIFY', 'LMPL', 'SREEDEVI', 'SRIDEVI', 'NAHARS',
  'OK', 'NO', 'YES', 'NA', 'N/A', 'NONE', '-', 'UNKNOWN',
  'PASS', 'FAIL', 'REWORK', 'ACCEPTED', 'REJECTED', 'VERIFIED', 'DIRECT OK'
]);

const normalizeRealUnit = (raw) => {
  const s = String(raw || '').trim();
  if (!s || s.length < 3 || s.length > 40) return '';
  const up = s.toUpperCase();
  if (IGNORED_UNIT_TOKENS.has(up)) return '';
  if (!/\d/.test(s)) return '';
  return s.toLowerCase();
};

const unwrapAnswerScalar = (val) => {
  if (val === null || val === undefined) return '';
  if (typeof val === 'string' || typeof val === 'number') return String(val).trim();
  if (typeof val === 'object') {
    const cand =
      val.value ??
      val.chassisNumber ??
      val.serialNumber ??
      val.identificationNumber ??
      val.text ??
      val.answer ??
      val.label ??
      '';
    if (typeof cand === 'string' || typeof cand === 'number') return String(cand).trim();
  }
  return '';
};

const buildFormChassisQuestionMap = (forms = []) => {
  const formChassisQuestionMap = {};
  const allChassisQuestionIdsSet = new Set(['chassis', 'chassis_number', 'identification_number']);

  (forms || []).forEach(f => {
    const idStr = f.id ? f.id.toString() : '';
    const mongoIdStr = f._id ? f._id.toString() : '';
    const fIds = [idStr, mongoIdStr].filter(Boolean);
    let primaryChassisQId = null;
    const idQuestionIds = [];

    (f.sections || []).forEach(sec => {
      (sec.questions || []).forEach(q => {
        if (!q || !q.id) return;
        const qTextLow = String(q.text || '').trim().toLowerCase();
        const qType = q.type || '';
        const isChassisField =
          qType === 'chassis' ||
          qType === 'chassisWithZone' ||
          qType === 'chassisWithoutZone' ||
          qTextLow === 'chassis number' ||
          qTextLow === 'identification number' ||
          qTextLow === 'id number' ||
          qTextLow === 'chassis' ||
          qTextLow === 'chassis / vin' ||
          qTextLow.includes('chassis number') ||
          qTextLow.includes('identification number') ||
          qTextLow.includes('id number') ||
          qTextLow.includes('registration number');

        if (isChassisField) {
          if (!primaryChassisQId) primaryChassisQId = q.id;
          idQuestionIds.push(q.id);
          allChassisQuestionIdsSet.add(q.id);
        }
      });
    });

    fIds.forEach(fid => {
      formChassisQuestionMap[fid] = { primaryChassisQId, idQuestionIds };
    });
  });

  return {
    formChassisQuestionMap,
    allChassisQuestionIds: Array.from(allChassisQuestionIdsSet)
  };
};

const inspectResponseAnswers = (answers) => {
  let hasDefectInAnswers = false;
  let hasAcceptedAnswer = false;
  let hasRejectedAnswer = false;
  let foundStatus = null;

  if (!answers || typeof answers !== 'object') {
    return { hasDefectInAnswers, hasAcceptedAnswer, hasRejectedAnswer, foundStatus };
  }

  const answersObj = answers instanceof Map ? Object.fromEntries(answers) : answers;
  Object.values(answersObj).forEach(ans => {
    if (ans === null || ans === undefined) return;
    const isObj = typeof ans === 'object';
    let s = '';
    if (isObj && ans.status) {
      s = String(ans.status).trim();
    } else if (typeof ans === 'string') {
      s = ans.trim();
    }
    if (!s) return;

    const sl = s.toLowerCase();
    if (
      sl === 'rework' ||
      sl === 'reworked' ||
      sl === 'rework 1' ||
      sl === 'rework 2' ||
      sl.includes('re-rework') ||
      sl === 'defect' ||
      sl === 'not ok' ||
      sl === 'fail' ||
      (isObj && sl === 'no')
    ) {
      hasDefectInAnswers = true;
    } else if (
      sl === 'accepted' ||
      sl === 'rework completed' ||
      sl === 'verified' ||
      sl === 'direct ok' ||
      sl === 'rework accepted' ||
      (isObj && sl === 'ok')
    ) {
      hasAcceptedAnswer = true;
    } else if (sl === 'rejected' || sl === 'reject') {
      hasRejectedAnswer = true;
    } else if (!foundStatus) {
      foundStatus = s;
    }
  });

  return { hasDefectInAnswers, hasAcceptedAnswer, hasRejectedAnswer, foundStatus };
};

const extractUnitKeyFromDoc = (doc, formCanonicalIdMap, formChassisQuestionMap) => {
  const rawFormKey = doc.questionId ? doc.questionId.toString() : (doc.formId ? doc.formId.toString() : '');
  const mappedCanon = formCanonicalIdMap instanceof Map
    ? formCanonicalIdMap.get(rawFormKey)
    : (formCanonicalIdMap ? formCanonicalIdMap[rawFormKey] : null);
  const canonFormKey = mappedCanon || rawFormKey;

  const formMeta = (formChassisQuestionMap && (formChassisQuestionMap[rawFormKey] || formChassisQuestionMap[canonFormKey])) || {};
  const answersObj = doc.answers instanceof Map ? Object.fromEntries(doc.answers) : (doc.answers && typeof doc.answers === 'object' ? doc.answers : null);
  const candObj = doc.unitCandidates && typeof doc.unitCandidates === 'object' ? doc.unitCandidates : null;

  const lookupField = (key) => {
    if (!key) return '';
    if (candObj && candObj[key] !== undefined && candObj[key] !== null) {
      const v = unwrapAnswerScalar(candObj[key]);
      if (v) return v;
    }
    if (answersObj && answersObj[key] !== undefined && answersObj[key] !== null) {
      const v = unwrapAnswerScalar(answersObj[key]);
      if (v) return v;
    }
    return '';
  };

  let chosenNorm = '';
  const tryCandidate = (rawVal) => {
    if (chosenNorm) return;
    const norm = normalizeRealUnit(rawVal);
    if (norm) chosenNorm = norm;
  };

  if (formMeta.primaryChassisQId) {
    tryCandidate(lookupField(formMeta.primaryChassisQId));
  }
  if (!chosenNorm && Array.isArray(formMeta.idQuestionIds)) {
    for (const qid of formMeta.idQuestionIds) {
      tryCandidate(lookupField(qid));
      if (chosenNorm) break;
    }
  }
  if (!chosenNorm) {
    tryCandidate(lookupField('chassis_number'));
    tryCandidate(lookupField('chassis'));
    tryCandidate(lookupField('identification_number'));
  }
  if (!chosenNorm && candObj) {
    for (const val of Object.values(candObj)) {
      tryCandidate(unwrapAnswerScalar(val));
      if (chosenNorm) break;
    }
  }
  if (!chosenNorm) {
    tryCandidate(doc.chassisNumber);
    tryCandidate(doc.submissionMetadata?.chassisNumber);
  }

  return chosenNorm
    ? { isTracked: true, key: `${canonFormKey}::${chosenNorm}`, formKey: canonFormKey, rawFormKey, normUnit: chosenNorm }
    : { isTracked: false, key: `untracked::${doc._id || doc.id || Math.random()}`, formKey: canonFormKey, rawFormKey, normUnit: '' };
};

const evaluateResponseStep = (doc) => {
  const rawStatus = String(doc.status || '').trim();
  const rawLower = rawStatus.toLowerCase();
  const hasExplicitDispatchedAt = doc.dispatchedAt !== null && doc.dispatchedAt !== undefined && doc.dispatchedAt !== '';
  const isDispatched = Boolean(doc.isDispatched || hasExplicitDispatchedAt);

  const ansFlags = (doc.hasDefectInAnswers !== undefined)
    ? {
        hasDefectInAnswers: Boolean(doc.hasDefectInAnswers),
        hasAcceptedAnswer: Boolean(doc.hasAcceptedAnswer),
        hasRejectedAnswer: Boolean(doc.hasRejectedAnswer),
        foundStatus: null
      }
    : inspectResponseAnswers(doc.answers);

  const rawIsExplicitReworkAccepted = rawLower.includes('rework accept') || rawLower.includes('rework complete');
  const rawIsRejected = rawLower.includes('reject');
  const rawIsDefectOrRework =
    !rawIsExplicitReworkAccepted &&
    !rawIsRejected &&
    (rawLower.includes('rework') || rawLower.includes('defect') || rawLower.includes('fail'));

  const reviewIsRejected =
    !isDispatched &&
    !rawIsExplicitReworkAccepted &&
    (doc.biwReview?.status === 'Rejected' ||
      doc.review?.status === 'Rejected' ||
      doc.review?.reviewOption === 'Rejected');

  const reviewIsRework =
    !isDispatched &&
    !rawIsExplicitReworkAccepted &&
    (doc.biwReview?.status === 'Reworked' ||
      doc.review?.status === 'Rework' ||
      doc.review?.status === 'Reworked' ||
      doc.review?.reviewOption === 'Rework' ||
      doc.review?.reviewOption === 'Reworked');

  const stepIsRejected =
    !isDispatched &&
    !rawIsExplicitReworkAccepted &&
    (rawIsRejected ||
      reviewIsRejected ||
      (ansFlags.hasRejectedAnswer && !ansFlags.hasDefectInAnswers && (!rawLower || rawLower === 'pending')));

  const stepHasDefectOrRework = rawIsDefectOrRework || ansFlags.hasDefectInAnswers || reviewIsRework;
  const stepIsReworkLifecycleMarker = stepHasDefectOrRework || stepIsRejected || rawIsExplicitReworkAccepted;

  return {
    doc,
    rawStatus,
    rawLower,
    isDispatched,
    rawIsExplicitReworkAccepted,
    stepIsRejected,
    stepHasDefectOrRework,
    stepIsReworkLifecycleMarker
  };
};

const pickLatestField = (group, getter) => {
  for (let i = group.length - 1; i >= 0; i--) {
    const val = getter(group[i].doc);
    if (val !== null && val !== undefined && val !== '') return val;
  }
  return undefined;
};

const resolveUnitLifecycleGroups = (docs, { formCanonicalIdMap, formChassisQuestionMap } = {}) => {
  if (!Array.isArray(docs) || docs.length === 0) return [];

  const sortedDocs = [...docs].sort((a, b) => {
    const ta = a.createdAt ? new Date(a.createdAt).getTime() : 0;
    const tb = b.createdAt ? new Date(b.createdAt).getTime() : 0;
    if (ta !== tb) return ta - tb;
    const ida = String(a._id || a.id || '');
    const idb = String(b._id || b.id || '');
    return ida.localeCompare(idb);
  });

  const groups = new Map();
  sortedDocs.forEach(doc => {
    const unitInfo = extractUnitKeyFromDoc(doc, formCanonicalIdMap, formChassisQuestionMap);
    if (!groups.has(unitInfo.key)) {
      groups.set(unitInfo.key, { unitInfo, steps: [] });
    }
    groups.get(unitInfo.key).steps.push(evaluateResponseStep(doc));
  });

  const resolvedDocs = [];

  groups.forEach(({ unitInfo, steps }) => {
    const hasAnyReworkLifecycle = steps.some(s => s.stepIsReworkLifecycleMarker);

    // Preserve multiple independent defect-free Direct Ok entries (e.g. batch IDs like TORQUE-ROD-01),
    // and only collapse tracked units that actually went through a rework/defect/rejected lifecycle.
    if (!unitInfo.isTracked || steps.length === 1 || !hasAnyReworkLifecycle) {
      steps.forEach(s => {
        let canonicalStatus = 'Direct Ok';
        if (s.isDispatched) {
          canonicalStatus =
            s.stepHasDefectOrRework || s.rawIsExplicitReworkAccepted || s.rawLower.includes('rework')
              ? 'Rework Accepted'
              : 'Direct Ok';
        } else if (s.stepIsRejected) {
          canonicalStatus = 'Rejected';
        } else if (s.rawIsExplicitReworkAccepted) {
          canonicalStatus = 'Rework Accepted';
        } else if (s.stepHasDefectOrRework) {
          canonicalStatus = 'Rework';
        } else {
          canonicalStatus = 'Direct Ok';
        }

        resolvedDocs.push({
          ...s.doc,
          isDispatched: s.isDispatched,
          _resolvedCanonicalStatus: canonicalStatus,
          _formKey: unitInfo.formKey,
          _rawFormKey: unitInfo.rawFormKey,
          _isCollapsedUnit: false
        });
      });
      return;
    }

    let hasBeenReworked = false;
    let finalStepStatus = 'Direct Ok';

    steps.forEach(s => {
      if (s.rawIsExplicitReworkAccepted) {
        hasBeenReworked = true;
        finalStepStatus = 'Rework Accepted';
      } else if (s.stepIsRejected) {
        finalStepStatus = 'Rejected';
      } else if (s.stepHasDefectOrRework) {
        hasBeenReworked = true;
        finalStepStatus = 'Rework';
      } else {
        finalStepStatus = hasBeenReworked ? 'Rework Accepted' : 'Direct Ok';
      }

      if (s.isDispatched) {
        finalStepStatus =
          s.stepHasDefectOrRework || hasBeenReworked || s.rawIsExplicitReworkAccepted || s.rawLower.includes('rework')
            ? 'Rework Accepted'
            : 'Direct Ok';
      }
    });

    const latest = steps[steps.length - 1];
    const anyDispatched = steps.some(s => s.isDispatched);
    if (anyDispatched) {
      finalStepStatus =
        hasBeenReworked || finalStepStatus === 'Rework' || finalStepStatus === 'Rework Accepted'
          ? 'Rework Accepted'
          : 'Direct Ok';
    }

    const mergedBiwReview = pickLatestField(steps, d => (d.biwReview?.status ? d.biwReview : undefined));
    const mergedReview = pickLatestField(steps, d =>
      d.review?.status || d.review?.reviewOption ? d.review : undefined
    );
    const mergedTvsReview = pickLatestField(steps, d =>
      d.tvsReview?.status || d.tvsReview?.reviewOption ? d.tvsReview : undefined
    );
    const mergedDispatchedAt = pickLatestField(steps, d => (d.isDispatched && d.dispatchedAt ? d.dispatchedAt : undefined));
    const mergedSubmittedBy = pickLatestField(steps, d => (d.submittedBy ? String(d.submittedBy).trim() : undefined));
    const mergedCreatedBy = pickLatestField(steps, d => d.createdBy);

    resolvedDocs.push({
      ...latest.doc,
      isDispatched: anyDispatched,
      ...(mergedDispatchedAt !== undefined ? { dispatchedAt: mergedDispatchedAt } : {}),
      ...(mergedBiwReview !== undefined ? { biwReview: mergedBiwReview } : {}),
      ...(mergedReview !== undefined ? { review: mergedReview } : {}),
      ...(mergedTvsReview !== undefined ? { tvsReview: mergedTvsReview } : {}),
      ...(mergedSubmittedBy !== undefined ? { submittedBy: mergedSubmittedBy } : {}),
      ...(mergedCreatedBy !== undefined ? { createdBy: mergedCreatedBy } : {}),
      _resolvedCanonicalStatus: finalStepStatus,
      _formKey: unitInfo.formKey,
      _rawFormKey: unitInfo.rawFormKey,
      _isCollapsedUnit: true,
      _collapsedCount: steps.length
    });
  });

  return resolvedDocs;
};

const normalizeTimestampMode = (raw) =>
  raw === 'responsive' ? 'responsive' : raw === 'dispatched' ? 'dispatched' : 'standard';

const buildResponsiveTimestampExpr = () => ({
  $max: [
    { $convert: { input: '$tvsReview.reviewedAt', to: 'date', onError: null, onNull: null } },
    { $convert: { input: '$review.reviewedAt', to: 'date', onError: null, onNull: null } },
    { $convert: { input: '$biwReview.reviewedAt', to: 'date', onError: null, onNull: null } }
  ]
});

const getCachedPerformanceTable = (key) => {
  return appCache.get(key) || null;
};

const setCachedPerformanceTable = (key, payload) => {
  appCache.set(key, payload, PERFORMANCE_TABLE_CACHE_TTL_SEC);
};

export const getPerformanceTable = async (req, res) => {
  try {
    const { startDate, endDate, formId, formIds: queryFormIds, tenantId: queryTenantId } = req.query;
    const timestampMode = normalizeTimestampMode(req.query.timestampMode);
    const rawFormIds = queryFormIds || formId;
    const formIdList = rawFormIds
      ? (Array.isArray(rawFormIds) ? rawFormIds : String(rawFormIds).split(',')).map(s => s.trim()).filter(Boolean)
      : [];
    const { role, tenantId: userTenantId, _id: userId } = req.user;

    // ── Pagination params ────────────────────────────────────────────────
    const page = Math.max(1, parseInt(req.query.page, 10) || 1);
    const limit = Math.min(200, Math.max(1, parseInt(req.query.limit, 10) || 50));
    const skip = (page - 1) * limit;

    let start = null;
    let end = null;
    if (startDate && startDate !== 'all') {
      const datePart = typeof startDate === 'string' && startDate.includes('T') ? startDate.split('T')[0] : startDate;
      start = new Date(`${datePart}T00:00:00.000Z`);
      if (isNaN(start.getTime())) start = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000);
    } else if (startDate === 'all') {
      start = new Date(0);
    } else {
      // Default to last 30 days when no date is specified for fast performance
      start = formIdList.length > 0 ? new Date(0) : new Date(Date.now() - 30 * 24 * 60 * 60 * 1000);
    }
    if (endDate && endDate !== 'all') {
      const datePart = typeof endDate === 'string' && endDate.includes('T') ? endDate.split('T')[0] : endDate;
      end = new Date(`${datePart}T23:59:59.999Z`);
      if (isNaN(end.getTime())) end = new Date();
    } else {
      end = new Date();
    }

    let tenantFilter = { ...req.tenantFilter };
    let crossTenantAccess = false;
    let targetTenantId = null;

    // Check cross-tenant access
    if (queryTenantId && queryTenantId !== userTenantId?.toString()) {
      let hasAccess = false;

      if (role === 'superadmin') {
        hasAccess = true;
      } else if (userTenantId) {
        const currentUserTenant = await Tenant.findById(userTenantId).maxTimeMS(30000).lean();
        if (currentUserTenant && currentUserTenant.internalTrackingEnabled) {
          const allowedIds = (currentUserTenant.allowedTenantIds || []).map(id => id.toString());
          if (allowedIds.includes(queryTenantId)) {
            hasAccess = true;
            crossTenantAccess = true;
            targetTenantId = queryTenantId;
          }
        }
      }

      if (!hasAccess) {
        return res.status(403).json({
          success: false,
          message: 'Access to this tenant is denied for Performance Table.'
        });
      }
    }

    // ── Cache check ─────────────────────────────────────────────────────
    const cacheKey = buildPerformanceTableCacheKey({
      tenantKey: userTenantId?.toString() || 'superadmin',
      startDate: startDate || null,
      endDate: endDate || null,
      formId: formIdList.length > 0 ? formIdList.slice().sort().join(',') : null,
      queryTenantId: queryTenantId || null,
      page,
      limit,
      timestampMode
    });

    const shouldBypassPerfCache =
      req.query.forceNetwork === 'true' ||
      req.query.bypassCache === 'true' ||
      req.headers?.['cache-control'] === 'no-cache';

    if (!shouldBypassPerfCache) {
      const cached = getCachedPerformanceTable(cacheKey);
      if (cached) {
        console.log('[Performance Table] Cache hit', cacheKey);
        return res.json(cached);
      }
    }

    const payload = await runCoalesced(`perf:${cacheKey}`, async () => {
    // Determine which users to show
    let usersQuery = { ...tenantFilter };

    if (crossTenantAccess && targetTenantId) {
      usersQuery = {
        $or: [
          { tenantId: userTenantId },
          { tenantId: new mongoose.Types.ObjectId(targetTenantId) }
        ]
      };
    } else if (queryTenantId && role === 'superadmin') {
      usersQuery = { tenantId: new mongoose.Types.ObjectId(queryTenantId) };
    }

    let formIdVariants = null;
    let formDocs = [];
    let formDoc = null;
    let sharedWithTenants = [];
    let chassisTenantAssignments = [];

    const formLookupPromise = formIdList.length > 0
      ? Form.find({
        $or: [
          { id: { $in: formIdList } },
          ...(formIdList.filter(id => mongoose.Types.ObjectId.isValid(id)).map(id => ({ _id: id }))),
          { parentFormId: { $in: formIdList } }
        ],
      })
        .select('id _id title name tenantId sharedWithTenants chassisTenantAssignments sections parentFormId')
        .maxTimeMS(30000)
        .lean()
      : Promise.resolve([]);

    let [users, formLookupResult] = await Promise.all([
      User.find(usersQuery)
        .populate('tenantId', 'name companyName')
        .select('firstName lastName username email role tenantId isActive status')
        .maxTimeMS(30000)
        .lean(),
      formLookupPromise,
    ]);

    console.log(`[Performance Table] Found ${users.length} users from current tenant(s)`);

    if (formIdList.length > 0) {
      formDocs = formLookupResult || [];
      const matchedParents = formDocs.map(f => f._id?.toString() || f.id).filter(Boolean);
      // When explicit formIds are selected (Combined Dashboard), strictly query those selected forms
      // so totals match Quality Summary / Pie Chart 1:1 without pulling in un-selected child forms.
      const childDocs = (!req.query.formIds && matchedParents.length > 0) ? await Form.find({
        $or: [
          { parentFormId: { $in: matchedParents } },
          { parentFormId: { $in: formIdList } }
        ]
      }).select('id _id title name tenantId sharedWithTenants chassisTenantAssignments sections parentFormId').lean() : [];

      const combinedDocs = [...formDocs, ...childDocs];
      formDocs = combinedDocs;
      formDoc = combinedDocs[0] || null;
      formIdVariants = [];
      combinedDocs.forEach(f => {
        if (f.id) formIdVariants.push(f.id);
        if (f._id) formIdVariants.push(f._id.toString());
        (f.sharedWithTenants || []).forEach(id => sharedWithTenants.push(id.toString()));
        if (f.chassisTenantAssignments) chassisTenantAssignments.push(...f.chassisTenantAssignments);
      });
      // Fallback: if not found in db directly, still use the passed ids
      formIdList.forEach(id => {
        if (!formIdVariants.includes(id)) formIdVariants.push(id);
      });
    } else {
      // When no specific formId is passed, resolve all accessible forms for the user/tenant
      // (base forms directly accessible to tenant + cross-tenant child forms like Saify paint forms)
      const formQuery = {
        isDeleted: { $ne: true },
        isActive: { $ne: false }
      };
      if (role === 'superadmin' && !queryTenantId) {
        // Superadmin sees all forms
      } else if (targetTenantId || userTenantId) {
        const effectiveTId = targetTenantId || userTenantId;
        const tIdObj = mongoose.Types.ObjectId.isValid(effectiveTId)
          ? new mongoose.Types.ObjectId(effectiveTId)
          : effectiveTId;

        formQuery.$or = [
          { tenantId: tIdObj },
          { tenantId: effectiveTId.toString() },
          { isGlobal: true },
          { sharedWithTenants: effectiveTId.toString() },
          { sharedWithTenants: tIdObj },
          { 'chassisTenantAssignments.assignedTenants': effectiveTId.toString() }
        ];
      }

      const baseForms = await Form.find(formQuery)
        .select('id _id title tenantId sharedWithTenants chassisTenantAssignments sections parentFormId childForms isDeleted isActive')
        .maxTimeMS(30000)
        .lean();

      const linkedChildIds = [];
      baseForms.forEach(f => {
        (f.childForms || []).forEach(cf => {
          const cfId = typeof cf === 'string' ? cf : (cf.formId || cf.id || cf._id);
          if (cfId) linkedChildIds.push(cfId.toString());
        });
        if (f.parentFormId) {
          linkedChildIds.push(f.parentFormId.toString());
        }
      });

      // Only expand linked child/parent forms in single-form mode; when explicit formIds are selected,
      // match getQualitySummary by querying strictly the selected forms.
      const childDocs = (!req.query.formIds && linkedChildIds.length > 0) ? await Form.find({
        isDeleted: { $ne: true },
        isActive: { $ne: false },
        $or: [
          { id: { $in: linkedChildIds } },
          { _id: { $in: linkedChildIds.filter(id => mongoose.Types.ObjectId.isValid(id)).map(id => new mongoose.Types.ObjectId(id)) } }
        ]
      }).select('id _id title tenantId sharedWithTenants chassisTenantAssignments sections parentFormId isDeleted isActive').maxTimeMS(30000).lean() : [];

      // Deduplicate combined docs by MongoDB _id to prevent double-counting
      const seenDocIds = new Set();
      const combinedDocs = [...baseForms, ...childDocs].filter(f => {
        if (!f || f.isDeleted === true || f.isActive === false) return false;
        const docId = f._id?.toString();
        if (!docId || seenDocIds.has(docId)) return false;
        seenDocIds.add(docId);
        return true;
      });
      formDocs = combinedDocs;
      formDoc = combinedDocs[0] || null;
      formIdVariants = [];
      combinedDocs.forEach(f => {
        if (f.id) formIdVariants.push(f.id);
        if (f._id) formIdVariants.push(f._id.toString());
        (f.sharedWithTenants || []).forEach(id => sharedWithTenants.push(id.toString()));
        if (f.chassisTenantAssignments) chassisTenantAssignments.push(...f.chassisTenantAssignments);
      });
    }

    // Preload form -> tenantId and form -> title maps for accurate plant-level accountability & cross-tenant inspection breakdown
    const formTenantMap = new Map();
    const formTitleMap = new Map();
    const formCanonicalIdMap = new Map();
    const { formChassisQuestionMap } = buildFormChassisQuestionMap(formDocs || []);
    if (formDocs && formDocs.length > 0) {
      formDocs.forEach(f => {
        const tId = f.tenantId ? f.tenantId.toString() : null;
        const fTitle = f.title || f.name || 'Inspection Form';
        const canon = f.id || (f._id ? f._id.toString() : null);
        if (f.id) {
          if (tId) formTenantMap.set(f.id, tId);
          formTitleMap.set(f.id, fTitle);
          if (canon) formCanonicalIdMap.set(f.id, canon);
        }
        if (f._id) {
          const fIdStr = f._id.toString();
          if (tId) formTenantMap.set(fIdStr, tId);
          formTitleMap.set(fIdStr, fTitle);
          if (canon) formCanonicalIdMap.set(fIdStr, canon);
        }
      });
    }

    // Preload all tenants for fast plant name resolution
    const allTenantsList = await Tenant.find({}).select('_id name companyName').lean();
    const tenantNameMap = new Map();
    allTenantsList.forEach(t => {
      tenantNameMap.set(t._id.toString(), t.name || t.companyName || 'Unknown Plant');
    });

    // Build response query — must exclude section-submit responses to match getQualitySummary
    const responseBaseFilter = {
      isSectionSubmit: { $ne: true }
    };
    if (timestampMode === 'responsive') {
      const tsExpr = buildResponsiveTimestampExpr();
      responseBaseFilter.$expr = {
        $and: [
          { $gte: [tsExpr, start] },
          { $lte: [tsExpr, end] }
        ]
      };
    } else if (timestampMode === 'dispatched') {
      responseBaseFilter.isDispatched = true;
      responseBaseFilter.dispatchedAt = { $gte: start, $lte: end };
    } else {
      responseBaseFilter.createdAt = { $gte: start, $lte: end };
    }

    if (formIdVariants && formIdVariants.length > 0) {
      responseBaseFilter.questionId = { $in: formIdVariants };
    } else {
      Object.assign(responseBaseFilter, tenantFilter);
    }

    // ── Fetch all responses in date range (up to 10,000) for full per-user aggregation ──
    const [totalResponsesInRange, allResponses, aggregatedInspectors] = await Promise.all([
      Response.countDocuments(responseBaseFilter).maxTimeMS(30000),
      Response.find(responseBaseFilter)
        .select('createdBy submittedBy isDispatched dispatchedAt biwReview review tvsReview status chassisNumber questionId formId createdAt id _id tenantId answers submissionMetadata responseRanks')
        .limit(50000)
        .maxTimeMS(45000)
        .lean(),
      Response.aggregate([
        { $match: responseBaseFilter },
        {
          $group: {
            _id: { $trim: { input: { $ifNull: ['$submittedBy', 'Unknown Submitter'] } } },
            totalSubmitted: { $sum: 1 },
            defectCount: {
              $sum: {
                $cond: [
                  {
                    $or: [
                      { $in: ['$biwReview.status', ['Rejected', 'Reworked']] },
                      { $in: ['$review.status', ['Rejected', 'Rework', 'Reworked']] },
                      { $in: ['$review.reviewOption', ['Rejected', 'Rework', 'Reworked']] },
                      { $regexMatch: { input: { $toLower: { $ifNull: ['$status', ''] } }, regex: 'rework|rejected|defect|fail' } },
                      {
                        $anyElementTrue: {
                          $map: {
                            input: { $objectToArray: { $ifNull: ['$answers', {}] } },
                            as: 'ans',
                            in: {
                              $regexMatch: {
                                input: {
                                  $toLower: {
                                    $ifNull: [
                                      '$$ans.v.status',
                                      {
                                        $cond: [
                                          { $eq: [{ $type: '$$ans.v' }, 'string'] },
                                          '$$ans.v',
                                          ''
                                        ]
                                      }
                                    ]
                                  }
                                },
                                regex: 'rework|rejected|defect|fail|not ok'
                              }
                            }
                          }
                        }
                      }
                    ]
                  },
                  1,
                  0
                ]
              }
            },
            rework1Count: {
              $sum: {
                $cond: [
                  {
                    $or: [
                      { $eq: ['$biwReview.status', 'Reworked'] },
                      { $in: ['$review.status', ['Rework', 'Reworked']] },
                      { $in: ['$review.reviewOption', ['Rework', 'Reworked']] },
                      { $regexMatch: { input: { $toLower: { $ifNull: ['$status', ''] } }, regex: 'rework' } }
                    ]
                  },
                  1,
                  0
                ]
              }
            },
            reworkAcceptedCount: {
              $sum: {
                $cond: [
                  { $regexMatch: { input: { $toLower: { $ifNull: ['$status', ''] } }, regex: 'rework accept|rework complete' } },
                  1,
                  0
                ]
              }
            },
            rejectedCount: {
              $sum: {
                $cond: [
                  {
                    $or: [
                      { $eq: ['$biwReview.status', 'Rejected'] },
                      { $eq: ['$review.status', 'Rejected'] },
                      { $eq: ['$review.reviewOption', 'Rejected'] },
                      { $regexMatch: { input: { $toLower: { $ifNull: ['$status', ''] } }, regex: 'reject' } }
                    ]
                  },
                  1,
                  0
                ]
              }
            },
            dispatched: {
              $sum: {
                $cond: [
                  {
                    $or: [
                      { $eq: ['$isDispatched', true] },
                      { $and: [{ $ne: ['$dispatchedAt', null] }, { $gt: ['$dispatchedAt', ''] }] }
                    ]
                  },
                  1,
                  0
                ]
              }
            },
            biwTotalReviewed: {
              $sum: { $cond: [{ $in: ['$biwReview.status', ['Accepted', 'Rejected', 'Reworked']] }, 1, 0] }
            },
            biwAccepted: {
              $sum: { $cond: [{ $eq: ['$biwReview.status', 'Accepted'] }, 1, 0] }
            },
            biwRejected: {
              $sum: { $cond: [{ $eq: ['$biwReview.status', 'Rejected'] }, 1, 0] }
            },
            biwReworked: {
              $sum: { $cond: [{ $in: ['$biwReview.status', ['Rejected', 'Reworked']] }, 1, 0] }
            },
            tvsTotalReviewed: {
              $sum: {
                $cond: [
                  {
                    $and: [
                      { $eq: ['$isDispatched', true] },
                      { $or: [{ $in: ['$review.status', ['Accepted', 'Rejected', 'Rework', 'Reworked']] }, { $in: ['$review.reviewOption', ['Accepted', 'Rejected', 'Rework', 'Reworked']] }] }
                    ]
                  },
                  1,
                  0
                ]
              }
            },
            tvsAccepted: {
              $sum: {
                $cond: [
                  {
                    $and: [
                      { $eq: ['$isDispatched', true] },
                      { $or: [{ $eq: ['$review.status', 'Accepted'] }, { $eq: ['$review.reviewOption', 'Accepted'] }] }
                    ]
                  },
                  1,
                  0
                ]
              }
            },
            tvsRejected: {
              $sum: {
                $cond: [
                  {
                    $and: [
                      { $eq: ['$isDispatched', true] },
                      { $or: [{ $eq: ['$review.status', 'Rejected'] }, { $eq: ['$review.reviewOption', 'Rejected'] }] }
                    ]
                  },
                  1,
                  0
                ]
              }
            },
            tvsReworked: {
              $sum: {
                $cond: [
                  {
                    $and: [
                      { $eq: ['$isDispatched', true] },
                      { $or: [{ $in: ['$review.status', ['Rework', 'Reworked']] }, { $in: ['$review.reviewOption', ['Rework', 'Reworked']] }] }
                    ]
                  },
                  1,
                  0
                ]
              }
            },
            tvsReviewPending: {
              $sum: {
                $cond: [
                  {
                    $and: [
                      { $eq: ['$isDispatched', true] },
                      {
                        $not: [
                          { $or: [{ $in: ['$review.status', ['Accepted', 'Rejected', 'Rework', 'Reworked']] }, { $in: ['$review.reviewOption', ['Accepted', 'Rejected', 'Rework', 'Reworked']] }] }
                        ]
                      }
                    ]
                  },
                  1,
                  0
                ]
              }
            }
          }
        }
      ]).option({ maxTimeMS: 30000, allowDiskUse: true })
    ]);

    console.log(`[Performance Table] Found ${allResponses.length} responses (of ${totalResponsesInRange} total in range)`);

    // Filter responses for chassis-shared tenants
    let filteredResponses = allResponses;

    if (formDoc && crossTenantAccess) {
      const userTenantIdStr = userTenantId?.toString();
      const hasChassisShare = chassisTenantAssignments.some(
        a => a.assignedTenants && a.assignedTenants.includes(userTenantIdStr)
      );

      if (hasChassisShare && !sharedWithTenants.includes(userTenantIdStr)) {
        const myAssignedChassis = chassisTenantAssignments
          .filter(a => a.assignedTenants && a.assignedTenants.includes(userTenantIdStr))
          .map(a => a.chassisNumber)
          .filter(Boolean);

        if (myAssignedChassis.length > 0) {
          let chassisQuestionId = null;
          if (formDoc?.sections) {
            for (const section of formDoc.sections) {
              if (section.questions) {
                for (const q of section.questions) {
                  if (
                    q.type === 'chassis' ||
                    q.type === 'chassisWithZone' ||
                    q.type === 'chassisWithoutZone' ||
                    q.text?.toLowerCase().includes('chassis')
                  ) {
                    chassisQuestionId = q.id;
                    break;
                  }
                }
              }
              if (chassisQuestionId) break;
            }
          }

          filteredResponses = allResponses.filter(r => {
            const answersObj = r.answers instanceof Map ? Object.fromEntries(r.answers) : r.answers;
            const chassisValue = answersObj?.[chassisQuestionId] || answersObj?.chassis_number;
            return chassisValue && myAssignedChassis.includes(String(chassisValue));
          });
        } else {
          filteredResponses = [];
        }
      }
    }

    // Get all unique user IDs from responses
    const userIdsFromResponses = filteredResponses
      .map(r => r.createdBy?.toString())
      .filter(Boolean);

    const objectIdsFromResponses = filteredResponses
      .map(r => r.createdBy)
      .filter(id => id && mongoose.Types.ObjectId.isValid(id))
      .map(id => id.toString());

    const allUserIds = [...new Set([...userIdsFromResponses, ...objectIdsFromResponses])];
    console.log(`[Performance Table] Found ${allUserIds.length} unique user IDs from responses`);

    // Ensure all forms appearing in responses are loaded in formTenantMap and formTitleMap
    const allResponseQuestionIds = [...new Set(allResponses.map(r => r.questionId || r.formId).filter(Boolean))];
    const missingFormIds = allResponseQuestionIds.filter(id => !formTitleMap.has(id.toString()) && !formTitleMap.has(id));
    if (missingFormIds.length > 0) {
      try {
        const objectIds = missingFormIds.filter(id => mongoose.Types.ObjectId.isValid(id)).map(id => new mongoose.Types.ObjectId(id));
        const fetchedForms = await Form.find({
          $or: [
            { id: { $in: missingFormIds } },
            { _id: { $in: objectIds } }
          ]
        }).select('id _id title name tenantId').lean();
        fetchedForms.forEach(f => {
          const tId = f.tenantId ? f.tenantId.toString() : null;
          const fTitle = f.title || f.name || 'Inspection Form';
          const canon = f.id || (f._id ? f._id.toString() : null);
          if (f.id) {
            if (tId) formTenantMap.set(f.id, tId);
            formTitleMap.set(f.id, fTitle);
            if (canon) formCanonicalIdMap.set(f.id, canon);
          }
          if (f._id) {
            const fIdStr = f._id.toString();
            if (tId) formTenantMap.set(fIdStr, tId);
            formTitleMap.set(fIdStr, fTitle);
            if (canon) formCanonicalIdMap.set(fIdStr, canon);
          }
        });
      } catch (err) {
        console.warn('[Performance Table] Error fetching missing forms for title/tenant maps:', err);
      }
    }

    // Fetch cross-tenant users
    const crossTenantUserIds = allUserIds.filter(id =>
      !users.some(u => u._id.toString() === id)
    );

    if (crossTenantUserIds.length > 0) {
      console.log(`[Performance Table] Fetching ${crossTenantUserIds.length} cross-tenant users`);

      // Only fetch valid ObjectIds
      const validObjectIds = crossTenantUserIds
        .filter(id => /^[0-9a-f]{24}$/i.test(id))
        .map(id => new mongoose.Types.ObjectId(id));

      if (validObjectIds.length > 0) {
        const crossTenantUsers = await User.find({
          _id: { $in: validObjectIds }
        })
          .select('firstName lastName username email role tenantId isActive status')
          .populate('tenantId', 'name companyName')
          .maxTimeMS(30000)
          .lean();

        if (crossTenantUsers.length > 0) {
          // Avoid duplicates
          const existingIds = new Set(users.map(u => u._id.toString()));
          const newUsers = crossTenantUsers.filter(u => !existingIds.has(u._id.toString()));
          users = [...users, ...newUsers];
          console.log(`[Performance Table] Added ${newUsers.length} cross-tenant users`);
        }
      }
    }

    // Also fetch users matching submittedBy names from responses so that accountability
    // is attributed to the actual inspector rather than the user account that submitted/created the record.
    const submitterNamesFromResponses = [...new Set(
      filteredResponses
        .map(r => (r.submittedBy || '').replace(/\u00a0/g, ' ').replace(/\s+/g, ' ').trim())
        .filter(n => n && n.toLowerCase() !== 'excel import' && n.toLowerCase() !== 'anonymous')
    )];

    if (submitterNamesFromResponses.length > 0) {
      try {
        const allPotentialUsers = await User.find({})
          .select('firstName lastName username email role tenantId isActive status performanceScore totalReviews acceptedCount rejectedCount reworkCount')
          .populate('tenantId', 'name companyName')
          .maxTimeMS(10000)
          .lean();

        const existingIds = new Set(users.map(u => u._id.toString()));
        const matchedNewUsers = [];

        submitterNamesFromResponses.forEach(name => {
          const cleanLower = name.toLowerCase();
          const found = allPotentialUsers.find(u => {
            const fullName = `${u.firstName || ''} ${u.lastName || ''}`.replace(/\u00a0/g, ' ').replace(/\s+/g, ' ').trim().toLowerCase();
            return (
              (fullName && fullName === cleanLower) ||
              (u.email && u.email.toLowerCase() === cleanLower) ||
              (u.username && u.username.toLowerCase() === cleanLower) ||
              (u.firstName && u.firstName.toLowerCase() === cleanLower)
            );
          });
          if (found && !existingIds.has(found._id.toString())) {
            existingIds.add(found._id.toString());
            matchedNewUsers.push(found);
          }
        });

        if (matchedNewUsers.length > 0) {
          users = [...users, ...matchedNewUsers];
          console.log(`[Performance Table] Added ${matchedNewUsers.length} users matched from submittedBy names in memory`);
        }
      } catch (sErr) {
        console.error('Error fetching users by submittedBy names:', sErr);
      }
    }

    // Get response IDs for review fetching
    const responseIds = [];
    filteredResponses.forEach(r => {
      if (r._id) responseIds.push(r._id.toString());
      if (r.id) responseIds.push(r.id);
    });

    const uniqueResponseIds = [...new Set(responseIds)];
    console.log(`[Performance Table] Looking for reviews with ${uniqueResponseIds.length} response IDs`);

    if (uniqueResponseIds.length === 0) {
      const emptyPayload = {
        success: true,
        data: [],
        summary: { totalUsers: 0, totalSubmissions: 0, totalDispatched: 0, totalReviewed: 0, averageScore: 0 },
        meta: {
          formId: formId || null,
          totalResponses: 0,
          totalResponsesInRange
        },
        pagination: {
          page,
          limit,
          hasMore: skip + limit < totalResponsesInRange
        }
      };
      setCachedPerformanceTable(cacheKey, emptyPayload);
      return emptyPayload;
    }

    // Fetch reviews - handle both ObjectId and non-ObjectId (email/username)
    // submitterId values by splitting the response-id lookup from the
    // submitter-type lookup up front, with maxTimeMS to avoid hanging.
    const allResponseIdVariants = [
      ...uniqueResponseIds,
      ...filteredResponses.map(r => r._id)
    ];
    const reviewQuery = {
      responseId: { $in: allResponseIdVariants }
    };

    const reviews = await Review.find(reviewQuery)
      .select('_id responseId response_id submitterId status reviewOption revieweeId createdBy userId submittedBy updatedAt createdAt')
      .sort({ updatedAt: -1, createdAt: -1 })
      .maxTimeMS(15000)
      .lean();
    console.log(`[Performance Table] Found ${reviews.length} reviews`);

    // Get reviewer IDs from reviews
    const reviewerIds = reviews
      .map(r => r.submitterId || r.submittedBy || r.createdBy || r.userId || r.revieweeId)
      .filter(Boolean)
      .map(id => id.toString());

    const uniqueReviewerIds = [...new Set(reviewerIds)];
    console.log(`[Performance Table] Found ${uniqueReviewerIds.length} unique reviewer IDs from reviews`);

    // ============ Fetch cross-tenant reviewers, split by type ============
    const crossTenantReviewerIds = uniqueReviewerIds.filter(id =>
      !users.some(u => u._id.toString() === id)
    );

    if (crossTenantReviewerIds.length > 0) {
      console.log(`[Performance Table] Fetching ${crossTenantReviewerIds.length} cross-tenant reviewers`);

      // Step 1: valid ObjectId strings -> fetch by _id
      const validObjectIds = crossTenantReviewerIds
        .filter(id => /^[0-9a-f]{24}$/i.test(id))
        .map(id => new mongoose.Types.ObjectId(id));

      if (validObjectIds.length > 0) {
        try {
          const crossTenantReviewers = await User.find({
            _id: { $in: validObjectIds }
          })
            .select('firstName lastName username email role tenantId isActive status')
            .populate('tenantId', 'name companyName')
            .maxTimeMS(30000)
            .lean();

          if (crossTenantReviewers.length > 0) {
            const existingIds = new Set(users.map(u => u._id.toString()));
            const newReviewers = crossTenantReviewers.filter(u => !existingIds.has(u._id.toString()));
            users = [...users, ...newReviewers];
            console.log(`[Performance Table] Added ${newReviewers.length} cross-tenant reviewers`);
          }
        } catch (err) {
          console.error('Error fetching cross-tenant reviewers:', err);
        }
      }

      // Step 2: non-ObjectId strings (emails / usernames) -> fetch by exact email or username with index
      const nonObjectIdReviewers = crossTenantReviewerIds.filter(id => {
        if (typeof id !== 'string') return true;
        return !/^[0-9a-f]{24}$/i.test(id);
      });

      if (nonObjectIdReviewers.length > 0) {
        const idStrings = [...new Set(nonObjectIdReviewers.map(id => String(id).trim()).filter(Boolean))];
        if (idStrings.length > 0) {
          try {
            const additionalReviewers = await User.find({
              $or: [
                { email: { $in: idStrings } },
                { username: { $in: idStrings } }
              ]
            })
              .select('firstName lastName username email role tenantId isActive status')
              .populate('tenantId', 'name companyName')
              .maxTimeMS(5000)
              .lean();

            if (additionalReviewers && additionalReviewers.length > 0) {
              const existingIds = new Set(users.map(u => u._id.toString()));
              const newReviewers = additionalReviewers.filter(u => !existingIds.has(u._id.toString()));
              users = [...users, ...newReviewers];
              console.log(`[Performance Table] Added ${newReviewers.length} reviewers by email/username`);
            }
          } catch (err) {
            console.error('Error fetching reviewers by email/username:', err.message);
          }
        }
      }
    }

    // Build user lookup maps
    const userMap = {};
    const emailToUserId = {};
    const usernameToUserId = {};
    const nameToUserId = {};
    const idToUser = {};

    users.forEach(u => {
      const uId = u._id.toString();
      userMap[uId] = u;
      idToUser[uId] = u;
      if (u.email) emailToUserId[u.email.toLowerCase()] = uId;
      if (u.username) usernameToUserId[u.username.toLowerCase()] = uId;
      const fullName = `${u.firstName} ${u.lastName}`.toLowerCase();
      if (fullName.trim()) nameToUserId[fullName] = uId;
    });

    console.log(`[Performance Table] Total users available: ${Object.keys(userMap).length}`);

    // Process reviews indexed by responseId so that review outcomes (Accepted,
    // Rejected, Reworked) are credited to the INSPECTOR who submitted the response,
    // rather than the reviewer who performed the review.
    const reviewsByResponseId = new Map();
    reviews.forEach(review => {
      const rId = String(review.responseId || review.response_id || review.response || '');
      if (rId && !reviewsByResponseId.has(rId)) {
        reviewsByResponseId.set(rId, review);
      }
    });

    console.log(`[Performance Table] Reviews by response ID map has ${reviewsByResponseId.size} entries`);

    // Helper: Determine inspection status (matches getQualitySummary / Pie Chart lifecycle truth & Rule 5D)
    const getInspectionStatus = (response) => {
      if (response._resolvedCanonicalStatus) {
        if (response._resolvedCanonicalStatus === 'Rework Accepted') return 'Rework QC Completed';
        if (response._resolvedCanonicalStatus === 'Rework') return 'Rework QC Pending';
        if (response._resolvedCanonicalStatus === 'Rejected') return 'Rejected';
        return 'Direct Ok';
      }

      const rawStatus = String(response.status || '').toLowerCase().trim();
      const { hasDefectInAnswers, hasAcceptedAnswer, hasRejectedAnswer, foundStatus } = inspectResponseAnswers(response.answers);
      // Rule 5D: Post-Dispatch Status Immutability — dispatched units are always Approved (Direct Ok / Rework QC Completed)
      if (response.isDispatched) {
        if (rawStatus.includes('rework') || hasDefectInAnswers) return 'Rework QC Completed';
        return 'Direct Ok';
      }
      if (rawStatus && rawStatus !== 'pending') {
        if (rawStatus.includes('reject')) return 'Rejected';
        if (rawStatus.includes('rework accept') || rawStatus.includes('rework complete')) {
          return 'Rework QC Completed';
        }
        if (rawStatus.includes('rework') || rawStatus.includes('defect') || rawStatus.includes('fail')) {
          return 'Rework QC Pending';
        }
        if (rawStatus === 'direct ok' || rawStatus === 'accepted' || rawStatus === 'ok') {
          return 'Direct Ok';
        }
      }

      if (hasRejectedAnswer && !hasDefectInAnswers) return 'Rejected';
      if (hasDefectInAnswers) return 'Rework QC Pending';
      if (hasAcceptedAnswer) return 'Direct Ok';

      if (foundStatus) return foundStatus;
      return 'Direct Ok';
    };

    // Helper to get or create form breakdown entry for an inspector
    const getOrCreateFormStat = (statsEntry, respFormId) => {
      if (!statsEntry.formBreakdownMap) statsEntry.formBreakdownMap = new Map();
      const rawKey = respFormId ? respFormId.toString() : 'general_form';
      const formKey = (respFormId && formCanonicalIdMap.get(rawKey)) || (respFormId && formCanonicalIdMap.get(respFormId)) || rawKey;
      if (!statsEntry.formBreakdownMap.has(formKey)) {
        const fTitle = (respFormId && formTitleMap.get(formKey)) || (respFormId && formTitleMap.get(rawKey)) || (respFormId && formTitleMap.get(respFormId)) || 'Inspection Form';
        const fTenantId = (respFormId && formTenantMap.get(formKey)) || (respFormId && formTenantMap.get(rawKey)) || (respFormId && formTenantMap.get(respFormId)) || null;
        const fTenantName = fTenantId ? (tenantNameMap.get(fTenantId) || 'Unknown Plant') : (statsEntry.tenantName || 'Unknown Plant');
        const isOwn = Boolean(statsEntry.tenantId && fTenantId && statsEntry.tenantId.toString() === fTenantId.toString());
        statsEntry.formBreakdownMap.set(formKey, {
          formId: formKey,
          formTitle: fTitle,
          formTenantId: fTenantId,
          formTenantName: fTenantName,
          isOwnForm: isOwn,
          relationship: isOwn ? 'own' : 'assigned',
          totalSubmitted: 0,
          directOk: 0,
          reworkQcPending: 0,
          reworkQcCompleted: 0,
          rejected: 0,
          dispatched: 0,
          dispatchPending: 0,
          biwTotalReviewed: 0,
          biwAccepted: 0,
          biwRejected: 0,
          biwReworked: 0,
          tvsTotalReviewed: 0,
          tvsAccepted: 0,
          tvsRejected: 0,
          tvsReworked: 0,
          tvsReviewPending: 0
        });
      }
      return statsEntry.formBreakdownMap.get(formKey);
    };

    // Helper to bucket responses into time intervals (30-day blocks & calendar months)
    const getTimeBuckets = (date) => {
      if (!date) return null;
      const d = new Date(date);
      if (isNaN(d.getTime())) return null;
      const diffDays = Math.max(0, Math.floor((Date.now() - d.getTime()) / (24 * 60 * 60 * 1000)));
      let bucketKey = '0_30';
      let bucketLabel = 'Last 30 Days (0 - 30d)';
      if (diffDays > 90) {
        bucketKey = '91_plus';
        bucketLabel = 'Older (90+ Days)';
      } else if (diffDays > 60) {
        bucketKey = '61_90';
        bucketLabel = '61 - 90 Days Ago';
      } else if (diffDays > 30) {
        bucketKey = '31_60';
        bucketLabel = '31 - 60 Days Ago';
      }
      const monthKey = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
      const monthLabel = d.toLocaleString('en-US', { month: 'short', year: 'numeric' });
      return { bucketKey, bucketLabel, monthKey, monthLabel, diffDays };
    };

    const getOrCreateTimeStat = (statsEntry, timeInfo) => {
      if (!statsEntry) return null;
      if (!statsEntry.timeBreakdownMap) statsEntry.timeBreakdownMap = new Map();
      if (!timeInfo) return null;
      const { bucketKey, bucketLabel, monthKey, monthLabel } = timeInfo;
      if (!statsEntry.timeBreakdownMap.has(bucketKey)) {
        statsEntry.timeBreakdownMap.set(bucketKey, {
          bucketKey,
          label: bucketLabel,
          monthKey,
          monthLabel,
          totalSubmitted: 0,
          directOk: 0,
          reworkQcPending: 0,
          reworkQcCompleted: 0,
          rejected: 0,
          dispatched: 0,
          dispatchPending: 0,
          biwTotalReviewed: 0,
          biwAccepted: 0,
          biwRejected: 0,
          biwReworked: 0,
          tvsTotalReviewed: 0,
          tvsAccepted: 0,
          tvsRejected: 0,
          tvsReworked: 0,
          tvsReviewPending: 0
        });
      }
      return statsEntry.timeBreakdownMap.get(bucketKey);
    };

    // Initialize stats for all users
    const userStatsMap = new Map();

    Object.values(userMap).forEach(user => {
      const uId = user._id.toString();
      const tIdStr = user.tenantId?._id?.toString() || user.tenantId?.toString() || '';
      const tName = (tIdStr && tenantNameMap.get(tIdStr)) || user.tenantId?.name || user.tenantId?.companyName || 'Unknown Plant';
      userStatsMap.set(uId, {
        userId: uId,
        userName: `${user.firstName || ''} ${user.lastName || ''}`.trim(),
        userEmail: user.email || '',
        userRole: user.role || 'inspector',
        tenantId: tIdStr,
        tenantName: tName,
        totalSubmitted: 0,
        directOk: 0,
        reworkQcCompleted: 0,
        reworkQcPending: 0,
        rejected: 0,
        dispatchPending: 0,
        dispatched: 0,
        totalReviewed: 0,
        reviewPending: 0,
        accepted: 0,
        rejectedReview: 0,
        reworked: 0,
        biwTotalReviewed: 0,
        biwReviewPending: 0,
        biwAccepted: 0,
        biwRejected: 0,
        biwReworked: 0,
        tvsTotalReviewed: 0,
        tvsReviewPending: 0,
        tvsAccepted: 0,
        tvsRejected: 0,
        tvsReworked: 0,
        performanceScore: 0,
        responses: [],
        formBreakdownMap: new Map()
      });
    });

    // Deduplicate superseded intermediate rework submissions per (form, unit) lifecycle
    const unitResolvedResponses = resolveUnitLifecycleGroups(filteredResponses, {
      formCanonicalIdMap,
      formChassisQuestionMap
    });

    // Process responses based on form submission accountability (submittedBy).
    unitResolvedResponses.forEach(response => {
      // Normalize whitespace including non-breaking spaces
      const rawSubmittedBy = (response.submittedBy || '').replace(/\u00a0/g, ' ').replace(/\s+/g, ' ').trim();
      let matchedUser = null;

      if (rawSubmittedBy && rawSubmittedBy.toLowerCase() !== 'excel import') {
        const rawLower = rawSubmittedBy.toLowerCase();
        matchedUser = users.find(u => {
          const fullName = `${u.firstName || ''} ${u.lastName || ''}`.replace(/\u00a0/g, ' ').replace(/\s+/g, ' ').trim().toLowerCase();
          return (
            (fullName && fullName === rawLower) ||
            (u.email && u.email.toLowerCase() === rawLower) ||
            (u.username && u.username.toLowerCase() === rawLower) ||
            (u.firstName && u.firstName.toLowerCase() === rawLower)
          );
        });
      }

      // If submittedBy did not match any user in DB, but createdBy exists and submittedBy was empty / excel import
      if (!matchedUser && (!rawSubmittedBy || rawSubmittedBy.toLowerCase() === 'excel import') && response.createdBy) {
        matchedUser = userMap[response.createdBy.toString()];
      }

      const userId = matchedUser ? matchedUser._id.toString() : (rawSubmittedBy || 'unknown');
      const userName = matchedUser
        ? `${matchedUser.firstName} ${matchedUser.lastName}`.trim()
        : (rawSubmittedBy || 'Unknown User');

      // Resolve which plant / tenant this response belongs to
      let respTenantId = response.tenantId ? response.tenantId.toString() : null;
      if (!respTenantId && response.questionId) {
        respTenantId = formTenantMap.get(response.questionId.toString()) || null;
      }
      if (!respTenantId) {
        respTenantId = matchedUser?.tenantId ? (matchedUser.tenantId._id?.toString() || matchedUser.tenantId.toString()) : (userTenantId ? userTenantId.toString() : 'unknown');
      }
      const respTenantName = (respTenantId && tenantNameMap.get(respTenantId))
        || (matchedUser?.tenantId?.name || matchedUser?.tenantId?.companyName)
        || (respTenantId === userTenantId?.toString() ? (req.user?.tenantName || 'Main Plant') : 'Unknown Plant');

      // Single entry per inspector/user to ensure exact match with Quality Summary / Pie Chart
      let statsKey = matchedUser ? matchedUser._id.toString() : null;
      if (!statsKey && rawSubmittedBy) {
        const rawLower = rawSubmittedBy.toLowerCase();
        for (const [k, s] of userStatsMap) {
          if ((s.userName || '').toLowerCase() === rawLower) {
            statsKey = k;
            break;
          }
        }
      }
      if (!statsKey) {
        statsKey = userId || 'unknown';
      }

      if (!userStatsMap.has(statsKey)) {
        userStatsMap.set(statsKey, {
          userId: statsKey,
          userName: userName,
          userEmail: matchedUser?.email || '',
          userRole: matchedUser?.role || 'inspector',
          tenantId: respTenantId,
          tenantName: respTenantName,
          totalSubmitted: 0,
          directOk: 0,
          reworkQcCompleted: 0,
          reworkQcPending: 0,
          rejected: 0,
          dispatchPending: 0,
          dispatched: 0,
          totalReviewed: 0,
          reviewPending: 0,
          accepted: 0,
          rejectedReview: 0,
          reworked: 0,
          biwTotalReviewed: 0,
          biwReviewPending: 0,
          biwAccepted: 0,
          biwRejected: 0,
          biwReworked: 0,
          tvsTotalReviewed: 0,
          tvsReviewPending: 0,
          tvsAccepted: 0,
          tvsRejected: 0,
          tvsReworked: 0,
          performanceScore: 0,
          responses: [],
          formBreakdownMap: new Map()
        });
      } else {
        const existingEntry = userStatsMap.get(statsKey);
        if (respTenantName && respTenantName !== 'Unknown Plant' && (!existingEntry.tenantName || existingEntry.tenantName === 'Unknown Tenant' || existingEntry.tenantName === 'Unknown Plant')) {
          existingEntry.tenantName = respTenantName;
          if (respTenantId) existingEntry.tenantId = respTenantId;
        }
      }

      const stats = userStatsMap.get(statsKey);
      stats.totalSubmitted++;
      stats.responses.push(response);

      // Track time breakdown (30-day buckets & calendar months)
      const timeInfo = getTimeBuckets(response.createdAt);
      const timeStat = getOrCreateTimeStat(stats, timeInfo);
      if (timeStat) timeStat.totalSubmitted++;

      // Track form-level breakdown for the submitter
      const formStat = getOrCreateFormStat(stats, response.questionId);
      formStat.totalSubmitted++;

      const status = getInspectionStatus(response);
      if (status === 'Direct Ok') {
        stats.directOk++;
        formStat.directOk++;
        if (timeStat) timeStat.directOk++;
      } else if (status === 'Rework QC Completed') {
        stats.reworkQcCompleted++;
        formStat.reworkQcCompleted++;
        if (timeStat) timeStat.reworkQcCompleted++;
      } else if (status === 'Rework QC Pending') {
        stats.reworkQcPending++;
        formStat.reworkQcPending++;
        if (timeStat) timeStat.reworkQcPending++;
      } else if (status === 'Rejected') {
        stats.rejected++;
        formStat.rejected++;
        if (timeStat) timeStat.rejected++;
      }

      // Dispatched count is credited to the inspector who submitted the inspection form,
      // regardless of who clicked the dispatch action.
      if (response.isDispatched) {
        stats.dispatched++;
        formStat.dispatched++;
        if (timeStat) timeStat.dispatched++;
      } else {
        const dispatchableStatuses = ['Direct Ok', 'Rework QC Completed', 'Accepted'];
        if (dispatchableStatuses.includes(status)) {
          stats.dispatchPending++;
          formStat.dispatchPending++;
          if (timeStat) timeStat.dispatchPending++;
        }
      }

      // Review outcomes are credited to the submitter of this inspected chassis
      const rId1 = response._id ? response._id.toString() : '';
      const rId2 = response.id ? String(response.id) : '';

      // 1. BIW Review outcomes (credited to the submitter of the inspected chassis, same as TVS Review)
      const biwTargetStats = stats;

      const biwStatus = response.biwReview?.status;
      if (biwStatus) {
        const bsLower = String(biwStatus).toLowerCase();
        const biwFormStat = getOrCreateFormStat(biwTargetStats, response.questionId);
        const biwTimeStat = getOrCreateTimeStat(biwTargetStats, timeInfo);
        if (
          bsLower.includes('accept') ||
          bsLower.includes('direct ok') ||
          bsLower.includes('ok') ||
          bsLower === 'verified'
        ) {
          biwTargetStats.biwAccepted++;
          biwTargetStats.accepted++;
          biwTargetStats.biwTotalReviewed++;
          biwTargetStats.totalReviewed++;

          biwFormStat.biwAccepted++;
          biwFormStat.biwTotalReviewed++;

          if (biwTimeStat) {
            biwTimeStat.biwAccepted++;
            biwTimeStat.biwTotalReviewed++;
          }
        } else if (bsLower.includes('reject')) {
          biwTargetStats.biwRejected++;
          biwTargetStats.rejectedReview++;
          biwTargetStats.biwTotalReviewed++;
          biwTargetStats.totalReviewed++;

          biwFormStat.biwRejected++;
          biwFormStat.biwTotalReviewed++;

          if (biwTimeStat) {
            biwTimeStat.biwRejected++;
            biwTimeStat.biwTotalReviewed++;
          }
        } else if (bsLower.includes('rework')) {
          biwTargetStats.biwReworked++;
          biwTargetStats.reworked++;
          biwTargetStats.biwTotalReviewed++;
          biwTargetStats.totalReviewed++;

          biwFormStat.biwReworked++;
          biwFormStat.biwTotalReviewed++;

          if (biwTimeStat) {
            biwTimeStat.biwReworked++;
            biwTimeStat.biwTotalReviewed++;
          }
        }
      }

      // 2. TVS Review outcomes (strictly for dispatched units, matching Rule 5D & 5E: dispatched units are always cleared/approved)
      if (response.isDispatched) {
        const isDispatchedApproved = true;
        if (isDispatchedApproved) {
          const respTvsRev = (response.tvsReview?.status || response.tvsReview?.reviewOption)
            ? response.tvsReview
            : ((response.review?.status || response.review?.reviewOption) ? response.review : null);
          const tvsReview = respTvsRev || reviewsByResponseId.get(rId1) || reviewsByResponseId.get(rId2);
          const tvsStatus = tvsReview?.reviewOption || tvsReview?.status;
          const tvsFormStat = getOrCreateFormStat(stats, response.questionId);

          if (tvsStatus) {
            const tsLower = String(tvsStatus).toLowerCase();
            if (
              tsLower.includes('accept') ||
              tsLower.includes('direct ok') ||
              tsLower.includes('ok') ||
              tsLower === 'verified'
            ) {
              stats.tvsAccepted++;
              stats.tvsTotalReviewed++;

              tvsFormStat.tvsAccepted++;
              tvsFormStat.tvsTotalReviewed++;

              if (timeStat) {
                timeStat.tvsAccepted++;
                timeStat.tvsTotalReviewed++;
              }
            } else if (tsLower.includes('reject')) {
              stats.tvsRejected++;
              stats.tvsTotalReviewed++;

              tvsFormStat.tvsRejected++;
              tvsFormStat.tvsTotalReviewed++;

              if (timeStat) {
                timeStat.tvsRejected++;
                timeStat.tvsTotalReviewed++;
              }
            } else if (tsLower.includes('rework')) {
              stats.tvsReworked++;
              stats.tvsTotalReviewed++;

              tvsFormStat.tvsReworked++;
              tvsFormStat.tvsTotalReviewed++;

              if (timeStat) {
                timeStat.tvsReworked++;
                timeStat.tvsTotalReviewed++;
              }
            }
          } else {
            stats.tvsReviewPending = (stats.tvsReviewPending || 0) + 1;
            tvsFormStat.tvsReviewPending = (tvsFormStat.tvsReviewPending || 0) + 1;
            if (timeStat) {
              timeStat.tvsReviewPending = (timeStat.tvsReviewPending || 0) + 1;
            }
          }
        }
      }
    });

    const normalizePersonName = (val) => String(val || '').replace(/\u00A0/g, ' ').replace(/\s+/g, ' ').trim().toLowerCase();

    // Build lookup from inspector DB aggregation
    const aggMap = new Map();
    (aggregatedInspectors || []).forEach(ai => {
      const nameKey = (ai._id || '').trim();
      const normKey = normalizePersonName(nameKey);
      if (nameKey) {
        aggMap.set(nameKey, ai);
        aggMap.set(nameKey.toLowerCase(), ai);
        if (normKey) aggMap.set(normKey, ai);
      }
    });

    // Calculate final metrics: when allResponses holds the full dataset (<= 50,000 rows),
    // preserve the exact per-inspector counts computed from allResponses so Total Submitted,
    // Accepted, Rework, Dispatched, TVS Review, and formBreakdown match Quality Summary 1:1.
    const isTruncatedByLimit = totalResponsesInRange > allResponses.length;
    for (const [userId, stats] of userStatsMap) {
      const matchAgg = aggMap.get(stats.userName) || aggMap.get((stats.userName || '').toLowerCase()) || aggMap.get(normalizePersonName(stats.userName));
      if (matchAgg && isTruncatedByLimit) {
        stats.totalSubmitted = matchAgg.totalSubmitted || stats.totalSubmitted;
        stats.defectCount = matchAgg.defectCount || 0;
        stats.directOk = Math.max(0, stats.totalSubmitted - stats.defectCount);
        stats.reworkQcPending = stats.defectCount;
        stats.reworkQcCompleted = matchAgg.reworkAcceptedCount || 0;
        stats.rejected = matchAgg.rejectedCount || 0;
        stats.dispatched = matchAgg.dispatched !== undefined ? matchAgg.dispatched : (stats.dispatched || 0);
        stats.dispatchPending = Math.max(0, stats.directOk + stats.reworkQcCompleted - stats.dispatched);
        stats.biwTotalReviewed = stats.biwTotalReviewed !== undefined ? stats.biwTotalReviewed : (matchAgg.biwTotalReviewed || 0);
        stats.biwAccepted = stats.biwAccepted !== undefined ? stats.biwAccepted : (matchAgg.biwAccepted || 0);
        stats.biwRejected = stats.biwRejected !== undefined ? stats.biwRejected : (matchAgg.biwRejected || 0);
        stats.biwReworked = stats.biwReworked !== undefined ? stats.biwReworked : (matchAgg.biwReworked || 0);
        stats.tvsTotalReviewed = Math.max(stats.tvsTotalReviewed || 0, matchAgg.tvsTotalReviewed || 0);
        stats.tvsAccepted = Math.max(stats.tvsAccepted || 0, matchAgg.tvsAccepted || 0);
        stats.tvsRejected = Math.max(stats.tvsRejected || 0, matchAgg.tvsRejected || 0);
        stats.tvsReworked = Math.max(stats.tvsReworked || 0, matchAgg.tvsReworked || 0);
      } else {
        stats.dispatchPending = Math.max(0, (stats.directOk || 0) + (stats.reworkQcCompleted || 0) - (stats.dispatched || 0));
      }

      // 🔒 Review Accountability: Active rework and rejected units do NOT receive BIW/TVS review
      // Accountability applies ONLY to approved units: Direct Ok + Rework QC Completed
      const reviewAccountable = Math.max(0, (stats.directOk || 0) + (stats.reworkQcCompleted || 0));
      stats.biwReviewPending = Math.max(0, reviewAccountable - stats.biwTotalReviewed);
      stats.reviewPending = stats.biwReviewPending;
      // TVS Review Pending: keep exact count computed from allResponses (checks Review collection + response.review + isDispatchedApproved)
      // so inspector row, plant total, and formBreakdown are always 100% synced.
      stats.tvsReviewPending = stats.tvsReviewPending !== undefined
        ? stats.tvsReviewPending
        : (matchAgg?.tvsReviewPending !== undefined
          ? matchAgg.tvsReviewPending
          : Math.max(0, (stats.dispatched || 0) - (stats.tvsTotalReviewed || 0)));

      const totalReviewed = stats.biwTotalReviewed + stats.tvsTotalReviewed;
      const totalAccepted = stats.biwAccepted + stats.tvsAccepted;

      if (totalReviewed > 0) {
        stats.performanceScore = Math.round((totalAccepted / totalReviewed) * 100);
      } else if (stats.totalSubmitted > 0) {
        const defects = stats.reworkQcPending + stats.rejected;
        stats.performanceScore = Math.round((Math.max(0, stats.totalSubmitted - defects) / stats.totalSubmitted) * 100);
      } else {
        stats.performanceScore = 0;
      }
    }

    // Add any submitters from aggregatedInspectors not yet in userStatsMap
    for (const ai of (aggregatedInspectors || [])) {
      const nameKey = (ai._id || '').trim();
      const normKey = normalizePersonName(nameKey);
      if (!nameKey || normKey === 'unknown submitter') continue;
      const lower = nameKey.toLowerCase();
      const existing = Array.from(userStatsMap.values()).find(s => normalizePersonName(s.userName) === normKey);
      if (!existing && ai.totalSubmitted > 0) {
        const u = users.find(u => normalizePersonName(`${u.firstName || ''} ${u.lastName || ''}`) === normKey || normalizePersonName(u.username) === normKey);
        const sampleResp = allResponses.find(r => normalizePersonName(r.submittedBy) === normKey);
        const respTId = sampleResp?.tenantId?.toString() || (sampleResp?.questionId && formTenantMap.get(sampleResp.questionId.toString()));
        const uTId = u?.tenantId?._id?.toString() || u?.tenantId?.toString() || respTId;
        const tenantName = (uTId && tenantNameMap.get(uTId)) || u?.tenantId?.companyName || u?.tenantId?.name || 'Unknown Plant';
        const dOk = Math.max(0, ai.totalSubmitted - (ai.defectCount || 0));
        const disp = ai.dispatched || 0;
        const totalRev = (ai.biwTotalReviewed || 0) + (ai.tvsTotalReviewed || 0);
        const totalAcc = (ai.biwAccepted || 0) + (ai.tvsAccepted || 0);
        const pScore = totalRev > 0 ? Math.round((totalAcc / totalRev) * 100) : (ai.totalSubmitted > 0 ? Math.round((dOk / ai.totalSubmitted) * 100) : 0);

        userStatsMap.set(`insp_${nameKey}`, {
          userId: u?._id?.toString() || `insp_${nameKey}`,
          userName: nameKey,
          userEmail: u?.email || '',
          userRole: u?.role || 'inspector',
          tenantName: tenantName,
          totalSubmitted: ai.totalSubmitted,
          directOk: dOk,
          reworkQcPending: ai.defectCount || 0,
          reworkQcCompleted: ai.reworkAcceptedCount || 0,
          rejected: ai.rejectedCount || 0,
          dispatched: disp,
          dispatchPending: Math.max(0, dOk + (ai.reworkAcceptedCount || 0) - disp),
          biwTotalReviewed: ai.biwTotalReviewed || 0,
          biwAccepted: ai.biwAccepted || 0,
          biwRejected: ai.biwRejected || 0,
          biwReworked: ai.biwReworked || 0,
          biwReviewPending: Math.max(0, Math.max(0, (dOk || 0) + (ai.reworkAcceptedCount || 0)) - (ai.biwTotalReviewed || 0)),
          reviewPending: Math.max(0, Math.max(0, (dOk || 0) + (ai.reworkAcceptedCount || 0)) - (ai.biwTotalReviewed || 0)),
          tvsTotalReviewed: ai.tvsTotalReviewed || 0,
          tvsAccepted: ai.tvsAccepted || 0,
          tvsRejected: ai.tvsRejected || 0,
          tvsReworked: ai.tvsReworked || 0,
          tvsReviewPending: ai.tvsReviewPending !== undefined
            ? ai.tvsReviewPending
            : Math.max(0, (disp || 0) - (ai.tvsTotalReviewed || 0)),
          performanceScore: pScore,
          responses: [],
          formBreakdownMap: new Map()
        });
      }
    }

    // Format final table data
    const formTenantId = formDoc?.tenantId ? formDoc.tenantId.toString() : (userTenantId ? userTenantId.toString() : null);
    const tableData = Array.from(userStatsMap.values())
      .filter(stats => stats.totalSubmitted > 0 || stats.totalReviewed > 0)
      .map(stats => {
        const user = userMap[stats.userId];

        let displayName = stats.userName;
        let displayEmail = stats.userEmail;
        let displayRole = stats.userRole;
        // Keep stats.tenantName as the plant where inspections were performed
        let tenantName = stats.tenantName || (user ? (user.tenantId?.name || user.tenantId?.companyName) : 'Cross-Tenant User');

        if (user) {
          displayName = `${user.firstName} ${user.lastName}`;
          displayEmail = user.email || '';
          displayRole = user.role || 'inspector';
        } else if (/^[0-9a-f]{24}$/i.test(stats.userId)) {
          displayName = `User ${stats.userId.substring(0, 8)}`;
        }

        const formBreakdown = Array.from(stats.formBreakdownMap ? stats.formBreakdownMap.values() : []);
        const timeBreakdown = Array.from(stats.timeBreakdownMap ? stats.timeBreakdownMap.values() : []);
        const bucketOrder = { '0_30': 1, '31_60': 2, '61_90': 3, '91_plus': 4 };
        timeBreakdown.sort((a, b) => (bucketOrder[a.bucketKey] || 99) - (bucketOrder[b.bucketKey] || 99));
        const ownFormsCount = formBreakdown.filter(f => f.isOwnForm).length;
        const assignedFormsCount = formBreakdown.filter(f => !f.isOwnForm).length;

        return {
          name: displayName,
          username: user?.username || '',
          email: displayEmail,
          role: displayRole,
          tenantName: tenantName,
          isCrossTenant: !user || (user && user.tenantId?.toString() !== formTenantId),

          directOk: stats.directOk || 0,
          reworkQcCompleted: stats.reworkQcCompleted || 0,
          reworkQcPending: stats.reworkQcPending || 0,
          rejected: stats.rejected || 0,
          dispatchPending: stats.dispatchPending || 0,
          dispatched: stats.dispatched || 0,
          totalSubmitted: stats.totalSubmitted || 0,

          // BIW Review
          biwTotalReviewed: stats.biwTotalReviewed || 0,
          biwReviewPending: stats.biwReviewPending || 0,
          biwAccepted: stats.biwAccepted || 0,
          biwRejected: stats.biwRejected || 0,
          biwReworked: stats.biwReworked || 0,

          // Backward compatibility aliases
          totalReviewed: stats.biwTotalReviewed || 0,
          reviewPending: stats.biwReviewPending || 0,
          accepted: stats.biwAccepted || 0,
          rejectedReview: stats.biwRejected || 0,
          reworked: stats.biwReworked || 0,

          // TVS Review
          tvsTotalReviewed: stats.tvsTotalReviewed || 0,
          tvsReviewPending: stats.tvsReviewPending || 0,
          tvsAccepted: stats.tvsAccepted || 0,
          tvsRejected: stats.tvsRejected || 0,
          tvsReworked: stats.tvsReworked || 0,

          performanceScore: stats.performanceScore || 0,
          formBreakdown,
          timeBreakdown,
          ownFormsCount,
          assignedFormsCount
        };
      });

    tableData.sort((a, b) => b.performanceScore - a.performanceScore);

    const summary = {
      totalUsers: tableData.length,
      totalSubmissions: tableData.reduce((sum, row) => sum + row.totalSubmitted, 0),
      totalDispatched: tableData.reduce((sum, row) => sum + row.dispatched, 0),
      totalReviewed: tableData.reduce((sum, row) => sum + row.totalReviewed, 0),
      totalBiwReviewed: tableData.reduce((sum, row) => sum + row.biwTotalReviewed, 0),
      totalTvsReviewed: tableData.reduce((sum, row) => sum + row.tvsTotalReviewed, 0),
      averageScore: tableData.length > 0
        ? Math.round(tableData.reduce((sum, row) => sum + row.performanceScore, 0) / tableData.length)
        : 0,
      crossTenantUsers: tableData.filter(row => row.isCrossTenant).length
    };

    console.log('[Performance Table] Final summary:', summary);

    const hasMore = skip + allResponses.length < totalResponsesInRange;

    const payload = {
      success: true,
      data: tableData,
      summary,
      meta: {
        formId: formId || null,
        formTenantId: formTenantId || null,
        totalResponses: filteredResponses.length,
        totalResponsesInRange,
        totalReviewsFound: reviews.length,
        totalUsersFetched: users.length
      },
      pagination: {
        page,
        limit,
        hasMore
      }
    };

    setCachedPerformanceTable(cacheKey, payload);

    return payload;
    });

    res.json(payload);

  } catch (error) {
    console.error('Error in getPerformanceTable:', error);
    res.status(500).json({
      success: false,
      message: 'Internal server error',
      error: error.message
    });
  }
};
// OVERALL ANALYTICS

export const getOverallAnalytics = async (req, res) => {
  try {
    const { startDate, endDate, formIds } = req.query;

    // Base match with tenant filtering
    const matchFilter = { ...req.tenantFilter };

    // Apply optional formIds filter
    if (formIds) {
      const ids = formIds.split(',');
      if (!ids.includes('NONE_SELECTED') && ids.length > 0) {
        matchFilter.questionId = { $in: ids };
      }
    }

    // Apply optional date filter
    if (startDate || endDate) {
      matchFilter.createdAt = {};
      if (startDate) {
        const s = new Date(startDate);
        s.setHours(0, 0, 0, 0);
        matchFilter.createdAt.$gte = s;
      }
      if (endDate) {
        const e = new Date(endDate);
        e.setHours(23, 59, 59, 999);
        matchFilter.createdAt.$lte = e;
      }
    }

    // Fetch responses for this query
    const responses = await Response.find(matchFilter).sort({ createdAt: -1 }).lean();

    if (!responses || responses.length === 0) {
      return res.json({
        success: true,
        data: {
          responses: [],
          uniqueForms: [],
          summaryTotals: { total: 0, yesCount: 0, noCount: 0, naCount: 0 },
          sectionStats: [],
          totalResponses: 0,
          totalYes: 0,
          totalQuestions: 0,
          overallScore: "0.0",
          dailyTrend: [],
          stats: { yes: 0, no: 0, na: 0, accepted: 0, rejected: 0, rework: 0 }
        }
      });
    }

    // Extract formIds to get form details
    const uniqueFormIds = [...new Set(responses.map(r => r.questionId).filter(Boolean))];
    const forms = await Form.find({
      $or: [
        { id: { $in: uniqueFormIds } },
        { _id: { $in: uniqueFormIds.filter(id => mongoose.Types.ObjectId.isValid(id)) } }
      ]
    }).lean();

    const formMap = {};
    const dealerQuestionMap = new Map();

    forms.forEach(form => {
      const fid = form.id || form._id.toString();
      formMap[fid] = form;

      // Identify dealer questions
      if (form.sections?.length > 0) {
        const first = form.sections[0];
        if (first.questions?.length > 0) {
          for (const q of first.questions) {
            const txt = (q.text || q.label || "").toLowerCase();
            if (
              txt.includes("dealer") ||
              txt.includes("distributor") ||
              txt.includes("store") ||
              txt.includes("business")
            ) {
              dealerQuestionMap.set(fid, q.id);
              break;
            }
          }
        }
      }
    });

    // Helper functions replicated from frontend logic
    const extractYesNoValues = (value) => {
      if (value === null || value === undefined) return [];
      if (typeof value === "string") {
        const n = value.trim().toLowerCase();
        return n ? [n] : [];
      }
      if (typeof value === "boolean") return [value ? "yes" : "no"];
      if (Array.isArray(value)) return value.flatMap(extractYesNoValues);
      if (typeof value === "object") return Object.values(value).flatMap(extractYesNoValues);
      return [];
    };

    const computeResponseStats = (answers) => {
      let yes = 0, no = 0, na = 0, accepted = 0, rejected = 0, rework = 0;
      const values = extractYesNoValues(answers);
      values.forEach((val) => {
        if (val === "yes") yes++;
        else if (val === "no") no++;
        else if (val === "na" || val === "n/a" || val === "n.a" || val === "n.a.") na++;
        else if (val === "accepted" || val === "accept") accepted++;
        else if (val === "rejected" || val === "reject") rejected++;
        else if (val === "rework") rework++;
      });
      return { yes, no, na, accepted, rejected, rework };
    };

    const collectYesNoQuestionIds = (form) => {
      const ids = new Set();
      const processQuestion = (q) => {
        if (!q) return;
        if (q.type === "yesNoNA" && q.id) ids.add(q.id);
        q.followUpQuestions?.forEach(processQuestion);
      };
      form.sections?.forEach((s) => s.questions?.forEach(processQuestion));
      return Array.from(ids);
    };

    const computeYesNoScore = (answers, form) => {
      const ids = collectYesNoQuestionIds(form);
      if (!ids.length) return { yes: 0, total: 0 };
      let yes = 0;
      ids.forEach((id) => {
        if (extractYesNoValues(answers?.[id]).includes("yes")) yes++;
      });
      return { yes, total: ids.length };
    };

    const renderAnswerDisplay = (value) => {
      if (value === null || value === undefined) return "";
      if (typeof value === "string") return value.trim();
      if (Array.isArray(value)) return value.map(renderAnswerDisplay).filter(Boolean).join(", ");
      if (typeof value === "object") {
        const s = value.value || value.text || value.label || "";
        return s ? String(s) : "";
      }
      return String(value);
    };

    const extractDealer = (response, form) => {
      if (!form || !response.answers) return { name: null, rank: null };
      const fid = form._id?.toString() || form.id;
      if (!fid) return { name: null, rank: null };
      const dqid = dealerQuestionMap.get(fid);
      const answersObj = response.answers instanceof Map ? Object.fromEntries(response.answers) : response.answers;

      const hasAnswerValue = (v) => {
        if (v === null || v === undefined) return false;
        if (typeof v === 'string') return v.trim() !== '';
        if (Array.isArray(v)) return v.length > 0;
        if (typeof v === 'object') return Object.keys(v).length > 0;
        return true;
      };

      if (dqid) {
        const ans = answersObj[dqid];
        if (ans && hasAnswerValue(ans)) {
          return { name: renderAnswerDisplay(ans), rank: response.responseRanks?.[dqid] || null };
        }
      }
      if (form.sections?.length > 0) {
        const first = form.sections[0];
        if (first.questions?.length > 0) {
          for (const q of first.questions) {
            const ans = answersObj[q.id];
            if (ans && hasAnswerValue(ans)) {
              return { name: renderAnswerDisplay(ans), rank: response.responseRanks?.[q.id] || null };
            }
          }
        }
      }
      return { name: null, rank: null };
    };

    // Enrich responses
    const enrichedResponses = responses.map(r => {
      const fid = r.questionId;
      const form = formMap[fid];
      const dealer = extractDealer(r, form);
      const answersObj = r.answers instanceof Map ? Object.fromEntries(r.answers) : r.answers;

      let firstQ = "Unknown Question";
      let firstA = "N/A";
      if (form && form.sections?.length > 0) {
        for (const section of form.sections) {
          if (section.questions?.length > 0) {
            const q = section.questions[0];
            firstQ = q.text || q.label || q.id || "Unknown Question";
            firstA = renderAnswerDisplay(answersObj?.[q.id]) || "N/A";
            break;
          }
        }
      } else if (answersObj && Object.keys(answersObj).length > 0) {
        const firstKey = Object.keys(answersObj)[0];
        firstQ = firstKey;
        firstA = renderAnswerDisplay(answersObj[firstKey]) || "N/A";
      }

      return {
        _id: r._id,
        id: r.id,
        questionId: r.questionId,
        formId: r.formId,
        parentResponseId: r.parentResponseId,
        answers: answersObj,
        responseRanks: r.responseRanks,
        createdAt: r.createdAt,
        updatedAt: r.updatedAt,
        status: r.status,
        submissionMetadata: r.submissionMetadata,
        formTitle: form?.title || "Unknown Form",
        yesNoScore: form ? computeYesNoScore(answersObj, form) : undefined,
        stats: computeResponseStats(answersObj),
        dealerName: dealer.name || "Unknown",
        dealerRank: dealer.rank,
        firstQuestionText: firstQ,
        firstAnswerValue: firstA,
      };
    });

    const totalYes = enrichedResponses.reduce((s, r) => s + (r.yesNoScore?.yes || 0), 0);
    const totalQuestions = enrichedResponses.reduce((s, r) => s + (r.yesNoScore?.total || 0), 0);
    const overallScore = totalQuestions > 0 ? ((totalYes / totalQuestions) * 100).toFixed(1) : "0.0";

    const sectionStatsMap = new Map();
    enrichedResponses.forEach((r) => {
      if (!r.stats) return;
      const key = r.questionId || r.formId || "";
      const title = r.formTitle;
      if (!key) return;
      if (!sectionStatsMap.has(key)) {
        sectionStatsMap.set(key, {
          id: key, title, yes: 0, no: 0, na: 0, accepted: 0, rejected: 0, rework: 0, total: 0
        });
      }
      const s = sectionStatsMap.get(key);
      s.yes += r.stats.yes;
      s.no += r.stats.no;
      s.na += r.stats.na;
      s.accepted += r.stats.accepted;
      s.rejected += r.stats.rejected;
      s.rework += r.stats.rework;
      s.total += r.stats.yes + r.stats.no + r.stats.na + r.stats.accepted + r.stats.rejected + r.stats.rework;
    });

    const sectionStats = Array.from(sectionStatsMap.values());

    let globalStats = { yes: 0, no: 0, na: 0, accepted: 0, rejected: 0, rework: 0 };
    enrichedResponses.forEach(r => {
      if (r.stats) {
        globalStats.yes += r.stats.yes;
        globalStats.no += r.stats.no;
        globalStats.na += r.stats.na;
        globalStats.accepted += r.stats.accepted;
        globalStats.rejected += r.stats.rejected;
        globalStats.rework += r.stats.rework;
      }
    });

    const summaryTotals = sectionStats.reduce(
      (acc, s) => ({
        total: acc.total + s.total,
        yesCount: acc.yesCount + s.yes + s.accepted,
        noCount: acc.noCount + s.no + s.rejected,
        naCount: acc.naCount + s.na + s.rework,
      }),
      { total: 0, yesCount: 0, noCount: 0, naCount: 0 }
    );

    const dailyTrend = [];
    for (let i = 6; i >= 0; i--) {
      const d = new Date();
      d.setDate(d.getDate() - i);
      const label = d.toLocaleDateString("en-US", { month: "short", day: "numeric" });
      const dateStr = d.toDateString();
      const count = enrichedResponses.filter(r => new Date(r.createdAt).toDateString() === dateStr).length;
      dailyTrend.push({ date: label, count });
    }

    const uniqueForms = forms.map(f => ({ id: f.id || f._id.toString(), title: f.title }));

    res.json({
      success: true,
      data: {
        responses: enrichedResponses, // Return all data for Customer Requests grouping
        uniqueForms,
        summaryTotals,
        sectionStats,
        totalResponses: enrichedResponses.length,
        totalYes,
        totalQuestions,
        overallScore,
        dailyTrend,
        stats: globalStats
      }
    });

  } catch (error) {
    console.error('getOverallAnalytics error:', error);
    res.status(500).json({ success: false, message: 'Internal server error' });
  }
};

/**
 * Quality and Inspector Performance Summary (Mirrors Excel Pivot & Daily Sheet)
 */
export const getQualitySummary = async (req, res) => {
  try {
    const startTimer = Date.now();
    const { formId, formIds, startDate, endDate, tenantId: queryTenantId } = req.query;
    const timestampMode = normalizeTimestampMode(req.query.timestampMode);
    const { role, tenantId: userTenantId } = req.user;

    // Parse date objects safely once at function level (normalized to full day UTC boundaries)
    let startObj = null;
    let endObj = null;
    if (startDate) {
      const datePart = typeof startDate === 'string' && startDate.includes('T') ? startDate.split('T')[0] : startDate;
      startObj = new Date(`${datePart}T00:00:00.000Z`);
      if (isNaN(startObj.getTime())) startObj = null;
    }
    if (endDate) {
      const datePart = typeof endDate === 'string' && endDate.includes('T') ? endDate.split('T')[0] : endDate;
      endObj = new Date(`${datePart}T23:59:59.999Z`);
      if (isNaN(endObj.getTime())) endObj = null;
    }

    // Parse formIds (can be an array, comma-separated string, or single formId)
    const rawFormInput = formIds || formId;
    let selectedFormIdList = [];
    if (rawFormInput && rawFormInput !== 'all') {
      if (Array.isArray(rawFormInput)) {
        selectedFormIdList = rawFormInput.flatMap(id => String(id).split(',')).map(s => s.trim()).filter(Boolean);
      } else if (typeof rawFormInput === 'string') {
        selectedFormIdList = rawFormInput.split(',').map(s => s.trim()).filter(Boolean);
      }
    }

    // ─── Cache check (3 minute TTL) ─────────────────────────────────────
    const formKeyForCache = selectedFormIdList.length > 0 ? [...selectedFormIdList].sort().join(',') : 'all';
    const cacheKey = `quality_summary_v38_${req.user?._id || 'anon'}_${userTenantId || 'superadmin'}_${formKeyForCache}_${startDate || ''}_${endDate || ''}_${queryTenantId || ''}_${timestampMode}`;
    const shouldBypassCache = req.query.forceNetwork === 'true' || req.query.bypassCache === 'true' || req.headers?.['cache-control'] === 'no-cache';
    if (!shouldBypassCache) {
      const cached = appCache.get(cacheKey);
      if (cached) {
        console.log(`[Quality Summary] Cache HIT (${cacheKey}) - returning in ${Date.now() - startTimer}ms`);
        return res.json(cached);
      }
    }
    console.log(`[Quality Summary] Cache MISS or Bypassed (${cacheKey}) - computing from DB...`);

    const payload = await runCoalesced(`summary:${cacheKey}`, async () => {
    // 1. Identify target tenant
    let targetTenantId = userTenantId;
    if (role === 'superadmin' && queryTenantId) {
      targetTenantId = queryTenantId;
    }

    // 2. Fetch accessible forms (cached in memory for 5 minutes)
    const formsMetaCacheKey = `forms_meta_v22_${targetTenantId || 'all'}`;
    let formsMeta = appCache.get(formsMetaCacheKey);

    if (!formsMeta || shouldBypassCache) {
      const formQuery = {
        isDeleted: { $ne: true },
        isActive: { $ne: false }
      };
      if (role === 'superadmin' && !queryTenantId) {
        // Superadmin sees all forms
      } else if (targetTenantId) {
        const tIdObj = mongoose.Types.ObjectId.isValid(targetTenantId)
          ? new mongoose.Types.ObjectId(targetTenantId)
          : targetTenantId;

        formQuery.$or = [
          { tenantId: tIdObj },
          { tenantId: targetTenantId.toString() },
          { isGlobal: true },
          { sharedWithTenants: targetTenantId.toString() },
          { sharedWithTenants: tIdObj },
          { 'chassisTenantAssignments.assignedTenants': targetTenantId.toString() }
        ];
      }

      // 1. Fetch base forms directly accessible to tenant
      const baseForms = await Form.find(formQuery)
        .select('id _id title isVisible isHidden isDeleted isActive sections tenantId childForms parentFormId parentFormTitle isChildForm')
        .lean();

      // 2. Collect all linked child form IDs & parent form IDs
      const linkedChildIds = [];
      const accessibleParentIds = [];
      baseForms.forEach(f => {
        const fIds = [f.id, f._id ? f._id.toString() : ''].filter(Boolean);
        accessibleParentIds.push(...fIds);
        (f.childForms || []).forEach(cf => {
          const cfId = typeof cf === 'string' ? cf : (cf.formId || cf.id || cf._id);
          if (cfId) linkedChildIds.push(cfId.toString());
        });
        if (f.parentFormId) {
          linkedChildIds.push(f.parentFormId.toString());
        }
      });

      let additionalChildForms = [];
      const additionalObjIds = linkedChildIds
        .filter(id => mongoose.Types.ObjectId.isValid(id))
        .map(id => new mongoose.Types.ObjectId(id));
      const parentObjIds = accessibleParentIds
        .filter(id => mongoose.Types.ObjectId.isValid(id))
        .map(id => new mongoose.Types.ObjectId(id));

      if (linkedChildIds.length > 0 || accessibleParentIds.length > 0) {
        const extraQuery = {
          $or: [
            ...(linkedChildIds.length > 0 ? [
              { _id: { $in: additionalObjIds } },
              { id: { $in: linkedChildIds } }
            ] : []),
            ...(accessibleParentIds.length > 0 ? [
              { parentFormId: { $in: [...accessibleParentIds, ...parentObjIds] } },
              { 'childForms.formId': { $in: accessibleParentIds } }
            ] : [])
          ]
        };
        additionalChildForms = await Form.find(extraQuery)
          .select('id _id title sections tenantId childForms parentFormId parentFormTitle isChildForm')
          .lean();
      }

      const formMapById = new Map();
      baseForms.forEach(f => formMapById.set(f._id.toString(), f));
      additionalChildForms.forEach(f => formMapById.set(f._id.toString(), f));
      const accessibleForms = Array.from(formMapById.values()).filter(f => f && f.isDeleted !== true && f.isActive !== false);

      const formTitleMap = {};
      const formChassisQuestionMap = {};
      const questionTitleMap = {};
      const questionMetaMap = {};

      accessibleForms.forEach(f => {
        const idStr = f.id ? f.id.toString() : '';
        const mongoIdStr = f._id ? f._id.toString() : '';
        if (idStr) formTitleMap[idStr] = f.title;
        if (mongoIdStr) formTitleMap[mongoIdStr] = f.title;

        const fIds = [idStr, mongoIdStr].filter(Boolean);
        let primaryChassisQId = null;

        (f.sections || []).forEach(sec => {
          (sec.questions || []).forEach(q => {
            if (!q.id) return;
            const qText = (q.text || '').trim();
            const qTextLow = qText.toLowerCase();
            const qType = q.type || '';

            questionTitleMap[q.id] = qText;
            questionMetaMap[q.id] = { text: qText, type: qType, formId: idStr || mongoIdStr };

            if (!primaryChassisQId) {
              if (
                qType === 'chassis' ||
                qType === 'chassisWithZone' ||
                qType === 'chassisWithoutZone' ||
                qTextLow === 'chassis number' ||
                qTextLow === 'identification number' ||
                qTextLow === 'id number' ||
                qTextLow === 'chassis' ||
                qTextLow === 'chassis / vin' ||
                qTextLow.includes('chassis number') ||
                qTextLow.includes('identification number') ||
                qTextLow.includes('id number') ||
                qTextLow.includes('registration number')
              ) {
                primaryChassisQId = q.id;
              }
            }
          });
        });

        fIds.forEach(fid => {
          formChassisQuestionMap[fid] = { primaryChassisQId };
        });
      });

      formsMeta = {
        accessibleForms,
        formTitleMap,
        formChassisQuestionMap,
        questionTitleMap,
        questionMetaMap
      };
      appCache.set(formsMetaCacheKey, formsMeta, 300); // 5 min TTL
    }

    const {
      accessibleForms,
      formTitleMap,
      formChassisQuestionMap,
      questionTitleMap,
      questionMetaMap
    } = formsMeta;

    const {
      formChassisQuestionMap: qsFormChassisQuestionMap,
      allChassisQuestionIds
    } = buildFormChassisQuestionMap(accessibleForms);
    const qsFormCanonicalIdMap = new Map();
    accessibleForms.forEach(f => {
      const canon = f.id || (f._id ? f._id.toString() : null);
      if (f.id && canon) qsFormCanonicalIdMap.set(f.id, canon);
      if (f._id && canon) qsFormCanonicalIdMap.set(f._id.toString(), canon);
    });

    // 2b. Compute or retrieve master inspection counts for all accessible forms (cached 5 min)
    const masterCountsKey = `master_form_counts_v22_${userTenantId || 'superadmin'}`;
    let masterFormCounts = appCache.get(masterCountsKey);

    if (!masterFormCounts) {
      const allAccessibleKeys = accessibleForms.flatMap(f => [f.id, f._id?.toString()]).filter(Boolean);
      const countAgg = await Response.aggregate([
        { $match: { questionId: { $in: allAccessibleKeys }, isSectionSubmit: { $ne: true } } },
        { $group: { _id: '$questionId', count: { $sum: 1 } } }
      ]);
      masterFormCounts = {};
      countAgg.forEach(c => {
        if (c._id) masterFormCounts[c._id.toString()] = c.count;
      });
      appCache.set(masterCountsKey, masterFormCounts, 300); // 5 min TTL
    }

    // 3. Build response filter
    let formKeys = [];
    if (selectedFormIdList.length > 0) {
      const matchedForms = accessibleForms.filter(
        f => selectedFormIdList.includes(f.id) || selectedFormIdList.includes(f._id.toString())
      );
      if (matchedForms.length > 0) {
        formKeys = matchedForms.flatMap(f => [f.id, f._id?.toString()]).filter(Boolean);
      } else {
        formKeys = selectedFormIdList;
      }
    } else {
      formKeys = accessibleForms.flatMap(f => [f.id, f._id?.toString()]).filter(Boolean);
    }

    const responseFilter = {
      questionId: { $in: formKeys },
      isSectionSubmit: { $ne: true }
    };

    // Guard: if no accessible forms found, return empty summary immediately
    if (formKeys.length === 0) {
      console.log(`[Quality Summary] No accessible forms found for tenant ${targetTenantId} - returning empty summary`);
      const emptyPayload = {
        success: true,
        data: {
          totalChecked: 0, totalAccepted: 0, totalDefects: 0, overallAcceptRate: 0, overallDefectRate: 0,
          totalRework1: 0, reworkAcceptedCount: 0, rejectedCount: 0, directOkCount: 0,
          totalDispatched: 0, pendingDispatch: 0, totalBiwReviewed: 0, biwAcceptCount: 0, biwRejectCount: 0,
          tvsReviewedCount: 0, tvsAcceptCount: 0, tvsRejectCount: 0, tvsReworkCount: 0, pendingTvsReview: 0,
          totalForms: 0, formBreakdown: [], inspectors: [], defectBreakdown: [], dailyTrends: [], rawResponses: []
        }
      };
      appCache.set(cacheKey, emptyPayload, 60);
      return emptyPayload;
    }

    if (timestampMode === 'responsive') {
      const tsExpr = buildResponsiveTimestampExpr();
      const bounds = [{ $ne: [tsExpr, null] }];
      if (startObj) bounds.push({ $gte: [tsExpr, startObj] });
      if (endObj) bounds.push({ $lte: [tsExpr, endObj] });
      responseFilter.$expr = bounds.length === 1 ? bounds[0] : { $and: bounds };
    } else if (timestampMode === 'dispatched') {
      responseFilter.isDispatched = true;
      if (startObj || endObj) {
        responseFilter.dispatchedAt = {};
        if (startObj) responseFilter.dispatchedAt.$gte = startObj;
        if (endObj) responseFilter.dispatchedAt.$lte = endObj;
      } else {
        responseFilter.dispatchedAt = { $ne: null };
      }
    } else if (startObj || endObj) {
      responseFilter.createdAt = {};
      if (startObj) responseFilter.createdAt.$gte = startObj;
      if (endObj) responseFilter.createdAt.$lte = endObj;
    }

    const thirtyDaysAgo = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000);
    const effectiveTsExpr =
      timestampMode === 'responsive'
        ? buildResponsiveTimestampExpr()
        : timestampMode === 'dispatched'
          ? { $ifNull: ['$dispatchedAt', '$createdAt'] }
          : '$createdAt';
    const effectiveTsDateExpr = {
      $convert: { input: effectiveTsExpr, to: 'date', onError: null, onNull: null }
    };

    // 4. Ultra-fast MongoDB Aggregation Pipeline (computed directly in DB engine)
    const pipeline = [
      { $match: responseFilter },
      {
        $project: {
          questionId: 1,
          formId: 1,
          chassisNumber: 1,
          status: 1,
          isDispatched: 1,
          dispatchedAt: 1,
          createdAt: 1,
          submittedBy: 1,
          'biwReview.status': 1,
          'review.status': 1,
          'review.reviewOption': 1,
          'review.reviewedAt': 1,
          'biwReview.reviewedAt': 1,
          'tvsReview.status': 1,
          'tvsReview.reviewOption': 1,
          'tvsReview.reviewedAt': 1,
          tenantId: 1,
          createdBy: 1,
          'submissionMetadata.chassisNumber': 1,
          _ansEntries: {
            $cond: [
              { $eq: [{ $type: '$answers' }, 'object'] },
              { $objectToArray: '$answers' },
              []
            ]
          }
        }
      },
      {
        $project: {
          questionId: 1,
          formId: 1,
          chassisNumber: 1,
          status: 1,
          isDispatched: 1,
          dispatchedAt: 1,
          createdAt: 1,
          submittedBy: 1,
          biwReview: 1,
          review: 1,
          tvsReview: 1,
          tenantId: 1,
          createdBy: 1,
          'submissionMetadata.chassisNumber': 1,
          hasDefectInAnswers: {
            $or: [
              { $regexMatch: { input: { $toLower: { $ifNull: ['$status', ''] } }, regex: 'rework|rejected|defect|fail' } },
              {
                $anyElementTrue: {
                  $map: {
                    input: '$_ansEntries',
                    as: 'el',
                    in: {
                      $let: {
                        vars: {
                          isObj: { $eq: [{ $type: '$$el.v' }, 'object'] },
                          st: {
                            $toLower: {
                              $trim: {
                                input: {
                                  $cond: [
                                    { $eq: [{ $type: '$$el.v' }, 'string'] },
                                    '$$el.v',
                                    {
                                      $cond: [
                                        {
                                          $and: [
                                            { $eq: [{ $type: '$$el.v' }, 'object'] },
                                            { $eq: [{ $type: '$$el.v.status' }, 'string'] }
                                          ]
                                        },
                                        '$$el.v.status',
                                        ''
                                      ]
                                    }
                                  ]
                                }
                              }
                            }
                          }
                        },
                        in: {
                          $or: [
                            { $in: ['$$st', ['rework', 'reworked', 'rework 1', 'rework 2', 'defect', 'not ok', 'fail']] },
                            { $regexMatch: { input: '$$st', regex: 're-rework' } },
                            { $and: ['$$isObj', { $eq: ['$$st', 'no'] }] }
                          ]
                        }
                      }
                    }
                  }
                }
              }
            ]
          },
          hasAcceptedAnswer: {
            $anyElementTrue: {
              $map: {
                input: '$_ansEntries',
                as: 'el',
                in: {
                  $let: {
                    vars: {
                      isObj: { $eq: [{ $type: '$$el.v' }, 'object'] },
                      st: {
                        $toLower: {
                          $trim: {
                            input: {
                              $cond: [
                                { $eq: [{ $type: '$$el.v' }, 'string'] },
                                '$$el.v',
                                {
                                  $cond: [
                                    {
                                      $and: [
                                        { $eq: [{ $type: '$$el.v' }, 'object'] },
                                        { $eq: [{ $type: '$$el.v.status' }, 'string'] }
                                      ]
                                    },
                                    '$$el.v.status',
                                    ''
                                  ]
                                }
                              ]
                            }
                          }
                        }
                      }
                    },
                    in: {
                      $or: [
                        { $in: ['$$st', ['accepted', 'rework completed', 'verified', 'direct ok', 'rework accepted']] },
                        { $and: ['$$isObj', { $eq: ['$$st', 'ok'] }] }
                      ]
                    }
                  }
                }
              }
            }
          },
          hasRejectedAnswer: {
            $anyElementTrue: {
              $map: {
                input: '$_ansEntries',
                as: 'el',
                in: {
                  $in: [
                    {
                      $toLower: {
                        $trim: {
                          input: {
                            $cond: [
                              { $eq: [{ $type: '$$el.v' }, 'string'] },
                              '$$el.v',
                              {
                                $cond: [
                                  {
                                    $and: [
                                      { $eq: [{ $type: '$$el.v' }, 'object'] },
                                      { $eq: [{ $type: '$$el.v.status' }, 'string'] }
                                    ]
                                  },
                                  '$$el.v.status',
                                  ''
                                ]
                              }
                            ]
                          }
                        }
                      }
                    },
                    ['rejected', 'reject']
                  ]
                }
              }
            }
          },
          unitCandidates: {
            $arrayToObject: {
              $map: {
                input: {
                  $filter: {
                    input: '$_ansEntries',
                    as: 'el',
                    cond: { $in: ['$$el.k', allChassisQuestionIds] }
                  }
                },
                as: 'el',
                in: {
                  k: '$$el.k',
                  v: {
                    $cond: [
                      { $eq: [{ $type: '$$el.v' }, 'object'] },
                      {
                        value: '$$el.v.value',
                        text: '$$el.v.text',
                        chassisNumber: '$$el.v.chassisNumber',
                        identificationNumber: '$$el.v.identificationNumber'
                      },
                      '$$el.v'
                    ]
                  }
                }
              }
            }
          }
        }
      },
      {
        $facet: {
          summary: [
            {
              $group: {
                _id: null,
                totalChecked: { $sum: 1 },
                total30Count: {
                  $sum: { $cond: [{ $gte: ['$createdAt', thirtyDaysAgo] }, 1, 0] }
                },
                dispatched30Count: {
                  $sum: {
                    $cond: [
                      {
                        $and: [
                          { $gte: ['$createdAt', thirtyDaysAgo] },
                          {
                            $or: [
                              { $eq: ['$isDispatched', true] },
                              { $and: [{ $ne: ['$dispatchedAt', null] }, { $gt: ['$dispatchedAt', ''] }] }
                            ]
                          }
                        ]
                      },
                      1,
                      0
                    ]
                  }
                },
                defect30Count: {
                  $sum: {
                    $cond: [
                      {
                        $and: [
                          { $gte: ['$createdAt', thirtyDaysAgo] },
                          {
                            $or: [
                              { $in: ['$biwReview.status', ['Rejected', 'Reworked']] },
                              { $in: ['$review.status', ['Rejected', 'Rework', 'Reworked']] },
                              { $in: ['$review.reviewOption', ['Rejected', 'Rework', 'Reworked']] },
                              { $regexMatch: { input: { $toLower: { $ifNull: ['$status', ''] } }, regex: 'rework|rejected|defect|fail' } },
                              { $eq: ['$hasDefectInAnswers', true] }
                            ]
                          }
                        ]
                      },
                      1,
                      0
                    ]
                  }
                },
                defectCount: {
                  $sum: {
                    $cond: [
                      {
                        $and: [
                          { $ne: ['$isDispatched', true] },
                          { $not: [{ $regexMatch: { input: { $toLower: { $ifNull: ['$status', ''] } }, regex: 'rework accept|rework complete' } }] },
                          {
                            $or: [
                              { $in: ['$biwReview.status', ['Rejected', 'Reworked']] },
                              { $in: ['$review.status', ['Rejected', 'Rework', 'Reworked']] },
                              { $in: ['$review.reviewOption', ['Rejected', 'Rework', 'Reworked']] },
                              { $regexMatch: { input: { $toLower: { $ifNull: ['$status', ''] } }, regex: 'rework|rejected|defect|fail' } },
                              { $eq: ['$hasDefectInAnswers', true] }
                            ]
                          }
                        ]
                      },
                      1,
                      0
                    ]
                  }
                },
                rework1Count: {
                  $sum: {
                    $cond: [
                      {
                        $and: [
                          { $ne: ['$isDispatched', true] },
                          { $not: [{ $regexMatch: { input: { $toLower: { $ifNull: ['$status', ''] } }, regex: 'rework accept|rework complete' } }] },
                          {
                            $or: [
                              { $eq: ['$biwReview.status', 'Reworked'] },
                              { $in: ['$review.status', ['Rework', 'Reworked']] },
                              { $in: ['$review.reviewOption', ['Rework', 'Reworked']] },
                              { $regexMatch: { input: { $toLower: { $ifNull: ['$status', ''] } }, regex: 'rework' } }
                            ]
                          }
                        ]
                      },
                      1,
                      0
                    ]
                  }
                },
                reworkAcceptedCount: {
                  $sum: {
                    $cond: [
                      {
                        $or: [
                          { $regexMatch: { input: { $toLower: { $ifNull: ['$status', ''] } }, regex: 'rework accept|rework complete' } },
                          {
                            $and: [
                              { $eq: ['$isDispatched', true] },
                              {
                                $or: [
                                  { $regexMatch: { input: { $toLower: { $ifNull: ['$status', ''] } }, regex: 'rework|reject|defect|fail' } },
                                  { $in: ['$biwReview.status', ['Reworked', 'Rejected']] },
                                  { $eq: ['$hasDefectInAnswers', true] }
                                ]
                              }
                            ]
                          }
                        ]
                      },
                      1,
                      0
                    ]
                  }
                },
                rejectedCount: {
                  $sum: {
                    $cond: [
                      {
                        $and: [
                          { $ne: ['$isDispatched', true] },
                          { $not: [{ $regexMatch: { input: { $toLower: { $ifNull: ['$status', ''] } }, regex: 'rework accept|rework complete' } }] },
                          {
                            $or: [
                              { $eq: ['$biwReview.status', 'Rejected'] },
                              { $eq: ['$review.status', 'Rejected'] },
                              { $eq: ['$review.reviewOption', 'Rejected'] },
                              { $regexMatch: { input: { $toLower: { $ifNull: ['$status', ''] } }, regex: 'reject' } }
                            ]
                          }
                        ]
                      },
                      1,
                      0
                    ]
                  }
                },
                dispatchedCount: {
                  $sum: {
                    $cond: [
                      {
                        $or: [
                          { $eq: ['$isDispatched', true] },
                          { $and: [{ $ne: ['$dispatchedAt', null] }, { $gt: ['$dispatchedAt', ''] }] }
                        ]
                      },
                      1,
                      0
                    ]
                  }
                },
                biwAcceptCount: {
                  $sum: { $cond: [{ $eq: ['$biwReview.status', 'Accepted'] }, 1, 0] }
                },
                biwRejectCount: {
                  $sum: { $cond: [{ $eq: ['$biwReview.status', 'Rejected'] }, 1, 0] }
                },
                biwDefectCount: {
                  $sum: { $cond: [{ $in: ['$biwReview.status', ['Rejected', 'Reworked']] }, 1, 0] }
                },
                biwReviewedCount: {
                  $sum: { $cond: [{ $in: ['$biwReview.status', ['Accepted', 'Rejected', 'Reworked']] }, 1, 0] }
                },
                tvsAcceptCount: {
                  $sum: {
                    $cond: [
                      {
                        $and: [
                          { $eq: ['$isDispatched', true] },
                          {
                            $or: [
                              { $regexMatch: { input: { $toLower: { $ifNull: ['$status', ''] } }, regex: 'rework accept|rework complete' } },
                              { $not: [{ $regexMatch: { input: { $toLower: { $ifNull: ['$status', ''] } }, regex: 'rework|reject' } }] }
                            ]
                          },
                          { $or: [{ $eq: ['$review.status', 'Accepted'] }, { $eq: ['$review.reviewOption', 'Accepted'] }] }
                        ]
                      },
                      1,
                      0
                    ]
                  }
                },
                tvsRejectCount: {
                  $sum: {
                    $cond: [
                      {
                        $and: [
                          { $eq: ['$isDispatched', true] },
                          {
                            $or: [
                              { $regexMatch: { input: { $toLower: { $ifNull: ['$status', ''] } }, regex: 'rework accept|rework complete' } },
                              { $not: [{ $regexMatch: { input: { $toLower: { $ifNull: ['$status', ''] } }, regex: 'rework|reject' } }] }
                            ]
                          },
                          { $or: [{ $eq: ['$review.status', 'Rejected'] }, { $eq: ['$review.reviewOption', 'Rejected'] }] }
                        ]
                      },
                      1,
                      0
                    ]
                  }
                },
                tvsReworkCount: {
                  $sum: {
                    $cond: [
                      {
                        $and: [
                          { $eq: ['$isDispatched', true] },
                          {
                            $or: [
                              { $regexMatch: { input: { $toLower: { $ifNull: ['$status', ''] } }, regex: 'rework accept|rework complete' } },
                              { $not: [{ $regexMatch: { input: { $toLower: { $ifNull: ['$status', ''] } }, regex: 'rework|reject' } }] }
                            ]
                          },
                          { $or: [{ $in: ['$review.status', ['Rework', 'Reworked']] }, { $in: ['$review.reviewOption', ['Rework', 'Reworked']] }] }
                        ]
                      },
                      1,
                      0
                    ]
                  }
                },
                tvsReviewedCount: {
                  $sum: {
                    $cond: [
                      {
                        $and: [
                          { $eq: ['$isDispatched', true] },
                          {
                            $or: [
                              { $regexMatch: { input: { $toLower: { $ifNull: ['$status', ''] } }, regex: 'rework accept|rework complete' } },
                              { $not: [{ $regexMatch: { input: { $toLower: { $ifNull: ['$status', ''] } }, regex: 'rework|reject' } }] }
                            ]
                          },
                          { $or: [{ $in: ['$review.status', ['Accepted', 'Rejected', 'Rework', 'Reworked']] }, { $in: ['$review.reviewOption', ['Accepted', 'Rejected', 'Rework', 'Reworked']] }] }
                        ]
                      },
                      1,
                      0
                    ]
                  }
                }
              }
            }
          ],
          byForm: [
            {
              $group: {
                _id: '$questionId',
                totalChecked: { $sum: 1 },
                total30Count: {
                  $sum: { $cond: [{ $gte: ['$createdAt', thirtyDaysAgo] }, 1, 0] }
                },
                dispatched30Count: {
                  $sum: {
                    $cond: [
                      {
                        $and: [
                          { $gte: ['$createdAt', thirtyDaysAgo] },
                          {
                            $or: [
                              { $eq: ['$isDispatched', true] },
                              { $and: [{ $ne: ['$dispatchedAt', null] }, { $gt: ['$dispatchedAt', ''] }] }
                            ]
                          }
                        ]
                      },
                      1,
                      0
                    ]
                  }
                },
                defect30Count: {
                  $sum: {
                    $cond: [
                      {
                        $and: [
                          { $gte: ['$createdAt', thirtyDaysAgo] },
                          {
                            $or: [
                              { $in: ['$biwReview.status', ['Rejected', 'Reworked']] },
                              { $in: ['$review.status', ['Rejected', 'Rework', 'Reworked']] },
                              { $in: ['$review.reviewOption', ['Rejected', 'Rework', 'Reworked']] },
                              { $regexMatch: { input: { $toLower: { $ifNull: ['$status', ''] } }, regex: 'rework|rejected|defect|fail' } },
                              { $eq: ['$hasDefectInAnswers', true] }
                            ]
                          }
                        ]
                      },
                      1,
                      0
                    ]
                  }
                },
                defectCount: {
                  $sum: {
                    $cond: [
                      {
                        $and: [
                          { $ne: ['$isDispatched', true] },
                          { $not: [{ $regexMatch: { input: { $toLower: { $ifNull: ['$status', ''] } }, regex: 'rework accept|rework complete' } }] },
                          {
                            $or: [
                              { $in: ['$biwReview.status', ['Rejected', 'Reworked']] },
                              { $in: ['$review.status', ['Rejected', 'Rework', 'Reworked']] },
                              { $in: ['$review.reviewOption', ['Rejected', 'Rework', 'Reworked']] },
                              { $regexMatch: { input: { $toLower: { $ifNull: ['$status', ''] } }, regex: 'rework|rejected|defect|fail' } },
                              { $eq: ['$hasDefectInAnswers', true] }
                            ]
                          }
                        ]
                      },
                      1,
                      0
                    ]
                  }
                },
                rework1Count: {
                  $sum: {
                    $cond: [
                      {
                        $and: [
                          { $ne: ['$isDispatched', true] },
                          { $not: [{ $regexMatch: { input: { $toLower: { $ifNull: ['$status', ''] } }, regex: 'rework accept|rework complete' } }] },
                          {
                            $or: [
                              { $eq: ['$biwReview.status', 'Reworked'] },
                              { $in: ['$review.status', ['Rework', 'Reworked']] },
                              { $in: ['$review.reviewOption', ['Rework', 'Reworked']] },
                              { $regexMatch: { input: { $toLower: { $ifNull: ['$status', ''] } }, regex: 'rework' } }
                            ]
                          }
                        ]
                      },
                      1,
                      0
                    ]
                  }
                },
                reworkAcceptedCount: {
                  $sum: {
                    $cond: [
                      {
                        $or: [
                          { $regexMatch: { input: { $toLower: { $ifNull: ['$status', ''] } }, regex: 'rework accept|rework complete' } },
                          {
                            $and: [
                              { $eq: ['$isDispatched', true] },
                              {
                                $or: [
                                  { $regexMatch: { input: { $toLower: { $ifNull: ['$status', ''] } }, regex: 'rework|reject|defect|fail' } },
                                  { $in: ['$biwReview.status', ['Reworked', 'Rejected']] },
                                  { $eq: ['$hasDefectInAnswers', true] }
                                ]
                              }
                            ]
                          }
                        ]
                      },
                      1,
                      0
                    ]
                  }
                },
                rejectedCount: {
                  $sum: {
                    $cond: [
                      {
                        $and: [
                          { $ne: ['$isDispatched', true] },
                          { $not: [{ $regexMatch: { input: { $toLower: { $ifNull: ['$status', ''] } }, regex: 'rework accept|rework complete' } }] },
                          {
                            $or: [
                              { $eq: ['$biwReview.status', 'Rejected'] },
                              { $eq: ['$review.status', 'Rejected'] },
                              { $eq: ['$review.reviewOption', 'Rejected'] },
                              { $regexMatch: { input: { $toLower: { $ifNull: ['$status', ''] } }, regex: 'reject' } }
                            ]
                          }
                        ]
                      },
                      1,
                      0
                    ]
                  }
                },
                biwAcceptCount: {
                  $sum: { $cond: [{ $eq: ['$biwReview.status', 'Accepted'] }, 1, 0] }
                },
                biwRejectCount: {
                  $sum: { $cond: [{ $eq: ['$biwReview.status', 'Rejected'] }, 1, 0] }
                },
                biwDefectCount: {
                  $sum: { $cond: [{ $in: ['$biwReview.status', ['Rejected', 'Reworked']] }, 1, 0] }
                },
                biwReviewedCount: {
                  $sum: { $cond: [{ $in: ['$biwReview.status', ['Accepted', 'Rejected', 'Reworked']] }, 1, 0] }
                },
                tvsAcceptCount: {
                  $sum: {
                    $cond: [
                      {
                        $and: [
                          { $eq: ['$isDispatched', true] },
                          {
                            $or: [
                              { $regexMatch: { input: { $toLower: { $ifNull: ['$status', ''] } }, regex: 'rework accept|rework complete' } },
                              { $not: [{ $regexMatch: { input: { $toLower: { $ifNull: ['$status', ''] } }, regex: 'rework|reject' } }] }
                            ]
                          },
                          { $or: [{ $eq: ['$review.status', 'Accepted'] }, { $eq: ['$review.reviewOption', 'Accepted'] }] }
                        ]
                      },
                      1,
                      0
                    ]
                  }
                },
                tvsRejectCount: {
                  $sum: {
                    $cond: [
                      {
                        $and: [
                          { $eq: ['$isDispatched', true] },
                          {
                            $or: [
                              { $regexMatch: { input: { $toLower: { $ifNull: ['$status', ''] } }, regex: 'rework accept|rework complete' } },
                              { $not: [{ $regexMatch: { input: { $toLower: { $ifNull: ['$status', ''] } }, regex: 'rework|reject' } }] }
                            ]
                          },
                          { $or: [{ $eq: ['$review.status', 'Rejected'] }, { $eq: ['$review.reviewOption', 'Rejected'] }] }
                        ]
                      },
                      1,
                      0
                    ]
                  }
                },
                tvsReworkCount: {
                  $sum: {
                    $cond: [
                      {
                        $and: [
                          { $eq: ['$isDispatched', true] },
                          {
                            $or: [
                              { $regexMatch: { input: { $toLower: { $ifNull: ['$status', ''] } }, regex: 'rework accept|rework complete' } },
                              { $not: [{ $regexMatch: { input: { $toLower: { $ifNull: ['$status', ''] } }, regex: 'rework|reject' } }] }
                            ]
                          },
                          { $or: [{ $in: ['$review.status', ['Rework', 'Reworked']] }, { $in: ['$review.reviewOption', ['Rework', 'Reworked']] }] }
                        ]
                      },
                      1,
                      0
                    ]
                  }
                },
                tvsReviewedCount: {
                  $sum: {
                    $cond: [
                      {
                        $and: [
                          { $eq: ['$isDispatched', true] },
                          {
                            $or: [
                              { $regexMatch: { input: { $toLower: { $ifNull: ['$status', ''] } }, regex: 'rework accept|rework complete' } },
                              { $not: [{ $regexMatch: { input: { $toLower: { $ifNull: ['$status', ''] } }, regex: 'rework|reject' } }] }
                            ]
                          },
                          { $or: [{ $in: ['$review.status', ['Accepted', 'Rejected', 'Rework', 'Reworked']] }, { $in: ['$review.reviewOption', ['Accepted', 'Rejected', 'Rework', 'Reworked']] }] }
                        ]
                      },
                      1,
                      0
                    ]
                  }
                },
                dispatchedCount: {
                  $sum: {
                    $cond: [
                      {
                        $or: [
                          { $eq: ['$isDispatched', true] },
                          { $and: [{ $ne: ['$dispatchedAt', null] }, { $gt: ['$dispatchedAt', ''] }] }
                        ]
                      },
                      1,
                      0
                    ]
                  }
                },
                dispatchedApprovedCount: {
                  $sum: {
                    $cond: [
                      {
                        $and: [
                          {
                            $or: [
                              { $eq: ['$isDispatched', true] },
                              { $and: [{ $ne: ['$dispatchedAt', null] }, { $gt: ['$dispatchedAt', ''] }] }
                            ]
                          },
                          {
                            $or: [
                              { $regexMatch: { input: { $toLower: { $ifNull: ['$status', ''] } }, regex: 'rework accept|rework complete' } },
                              { $not: [{ $regexMatch: { input: { $toLower: { $ifNull: ['$status', ''] } }, regex: 'rework|reject' } }] }
                            ]
                          }
                        ]
                      },
                      1,
                      0
                    ]
                  }
                },
                inspectors: { $addToSet: '$submittedBy' },
                lastInspectionDate: { $max: effectiveTsDateExpr }
              }
            }
          ],
          byInspector: [
            {
              $group: {
                _id: {
                  inspector: { $trim: { input: { $ifNull: ['$submittedBy', 'Unknown Submitter'] } } },
                  formKey: '$questionId'
                },
                totalChecked: { $sum: 1 },
                defectCount: {
                  $sum: {
                    $cond: [
                      {
                        $and: [
                          { $ne: ['$isDispatched', true] },
                          { $not: [{ $regexMatch: { input: { $toLower: { $ifNull: ['$status', ''] } }, regex: 'rework accept|rework complete' } }] },
                          {
                            $or: [
                              { $in: ['$biwReview.status', ['Rejected', 'Reworked']] },
                              { $in: ['$review.status', ['Rejected', 'Rework', 'Reworked']] },
                              { $in: ['$review.reviewOption', ['Rejected', 'Rework', 'Reworked']] },
                              { $regexMatch: { input: { $toLower: { $ifNull: ['$status', ''] } }, regex: 'rework|rejected|defect|fail' } },
                              { $eq: ['$hasDefectInAnswers', true] }
                            ]
                          }
                        ]
                      },
                      1,
                      0
                    ]
                  }
                },
                rework1Count: {
                  $sum: {
                    $cond: [
                      {
                        $and: [
                          { $ne: ['$isDispatched', true] },
                          { $not: [{ $regexMatch: { input: { $toLower: { $ifNull: ['$status', ''] } }, regex: 'rework accept|rework complete' } }] },
                          {
                            $or: [
                              { $eq: ['$biwReview.status', 'Reworked'] },
                              { $in: ['$review.status', ['Rework', 'Reworked']] },
                              { $in: ['$review.reviewOption', ['Rework', 'Reworked']] },
                              { $regexMatch: { input: { $toLower: { $ifNull: ['$status', ''] } }, regex: 'rework' } }
                            ]
                          }
                        ]
                      },
                      1,
                      0
                    ]
                  }
                },
                reworkAcceptedCount: {
                  $sum: {
                    $cond: [
                      {
                        $or: [
                          { $regexMatch: { input: { $toLower: { $ifNull: ['$status', ''] } }, regex: 'rework accept|rework complete' } },
                          {
                            $and: [
                              { $eq: ['$isDispatched', true] },
                              {
                                $or: [
                                  { $regexMatch: { input: { $toLower: { $ifNull: ['$status', ''] } }, regex: 'rework|reject|defect|fail' } },
                                  { $in: ['$biwReview.status', ['Reworked', 'Rejected']] },
                                  { $eq: ['$hasDefectInAnswers', true] }
                                ]
                              }
                            ]
                          }
                        ]
                      },
                      1,
                      0
                    ]
                  }
                },
                rejectedCount: {
                  $sum: {
                    $cond: [
                      {
                        $and: [
                          { $ne: ['$isDispatched', true] },
                          { $not: [{ $regexMatch: { input: { $toLower: { $ifNull: ['$status', ''] } }, regex: 'rework accept|rework complete' } }] },
                          {
                            $or: [
                              { $eq: ['$biwReview.status', 'Rejected'] },
                              { $eq: ['$review.status', 'Rejected'] },
                              { $eq: ['$review.reviewOption', 'Rejected'] },
                              { $regexMatch: { input: { $toLower: { $ifNull: ['$status', ''] } }, regex: 'reject' } }
                            ]
                          }
                        ]
                      },
                      1,
                      0
                    ]
                  }
                },
                biwAcceptCount: {
                  $sum: { $cond: [{ $eq: ['$biwReview.status', 'Accepted'] }, 1, 0] }
                },
                biwRejectCount: {
                  $sum: { $cond: [{ $eq: ['$biwReview.status', 'Rejected'] }, 1, 0] }
                },
                biwDefectCount: {
                  $sum: { $cond: [{ $in: ['$biwReview.status', ['Rejected', 'Reworked']] }, 1, 0] }
                },
                biwReviewedCount: {
                  $sum: { $cond: [{ $in: ['$biwReview.status', ['Accepted', 'Rejected', 'Reworked']] }, 1, 0] }
                },
                tvsAcceptCount: {
                  $sum: {
                    $cond: [
                      {
                        $and: [
                          { $eq: ['$isDispatched', true] },
                          {
                            $or: [
                              { $regexMatch: { input: { $toLower: { $ifNull: ['$status', ''] } }, regex: 'rework accept|rework complete' } },
                              { $not: [{ $regexMatch: { input: { $toLower: { $ifNull: ['$status', ''] } }, regex: 'rework|reject' } }] }
                            ]
                          },
                          { $or: [{ $eq: ['$review.status', 'Accepted'] }, { $eq: ['$review.reviewOption', 'Accepted'] }] }
                        ]
                      },
                      1,
                      0
                    ]
                  }
                },
                tvsRejectCount: {
                  $sum: {
                    $cond: [
                      {
                        $and: [
                          { $eq: ['$isDispatched', true] },
                          {
                            $or: [
                              { $regexMatch: { input: { $toLower: { $ifNull: ['$status', ''] } }, regex: 'rework accept|rework complete' } },
                              { $not: [{ $regexMatch: { input: { $toLower: { $ifNull: ['$status', ''] } }, regex: 'rework|reject' } }] }
                            ]
                          },
                          { $or: [{ $eq: ['$review.status', 'Rejected'] }, { $eq: ['$review.reviewOption', 'Rejected'] }] }
                        ]
                      },
                      1,
                      0
                    ]
                  }
                },
                tvsReworkCount: {
                  $sum: {
                    $cond: [
                      {
                        $and: [
                          { $eq: ['$isDispatched', true] },
                          {
                            $or: [
                              { $regexMatch: { input: { $toLower: { $ifNull: ['$status', ''] } }, regex: 'rework accept|rework complete' } },
                              { $not: [{ $regexMatch: { input: { $toLower: { $ifNull: ['$status', ''] } }, regex: 'rework|reject' } }] }
                            ]
                          },
                          { $or: [{ $in: ['$review.status', ['Rework', 'Reworked']] }, { $in: ['$review.reviewOption', ['Rework', 'Reworked']] }] }
                        ]
                      },
                      1,
                      0
                    ]
                  }
                },
                tvsReviewedCount: {
                  $sum: {
                    $cond: [
                      {
                        $and: [
                          { $eq: ['$isDispatched', true] },
                          {
                            $or: [
                              { $regexMatch: { input: { $toLower: { $ifNull: ['$status', ''] } }, regex: 'rework accept|rework complete' } },
                              { $not: [{ $regexMatch: { input: { $toLower: { $ifNull: ['$status', ''] } }, regex: 'rework|reject' } }] }
                            ]
                          },
                          { $or: [{ $in: ['$review.status', ['Accepted', 'Rejected', 'Rework', 'Reworked']] }, { $in: ['$review.reviewOption', ['Accepted', 'Rejected', 'Rework', 'Reworked']] }] }
                        ]
                      },
                      1,
                      0
                    ]
                  }
                },
                dispatchedCount: {
                  $sum: {
                    $cond: [
                      {
                        $or: [
                          { $eq: ['$isDispatched', true] },
                          { $and: [{ $ne: ['$dispatchedAt', null] }, { $gt: ['$dispatchedAt', ''] }] }
                        ]
                      },
                      1,
                      0
                    ]
                  }
                },
                dispatchedApprovedCount: {
                  $sum: {
                    $cond: [
                      {
                        $and: [
                          {
                            $or: [
                              { $eq: ['$isDispatched', true] },
                              { $and: [{ $ne: ['$dispatchedAt', null] }, { $gt: ['$dispatchedAt', ''] }] }
                            ]
                          },
                          {
                            $or: [
                              { $regexMatch: { input: { $toLower: { $ifNull: ['$status', ''] } }, regex: 'rework accept|rework complete' } },
                              { $not: [{ $regexMatch: { input: { $toLower: { $ifNull: ['$status', ''] } }, regex: 'rework|reject' } }] }
                            ]
                          }
                        ]
                      },
                      1,
                      0
                    ]
                  }
                },
                tenantId: { $first: '$tenantId' },
                createdBy: { $first: '$createdBy' }
              }
            }
          ],
          byDay: [
            {
              $group: {
                _id: {
                  date: {
                    $ifNull: [
                      { $dateToString: { format: '%Y-%m-%d', date: effectiveTsDateExpr, timezone: 'Asia/Kolkata' } },
                      '1970-01-01'
                    ]
                  },
                  formKey: '$questionId'
                },
                totalChecked: { $sum: 1 },
                defectCount: {
                  $sum: {
                    $cond: [
                      {
                        $or: [
                          { $in: ['$biwReview.status', ['Rejected', 'Reworked']] },
                          { $in: ['$review.status', ['Rejected', 'Rework', 'Reworked']] },
                          { $in: ['$review.reviewOption', ['Rejected', 'Rework', 'Reworked']] },
                          { $regexMatch: { input: { $toLower: { $ifNull: ['$status', ''] } }, regex: 'rework|rejected|defect|fail' } },
                          { $eq: ['$hasDefectInAnswers', true] }
                        ]
                      },
                      1,
                      0
                    ]
                  }
                },
                reworkCount: {
                  $sum: {
                    $cond: [
                      {
                        $or: [
                          { $eq: ['$biwReview.status', 'Reworked'] },
                          { $in: ['$review.status', ['Rework', 'Reworked']] },
                          { $in: ['$review.reviewOption', ['Rework', 'Reworked']] },
                          { $regexMatch: { input: { $toLower: { $ifNull: ['$status', ''] } }, regex: 'rework' } }
                        ]
                      },
                      1,
                      0
                    ]
                  }
                }
              }
            },
            { $sort: { _id: 1 } }
          ],
          recentResponses: [
            { $addFields: { effectiveTs: effectiveTsDateExpr } },
            { $sort: { effectiveTs: -1, createdAt: -1 } },
            { $limit: 30 },
            {
              $project: {
                submittedBy: 1,
                status: 1,
                biwReview: 1,
                createdAt: 1,
                dispatchedAt: 1,
                effectiveTs: 1,
                questionId: 1,
                formId: 1,
                isDispatched: 1,
                chassisNumber: 1
              }
            }
          ],
          defectResponses: [
            {
              $match: {
                $or: [
                  { 'biwReview.status': { $in: ['Rejected', 'Reworked'] } },
                  { 'review.status': { $in: ['Rejected', 'Rework', 'Reworked'] } },
                  { 'review.reviewOption': { $in: ['Rejected', 'Rework', 'Reworked'] } },
                  { status: { $in: ['Rework', 'Rework 1', 'Rework 2', 'Rejected', 'Defect', 'Fail', 'rework', 'rework 1', 'rework 2', 'rejected'] } },
                  { hasDefectInAnswers: true }
                ]
              }
            },
            { $limit: 60 },
            { $project: { _id: 1, submittedBy: 1, questionId: 1, biwReview: 1, review: 1, status: 1 } }
          ],
          seqDocs: [
            { $sort: { createdAt: 1 } },
            {
              $project: {
                questionId: 1,
                formId: 1,
                chassisNumber: 1,
                status: 1,
                isDispatched: 1,
                dispatchedAt: 1,
                submittedBy: 1,
                createdBy: 1,
                tenantId: 1,
                'biwReview.status': 1,
                'review.status': 1,
                'review.reviewOption': 1,
                'tvsReview.status': 1,
                'tvsReview.reviewOption': 1,
                'submissionMetadata.chassisNumber': 1,
                createdAt: 1,
                effectiveTs: effectiveTsDateExpr,
                hasDefectInAnswers: 1,
                hasAcceptedAnswer: 1,
                hasRejectedAnswer: 1,
                unitCandidates: 1
              }
            }
          ]
        }
      }
    ];

    const tAggStart = Date.now();
    const scopeToTenantPre = Boolean(targetTenantId);
    const tenantUsersPromise = scopeToTenantPre
      ? User.find({
          $or: [
            { tenantId: targetTenantId.toString() },
            ...(mongoose.Types.ObjectId.isValid(targetTenantId.toString()) ? [{ tenantId: new mongoose.Types.ObjectId(targetTenantId.toString()) }] : [])
          ]
        }).select('_id firstName lastName username email').lean().maxTimeMS(5000)
      : Promise.resolve([]);

    const [aggResult, allTenantsList, allUsersList, tenantUsersList, reviewedResponses] = await Promise.all([
      Response.aggregate(pipeline).option({ maxTimeMS: 60000, allowDiskUse: true }),
      Tenant.find({}).select('_id name companyName').lean(),
      User.find({}).select('firstName lastName username email tenantId').populate('tenantId', 'name companyName').lean(),
      tenantUsersPromise,
      Response.find({
        ...responseFilter,
        $or: [
          { 'biwReview.status': { $exists: true, $ne: null } },
          { 'review.reviewOption': { $exists: true, $ne: null } },
          { 'review.status': { $exists: true, $ne: null } },
          { 'tvsReview.reviewOption': { $exists: true, $ne: null } },
          { 'tvsReview.status': { $exists: true, $ne: null } }
        ]
      })
        .select('questionId formId submittedBy isDispatched biwReview.status biwReview.reviewedAt biwReview.reviewedBy biwReview.reviewedByName review.status review.reviewOption review.reviewedAt review.reviewedBy review.reviewerId review.reviewedByName review.reviewerName review.autoLinkedFromChild review.autoLinkedFromParent tvsReview.status tvsReview.reviewOption tvsReview.reviewedAt tvsReview.reviewedBy tvsReview.reviewerId tvsReview.reviewedByName tvsReview.reviewerName updatedAt createdAt')
        .lean()
        .maxTimeMS(8000)
    ]);
    const agg = aggResult[0] || {};
    const seqDocs = agg.seqDocs || [];
    console.log(`[Quality Summary Profiling] unified parallel batch: ${Date.now() - tAggStart}ms, seqDocs: ${seqDocs.length}`);

    // Compute exact computeFastRowStatus + sequential chassis parity + rework-lifecycle deduplication (overall and per formId)
    let seqDirectOkTotal = 0;
    let seqReworkAcceptedTotal = 0;
    let seqReworkTotal = 0;
    let seqRejectedTotal = 0;
    let seqDispatchedTotal = 0;
    let seqDispatchedApprovedTotal = 0;
    let seqBiwAcceptTotal = 0;
    let seqBiwRejectTotal = 0;
    let seqBiwDefectTotal = 0;
    let seqBiwReviewedTotal = 0;
    let seqTvsAcceptTotal = 0;
    let seqTvsRejectTotal = 0;
    let seqTvsReworkTotal = 0;
    let seqTvsReviewedTotal = 0;

    const seqTotalByForm = {};
    const seqDirectOkByForm = {};
    const seqReworkAcceptedByForm = {};
    const seqReworkByForm = {};
    const seqRejectedByForm = {};
    const seqDispatchedByForm = {};
    const seqDispatchedApprovedByForm = {};
    const seqBiwAcceptByForm = {};
    const seqBiwRejectByForm = {};
    const seqBiwDefectByForm = {};
    const seqBiwReviewedByForm = {};
    const seqTvsAcceptByForm = {};
    const seqTvsRejectByForm = {};
    const seqTvsReworkByForm = {};
    const seqTvsReviewedByForm = {};
    const seqInspectorsByForm = {};

    const resolvedSeqUnits = Array.isArray(seqDocs) && seqDocs.length > 0
      ? resolveUnitLifecycleGroups(seqDocs, {
          formCanonicalIdMap: qsFormCanonicalIdMap,
          formChassisQuestionMap: qsFormChassisQuestionMap
        })
      : [];

    if (resolvedSeqUnits.length > 0) {
      resolvedSeqUnits.forEach(u => {
        const fKey = u.questionId ? u.questionId.toString() : (u.formId ? u.formId.toString() : '');
        const normSt = u._resolvedCanonicalStatus || 'Direct Ok';
        const isApprovedUnit = normSt === 'Direct Ok' || normSt === 'Rework Accepted';
        const isDispatchedUnit = Boolean(u.isDispatched);

        seqTotalByForm[fKey] = (seqTotalByForm[fKey] || 0) + 1;
        if (u.submittedBy) {
          if (!seqInspectorsByForm[fKey]) seqInspectorsByForm[fKey] = new Set();
          seqInspectorsByForm[fKey].add(u.submittedBy);
        }

        if (normSt === 'Direct Ok') {
          seqDirectOkTotal++;
          seqDirectOkByForm[fKey] = (seqDirectOkByForm[fKey] || 0) + 1;
        } else if (normSt === 'Rework Accepted') {
          seqReworkAcceptedTotal++;
          seqReworkAcceptedByForm[fKey] = (seqReworkAcceptedByForm[fKey] || 0) + 1;
        } else if (normSt === 'Rework') {
          seqReworkTotal++;
          seqReworkByForm[fKey] = (seqReworkByForm[fKey] || 0) + 1;
        } else if (normSt === 'Rejected') {
          seqRejectedTotal++;
          seqRejectedByForm[fKey] = (seqRejectedByForm[fKey] || 0) + 1;
        }

        if (isDispatchedUnit) {
          seqDispatchedTotal++;
          seqDispatchedByForm[fKey] = (seqDispatchedByForm[fKey] || 0) + 1;
          if (isApprovedUnit) {
            seqDispatchedApprovedTotal++;
            seqDispatchedApprovedByForm[fKey] = (seqDispatchedApprovedByForm[fKey] || 0) + 1;
          }
        }

        const bSt = u.biwReview?.status;
        if (bSt === 'Accepted' || bSt === 'Rejected' || bSt === 'Reworked') {
          seqBiwReviewedTotal++;
          seqBiwReviewedByForm[fKey] = (seqBiwReviewedByForm[fKey] || 0) + 1;
          if (bSt === 'Accepted') {
            seqBiwAcceptTotal++;
            seqBiwAcceptByForm[fKey] = (seqBiwAcceptByForm[fKey] || 0) + 1;
          } else if (bSt === 'Rejected') {
            seqBiwRejectTotal++;
            seqBiwRejectByForm[fKey] = (seqBiwRejectByForm[fKey] || 0) + 1;
            seqBiwDefectTotal++;
            seqBiwDefectByForm[fKey] = (seqBiwDefectByForm[fKey] || 0) + 1;
          } else if (bSt === 'Reworked') {
            seqBiwDefectTotal++;
            seqBiwDefectByForm[fKey] = (seqBiwDefectByForm[fKey] || 0) + 1;
          }
        }

        if (isDispatchedUnit && isApprovedUnit) {
          const revObj = (u.tvsReview?.status || u.tvsReview?.reviewOption)
            ? u.tvsReview
            : ((u.review?.status || u.review?.reviewOption) ? u.review : null);
          const tSt = revObj?.reviewOption || revObj?.status;
          if (tSt === 'Accepted') {
            seqTvsAcceptTotal++;
            seqTvsAcceptByForm[fKey] = (seqTvsAcceptByForm[fKey] || 0) + 1;
            seqTvsReviewedTotal++;
            seqTvsReviewedByForm[fKey] = (seqTvsReviewedByForm[fKey] || 0) + 1;
          } else if (tSt === 'Rejected') {
            seqTvsRejectTotal++;
            seqTvsRejectByForm[fKey] = (seqTvsRejectByForm[fKey] || 0) + 1;
            seqTvsReviewedTotal++;
            seqTvsReviewedByForm[fKey] = (seqTvsReviewedByForm[fKey] || 0) + 1;
          } else if (tSt === 'Rework' || tSt === 'Reworked') {
            seqTvsReworkTotal++;
            seqTvsReworkByForm[fKey] = (seqTvsReworkByForm[fKey] || 0) + 1;
            seqTvsReviewedTotal++;
            seqTvsReviewedByForm[fKey] = (seqTvsReviewedByForm[fKey] || 0) + 1;
          }
        }
      });
    }

    const summary = agg.summary?.[0] || { totalChecked: 0, defectCount: 0, rework1Count: 0 };
    const hasSeqParity = resolvedSeqUnits.length > 0;
    const totalChecked = hasSeqParity
      ? (seqDirectOkTotal + seqReworkAcceptedTotal + seqReworkTotal + seqRejectedTotal)
      : (summary.totalChecked || 0);
    let totalDefects = hasSeqParity ? (seqReworkTotal + seqRejectedTotal) : (summary.defectCount || 0);
    let totalAccepted = Math.max(0, totalChecked - totalDefects);
    const totalRework1 = hasSeqParity ? seqReworkTotal : (summary.rework1Count || 0);
    let overallAcceptRate = totalChecked > 0 ? Math.round((totalAccepted / totalChecked) * 10000) / 100 : 0;
    let overallDefectRate = Math.max(0, Math.round((100 - overallAcceptRate) * 100) / 100);

    const reworkAcceptedCount = hasSeqParity ? seqReworkAcceptedTotal : Math.max(summary.reworkAcceptedCount || 0, seqReworkAcceptedTotal);
    const rejectedCount = hasSeqParity ? seqRejectedTotal : (summary.rejectedCount !== undefined ? summary.rejectedCount : Math.max(0, totalDefects - totalRework1));
    const directOkCount = Math.max(0, totalAccepted - reworkAcceptedCount);

    const totalDispatched = hasSeqParity ? seqDispatchedTotal : (summary.dispatchedCount || 0);
    const pendingDispatch = Math.max(0, (directOkCount + reworkAcceptedCount) - totalDispatched);
    const totalBiwReviewed = hasSeqParity ? seqBiwReviewedTotal : (summary.biwReviewedCount || 0);
    const pendingBiw = Math.max(0, totalDispatched - totalBiwReviewed);

    summary.totalChecked = totalChecked;
    summary.totalAccepted = totalAccepted;
    summary.totalDefects = totalDefects;
    summary.totalRework1 = totalRework1;
    summary.totalDispatched = totalDispatched;
    summary.pendingDispatch = pendingDispatch;
    summary.totalBiwReviewed = totalBiwReviewed;
    summary.biwAcceptCount = hasSeqParity ? seqBiwAcceptTotal : (summary.biwAcceptCount || 0);
    summary.biwRejectCount = hasSeqParity ? seqBiwRejectTotal : (summary.biwRejectCount || 0);
    summary.biwDefectCount = hasSeqParity ? seqBiwDefectTotal : (summary.biwDefectCount || 0);
    summary.pendingBiw = pendingBiw;
    summary.reworkAcceptedCount = reworkAcceptedCount;
    summary.rejectedCount = rejectedCount;
    summary.directOkCount = directOkCount;
    summary.overallAcceptRate = overallAcceptRate;
    summary.overallDefectRate = overallDefectRate;
    summary.dispatchedRate = totalChecked > 0 ? Math.round((totalDispatched / totalChecked) * 10000) / 100 : 0;
    summary.biwReviewedRate = totalChecked > 0 ? Math.round((totalBiwReviewed / totalChecked) * 10000) / 100 : 0;

    // TVS Review counts
    let tvsReviewedCount = hasSeqParity ? seqTvsReviewedTotal : (summary.tvsReviewedCount || 0);
    let tvsAcceptCount = hasSeqParity ? seqTvsAcceptTotal : (summary.tvsAcceptCount || 0);
    let tvsRejectCount = hasSeqParity ? seqTvsRejectTotal : (summary.tvsRejectCount || 0);
    let tvsReworkCount = hasSeqParity ? seqTvsReworkTotal : (summary.tvsReworkCount || 0);

    // Fast-path: Only check separate Review collection if not already captured from responses
    if (tvsReviewedCount === 0) {
      try {
        let scopedResponseIds = null;
        if (selectedFormIdList.length > 0) {
          const matchingIds = await Response.find(responseFilter).select('_id id').lean().maxTimeMS(5000);
          scopedResponseIds = matchingIds.flatMap(r => [r._id?.toString(), r.id]).filter(Boolean);
        }
        if (scopedResponseIds !== null && scopedResponseIds.length === 0) {
          // No matching responses in selected form(s), skip Review collection scan
        } else {
          const reviewFilter = {
            ...(req.user?.tenantId ? {
              $or: [
                { tenantId: req.user.tenantId.toString() },
                { tenantId: new mongoose.Types.ObjectId(req.user.tenantId) }
              ]
            } : {}),
            ...(scopedResponseIds ? { responseId: { $in: scopedResponseIds } } : {}),
            ...(startObj || endObj ? { createdAt: { ...(startObj ? { $gte: startObj } : {}), ...(endObj ? { $lte: endObj } : {}) } } : {})
          };
          const collReviews = await Review.aggregate([
            { $match: reviewFilter },
            { $group: { _id: '$reviewOption', count: { $sum: 1 } } }
          ]).option({ maxTimeMS: 5000 });
          if (collReviews && collReviews.length > 0) {
            let collAccept = 0, collReject = 0, collRework = 0;
            collReviews.forEach(r => {
              if (r._id === 'Accepted') collAccept += r.count;
              else if (r._id === 'Rejected') collReject += r.count;
              else if (r._id === 'Rework' || r._id === 'Reworked') collRework += r.count;
            });
            const collTotal = collAccept + collReject + collRework;
            if (collTotal > tvsReviewedCount) {
              tvsReviewedCount = collTotal;
              tvsAcceptCount = collAccept;
              tvsRejectCount = collReject;
              tvsReworkCount = collRework;
            }
          }
        }
      } catch (e) {
        console.warn('[Quality Summary] Could not query Review collection:', e.message);
      }
    }

    const totalDispatchedApproved = hasSeqParity
      ? seqDispatchedApprovedTotal
      : (summary.dispatchedApprovedCount !== undefined ? summary.dispatchedApprovedCount : totalDispatched);
    summary.dispatchedApprovedCount = totalDispatchedApproved;
    summary.tvsReviewedCount = tvsReviewedCount;
    summary.tvsAcceptCount = tvsAcceptCount;
    summary.tvsRejectCount = tvsRejectCount;
    summary.tvsReworkCount = tvsReworkCount;
    summary.pendingTvsReview = Math.max(0, totalDispatchedApproved - tvsReviewedCount);
    summary.pendingBiw = Math.max(0, totalDispatchedApproved - totalBiwReviewed);

    // Defect breakdown extraction from responses (direct from aggregation facet)
    const defectTypeMap = {};
    const biwDefectTypeMap = {};
    const tvsDefectTypeMap = {};
    const inspectorDefectMap = {};
    const defectFormMap = {};
    const biwDefectFormMap = {};
    const tvsDefectFormMap = {};
    const inspectorDefectUnitCount = {};
    let totalDefectUnits = 0;

    try {
      const defectScanResponses = (agg.defectResponses && agg.defectResponses.length > 0)
        ? agg.defectResponses
        : [];

      defectScanResponses.forEach(dr => {
        const fTitle = formTitleMap[dr.questionId] || 'Selected Form';
        const rawName = (dr.submittedBy || 'Unknown Submitter').trim();
        if (!inspectorDefectMap[rawName]) inspectorDefectMap[rawName] = {};

        const rawStatusLower = String(dr.status || '').trim().toLowerCase();
        const isResolvedOrDispatched = Boolean(dr.isDispatched) || rawStatusLower.includes('rework accept') || rawStatusLower.includes('rework complete');
        let hasDefect = false;

        // 1. Defect extraction from answers (Factory floor / General inspection)
        if (dr.answers && typeof dr.answers === 'object') {
          const answersObj = dr.answers instanceof Map ? Object.fromEntries(dr.answers) : dr.answers;
          for (const [key, val] of Object.entries(answersObj)) {
            if (!val || key === 'chassis_number' || key === 'chassis') continue;
            let isDef = false;
            if (typeof val === 'object' && val.status) {
              const st = String(val.status).trim().toLowerCase();
              if (['rework', 'reworked', 'defect', 'rejected', 'no', 'not ok', 'fail'].includes(st)) isDef = true;
            } else if (typeof val === 'string') {
              const vLow = val.trim().toLowerCase();
              if (['rework', 'reworked', 'defect', 'rejected', 'no', 'not ok', 'fail'].includes(vLow)) isDef = true;
            }

            if (isDef) {
              if (!isResolvedOrDispatched) hasDefect = true;
              const qTitle = questionTitleMap[key] || key;
              defectTypeMap[qTitle] = (defectTypeMap[qTitle] || 0) + 1;
              if (!isResolvedOrDispatched) {
                inspectorDefectMap[rawName][qTitle] = (inspectorDefectMap[rawName][qTitle] || 0) + 1;
              }
              if (!defectFormMap[qTitle]) defectFormMap[qTitle] = {};
              defectFormMap[qTitle][fTitle] = (defectFormMap[qTitle][fTitle] || 0) + 1;
            }
          }
        }

        // 2. Defect extraction from biwReview (Specifically for BIW Review tab)
        if (dr.biwReview) {
          const bStatus = String(dr.biwReview.status || '').toLowerCase();
          const isBiwDefect = bStatus.includes('reject') || bStatus.includes('rework');
          if (isBiwDefect && !isResolvedOrDispatched) hasDefect = true;

          let biwFlaggedFound = false;
          if (Array.isArray(dr.biwReview.flaggedQuestions)) {
            dr.biwReview.flaggedQuestions.forEach(fq => {
              const fqTitle = (fq.questionText || fq.text || fq.title || questionTitleMap[fq.questionId] || fq.reason || '').trim();
              if (fqTitle && !['other', 'none', '-', 'ok', 'accepted'].includes(fqTitle.toLowerCase())) {
                biwDefectTypeMap[fqTitle] = (biwDefectTypeMap[fqTitle] || 0) + 1;
                if (!biwDefectFormMap[fqTitle]) biwDefectFormMap[fqTitle] = {};
                biwDefectFormMap[fqTitle][fTitle] = (biwDefectFormMap[fqTitle][fTitle] || 0) + 1;
                biwFlaggedFound = true;
              }
            });
          }
          if (dr.biwReview.reason && typeof dr.biwReview.reason === 'string') {
            const reasonTitle = dr.biwReview.reason.trim();
            if (reasonTitle && !['other', 'none', '-', 'ok', 'accepted'].includes(reasonTitle.toLowerCase())) {
              biwDefectTypeMap[reasonTitle] = (biwDefectTypeMap[reasonTitle] || 0) + 1;
              if (!biwDefectFormMap[reasonTitle]) biwDefectFormMap[reasonTitle] = {};
              biwDefectFormMap[reasonTitle][fTitle] = (biwDefectFormMap[reasonTitle][fTitle] || 0) + 1;
              biwFlaggedFound = true;
            }
          }
          // If BIW rejected/reworked without specific flagged question text, extract this response's defect answers
          if (isBiwDefect && !biwFlaggedFound && dr.answers && typeof dr.answers === 'object') {
            const answersObj = dr.answers instanceof Map ? Object.fromEntries(dr.answers) : dr.answers;
            for (const [key, val] of Object.entries(answersObj)) {
              if (!val || key === 'chassis_number' || key === 'chassis') continue;
              let isDef = false;
              if (typeof val === 'object' && val.status) {
                const st = String(val.status).trim().toLowerCase();
                if (['rework', 'reworked', 'defect', 'rejected', 'no', 'not ok', 'fail'].includes(st)) isDef = true;
              } else if (typeof val === 'string') {
                const vLow = val.trim().toLowerCase();
                if (['rework', 'reworked', 'defect', 'rejected', 'no', 'not ok', 'fail'].includes(vLow)) isDef = true;
              }
              if (isDef) {
                const qTitle = questionTitleMap[key] || key;
                biwDefectTypeMap[qTitle] = (biwDefectTypeMap[qTitle] || 0) + 1;
                if (!biwDefectFormMap[qTitle]) biwDefectFormMap[qTitle] = {};
                biwDefectFormMap[qTitle][fTitle] = (biwDefectFormMap[qTitle][fTitle] || 0) + 1;
              }
            }
          }
        }

        // 3. Defect extraction from TVS review (Specifically for TVS Review tab)
        if (dr.review) {
          const revStatus = String(dr.review.status || dr.review.reviewOption || '').toLowerCase();
          const isTvsDefect = revStatus.includes('reject') || revStatus.includes('rework');
          if (isTvsDefect && !isResolvedOrDispatched) hasDefect = true;

          let tvsFlaggedFound = false;
          if (Array.isArray(dr.review.flaggedQuestions)) {
            dr.review.flaggedQuestions.forEach(fq => {
              const fqTitle = (fq.questionText || fq.text || fq.title || questionTitleMap[fq.questionId] || fq.reason || '').trim();
              if (fqTitle && !['other', 'none', '-', 'ok', 'accepted'].includes(fqTitle.toLowerCase())) {
                tvsDefectTypeMap[fqTitle] = (tvsDefectTypeMap[fqTitle] || 0) + 1;
                if (!tvsDefectFormMap[fqTitle]) tvsDefectFormMap[fqTitle] = {};
                tvsDefectFormMap[fqTitle][fTitle] = (tvsDefectFormMap[fqTitle][fTitle] || 0) + 1;
                tvsFlaggedFound = true;
              }
            });
          }
          const revReason = (dr.review.reason || dr.review.remark || '').trim();
          if (revReason && !['other', 'none', '-', 'ok', 'accepted', 'test', 'rework requested for flagged questions.'].includes(revReason.toLowerCase())) {
            tvsDefectTypeMap[revReason] = (tvsDefectTypeMap[revReason] || 0) + 1;
            if (!tvsDefectFormMap[revReason]) tvsDefectFormMap[revReason] = {};
            tvsDefectFormMap[revReason][fTitle] = (tvsDefectFormMap[revReason][fTitle] || 0) + 1;
            tvsFlaggedFound = true;
          }
          if (isTvsDefect && !tvsFlaggedFound && dr.answers && typeof dr.answers === 'object') {
            const answersObj = dr.answers instanceof Map ? Object.fromEntries(dr.answers) : dr.answers;
            for (const [key, val] of Object.entries(answersObj)) {
              if (!val || key === 'chassis_number' || key === 'chassis') continue;
              let isDef = false;
              if (typeof val === 'object' && val.status) {
                const st = String(val.status).trim().toLowerCase();
                if (['rework', 'reworked', 'defect', 'rejected', 'no', 'not ok', 'fail'].includes(st)) isDef = true;
              } else if (typeof val === 'string') {
                const vLow = val.trim().toLowerCase();
                if (['rework', 'reworked', 'defect', 'rejected', 'no', 'not ok', 'fail'].includes(vLow)) isDef = true;
              }
              if (isDef) {
                const qTitle = questionTitleMap[key] || key;
                tvsDefectTypeMap[qTitle] = (tvsDefectTypeMap[qTitle] || 0) + 1;
                if (!tvsDefectFormMap[qTitle]) tvsDefectFormMap[qTitle] = {};
                tvsDefectFormMap[qTitle][fTitle] = (tvsDefectFormMap[qTitle][fTitle] || 0) + 1;
              }
            }
          }
        }

        if (hasDefect) {
          totalDefectUnits++;
          inspectorDefectUnitCount[rawName] = (inspectorDefectUnitCount[rawName] || 0) + 1;
        }
      });

      // Extract TVS defects from Review collection for reviews stored externally
      try {
        const reviewFilter = {
          $or: [
            { reviewOption: { $in: ['Rejected', 'Rework'] } },
            { status: { $in: ['Rejected', 'Rework'] } },
            { 'flaggedQuestions.0': { $exists: true } }
          ],
          ...(startObj || endObj ? { createdAt: { ...(startObj ? { $gte: startObj } : {}), ...(endObj ? { $lte: endObj } : {}) } } : { createdAt: { $gte: thirtyDaysAgo } })
        };
        const collReviews = await Review.find(reviewFilter).select('flaggedQuestions reason remark reviewOption status').lean().limit(100);
        collReviews.forEach(rev => {
          if (Array.isArray(rev.flaggedQuestions)) {
            rev.flaggedQuestions.forEach(fq => {
              const fqTitle = (fq.questionText || fq.text || fq.title || questionTitleMap[fq.questionId] || fq.reason || '').trim();
              if (fqTitle && !['other', 'none', '-', 'ok', 'accepted'].includes(fqTitle.toLowerCase())) {
                tvsDefectTypeMap[fqTitle] = (tvsDefectTypeMap[fqTitle] || 0) + 1;
              }
            });
          }
          const revReason = (rev.reason || rev.remark || '').trim();
          if (revReason && !['other', 'none', '-', 'ok', 'accepted', 'test', 'rework requested for flagged questions.'].includes(revReason.toLowerCase())) {
            tvsDefectTypeMap[revReason] = (tvsDefectTypeMap[revReason] || 0) + 1;
          }
        });
      } catch (collErr) {
        console.warn('[Quality Summary] Coll reviews defect extraction note:', collErr.message);
      }
    } catch (err) {
      console.warn('[Quality Summary] Defect extraction error:', err.message);
    }

    const computedDefectTotal = Object.values(defectTypeMap).reduce((a, b) => a + b, 0);
    if (!hasSeqParity && (totalDefectUnits > totalDefects || totalDefects === 0)) {
      totalDefects = totalDefectUnits > 0 ? totalDefectUnits : computedDefectTotal;
      totalAccepted = Math.max(0, totalChecked - totalDefects);
      overallAcceptRate = totalChecked > 0 ? Math.round((totalAccepted / totalChecked) * 10000) / 100 : 0;
      overallDefectRate = Math.max(0, Math.round((100 - overallAcceptRate) * 100) / 100);
      summary.defectCount = totalDefects;
      summary.totalAccepted = totalAccepted;
      summary.overallAcceptRate = overallAcceptRate;
      summary.overallDefectRate = overallDefectRate;
      summary.directOkCount = Math.max(0, totalAccepted - reworkAcceptedCount);
    }

    const defectBreakdown = Object.entries(defectTypeMap)
      .sort((a, b) => b[1] - a[1])
      .map(([name, count]) => ({
        name,
        count,
        forms: defectFormMap[name] || {}
      }));

    const biwDefectBreakdown = Object.entries(biwDefectTypeMap)
      .sort((a, b) => b[1] - a[1])
      .map(([name, count]) => ({
        name,
        count,
        forms: biwDefectFormMap[name] || {}
      }));

    const tvsDefectBreakdown = Object.entries(tvsDefectTypeMap)
      .sort((a, b) => b[1] - a[1])
      .map(([name, count]) => ({
        name,
        count,
        forms: tvsDefectFormMap[name] || {}
      }));

    // Per-Form Summary List - Combine metrics for both UUID and ObjectId keys of each form
    const formMetricMap = {};
    (agg.byForm || []).forEach(item => {
      formMetricMap[item._id] = item;
    });

    const formsSummary = accessibleForms.map(f => {
      const keys = [f.id, f._id ? f._id.toString() : ''].filter(Boolean);
      let tChecked = 0;
      let dCount = 0;
      let r1Count = 0;
      let rwAccepted = 0;
      let rejCount = 0;
      let bAccept = 0;
      let bReject = 0;
      let bDefect = 0;
      let bReviewed = 0;
      let dDispatched = 0;
      let dDispatchedApproved = 0;
      let t30 = 0;
      let disp30 = 0;
      let def30 = 0;
      let tvsAccept = 0;
      let tvsReject = 0;
      let tvsRework = 0;
      let tvsReviewed = 0;
      const inspectorSet = new Set();
      let lastDate = null;

      keys.forEach(k => {
        const m = formMetricMap[k];
        if (hasSeqParity) {
          tChecked += seqTotalByForm[k] || 0;
          const fRw = seqReworkByForm[k] || 0;
          const fRej = seqRejectedByForm[k] || 0;
          dCount += fRw + fRej;
          r1Count += fRw;
          rejCount += fRej;
          rwAccepted += seqReworkAcceptedByForm[k] || 0;
          bAccept += seqBiwAcceptByForm[k] || 0;
          bReject += seqBiwRejectByForm[k] || 0;
          bDefect += seqBiwDefectByForm[k] || 0;
          bReviewed += seqBiwReviewedByForm[k] || 0;
          dDispatched += seqDispatchedByForm[k] || 0;
          dDispatchedApproved += seqDispatchedApprovedByForm[k] || 0;
          tvsAccept += seqTvsAcceptByForm[k] || 0;
          tvsReject += seqTvsRejectByForm[k] || 0;
          tvsRework += seqTvsReworkByForm[k] || 0;
          tvsReviewed += seqTvsReviewedByForm[k] || 0;
          if (seqInspectorsByForm[k]) {
            seqInspectorsByForm[k].forEach(insp => { if (insp) inspectorSet.add(insp); });
          }
          if (m) {
            t30 += m.total30Count || 0;
            disp30 += m.dispatched30Count || 0;
            def30 += m.defect30Count || 0;
            if (m.lastInspectionDate) {
              if (!lastDate || new Date(m.lastInspectionDate) > new Date(lastDate)) {
                lastDate = m.lastInspectionDate;
              }
            }
          }
        } else if (m) {
          tChecked += m.totalChecked || 0;
          dCount += m.defectCount || 0;
          r1Count += m.rework1Count || 0;
          rwAccepted += Math.max(m.reworkAcceptedCount || 0, seqReworkAcceptedByForm[k] || 0);
          rejCount += m.rejectedCount || 0;
          bAccept += m.biwAcceptCount || 0;
          bReject += m.biwRejectCount || 0;
          bDefect += m.biwDefectCount || 0;
          bReviewed += m.biwReviewedCount || 0;
          dDispatched += m.dispatchedCount || 0;
          dDispatchedApproved += m.dispatchedApprovedCount !== undefined ? m.dispatchedApprovedCount : m.dispatchedCount || 0;
          t30 += m.total30Count || 0;
          disp30 += m.dispatched30Count || 0;
          def30 += m.defect30Count || 0;
          tvsAccept += m.tvsAcceptCount || 0;
          tvsReject += m.tvsRejectCount || 0;
          tvsRework += m.tvsReworkCount || 0;
          tvsReviewed += m.tvsReviewedCount || 0;
          if (Array.isArray(m.inspectors)) {
            m.inspectors.forEach(insp => { if (insp) inspectorSet.add(insp); });
          }
          if (m.lastInspectionDate) {
            if (!lastDate || new Date(m.lastInspectionDate) > new Date(lastDate)) {
              lastDate = m.lastInspectionDate;
            }
          }
        }
      });

      if (!hasSeqParity && dCount === 0) {
        const formDefectSum = Object.values(defectFormMap).reduce((sum, fMap) => sum + (fMap[f.title] || 0), 0);
        if (formDefectSum > 0) {
          dCount = formDefectSum;
          r1Count = formDefectSum;
        }
      }

      const aCount = Math.max(0, tChecked - dCount);
      const aRate = tChecked > 0 ? Math.round((aCount / tChecked) * 10000) / 100 : 0;
      const dRate = Math.max(0, Math.round((100 - aRate) * 100) / 100);

      // Reconcile defects, rework and rejected counts strictly
      let finalRej = rejCount;
      let finalR1 = r1Count;
      if (dCount > 0) {
        if (finalRej + finalR1 !== dCount) {
          if (finalRej > 0 && finalR1 === 0) {
            finalR1 = Math.max(0, dCount - finalRej);
          } else if (finalRej === 0) {
            finalR1 = dCount;
            finalRej = 0;
          } else {
            finalR1 = Math.max(0, dCount - finalRej);
          }
        }
      }

      const biwTotal = bReviewed > 0 ? bReviewed : (bAccept + bDefect);
      const biwRate = biwTotal > 0 ? Math.round((bAccept / biwTotal) * 10000) / 100 : (tChecked > 0 ? 100 : 0);
      const directOk = Math.max(0, aCount - rwAccepted);

      return {
        id: f.id || f._id.toString(),
        _id: f._id.toString(),
        title: f.title,
        isChildForm: Boolean(f.isChildForm || f.parentFormId),
        parentFormId: f.parentFormId ? f.parentFormId.toString() : null,
        parentFormTitle: f.parentFormTitle || null,
        childForms: f.childForms || [],
        totalChecked: tChecked,
        acceptCount: aCount,
        defectCount: dCount,
        rework1Count: finalR1,
        reworkAcceptedCount: rwAccepted,
        rejectedCount: finalRej,
        directOkCount: directOk,
        dispatchedCount: dDispatched,
        dispatchedApprovedCount: dDispatchedApproved,
        pendingDispatchCount: Math.max(0, (directOk + rwAccepted) - dDispatched),
        biwAcceptCount: bAccept,
        biwRejectCount: bReject,
        biwDefectCount: bDefect,
        biwReviewedCount: biwTotal,
        pendingBiwCount: Math.max(0, dDispatchedApproved - biwTotal),
        tvsAcceptCount: tvsAccept,
        tvsRejectCount: tvsReject,
        tvsReworkCount: tvsRework,
        tvsReviewedCount: tvsReviewed,
        pendingTvsCount: Math.max(0, dDispatchedApproved - tvsReviewed),
        biwAcceptRate: biwRate,
        acceptRate: aRate,
        defectRate: dRate,
        totalInspectors: inspectorSet.size,
        inspectors: Array.from(inspectorSet),
        lastInspectionDate: lastDate ? new Date(lastDate).toISOString().split('T')[0] : null,
        masterTotal: (masterFormCounts[f.id] || 0) + (masterFormCounts[f._id?.toString()] || 0)
      };
    }).sort((a, b) => b.totalChecked - a.totalChecked);

    const isDateFiltered = Boolean(startDate || endDate);
    const formOptions = accessibleForms.map(f => {
      const idStr = f.id ? f.id.toString() : '';
      const mongoIdStr = f._id ? f._id.toString() : '';
      const mCount = (masterFormCounts[idStr] || 0) + (masterFormCounts[mongoIdStr] || 0);
      const keys = [idStr, mongoIdStr].filter(Boolean);
      let activeCount = 0;
      keys.forEach(k => {
        if (hasSeqParity) {
          activeCount += seqTotalByForm[k] || 0;
        } else {
          const m = formMetricMap[k];
          if (m) activeCount += m.totalChecked || 0;
        }
      });
      return {
        id: idStr || mongoIdStr,
        _id: mongoIdStr,
        title: f.title,
        isChildForm: Boolean(f.isChildForm || f.parentFormId),
        parentFormId: f.parentFormId ? f.parentFormId.toString() : null,
        parentFormTitle: f.parentFormTitle || null,
        totalChecked: isDateFiltered ? activeCount : mCount,
        activeChecked: activeCount,
        masterTotal: mCount
      };
    }).sort((a, b) => (b.totalChecked - a.totalChecked) || ((b.masterTotal || 0) - (a.masterTotal || 0)));

    // Inspector performance ratings
    let exemplaryCount = 0;
    let exceededCount = 0;
    let metCount = 0;
    let partiallyMetCount = 0;

    // Build tenant lookup maps to attach tenant names to inspectors (already preloaded in parallel)
    const tenantMap = {};
    allTenantsList.forEach(t => {
      tenantMap[t._id.toString()] = t.companyName || t.name || '';
    });

    const userTenantMap = {};
    allUsersList.forEach(u => {
      const tName = u.tenantId?.companyName || u.tenantId?.name || (u.tenantId ? tenantMap[u.tenantId.toString()] : '') || '';
      if (tName) {
        const full = `${u.firstName || ''} ${u.lastName || ''}`.trim().toLowerCase();
        if (full) userTenantMap[full] = tName;
        if (u.username) userTenantMap[u.username.trim().toLowerCase()] = tName;
        if (u.email) userTenantMap[u.email.trim().toLowerCase()] = tName;
        if (u.firstName) userTenantMap[u.firstName.trim().toLowerCase()] = tName;
      }
    });

    // Aggregate inspector records by name and retain form-wise metrics
    const inspectorAggMap = {};
    if (hasSeqParity) {
      resolvedSeqUnits.forEach(u => {
        const inspName = String(u.submittedBy || 'Unknown Submitter').trim() || 'Unknown Submitter';
        const formKey = u.questionId ? u.questionId.toString() : (u.formId ? u.formId.toString() : null);
        const fTitle = formTitleMap[formKey] || formKey || 'Selected Form';
        const cleanInspLower = inspName.toLowerCase();
        const resolvedTenant = userTenantMap[cleanInspLower] || (u.tenantId ? tenantMap[u.tenantId.toString()] : '') || '';

        if (!inspectorAggMap[inspName]) {
          inspectorAggMap[inspName] = {
            name: inspName,
            tenantName: resolvedTenant,
            totalChecked: 0,
            defectCount: 0,
            rework1Count: 0,
            reworkAcceptedCount: 0,
            rejectedCount: 0,
            biwAcceptCount: 0,
            biwRejectCount: 0,
            biwDefectCount: 0,
            biwReviewedCount: 0,
            tvsAcceptCount: 0,
            tvsRejectCount: 0,
            tvsReworkCount: 0,
            tvsReviewedCount: 0,
            dispatchedCount: 0,
            forms: {}
          };
        } else if (!inspectorAggMap[inspName].tenantName && resolvedTenant) {
          inspectorAggMap[inspName].tenantName = resolvedTenant;
        }

        const insp = inspectorAggMap[inspName];
        const normSt = u._resolvedCanonicalStatus || 'Direct Ok';
        const isApprovedUnit = normSt === 'Direct Ok' || normSt === 'Rework Accepted';
        const isDefUnit = normSt === 'Rework' || normSt === 'Rejected';

        insp.totalChecked += 1;
        if (normSt === 'Rework') {
          insp.defectCount += 1;
          insp.rework1Count += 1;
        } else if (normSt === 'Rejected') {
          insp.defectCount += 1;
          insp.rejectedCount += 1;
        } else if (normSt === 'Rework Accepted') {
          insp.reworkAcceptedCount += 1;
        }
        if (u.isDispatched) {
          insp.dispatchedCount += 1;
        }

        const bSt = u.biwReview?.status;
        if (bSt === 'Accepted' || bSt === 'Rejected' || bSt === 'Reworked') {
          insp.biwReviewedCount += 1;
          if (bSt === 'Accepted') insp.biwAcceptCount += 1;
          else if (bSt === 'Rejected') {
            insp.biwRejectCount += 1;
            insp.biwDefectCount += 1;
          } else if (bSt === 'Reworked') {
            insp.biwDefectCount += 1;
          }
        }

        if (u.isDispatched && isApprovedUnit) {
          const revObj = (u.tvsReview?.status || u.tvsReview?.reviewOption)
            ? u.tvsReview
            : ((u.review?.status || u.review?.reviewOption) ? u.review : null);
          const tSt = revObj?.reviewOption || revObj?.status;
          if (tSt === 'Accepted') {
            insp.tvsAcceptCount += 1;
            insp.tvsReviewedCount += 1;
          } else if (tSt === 'Rejected') {
            insp.tvsRejectCount += 1;
            insp.tvsReviewedCount += 1;
          } else if (tSt === 'Rework' || tSt === 'Reworked') {
            insp.tvsReworkCount += 1;
            insp.tvsReviewedCount += 1;
          }
        }

        if (formKey) {
          if (!insp.forms[fTitle]) {
            insp.forms[fTitle] = { checked: 0, defects: 0, acceptCount: 0 };
          }
          insp.forms[fTitle].checked += 1;
          if (isDefUnit) insp.forms[fTitle].defects += 1;
          else insp.forms[fTitle].acceptCount += 1;
        }
      });
    } else {
      (agg.byInspector || []).forEach(item => {
        const inspName = typeof item._id === 'object' ? (item._id.inspector || 'Unknown Submitter') : (item._id || 'Unknown Submitter');
        const formKey = typeof item._id === 'object' ? item._id.formKey : null;
        const fTitle = formTitleMap[formKey] || formKey || 'Selected Form';
        const cleanInspLower = inspName.trim().toLowerCase();
        const resolvedTenant = userTenantMap[cleanInspLower] || (item.tenantId ? tenantMap[item.tenantId.toString()] : '') || '';

        if (!inspectorAggMap[inspName]) {
          inspectorAggMap[inspName] = {
            name: inspName,
            tenantName: resolvedTenant,
            totalChecked: 0,
            defectCount: 0,
            rework1Count: 0,
            reworkAcceptedCount: 0,
            rejectedCount: 0,
            biwAcceptCount: 0,
            biwRejectCount: 0,
            biwDefectCount: 0,
            biwReviewedCount: 0,
            tvsAcceptCount: 0,
            tvsRejectCount: 0,
            tvsReworkCount: 0,
            tvsReviewedCount: 0,
            dispatchedCount: 0,
            forms: {}
          };
        } else if (!inspectorAggMap[inspName].tenantName && resolvedTenant) {
          inspectorAggMap[inspName].tenantName = resolvedTenant;
        }

        inspectorAggMap[inspName].totalChecked += item.totalChecked || 0;
        inspectorAggMap[inspName].defectCount += item.defectCount || 0;
        inspectorAggMap[inspName].rework1Count += item.rework1Count || 0;
        inspectorAggMap[inspName].reworkAcceptedCount += item.reworkAcceptedCount || 0;
        inspectorAggMap[inspName].rejectedCount += item.rejectedCount || 0;
        inspectorAggMap[inspName].biwAcceptCount += item.biwAcceptCount || 0;
        inspectorAggMap[inspName].biwRejectCount += item.biwRejectCount || 0;
        inspectorAggMap[inspName].biwDefectCount += item.biwDefectCount || 0;
        inspectorAggMap[inspName].biwReviewedCount += item.biwReviewedCount || 0;
        inspectorAggMap[inspName].tvsAcceptCount += item.tvsAcceptCount || 0;
        inspectorAggMap[inspName].tvsRejectCount += item.tvsRejectCount || 0;
        inspectorAggMap[inspName].tvsReworkCount += item.tvsReworkCount || 0;
        inspectorAggMap[inspName].tvsReviewedCount += item.tvsReviewedCount || 0;
        inspectorAggMap[inspName].dispatchedCount += item.dispatchedCount || 0;

        if (formKey) {
          if (!inspectorAggMap[inspName].forms[fTitle]) {
            inspectorAggMap[inspName].forms[fTitle] = { checked: 0, defects: 0, acceptCount: 0 };
          }
          inspectorAggMap[inspName].forms[fTitle].checked += item.totalChecked || 0;
          inspectorAggMap[inspName].forms[fTitle].defects += item.defectCount || 0;
          inspectorAggMap[inspName].forms[fTitle].acceptCount += Math.max(0, (item.totalChecked || 0) - (item.defectCount || 0));
        }
      });

      // Reconcile inspector defect counts with extracted defect units from answers / biwReview
      Object.keys(inspectorAggMap).forEach(inspName => {
        const insp = inspectorAggMap[inspName];
        const extractedDefects = inspectorDefectUnitCount[inspName]
          ?? (inspectorDefectMap[inspName] ? Object.values(inspectorDefectMap[inspName]).reduce((a, b) => a + b, 0) : 0);
        if (extractedDefects > 0 && (insp.defectCount === 0 || extractedDefects > insp.defectCount)) {
          insp.defectCount = Math.min(insp.totalChecked, extractedDefects);
          insp.rework1Count = Math.max(insp.rework1Count, insp.defectCount);
        }
      });
    }

    const inspectorList = Object.values(inspectorAggMap).map(insp => {
      const tChecked = insp.totalChecked;
      const dCount = insp.defectCount;
      const aCount = Math.max(0, tChecked - dCount);
      const acceptRate = tChecked > 0 ? Math.round((aCount / tChecked) * 100) : 0;
      const defectRate = Math.max(0, 100 - acceptRate);

      let performanceStatus = 'Partially met performer';
      let tier = 'partially-met';
      let arrow = 'down';

      if (acceptRate >= 90) {
        performanceStatus = 'Exemplary performer';
        tier = 'exemplary';
        arrow = 'up';
        exemplaryCount++;
      } else if (acceptRate >= 80) {
        performanceStatus = 'Exceeded Performance';
        tier = 'exceeded';
        arrow = 'up-right';
        exceededCount++;
      } else if (acceptRate >= 70) {
        performanceStatus = 'Met expectation';
        tier = 'met';
        arrow = 'right';
        metCount++;
      } else {
        partiallyMetCount++;
      }

      const biwTotal = insp.biwReviewedCount || (insp.biwAcceptCount + insp.biwDefectCount);
      const biwAcceptRate = biwTotal > 0 ? Math.round((insp.biwAcceptCount / biwTotal) * 100) : 0;
      const biwDefectRate = Math.max(0, 100 - biwAcceptRate);

      const tvsDefectTotal = (insp.tvsRejectCount || 0) + (insp.tvsReworkCount || 0);
      const tvsTotal = insp.tvsReviewedCount || (insp.tvsAcceptCount + tvsDefectTotal);
      const tvsAcceptRate = tvsTotal > 0 ? Math.round((insp.tvsAcceptCount / tvsTotal) * 100) : 0;
      const tvsDefectRate = Math.max(0, 100 - tvsAcceptRate);

      const topDefects = Object.entries(inspectorDefectMap[insp.name] || {})
        .sort((a, b) => b[1] - a[1])
        .slice(0, 5)
        .map(([name, count]) => ({ name, count }));

      return {
        name: insp.name,
        tenantName: insp.tenantName || '',
        totalChecked: tChecked,
        totalSubmitted: tChecked,
        dispatched: insp.dispatchedCount || 0,
        dispatchedCount: insp.dispatchedCount || 0,
        totalReviewed: biwTotal,
        accepted: insp.biwAcceptCount || 0,
        rejected: insp.biwRejectCount || 0,
        rework: insp.biwDefectCount || 0,
        acceptCount: aCount,
        defectCount: dCount,
        rework1Count: insp.rework1Count,
        reworkAcceptedCount: insp.reworkAcceptedCount,
        biwAcceptCount: insp.biwAcceptCount,
        biwRejectCount: insp.biwRejectCount,
        biwDefectCount: insp.biwDefectCount,
        acceptRate,
        defectRate,
        performanceStatus,
        tier,
        arrow,
        biwAcceptRate,
        biwDefectRate,
        tvsAcceptCount: insp.tvsAcceptCount || 0,
        tvsRejectCount: insp.tvsRejectCount || 0,
        tvsReworkCount: insp.tvsReworkCount || 0,
        tvsDefectCount: tvsDefectTotal,
        tvsReviewedCount: tvsTotal,
        tvsAcceptRate,
        tvsDefectRate,
        performanceScore: biwTotal > 0 ? Math.round((insp.biwAcceptCount / biwTotal) * 100) : acceptRate,
        topDefects,
        forms: insp.forms
      };
    }).sort((a, b) => b.totalChecked - a.totalChecked);

    // Daily trends array with form-wise numbers
    const dayMap = {};
    if (hasSeqParity) {
      resolvedSeqUnits.forEach(u => {
        const dt = u.effectiveTs || u.createdAt;
        if (!dt) return;
        const dObj = new Date(dt);
        if (isNaN(dObj.getTime())) return;
        const dateStr = dObj.toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' });
        if (!dateStr || dateStr === '1970-01-01') return;

        if (!dayMap[dateStr]) {
          dayMap[dateStr] = {
            date: dateStr,
            totalChecked: 0,
            defectCount: 0,
            reworkCount: 0,
            forms: {}
          };
        }
        const normSt = u._resolvedCanonicalStatus || 'Direct Ok';
        const isDefUnit = normSt === 'Rework' || normSt === 'Rejected';
        dayMap[dateStr].totalChecked += 1;
        if (isDefUnit) dayMap[dateStr].defectCount += 1;
        if (normSt === 'Rework') dayMap[dateStr].reworkCount += 1;

        const fKey = u.questionId ? u.questionId.toString() : (u.formId ? u.formId.toString() : null);
        if (fKey) {
          const fTitle = formTitleMap[fKey] || fKey;
          if (!dayMap[dateStr].forms[fTitle]) {
            dayMap[dateStr].forms[fTitle] = { checked: 0, defects: 0 };
          }
          dayMap[dateStr].forms[fTitle].checked += 1;
          if (isDefUnit) dayMap[dateStr].forms[fTitle].defects += 1;
        }
      });
    } else {
      (agg.byDay || []).forEach(d => {
        const dateStr = d._id?.date || d._id;
        if (!dateStr || dateStr === '1970-01-01') return;
        if (!dayMap[dateStr]) {
          dayMap[dateStr] = {
            date: dateStr,
            totalChecked: 0,
            defectCount: 0,
            reworkCount: 0,
            forms: {}
          };
        }
        dayMap[dateStr].totalChecked += d.totalChecked || 0;
        dayMap[dateStr].defectCount += d.defectCount || 0;
        dayMap[dateStr].reworkCount += d.reworkCount || 0;

        const fKey = d._id?.formKey;
        if (fKey) {
          const fTitle = formTitleMap[fKey] || fKey;
          if (!dayMap[dateStr].forms[fTitle]) {
            dayMap[dateStr].forms[fTitle] = { checked: 0, defects: 0 };
          }
          dayMap[dateStr].forms[fTitle].checked += d.totalChecked || 0;
          dayMap[dateStr].forms[fTitle].defects += d.defectCount || 0;
        }
      });
    }

    const dailyTrends = Object.values(dayMap)
      .sort((a, b) => a.date.localeCompare(b.date))
      .map(d => {
        const aCount = Math.max(0, d.totalChecked - d.defectCount);
        return {
          date: d.date,
          totalChecked: d.totalChecked,
          acceptCount: aCount,
          defectCount: d.defectCount,
          reworkCount: d.reworkCount,
          passRate: d.totalChecked > 0 ? Math.round((aCount / d.totalChecked) * 10000) / 100 : 0,
          forms: d.forms
        };
      });

    // Day-wise BIW & TVS reviews entered (form-wise, grouped by IST review entry date)
    const toISTDayKey = (dt) => {
      if (!dt) return null;
      const d = new Date(dt);
      if (isNaN(d.getTime())) return null;
      return d.toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' });
    };
    const isWithinReviewRange = (dt) => {
      if (!dt) return false;
      const t = new Date(dt).getTime();
      if (isNaN(t)) return false;
      if (startObj && t < startObj.getTime()) return false;
      if (endObj && t > endObj.getTime()) return false;
      return true;
    };

    const formOwnerTenantNameMap = {};
    const formCanonicalIdMap = {};
    accessibleForms.forEach((f) => {
      const fid1 = f.id ? f.id.toString() : '';
      const fid2 = f._id ? f._id.toString() : '';
      const canonicalId = fid1 || fid2;
      const tIdStr = f.tenantId?._id?.toString() || f.tenantId?.toString() || '';
      const tName = (tIdStr && tenantMap[tIdStr]) || f.tenantId?.companyName || f.tenantId?.name || 'Unknown Plant';
      if (fid1) {
        formOwnerTenantNameMap[fid1] = tName;
        formCanonicalIdMap[fid1] = canonicalId;
      }
      if (fid2) {
        formOwnerTenantNameMap[fid2] = tName;
        formCanonicalIdMap[fid2] = canonicalId;
      }
    });

    const classifyReviewOutcome = (rawVal) => {
      if (!rawVal) return null;
      const s = String(rawVal).trim().toLowerCase();
      if (s.includes('reject')) return 'rejected';
      if (s.includes('rework') || s.includes('defect')) return 'rework';
      if (s.includes('accept') || s.includes('direct ok') || s.includes('ok') || s === 'verified') return 'accepted';
      return null;
    };

    const reviewDayMap = new Map();
    const applyReviewerStat = (reviewersMap, reviewerName, kind, outcome, submitterName) => {
      const rKey = (reviewerName || 'Unknown Reviewer').trim() || 'Unknown Reviewer';
      if (!reviewersMap.has(rKey)) {
        reviewersMap.set(rKey, {
          reviewerName: rKey,
          biwCount: 0,
          biwAccepted: 0,
          biwRejected: 0,
          biwReworked: 0,
          tvsCount: 0,
          tvsAccepted: 0,
          tvsRejected: 0,
          tvsReworked: 0,
          submittersMap: new Map()
        });
      }
      const rb = reviewersMap.get(rKey);
      const sKey = (submitterName || 'Unknown Submitter').trim() || 'Unknown Submitter';
      if (!rb.submittersMap.has(sKey)) {
        rb.submittersMap.set(sKey, {
          submitterName: sKey,
          biwCount: 0,
          biwAccepted: 0,
          biwRejected: 0,
          biwReworked: 0,
          tvsCount: 0,
          tvsAccepted: 0,
          tvsRejected: 0,
          tvsReworked: 0
        });
      }
      const sb = rb.submittersMap.get(sKey);

      if (kind === 'biw') {
        rb.biwCount += 1;
        sb.biwCount += 1;
        if (outcome === 'accepted') {
          rb.biwAccepted += 1;
          sb.biwAccepted += 1;
        } else if (outcome === 'rejected') {
          rb.biwRejected += 1;
          sb.biwRejected += 1;
        } else if (outcome === 'rework') {
          rb.biwReworked += 1;
          sb.biwReworked += 1;
        }
      } else {
        rb.tvsCount += 1;
        sb.tvsCount += 1;
        if (outcome === 'accepted') {
          rb.tvsAccepted += 1;
          sb.tvsAccepted += 1;
        } else if (outcome === 'rejected') {
          rb.tvsRejected += 1;
          sb.tvsRejected += 1;
        } else if (outcome === 'rework') {
          rb.tvsReworked += 1;
          sb.tvsReworked += 1;
        }
      }
    };

    const recordReviewEntry = (dayKey, formKey, formTitle, kind, outcome, reviewerName, submitterName) => {
      if (!dayKey) return;
      if (!reviewDayMap.has(dayKey)) {
        reviewDayMap.set(dayKey, {
          date: dayKey,
          biwTotal: 0,
          biwAccepted: 0,
          biwRejected: 0,
          biwReworked: 0,
          tvsTotal: 0,
          tvsAccepted: 0,
          tvsRejected: 0,
          tvsReworked: 0,
          formsMap: new Map(),
          tenantsMap: new Map()
        });
      }
      const dayBucket = reviewDayMap.get(dayKey);
      const canonicalFormId = formCanonicalIdMap[formKey] || formKey || '';
      const ownerTenantName = formOwnerTenantNameMap[formKey] || 'Unknown Plant';
      const fMapKey = canonicalFormId || formTitle;

      if (!dayBucket.formsMap.has(fMapKey)) {
        dayBucket.formsMap.set(fMapKey, {
          formId: canonicalFormId,
          formTitle,
          tenantName: ownerTenantName,
          biwCount: 0,
          biwAccepted: 0,
          biwRejected: 0,
          biwReworked: 0,
          tvsCount: 0,
          tvsAccepted: 0,
          tvsRejected: 0,
          tvsReworked: 0,
          reviewersMap: new Map()
        });
      }
      const fBucket = dayBucket.formsMap.get(fMapKey);

      if (!dayBucket.tenantsMap.has(ownerTenantName)) {
        dayBucket.tenantsMap.set(ownerTenantName, {
          tenantName: ownerTenantName,
          biwCount: 0,
          biwAccepted: 0,
          biwRejected: 0,
          biwReworked: 0,
          tvsCount: 0,
          tvsAccepted: 0,
          tvsRejected: 0,
          tvsReworked: 0,
          reviewersMap: new Map()
        });
      }
      const tBucket = dayBucket.tenantsMap.get(ownerTenantName);

      applyReviewerStat(fBucket.reviewersMap, reviewerName, kind, outcome, submitterName);
      applyReviewerStat(tBucket.reviewersMap, reviewerName, kind, outcome, submitterName);

      if (kind === 'biw') {
        dayBucket.biwTotal += 1;
        fBucket.biwCount += 1;
        tBucket.biwCount += 1;
        if (outcome === 'accepted') {
          dayBucket.biwAccepted += 1;
          fBucket.biwAccepted += 1;
          tBucket.biwAccepted += 1;
        } else if (outcome === 'rejected') {
          dayBucket.biwRejected += 1;
          fBucket.biwRejected += 1;
          tBucket.biwRejected += 1;
        } else if (outcome === 'rework') {
          dayBucket.biwReworked += 1;
          fBucket.biwReworked += 1;
          tBucket.biwReworked += 1;
        }
      } else {
        dayBucket.tvsTotal += 1;
        fBucket.tvsCount += 1;
        tBucket.tvsCount += 1;
        if (outcome === 'accepted') {
          dayBucket.tvsAccepted += 1;
          fBucket.tvsAccepted += 1;
          tBucket.tvsAccepted += 1;
        } else if (outcome === 'rejected') {
          dayBucket.tvsRejected += 1;
          fBucket.tvsRejected += 1;
          tBucket.tvsRejected += 1;
        } else if (outcome === 'rework') {
          dayBucket.tvsReworked += 1;
          fBucket.tvsReworked += 1;
          tBucket.tvsReworked += 1;
        }
      }
    };

    const tenantReviewerIds = new Set();
    const tenantReviewerNames = new Set();
    const userIdToDisplayName = new Map();
    const scopeToTenant = scopeToTenantPre;
    if (scopeToTenant) {
      tenantUsersList.forEach((tu) => {
        const dispName = `${tu.firstName || ''} ${tu.lastName || ''}`.trim() || tu.username || tu.email || 'Reviewer';
        if (tu._id) {
          tenantReviewerIds.add(tu._id.toString());
          userIdToDisplayName.set(tu._id.toString(), dispName);
        }
        [tu.email, tu.username, `${tu.firstName || ''} ${tu.lastName || ''}`.trim()]
          .filter(Boolean)
          .forEach((v) => tenantReviewerNames.add(String(v).trim().toLowerCase()));
      });
      if (req.user?._id) {
        tenantReviewerIds.add(req.user._id.toString());
        const selfName = `${req.user?.firstName || ''} ${req.user?.lastName || ''}`.trim() || req.user?.username || req.user?.email || 'Reviewer';
        userIdToDisplayName.set(req.user._id.toString(), selfName);
      }
      [req.user?.email, req.user?.username, `${req.user?.firstName || ''} ${req.user?.lastName || ''}`.trim()]
        .filter(Boolean)
        .forEach((v) => tenantReviewerNames.add(String(v).trim().toLowerCase()));
    }

    const isEnteredByLoggedTenant = (revObj) => {
      if (!revObj) return false;
      if (!scopeToTenant) return true;
      const revId = revObj.reviewedBy?.toString() || revObj.reviewerId?.toString() || '';
      if (revId && tenantReviewerIds.has(revId)) return true;
      const revNames = [revObj.reviewedByName, revObj.reviewerName, revObj.reviewerEmail]
        .filter(Boolean)
        .map((v) => String(v).trim().toLowerCase());
      return revNames.some((n) => tenantReviewerNames.has(n));
    };

    const resolveRevName = (revObj) => {
      if (!revObj) return 'Unknown Reviewer';
      const idStr = revObj.reviewedBy?.toString() || revObj.reviewerId?.toString() || '';
      return revObj.reviewedByName || revObj.reviewerName || (idStr && userIdToDisplayName.get(idStr)) || revObj.reviewerEmail || 'Unknown Reviewer';
    };

    const tvsCountedResponseIds = new Set();
    reviewedResponses.forEach((r) => {
      const fKey = r.questionId?.toString() || r.formId?.toString() || '';
      const fTitle = formTitleMap[r.questionId?.toString()] || formTitleMap[r.formId?.toString()] || 'Unknown Form';
      const subName = (r.submittedBy || 'Unknown Submitter').trim();
      if (r.biwReview?.status) {
        const biwDate = r.biwReview.reviewedAt || r.updatedAt || r.createdAt;
        if (isWithinReviewRange(biwDate)) {
          recordReviewEntry(toISTDayKey(biwDate), fKey, fTitle, 'biw', classifyReviewOutcome(r.biwReview.status), resolveRevName(r.biwReview), subName);
        }
      }
      const tvsObj = (r.tvsReview?.reviewOption || r.tvsReview?.status) ? r.tvsReview : r.review;
      if (r.isDispatched && (tvsObj?.reviewOption || tvsObj?.status)) {
        const tvsDate = tvsObj.reviewedAt || r.updatedAt || r.createdAt;
        if (isWithinReviewRange(tvsDate)) {
          recordReviewEntry(toISTDayKey(tvsDate), fKey, fTitle, 'tvs', classifyReviewOutcome(tvsObj.reviewOption || tvsObj.status), resolveRevName(tvsObj), subName);
          if (r._id) tvsCountedResponseIds.add(r._id.toString());
        }
      }
    });

    // Also include TVS reviews stored only in the separate Review collection for this logged-in tenant's users
    try {
      const collReviewQuery = {
        ...(scopeToTenant
          ? {
              reviewerId: {
                $in: Array.from(tenantReviewerIds)
                  .filter((id) => mongoose.Types.ObjectId.isValid(id))
                  .map((id) => new mongoose.Types.ObjectId(id))
              }
            }
          : {}),
        ...(startObj || endObj ? { createdAt: { ...(startObj ? { $gte: startObj } : {}), ...(endObj ? { $lte: endObj } : {}) } } : {})
      };
      const tenantCollReviews = await Review.find(collReviewQuery)
        .select('responseId reviewOption reviewerId reviewerName reviewerEmail createdAt')
        .lean()
        .maxTimeMS(5000);

      const missingRespIds = tenantCollReviews
        .map((rv) => rv.responseId?.toString())
        .filter((id) => id && !tvsCountedResponseIds.has(id));

      if (missingRespIds.length > 0) {
        const respMetaList = await Response.find({
          ...responseFilter,
          _id: { $in: missingRespIds.filter((id) => mongoose.Types.ObjectId.isValid(id)) },
          isDispatched: true
        })
          .select('_id questionId formId submittedBy')
          .lean()
          .maxTimeMS(5000);
        const respFormMetaMap = new Map();
        respMetaList.forEach((rm) => {
          const fk = rm.questionId?.toString() || rm.formId?.toString() || '';
          const ft = formTitleMap[rm.questionId?.toString()] || formTitleMap[rm.formId?.toString()] || 'Unknown Form';
          const sn = (rm.submittedBy || 'Unknown Submitter').trim();
          respFormMetaMap.set(rm._id.toString(), { fKey: fk, fTitle: ft, subName: sn });
        });
        tenantCollReviews.forEach((rv) => {
          const rid = rv.responseId?.toString();
          if (!rid || tvsCountedResponseIds.has(rid)) return;
          const meta = respFormMetaMap.get(rid);
          if (!meta) return;
          if (isWithinReviewRange(rv.createdAt)) {
            recordReviewEntry(toISTDayKey(rv.createdAt), meta.fKey, meta.fTitle, 'tvs', classifyReviewOutcome(rv.reviewOption), resolveRevName(rv), meta.subName);
            tvsCountedResponseIds.add(rid);
          }
        });
      }
    } catch (collErr) {
      console.warn('[Quality Summary] Could not load tenant Review collection entries:', collErr.message);
    }

    const finalizeReviewers = (item) => {
      const { reviewersMap, ...rest } = item;
      return {
        ...rest,
        reviewers: Array.from(reviewersMap.values())
          .map((rv) => {
            const { submittersMap, ...rvRest } = rv;
            return {
              ...rvRest,
              submitters: Array.from(submittersMap.values()).sort(
                (a, b) => (b.biwCount + b.tvsCount) - (a.biwCount + a.tvsCount)
              )
            };
          })
          .sort((a, b) => (b.biwCount + b.tvsCount) - (a.biwCount + a.tvsCount))
      };
    };

    const dailyReviewEntries = Array.from(reviewDayMap.values())
      .sort((a, b) => b.date.localeCompare(a.date))
      .map((d) => ({
        date: d.date,
        biwTotal: d.biwTotal,
        biwAccepted: d.biwAccepted,
        biwRejected: d.biwRejected,
        biwReworked: d.biwReworked,
        tvsTotal: d.tvsTotal,
        tvsAccepted: d.tvsAccepted,
        tvsRejected: d.tvsRejected,
        tvsReworked: d.tvsReworked,
        forms: Array.from(d.formsMap.values())
          .map(finalizeReviewers)
          .sort((a, b) => (b.biwCount + b.tvsCount) - (a.biwCount + a.tvsCount)),
        tenants: Array.from(d.tenantsMap.values())
          .map(finalizeReviewers)
          .sort((a, b) => (b.biwCount + b.tvsCount) - (a.biwCount + a.tvsCount))
      }));

    const KNOWN_STATIC_TAGS = new Set(['TVS', 'SAFTY', 'SAIFY', 'SRIDEVI', 'EXCEL IMPORT', 'N/A', '-', 'DEFAULT', 'UNKNOWN', 'NONE']);

    const extractUniqueChassis = (r) => {
      const fId = (r.formId || r.questionId)?.toString();
      const chassisMeta = (fId && formChassisQuestionMap[fId]) || {};
      const targetQId = chassisMeta.primaryChassisQId;
      const ans = r.answers || {};

      // 1. Check designated chassis/identification question if present
      if (targetQId && ans[targetQId] !== undefined && ans[targetQId] !== null) {
        const val = ans[targetQId];
        if (typeof val === 'string' && val.trim()) return val.trim();
        if (typeof val === 'number') return String(val);
        if (typeof val === 'object') {
          const v = val.chassisNumber || val.value || val.id || val.v;
          if (v && typeof v !== 'object') return String(v).trim();
        }
      }

      // 2. Check any other answer key that might be an identification/chassis question
      for (const [key, val] of Object.entries(ans)) {
        if (!val) continue;
        const meta = questionMetaMap[key];
        const qTitle = (meta?.text || '').toLowerCase();
        if (
          qTitle.includes('identification') ||
          qTitle.includes('id number') ||
          qTitle.includes('id no') ||
          qTitle.includes('chassis') ||
          qTitle.includes('vin') ||
          qTitle.includes('serial')
        ) {
          if (typeof val === 'string' && val.trim() && val !== 'Accepted' && val !== 'Rejected' && val !== 'Reworked') {
            return val.trim();
          }
          if (typeof val === 'number') return String(val);
          if (typeof val === 'object') {
            const v = val.chassisNumber || val.value || val.id;
            if (v && typeof v !== 'object' && String(v).trim()) return String(v).trim();
          }
        }
      }

      // 3. Scan for any answer that looks like a unique unit code (not a status like 'Accepted'/'Rejected'/'Direct Ok')
      for (const [key, val] of Object.entries(ans)) {
        if (key === 'chassis_number' || key === 'chassis') continue;
        if (typeof val === 'string') {
          const s = val.trim();
          const low = s.toLowerCase();
          if (
            s.length > 0 &&
            s.length < 50 &&
            !['accepted', 'rejected', 'reworked', 'pending', 'direct ok', 'rework 1', 'rework 2', 'ok', 'not ok', 'pass', 'fail', 'true', 'false', 'none', 'n/a', '-'].includes(low) &&
            !KNOWN_STATIC_TAGS.has(s.toUpperCase()) &&
            !s.startsWith('{') &&
            !s.startsWith('http')
          ) {
            return s;
          }
        } else if (typeof val === 'number') {
          return String(val);
        }
      }

      // 4. If root r.chassisNumber exists and is NOT a known static vendor tag, use it
      if (r.chassisNumber && !KNOWN_STATIC_TAGS.has(String(r.chassisNumber).toUpperCase().trim())) {
        return String(r.chassisNumber).trim();
      }

      // 5. Fallback: root r.chassisNumber
      if (r.chassisNumber && r.chassisNumber !== 'none' && r.chassisNumber !== 'N/A' && r.chassisNumber !== '-') {
        return String(r.chassisNumber);
      }

      return 'N/A';
    };

    // Recent raw responses for the Excel-like grid
    const rawResponsesList = (agg.recentResponses || []).map(r => {
      const fTitle = formTitleMap[r.questionId] || formTitleMap[r.formId] || 'Unknown Form';
      const rawSt = (r.status || '').trim();

      const respDefects = [];
      if (r.answers && typeof r.answers === 'object') {
        const aObj = r.answers instanceof Map ? Object.fromEntries(r.answers) : r.answers;
        for (const [key, val] of Object.entries(aObj)) {
          if (!val || key === 'chassis_number' || key === 'chassis') continue;
          let isDef = false;
          if (typeof val === 'object' && val.status) {
            const st = String(val.status).trim().toLowerCase();
            if (['rework', 'reworked', 'defect', 'rejected', 'no', 'not ok'].includes(st)) isDef = true;
          } else if (typeof val === 'string') {
            const vLow = val.trim().toLowerCase();
            if (['rework', 'reworked', 'defect', 'rejected', 'no', 'not ok'].includes(vLow)) isDef = true;
          }
          if (isDef) {
            const qTitle = questionTitleMap[key] || key;
            respDefects.push(qTitle);
          }
        }
      }

      let dynamicStatus = rawSt;
      if (!dynamicStatus || dynamicStatus === 'pending') {
        dynamicStatus = respDefects.length > 0 ? 'Rework 1' : 'Direct Ok';
      } else if (dynamicStatus !== 'Accepted' && dynamicStatus !== 'Direct Ok' && dynamicStatus !== 'Rework Accepted') {
        dynamicStatus = dynamicStatus.startsWith('Rework') || dynamicStatus === 'Rejected' ? dynamicStatus : (respDefects.length > 0 ? 'Rework 1' : 'Direct Ok');
      }

      const uniqueChassis = extractUniqueChassis(r);
      const rootChassis = r.chassisNumber && r.chassisNumber !== 'none' && r.chassisNumber !== 'N/A' && r.chassisNumber !== '-' ? String(r.chassisNumber).trim() : '';
      const chassisVin = (rootChassis && rootChassis.toLowerCase() !== uniqueChassis.toLowerCase()) ? rootChassis : '-';

      const rawDate = r.effectiveTs ? new Date(r.effectiveTs) : (r.createdAt ? new Date(r.createdAt) : new Date());
      const safeDate = rawDate.getTime() > Date.now() ? (r.submissionMetadata?.submittedAt ? new Date(r.submissionMetadata.submittedAt) : new Date()) : rawDate;
      const dateIso = !isNaN(safeDate.getTime()) ? safeDate.toISOString() : new Date().toISOString();

      return {
        id: r._id.toString(),
        chassisNumber: uniqueChassis,
        chassisVin: chassisVin,
        partDescription: chassisVin !== '-' ? chassisVin : '-',
        submittedBy: (r.submittedBy || 'Unknown Submitter').trim(),
        date: dateIso,
        createdAt: dateIso,
        status: dynamicStatus,
        biwReviewStatus: r.biwReview?.status || (dynamicStatus === 'Direct Ok' || dynamicStatus === 'Accepted' ? 'Accepted' : 'Pending'),
        formId: (r.formId || r.questionId)?.toString() || '',
        formTitle: fTitle,
        isDispatched: Boolean(r.isDispatched),
        answers: r.answers || {},
        defects: respDefects
      };
    });

    const payload = {
      success: true,
      data: {
        summary: {
          totalChecked,
          masterTotalChecked: accessibleForms.reduce((sum, f) => {
            const idStr = f.id ? f.id.toString() : '';
            const mongoIdStr = f._id ? f._id.toString() : '';
            return sum + (masterFormCounts[idStr] || 0) + (masterFormCounts[mongoIdStr] || 0);
          }, 0),
          totalAccepted,
          totalDefects,
          totalRework1,
          reworkAcceptedCount,
          rejectedCount,
          directOkCount,
          totalDispatched,
          pendingDispatch,
          totalBiwReviewed,
          pendingBiw,
          tvsReviewedCount: summary.tvsReviewedCount || 0,
          tvsAcceptCount: summary.tvsAcceptCount || 0,
          tvsRejectCount: summary.tvsRejectCount || 0,
          tvsReworkCount: summary.tvsReworkCount || 0,
          pendingTvsReview: summary.pendingTvsReview !== undefined ? summary.pendingTvsReview : Math.max(0, totalDispatched - (summary.tvsReviewedCount || 0)),
          overallAcceptRate,
          overallDefectRate,
          totalInspectors: inspectorList.length,
          exemplaryCount,
          exceededCount,
          metCount,
          partiallyMetCount
        },
        formsSummary,
        formOptions,
        inspectors: inspectorList,
        defectBreakdown,
        biwDefectBreakdown,
        tvsDefectBreakdown,
        dailyTrends,
        dailyReviewEntries,
        rawResponses: rawResponsesList // Include raw forms data for the Excel-like grid
      }
    };

    // Cache for 5 minutes (300s)
    appCache.set(cacheKey, payload, 300);
    console.log(`[Quality Summary] Computed in ${Date.now() - startTimer}ms for ${totalChecked} responses, cached as ${cacheKey}`);
    return payload;
    });

    res.json(payload);

  } catch (error) {
    console.error('getQualitySummary error:', error);
    res.status(500).json({ success: false, message: 'Internal server error calculating quality summary' });
  }
};

/**
 * Inspector Activity History: Tenant-wise breakdown of who logged in, what was done, and chronological activity
 * Defaulted to the last 3 days
 */
export const getInspectorActivityHistory = async (req, res) => {
  try {
    const { days = 3, startDate, endDate, tenantId: queryTenantId } = req.query;
    const { role, tenantId: userTenantId } = req.user;

    // 1. Calculate date boundaries
    let start, end;
    if (startDate && endDate) {
      const sPart = typeof startDate === 'string' && startDate.includes('T') ? startDate.split('T')[0] : startDate;
      const ePart = typeof endDate === 'string' && endDate.includes('T') ? endDate.split('T')[0] : endDate;
      start = new Date(`${sPart}T00:00:00.000Z`);
      end = new Date(`${ePart}T23:59:59.999Z`);
    } else {
      const numDays = Math.max(1, Math.min(30, parseInt(days, 10) || 3));
      end = new Date();
      start = new Date();
      start.setDate(start.getDate() - (numDays - 1));
      start.setHours(0, 0, 0, 0);
    }

    // 2. Tenant filtering: superadmins see all (or filtered by queryTenantId); admins see their own tenant
    let targetTenantIds = null;
    if (role === 'superadmin') {
      if (queryTenantId && queryTenantId !== 'all') targetTenantIds = [queryTenantId];
    } else if (userTenantId) {
      targetTenantIds = [userTenantId.toString()];
    }

    // 3. Concurrently fetch Logins, Responses, Forms, and Tenants in date range
    const loginQuery = { loginTime: { $gte: start, $lte: end } };
    const responseQuery = { createdAt: { $gte: start, $lte: end }, isSectionSubmit: { $ne: true } };

    if (targetTenantIds && targetTenantIds.length > 0) {
      const tObjs = targetTenantIds.filter(id => mongoose.Types.ObjectId.isValid(id)).map(id => new mongoose.Types.ObjectId(id));
      loginQuery.$or = [{ tenantId: { $in: targetTenantIds } }, { tenantId: { $in: tObjs } }];
      responseQuery.$or = [{ tenantId: { $in: targetTenantIds } }, { tenantId: { $in: tObjs } }];
    }

    const [logins, responses, forms, tenantsList, allUsers] = await Promise.all([
      LoginLog.find(loginQuery)
        .populate('userId', 'firstName lastName username email role tenantId')
        .populate('tenantId', 'name companyName slug')
        .sort({ loginTime: -1 })
        .limit(2500)
        .lean(),
      Response.find(responseQuery)
        .select('submittedBy createdBy chassisNumber questionId formId status createdAt timeTaken isDispatched tenantId biwReview review answers')
        .sort({ createdAt: -1 })
        .limit(6000)
        .lean(),
      Form.find({}).select('id _id title tenantId').lean(),
      Tenant.find({}).select('_id name companyName slug').lean(),
      User.find({}).select('_id firstName lastName username email role tenantId').lean()
    ]);

    // Fast lookup maps
    const formTitleMap = new Map();
    forms.forEach(f => {
      if (f.id) formTitleMap.set(f.id.toString(), f.title);
      if (f._id) formTitleMap.set(f._id.toString(), f.title);
    });

    const tenantInfoMap = new Map();
    tenantsList.forEach(t => {
      tenantInfoMap.set(t._id.toString(), {
        tenantId: t._id.toString(),
        name: t.companyName || t.name || 'Plant Organization',
        companyName: t.companyName || t.name || 'Plant Organization',
        slug: t.slug || ''
      });
    });

    const userMap = new Map();
    allUsers.forEach(u => {
      userMap.set(u._id.toString(), u);
      if (u.username) userMap.set(u.username.toLowerCase(), u);
      if (u.email) userMap.set(u.email.toLowerCase(), u);
      const fullName = `${u.firstName || ''} ${u.lastName || ''}`.trim().toLowerCase();
      if (fullName) userMap.set(fullName, u);
    });

    // Grouping by tenant -> by inspector
    const tenantGroups = new Map();

    const getOrCreateTenant = (tenantId, defaultName) => {
      const tKey = tenantId ? tenantId.toString() : 'unknown';
      if (!tenantGroups.has(tKey)) {
        const info = tenantInfoMap.get(tKey) || {
          tenantId: tKey,
          name: defaultName || 'Plant Organization',
          companyName: defaultName || 'Plant Organization',
          slug: ''
        };
        tenantGroups.set(tKey, {
          ...info,
          inspectorsMap: new Map(),
          totalLogins: 0,
          totalInspections: 0
        });
      }
      return tenantGroups.get(tKey);
    };

    // Process Logins
    logins.forEach(log => {
      const user = log.userId;
      if (!user) return;

      const tId = log.tenantId?._id?.toString() || user.tenantId?.toString() || 'unknown';
      const tName = log.tenantId?.companyName || log.tenantId?.name;
      const tGroup = getOrCreateTenant(tId, tName);

      tGroup.totalLogins++;

      const uId = user._id ? user._id.toString() : user.username;
      const inspectorName = `${user.firstName || ''} ${user.lastName || ''}`.trim() || user.username || 'Inspector';

      if (!tGroup.inspectorsMap.has(uId)) {
        tGroup.inspectorsMap.set(uId, {
          userId: uId,
          name: inspectorName,
          email: user.email || '',
          role: user.role || 'inspector',
          tenantId: tId,
          tenantName: tGroup.name,
          logins: [],
          actions: [],
          totalDone: 0,
          directOkCount: 0,
          reworkCount: 0,
          lastActiveTime: null
        });
      }

      const insp = tGroup.inspectorsMap.get(uId);
      insp.logins.push({
        id: log._id?.toString(),
        loginTime: log.loginTime,
        logoutTime: log.logoutTime || null,
        ipAddress: log.ipAddress || '-',
        userAgent: log.userAgent || '-',
        isActive: Boolean(!log.logoutTime && log.isActive)
      });

      if (!insp.lastActiveTime || new Date(log.loginTime) > new Date(insp.lastActiveTime)) {
        insp.lastActiveTime = log.loginTime;
      }
    });

    // Process Responses ("What done")
    responses.forEach(resp => {
      const submitterName = (resp.submittedBy || 'Unknown Submitter').trim();
      const creatorId = resp.createdBy ? resp.createdBy.toString() : null;

      // Find matched user & tenant
      let matchedUser = creatorId ? userMap.get(creatorId) : null;
      if (!matchedUser) {
        matchedUser = userMap.get(submitterName.toLowerCase());
      }

      const tId = resp.tenantId?.toString() || matchedUser?.tenantId?.toString() || 'unknown';
      const tGroup = getOrCreateTenant(tId);

      tGroup.totalInspections++;

      const uId = matchedUser?._id ? matchedUser._id.toString() : submitterName;
      if (!tGroup.inspectorsMap.has(uId)) {
        tGroup.inspectorsMap.set(uId, {
          userId: uId,
          name: submitterName,
          email: matchedUser?.email || '',
          role: matchedUser?.role || 'inspector',
          tenantId: tId,
          tenantName: tGroup.name,
          logins: [],
          actions: [],
          totalDone: 0,
          directOkCount: 0,
          reworkCount: 0,
          lastActiveTime: null
        });
      }

      const insp = tGroup.inspectorsMap.get(uId);
      insp.totalDone++;

      // Form title
      const fId = (resp.questionId || resp.formId)?.toString();
      const formTitle = (fId && formTitleMap.get(fId)) || 'Inspection Form';

      // Status calculation
      let st = resp.status || 'Direct Ok';
      if (st.toLowerCase() === 'pending' || !st) {
        st = 'Direct Ok';
      }
      if (st.toLowerCase().includes('direct ok') || st.toLowerCase() === 'accepted' || st.toLowerCase().includes('rework accept')) {
        insp.directOkCount++;
      } else if (st.toLowerCase().includes('rework') || st.toLowerCase().includes('reject')) {
        insp.reworkCount++;
      }

      insp.actions.push({
        id: resp._id?.toString(),
        type: 'inspection',
        chassisNumber: resp.chassisNumber || '-',
        formTitle,
        formId: fId || '',
        status: st,
        isDispatched: Boolean(resp.isDispatched),
        timeTaken: resp.timeTaken ? (typeof resp.timeTaken === 'number' ? `${resp.timeTaken}s` : resp.timeTaken) : '-',
        timestamp: resp.createdAt
      });

      if (!insp.lastActiveTime || new Date(resp.createdAt) > new Date(insp.lastActiveTime)) {
        insp.lastActiveTime = resp.createdAt;
      }
    });

    // Format output
    const tenantResults = Array.from(tenantGroups.values()).map(tg => {
      const inspectors = Array.from(tg.inspectorsMap.values()).map(insp => {
        // Sort actions and logins by timestamp descending
        insp.logins.sort((a, b) => new Date(b.loginTime) - new Date(a.loginTime));
        insp.actions.sort((a, b) => new Date(b.timestamp) - new Date(a.timestamp));

        // Create unified chronological timeline
        const timeline = [
          ...insp.logins.map(l => ({
            id: l.id || `login-${l.loginTime}`,
            type: 'login',
            timestamp: l.loginTime,
            loginTime: l.loginTime,
            logoutTime: l.logoutTime,
            ipAddress: l.ipAddress,
            userAgent: l.userAgent,
            isActive: l.isActive
          })),
          ...insp.actions.map(a => ({
            ...a,
            type: 'inspection'
          }))
        ].sort((a, b) => new Date(b.timestamp) - new Date(a.timestamp));

        return {
          ...insp,
          totalLogins: insp.logins.length,
          totalInspections: insp.actions.length,
          inspections: insp.actions,
          timeline
        };
      }).sort((a, b) => b.totalDone - a.totalDone || b.totalLogins - a.totalLogins);

      return {
        tenantId: tg.tenantId,
        tenantName: tg.name,
        companyName: tg.companyName,
        slug: tg.slug,
        totalInspectors: inspectors.length,
        totalLogins: tg.totalLogins,
        totalInspections: tg.totalInspections,
        inspectors
      };
    }).sort((a, b) => b.totalInspections - a.totalInspections);

    res.json({
      success: true,
      data: {
        dateRange: {
          startDate: start.toISOString().split('T')[0],
          endDate: end.toISOString().split('T')[0],
          days: parseInt(days, 10) || 3
        },
        totalTenants: tenantResults.length,
        totalInspectors: tenantResults.reduce((sum, t) => sum + t.totalInspectors, 0),
        totalLogins: tenantResults.reduce((sum, t) => sum + t.totalLogins, 0),
        totalInspections: tenantResults.reduce((sum, t) => sum + t.totalInspections, 0),
        tenants: tenantResults
      }
    });

  } catch (error) {
    console.error('getInspectorActivityHistory error:', error);
    res.status(500).json({ success: false, message: 'Internal server error calculating inspector history' });
  }
};

/**
 * GET /api/analytics/defect-tracker
 * Returns per-form defect matrix by day of month (1..31) for TVS Hosur Defect Tracker Excel.
 */
export const getDefectTracker = async (req, res) => {
  try {
    const { formIds, formId, startDate, endDate } = req.query;
    const timestampMode = normalizeTimestampMode(req.query.timestampMode);
    const rawIds = formIds || formId;
    const selectedIds = rawIds && rawIds !== 'all'
      ? String(rawIds).split(',').map(s => s.trim()).filter(Boolean)
      : [];

    const dtCacheKey = `defect_tracker_v1_${req.user?.tenantId || 'all'}_${req.user?.role || 'user'}_${selectedIds.slice().sort().join(',')}_${startDate || ''}_${endDate || ''}_${timestampMode}`;
    if (req.query.bypassCache !== 'true' && req.query.forceNetwork !== 'true') {
      const cachedTracker = appCache.get(dtCacheKey);
      if (cachedTracker) {
        return res.json(cachedTracker);
      }
    }

    const payload = await runCoalesced(`dt:${dtCacheKey}`, async () => {

    const formQuery = selectedIds.length > 0
      ? {
          $or: [
            { id: { $in: selectedIds } },
            { _id: { $in: selectedIds.filter(id => mongoose.Types.ObjectId.isValid(id)) } }
          ]
        }
      : (req.user?.tenantId && req.user?.role !== 'superadmin'
          ? {
              isDeleted: { $ne: true },
              isActive: { $ne: false },
              $or: [
                { tenantId: req.user.tenantId },
                { isGlobal: true },
                { sharedWithTenants: req.user.tenantId },
                { 'chassisTenantAssignments.assignedTenants': req.user.tenantId },
                { 'chassisTenantAssignments.assignedTenants': String(req.user.tenantId) }
              ]
            }
          : { isDeleted: { $ne: true }, isActive: { $ne: false } });

    const forms = await Form.find(formQuery)
      .select('id _id title tenantId isChildForm sections questions')
      .populate('tenantId', 'name companyName')
      .lean();

    if (!forms || forms.length === 0) {
      return { empty: true };
    }

    const allFormLookupIds = [];
    const formMap = new Map();

    for (const f of forms) {
      const fId = f.id || f._id.toString();
      allFormLookupIds.push(f.id, f._id.toString());
      const qTitleMap = {};
      const allDefectNames = [];

      const collectQuestions = (qs) => {
        if (!Array.isArray(qs)) return;
        for (const q of qs) {
          const qId = q.id || q._id?.toString();
          const title = (q.text || q.title || q.question || q.label || '').trim();
          const qType = q.type || '';
          if (qId && title) {
            qTitleMap[qId] = title;
            const low = title.toLowerCase();
            if (
              qType !== 'chassis' &&
              qType !== 'chassisWithZone' &&
              qType !== 'chassisWithoutZone' &&
              !low.includes('chassis') &&
              !low.includes('vin') &&
              !low.includes('shift') &&
              !low.includes('date') &&
              !low.includes('remark')
            ) {
              allDefectNames.push(title);
            }
          }
        }
      };

      if (Array.isArray(f.sections)) {
        f.sections.forEach(sec => collectQuestions(sec.questions));
      }
      collectQuestions(f.questions);

      const entry = {
        id: fId,
        _id: f._id.toString(),
        title: f.title || 'Unknown Form',
        tenantName: f.tenantId?.name || f.tenantId?.companyName || '',
        isChildForm: Boolean(f.isChildForm),
        qTitleMap,
        defectMatrix: new Map(),
        defectsByShiftMap: new Map(),
        dailyTotals: {}
      };
      // Seed known form defect questions so 0-count items can still appear if needed
      allDefectNames.forEach(name => {
        if (!entry.defectMatrix.has(name)) {
          entry.defectMatrix.set(name, { name, byDay: {}, total: 0 });
        }
      });

      formMap.set(f.id, entry);
      formMap.set(f._id.toString(), entry);
    }

    const respFilter = {
      isSectionSubmit: { $ne: true },
      $or: [
        { questionId: { $in: allFormLookupIds } },
        { formId: { $in: allFormLookupIds } }
      ]
    };

    const dtStart = startDate ? new Date(`${String(startDate).slice(0, 10)}T00:00:00.000Z`) : null;
    const dtEnd = endDate ? new Date(`${String(endDate).slice(0, 10)}T23:59:59.999Z`) : null;

    if (timestampMode === 'responsive') {
      const tsExpr = buildResponsiveTimestampExpr();
      const bounds = [{ $ne: [tsExpr, null] }];
      if (dtStart) bounds.push({ $gte: [tsExpr, dtStart] });
      if (dtEnd) bounds.push({ $lte: [tsExpr, dtEnd] });
      respFilter.$expr = bounds.length === 1 ? bounds[0] : { $and: bounds };
    } else if (timestampMode === 'dispatched') {
      respFilter.isDispatched = true;
      if (dtStart || dtEnd) {
        respFilter.dispatchedAt = {};
        if (dtStart) respFilter.dispatchedAt.$gte = dtStart;
        if (dtEnd) respFilter.dispatchedAt.$lte = dtEnd;
      } else {
        respFilter.dispatchedAt = { $ne: null };
      }
    } else if (dtStart || dtEnd) {
      respFilter.createdAt = {};
      if (dtStart) respFilter.createdAt.$gte = dtStart;
      if (dtEnd) respFilter.createdAt.$lte = dtEnd;
    }

    const responses = await Response.find(respFilter)
      .select('questionId formId createdAt dispatchedAt tvsReview answers status isDispatched review biwReview hasDefectInAnswers')
      .lean();

    const defectTokens = new Set(['rework', 'reworked', 'rework 1', 'rework 2', 'rework accepted', 'defect', 'rejected', 'no', 'not ok', 'fail', 'ng']);
    const isSingleDayFilter = Boolean(startDate && endDate && String(startDate).slice(0, 10) === String(endDate).slice(0, 10));
    const singleDayIso = isSingleDayFilter ? String(startDate).slice(0, 10) : '';
    const singleDayParts = singleDayIso ? singleDayIso.split('-') : [];
    const singleDayStr = singleDayParts.length === 3 ? `${singleDayParts[2]}-${singleDayParts[1]}-${singleDayParts[0]}` : '';

    const effByFormDateMap = new Map();

    const getEffectiveDocDate = (r) => {
      if (timestampMode === 'dispatched') {
        return r.dispatchedAt ? new Date(r.dispatchedAt) : (r.createdAt ? new Date(r.createdAt) : new Date());
      }
      if (timestampMode === 'responsive') {
        const times = [r.tvsReview?.reviewedAt, r.review?.reviewedAt, r.biwReview?.reviewedAt]
          .map(d => (d ? new Date(d).getTime() : NaN))
          .filter(t => !Number.isNaN(t));
        if (times.length > 0) return new Date(Math.max(...times));
      }
      return r.createdAt ? new Date(r.createdAt) : new Date();
    };

    for (const r of responses) {
      const fEntry = formMap.get(String(r.questionId)) || formMap.get(String(r.formId));
      if (!fEntry) continue;

      const dt = getEffectiveDocDate(r);
      // Convert to IST (+05:30) day-of-month & shift
      const istDate = new Date(dt.getTime() + 330 * 60 * 1000);
      const day = isSingleDayFilter && singleDayParts.length === 3 ? Number(singleDayParts[2]) : istDate.getUTCDate();
      const istHour = istDate.getUTCHours();
      const shiftLetter = (istHour >= 6 && istHour < 14) ? 'A' : (istHour >= 14 && istHour < 22) ? 'B' : 'C';
      const dateIso = isSingleDayFilter ? singleDayIso : istDate.toISOString().slice(0, 10);
      const dp = dateIso.split('-');
      const dateStr = isSingleDayFilter ? singleDayStr : `${dp[2]}-${dp[1]}-${dp[0]}`;

      const aObj = r.answers instanceof Map ? Object.fromEntries(r.answers) : (r.answers || {});
      // Extract a fallback photo URL/base64 from the response answers in case the defect answer itself doesn't carry one
      const extractPhotoFromVal = (v) => {
        if (!v) return null;
        if (typeof v === 'string') {
          if (
            v.startsWith('data:image/') ||
            /^https?:\/\/.+/i.test(v) ||
            v.includes('/uploads/')
          ) {
            return v;
          }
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
      let responseFallbackPhoto = null;
      for (const [, v] of Object.entries(aObj)) {
        const p = extractPhotoFromVal(v);
        if (p) { responseFallbackPhoto = p; break; }
      }

      let matchedAnswerDefect = false;
      const recordDefect = (defectName, photoCandidate = null) => {
        if (!fEntry.defectMatrix.has(defectName)) {
          fEntry.defectMatrix.set(defectName, { name: defectName, byDay: {}, total: 0, photoUrl: null });
        }
        const row = fEntry.defectMatrix.get(defectName);
        row.byDay[day] = (row.byDay[day] || 0) + 1;
        row.total += 1;
        if (!row.photoUrl) {
          row.photoUrl = photoCandidate || responseFallbackPhoto || null;
        }
        fEntry.dailyTotals[day] = (fEntry.dailyTotals[day] || 0) + 1;

        const shKey = `${defectName}||${shiftLetter}`;
        if (!fEntry.defectsByShiftMap.has(shKey)) {
          fEntry.defectsByShiftMap.set(shKey, { desc: defectName, shift: shiftLetter, count: 0, photoUrl: null });
        }
        const shEntry = fEntry.defectsByShiftMap.get(shKey);
        shEntry.count += 1;
        if (!shEntry.photoUrl) {
          shEntry.photoUrl = photoCandidate || responseFallbackPhoto || null;
        }
      };

      for (const [key, val] of Object.entries(aObj)) {
        if (!val || key === 'chassis_number' || key === 'chassis') continue;
        let isDef = false;
        if (typeof val === 'object' && val.status) {
          isDef = defectTokens.has(String(val.status).trim().toLowerCase());
        } else if (typeof val === 'string') {
          isDef = defectTokens.has(val.trim().toLowerCase());
        }
        if (!isDef) continue;

        matchedAnswerDefect = true;
        const defectName = fEntry.qTitleMap[key] || key;
        recordDefect(defectName, extractPhotoFromVal(val));
      }

      const revOpt = String(r.review?.reviewOption || '').trim().toLowerCase();
      const tvsRevOpt = String(
        r.tvsReview?.reviewOption ||
        r.tvsReview?.status ||
        r.review?.reviewOption ||
        r.review?.status ||
        ''
      ).trim().toLowerCase();
      const biwSt = String(r.biwReview?.status || '').trim().toLowerCase();
      const rSt = String(r.status || '').trim().toLowerCase();
      const isTvsDef = ['rework', 'reworked', 'rejected', 'defect'].includes(tvsRevOpt) || ['rework', 'rejected', 'defect'].includes(revOpt);
      const isBiwDef = ['reworked', 'rejected', 'rework'].includes(biwSt);
      const isStatusDef = ['rework', 'rework 1', 'rework 2', 'rework accepted', 'rejected', 'defect', 'fail'].includes(rSt);

      if (!matchedAnswerDefect && (isTvsDef || isBiwDef || isStatusDef)) {
        const revPhoto = extractPhotoFromVal(
          r.review?.evidenceUrl || r.review?.photoUrl || r.review?.imageUrl ||
          r.tvsReview?.evidenceUrl || r.tvsReview?.photoUrl ||
          r.biwReview?.evidenceUrl || r.biwReview?.photoUrl || r.biwReview?.imageUrl
        );
        const collectReviewFlagged = (revObj) => {
          if (!revObj) return [];
          const items = [
            ...(Array.isArray(revObj.flaggedQuestions) ? revObj.flaggedQuestions : []),
            ...(Array.isArray(revObj.questionContexts) ? revObj.questionContexts : [])
          ];
          const names = [];
          for (const it of items) {
            if (!it) continue;
            const qId = typeof it === 'object' ? (it.questionId || it.id) : String(it);
            const raw = typeof it === 'object'
              ? (it.questionText || it.title || it.text || fEntry.qTitleMap[qId] || '')
              : (fEntry.qTitleMap[qId] || '');
            const clean = String(raw || '').trim();
            if (clean && !/^(chassis(\s*number)?|vin|frame(\s*number)?|identification(\s*number)?)$/i.test(clean)) {
              names.push(clean);
            }
          }
          return names;
        };

        const flaggedNames = [...new Set([
          ...(isTvsDef ? [...collectReviewFlagged(r.review), ...collectReviewFlagged(r.tvsReview)] : []),
          ...(isBiwDef ? collectReviewFlagged(r.biwReview) : [])
        ])];

        if (flaggedNames.length > 0) {
          flaggedNames.forEach(name => recordDefect(name, revPhoto));
        } else {
          const textRemark = (revObj) => {
            const raw = String(
              revObj?.defectName || revObj?.remark || revObj?.remarks || revObj?.reason || ''
            ).trim();
            if (!raw || /^(auto-accepted|rework requested for flagged questions)/i.test(raw)) return '';
            return raw;
          };
          const reviewDefectName =
            (isTvsDef ? (textRemark(r.tvsReview) || textRemark(r.review)) : '') ||
            (isBiwDef ? textRemark(r.biwReview) : '');
          if (reviewDefectName) {
            recordDefect(reviewDefectName, revPhoto);
          }
        }
      }

      // Track dailyEfficiency using real answer-level + status-level defect detection
      if (!effByFormDateMap.has(fEntry.id)) effByFormDateMap.set(fEntry.id, new Map());
      const fEffMap = effByFormDateMap.get(fEntry.id);
      if (!fEffMap.has(dateIso)) {
        fEffMap.set(dateIso, {
          date: dateStr,
          dateIso,
          total: 0,
          dispatched: 0,
          biwDirectOk: 0,
          tvsBiwDirectOk: 0,
          tvsBiwRework: 0,
          tvsBiwRejected: 0,
          rejected: 0,
          reworkCompleted: 0,
          reworkPending: 0,
          directOk: 0
        });
      }
      const effCell = fEffMap.get(dateIso);
      effCell.total += 1;
      if (r.isDispatched === true) effCell.dispatched += 1;
      if (tvsRevOpt === 'accepted') effCell.tvsBiwDirectOk += 1;
      else if (tvsRevOpt === 'rework' || tvsRevOpt === 'reworked') effCell.tvsBiwRework += 1;
      else if (tvsRevOpt === 'rejected') effCell.tvsBiwRejected += 1;
      const isRejected = rSt === 'rejected';
      const isReworkCompleted = /rework accept|rework complete/.test(rSt);
      const isReworkOrDef = matchedAnswerDefect || r.hasDefectInAnswers === true || /rework|reject/.test(rSt);
      if (isRejected) effCell.rejected += 1;
      else if (isReworkCompleted) effCell.reworkCompleted += 1;
      else if (isReworkOrDef) effCell.reworkPending += 1;
      else effCell.directOk += 1;
    }

    const uniqueForms = Array.from(new Set(formMap.values())).map(fEntry => {
      const defects = Array.from(fEntry.defectMatrix.values())
        .sort((a, b) => b.total - a.total);
      const grandTotal = defects.reduce((sum, d) => sum + d.total, 0);
      const topDefects = defects
        .filter(d => d.total > 0)
        .slice(0, 10)
        .map(d => ({ name: d.name, qty: d.total, photoUrl: d.photoUrl || null }));
      const defectsByShift = Array.from(fEntry.defectsByShiftMap.values())
        .sort((a, b) => b.count - a.count);
      return {
        id: fEntry.id,
        _id: fEntry._id,
        title: fEntry.title,
        tenantName: fEntry.tenantName || '',
        isChildForm: Boolean(fEntry.isChildForm),
        defects,
        defectsByShift,
        dailyTotals: fEntry.dailyTotals,
        grandTotal,
        topDefects
      };
    });

    // Keep effMatch for dailyInspDocs below; dailyEfficiency is already computed from all responses above
    const effMatch = {
      isSectionSubmit: { $ne: true },
      $or: [
        { questionId: { $in: allFormLookupIds } },
        { formId: { $in: allFormLookupIds } }
      ]
    };
    if (startDate || endDate) {
      effMatch.createdAt = respFilter.createdAt;
    }

    const biwDateFilter = {};
    if (startDate) biwDateFilter.$gte = new Date(`${String(startDate).slice(0, 10)}T00:00:00.000Z`);
    if (endDate) biwDateFilter.$lte = new Date(`${String(endDate).slice(0, 10)}T23:59:59.999Z`);

    const biwAcceptDocs = await Response.aggregate([
      {
        $match: {
          isSectionSubmit: { $ne: true },
          $or: [
            { questionId: { $in: allFormLookupIds } },
            { formId: { $in: allFormLookupIds } }
          ],
          'biwReview.status': { $regex: /^accepted$/i }
        }
      },
      {
        $addFields: {
          effectiveBiwDate: { $ifNull: ['$biwReview.reviewedAt', '$createdAt'] }
        }
      },
      ...(startDate || endDate ? [{ $match: { effectiveBiwDate: biwDateFilter } }] : []),
      {
        $project: {
          fKey: { $ifNull: ['$questionId', '$formId'] },
          dateStr: {
            $dateToString: {
              format: '%d-%m-%Y',
              date: { $add: ['$effectiveBiwDate', 330 * 60 * 1000] }
            }
          },
          dateIso: {
            $dateToString: {
              format: '%Y-%m-%d',
              date: { $add: ['$effectiveBiwDate', 330 * 60 * 1000] }
            }
          }
        }
      },
      {
        $group: {
          _id: { fKey: '$fKey', dateStr: '$dateStr', dateIso: '$dateIso' },
          biwDirectOk: { $sum: 1 }
        }
      }
    ]);

    for (const bRow of biwAcceptDocs) {
      const fEntry = formMap.get(String(bRow._id.fKey));
      if (!fEntry) continue;
      if (!effByFormDateMap.has(fEntry.id)) effByFormDateMap.set(fEntry.id, new Map());
      const fDateMap = effByFormDateMap.get(fEntry.id);
      const bDateIso = isSingleDayFilter ? singleDayIso : bRow._id.dateIso;
      const bDateStr = isSingleDayFilter ? singleDayStr : bRow._id.dateStr;
      if (!fDateMap.has(bDateIso)) {
        fDateMap.set(bDateIso, {
          date: bDateStr,
          dateIso: bDateIso,
          total: 0,
          dispatched: 0,
          biwDirectOk: bRow.biwDirectOk || 0,
          tvsBiwDirectOk: 0,
          tvsBiwRework: 0,
          tvsBiwRejected: 0,
          rejected: 0,
          reworkCompleted: 0,
          reworkPending: 0,
          directOk: 0
        });
      } else {
        fDateMap.get(bDateIso).biwDirectOk += (bRow.biwDirectOk || 0);
      }
    }

    const effByFormId = new Map();
    for (const [fid, fDateMap] of effByFormDateMap.entries()) {
      const arr = Array.from(fDateMap.values())
        .sort((a, b) => a.dateIso.localeCompare(b.dateIso))
        .map(({ dateIso, ...rest }) => rest);
      effByFormId.set(fid, arr);
    }

    // Aggregate Daily Performance Tracker (Date x QC Inspector) per form
    const dailyInspDocs = await Response.aggregate([
      { $match: effMatch },
      {
        $project: {
          fKey: { $ifNull: ['$questionId', '$formId'] },
          dateStr: {
            $dateToString: {
              format: '%d-%m-%Y',
              date: { $add: ['$createdAt', 330 * 60 * 1000] }
            }
          },
          inspector: { $ifNull: ['$submittedBy', 'Unknown'] },
          isDispatched: { $eq: ['$isDispatched', true] },
          isRejected: {
            $eq: [{ $toLower: { $ifNull: ['$status', ''] } }, 'rejected']
          },
          isReworkCompleted: {
            $regexMatch: { input: { $toLower: { $ifNull: ['$status', ''] } }, regex: 'rework accept|rework complete' }
          },
          isRework: {
            $or: [
              { $eq: ['$hasDefectInAnswers', true] },
              { $regexMatch: { input: { $toLower: { $ifNull: ['$status', ''] } }, regex: 'rework|reject' } }
            ]
          }
        }
      },
      {
        $group: {
          _id: { fKey: '$fKey', dateStr: '$dateStr', inspector: '$inspector' },
          total: { $sum: 1 },
          directOk: { $sum: { $cond: ['$isRework', 0, 1] } },
          reworkCompleted: { $sum: { $cond: ['$isReworkCompleted', 1, 0] } },
          reworkPending: {
            $sum: {
              $cond: [
                { $and: ['$isRework', { $not: '$isRejected' }, { $not: '$isReworkCompleted' }] },
                1,
                0
              ]
            }
          },
          rejected: { $sum: { $cond: ['$isRejected', 1, 0] } },
          dispatched: { $sum: { $cond: ['$isDispatched', 1, 0] } }
        }
      }
    ]);

    const dailyInspByFormId = new Map();
    for (const row of dailyInspDocs) {
      const fEntry = formMap.get(String(row._id.fKey));
      if (!fEntry) continue;
      if (!dailyInspByFormId.has(fEntry.id)) dailyInspByFormId.set(fEntry.id, []);
      dailyInspByFormId.get(fEntry.id).push({
        date: row._id.dateStr,
        inspector: row._id.inspector || 'Unknown',
        total: row.total,
        directOk: row.directOk,
        reworkCompleted: row.reworkCompleted || 0,
        reworkPending: row.reworkPending || 0,
        rejected: row.rejected || 0,
        dispatched: row.dispatched || 0
      });
    }

    const shiftDocs = await Response.aggregate([
      { $match: effMatch },
      {
        $project: {
          fKey: { $ifNull: ['$questionId', '$formId'] },
          istHour: { $hour: { date: { $add: ['$createdAt', 330 * 60 * 1000] } } },
          isRejected: { $eq: [{ $toLower: { $ifNull: ['$status', ''] } }, 'rejected'] },
          isRework: {
            $or: [
              { $eq: ['$hasDefectInAnswers', true] },
              { $regexMatch: { input: { $toLower: { $ifNull: ['$status', ''] } }, regex: 'rework' } }
            ]
          }
        }
      },
      {
        $project: {
          fKey: 1,
          isRejected: 1,
          isRework: 1,
          shift: {
            $cond: [
              { $and: [{ $gte: ['$istHour', 6] }, { $lt: ['$istHour', 14] }] },
              'A',
              {
                $cond: [
                  { $and: [{ $gte: ['$istHour', 14] }, { $lt: ['$istHour', 22] }] },
                  'B',
                  'C'
                ]
              }
            ]
          }
        }
      },
      {
        $group: {
          _id: { fKey: '$fKey', shift: '$shift' },
          inspected: { $sum: 1 },
          rework: { $sum: { $cond: ['$isRework', 1, 0] } },
          rejected: { $sum: { $cond: ['$isRejected', 1, 0] } }
        }
      }
    ]);

    const shiftByFormId = new Map();
    for (const row of shiftDocs) {
      const fEntry = formMap.get(String(row._id.fKey));
      if (!fEntry) continue;
      if (!shiftByFormId.has(fEntry.id)) {
        shiftByFormId.set(fEntry.id, {
          A: { inspected: 0, rework: 0, rejected: 0 },
          B: { inspected: 0, rework: 0, rejected: 0 },
          C: { inspected: 0, rework: 0, rejected: 0 }
        });
      }
      const b = shiftByFormId.get(fEntry.id)[row._id.shift];
      if (b) {
        b.inspected += row.inspected;
        b.rework += row.rework;
        b.rejected += row.rejected;
      }
    }

    uniqueForms.forEach(uf => {
      const list = effByFormId.get(uf.id) || [];
      list.sort((a, b) => {
        const [da, ma, ya] = a.date.split('-').map(Number);
        const [db, mb, yb] = b.date.split('-').map(Number);
        return new Date(ya, ma - 1, da).getTime() - new Date(yb, mb - 1, db).getTime();
      });
      uf.dailyEfficiency = list;
      const dailyInspList = dailyInspByFormId.get(uf.id) || [];
      dailyInspList.sort((a, b) => {
        const [da, ma, ya] = a.date.split('-').map(Number);
        const [db, mb, yb] = b.date.split('-').map(Number);
        const diff = new Date(yb, mb - 1, db).getTime() - new Date(ya, ma - 1, da).getTime();
        return diff !== 0 ? diff : a.inspector.localeCompare(b.inspector);
      });
      uf.dailyInspectorPerformance = dailyInspList;
      uf.shiftStats = shiftByFormId.get(uf.id) || {
        A: { inspected: 0, rework: 0, rejected: 0 },
        B: { inspected: 0, rework: 0, rejected: 0 },
        C: { inspected: 0, rework: 0, rejected: 0 }
      };
    });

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
    const getFormOrderRank = (title) => {
      const t = String(title || '').trim();
      const idx = PPT_SLIDE_ORDER.findIndex(rx => rx.test(t));
      return idx === -1 ? PPT_SLIDE_ORDER.length : idx;
    };
    uniqueForms.sort((a, b) => {
      const diff = getFormOrderRank(a.title) - getFormOrderRank(b.title);
      if (diff !== 0) return diff;
      const cmp = String(a.title || '').localeCompare(String(b.title || ''));
      return cmp !== 0 ? cmp : String(a.tenantName || '').localeCompare(String(b.tenantName || ''));
    });

    const refDate = endDate ? new Date(`${String(endDate).slice(0, 10)}T00:00:00Z`) : new Date();
    const monthLabel = refDate.toLocaleDateString('en-GB', { month: 'short', year: '2-digit' }).replace(' ', ' - ');

    const resultPayload = {
      success: true,
      data: {
        forms: uniqueForms,
        monthLabel
      }
    };
    appCache.set(dtCacheKey, resultPayload, 180);
    return resultPayload;
    });

    if (!payload || payload.empty) {
      return res.json({ success: true, data: { forms: [], monthLabel: '' } });
    }
    return res.json(payload);
  } catch (error) {
    console.error('getDefectTracker error:', error);
    res.status(500).json({ success: false, message: 'Failed to generate defect tracker data' });
  }
};

/**
 * GET /api/analytics/monthly-counts
 * Fast MongoDB aggregation returning inspection counts per YYYY-MM (IST) for a given year.
 */
export const getMonthlyCounts = async (req, res) => {
  try {
    const { formIds, formId, year } = req.query;
    const timestampMode = normalizeTimestampMode(req.query.timestampMode);
    const targetYear = String(year || new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' }).slice(0, 4)).slice(0, 4);
    const rawIds = formIds || formId;
    const selectedIds = rawIds && rawIds !== 'all'
      ? String(rawIds).split(',').map(s => s.trim()).filter(Boolean)
      : [];

    const cacheKey = `monthly_counts_v1_${req.user?.tenantId || 'all'}_${req.user?.role || 'user'}_${selectedIds.slice().sort().join(',')}_${targetYear}_${timestampMode}`;
    if (req.query.bypassCache !== 'true' && req.query.forceNetwork !== 'true') {
      const cached = appCache.get(cacheKey);
      if (cached) return res.json(cached);
    }

    const formQuery = selectedIds.length > 0
      ? {
          $or: [
            { id: { $in: selectedIds } },
            { _id: { $in: selectedIds.filter(id => mongoose.Types.ObjectId.isValid(id)) } }
          ]
        }
      : (req.user?.tenantId && req.user?.role !== 'superadmin'
          ? {
              isDeleted: { $ne: true },
              isActive: { $ne: false },
              $or: [
                { tenantId: req.user.tenantId },
                { isGlobal: true },
                { sharedWithTenants: req.user.tenantId },
                { 'chassisTenantAssignments.assignedTenants': req.user.tenantId }
              ]
            }
          : { isDeleted: { $ne: true }, isActive: { $ne: false } });

    const forms = await Form.find(formQuery).select('_id id').lean();
    if (!forms.length) {
      return res.json({ success: true, data: { year: targetYear, counts: {} } });
    }

    const allFormLookupIds = [];
    forms.forEach(f => {
      if (f.id) allFormLookupIds.push(f.id);
      if (f._id) {
        allFormLookupIds.push(f._id);
        allFormLookupIds.push(String(f._id));
      }
    });

    const safeDate = (field) => ({ $convert: { input: field, to: 'date', onError: null, onNull: null } });
    let tsExpr;
    if (timestampMode === 'dispatched') {
      tsExpr = safeDate('$dispatchedAt');
    } else if (timestampMode === 'responsive') {
      tsExpr = {
        $ifNull: [
          safeDate('$biwReview.reviewedAt'),
          { $ifNull: [safeDate('$updatedAt'), { $ifNull: [safeDate('$submittedAt'), safeDate('$createdAt')] }] }
        ]
      };
    } else {
      tsExpr = { $ifNull: [safeDate('$submittedAt'), safeDate('$createdAt')] };
    }

    const yearStartUtc = new Date(`${targetYear}-01-01T00:00:00+05:30`);
    const yearEndUtc = new Date(`${targetYear}-12-31T23:59:59.999+05:30`);

    const agg = await Response.aggregate([
      {
        $match: {
          isSectionSubmit: { $ne: true },
          $or: [
            { questionId: { $in: allFormLookupIds } },
            { formId: { $in: allFormLookupIds } }
          ]
        }
      },
      {
        $addFields: {
          _effTs: tsExpr
        }
      },
      {
        $match: {
          _effTs: { $gte: yearStartUtc, $lte: yearEndUtc }
        }
      },
      {
        $group: {
          _id: { $dateToString: { format: '%Y-%m', date: '$_effTs', timezone: '+05:30' } },
          count: { $sum: 1 }
        }
      }
    ]);

    const counts = {};
    agg.forEach(row => {
      if (row?._id) counts[row._id] = row.count;
    });

    const result = { success: true, data: { year: targetYear, counts } };
    appCache.set(cacheKey, result, 60);
    return res.json(result);
  } catch (error) {
    console.error('getMonthlyCounts error:', error);
    return res.status(500).json({ success: false, message: 'Failed to fetch monthly counts' });
  }
};