import Form from '../models/Form.js';
import AutoSendHistory from '../models/AutoSendHistory.js';
import mongoose from 'mongoose';
import { processAutoSend, computeNextISTRun } from '../services/autoSendService.js';

export const updateAutoSendConfig = async (req, res) => {
  try {
    const { id } = req.params;
    const { autoSendConfig } = req.body;

    const searchConds = [{ id: id }];
    if (mongoose.Types.ObjectId.isValid(id)) searchConds.push({ _id: id });
    const form = await Form.findOne({ $or: searchConds });
    if (!form) {
      return res.status(404).json({
        success: false,
        message: 'Form not found'
      });
    }

    const scheduleTime = autoSendConfig.scheduleTime || form.autoSendConfig?.scheduleTime || '09:00';
    const frequency = autoSendConfig.frequency || form.autoSendConfig?.frequency || 'daily';
    const dateWindow = autoSendConfig.dateWindow || autoSendConfig.reportWindow || form.autoSendConfig?.dateWindow || 'yesterday';
    const customStartDate = autoSendConfig.customStartDate !== undefined
      ? String(autoSendConfig.customStartDate || '')
      : (form.autoSendConfig?.customStartDate || '');
    const customEndDate = autoSendConfig.customEndDate !== undefined
      ? String(autoSendConfig.customEndDate || '')
      : (form.autoSendConfig?.customEndDate || '');
    const timestampMode = autoSendConfig.timestampMode || form.autoSendConfig?.timestampMode || 'standard';
    const sendImmediately = autoSendConfig.sendImmediately === true;

    form.autoSendConfig = {
      ...form.autoSendConfig,
      ...autoSendConfig,
      scheduleTime,
      frequency,
      dateWindow,
      reportWindow: dateWindow,
      customStartDate,
      customEndDate,
      timestampMode,
      nextScheduledTime: autoSendConfig.enabled ? computeNextISTRun(scheduleTime, new Date(), frequency) : null
    };

    await form.save();

    if (sendImmediately && autoSendConfig.enabled) {
      console.log(`[AUTOSEND] Immediate send requested for form ${id}`);
      processAutoSend(form).catch(err => console.error('[AUTOSEND] Immediate send failed:', err));
    }

    res.status(200).json({
      success: true,
      message: autoSendConfig.enabled
        ? `Auto-Mail scheduled (${frequency}) at ${scheduleTime} IST`
        : 'Auto-Mail schedule paused',
      data: form.autoSendConfig
    });
  } catch (error) {
    console.error('Update AutoSend config error:', error);
    res.status(500).json({
      success: false,
      message: 'Internal server error'
    });
  }
};

export const getAutoSendConfig = async (req, res) => {
  try {
    const { id } = req.params;
    const searchConds = [{ id: id }];
    if (mongoose.Types.ObjectId.isValid(id)) searchConds.push({ _id: id });
    const form = await Form.findOne({ $or: searchConds });
    if (!form) {
      return res.status(404).json({
        success: false,
        message: 'Form not found'
      });
    }

    res.status(200).json({
      success: true,
      data: form.autoSendConfig || { enabled: false, status: 'stopped' }
    });
  } catch (error) {
    console.error('Get AutoSend config error:', error);
    res.status(500).json({
      success: false,
      message: 'Internal server error'
    });
  }
};

export const getAutoSendHistory = async (req, res) => {
  try {
    const { id } = req.params;
    const { page = 1, limit = 20 } = req.query;

    const history = await AutoSendHistory.find({ formId: id })
      .sort({ sentAt: -1 })
      .skip((page - 1) * limit)
      .limit(Number(limit));

    const total = await AutoSendHistory.countDocuments({ formId: id });

    res.status(200).json({
      success: true,
      data: {
        history,
        pagination: {
          total,
          page: Number(page),
          limit: Number(limit),
          pages: Math.ceil(total / limit)
        }
      }
    });
  } catch (error) {
    console.error('Get AutoSend history error:', error);
    res.status(500).json({
      success: false,
      message: 'Internal server error'
    });
  }
};

export const deleteAutoSendConfig = async (req, res) => {
  try {
    const { id } = req.params;
    const searchConds = [{ id: id }];
    if (mongoose.Types.ObjectId.isValid(id)) searchConds.push({ _id: id });
    const form = await Form.findOne({ $or: searchConds });
    if (!form) {
      return res.status(404).json({
        success: false,
        message: 'Form not found'
      });
    }

    form.autoSendConfig = {
      enabled: false,
      status: 'stopped',
      scheduleTime: undefined,
      frequency: undefined,
      reportWindow: undefined,
      nextScheduledTime: null,
      recipients: []
    };
    await form.save();

    res.status(200).json({
      success: true,
      message: 'Auto-Mail schedule deleted',
      data: form.autoSendConfig
    });
  } catch (error) {
    console.error('Delete AutoSend config error:', error);
    res.status(500).json({
      success: false,
      message: 'Internal server error'
    });
  }
};

export const getAutoSendOverview = async (req, res) => {
  try {
    const { id } = req.params;
    const limit = Math.min(Number(req.query.limit) || 25, 100);

    // 1. Sent mails so far (for this form if id provided, plus global recent if id === 'all')
    const historyFilter = id && id !== 'all' ? { formId: id } : {};
    const rawHistory = await AutoSendHistory.find(historyFilter)
      .sort({ sentAt: -1 })
      .limit(limit)
      .lean();

    const histFormIds = [...new Set(rawHistory.map(h => String(h.formId || '')).filter(Boolean))];
    const titleLookupDocs = histFormIds.length > 0
      ? await Form.find({
          $or: [
            { id: { $in: histFormIds } },
            { _id: { $in: histFormIds.filter(x => /^[0-9a-fA-F]{24}$/.test(x)) } }
          ]
        }).select('id _id title').lean()
      : [];
    const formTitleMap = new Map();
    for (const d of titleLookupDocs) {
      if (d.id) formTitleMap.set(String(d.id), d.title);
      if (d._id) formTitleMap.set(String(d._id), d.title);
    }

    const sentHistory = rawHistory.map((h) => ({
      ...h,
      formTitle: h.formTitle || formTitleMap.get(String(h.formId || '')) || 'Report Mail',
      errorMessage: h.errorMessage || h.details?.error || ''
    }));

    // 2. Queued automations (all forms with active or scheduled autoSendConfig)
    const queuedForms = await Form.find({
      'autoSendConfig.enabled': true,
      isDeleted: { $ne: true }
    })
      .select('id title autoSendConfig')
      .sort({ 'autoSendConfig.nextScheduledTime': 1 })
      .lean();

    const queue = queuedForms.map((f) => ({
      formId: f.id || f._id?.toString(),
      formTitle: f.title || 'Untitled Form',
      enabled: Boolean(f.autoSendConfig?.enabled),
      frequency: f.autoSendConfig?.frequency || 'daily',
      scheduleTime: f.autoSendConfig?.scheduleTime || '09:00',
      reportWindow: f.autoSendConfig?.dateWindow || f.autoSendConfig?.reportWindow || 'yesterday',
      customStartDate: f.autoSendConfig?.customStartDate || '',
      customEndDate: f.autoSendConfig?.customEndDate || '',
      timestampMode: f.autoSendConfig?.timestampMode || 'standard',
      nextScheduledTime: f.autoSendConfig?.nextScheduledTime || null,
      lastSentAt: f.autoSendConfig?.lastSent || f.autoSendConfig?.lastSentAt || null,
      status: f.autoSendConfig?.status || 'active',
      recipients: Array.isArray(f.autoSendConfig?.recipients) ? f.autoSendConfig.recipients : []
    }));

    res.status(200).json({
      success: true,
      data: {
        sentHistory,
        queue
      }
    });
  } catch (error) {
    console.error('Get AutoSend overview error:', error);
    res.status(500).json({
      success: false,
      message: 'Internal server error'
    });
  }
};

export const runAutoSendNow = async (req, res) => {
  try {
    const { id } = req.params;
    const searchConds = [{ id: id }];
    if (mongoose.Types.ObjectId.isValid(id)) searchConds.push({ _id: id });
    const form = await Form.findOne({ $or: searchConds });
    if (!form) {
      return res.status(404).json({ success: false, message: 'Form not found' });
    }
    const recipients = form.autoSendConfig?.recipients || [];
    if (!recipients.some(r => r.type === 'email' && r.value)) {
      return res.status(400).json({
        success: false,
        message: 'Save at least one Primary Email (To) recipient before running Auto-Mail.'
      });
    }

    const summary = await processAutoSend(form, { isManualRun: true });
    res.status(200).json({
      success: summary.sentCount > 0,
      message: summary.failedCount === 0
        ? `Sent automated report (${summary.label}) to ${summary.sentCount} recipient(s) with ${summary.attachmentsCount} attachment(s).`
        : `Completed with ${summary.sentCount} sent, ${summary.failedCount} failed.`,
      data: {
        summary,
        autoSendConfig: form.autoSendConfig
      }
    });
  } catch (error) {
    console.error('Run AutoSend now error:', error);
    res.status(500).json({
      success: false,
      message: error.message || 'Failed to run scheduled auto-mail'
    });
  }
};
