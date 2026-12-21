import mongoose from 'mongoose';

const autoSendHistorySchema = new mongoose.Schema({
  formId: {
    type: String,
    required: true,
    index: true
  },
  formTitle: {
    type: String,
    default: ''
  },
  tenantId: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'Tenant',
    required: true
  },
  type: {
    type: String,
    enum: ['email', 'email_cc', 'whatsapp'],
    required: true
  },
  recipient: {
    type: String,
    required: true
  },
  reportWindow: {
    type: String,
    default: ''
  },
  dataRangeLabel: {
    type: String,
    default: ''
  },
  status: {
    type: String,
    enum: ['queued', 'sending', 'success', 'failed'],
    required: true
  },
  errorMessage: {
    type: String,
    default: ''
  },
  details: {
    includePdf: Boolean,
    includeLink: Boolean,
    error: String
  },
  sentAt: {
    type: Date,
    default: Date.now
  }
}, {
  timestamps: true
});

autoSendHistorySchema.index({ formId: 1, sentAt: -1 });

export default mongoose.model('AutoSendHistory', autoSendHistorySchema);
