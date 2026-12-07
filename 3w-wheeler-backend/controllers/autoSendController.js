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
    const sendImmediately = autoSendConfig.sendImmediately === true;

    form.autoSendConfig = {
      ...form.autoSendConfig,
      ...autoSendConfig,
      scheduleTime,
      frequency,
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
        ? `Auto-Mail scheduled daily at ${scheduleTime} IST`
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
    const sentHistory = await AutoSendHistory.find(historyFilter)
      .sort({ sentAt: -1 })
      .limit(limit)
      .lean();

    // 2. Queued automations (all forms with active or scheduled autoSendConfig)
    const queuedForms = await Form.find({
      'autoSendConfig.enabled': true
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
      reportWindow: f.autoSendConfig?.reportWindow || 'yesterday',
      nextScheduledTime: f.autoSendConfig?.nextScheduledTime || null,
      lastSentAt: f.autoSendConfig?.lastSentAt || null,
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
