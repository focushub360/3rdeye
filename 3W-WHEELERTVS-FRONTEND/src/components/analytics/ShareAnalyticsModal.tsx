// ShareAnalyticsModal.tsx
import React, { useState, useEffect } from 'react';
import { FOCUS_LOGO_DATA_URL, TVS_LOGO_DATA_URL } from '../../utils/pptLogos';
import {
  X,
  Mail,
  Send,
  Loader2,
  CheckCircle,
  AlertCircle,
  Download,
  FileSpreadsheet,
  Plus,
  Trash2,
  ShieldCheck,
  MessageCircle,
  Copy,
  Info,
  ChevronDown,
  ChevronUp,
  FileText,
  Layers,
  Eye,
  Clock,
  Maximize2,
  Minimize2
} from 'lucide-react';
import * as XLSX from 'xlsx-js-style';
import { apiClient } from '../../api/client';
import type { PptSlidePreview } from '../../utils/defectTrackPpt';
import {
  TIME_PERIOD_OPTIONS,
  type TimePeriodKey,
  getISTTimeWindowBounds,
  getMonthBoundsIso,
  formatWindowSummary
} from '../../utils/timeWindowHelper';

export interface ReportTemplateOption {
  id: string;
  label: string;
  description: string;
  generate: (opts?: { previewOnly?: boolean }) => Promise<{ base64: string; fileName: string; wb?: any; pptSlides?: PptSlidePreview[] }> | { base64: string; fileName: string; wb?: any; pptSlides?: PptSlidePreview[] };
}

interface ShareAnalyticsModalProps {
  isOpen: boolean;
  onClose: () => void;
  formId: string;
  formTitle: string;
  analyticsData?: any;
  responses?: any[];
  formSchema?: any;
  customExcelGenerator?: () => Promise<{ base64: string; fileName: string; wb?: any }> | { base64: string; fileName: string; wb?: any };
  reportTemplates?: ReportTemplateOption[];
  formIds?: string[];
  availableForms?: Array<{ id?: string; _id?: string; title?: string; name?: string }>;
  initialTimeRange?: 'all' | 'today' | 'yesterday' | 'last7' | 'last30' | 'single_day' | 'custom';
  initialTimeRange?: TimePeriodKey;
  initialStartDate?: string;
  initialEndDate?: string;
  onFilterChange?: (formIds: string[], timeRange: string, startDate?: string, endDate?: string) => void;
  timestampMode?: 'standard' | 'responsive' | 'dispatched';
  onTimestampModeChange?: (mode: 'standard' | 'responsive' | 'dispatched') => void;
}

export interface InviteItem {
  type: 'email' | 'email_cc' | 'whatsapp';
  email: string;
  phone?: string;
}

const PptSlidePreviewCard: React.FC<{ slide: PptSlidePreview }> = ({ slide }) => {
  if (slide.kind === 'cover') {
    return (
      <div className="w-full max-w-4xl aspect-video bg-[#004A98] rounded-lg shadow-xl relative overflow-hidden flex flex-col justify-center px-12 text-white">
        <div className="absolute top-4 left-5 bg-white rounded-md px-2 py-1 shadow-xs">
          <img src={FOCUS_LOGO_DATA_URL} alt="Focus Engineering" className="h-11 w-auto object-contain" />
        </div>
        <div className="absolute top-4 right-5 bg-white rounded-md px-2 py-1 shadow-xs">
          <img src={TVS_LOGO_DATA_URL} alt="TVS" className="h-11 w-11 object-contain" />
        </div>
        <div className="text-rose-500 text-2xl font-serif italic font-bold mb-3 text-center">Location :</div>
        {(slide.locations || []).length > 6 ? (
          <div className="grid grid-cols-2 gap-x-8 gap-y-1.5 text-sm font-serif italic font-bold pb-12">
            {(slide.locations || []).map((loc, i) => (
              <div key={i} className="truncate">➢ &nbsp; {loc}</div>
            ))}
          </div>
        ) : (
          <ul className="space-y-2 text-lg font-serif italic font-bold pl-12 pb-12">
            {(slide.locations || []).map((loc, i) => (
              <li key={i}>➢ &nbsp; {loc}</li>
            ))}
          </ul>
        )}
        <div className="absolute bottom-0 left-0 right-0 h-14 bg-white border-t-[6px] border-rose-600" />
      </div>
    );
  }

  return (
    <div className="w-full max-w-4xl aspect-video bg-white rounded-lg shadow-xl p-5 flex flex-col justify-between border border-gray-300">
      <div>
        <div className="flex items-center justify-between gap-3 pb-1.5 border-b-2 border-rose-600">
          <div className="flex items-center gap-3 min-w-0">
            <img src={TVS_LOGO_DATA_URL} alt="TVS" className="h-8 w-8 object-contain shrink-0" />
            <span className="text-sm sm:text-base font-bold text-[#0F2C67] truncate">{slide.title}</span>
          </div>
          <img src={FOCUS_LOGO_DATA_URL} alt="Focus Engineering" className="h-8 w-auto object-contain shrink-0" />
        </div>
        {slide.kind === 'defect' ? (
          <div className="mt-2 space-y-2">
            <div className="grid grid-cols-12 gap-2 items-start">
              <div className="col-span-8">
                {slide.topChartDataUrl && <img src={slide.topChartDataUrl} alt="Day wise Trend" className="w-full h-auto border border-gray-200" />}
              </div>
              <div className="col-span-4 border-l border-gray-300 pl-3 pt-1 text-xs text-gray-800 whitespace-pre-line">
                {slide.paretoNote}
              </div>
            </div>
            {slide.bottomChartDataUrl && <img src={slide.bottomChartDataUrl} alt="Top Defect Pareto" className="w-full h-44 object-contain border border-gray-200" />}
          </div>
        ) : (
          <div className="mt-2 space-y-2">
            {slide.topChartDataUrl && <img src={slide.topChartDataUrl} alt="Unit Efficiency" className="w-full h-44 object-contain" />}
            {slide.bottomChartDataUrl && <img src={slide.bottomChartDataUrl} alt="Inspectors Efficiency" className="w-full h-44 object-contain" />}
          </div>
        )}
      </div>
      <div className="pt-1 border-t border-[#0F2C67] text-[10px] text-blue-900">
        Classification: Internal
      </div>
    </div>
  );
};

/**
 * Generates the complete Responses Tab as an Excel (.xlsx) workbook in Base64 format
 */
export function generateResponsesTabExcelBase64(
  responsesList: any[],
  formObj: any,
  title: string
): string {
  try {
    const wb = XLSX.utils.book_new();

    // 1. Gather all question definitions from form schema
    const questionHeaders: string[] = [];
    const questionKeys: Array<{ id: string; text: string }> = [];

    if (formObj?.sections && Array.isArray(formObj.sections) && formObj.sections.length > 0) {
      formObj.sections.forEach((section: any) => {
        if (Array.isArray(section.questions)) {
          section.questions.forEach((q: any) => {
            const qText = q.text || q.title || `Question ${q.id}`;
            questionHeaders.push(qText);
            questionKeys.push({ id: q.id, text: qText });
          });
        }
      });
    } else if (Array.isArray(formObj?.questions)) {
      formObj.questions.forEach((q: any) => {
        const qText = q.text || q.title || `Question ${q.id}`;
        questionHeaders.push(qText);
        questionKeys.push({ id: q.id, text: qText });
      });
    } else if (Array.isArray(formObj?.followUpQuestions)) {
      formObj.followUpQuestions.forEach((q: any) => {
        const qText = q.text || q.title || `Question ${q.id}`;
        questionHeaders.push(qText);
        questionKeys.push({ id: q.id, text: qText });
      });
    }

    // 2. Base column headers matching Responses Tab grid
    const baseHeaders = [
      "Timestamp",
      "Submitted By",
      "Status",
      "Chassis Number",
      "BIW Review",
      "Reviewed By",
      "Rework Reason / Remarks",
      "Dispatched",
      "Dispatched By",
      "Dispatched At"
    ];

    const allHeaders = [...baseHeaders, ...questionHeaders];
    const sheetData: any[][] = [allHeaders];

    // Helper for chassis display
    const getChassisVal = (ans: any, resp: any) => {
      if (ans?.chassis_number) {
        if (typeof ans.chassis_number === 'object') {
          return ans.chassis_number.value || ans.chassis_number.label || ans.chassis_number.text || JSON.stringify(ans.chassis_number);
        }
        return String(ans.chassis_number);
      }
      return resp?.chassisNumber || resp?.chassis_number || "-";
    };

    // Helper for answer display
    const formatAnswer = (ans: any) => {
      if (ans === undefined || ans === null) return "-";
      if (typeof ans === "string") {
        if (ans.startsWith("data:image/") || ans.startsWith("data:application/") || ans.length > 500) {
          return "[Evidence File Attached]";
        }
        return ans;
      }
      if (typeof ans === "number" || typeof ans === "boolean") {
        return String(ans);
      }
      if (Array.isArray(ans)) {
        return ans.map(a => typeof a === "object" ? formatAnswer(a) : a).join(", ");
      }
      if (typeof ans === "object") {
        if (ans.url && typeof ans.url === 'string' && !ans.url.startsWith('data:')) {
          return ans.url;
        }
        if (ans.data || ans.base64 || (typeof ans.url === 'string' && ans.url.startsWith('data:'))) {
          return "[Photo Evidence Attached]";
        }
        if (ans.status) {
          return ans.remark ? `${ans.status} (${ans.remark})` : ans.status;
        }
        if (ans.zonesData) {
          const defects: string[] = [];
          Object.entries(ans.zonesData).forEach(([zone, zData]: [string, any]) => {
            if (zData?.categories) {
              zData.categories.forEach((cat: any) => {
                (cat.defects || []).forEach((d: any) => {
                  defects.push(`${zone} > ${cat.name}: ${d.name}${d.details?.remark ? ` (${d.details.remark})` : ''}`);
                });
              });
            }
          });
          return defects.length > 0 ? defects.join("; ") : "Inspection OK";
        }
        if (ans.value || ans.label || ans.text) {
          const val = ans.value || ans.label || ans.text;
          if (typeof val === 'string' && (val.startsWith('data:') || val.length > 500)) return "[Photo Attached]";
          return String(val);
        }
        try {
          const sanitized = { ...ans };
          if (sanitized.data) sanitized.data = "[Binary Data]";
          if (sanitized.base64) sanitized.base64 = "[Binary Data]";
          return JSON.stringify(sanitized);
        } catch {
          return String(ans);
        }
      }
      return String(ans);
    };

    // Populate rows
    responsesList.forEach((resp: any) => {
      const answers = resp.answers || {};
      const chassisNo = getChassisVal(answers, resp);

      const reviewStatus = resp.review?.status || resp.biwReview?.status || (resp.isApproved ? "Approved" : "Pending");
      const reviewer = resp.review?.reviewer || resp.review?.name || resp.biwReview?.reviewer || resp.reviewedBy || "-";
      const remarks = resp.review?.remark || resp.review?.reason || resp.reworkReason || resp.biwReview?.remark || "-";

      const rawDate = resp.createdAt || resp.timestamp || resp.fallbackTimestamp;
      const dateStr = rawDate ? new Date(rawDate).toLocaleString() : "-";

      const row: any[] = [
        dateStr,
        resp.submittedBy || resp.createdBy || resp.inspectorName || "Anonymous",
        resp.status || "Completed",
        chassisNo,
        reviewStatus,
        reviewer,
        remarks,
        resp.isDispatched ? "Yes" : "No",
        resp.dispatchedByName || resp.dispatchedBy || "-",
        resp.dispatchedAt ? new Date(resp.dispatchedAt).toLocaleString() : "-"
      ];

      // Add question columns
      questionKeys.forEach(({ id }) => {
        row.push(formatAnswer(answers[id]));
      });

      sheetData.push(row);
    });

    const ws = XLSX.utils.aoa_to_sheet(sheetData);

    // Styling
    const headerStyle = {
      fill: { fgColor: { rgb: "1E3A8A" } },
      font: { color: { rgb: "FFFFFF" }, bold: true, sz: 11 },
      alignment: { vertical: "center", horizontal: "center", wrapText: true }
    };

    // Auto column widths
    const cols = allHeaders.map((_, i) => {
      if (i === 0) return { wch: 20 }; // Timestamp
      if (i === 1) return { wch: 22 }; // Submitted By
      if (i === 2) return { wch: 18 }; // Status
      if (i === 3) return { wch: 20 }; // Chassis Number
      if (i === 4) return { wch: 16 }; // BIW Review
      if (i === 5) return { wch: 20 }; // Reviewed By
      if (i === 6) return { wch: 30 }; // Remarks
      if (i === 7) return { wch: 14 }; // Dispatched
      if (i === 8) return { wch: 20 }; // Dispatched By
      if (i === 9) return { wch: 22 }; // Dispatched At
      return { wch: 30 }; // Question columns
    });
    ws["!cols"] = cols;

    // Apply header styling to first row
    allHeaders.forEach((_, colIndex) => {
      const cellRef = XLSX.utils.encode_cell({ r: 0, c: colIndex });
      if (ws[cellRef]) {
        (ws[cellRef] as any).s = headerStyle;
      }
    });

    XLSX.utils.book_append_sheet(wb, ws, "Responses");

    // Sheet 2: Chassis & Inspection Summary
    const summaryHeaders = ["Chassis Number", "Total Inspections", "Latest Status", "BIW Review", "Reviewed By", "Dispatched"];
    const chassisMap = new Map<string, any[]>();
    responsesList.forEach(r => {
      const c = getChassisVal(r.answers || {}, r);
      if (!chassisMap.has(c)) chassisMap.set(c, []);
      chassisMap.get(c)!.push(r);
    });

    const summaryData: any[][] = [summaryHeaders];
    chassisMap.forEach((rList, cNum) => {
      const latest = rList[rList.length - 1];
      summaryData.push([
        cNum,
        rList.length,
        latest.status || "-",
        latest.review?.status || latest.biwReview?.status || "Pending",
        latest.review?.reviewer || latest.biwReview?.reviewer || "-",
        latest.isDispatched ? "Yes" : "No"
      ]);
    });

    const summaryWs = XLSX.utils.aoa_to_sheet(summaryData);
    summaryWs["!cols"] = [{ wch: 22 }, { wch: 18 }, { wch: 18 }, { wch: 18 }, { wch: 20 }, { wch: 14 }];
    summaryHeaders.forEach((_, colIndex) => {
      const cellRef = XLSX.utils.encode_cell({ r: 0, c: colIndex });
      if (summaryWs[cellRef]) {
        (summaryWs[cellRef] as any).s = headerStyle;
      }
    });

    XLSX.utils.book_append_sheet(wb, summaryWs, "Chassis Summary");

    return XLSX.write(wb, { bookType: "xlsx", type: "base64" });
  } catch (error) {
    console.error("Error generating Responses Tab Excel Base64:", error);
    return "";
  }
}

const ShareAnalyticsModal: React.FC<ShareAnalyticsModalProps> = ({
  isOpen,
  onClose,
  formId,
  formTitle,
  analyticsData,
  responses = [],
  formSchema,
  customExcelGenerator,
  reportTemplates,
  formIds,
  availableForms,
  initialTimeRange,
  initialStartDate,
  initialEndDate,
  onFilterChange,
  timestampMode,
  onTimestampModeChange
}) => {
  // State declarations
  // Dedicated recipient state: 1 Main (To) and 1 CC Sender ready for instant input
  const [invites, setInvites] = useState<InviteItem[]>([
    { type: 'email', email: '', phone: '' },
    { type: 'email_cc', email: '', phone: '' }
  ]);
  const [channels, setChannels] = useState<string[]>(['email']);
  const [customSubject, setCustomSubject] = useState('');
  const [customEmailBody, setCustomEmailBody] = useState('');
  const [isEditingEmailBody, setIsEditingEmailBody] = useState(false);
  const [customMessage, setCustomMessage] = useState('');
  const [shareMode, setShareMode] = useState<'excel' | 'all' | 'pdf' | 'link'>('excel');
  const [isSending, setIsSending] = useState(false);
  const [sendingStep, setSendingStep] = useState('');
  const [uploading, setUploading] = useState(false);
  const [showBulkUpload, setShowBulkUpload] = useState(false);
  const [uploadStats, setUploadStats] = useState<{ total: number; toCount: number; ccCount: number } | null>(null);
  const [toast, setToast] = useState<{ message: string; type: 'success' | 'error' | 'info' } | null>(null);
  const [previewLoading, setPreviewLoading] = useState(false);
  const [downloadingPreview, setDownloadingPreview] = useState(false);
  const [previewWorkbook, setPreviewWorkbook] = useState<{ wb: any; fileName: string; base64: string } | null>(null);
  const [previewPpt, setPreviewPpt] = useState<{ slides: PptSlidePreview[]; fileName: string } | null>(null);
  const [activePptSlideIdx, setActivePptSlideIdx] = useState<number>(0);
  const [activePreviewSheet, setActivePreviewSheet] = useState<string>('');
  const [selectedTemplateId, setSelectedTemplateId] = useState<string>(reportTemplates?.[0]?.id || '');
  const [selectedTemplateIds, setSelectedTemplateIds] = useState<string[]>(() => (reportTemplates || []).map(t => t.id));
  const [unifiedPreview, setUnifiedPreview] = useState<Record<string, { wb?: any; pptSlides?: PptSlidePreview[]; fileName: string; base64: string }> | null>(null);
  const [activeUnifiedTab, setActiveUnifiedTab] = useState<string>(reportTemplates?.[0]?.id || '');

  // Time-wise automated daily mail schedule (IST)
  const [autoMailEnabled, setAutoMailEnabled] = useState(false);
  const [autoMailTime, setAutoMailTime] = useState('09:00');
  const [autoMailFrequency, setAutoMailFrequency] = useState<'daily' | 'hourly' | 'weekly' | 'monthly'>('daily');
  const [autoMailWindow, setAutoMailWindow] = useState<TimePeriodKey>(initialTimeRange || 'yesterday');
  const [autoMailCustomStart, setAutoMailCustomStart] = useState<string>(initialStartDate || '');
  const [autoMailCustomEnd, setAutoMailCustomEnd] = useState<string>(initialEndDate || '');
  const [autoMailTimestampMode, setAutoMailTimestampMode] = useState<'standard' | 'responsive' | 'dispatched'>(timestampMode || 'standard');
  const [autoMailSaving, setAutoMailSaving] = useState(false);
  const [autoMailRunningNow, setAutoMailRunningNow] = useState<string | null>(null);
  const [autoMailNextRun, setAutoMailNextRun] = useState<string | null>(null);
  const [autoMailLastSent, setAutoMailLastSent] = useState<string | null>(null);
  const [autoMailHasSaved, setAutoMailHasSaved] = useState(false);
  const [showScheduleInfo, setShowScheduleInfo] = useState(false);
  const [downloadingAll, setDownloadingAll] = useState(false);

  const handleDownloadAllSelected = async () => {
    if (!reportTemplates || reportTemplates.length === 0) return;
    const toDownload = reportTemplates.filter(t => selectedTemplateIds.includes(t.id));
    if (toDownload.length === 0) return;
    setDownloadingAll(true);
    try {
      for (const tpl of toDownload) {
        try {
          const res = await tpl.generate({ previewOnly: false });
          let b64 = res?.base64 || '';
          if (!b64 && res?.wb) {
            b64 = XLSX.write(res.wb, { bookType: 'xlsx', type: 'base64' });
          }
          if (!b64) continue;
          const rawB64 = b64.includes(',') ? b64.split(',')[1] : b64;
          const byteChars = atob(rawB64);
          const byteNumbers = new Array(byteChars.length);
          for (let i = 0; i < byteChars.length; i++) {
            byteNumbers[i] = byteChars.charCodeAt(i);
          }
          const blob = new Blob([new Uint8Array(byteNumbers)], {
            type: res.fileName?.endsWith('.pptx')
              ? 'application/vnd.openxmlformats-officedocument.presentationml.presentation'
              : 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
          });
          const url = URL.createObjectURL(blob);
          const a = document.createElement('a');
          a.href = url;
          a.download = res.fileName || `${tpl.id}.xlsx`;
          document.body.appendChild(a);
          a.click();
          document.body.removeChild(a);
          setTimeout(() => URL.revokeObjectURL(url), 1000);
          await new Promise((r) => setTimeout(r, 250));
        } catch (tplErr) {
          console.error(`Download failed for ${tpl.id}:`, tplErr);
        }
      }
    } catch (err) {
      console.error('Download all failed:', err);
    } finally {
      setDownloadingAll(false);
    }
  };
  const [autoSendQueue, setAutoSendQueue] = useState<any[]>([]);
  const [autoSendLiveQueue, setAutoSendLiveQueue] = useState<any[]>([]);
  const [autoSendSentHistory, setAutoSendSentHistory] = useState<any[]>([]);
  const [loadingAutoSendOverview, setLoadingAutoSendOverview] = useState(false);
  const [autoSendActivityTab, setAutoSendActivityTab] = useState<'queue' | 'sent'>('queue');
  const [isFullscreenModal, setIsFullscreenModal] = useState(false);
  const [selectedMailInfo, setSelectedMailInfo] = useState<any | null>(null);

  const loadAutoSendOverview = async () => {
    setLoadingAutoSendOverview(true);
    try {
      const res: any = await apiClient.getAutoSendOverview('all', 50);
      const data = res?.data || res;
      if (data) {
        setAutoSendQueue(Array.isArray(data.queue) ? data.queue : []);
        setAutoSendLiveQueue(Array.isArray(data.liveQueue) ? data.liveQueue : []);
        setAutoSendSentHistory(Array.isArray(data.sentHistory) ? data.sentHistory : []);
      }
    } catch {
      // ignore
    } finally {
      setLoadingAutoSendOverview(false);
    }
  };

  useEffect(() => {
    if (!isOpen || autoSendLiveQueue.length === 0) return;
    const t = setInterval(() => {
      loadAutoSendOverview();
    }, 2500);
    return () => clearInterval(t);
  }, [isOpen, autoSendLiveQueue.length]);

  const handleDeleteAutoSchedule = async (targetFormId?: string) => {
    const idToDelete = targetFormId || formId;
    if (!idToDelete) return;
    setAutoMailSaving(true);
    try {
      await apiClient.deleteAutoSendConfig(idToDelete);
      if (!targetFormId || targetFormId === formId) {
        setAutoMailEnabled(false);
        setAutoMailNextRun(null);
        setAutoMailHasSaved(false);
        setAutoMailSavedRecipients([]);
      }
      await loadAutoSendOverview();
    } catch (err) {
      console.error('Failed to delete schedule:', err);
    } finally {
      setAutoMailSaving(false);
    }
  };
  const [autoMailSavedRecipients, setAutoMailSavedRecipients] = useState<Array<{ type: string; value: string }>>([]);

  // Merge multiple Excel templates into 1 workbook (via drag-and-drop or toggle)
  const [mergeExcelsIntoOne, setMergeExcelsIntoOne] = useState(false);
  const [draggedTplId, setDraggedTplId] = useState<string | null>(null);
  const [dragOverTplId, setDragOverTplId] = useState<string | null>(null);

  // Frequent / recent email suggestions persisted in localStorage
  const SUGGESTIONS_KEY = '3rdeye_mail_suggestions_v1';
  const [mailSuggestions, setMailSuggestions] = useState<{
    to: Array<{ email: string; count: number }>;
    cc: Array<{ email: string; count: number }>;
  }>(() => {
    try {
      const raw = localStorage.getItem('3rdeye_mail_suggestions_v1');
      if (raw) {
        const parsed = JSON.parse(raw);
        return {
          to: Array.isArray(parsed?.to) ? parsed.to : [],
          cc: Array.isArray(parsed?.cc) ? parsed.cc : []
        };
      }
    } catch { }
    return { to: [], cc: [] };
  });

  const recordFrequentEmails = (items: InviteItem[]) => {
    try {
      setMailSuggestions((prev) => {
        const nextTo = new Map(prev.to.map(x => [x.email.toLowerCase(), { ...x }]));
        const nextCc = new Map(prev.cc.map(x => [x.email.toLowerCase(), { ...x }]));
        items.forEach((it) => {
          const em = (it.email || '').trim().toLowerCase();
          if (!em || !em.includes('@')) return;
          const map = it.type === 'email_cc' ? nextCc : nextTo;
          const cur = map.get(em);
          map.set(em, { email: em, count: (cur?.count || 0) + 1 });
        });
        const updated = {
          to: Array.from(nextTo.values()).sort((a, b) => b.count - a.count).slice(0, 8),
          cc: Array.from(nextCc.values()).sort((a, b) => b.count - a.count).slice(0, 8)
        };
        try {
          localStorage.setItem(SUGGESTIONS_KEY, JSON.stringify(updated));
        } catch { }
        return updated;
      });
    } catch { }
  };

  useEffect(() => {
    if (!isOpen) return;
    loadAutoSendOverview();
    apiClient.getForms().then((res: any) => {
      const list = res?.data?.forms || res?.forms || res?.data || res || [];
      if (Array.isArray(list)) {
        setModalFormsList(
          list
            .map((f: any) => ({ id: String(f.id || f._id || ''), title: String(f.title || f.name || '') }))
            .filter((f) => f.id && f.title)
        );
      }
    }).catch(() => { });
    if (!formId) return;
    apiClient.getAutoSendConfig(formId).then((res: any) => {
      const cfg = res?.data || res;
      if (cfg) {
        const hasActiveOrSaved = Boolean(cfg.enabled || cfg.nextScheduledTime);
        setAutoMailEnabled(Boolean(cfg.enabled && cfg.status === 'active'));
        if (cfg.scheduleTime) setAutoMailTime(cfg.scheduleTime);
        if (cfg.frequency) setAutoMailFrequency(cfg.frequency);
        if (cfg.dateWindow) setAutoMailWindow(cfg.dateWindow);
        if (hasActiveOrSaved) {
          if (cfg.dateWindow) setAutoMailWindow(cfg.dateWindow);
          setAutoMailCustomStart(cfg.customStartDate || '');
          setAutoMailCustomEnd(cfg.customEndDate || '');
          if (cfg.timestampMode) setAutoMailTimestampMode(cfg.timestampMode);
        } else {
          setAutoMailWindow(initialTimeRange || 'yesterday');
          setAutoMailCustomStart(initialStartDate || '');
          setAutoMailCustomEnd(initialEndDate || '');
          setAutoMailTimestampMode(timestampMode || 'standard');
        }
        setAutoMailNextRun(cfg.nextScheduledTime || null);
        setAutoMailLastSent(cfg.lastSent || cfg.lastSentAt || null);
        setAutoMailSavedRecipients(Array.isArray(cfg.recipients) ? cfg.recipients : []);
        setAutoMailHasSaved(Boolean(cfg.enabled || cfg.nextScheduledTime || (Array.isArray(cfg.recipients) && cfg.recipients.length > 0)));
        if (cfg.customSubject && !customSubject) {
          setCustomSubject(cfg.customSubject);
        }
        if (cfg.customEmailBody && !customEmailBody) {
          setCustomEmailBody(cfg.customEmailBody);
          setIsEditingEmailBody(true);
        }
        if (cfg.customMessage && !customMessage) {
          setCustomMessage(cfg.customMessage);
        }
        if (Array.isArray(cfg.recipients) && cfg.recipients.length > 0) {
          const savedTo = cfg.recipients
            .filter((r: any) => r.type === 'email' && r.value)
            .map((r: any) => ({ type: 'email' as const, email: String(r.value) }));
          const savedCc = cfg.recipients
            .filter((r: any) => r.type === 'email_cc' && r.value)
            .map((r: any) => ({ type: 'email_cc' as const, email: String(r.value) }));
          if (savedTo.length > 0 || savedCc.length > 0) {
            setInvites([
              ...(savedTo.length > 0 ? savedTo : [{ type: 'email' as const, email: '' }]),
              ...(savedCc.length > 0 ? savedCc : [{ type: 'email_cc' as const, email: '' }])
            ]);
          }
          recordFrequentEmails([
            ...savedTo.map((s: any) => ({ type: 'email' as const, email: s.email })),
            ...savedCc.map((s: any) => ({ type: 'email_cc' as const, email: s.email }))
          ]);
        }
      }
    }).catch(() => { });
  }, [isOpen, formId]);

  const handleSaveAutoSchedule = async (enableFlag: boolean = true) => {
    if (!formId) return;
    const validRecipients = invites
      .filter(i => i.email && i.email.trim().includes('@'))
      .map(i => ({ type: i.type, value: i.email.trim() }));
    if (enableFlag && !validRecipients.some(r => r.type === 'email')) {
      showToast('Enter at least one Primary Email (To) before saving Auto-Mail schedule.', 'error');
      return;
    }
    setAutoMailSaving(true);
    try {
      const res: any = await apiClient.updateAutoSendConfig(formId, {
        enabled: enableFlag,
        status: enableFlag ? 'active' : 'paused',
        scheduleTime: autoMailTime,
        frequency: autoMailFrequency,
        dateWindow: autoMailWindow,
        customStartDate: autoMailCustomStart,
        customEndDate: autoMailCustomEnd,
        timestampMode: autoMailTimestampMode,
        includeExcel: true,
        includeLink: false,
        customSubject: customSubject.trim(),
        customEmailBody: isEditingEmailBody ? customEmailBody.trim() : '',
        customMessage: customMessage.trim(),
        formIds: filterFormIds.length > 0
          ? filterFormIds
          : (Array.isArray(formIds) && formIds.length > 1
            ? formIds
            : (availableFormsList.length > 1 ? availableFormsList.map(f => f.id).filter(Boolean) : [])),
        recipients: validRecipients
      });
      setAutoMailEnabled(enableFlag);
      setAutoMailHasSaved(true);
      setAutoMailNextRun(res?.data?.nextScheduledTime || null);
      setAutoMailSavedRecipients(validRecipients);
      recordFrequentEmails(validRecipients.map(r => ({ type: r.type, email: r.value })));
      const savedBounds = getISTTimeWindowBounds(autoMailWindow, autoMailCustomStart, autoMailCustomEnd);
      const savedFormIds = filterFormIds.length > 0
        ? filterFormIds
        : (Array.isArray(formIds) && formIds.length > 0
          ? formIds
          : availableFormsList.map(f => f.id).filter(Boolean));
      const optimisticQueueItem = {
        formId,
        formTitle: availableFormsList.find(f => f.id === formId)?.title || formTitle || 'Scheduled Report',
        enabled: enableFlag,
        frequency: autoMailFrequency,
        scheduleTime: autoMailTime,
        reportWindow: autoMailWindow,
        customStartDate: autoMailCustomStart,
        customEndDate: autoMailCustomEnd,
        timestampMode: autoMailTimestampMode,
        nextScheduledTime: res?.data?.nextScheduledTime || null,
        status: enableFlag ? 'active' : 'paused',
        formIds: savedFormIds,
        recipients: validRecipients
      };
      setAutoSendQueue(prev => {
        if (!enableFlag) return prev.filter(q => q.formId !== formId);
        const idx = prev.findIndex(q => q.formId === formId);
        if (idx >= 0) {
          const next = [...prev];
          next[idx] = { ...next[idx], ...optimisticQueueItem };
          return next;
        }
        return [optimisticQueueItem, ...prev];
      });
      loadAutoSendOverview();
      showToast(
        enableFlag
          ? `Auto-Mail scheduled (${autoMailFrequency}) at ${autoMailTime} IST • ${savedBounds.rangeLabel}`
          : 'Auto-Mail schedule paused',
        'success'
      );
    } catch (err: any) {
      showToast(err?.message || 'Failed to save Auto-Mail schedule', 'error');
    } finally {
      setAutoMailSaving(false);
    }
  };

  const handleRunAutoSendNow = async (targetFormId?: string) => {
    const idToRun = targetFormId || formId;
    if (!idToRun) return;
    setAutoMailRunningNow(idToRun);
    try {
      // If running for the active modal form, persist current form settings first so recipients & window match UI
      if (!targetFormId || targetFormId === formId) {
        const validRecipients = invites
          .filter(i => i.email && i.email.trim().includes('@'))
          .map(i => ({ type: i.type, value: i.email.trim() }));
        if (!validRecipients.some(r => r.type === 'email')) {
          showToast('Enter at least one Primary Email (To) before sending Auto-Mail.', 'error');
          setAutoMailRunningNow(null);
          return;
        }
        await apiClient.updateAutoSendConfig(idToRun, {
          enabled: autoMailEnabled || true,
          status: 'active',
          scheduleTime: autoMailTime,
          frequency: autoMailFrequency,
          dateWindow: autoMailWindow,
          customStartDate: autoMailCustomStart,
          customEndDate: autoMailCustomEnd,
          timestampMode: autoMailTimestampMode,
          includeExcel: true,
          includeLink: false,
          customSubject: customSubject.trim(),
          customEmailBody: isEditingEmailBody ? customEmailBody.trim() : '',
          customMessage: customMessage.trim(),
          formIds: filterFormIds.length > 0
            ? filterFormIds
            : (Array.isArray(formIds) && formIds.length > 1
              ? formIds
              : (availableFormsList.length > 1 ? availableFormsList.map(f => f.id).filter(Boolean) : [])),
          recipients: validRecipients
        });
      }
      const res: any = await apiClient.runAutoSendNow(idToRun);
      const cfg = res?.data?.autoSendConfig;
      if (cfg && (!targetFormId || targetFormId === formId)) {
        setAutoMailEnabled(Boolean(cfg.enabled && cfg.status === 'active'));
        setAutoMailHasSaved(true);
        setAutoMailLastSent(cfg.lastSent || new Date().toISOString());
        if (cfg.nextScheduledTime) setAutoMailNextRun(cfg.nextScheduledTime);
      }
      await loadAutoSendOverview();
      setAutoSendActivityTab('sent');
      showToast(res?.message || 'Automated report sent successfully!', res?.success === false ? 'error' : 'success');
    } catch (err: any) {
      await loadAutoSendOverview();
      showToast(err?.message || 'Failed to send scheduled mail', 'error');
    } finally {
      setAutoMailRunningNow(null);
    }
  };

  const activeTemplate = reportTemplates?.find(t => t.id === selectedTemplateId) || reportTemplates?.[0];

  // Local responses and schema fallback
  const [localResponses, setLocalResponses] = useState<any[]>(responses);
  const [filterFormIds, setFilterFormIds] = useState<string[]>([]);
  const [showFormMultiDropdown, setShowFormMultiDropdown] = useState(false);
  const [filterTimeRange, setFilterTimeRange] = useState<TimePeriodKey>('all');
  const [filterStartDate, setFilterStartDate] = useState<string>('');
  const [filterEndDate, setFilterEndDate] = useState<string>('');
  const [filterTimestampMode, setFilterTimestampMode] = useState<'standard' | 'responsive' | 'dispatched'>(timestampMode || 'standard');

  const [modalFormsList, setModalFormsList] = useState<Array<{ id: string; title: string }>>([]);
  const [heatmapCounts, setHeatmapCounts] = useState<Record<string, number>>({});
  const [monthHeatmapCounts, setMonthHeatmapCounts] = useState<Record<string, number>>({});
  const [monthHeatmapLoading, setMonthHeatmapLoading] = useState(false);
  const [combineMonthsMode, setCombineMonthsMode] = useState(false);
  const [selectedMonths, setSelectedMonths] = useState<string[]>([]);

  useEffect(() => {
    if (timestampMode) setFilterTimestampMode(timestampMode);
  }, [timestampMode]);

  useEffect(() => {
    if (!isOpen || filterTimeRange !== 'single_day') return;
    const activeDay = filterStartDate || new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' });
    const [yr, mo] = activeDay.split('-').map(Number);
    if (!yr || !mo) return;
    const daysInMonth = new Date(yr, mo, 0).getDate();
    const monthStart = `${yr}-${String(mo).padStart(2, '0')}-01`;
    const monthEnd = `${yr}-${String(mo).padStart(2, '0')}-${String(daysInMonth).padStart(2, '0')}`;

    let cancelled = false;
    apiClient.getDefectTracker({
      startDate: monthStart,
      endDate: monthEnd,
      formIds: filterFormIds.length > 0 ? filterFormIds : undefined,
      timestampMode: filterTimestampMode
    }).then((res: any) => {
      if (cancelled) return;
      const formsList = res?.data?.forms || res?.forms || [];
      const counts: Record<string, number> = {};
      formsList.forEach((f: any) => {
        (f.dailyEfficiency || []).forEach((de: any) => {
          const raw = String(de.date || '');
          const parts = raw.split('-');
          // dd-mm-yyyy -> yyyy-mm-dd
          const iso = parts.length === 3 && parts[2].length === 4
            ? `${parts[2]}-${parts[1]}-${parts[0]}`
            : raw.slice(0, 10);
          if (iso) counts[iso] = (counts[iso] || 0) + Number(de.total || 0);
        });
      });
      setHeatmapCounts(counts);
    }).catch(() => {
      if (!cancelled) setHeatmapCounts({});
    });
    return () => { cancelled = true; };
  }, [isOpen, filterTimeRange, filterStartDate?.slice(0, 7), filterFormIds.join(','), filterTimestampMode]);

  useEffect(() => {
    if (!isOpen || filterTimeRange !== 'month_wise') return;
    const mb = getMonthBoundsIso(filterStartDate);
    const yr = mb.monthIso.slice(0, 4);

    // Instant local seed from already-loaded responses so UI never flashes 0
    const localSeed: Record<string, number> = {};
    (localResponses || []).forEach((r: any) => {
      if (filterFormIds.length > 0) {
        const fid = String(r.formId || '');
        const qid = String(r.questionId || '');
        if (!filterFormIds.includes(fid) && !filterFormIds.includes(qid)) return;
      }
      const rawTs = filterTimestampMode === 'dispatched'
        ? r.dispatchedAt
        : filterTimestampMode === 'responsive'
          ? (r.biwReview?.reviewedAt || r.updatedAt || r.submittedAt || r.createdAt)
          : (r.submittedAt || r.createdAt);
      if (!rawTs) return;
      const d = new Date(rawTs);
      if (isNaN(d.getTime())) return;
      const ym = d.toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' }).slice(0, 7);
      if (ym.startsWith(`${yr}-`)) {
        localSeed[ym] = (localSeed[ym] || 0) + 1;
      }
    });
    if (Object.keys(localSeed).length > 0) {
      setMonthHeatmapCounts(prev => ({ ...prev, ...localSeed }));
    }

    let cancelled = false;
    setMonthHeatmapLoading(true);
    apiClient.getMonthlyCounts({
      year: yr,
      formIds: filterFormIds.length > 0 ? filterFormIds : undefined,
      timestampMode: filterTimestampMode
    }).then((res: any) => {
      if (cancelled) return;
      const counts = res?.data?.counts || res?.counts || {};
      setMonthHeatmapCounts(counts);
    }).catch(() => {
      if (!cancelled && Object.keys(localSeed).length === 0) setMonthHeatmapCounts({});
    }).finally(() => {
      setMonthHeatmapLoading(false);
    });
    return () => { cancelled = true; };
  }, [isOpen, filterTimeRange, filterStartDate?.slice(0, 4), filterFormIds.join(','), filterTimestampMode, localResponses.length]);

  const availableFormsList = React.useMemo(() => {
    const map = new Map<string, string>();
    (availableForms || []).forEach((f) => {
      const fid = String(f.id || f._id || '');
      const ftitle = String(f.title || f.name || '');
      if (fid && ftitle) map.set(fid, ftitle);
    });
    modalFormsList.forEach((f) => {
      if (f.id && f.title) map.set(f.id, f.title);
    });
    (localResponses || []).forEach((r: any) => {
      const fid = String(r.formId || r.questionId || '');
      const ftitle = String(r.formTitle || r.questionTitle || r.formName || r.title || '');
      if (fid && ftitle) map.set(fid, ftitle);
    });
    if (Array.isArray(analyticsData?.formBreakdown)) {
      analyticsData.formBreakdown.forEach((f: any) => {
        const fid = String(f.formId || f._id || f.id || '');
        const ftitle = String(f.formTitle || f.title || '');
        if (fid && ftitle) map.set(fid, ftitle);
      });
    }
    return Array.from(map.entries()).map(([id, title]) => ({ id, title }));
  }, [availableForms, modalFormsList, localResponses, analyticsData]);

  const filteredLocalResponses = React.useMemo(() => {
    return (localResponses || []).filter((r: any) => {
      if (filterFormIds.length > 0) {
        const fid = String(r.formId || r.questionId || '');
        if (!filterFormIds.includes(fid)) return false;
      }
      if (filterTimeRange !== 'all') {
        const bounds = getISTTimeWindowBounds(filterTimeRange, filterStartDate, filterEndDate);
        let rawDate: any = r.createdAt || r.submittedAt || r.timestamp;
        if (filterTimestampMode === 'dispatched') {
          if (!r.isDispatched || !r.dispatchedAt) return false;
          rawDate = r.dispatchedAt;
        } else if (filterTimestampMode === 'responsive') {
          const times = [r.tvsReview?.reviewedAt, r.review?.reviewedAt, r.biwReview?.reviewedAt]
            .map((dt: any) => (dt ? new Date(dt).getTime() : NaN))
            .filter((t: number) => !Number.isNaN(t));
          if (times.length === 0) return false;
          rawDate = new Date(Math.max(...times));
        }
        if (!rawDate) return false;
        const d = new Date(rawDate);
        if (Number.isNaN(d.getTime())) return false;
        const istDay = d.toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' });
        const now = new Date();
        const todayIst = now.toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' });
        if (filterTimeRange === 'today') {
          if (istDay !== todayIst) return false;
        } else if (filterTimeRange === 'yesterday') {
          const yest = new Date(now.getTime() - 86400000).toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' });
          if (istDay !== yest) return false;
        } else if (filterTimeRange === 'last7') {
          const cut = new Date(now.getTime() - 7 * 86400000).toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' });
          if (istDay < cut) return false;
        } else if (filterTimeRange === 'last30') {
          const cut = new Date(now.getTime() - 30 * 86400000).toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' });
          if (istDay < cut) return false;
        } else if (filterTimeRange === 'single_day') {
          if (filterStartDate && istDay !== filterStartDate) return false;
        } else if (filterTimeRange === 'month_wise' && selectedMonths.length > 1) {
          if (!selectedMonths.includes(istDay.slice(0, 7))) return false;
        } else if (filterTimeRange === 'custom') {
          if (filterStartDate && istDay < filterStartDate) return false;
          if (filterEndDate && istDay > filterEndDate) return false;
        }
        if (bounds.startIso && istDay < bounds.startIso) return false;
        if (bounds.endIso && istDay > bounds.endIso) return false;
      }
      return true;
    });
  }, [localResponses, filterFormIds, filterTimeRange, filterStartDate, filterEndDate, filterTimestampMode, selectedMonths]);
  const [localForm, setLocalForm] = useState<any>(formSchema);

  // Sync props or fetch if missing
  useEffect(() => {
    if (!isOpen) {
      setPreviewWorkbook(null);
      setPreviewPpt(null);
      setUnifiedPreview(null);
      setActivePptSlideIdx(0);
      setActivePreviewSheet('');
    } else if (reportTemplates && reportTemplates.length > 0) {
      setSelectedTemplateIds(prev => (prev.length > 0 ? prev : reportTemplates.map(t => t.id)));
      setActiveUnifiedTab(prev => prev || reportTemplates[0].id);
      setFilterFormIds(formIds || []);
      if (initialTimeRange) setFilterTimeRange(initialTimeRange);
      if (initialStartDate !== undefined) setFilterStartDate(initialStartDate);
      if (initialEndDate !== undefined) setFilterEndDate(initialEndDate);
      if (timestampMode) setFilterTimestampMode(timestampMode);
    } else if (isOpen) {
      setFilterFormIds(formIds || []);
      if (initialTimeRange) setFilterTimeRange(initialTimeRange);
      if (initialStartDate !== undefined) setFilterStartDate(initialStartDate);
      if (initialEndDate !== undefined) setFilterEndDate(initialEndDate);
      if (timestampMode) setFilterTimestampMode(timestampMode);
    }
  }, [isOpen, formId, formTitle]);

  useEffect(() => {
    if (customExcelGenerator) return;
    if (responses && responses.length > 0) {
      setLocalResponses(responses);
    } else if (isOpen && formId) {
      apiClient.getFormResponses(formId).then((res: any) => {
        const data = Array.isArray(res) ? res : res?.responses || res?.data || [];
        if (data.length > 0) setLocalResponses(data);
      }).catch(err => console.warn('Could not load responses for excel share:', err));
    }
  }, [isOpen, formId, responses]);

  useEffect(() => {
    if (formSchema) {
      setLocalForm(formSchema);
    } else if (isOpen && formId) {
      apiClient.getForm(formId).then((f: any) => {
        const formData = f?.data || f;
        if (formData) setLocalForm(formData);
      }).catch(err => console.warn('Could not load form schema for excel share:', err));
    }
  }, [isOpen, formId, formSchema]);

  // Show toast helper
  const showToast = (message: string, type: 'success' | 'error' | 'info' = 'success') => {
    setToast({ message, type });
    setTimeout(() => setToast(null), 3500);
  };

  // Download Sample Excel Template for bulk recipient list
  const handleDownloadSample = () => {
    const csvContent =
      "data:text/csv;charset=utf-8," +
      "Main Sender,CC Sender,Mobile\n" +
      "director@example.com,auditor@example.com,+919876543210\n" +
      "manager@example.com,quality@example.com,\n" +
      ",supervisor@example.com,+919876543211\n";

    const encodedUri = encodeURI(csvContent);
    const link = document.createElement("a");
    link.setAttribute("href", encodedUri);
    link.setAttribute("download", `Recipient_Invite_Template_${formTitle.replace(/\s+/g, '_')}.csv`);
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    showToast("Sample recipient template downloaded!", "info");
  };

  // Handle recipient file upload (optional bulk)
  const handleFileUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    try {
      setUploading(true);
      const res = await apiClient.uploadAnalyticsInvites(formId, file);
      const data = (res as any)?.data || res;

      if (data && Array.isArray(data.preview)) {
        const invitesFromFile: InviteItem[] = data.preview.map((item: any) => ({
          type: item.type === 'email_cc' ? 'email_cc' : 'email',
          email: item.email || '',
          phone: item.phone || ''
        }));

        setInvites(prev => {
          const filledPrev = prev.filter(p => p.email.trim().length > 0 || (p.phone || '').trim().length > 0);
          return [...filledPrev, ...invitesFromFile];
        });

        const toCount = data.toCount ?? invitesFromFile.filter(i => i.type !== 'email_cc').length;
        const ccCount = data.ccCount ?? invitesFromFile.filter(i => i.type === 'email_cc').length;
        setUploadStats({
          total: invitesFromFile.length,
          toCount,
          ccCount
        });

        showToast(
          `Imported ${invitesFromFile.length} recipients (${toCount} Main To, ${ccCount} CC)`,
          'success'
        );
      } else {
        showToast('No valid email rows found in the uploaded file', 'error');
      }
    } catch (error: any) {
      console.error('Upload error:', error);
      showToast(error.message || 'Failed to parse Excel file', 'error');
    } finally {
      setUploading(false);
      if (e.target) e.target.value = '';
    }
  };

  // Handle adding manual invites row
  const handleAddInviteRow = (defaultType: 'email' | 'email_cc' | 'whatsapp' = 'email') => {
    setInvites(prev => [...prev, { type: defaultType, email: '', phone: '' }]);
  };

  const handleRemoveInvite = (index: number) => {
    setInvites(prev => prev.filter((_, i) => i !== index));
  };

  const handleInviteChange = (
    index: number,
    field: 'email' | 'phone' | 'type',
    value: string
  ) => {
    setInvites(prev => {
      const updated = [...prev];
      if (updated[index]) {
        updated[index] = {
          ...updated[index],
          [field]: value
        };
      }
      return updated;
    });
  };

  // Active counts based on entered non-empty emails/phones
  const mainCount = invites.filter(i => i.type === 'email' && i.email.trim().length > 0).length;
  const ccCount = invites.filter(i => i.type === 'email_cc' && i.email.trim().length > 0).length;
  const waCount = invites.filter(i => i.type === 'whatsapp' && ((i.phone || '').trim().length > 0 || i.email.trim().length > 0)).length;

  const responsesCount = filteredLocalResponses.length;

  // Handle send
  const handleSend = async () => {
    // Parse and expand comma/semicolon-separated emails
    const validInvites: InviteItem[] = [];
    for (const inv of invites) {
      const rawEmail = (inv.email || '').trim();
      const rawPhone = (inv.phone || '').trim();

      if (!rawEmail && !rawPhone) continue;

      if (rawEmail && (rawEmail.includes(',') || rawEmail.includes(';'))) {
        const splitEmails = rawEmail.split(/[,;]+/).map(s => s.trim()).filter(Boolean);
        for (const singleEmail of splitEmails) {
          validInvites.push({
            type: inv.type,
            email: singleEmail,
            phone: rawPhone
          });
        }
      } else {
        validInvites.push({
          type: inv.type,
          email: rawEmail,
          phone: rawPhone
        });
      }
    }

    if (validInvites.length === 0) {
      showToast('Please enter at least one recipient email (Main To or CC)', 'error');
      return;
    }

    // Ensure at least one Main (To) email exists
    const hasMainTo = validInvites.some(i => i.type === 'email' && i.email);
    const hasCc = validInvites.some(i => i.type === 'email_cc' && i.email);

    if (!hasMainTo && hasCc) {
      showToast('Please specify a Main (To) recipient for the inspection report', 'error');
      return;
    }

    if (channels.length === 0) {
      showToast('Please select at least one channel (Email, WhatsApp, or SMS)', 'error');
      return;
    }

    try {
      setIsSending(true);
      setSendingStep(`Compiling ${localResponses.length} inspection records...`);
      await new Promise(r => setTimeout(r, 60));

      let pdfHtml = '';
      if (shareMode === 'pdf' || shareMode === 'all') {
        pdfHtml = generateAnalyticsPDFHtml(formTitle, analyticsData);
      }

      // Generate Excel/PPT attachments (supports multiple selected reportTemplates!)
      let excelBase64 = '';
      let excelFileName = '';
      const extraAttachments: Array<{ base64: string; fileName: string }> = [];

      if (reportTemplates && reportTemplates.length > 0) {
        const chosen = reportTemplates.filter(t => selectedTemplateIds.includes(t.id));
        const targets = chosen.length > 0 ? chosen : [reportTemplates[0]];
        let builtCount = 0;
        setSendingStep(`Building ${targets.length} report(s) in parallel (0/${targets.length})...`);
        const builtResults = await Promise.all(
          targets.map(async (tpl) => {
            const tStart = performance.now();
            const generated = await tpl.generate({ previewOnly: false });
            builtCount++;
            setSendingStep(`Building ${targets.length} report(s) (${builtCount}/${targets.length})...`);
            const sizeKb = generated?.base64 ? Math.round((generated.base64.length * 0.75) / 1024) : 0;
            console.log(`📄 Built ${tpl.label} in ${Math.round(performance.now() - tStart)}ms (${sizeKb} KB)`);
            return { id: tpl.id, base64: generated?.base64 || '', fileName: generated?.fileName || '' };
          })
        );
        const generatedList = builtResults.filter(g => Boolean(g.base64));

        const excelParts = generatedList.filter(g => g.fileName.toLowerCase().endsWith('.xlsx'));
        const otherParts = generatedList.filter(g => !g.fileName.toLowerCase().endsWith('.xlsx'));

        if (mergeExcelsIntoOne && excelParts.length >= 2) {
          setSendingStep(`Merging ${excelParts.length} Excel files into 1 workbook...`);
          const mergedWb = XLSX.utils.book_new();
          const usedSheetNames = new Set<string>();
          for (const part of excelParts) {
            const partWb = XLSX.read(part.base64, { type: 'base64', cellStyles: true });
            for (const sName of partWb.SheetNames) {
              let targetName = sName.slice(0, 31);
              let n = 2;
              while (usedSheetNames.has(targetName.toLowerCase())) {
                const suf = ` ${n++}`;
                targetName = sName.slice(0, 31 - suf.length) + suf;
              }
              usedSheetNames.add(targetName.toLowerCase());
              XLSX.utils.book_append_sheet(mergedWb, partWb.Sheets[sName], targetName);
            }
          }
          excelBase64 = XLSX.write(mergedWb, { bookType: 'xlsx', type: 'base64' });
          excelFileName = `Combined_Reports_${new Date().toISOString().slice(0, 10)}.xlsx`;
          for (const oth of otherParts) {
            extraAttachments.push({ base64: oth.base64, fileName: oth.fileName });
          }
        } else {
          for (const item of generatedList) {
            if (!excelBase64) {
              excelBase64 = item.base64;
              excelFileName = item.fileName;
            } else {
              extraAttachments.push({ base64: item.base64, fileName: item.fileName });
            }
          }
        }
      } else if (shareMode === 'excel' || shareMode === 'all') {
        if (customExcelGenerator) {
          const generated = await customExcelGenerator();
          excelBase64 = generated.base64;
          excelFileName = generated.fileName;
        } else {
          const safeTitle = (formTitle || 'inspection').replace(/[^a-zA-Z0-9_-]/g, '_');
          excelFileName = `${safeTitle}_Responses_${new Date().toISOString().slice(0, 10)}.xlsx`;
          excelBase64 = generateResponsesTabExcelBase64(localResponses, localForm, formTitle);
        }
        console.log(`📊 Generated Excel Base64: ${excelFileName} (length: ${excelBase64.length})`);
      }

      const estimateBytes = (b64: string) => Math.ceil((b64.length * 3) / 4);
      const totalAttachBytes =
        estimateBytes(excelBase64) +
        extraAttachments.reduce((sum, a) => sum + estimateBytes(a.base64), 0);
      console.log(
        `📦 Total email attachment payload: ${(totalAttachBytes / (1024 * 1024)).toFixed(2)} MB across ${(excelBase64 ? 1 : 0) + extraAttachments.length
        } file(s)`
      );
      if (totalAttachBytes > 24 * 1024 * 1024 && reportTemplates?.some(t => t.id === 'daily_report') && selectedTemplateIds.includes('daily_report')) {
        // Fallback Daily Report to compact preview workbook (clickable photo URLs) so SMTP/MailerSend 25MB limit isn't exceeded
        const dailyTpl = reportTemplates.find(t => t.id === 'daily_report');
        const compactDaily = dailyTpl ? await dailyTpl.generate({ previewOnly: true }) : null;
        if (compactDaily?.wb) {
          const compactB64 = XLSX.write(compactDaily.wb, { bookType: 'xlsx', type: 'base64' });
          if (excelFileName === compactDaily.fileName) {
            excelBase64 = compactB64;
          } else {
            const idx = extraAttachments.findIndex(a => a.fileName === compactDaily.fileName);
            if (idx >= 0) extraAttachments[idx].base64 = compactB64;
          }
        }
      }

      setSendingStep('Dispatching automated email via server...');
      await new Promise(r => setTimeout(r, 40));

      recordFrequentEmails(validInvites);

      const result: any = await apiClient.sendAnalyticsInvites(
        formId,
        validInvites,
        channels,
        customMessage || 'Please review the inspection responses report.',
        pdfHtml,
        reportTemplates && reportTemplates.length > 0 ? 'excel' : shareMode,
        excelBase64,
        excelFileName,
        extraAttachments,
        true,
        customSubject.trim() || undefined,
        getISTTimeWindowBounds(filterTimeRange, filterStartDate, filterEndDate).rangeLabel,
        isEditingEmailBody && customEmailBody.trim() ? customEmailBody.trim() : undefined
      );

      console.log('📥 Send Analytics Invites API Response:', result);

      if (!result) {
        throw new Error('No response from server');
      }

      const sent = result.sent ?? result.data?.sent ?? 0;
      const failed = result.failed ?? result.data?.failed ?? 0;
      const allSuccessful = result.allSuccessful ?? result.data?.allSuccessful ?? (sent > 0 && failed === 0);
      const ccCountSent = result.ccCount ?? ccCount;

      if (allSuccessful || sent > 0) {
        const ccMsg = ccCountSent > 0 ? ` (with ${ccCountSent} CC copy${ccCountSent === 1 ? '' : 'ies'})` : '';
        const attachmentMsg = (shareMode === 'excel' || shareMode === 'all') ? ' with Responses Excel (.xlsx) attached' : '';
        showToast(
          `Automated email delivery complete: Sent to ${sent} recipient${sent === 1 ? '' : 's'}${ccMsg}${attachmentMsg}!`,
          'success'
        );
        setTimeout(() => {
          setInvites([]);
          setCustomMessage('');
          setUploadStats(null);
          onClose();
        }, 2400);
      } else {
        showToast(result.message || `Delivery finished: ${sent} sent, ${failed} failed. Check server mail logs.`, 'error');
      }
    } catch (error: any) {
      console.error('❌ Error sending invites:', error);
      showToast(error.message || 'Failed to send automated invites. Please verify SMTP configuration.', 'error');
    } finally {
      setIsSending(false);
    }
  };

  // Generate Analytics PDF HTML
  const generateAnalyticsPDFHtml = (title: string, data: any): string => {
    return `
      <!DOCTYPE html>
      <html>
        <head>
          <meta charset="utf-8" />
          <title>${title} - Analytics Report</title>
          <style>
            body { font-family: Arial, sans-serif; padding: 24px; color: #1e293b; }
            h1 { color: #1e40af; border-bottom: 2px solid #e2e8f0; padding-bottom: 8px; font-size: 20px; }
            .header { margin-bottom: 20px; }
            .badge { display: inline-block; padding: 4px 8px; background: #e0f2fe; color: #0369a1; border-radius: 4px; font-size: 11px; font-weight: bold; }
            .content { margin-top: 16px; font-size: 12px; line-height: 1.6; }
            .footer { margin-top: 32px; border-top: 1px solid #e2e8f0; padding-top: 12px; font-size: 10px; color: #94a3b8; }
          </style>
        </head>
        <body>
          <div class="header">
            <h1>${title} — Inspection Analytics Report</h1>
            <span class="badge">CONFIDENTIAL INSPECTION REPORT</span>
            <p style="margin: 6px 0 0; font-size: 11px; color: #64748b;">Generated: ${new Date().toLocaleString()}</p>
          </div>
          <div class="content">
            <p>Please find the inspection and quality metrics summary below. Full details can be accessed in the live portal.</p>
            ${data ? `<pre style="background: #f8fafc; padding: 12px; border-radius: 6px; border: 1px solid #e2e8f0; font-size: 10px;">${JSON.stringify(data, null, 2)}</pre>` : ''}
          </div>
          <div class="footer">
            Focus 3rd Eye / VehicleIQ Quality Inspection Platform
          </div>
        </body>
      </html>
    `;
  };

  const handlePreviewAllReports = async (initialTabId?: string) => {
    if (!reportTemplates || reportTemplates.length === 0) {
      return handlePreviewExcel();
    }
    try {
      setPreviewLoading(true);
      const entries = await Promise.all(
        reportTemplates.map(async (tpl) => {
          const gen = await tpl.generate({ previewOnly: true });
          return [tpl.id, gen] as const;
        })
      );
      const map: Record<string, { wb?: any; pptSlides?: PptSlidePreview[]; fileName: string; base64: string }> = {};
      entries.forEach(([id, gen]) => {
        map[id] = {
          wb: gen.wb,
          pptSlides: gen.pptSlides,
          fileName: gen.fileName,
          base64: gen.base64
        };
      });
      setUnifiedPreview(map);
      const firstId = initialTabId || reportTemplates[0].id;
      setActiveUnifiedTab(firstId);
      setActivePptSlideIdx(0);
      const firstWb = map[firstId]?.wb;
      if (firstWb?.SheetNames?.length) {
        setActivePreviewSheet(firstWb.SheetNames[0]);
      }
    } catch (err: any) {
      console.error('Unified preview error:', err);
      showToast(err?.message || 'Failed to build report preview', 'error');
    } finally {
      setPreviewLoading(false);
    }
  };

  const handleDownloadUnifiedItem = async (tplId: string) => {
    if (!reportTemplates) return;
    const tpl = reportTemplates.find(t => t.id === tplId);
    if (!tpl) return;
    try {
      setDownloadingPreview(true);
      const gen = await tpl.generate({ previewOnly: false });
      const isPpt = gen.fileName.toLowerCase().endsWith('.pptx');
      if (gen.base64 && (isPpt || gen.base64.startsWith('UEsDB'))) {
        const byteChars = atob(gen.base64);
        const byteArr = new Uint8Array(byteChars.length);
        for (let i = 0; i < byteChars.length; i++) byteArr[i] = byteChars.charCodeAt(i);
        const blob = new Blob([byteArr], {
          type: isPpt
            ? 'application/vnd.openxmlformats-officedocument.presentationml.presentation'
            : 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
        });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = gen.fileName;
        document.body.appendChild(a);
        a.click();
        document.body.removeChild(a);
        URL.revokeObjectURL(url);
      } else if (gen.wb) {
        XLSX.writeFile(gen.wb, gen.fileName);
      }
    } finally {
      setDownloadingPreview(false);
    }
  };

  const handlePreviewExcel = async () => {
    try {
      setPreviewLoading(true);
      let base64 = '';
      let fileName = '';
      let directWb: any = null;
      const generator = activeTemplate?.generate || customExcelGenerator;
      if (generator) {
        const generated = await generator({ previewOnly: true });
        base64 = generated.base64;
        fileName = generated.fileName;
        directWb = generated.wb || null;
        if (generated.pptSlides && generated.pptSlides.length > 0) {
          setPreviewPpt({ slides: generated.pptSlides, fileName });
          setActivePptSlideIdx(0);
          return;
        }
      } else {
        const safeTitle = (formTitle || 'inspection').replace(/[^a-zA-Z0-9_-]/g, '_');
        fileName = `${safeTitle}_Responses_${new Date().toISOString().slice(0, 10)}.xlsx`;
        base64 = generateResponsesTabExcelBase64(localResponses, localForm, formTitle);
      }
      if (!base64 && !directWb) {
        showToast('No Excel data available to preview yet.', 'error');
        return;
      }
      const wb = directWb || XLSX.read(base64, { type: 'base64', cellStyles: true });
      setPreviewWorkbook({ wb, fileName, base64 });
      setActivePreviewSheet(wb.SheetNames[0] || '');
    } catch (err: any) {
      console.error('Excel preview error:', err);
      showToast(err?.message || 'Failed to generate Excel preview', 'error');
    } finally {
      setPreviewLoading(false);
    }
  };

  const handleDownloadPreviewExcel = async () => {
    if (!previewWorkbook) return;
    let base64 = previewWorkbook.base64;
    if (!base64 && previewWorkbook.wb) {
      XLSX.writeFile(previewWorkbook.wb, previewWorkbook.fileName);
      return;
    }
    if (!base64 && activeTemplate?.generate) {
      try {
        setDownloadingPreview(true);
        const generated = await activeTemplate.generate({ previewOnly: false });
        base64 = generated.base64;
      } finally {
        setDownloadingPreview(false);
      }
    }
    if (base64 && base64.startsWith('UEsDB')) {
      const byteChars = atob(base64);
      const byteArr = new Uint8Array(byteChars.length);
      for (let i = 0; i < byteChars.length; i++) byteArr[i] = byteChars.charCodeAt(i);
      const blob = new Blob([byteArr], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = previewWorkbook.fileName;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
      return;
    }
    XLSX.writeFile(previewWorkbook.wb, previewWorkbook.fileName);
  };

  const handleDownloadPpt = async () => {
    if (!previewPpt || !activeTemplate?.generate) return;
    try {
      setDownloadingPreview(true);
      const generated = await activeTemplate.generate({ previewOnly: false });
      if (!generated.base64) {
        showToast('Failed to generate PowerPoint file.', 'error');
        return;
      }
      const byteChars = atob(generated.base64);
      const byteArr = new Uint8Array(byteChars.length);
      for (let i = 0; i < byteChars.length; i++) byteArr[i] = byteChars.charCodeAt(i);
      const blob = new Blob([byteArr], { type: 'application/vnd.openxmlformats-officedocument.presentationml.presentation' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = previewPpt.fileName;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
    } finally {
      setDownloadingPreview(false);
    }
  };

  if (!isOpen) return null;

  return (
    <div className={`fixed inset-0 bg-black/60 z-50 flex items-center justify-center ${isFullscreenModal ? 'p-0' : 'p-2 sm:p-4'} animate-in fade-in duration-200`}>
      <div className={`bg-white dark:bg-gray-800 shadow-2xl flex flex-col border border-gray-100 dark:border-gray-700 overflow-hidden transition-all ${isFullscreenModal
          ? 'w-screen h-screen max-w-none max-h-screen rounded-none'
          : 'w-[97vw] max-w-7xl h-[94vh] max-h-[94vh] rounded-2xl'
        }`}>
        {/* Header */}
        <div className="flex items-center justify-between px-6 py-4.5 border-b border-gray-200 dark:border-gray-700 bg-slate-50/80 dark:bg-gray-800/80">
          <div className="flex items-center gap-3.5">
            <div className="p-3 rounded-xl bg-emerald-50 dark:bg-emerald-950/40 text-emerald-600 dark:text-emerald-400 border border-emerald-100 dark:border-emerald-800 shrink-0">
              <FileSpreadsheet className="w-6 h-6" />
            </div>
            <div>
              <h2 className="text-lg sm:text-xl font-bold text-gray-900 dark:text-white leading-tight">
                Share Responses: {formTitle}
              </h2>
              <p className="text-sm text-gray-600 dark:text-gray-300 mt-0.5 font-medium">
                Direct automated dispatch with <strong>Responses Tab Excel (.xlsx)</strong> attached
              </p>
            </div>
          </div>
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => setIsFullscreenModal(v => !v)}
              title={isFullscreenModal ? 'Exit Fullscreen Mail Screen' : 'Expand to Fullscreen Mail Screen'}
              className="p-2 hover:bg-gray-200/60 dark:hover:bg-gray-700 rounded-xl transition-colors text-gray-600 hover:text-indigo-600 dark:text-gray-300 dark:hover:text-indigo-400 inline-flex items-center gap-1.5 text-xs font-semibold"
            >
              {isFullscreenModal ? <Minimize2 className="w-4 h-4" /> : <Maximize2 className="w-4 h-4" />}
              <span className="hidden sm:inline">{isFullscreenModal ? 'Restore' : 'Big Screen'}</span>
            </button>
            <button
              onClick={onClose}
              className="p-2 hover:bg-gray-200/60 dark:hover:bg-gray-700 rounded-xl transition-colors text-gray-500 hover:text-gray-700 dark:hover:text-gray-300"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
        </div>

        {/* Guaranteed Automated Delivery Notice */}
        <div className="bg-gradient-to-r from-emerald-50 via-teal-50 to-blue-50 dark:from-emerald-950/30 dark:via-teal-950/30 dark:to-blue-950/30 px-6 py-3 border-b border-emerald-100 dark:border-emerald-900/30 flex items-center gap-3 text-sm text-emerald-950 dark:text-emerald-100">
          <ShieldCheck className="w-5 h-5 text-emerald-600 dark:text-emerald-400 shrink-0" />
          <span>
            <strong>Direct Server Dispatch:</strong> Emails are delivered directly in the background with the Responses Tab Excel (.xlsx) attached to Main & CC Senders. No external Gmail app redirect required.
          </span>
        </div>

        {/* Saved Schedule Status Banner */}
        {autoMailEnabled && (
          <div className="bg-indigo-50 dark:bg-indigo-950/40 px-6 py-2.5 border-b border-indigo-200 dark:border-indigo-900/50 flex flex-wrap items-center justify-between gap-2 text-xs text-indigo-900 dark:text-indigo-200">
            <div className="flex items-center gap-2 font-semibold">
              <Clock className="w-4 h-4 text-indigo-600 dark:text-indigo-400 shrink-0" />
              <span>
                Saved Schedule Active: {autoMailFrequency.charAt(0).toUpperCase() + autoMailFrequency.slice(1)} at <strong>{autoMailTime} IST</strong> ({formatWindowSummary(autoMailWindow, autoMailCustomStart, autoMailCustomEnd)})
                {autoMailNextRun ? ` • Next: ${new Date(autoMailNextRun).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata' })} IST` : ''}
              </span>
            </div>
            <span className="px-2 py-0.5 rounded-full bg-indigo-600 text-white text-[10px] font-bold uppercase">Scheduled</span>
          </div>
        )}

        {/* Body */}
        <div className="flex-1 overflow-y-auto p-6 space-y-6">
          {/* Forms & Time Filter inside Modal for easy monitoring & sending */}
          <div className="p-4 rounded-2xl border border-indigo-200/80 dark:border-indigo-800/60 bg-gradient-to-br from-indigo-50/80 via-white to-emerald-50/60 dark:from-indigo-950/30 dark:via-gray-900 dark:to-emerald-950/20 shadow-xs space-y-3">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-bold uppercase tracking-wider text-slate-700 dark:text-slate-200">
                Filter Reports (Forms &amp; Time)
              </span>
              <span className="text-[11px] font-semibold px-2.5 py-0.5 rounded-full bg-indigo-100 dark:bg-indigo-900/50 text-indigo-700 dark:text-indigo-300">
                {localResponses.length > 0
                  ? `${filteredLocalResponses.length} / ${localResponses.length} records`
                  : filterTimeRange === 'month_wise' && Object.keys(monthHeatmapCounts).length > 0
                    ? `${(selectedMonths.length > 0 ? selectedMonths : [getMonthBoundsIso(filterStartDate).monthIso]).reduce((acc, ym) => acc + (monthHeatmapCounts[ym] || 0), 0)} records`
                    : `${analyticsData?.totalChecked ?? analyticsData?.totalSubmissions ?? 0} records`}
              </span>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
              <div className="relative">
                <label className="block text-[11px] font-semibold text-gray-600 dark:text-gray-400 mb-1">
                  Forms (Multi-Select)
                </label>
                <button
                  type="button"
                  onClick={() => setShowFormMultiDropdown(v => !v)}
                  className="w-full px-3 py-1.5 text-xs font-semibold border border-gray-300 dark:border-gray-600 rounded-xl bg-white dark:bg-gray-900 text-gray-900 dark:text-gray-100 flex items-center justify-between gap-2"
                >
                  <span className="truncate">
                    {filterFormIds.length === 0
                      ? `All Forms (${availableFormsList.length})`
                      : filterFormIds.length === 1
                        ? (availableFormsList.find(f => f.id === filterFormIds[0])?.title || '1 Form Selected')
                        : `${filterFormIds.length} Forms Selected`}
                  </span>
                  <ChevronDown className="w-3.5 h-3.5 shrink-0 text-gray-500" />
                </button>
                {showFormMultiDropdown && (
                  <div className="absolute left-0 right-0 mt-1 z-50 bg-white dark:bg-gray-900 border border-gray-200 dark:border-gray-700 rounded-xl shadow-lg p-2 max-h-56 overflow-y-auto space-y-1">
                    <div className="flex items-center justify-between px-2 py-1 border-b border-gray-100 dark:border-gray-800 text-[11px] font-bold">
                      <button
                        type="button"
                        onClick={() => {
                          setFilterFormIds([]);
                          onFilterChange?.([], filterTimeRange, filterStartDate, filterEndDate);
                        }}
                        className="text-indigo-600 dark:text-indigo-400 hover:underline"
                      >
                        All Forms
                      </button>
                      <button
                        type="button"
                        onClick={() => setShowFormMultiDropdown(false)}
                        className="text-gray-500 hover:text-gray-800 dark:hover:text-gray-200"
                      >
                        Done
                      </button>
                    </div>
                    {availableFormsList.map((f) => {
                      const checked = filterFormIds.includes(f.id);
                      return (
                        <label
                          key={f.id}
                          className="flex items-center gap-2 px-2 py-1.5 rounded-lg hover:bg-gray-50 dark:hover:bg-gray-800 cursor-pointer text-xs text-gray-800 dark:text-gray-200"
                        >
                          <input
                            type="checkbox"
                            checked={checked}
                            onChange={() => {
                              const next = checked
                                ? filterFormIds.filter(id => id !== f.id)
                                : [...filterFormIds, f.id];
                              setFilterFormIds(next);
                              onFilterChange?.(next, filterTimeRange, filterStartDate, filterEndDate);
                            }}
                            className="w-3.5 h-3.5 rounded text-indigo-600 focus:ring-indigo-500"
                          />
                          <span className="truncate">{f.title}</span>
                        </label>
                      );
                    })}
                  </div>
                )}
              </div>
              <div>
                <label className="block text-[11px] font-semibold text-gray-600 dark:text-gray-400 mb-1">
                  Timestamp Mode
                </label>
                <select
                  value={filterTimestampMode}
                  onChange={(e) => {
                    const val = e.target.value as 'standard' | 'responsive' | 'dispatched';
                    setFilterTimestampMode(val);
                    setAutoMailTimestampMode(val);
                    setUnifiedPreview(null);
                    setPreviewWorkbook(null);
                    setPreviewPpt(null);
                    onTimestampModeChange?.(val);
                  }}
                  aria-label="Timestamp Mode"
                  className="w-full px-3 py-1.5 text-xs font-semibold border border-gray-300 dark:border-gray-600 rounded-xl bg-white dark:bg-gray-900 text-gray-900 dark:text-gray-100"
                >
                  <option value="standard">Standard TimeStamp (Form Submission)</option>
                  <option value="responsive">Responsive TimeStamp (TVS or BIW Review Time)</option>
                  <option value="dispatched">Dispatched TimeStamp (Owner Dispatch Time)</option>
                </select>
              </div>
              <div>
                <label className="block text-[11px] font-semibold text-gray-600 dark:text-gray-400 mb-1">
                  Time Range (IST)
                </label>
                <select
                  value={filterTimeRange}
                  onChange={(e) => {
                    const val = e.target.value as TimePeriodKey;
                    setFilterTimeRange(val);
                    setAutoMailWindow(val);
                    setUnifiedPreview(null);
                    if (val === 'single_day') {
                      const targetDay = filterStartDate || new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' });
                      setFilterStartDate(targetDay);
                      setFilterEndDate(targetDay);
                      setAutoMailCustomStart(targetDay);
                      setAutoMailCustomEnd(targetDay);
                      onFilterChange?.(filterFormIds, 'single_day', targetDay, targetDay);
                    } else if (val === 'month_wise') {
                      const mb = getMonthBoundsIso(filterStartDate);
                      setSelectedMonths([mb.monthIso]);
                      setFilterStartDate(mb.startIso);
                      setFilterEndDate(mb.endIso);
                      setAutoMailCustomStart(mb.startIso);
                      setAutoMailCustomEnd(mb.endIso);
                      onFilterChange?.(filterFormIds, 'month_wise', mb.startIso, mb.endIso);
                    } else if (val === 'custom') {
                      const bounds = getISTTimeWindowBounds('custom', filterStartDate, filterEndDate);
                      setFilterStartDate(bounds.startIso);
                      setFilterEndDate(bounds.endIso);
                      setAutoMailCustomStart(bounds.startIso);
                      setAutoMailCustomEnd(bounds.endIso);
                      onFilterChange?.(filterFormIds, 'custom', bounds.startIso, bounds.endIso);
                    } else {
                      const bounds = getISTTimeWindowBounds(val);
                      setAutoMailCustomStart(bounds.startIso);
                      setAutoMailCustomEnd(bounds.endIso);
                      onFilterChange?.(filterFormIds, val, bounds.startIso, bounds.endIso);
                    }
                  }}
                  className="w-full px-3 py-1.5 text-xs font-semibold border border-gray-300 dark:border-gray-600 rounded-xl bg-white dark:bg-gray-900 text-gray-900 dark:text-gray-100"
                >
                  {TIME_PERIOD_OPTIONS.map((opt) => (
                    <option key={opt.value} value={opt.value}>{opt.label}</option>
                  ))}
                </select>
              </div>
            </div>
            {/* Live Computed Data Range Bar */}
            {(() => {
              const activeBounds = getISTTimeWindowBounds(filterTimeRange, filterStartDate, filterEndDate);
              return (
                <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-1.5 rounded-xl bg-indigo-50/90 dark:bg-indigo-950/40 border border-indigo-200/80 dark:border-indigo-800/60 text-[11px]">
                  <span className="font-semibold text-indigo-900 dark:text-indigo-200">
                    Data Range (IST): <strong className="text-indigo-700 dark:text-indigo-300">{activeBounds.rangeLabel}</strong>
                  </span>
                  <span className="text-gray-600 dark:text-gray-400 font-medium">
                    Period: <strong>{activeBounds.label}</strong>
                  </span>
                </div>
              );
            })()}
            {filterTimeRange === 'single_day' && (() => {
              const todayIst = new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' });
              const activeDay = filterStartDate || todayIst;
              const [yr, mo] = activeDay.split('-').map(Number);
              const daysInMonth = yr && mo ? new Date(yr, mo, 0).getDate() : 31;
              const monthName = yr && mo ? new Date(yr, mo - 1, 1).toLocaleDateString('en-US', { month: 'short', year: 'numeric' }) : '';
              const monthPrefix = yr && mo ? `${yr}-${String(mo).padStart(2, '0')}-` : '';
              const monthMax = Math.max(
                1,
                ...Object.entries(heatmapCounts)
                  .filter(([k]) => !monthPrefix || k.startsWith(monthPrefix))
                  .map(([, v]) => v)
              );
              return (
                <div className="pt-2 space-y-2">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-[11px] font-semibold text-gray-600 dark:text-gray-400">Select Date:</span>
                      <input
                        type="date"
                        value={activeDay}
                        onChange={(e) => {
                          const val = e.target.value;
                          if (!val) return;
                          setFilterStartDate(val);
                          setFilterEndDate(val);
                          setAutoMailWindow('single_day');
                          setAutoMailCustomStart(val);
                          setAutoMailCustomEnd(val);
                          setUnifiedPreview(null);
                          onFilterChange?.(filterFormIds, 'custom', val, val);
                          onFilterChange?.(filterFormIds, 'single_day', val, val);
                        }}
                        className="px-3 py-1 text-xs font-semibold border border-indigo-300 dark:border-indigo-700 rounded-xl bg-white dark:bg-gray-900 text-gray-900 dark:text-gray-100"
                      />
                      <span className="text-[11px] font-medium text-indigo-700 dark:text-indigo-300">{monthName}</span>
                    </div>
                    <div className="flex items-center gap-3 text-[10px] font-semibold text-gray-600 dark:text-gray-400">
                      <span className="inline-flex items-center gap-1"><span className="w-2.5 h-2.5 rounded-xs bg-red-200 border border-red-400 inline-block" /> No Data (0)</span>
                      <span className="inline-flex items-center gap-1"><span className="w-2.5 h-2.5 rounded-xs bg-emerald-200 border border-emerald-400 inline-block" /> Mid</span>
                      <span className="inline-flex items-center gap-1"><span className="w-2.5 h-2.5 rounded-xs bg-emerald-700 border border-emerald-800 inline-block" /> Large</span>
                    </div>
                  </div>
                  <div className="grid grid-cols-11 sm:grid-cols-16 gap-1">
                    {Array.from({ length: daysInMonth }, (_, i) => {
                      const dNum = i + 1;
                      const iso = `${yr}-${String(mo).padStart(2, '0')}-${String(dNum).padStart(2, '0')}`;
                      const isSelected = iso === activeDay;
                      const isFuture = iso > todayIst;
                      const cnt = heatmapCounts[iso] || 0;
                      let heatClass = 'bg-gray-50 dark:bg-gray-900 text-gray-400 border-gray-200 dark:border-gray-800';
                      if (!isFuture) {
                        if (cnt <= 0) {
                          heatClass = 'bg-red-100 text-red-800 border-red-300 hover:bg-red-200 dark:bg-red-950/50 dark:text-red-300 dark:border-red-800';
                        } else if (cnt >= monthMax * 0.5) {
                          heatClass = 'bg-emerald-700 text-white border-emerald-800 hover:bg-emerald-800';
                        } else {
                          heatClass = 'bg-emerald-100 text-emerald-900 border-emerald-300 hover:bg-emerald-200 dark:bg-emerald-950/50 dark:text-emerald-200 dark:border-emerald-700';
                        }
                      }
                      return (
                        <button
                          key={iso}
                          type="button"
                          title={`${iso}: ${cnt} inspections`}
                          onClick={() => {
                            setFilterStartDate(iso);
                            setFilterEndDate(iso);
                            setAutoMailWindow('single_day');
                            setAutoMailCustomStart(iso);
                            setAutoMailCustomEnd(iso);
                            setUnifiedPreview(null);
                            onFilterChange?.(filterFormIds, 'custom', iso, iso);
                            onFilterChange?.(filterFormIds, 'single_day', iso, iso);
                          }}
                          className={`py-1 rounded-md text-[11px] font-bold border transition-all cursor-pointer ${heatClass} ${isSelected ? 'ring-2 ring-indigo-600 ring-offset-1 shadow-xs' : ''
                            }`}
                        >
                          {dNum}
                        </button>
                      );
                    })}
                  </div>
                </div>
              );
            })()}
            {filterTimeRange === 'month_wise' && (() => {
              const todayIst = new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' });
              const currentMonthIso = todayIst.slice(0, 7);
              const mb = getMonthBoundsIso(filterStartDate);
              const [mYr, mMo] = mb.monthIso.split('-').map(Number);
              const activeMonths = selectedMonths.length > 0 ? selectedMonths : [mb.monthIso];
              const lastDayNum = Number(mb.endIso.slice(8, 10));
              const monthLabel = new Date(Date.UTC(mYr, mMo - 1, 1)).toLocaleDateString('en-US', {
                month: 'long',
                year: 'numeric',
                timeZone: 'UTC',
              });
              const yearPrefix = `${mYr}-`;
              const yearMax = Math.max(
                1,
                ...Object.entries(monthHeatmapCounts)
                  .filter(([k]) => k.startsWith(yearPrefix))
                  .map(([, v]) => v)
              );
              const MONTH_NAMES = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

              const applyMonths = (nextMonthsList: string[]) => {
                const sorted = Array.from(new Set(nextMonthsList)).sort();
                const firstMb = getMonthBoundsIso(sorted[0]);
                const lastMb = getMonthBoundsIso(sorted[sorted.length - 1]);
                setSelectedMonths(sorted);
                setUnifiedPreview(null);
                setFilterStartDate(firstMb.startIso);
                setFilterEndDate(lastMb.endIso);
                setAutoMailWindow('month_wise');
                setAutoMailCustomStart(firstMb.startIso);
                setAutoMailCustomEnd(lastMb.endIso);
                onFilterChange?.(filterFormIds, 'custom', firstMb.startIso, lastMb.endIso);
                onFilterChange?.(filterFormIds, 'month_wise', firstMb.startIso, lastMb.endIso);
              };

              const handleMonthTileClick = (ym: string, isMultiKey: boolean) => {
                if (combineMonthsMode || isMultiKey) {
                  if (!combineMonthsMode) setCombineMonthsMode(true);
                  const exists = activeMonths.includes(ym);
                  if (exists && activeMonths.length === 1) return;
                  const next = exists
                    ? activeMonths.filter(m => m !== ym)
                    : [...activeMonths, ym];
                  applyMonths(next);
                } else {
                  applyMonths([ym]);
                }
              };

              const shiftMonth = (delta: number) => {
                const d = new Date(Date.UTC(mYr, mMo - 1 + delta, 1));
                applyMonths([d.toISOString().slice(0, 7)]);
              };

              const combinedTotal = activeMonths.reduce((acc, ym) => acc + (monthHeatmapCounts[ym] || 0), 0);
              const summaryLabel = activeMonths.length > 1
                ? `Combined (${activeMonths.length} months: ${activeMonths.map(m => MONTH_NAMES[Number(m.slice(5, 7)) - 1] + ' ' + m.slice(2, 4)).join(', ')} • ${combinedTotal.toLocaleString()})`
                : `${monthLabel}: 1st to ${lastDayNum}`;

              return (
                <div className="p-3 rounded-xl border border-indigo-200 dark:border-indigo-800/70 bg-white/95 dark:bg-gray-900/80 space-y-2.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => shiftMonth(-12)}
                        title="Previous Year"
                        className="px-2 py-1 text-xs font-bold rounded-lg border border-gray-200 dark:border-gray-700 hover:bg-gray-100 dark:hover:bg-gray-800 text-gray-700 dark:text-gray-200"
                      >
                        ◀ {mYr - 1}
                      </button>
                      <input
                        type="month"
                        value={mb.monthIso}
                        onChange={(e) => {
                          if (e.target.value) applyMonths([e.target.value]);
                        }}
                        className="px-3 py-1 text-xs font-semibold border border-indigo-300 dark:border-indigo-700 rounded-xl bg-white dark:bg-gray-900 text-gray-900 dark:text-gray-100"
                      />
                      <button
                        type="button"
                        onClick={() => shiftMonth(12)}
                        title="Next Year"
                        className="px-2 py-1 text-xs font-bold rounded-lg border border-gray-200 dark:border-gray-700 hover:bg-gray-100 dark:hover:bg-gray-800 text-gray-700 dark:text-gray-200"
                      >
                        {mYr + 1} ▶
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          const nextMode = !combineMonthsMode;
                          setCombineMonthsMode(nextMode);
                          if (!nextMode && activeMonths.length > 1) {
                            applyMonths([activeMonths[activeMonths.length - 1]]);
                          }
                        }}
                        title="Toggle multi-month selection to combine multiple months"
                        className={`px-2.5 py-1 text-[11px] font-bold rounded-xl border transition-all cursor-pointer ${combineMonthsMode
                            ? 'bg-indigo-600 text-white border-indigo-600 shadow-xs'
                            : 'bg-indigo-50 text-indigo-700 border-indigo-200 hover:bg-indigo-100 dark:bg-indigo-950/60 dark:text-indigo-300 dark:border-indigo-800'
                          }`}
                      >
                        {combineMonthsMode ? '✓ Combine Months ON' : '+ Combine Months'}
                      </button>
                      <span className="text-[11px] font-medium text-indigo-700 dark:text-indigo-300 ml-1">
                        {summaryLabel}
                        {monthHeatmapLoading && ' (loading...)'}
                      </span>
                    </div>
                    <div className="flex items-center gap-3 text-[10px] font-semibold text-gray-600 dark:text-gray-400">
                      <span className="inline-flex items-center gap-1"><span className="w-2.5 h-2.5 rounded-xs bg-red-200 border border-red-400 inline-block" /> No Data (0)</span>
                      <span className="inline-flex items-center gap-1"><span className="w-2.5 h-2.5 rounded-xs bg-emerald-200 border border-emerald-400 inline-block" /> Mid</span>
                      <span className="inline-flex items-center gap-1"><span className="w-2.5 h-2.5 rounded-xs bg-emerald-700 border border-emerald-800 inline-block" /> Large</span>
                    </div>
                  </div>
                  <div className="grid grid-cols-4 sm:grid-cols-6 gap-1.5">
                    {MONTH_NAMES.map((mName, idx) => {
                      const ym = `${mYr}-${String(idx + 1).padStart(2, '0')}`;
                      const isSelected = activeMonths.includes(ym);
                      const isFuture = ym > currentMonthIso;
                      const cnt = monthHeatmapCounts[ym] || 0;
                      let heatClass = 'bg-gray-50 dark:bg-gray-900 text-gray-400 border-gray-200 dark:border-gray-800';
                      if (!isFuture) {
                        if (cnt <= 0) {
                          heatClass = 'bg-red-100 text-red-800 border-red-300 hover:bg-red-200 dark:bg-red-950/50 dark:text-red-300 dark:border-red-800';
                        } else if (cnt >= yearMax * 0.5) {
                          heatClass = 'bg-emerald-700 text-white border-emerald-800 hover:bg-emerald-800';
                        } else {
                          heatClass = 'bg-emerald-100 text-emerald-900 border-emerald-300 hover:bg-emerald-200 dark:bg-emerald-950/50 dark:text-emerald-200 dark:border-emerald-700';
                        }
                      }
                      return (
                        <button
                          key={ym}
                          type="button"
                          title={`${mName} ${mYr}: ${cnt.toLocaleString()} inspections (Ctrl+click or use Combine Months to select multiple)`}
                          onClick={(e) => handleMonthTileClick(ym, e.ctrlKey || e.metaKey || e.shiftKey)}
                          className={`py-1.5 px-2 rounded-lg text-center border transition-all cursor-pointer ${heatClass} ${isSelected ? 'ring-2 ring-indigo-600 ring-offset-1 shadow-xs' : ''
                            }`}
                        >
                          <div className="text-[11px] font-bold leading-tight">{mName}</div>
                          <div className="text-[10px] opacity-90 font-semibold leading-tight">
                            {isFuture ? '—' : cnt.toLocaleString()}
                          </div>
                        </button>
                      );
                    })}
                  </div>
                </div>
              );
            })()}
            {filterTimeRange === 'custom' && (
              <div className="grid grid-cols-2 gap-2.5 pt-1">
                <input
                  type="date"
                  value={filterStartDate}
                  onChange={(e) => {
                    const val = e.target.value;
                    setFilterStartDate(val);
                    setAutoMailWindow('custom');
                    setAutoMailCustomStart(val);
                    onFilterChange?.(filterFormIds, filterTimeRange, val, filterEndDate);
                  }}
                  className="px-3 py-1.5 text-xs border border-gray-300 dark:border-gray-600 rounded-xl bg-white dark:bg-gray-900 text-gray-900 dark:text-gray-100"
                />
                <input
                  type="date"
                  value={filterEndDate}
                  onChange={(e) => {
                    const val = e.target.value;
                    setFilterEndDate(val);
                    setAutoMailWindow('custom');
                    setAutoMailCustomEnd(val);
                    onFilterChange?.(filterFormIds, filterTimeRange, filterStartDate, val);
                  }}
                  className="px-3 py-1.5 text-xs border border-gray-300 dark:border-gray-600 rounded-xl bg-white dark:bg-gray-900 text-gray-900 dark:text-gray-100"
                />
              </div>
            )}
          </div>

          {/* SHARE CONTENT FORMAT */}
          {reportTemplates && reportTemplates.length > 0 ? (
            <div className="space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <label className="block text-sm font-bold uppercase tracking-wider text-gray-800 dark:text-gray-200">
                    Report Attachments ({selectedTemplateIds.length}/{reportTemplates.length} Selected)
                  </label>
                  <p className="text-xs text-gray-500 dark:text-gray-400 mt-0.5">
                    Select reports to attach, or drag an Excel card onto another Excel card to combine them into 1 file
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setMergeExcelsIntoOne(v => !v)}
                    className={`px-2.5 py-1.5 rounded-lg text-xs font-semibold border transition-colors cursor-pointer ${mergeExcelsIntoOne
                      ? 'bg-emerald-600 text-white border-emerald-600'
                      : 'border-gray-300 dark:border-gray-600 text-gray-700 dark:text-gray-200 hover:bg-gray-100 dark:hover:bg-gray-800'
                      }`}
                    title="Combine all selected .xlsx reports into 1 single Excel workbook"
                  >
                    {mergeExcelsIntoOne ? '✓ Combined into 1 Excel' : 'Merge Excels (1 File)'}
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      const allSelected = selectedTemplateIds.length === reportTemplates.length;
                      setSelectedTemplateIds(allSelected ? [reportTemplates[0].id] : reportTemplates.map(t => t.id));
                    }}
                    className="px-2.5 py-1.5 rounded-lg text-xs font-semibold border border-gray-300 dark:border-gray-600 text-gray-700 dark:text-gray-200 hover:bg-gray-100 dark:hover:bg-gray-800 cursor-pointer"
                  >
                    {selectedTemplateIds.length === reportTemplates.length ? 'Select 1 Only' : `Select All (${reportTemplates.length})`}
                  </button>
                  <button
                    type="button"
                    onClick={() => handlePreviewAllReports()}
                    disabled={previewLoading}
                    className="inline-flex items-center gap-1.5 px-3.5 py-1.5 bg-indigo-600 hover:bg-indigo-700 disabled:opacity-50 text-white rounded-lg text-xs font-bold shadow-xs transition-colors cursor-pointer"
                  >
                    {previewLoading ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Eye className="w-3.5 h-3.5" />}
                    {previewLoading ? 'Loading Preview...' : `Preview All (${reportTemplates.length})`}
                  </button>
                  <button
                    type="button"
                    disabled={downloadingAll || selectedTemplateIds.length === 0}
                    onClick={handleDownloadAllSelected}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-bold bg-emerald-600 hover:bg-emerald-700 text-white transition-colors cursor-pointer disabled:opacity-50"
                    title="Download all selected report files"
                  >
                    <Download className="w-3.5 h-3.5" />
                    {downloadingAll ? 'Downloading...' : `Download All (${selectedTemplateIds.length})`}
                  </button>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3">
                {reportTemplates.map((tpl) => {
                  const isChecked = selectedTemplateIds.includes(tpl.id);
                  const isPpt = tpl.id.includes('ppt');
                  const isExcel = !isPpt;
                  const isTracker = tpl.id.includes('tracker');
                  const isDragTarget = dragOverTplId === tpl.id && draggedTplId && draggedTplId !== tpl.id;
                  return (
                    <div
                      key={tpl.id}
                      draggable={isExcel}
                      onDragStart={(e) => {
                        if (!isExcel) return;
                        e.dataTransfer.effectAllowed = 'move';
                        setDraggedTplId(tpl.id);
                      }}
                      onDragEnd={() => {
                        setDraggedTplId(null);
                        setDragOverTplId(null);
                      }}
                      onDragOver={(e) => {
                        if (!isExcel || !draggedTplId || draggedTplId === tpl.id) return;
                        e.preventDefault();
                        setDragOverTplId(tpl.id);
                      }}
                      onDragLeave={() => {
                        if (dragOverTplId === tpl.id) setDragOverTplId(null);
                      }}
                      onDrop={(e) => {
                        e.preventDefault();
                        if (isExcel && draggedTplId && draggedTplId !== tpl.id) {
                          setSelectedTemplateIds(prev => Array.from(new Set([...prev, draggedTplId, tpl.id])));
                          setMergeExcelsIntoOne(true);
                          showToast('Merged selected Excel reports into 1 combined .xlsx file!', 'success');
                        }
                        setDraggedTplId(null);
                        setDragOverTplId(null);
                      }}
                      onClick={() => {
                        setSelectedTemplateIds(prev => {
                          if (prev.includes(tpl.id)) {
                            return prev.length > 1 ? prev.filter(x => x !== tpl.id) : prev;
                          }
                          return [...prev, tpl.id];
                        });
                      }}
                      className={`p-3.5 rounded-xl border cursor-pointer transition-all flex flex-col justify-between gap-2.5 ${isDragTarget
                        ? 'border-blue-500 ring-2 ring-blue-500/40 bg-blue-50/70 dark:bg-blue-950/40'
                        : isChecked
                          ? 'border-emerald-500 bg-emerald-50/70 dark:bg-emerald-950/35 dark:border-emerald-600 ring-2 ring-emerald-500/15 shadow-2xs'
                          : 'border-gray-200 dark:border-gray-700 hover:bg-gray-50 dark:hover:bg-gray-800/60'
                        }`}
                    >
                      <div className="flex items-start gap-2.5">
                        <input
                          type="checkbox"
                          checked={isChecked}
                          onClick={(e) => e.stopPropagation()}
                          onChange={() => {
                            setSelectedTemplateIds(prev => {
                              if (prev.includes(tpl.id)) {
                                return prev.length > 1 ? prev.filter(x => x !== tpl.id) : prev;
                              }
                              return [...prev, tpl.id];
                            });
                          }}
                          className="mt-0.5 w-4 h-4 rounded text-emerald-600 focus:ring-emerald-500 cursor-pointer"
                        />
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center gap-1.5">
                            {isPpt ? (
                              <FileText className="w-4 h-4 text-rose-600 shrink-0" />
                            ) : isTracker ? (
                              <Layers className="w-4 h-4 text-indigo-600 shrink-0" />
                            ) : (
                              <FileSpreadsheet className="w-4 h-4 text-emerald-600 shrink-0" />
                            )}
                            <span className="text-xs sm:text-sm font-bold text-gray-900 dark:text-white truncate">
                              {tpl.label}
                            </span>
                          </div>
                          <p className="text-[11px] text-gray-600 dark:text-gray-300 mt-1 leading-snug">
                            {tpl.description}
                          </p>
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          handlePreviewAllReports(tpl.id);
                        }}
                        className="w-full py-1 px-2 rounded-md text-[11px] font-semibold bg-white dark:bg-gray-800 border border-gray-200 dark:border-gray-700 text-gray-700 dark:text-gray-200 hover:bg-gray-100 dark:hover:bg-gray-700 inline-flex items-center justify-center gap-1 cursor-pointer"
                      >
                        <Eye className="w-3 h-3" />
                        Preview This
                      </button>
                    </div>
                  );
                })}
              </div>

              <div className="px-3.5 py-2.5 bg-emerald-50 dark:bg-emerald-950/30 border border-emerald-200 dark:border-emerald-800 rounded-xl flex items-center justify-between gap-2 text-xs text-emerald-900 dark:text-emerald-100">
                <span>
                  <strong>Live Scope:</strong> {
                    filterTimeRange === 'month_wise' && Object.keys(monthHeatmapCounts).length > 0
                      ? (selectedMonths.length > 0 ? selectedMonths : [getMonthBoundsIso(filterStartDate).monthIso]).reduce((acc, ym) => acc + (monthHeatmapCounts[ym] || 0), 0)
                      : (analyticsData?.totalChecked ?? responsesCount)
                  } inspection records included across selected form(s) &amp; date range.
                </span>
                <span className="font-bold text-emerald-700 dark:text-emerald-300 shrink-0">
                  {selectedTemplateIds.length} file{selectedTemplateIds.length === 1 ? '' : 's'} attached
                </span>
              </div>
            </div>
          ) : (
            <div>
              <label className="block text-sm font-bold uppercase tracking-wider text-gray-800 dark:text-gray-200 mb-2.5">
                Share Content Format
              </label>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                {[
                  {
                    id: 'excel',
                    label: 'Excel Responses Sheet (.xlsx)',
                    sublabel: 'Live responses table & questions attached as Excel',
                    icon: FileSpreadsheet,
                    color: 'text-emerald-600 dark:text-emerald-400',
                    badge: 'Recommended'
                  },
                  {
                    id: 'all',
                    label: 'All Formats (Excel + PDF + Link)',
                    sublabel: 'Includes Excel workbook, PDF report, & login link',
                    icon: Layers,
                    color: 'text-indigo-600 dark:text-indigo-400'
                  },
                  {
                    id: 'pdf',
                    label: 'PDF Report Only',
                    sublabel: 'A4 formatted PDF quality metrics report',
                    icon: FileText,
                    color: 'text-blue-600 dark:text-blue-400'
                  },
                  {
                    id: 'link',
                    label: 'Dashboard Link Only',
                    sublabel: 'Secure access link with one-time verification',
                    icon: Send,
                    color: 'text-purple-600 dark:text-purple-400'
                  }
                ].map((mode) => {
                  const Icon = mode.icon;
                  const isSelected = shareMode === mode.id;
                  return (
                    <label
                      key={mode.id}
                      onClick={() => setShareMode(mode.id as any)}
                      className={`flex items-start gap-3.5 p-3.5 rounded-xl border cursor-pointer transition-all ${isSelected
                        ? 'border-emerald-500 bg-emerald-50/70 dark:bg-emerald-950/40 dark:border-emerald-600 ring-2 ring-emerald-500/20 shadow-xs'
                        : 'border-gray-200 dark:border-gray-700 hover:bg-gray-50 dark:hover:bg-gray-800/60'
                        }`}
                    >
                      <input
                        type="radio"
                        name="shareMode"
                        checked={isSelected}
                        onChange={() => setShareMode(mode.id as any)}
                        className="mt-1 w-4 h-4 text-emerald-600 focus:ring-emerald-500"
                      />
                      <div className="flex-1">
                        <div className="flex items-center gap-2">
                          <Icon className={`w-5 h-5 ${mode.color}`} />
                          <span className="text-sm font-bold text-gray-900 dark:text-white">
                            {mode.label}
                          </span>
                          {mode.badge && (
                            <span className="px-2 py-0.5 rounded-md text-xs font-bold bg-emerald-100 text-emerald-800 dark:bg-emerald-900 dark:text-emerald-200">
                              {mode.badge}
                            </span>
                          )}
                        </div>
                        <p className="text-xs text-gray-600 dark:text-gray-300 font-medium mt-1 leading-normal">
                          {mode.sublabel}
                        </p>
                      </div>
                    </label>
                  );
                })}
              </div>

              {/* Auto-attached confirmation banner */}
              {(shareMode === 'excel' || shareMode === 'all') && (
                <div className="mt-3.5 p-3.5 bg-emerald-50 dark:bg-emerald-950/30 border border-emerald-200 dark:border-emerald-800 rounded-xl space-y-2.5 text-sm text-emerald-900 dark:text-emerald-100">
                  {reportTemplates && reportTemplates.length > 0 && (
                    <div className="flex flex-wrap items-center gap-2 pb-2 border-b border-emerald-200/80 dark:border-emerald-800/60">
                      <span className="text-xs font-bold uppercase tracking-wider text-emerald-800 dark:text-emerald-300 mr-1">
                        Excel Format:
                      </span>
                      {reportTemplates.map(tpl => {
                        const active = (activeTemplate?.id || '') === tpl.id;
                        return (
                          <button
                            key={tpl.id}
                            type="button"
                            onClick={() => {
                              setSelectedTemplateId(tpl.id);
                              setPreviewWorkbook(null);
                            }}
                            className={`px-3 py-1 rounded-lg text-xs font-bold transition-colors cursor-pointer ${active
                              ? 'bg-emerald-600 text-white shadow-2xs'
                              : 'bg-white dark:bg-gray-800 text-emerald-800 dark:text-emerald-200 border border-emerald-300 dark:border-emerald-700 hover:bg-emerald-100'
                              }`}
                          >
                            {tpl.label}
                          </button>
                        );
                      })}
                    </div>
                  )}
                  <div className="flex items-start justify-between gap-3">
                    <div className="flex items-start gap-3 flex-1">
                      <FileSpreadsheet className="w-5 h-5 text-emerald-600 shrink-0 mt-0.5" />
                      <div className="flex-1">
                        <strong>{activeTemplate ? activeTemplate.label : (customExcelGenerator ? 'Auto-Generated Daily Report Excel:' : 'Auto-Generated Responses Sheet:')}</strong>{' '}
                        Live data (
                        <span className="font-bold underline">
                          {customExcelGenerator ? (analyticsData?.totalChecked ?? responsesCount) : responsesCount} inspection record{(customExcelGenerator ? (analyticsData?.totalChecked ?? responsesCount) : responsesCount) === 1 ? '' : 's'}
                        </span>
                        ) will be attached to the email.
                        <span className="block text-xs font-medium text-emerald-700 dark:text-emerald-300 mt-1 leading-normal">
                          {activeTemplate
                            ? activeTemplate.description
                            : customExcelGenerator
                              ? 'Includes Summary sheet + per-form shift & defect breakdown tabs.'
                              : 'No file selection needed — the system compiles all inspection answers, chassis numbers, and defects straight away!'}
                        </span>
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={handlePreviewExcel}
                      disabled={previewLoading}
                      className="shrink-0 inline-flex items-center gap-1.5 px-3 py-1.5 bg-white dark:bg-gray-800 hover:bg-emerald-100 dark:hover:bg-emerald-900/50 text-emerald-700 dark:text-emerald-300 border border-emerald-300 dark:border-emerald-700 rounded-lg text-xs font-bold shadow-2xs transition-colors cursor-pointer disabled:opacity-50"
                    >
                      {previewLoading ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Eye className="w-3.5 h-3.5" />}
                      Preview Excel
                    </button>
                  </div>
                </div>
              )}
            </div>
          )}

          {/* RECIPIENTS SECTION */}
          <div className="space-y-3.5">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2.5">
                <label className="text-sm font-bold uppercase tracking-wider text-gray-800 dark:text-gray-200">
                  Recipients
                </label>
                {(mainCount > 0 || ccCount > 0 || waCount > 0) && (
                  <div className="flex items-center gap-1.5">
                    {mainCount > 0 && (
                      <span className="text-xs font-bold bg-blue-100 text-blue-800 dark:bg-blue-900/60 dark:text-blue-200 px-2.5 py-0.5 rounded-full">
                        {mainCount} Main (To)
                      </span>
                    )}
                    {ccCount > 0 && (
                      <span className="text-xs font-bold bg-purple-100 text-purple-800 dark:bg-purple-900/60 dark:text-purple-200 px-2.5 py-0.5 rounded-full">
                        {ccCount} CC Sender
                      </span>
                    )}
                    {waCount > 0 && (
                      <span className="text-xs font-bold bg-emerald-100 text-emerald-800 dark:bg-emerald-900/60 dark:text-emerald-200 px-2.5 py-0.5 rounded-full">
                        {waCount} WhatsApp
                      </span>
                    )}
                  </div>
                )}
              </div>
            </div>

            {/* 1. MAIN SENDER / PRIMARY RECIPIENT (TO) */}
            <div className="p-3.5 bg-blue-50/50 dark:bg-blue-950/25 border border-blue-200 dark:border-blue-900/60 rounded-2xl space-y-2.5 shadow-xs">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <div className="w-6 h-6 rounded-lg bg-blue-600 text-white flex items-center justify-center font-bold text-xs shadow-xs">
                    To
                  </div>
                  <span className="text-sm font-bold text-blue-950 dark:text-blue-200">
                    Main Sender / Primary Recipient (To)
                  </span>
                  <span className="text-xs font-bold text-blue-700 dark:text-blue-300 bg-blue-100 dark:bg-blue-900/50 px-2 py-0.5 rounded-md">
                    Required
                  </span>
                </div>
                <button
                  type="button"
                  onClick={() => handleAddInviteRow('email')}
                  className="text-xs font-bold text-blue-700 dark:text-blue-300 hover:text-blue-900 dark:hover:text-blue-100 flex items-center gap-1 hover:underline cursor-pointer transition-colors"
                >
                  <Plus className="w-3.5 h-3.5" /> Add another To
                </button>
              </div>

              {invites
                .map((invite, index) => ({ invite, index }))
                .filter(({ invite }) => invite.type === 'email')
                .map(({ invite, index }, idx, arr) => (
                  <div key={index} className="flex items-center gap-2">
                    <div className="relative flex-1">
                      <input
                        type="email"
                        placeholder="Primary Email (e.g. priyaraj@focusengineering.in)"
                        value={invite.email}
                        onChange={(e) => handleInviteChange(index, 'email', e.target.value)}
                        className="w-full px-4 py-2.5 text-sm font-medium border border-blue-200 dark:border-blue-800 rounded-xl bg-white dark:bg-gray-900 text-gray-900 dark:text-gray-100 focus:ring-2 focus:ring-blue-500 focus:border-transparent outline-hidden transition-all shadow-2xs"
                      />
                    </div>
                    {channels.includes('whatsapp') && (
                      <input
                        type="tel"
                        placeholder="Phone (optional)"
                        value={invite.phone || ''}
                        onChange={(e) => handleInviteChange(index, 'phone', e.target.value)}
                        className="w-36 px-3 py-2.5 text-sm border border-blue-200 dark:border-blue-800 rounded-xl bg-white dark:bg-gray-900 text-gray-900 dark:text-gray-100 outline-hidden"
                      />
                    )}
                    {arr.length > 1 && (
                      <button
                        type="button"
                        onClick={() => handleRemoveInvite(index)}
                        className="p-2 text-red-500 hover:bg-red-50 dark:hover:bg-red-950/40 rounded-xl transition-colors cursor-pointer"
                        title="Remove recipient"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    )}
                  </div>
                ))}

              {mailSuggestions.to.filter(s => !invites.some(i => i.type === 'email' && i.email.trim().toLowerCase() === s.email)).length > 0 && (
                <div className="flex flex-wrap items-center gap-1.5 pt-1">
                  <span className="text-[11px] font-semibold text-blue-700 dark:text-blue-300">Frequent:</span>
                  {mailSuggestions.to
                    .filter(s => !invites.some(i => i.type === 'email' && i.email.trim().toLowerCase() === s.email))
                    .map(s => (
                      <button
                        key={s.email}
                        type="button"
                        onClick={() => {
                          setInvites(prev => {
                            const emptyIdx = prev.findIndex(i => i.type === 'email' && !i.email.trim());
                            if (emptyIdx >= 0) {
                              return prev.map((it, idx) => idx === emptyIdx ? { ...it, email: s.email } : it);
                            }
                            return [...prev, { type: 'email', email: s.email }];
                          });
                        }}
                        className="px-2 py-0.5 text-[11px] font-semibold rounded-full bg-blue-100 hover:bg-blue-200 dark:bg-blue-900/50 dark:hover:bg-blue-800/60 text-blue-800 dark:text-blue-200 transition-colors cursor-pointer"
                      >
                        + {s.email}
                      </button>
                    ))}
                </div>
              )}
            </div>

            {/* 2. CC SENDER / QUALITY AUDITOR (CC) */}
            <div className="p-3.5 bg-purple-50/50 dark:bg-purple-950/25 border border-purple-200 dark:border-purple-900/60 rounded-2xl space-y-2.5 shadow-xs">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <div className="w-6 h-6 rounded-lg bg-purple-600 text-white flex items-center justify-center font-bold text-xs shadow-xs">
                    CC
                  </div>
                  <span className="text-sm font-bold text-purple-950 dark:text-purple-200">
                    CC Sender / Quality Auditor (CC)
                  </span>
                  <span className="text-xs font-semibold text-purple-700 dark:text-purple-300 bg-purple-100 dark:bg-purple-900/50 px-2 py-0.5 rounded-md">
                    Optional
                  </span>
                </div>
                <button
                  type="button"
                  onClick={() => handleAddInviteRow('email_cc')}
                  className="text-xs font-bold text-purple-700 dark:text-purple-300 hover:text-purple-900 dark:hover:text-purple-100 flex items-center gap-1 hover:underline cursor-pointer transition-colors"
                >
                  <Plus className="w-3.5 h-3.5" /> Add another CC
                </button>
              </div>

              {invites
                .map((invite, index) => ({ invite, index }))
                .filter(({ invite }) => invite.type === 'email_cc')
                .map(({ invite, index }, idx, arr) => (
                  <div key={index} className="flex items-center gap-2">
                    <div className="relative flex-1">
                      <input
                        type="email"
                        placeholder="CC Email (e.g. bharathanvicky@gmail.com)"
                        value={invite.email}
                        onChange={(e) => handleInviteChange(index, 'email', e.target.value)}
                        className="w-full px-4 py-2.5 text-sm font-medium border border-purple-200 dark:border-purple-800 rounded-xl bg-white dark:bg-gray-900 text-gray-900 dark:text-gray-100 focus:ring-2 focus:ring-purple-500 focus:border-transparent outline-hidden transition-all shadow-2xs"
                      />
                    </div>
                    {channels.includes('whatsapp') && (
                      <input
                        type="tel"
                        placeholder="Phone (optional)"
                        value={invite.phone || ''}
                        onChange={(e) => handleInviteChange(index, 'phone', e.target.value)}
                        className="w-36 px-3 py-2.5 text-sm border border-purple-200 dark:border-purple-800 rounded-xl bg-white dark:bg-gray-900 text-gray-900 dark:text-gray-100 outline-hidden"
                      />
                    )}
                    {arr.length > 1 && (
                      <button
                        type="button"
                        onClick={() => handleRemoveInvite(index)}
                        className="p-2 text-red-500 hover:bg-red-50 dark:hover:bg-red-950/40 rounded-xl transition-colors cursor-pointer"
                        title="Remove CC recipient"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    )}
                  </div>
                ))}

              {mailSuggestions.cc.filter(s => !invites.some(i => i.type === 'email_cc' && i.email.trim().toLowerCase() === s.email)).length > 0 && (
                <div className="flex flex-wrap items-center gap-1.5 pt-1">
                  <span className="text-[11px] font-semibold text-purple-700 dark:text-purple-300">Frequent:</span>
                  {mailSuggestions.cc
                    .filter(s => !invites.some(i => i.type === 'email_cc' && i.email.trim().toLowerCase() === s.email))
                    .map(s => (
                      <button
                        key={s.email}
                        type="button"
                        onClick={() => {
                          setInvites(prev => {
                            const emptyIdx = prev.findIndex(i => i.type === 'email_cc' && !i.email.trim());
                            if (emptyIdx >= 0) {
                              return prev.map((it, idx) => idx === emptyIdx ? { ...it, email: s.email } : it);
                            }
                            return [...prev, { type: 'email_cc', email: s.email }];
                          });
                        }}
                        className="px-2 py-0.5 text-[11px] font-semibold rounded-full bg-purple-100 hover:bg-purple-200 dark:bg-purple-900/50 dark:hover:bg-purple-800/60 text-purple-800 dark:text-purple-200 transition-colors cursor-pointer"
                      >
                        + {s.email}
                      </button>
                    ))}
                </div>
              )}
            </div>

            {/* 3. WHATSAPP RECIPIENTS (if channel active) */}
            {channels.includes('whatsapp') && (
              <div className="p-3.5 bg-emerald-50/50 dark:bg-emerald-950/25 border border-emerald-200 dark:border-emerald-900/60 rounded-2xl space-y-2.5 shadow-xs">
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-2">
                    <div className="w-6 h-6 rounded-lg bg-emerald-600 text-white flex items-center justify-center font-bold text-xs shadow-xs">
                      WA
                    </div>
                    <span className="text-sm font-bold text-emerald-950 dark:text-emerald-200">
                      WhatsApp Recipient(s)
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={() => handleAddInviteRow('whatsapp')}
                    className="text-xs font-bold text-emerald-700 dark:text-emerald-300 hover:underline flex items-center gap-1 cursor-pointer"
                  >
                    <Plus className="w-3.5 h-3.5" /> Add WhatsApp
                  </button>
                </div>

                {invites
                  .map((invite, index) => ({ invite, index }))
                  .filter(({ invite }) => invite.type === 'whatsapp')
                  .map(({ invite, index }) => (
                    <div key={index} className="flex items-center gap-2">
                      <input
                        type="tel"
                        placeholder="Mobile Number with Country Code (e.g. +919876543210)"
                        value={invite.phone || ''}
                        onChange={(e) => handleInviteChange(index, 'phone', e.target.value)}
                        className="flex-1 px-4 py-2.5 text-sm font-medium border border-emerald-200 dark:border-emerald-800 rounded-xl bg-white dark:bg-gray-900 text-gray-900 dark:text-gray-100 outline-hidden"
                      />
                      <button
                        type="button"
                        onClick={() => handleRemoveInvite(index)}
                        className="p-2 text-red-500 hover:bg-red-50 dark:hover:bg-red-950/40 rounded-xl transition-colors cursor-pointer"
                        title="Remove WhatsApp recipient"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </div>
                  ))}
              </div>
            )}

            {/* Optional Bulk Contact Import Collapsible */}
            <div className="mt-3">
              <button
                type="button"
                onClick={() => setShowBulkUpload(!showBulkUpload)}
                className="text-xs sm:text-sm text-indigo-600 dark:text-indigo-400 hover:underline flex items-center gap-1.5 font-semibold"
              >
                {showBulkUpload ? <ChevronUp className="w-4 h-4" /> : <ChevronDown className="w-4 h-4" />}
                {showBulkUpload ? 'Hide Bulk Recipient Import' : 'Or bulk import contacts from CSV / Excel list (Optional)'}
              </button>

              {showBulkUpload && (
                <div className="mt-2.5 p-3.5 bg-slate-50 dark:bg-gray-900/50 rounded-xl border border-slate-200 dark:border-gray-700 animate-in fade-in duration-150">
                  <div className="flex items-center justify-between mb-2">
                    <span className="text-xs font-bold text-gray-700 dark:text-gray-300">
                      Import Contacts File (Columns: Main Sender, CC Sender, Mobile)
                    </span>
                    <button
                      type="button"
                      onClick={handleDownloadSample}
                      className="text-xs font-semibold text-indigo-600 hover:text-indigo-700 dark:text-indigo-400 flex items-center gap-1"
                    >
                      <Download className="w-3.5 h-3.5" />
                      Sample CSV
                    </button>
                  </div>
                  <input
                    type="file"
                    accept=".xlsx,.xls,.csv"
                    onChange={handleFileUpload}
                    disabled={uploading}
                    className="block w-full text-xs sm:text-sm text-gray-600 dark:text-gray-400
                      file:mr-4 file:py-2 file:px-3.5
                      file:rounded-xl file:border-0
                      file:text-xs file:font-semibold
                      file:bg-indigo-50 file:text-indigo-700
                      hover:file:bg-indigo-100
                      file:cursor-pointer"
                  />
                  {uploadStats && (
                    <div className="mt-2.5 flex items-center gap-2 text-xs">
                      <span className="text-emerald-700 dark:text-emerald-400 font-bold">
                        ✓ Imported {uploadStats.total} contacts ({uploadStats.toCount} To, {uploadStats.ccCount} CC)
                      </span>
                    </div>
                  )}
                </div>
              )}
            </div>
          </div>

          {/* Delivery Channels Selection */}
          <div>
            <label className="block text-sm font-bold uppercase tracking-wider text-gray-800 dark:text-gray-200 mb-2.5">
              Delivery Channels
            </label>
            <div className="flex flex-wrap gap-3.5">
              {[
                { id: 'email', label: 'Email (SMTP Automated)', icon: Mail, color: 'text-blue-600' },
                { id: 'whatsapp', label: 'WhatsApp', icon: MessageCircle, color: 'text-emerald-600' },
                { id: 'sms', label: 'SMS', icon: Send, color: 'text-purple-600' }
              ].map((channel) => {
                const Icon = channel.icon;
                const isChecked = channels.includes(channel.id);
                return (
                  <label
                    key={channel.id}
                    className={`flex items-center gap-2.5 px-4 py-2.5 rounded-xl border cursor-pointer transition-all ${isChecked
                      ? 'border-indigo-500 bg-indigo-50/70 dark:bg-indigo-950/40 dark:border-indigo-700 shadow-xs'
                      : 'border-gray-200 dark:border-gray-700 hover:bg-gray-50 dark:hover:bg-gray-800'
                      }`}
                  >
                    <input
                      type="checkbox"
                      checked={isChecked}
                      onChange={(e) => {
                        if (e.target.checked) {
                          setChannels([...channels, channel.id]);
                        } else {
                          setChannels(channels.filter(c => c !== channel.id));
                        }
                      }}
                      className="w-4 h-4 text-indigo-600 rounded-sm"
                    />
                    <Icon className={`w-4 h-4 ${channel.color}`} />
                    <span className="text-sm font-semibold text-gray-800 dark:text-gray-200">{channel.label}</span>
                  </label>
                );
              })}
            </div>
          </div>

          {/* Email Subject */}
          <div>
            <div className="flex items-center justify-between mb-2">
              <label className="block text-sm font-bold uppercase tracking-wider text-gray-800 dark:text-gray-200">
                Email Subject (Optional)
              </label>
              <button
                type="button"
                onClick={() => {
                  const dataPeriodLabel = getISTTimeWindowBounds(filterTimeRange, filterStartDate, filterEndDate).rangeLabel;
                  setCustomSubject(`Daily Inspection Report - ${dataPeriodLabel}`);
                }}
                className="text-[11px] font-semibold text-indigo-600 dark:text-indigo-400 hover:underline cursor-pointer"
              >
                Pre-fill Default to Edit
              </button>
            </div>
            <input
              type="text"
              value={customSubject}
              onChange={(e) => setCustomSubject(e.target.value)}
              placeholder={`Daily Inspection Report - ${getISTTimeWindowBounds(filterTimeRange, filterStartDate, filterEndDate).rangeLabel}`}
              className="w-full px-4 py-2.5 text-sm border border-gray-300 dark:border-gray-600 rounded-xl bg-white dark:bg-gray-900 text-gray-900 dark:text-gray-100 placeholder-gray-400"
            />
          </div>

          {/* Custom Message */}
          <div>
            <label className="block text-sm font-bold uppercase tracking-wider text-gray-800 dark:text-gray-200 mb-2">
              Custom Message (Optional)
            </label>
            <textarea
              value={customMessage}
              onChange={(e) => setCustomMessage(e.target.value)}
              placeholder="e.g., Please review the attached inspection responses Excel workbook for this chassis unit..."
              className="w-full px-4 py-2.5 text-sm border border-gray-300 dark:border-gray-600 rounded-xl bg-white dark:bg-gray-900 text-gray-900 dark:text-gray-100 resize-none h-20 placeholder-gray-400"
            />
          </div>

          {/* Live Default Email Preview (with optional full-body edit) */}
          {(() => {
            const dataPeriodLabel = getISTTimeWindowBounds(filterTimeRange, filterStartDate, filterEndDate).rangeLabel;
            const effectiveSubject = customSubject.trim() || `Daily Inspection Report - ${dataPeriodLabel}`;
            const trimmedMsg = customMessage.trim();
            const defaultBodyText = [
              'Dear Sir,',
              '',
              'Have a great day.',
              '',
              `Please find the daily Inspection reports of ${dataPeriodLabel} for your reference.`,
              ...(trimmedMsg ? ['', trimmedMsg] : []),
              '',
              'Thank you.',
            ].join('\n');
            return (
              <div className="rounded-xl border border-slate-200 dark:border-gray-700 bg-slate-50/80 dark:bg-gray-900/60 p-3.5 space-y-2 text-xs">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-bold uppercase tracking-wider text-slate-600 dark:text-gray-300 text-[11px]">
                    Default Email Preview (Going to be Sent)
                  </span>
                  <div className="flex items-center gap-3">
                    <span className="text-[11px] font-medium text-indigo-600 dark:text-indigo-400">
                      {customSubject.trim() ? 'Custom Subject' : 'Default Subject'}
                    </span>
                    <button
                      type="button"
                      onClick={() => {
                        if (!isEditingEmailBody) {
                          if (!customEmailBody.trim()) setCustomEmailBody(defaultBodyText);
                          setIsEditingEmailBody(true);
                        } else {
                          setCustomEmailBody('');
                          setIsEditingEmailBody(false);
                        }
                      }}
                      className="px-2 py-0.5 rounded-md border border-indigo-200 dark:border-indigo-700 bg-white dark:bg-gray-800 text-[11px] font-bold text-indigo-700 dark:text-indigo-300 hover:bg-indigo-50 cursor-pointer"
                    >
                      {isEditingEmailBody ? 'Reset to Default Body' : 'Edit Body'}
                    </button>
                  </div>
                </div>
                <div className="px-3 py-2 rounded-lg bg-white dark:bg-gray-900 border border-slate-200 dark:border-gray-700 space-y-1.5 text-gray-800 dark:text-gray-200">
                  <div>
                    <span className="font-semibold text-gray-500 dark:text-gray-400">Subject: </span>
                    <span className="font-bold">{effectiveSubject}</span>
                  </div>
                  <div className="border-t border-slate-100 dark:border-gray-800 pt-1.5 space-y-1 leading-relaxed">
                    {isEditingEmailBody ? (
                      <textarea
                        value={customEmailBody}
                        onChange={(e) => setCustomEmailBody(e.target.value)}
                        rows={6}
                        className="w-full px-3 py-2 text-xs border border-indigo-300 dark:border-indigo-700 rounded-lg bg-white dark:bg-gray-950 text-gray-900 dark:text-gray-100 resize-y"
                      />
                    ) : (
                      <>
                        <p>Dear Sir,</p>
                        <p>Have a great day.</p>
                        <p>
                          Please find the daily Inspection reports of <strong>{dataPeriodLabel}</strong> for your reference.
                        </p>
                        {trimmedMsg && (
                          <p className="text-indigo-700 dark:text-indigo-300 whitespace-pre-wrap">{trimmedMsg}</p>
                        )}
                        <p>Thank you.</p>
                      </>
                    )}
                    <p className="font-semibold pt-0.5">
                      Regards, 3rd Eye Inspection Team, Focus Engineering.
                    </p>
                  </div>
                </div>
              </div>
            );
          })()}

          {/* Time-Wise Automated Daily Mail Schedule (IST) */}
          {formId && (
            <div className="p-4 rounded-2xl border border-indigo-200 dark:border-indigo-900/60 bg-indigo-50/50 dark:bg-indigo-950/25 space-y-3">
              <div className="flex items-center justify-between gap-3">
                <div className="flex items-center gap-2">
                  <Clock className="w-4 h-4 text-indigo-600 dark:text-indigo-400" />
                  <span className="text-sm font-bold text-indigo-950 dark:text-indigo-200">
                    Schedule Auto-Mail (IST)
                  </span>
                  {autoMailHasSaved && (
                    <span className={`px-2 py-0.5 text-[10px] font-bold rounded-full uppercase ${autoMailEnabled
                      ? 'bg-emerald-600 text-white'
                      : 'bg-gray-200 dark:bg-gray-700 text-gray-700 dark:text-gray-300'
                      }`}>
                      {autoMailEnabled ? 'Active' : 'Paused'}
                    </span>
                  )}
                  <button
                    type="button"
                    onClick={() => setShowScheduleInfo(v => !v)}
                    title="View schedule details, next send countdown, and recipients"
                    className={`p-1 rounded-full transition-colors cursor-pointer ${showScheduleInfo
                      ? 'bg-indigo-600 text-white'
                      : 'text-indigo-600 dark:text-indigo-400 hover:bg-indigo-100 dark:hover:bg-indigo-900/50'
                      }`}
                  >
                    <Info className="w-4 h-4" />
                  </button>
                </div>
                <div className="flex items-center gap-2">
                  {autoMailEnabled && (
                    <button
                      type="button"
                      disabled={autoMailSaving}
                      onClick={() => handleSaveAutoSchedule(false)}
                      className="px-2.5 py-1 text-[11px] font-bold rounded-lg border border-amber-200 dark:border-amber-800 text-amber-700 dark:text-amber-300 hover:bg-amber-50 dark:hover:bg-amber-900/20"
                    >
                      Pause Schedule
                    </button>
                  )}
                  {autoMailHasSaved && (
                    <button
                      type="button"
                      disabled={autoMailSaving}
                      onClick={() => handleDeleteAutoSchedule()}
                      title="Delete automation schedule"
                      className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-bold rounded-lg border border-red-200 dark:border-red-800 text-red-600 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-900/20"
                    >
                      <Trash2 className="w-3 h-3" />
                      Delete
                    </button>
                  )}
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-4 gap-2.5 items-end">
                <div>
                  <label className="block text-[11px] font-bold text-gray-600 dark:text-gray-400 mb-1">
                    Frequency
                  </label>
                  <select
                    value={autoMailFrequency}
                    onChange={(e) => setAutoMailFrequency(e.target.value as any)}
                    className="w-full px-3 py-2 text-xs font-semibold border border-indigo-200 dark:border-indigo-800 rounded-xl bg-white dark:bg-gray-900 text-gray-900 dark:text-gray-100"
                  >
                    <option value="daily">Daily</option>
                    <option value="hourly">Every Hour</option>
                    <option value="weekly">Weekly</option>
                    <option value="monthly">Monthly</option>
                  </select>
                </div>
                <div>
                  <label className="block text-[11px] font-bold text-gray-600 dark:text-gray-400 mb-1">
                    Send Time (IST)
                  </label>
                  <input
                    type="time"
                    value={autoMailTime}
                    onChange={(e) => setAutoMailTime(e.target.value)}
                    className="w-full px-3 py-2 text-xs font-semibold border border-indigo-200 dark:border-indigo-800 rounded-xl bg-white dark:bg-gray-900 text-gray-900 dark:text-gray-100"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-bold text-gray-600 dark:text-gray-400 mb-1">
                    Report Window
                  </label>
                  <select
                    value={autoMailWindow}
                    onChange={(e) => {
                      const nextWin = e.target.value as TimePeriodKey;
                      setAutoMailWindow(nextWin);
                      if (nextWin === 'single_day') {
                        const d = autoMailCustomStart || filterStartDate || new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' });
                        setAutoMailCustomStart(d);
                        setAutoMailCustomEnd(d);
                      } else if (nextWin === 'month_wise') {
                        const mb = getMonthBoundsIso(autoMailCustomStart || filterStartDate);
                        setAutoMailCustomStart(mb.startIso);
                        setAutoMailCustomEnd(mb.endIso);
                      } else if (nextWin === 'custom') {
                        const b = getISTTimeWindowBounds('custom', autoMailCustomStart || filterStartDate, autoMailCustomEnd || filterEndDate);
                        setAutoMailCustomStart(b.startIso);
                        setAutoMailCustomEnd(b.endIso);
                      }
                    }}
                    className="w-full px-3 py-2 text-xs font-semibold border border-indigo-200 dark:border-indigo-800 rounded-xl bg-white dark:bg-gray-900 text-gray-900 dark:text-gray-100"
                  >
                    {TIME_PERIOD_OPTIONS.map((opt) => (
                      <option key={opt.value} value={opt.value}>{opt.label}</option>
                    ))}
                  </select>
                </div>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    disabled={autoMailSaving || Boolean(autoMailRunningNow)}
                    onClick={() => handleSaveAutoSchedule(true)}
                    className="flex-1 px-3.5 py-2 bg-indigo-600 hover:bg-indigo-700 text-white rounded-xl text-xs font-bold transition-all disabled:opacity-50 whitespace-nowrap"
                  >
                    {autoMailSaving ? 'Saving...' : 'Save Schedule'}
                  </button>
                  <button
                    type="button"
                    disabled={autoMailSaving || Boolean(autoMailRunningNow)}
                    onClick={() => handleRunAutoSendNow()}
                    title="Send automated mail right now with saved attachments & verify delivery"
                    className="px-3 py-2 bg-emerald-600 hover:bg-emerald-700 text-white rounded-xl text-xs font-bold transition-all disabled:opacity-50 whitespace-nowrap inline-flex items-center gap-1"
                  >
                    {autoMailRunningNow === formId ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Send className="w-3.5 h-3.5" />}
                    {autoMailRunningNow === formId ? 'Sending...' : 'Send Now'}
                  </button>
                </div>
              </div>

              {autoMailWindow === 'month_wise' && (() => {
                const mb = getMonthBoundsIso(autoMailCustomStart || filterStartDate);
                return (
                  <div>
                    <label className="block text-[10px] font-semibold text-gray-500 dark:text-gray-400 mb-0.5">
                      Auto-Mail Target Month (1st to {mb.endIso.slice(8, 10)})
                    </label>
                    <input
                      type="month"
                      value={mb.monthIso}
                      onChange={(e) => {
                        if (!e.target.value) return;
                        const nextMb = getMonthBoundsIso(e.target.value);
                        setAutoMailCustomStart(nextMb.startIso);
                        setAutoMailCustomEnd(nextMb.endIso);
                      }}
                      className="w-full sm:w-56 px-3 py-1.5 text-xs border border-indigo-200 dark:border-indigo-800 rounded-xl bg-white dark:bg-gray-900 text-gray-900 dark:text-gray-100"
                    />
                  </div>
                );
              })()}

              {(autoMailWindow === 'custom' || autoMailWindow === 'single_day') && (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                  <div>
                    <label className="block text-[10px] font-semibold text-gray-500 dark:text-gray-400 mb-0.5">
                      {autoMailWindow === 'single_day' ? 'Target Date (IST)' : 'Auto-Mail From Date (IST)'}
                    </label>
                    <input
                      type="date"
                      value={autoMailCustomStart}
                      onChange={(e) => {
                        const v = e.target.value;
                        setAutoMailCustomStart(v);
                        if (autoMailWindow === 'single_day') setAutoMailCustomEnd(v);
                      }}
                      className="w-full px-3 py-1.5 text-xs border border-indigo-200 dark:border-indigo-800 rounded-xl bg-white dark:bg-gray-900 text-gray-900 dark:text-gray-100"
                    />
                  </div>
                  {autoMailWindow === 'custom' && (
                    <div>
                      <label className="block text-[10px] font-semibold text-gray-500 dark:text-gray-400 mb-0.5">
                        Auto-Mail To Date (IST)
                      </label>
                      <input
                        type="date"
                        value={autoMailCustomEnd}
                        onChange={(e) => setAutoMailCustomEnd(e.target.value)}
                        className="w-full px-3 py-1.5 text-xs border border-indigo-200 dark:border-indigo-800 rounded-xl bg-white dark:bg-gray-900 text-gray-900 dark:text-gray-100"
                      />
                    </div>
                  )}
                </div>
              )}

              {(() => {
                const schedBounds = getISTTimeWindowBounds(autoMailWindow, autoMailCustomStart, autoMailCustomEnd);
                const filterBounds = getISTTimeWindowBounds(filterTimeRange, filterStartDate, filterEndDate);
                const differsFromFilter = (
                  autoMailWindow !== filterTimeRange ||
                  ((filterTimeRange === 'custom' || filterTimeRange === 'single_day' || filterTimeRange === 'month_wise') &&
                    (autoMailCustomStart !== filterStartDate || autoMailCustomEnd !== filterEndDate)) ||
                  autoMailTimestampMode !== filterTimestampMode
                );
                return (
                  <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-1.5 rounded-xl bg-white/90 dark:bg-gray-900/70 border border-indigo-200/80 dark:border-indigo-800/60 text-[11px] text-indigo-950 dark:text-indigo-200">
                    <span>
                      Scheduled Data Range (IST): <strong className="text-indigo-700 dark:text-indigo-300">{schedBounds.rangeLabel}</strong>
                    </span>
                    {differsFromFilter && (
                      <button
                        type="button"
                        onClick={() => {
                          setAutoMailWindow(filterTimeRange);
                          setAutoMailCustomStart(filterBounds.startIso);
                          setAutoMailCustomEnd(filterBounds.endIso);
                          setAutoMailTimestampMode(filterTimestampMode);
                        }}
                        className="px-2 py-0.5 rounded-lg bg-indigo-100 hover:bg-indigo-200 dark:bg-indigo-900/60 dark:hover:bg-indigo-800/80 text-indigo-700 dark:text-indigo-200 font-bold transition-colors cursor-pointer"
                      >
                        Use Selected Period ({filterBounds.label})
                      </button>
                    )}
                  </div>
                );
              })()}

              {autoMailHasSaved && (() => {
                const todayIst = new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' });
                const lastSentIst = autoMailLastSent
                  ? new Date(autoMailLastSent).toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' })
                  : '';
                const isSentToday = Boolean(lastSentIst && lastSentIst === todayIst);
                const statusBadge = !autoMailEnabled
                  ? { label: 'Paused', cls: 'bg-gray-200 dark:bg-gray-700 text-gray-700 dark:text-gray-300' }
                  : isSentToday
                    ? { label: 'Sent', cls: 'bg-emerald-100 dark:bg-emerald-900/50 text-emerald-800 dark:text-emerald-200' }
                    : { label: 'Yet to Send', cls: 'bg-amber-100 dark:bg-amber-900/50 text-amber-800 dark:text-amber-200' };
                return (
                  <div className="p-2.5 rounded-xl bg-white/80 dark:bg-gray-900/60 border border-indigo-100 dark:border-indigo-900/50 text-[11px] text-indigo-900 dark:text-indigo-200 flex flex-wrap items-center justify-between gap-2">
                    <span>
                      Saved: <strong>{autoMailFrequency}</strong> at <strong>{autoMailTime} IST</strong> ({autoMailWindow})
                      Saved: <strong>{autoMailFrequency}</strong> at <strong>{autoMailTime} IST</strong> ({formatWindowSummary(autoMailWindow, autoMailCustomStart, autoMailCustomEnd)})
                      {autoMailEnabled && autoMailNextRun ? ` • Next: ${new Date(autoMailNextRun).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata' })} IST` : ''}
                    </span>
                    <span className={`px-2 py-0.5 rounded-full text-[10px] font-bold uppercase ${statusBadge.cls}`}>
                      {statusBadge.label}
                    </span>
                  </div>
                );
              })()}

              {showScheduleInfo && (() => {
                const toList = (autoMailSavedRecipients.length > 0
                  ? autoMailSavedRecipients.filter(r => r.type === 'email').map(r => r.value)
                  : invites.filter(i => i.type === 'email' && i.email.trim()).map(i => i.email.trim()));
                const ccList = (autoMailSavedRecipients.length > 0
                  ? autoMailSavedRecipients.filter(r => r.type === 'email_cc').map(r => r.value)
                  : invites.filter(i => i.type === 'email_cc' && i.email.trim()).map(i => i.email.trim()));

                const todayIst = new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' });
                const lastSentIst = autoMailLastSent
                  ? new Date(autoMailLastSent).toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' })
                  : '';
                const isSentToday = Boolean(lastSentIst && lastSentIst === todayIst);
                const deliveryLabel = !autoMailEnabled ? 'Paused' : isSentToday ? 'Sent' : 'Yet to Send';
                const deliveryCls = !autoMailEnabled
                  ? 'bg-gray-200 dark:bg-gray-700 text-gray-700 dark:text-gray-300'
                  : isSentToday
                    ? 'bg-emerald-100 dark:bg-emerald-900/50 text-emerald-800 dark:text-emerald-200'
                    : 'bg-amber-100 dark:bg-amber-900/50 text-amber-800 dark:text-amber-200';

                let timeLeftStr = 'Paused';
                if (autoMailEnabled && autoMailNextRun) {
                  const diffMs = Math.max(0, new Date(autoMailNextRun).getTime() - Date.now());
                  const hrs = Math.floor(diffMs / 3600000);
                  const mins = Math.floor((diffMs % 3600000) / 60000);
                  timeLeftStr = hrs > 0 ? `in ${hrs}h ${mins}m` : `in ${mins}m`;
                }

                return (
                  <div className="p-3 rounded-xl bg-white dark:bg-gray-900 border border-indigo-200 dark:border-indigo-800 text-xs space-y-1.5 shadow-xs">
                    <div className="font-bold text-indigo-900 dark:text-indigo-200 flex items-center justify-between gap-2">
                      <div className="flex items-center gap-2">
                        <span>Auto-Mail Schedule Details</span>
                        <span className={`px-2 py-0.5 rounded-full text-[10px] font-bold uppercase ${deliveryCls}`}>
                          {deliveryLabel}
                        </span>
                      </div>
                      <span className="text-[11px] font-semibold text-indigo-600 dark:text-indigo-400">{timeLeftStr}</span>
                    </div>
                    <div className="text-gray-700 dark:text-gray-300">
                      <strong>Schedule:</strong> {autoMailFrequency.charAt(0).toUpperCase() + autoMailFrequency.slice(1)} at <strong>{autoMailTime} IST</strong> ({autoMailWindow})
                      <strong>Schedule:</strong> {autoMailFrequency.charAt(0).toUpperCase() + autoMailFrequency.slice(1)} at <strong>{autoMailTime} IST</strong> ({formatWindowSummary(autoMailWindow, autoMailCustomStart, autoMailCustomEnd)})
                    </div>
                    <div className="text-gray-700 dark:text-gray-300">
                      <strong>Next Send:</strong> {autoMailEnabled && autoMailNextRun ? `${new Date(autoMailNextRun).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata' })} IST (${timeLeftStr})` : 'Not active (click Save Schedule to activate)'}
                    </div>
                    {autoMailLastSent && (
                      <div className="text-gray-700 dark:text-gray-300">
                        <strong>Last Sent:</strong> {new Date(autoMailLastSent).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata' })} IST
                      </div>
                    )}
                    <div className="text-gray-700 dark:text-gray-300">
                      <strong>To:</strong> {toList.length > 0 ? toList.join(', ') : 'None set'}
                    </div>
                    <div className="text-gray-700 dark:text-gray-300">
                      <strong>CC:</strong> {ccList.length > 0 ? ccList.join(', ') : 'None'}
                    </div>
                    <div className="text-gray-500 dark:text-gray-400 text-[11px]">
                      <strong>From:</strong> reports@focus3rdeye.com • <strong>Scope:</strong> {Array.isArray(formIds) && formIds.length > 0 ? `${formIds.length} form(s)` : formTitle}
                    </div>
                  </div>
                );
              })()}
            </div>
          )}

          {/* Automation Queue & Sent Mail Log */}
          <div className="p-4 rounded-2xl border border-indigo-200/70 dark:border-gray-700 bg-gradient-to-br from-slate-50/90 via-white to-indigo-50/50 dark:from-gray-900 dark:via-gray-900 dark:to-indigo-950/20 shadow-xs space-y-3">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-1.5 bg-gray-100 dark:bg-gray-800 p-1 rounded-xl">
                <button
                  type="button"
                  onClick={() => setAutoSendActivityTab('queue')}
                  className={`px-3 py-1.5 rounded-lg text-xs font-bold transition-all ${autoSendActivityTab === 'queue'
                    ? 'bg-white dark:bg-gray-900 text-indigo-700 dark:text-indigo-300 shadow-xs'
                    : 'text-gray-600 dark:text-gray-400 hover:text-gray-900 dark:hover:text-gray-200'
                    }`}
                >
                  Mail in Queue ({autoSendLiveQueue.length + autoSendQueue.length})
                </button>
                <button
                  type="button"
                  onClick={() => setAutoSendActivityTab('sent')}
                  className={`px-3 py-1.5 rounded-lg text-xs font-bold transition-all ${autoSendActivityTab === 'sent'
                    ? 'bg-white dark:bg-gray-900 text-emerald-700 dark:text-emerald-300 shadow-xs'
                    : 'text-gray-600 dark:text-gray-400 hover:text-gray-900 dark:hover:text-gray-200'
                    }`}
                >
                  Sent Mails ({autoSendSentHistory.length})
                </button>
              </div>
              <button
                type="button"
                onClick={loadAutoSendOverview}
                disabled={loadingAutoSendOverview}
                className="text-[11px] font-semibold text-indigo-600 dark:text-indigo-400 hover:underline disabled:opacity-50"
              >
                {loadingAutoSendOverview ? 'Refreshing...' : 'Refresh'}
              </button>
            </div>

            {autoSendActivityTab === 'queue' ? (
              (autoSendLiveQueue.length === 0 && autoSendQueue.length === 0) ? (
                <div className="text-xs text-gray-500 dark:text-gray-400 py-3 text-center">
                  No active automations or sending mails in queue.
                </div>
              ) : (
                <div className="space-y-2 max-h-80 overflow-y-auto pr-1">
                  {autoSendLiveQueue.map((lq, lIdx) => (
                    <div
                      key={lq._id || `live-${lIdx}`}
                      className="flex items-center justify-between gap-3 p-2.5 rounded-xl border border-amber-200 dark:border-amber-800/60 bg-amber-50/50 dark:bg-amber-950/20 text-xs"
                    >
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-1.5 font-bold text-gray-900 dark:text-gray-100 truncate">
                          <Loader2 className="w-3.5 h-3.5 text-amber-600 animate-spin shrink-0" />
                          <span className="truncate">{lq.formTitle || 'Report Mail'}</span>
                          {lq.recipient && (
                            <span className="text-[11px] font-normal text-indigo-700 dark:text-indigo-300 truncate">
                              • {lq.recipient}
                            </span>
                          )}
                        </div>
                        <div className="text-[11px] text-gray-600 dark:text-gray-400 truncate mt-0.5">
                          Live Dispatch • {lq.status === 'sending' ? 'Sending now via SMTP...' : 'Waiting in queue...'}
                          {lq.details?.attachmentCount ? ` • ${lq.details.attachmentCount} attachment(s)` : ''}
                        </div>
                      </div>
                      <div className="flex items-center gap-1.5 shrink-0">
                        <span className="px-2 py-0.5 rounded-full text-[10px] font-bold uppercase bg-amber-100 dark:bg-amber-900/40 text-amber-800 dark:text-amber-300">
                          {lq.status}
                        </span>
                        <button
                          type="button"
                          onClick={() => setSelectedMailInfo({ kind: 'history', item: lq })}
                          className="inline-flex items-center gap-1 px-2 py-1 rounded-lg border border-indigo-200 dark:border-indigo-800 text-indigo-700 dark:text-indigo-300 hover:bg-indigo-50 dark:hover:bg-indigo-900/20 text-[11px] font-bold"
                        >
                          <Info className="w-3 h-3" />
                          View Info
                        </button>
                      </div>
                    </div>
                  ))}
                  {autoSendQueue.map((q) => {
                    const qWindow = (q.reportWindow || 'yesterday') as TimePeriodKey;
                    const qRecips = Array.isArray(q.recipients)
                      ? q.recipients.filter((r: any) => r.type === 'email').map((r: any) => r.value)
                      : [];
                    return (
                      <div
                        key={q.formId}
                        className="flex items-center justify-between gap-3 p-2.5 rounded-xl border border-indigo-100 dark:border-indigo-900/50 bg-indigo-50/40 dark:bg-indigo-950/20 text-xs"
                      >
                        <div className="min-w-0 flex-1">
                          <div className="font-bold text-gray-900 dark:text-gray-100 truncate">
                            {Array.isArray(q.formIds) && q.formIds.length > 1
                              ? `All Selected Forms (${q.formIds.length}) — ${q.formTitle}`
                              : q.formTitle}
                          </div>
                          <div className="text-[11px] text-gray-600 dark:text-gray-400 truncate">
                            {q.frequency} at <strong>{q.scheduleTime} IST</strong> • {formatWindowSummary(qWindow, q.customStartDate, q.customEndDate)}
                            {q.nextScheduledTime ? ` • Next: ${new Date(q.nextScheduledTime).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata' })} IST` : ''}
                          </div>
                          {qRecips.length > 0 && (
                            <div className="text-[10px] text-indigo-700 dark:text-indigo-300 truncate mt-0.5">
                              To: {qRecips.join(', ')}
                            </div>
                          )}
                        </div>
                        <div className="flex items-center gap-1.5 shrink-0">
                          <button
                            type="button"
                            onClick={() => setSelectedMailInfo({ kind: 'queue', item: q })}
                            title="View full mail & schedule info"
                            className="inline-flex items-center gap-1 px-2 py-1 rounded-lg border border-indigo-200 dark:border-indigo-800 text-indigo-700 dark:text-indigo-300 hover:bg-indigo-50 dark:hover:bg-indigo-900/20 text-[11px] font-bold"
                          >
                            <Info className="w-3 h-3" />
                            View Info
                          </button>
                          <button
                            type="button"
                            disabled={autoMailSaving || Boolean(autoMailRunningNow)}
                            onClick={() => handleRunAutoSendNow(q.formId)}
                            title="Run this automated mail right now"
                            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-emerald-200 dark:border-emerald-800 text-emerald-700 dark:text-emerald-300 hover:bg-emerald-50 dark:hover:bg-emerald-900/20 text-[11px] font-bold disabled:opacity-50"
                          >
                            {autoMailRunningNow === q.formId ? <Loader2 className="w-3 h-3 animate-spin" /> : <Send className="w-3 h-3" />}
                            {autoMailRunningNow === q.formId ? 'Sending' : 'Run'}
                          </button>
                          <button
                            type="button"
                            disabled={autoMailSaving || Boolean(autoMailRunningNow)}
                            onClick={() => handleDeleteAutoSchedule(q.formId)}
                            title="Delete this scheduled automation"
                            className="inline-flex items-center gap-1 px-2 py-1 rounded-lg border border-red-200 dark:border-red-800 text-red-600 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-900/20 text-[11px] font-bold disabled:opacity-50"
                          >
                            <Trash2 className="w-3 h-3" />
                            Delete
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )
            ) : autoSendSentHistory.length === 0 ? (
              <div className="text-xs text-gray-500 dark:text-gray-400 py-3 text-center">
                No sent mails recorded yet.
              </div>
            ) : (
              <div className="space-y-2 max-h-80 overflow-y-auto pr-1">
                {autoSendSentHistory.map((h, idx) => (
                  <div
                    key={h._id || idx}
                    className="flex items-center justify-between gap-3 p-2.5 rounded-xl border border-gray-100 dark:border-gray-800 bg-gray-50/70 dark:bg-gray-800/40 text-xs"
                  >
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-1.5 font-semibold text-gray-900 dark:text-gray-100 truncate">
                        <span className="truncate">{h.formTitle || 'Report Mail'}</span>
                        {h.recipient && (
                          <span className="text-[11px] font-normal text-indigo-700 dark:text-indigo-300 truncate">
                            • {h.recipient}
                          </span>
                        )}
                        {h.type && (
                          <span className="px-1.5 py-0.2 rounded bg-gray-200 dark:bg-gray-700 text-[9px] font-bold uppercase text-gray-700 dark:text-gray-300 shrink-0">
                            {h.type === 'email_cc' ? 'CC' : h.type}
                          </span>
                        )}
                      </div>
                      <div className="text-[11px] text-gray-500 dark:text-gray-400 truncate">
                        {h.sentAt ? `${new Date(h.sentAt).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata' })} IST` : ''}
                        {h.dataRangeLabel ? ` • ${h.dataRangeLabel}` : ''}
                        {(h.errorMessage || h.details?.error) ? ` • ${h.errorMessage || h.details?.error}` : ''}
                      </div>
                    </div>
                    <div className="flex items-center gap-1.5 shrink-0">
                      <span
                        className={`px-2 py-0.5 rounded-full text-[10px] font-bold uppercase ${h.status === 'failed'
                          ? 'bg-red-100 dark:bg-red-900/40 text-red-700 dark:text-red-300'
                          : 'bg-emerald-100 dark:bg-emerald-900/40 text-emerald-700 dark:text-emerald-300'
                          }`}
                      >
                        {h.status || 'sent'}
                      </span>
                      <button
                        type="button"
                        onClick={() => setSelectedMailInfo({ kind: 'history', item: h })}
                        className="inline-flex items-center gap-1 px-2 py-1 rounded-lg border border-indigo-200 dark:border-indigo-800 text-indigo-700 dark:text-indigo-300 hover:bg-indigo-50 dark:hover:bg-indigo-900/20 text-[11px] font-bold"
                      >
                        <Info className="w-3 h-3" />
                        View Info
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}

            {selectedMailInfo && (
              <div className="fixed inset-0 z-[70] bg-black/50 flex items-center justify-center p-4" onClick={() => setSelectedMailInfo(null)}>
                <div
                  className="bg-white dark:bg-gray-900 rounded-2xl shadow-2xl border border-gray-200 dark:border-gray-700 w-full max-w-xl p-5 space-y-3"
                  onClick={(e) => e.stopPropagation()}
                >
                  <div className="flex items-center justify-between border-b border-gray-200 dark:border-gray-700 pb-2.5">
                    <div className="flex items-center gap-2">
                      <Mail className="w-4 h-4 text-indigo-600" />
                      <h3 className="text-sm font-bold text-gray-900 dark:text-white">
                        Mail Details
                      </h3>
                    </div>
                    <button
                      type="button"
                      onClick={() => setSelectedMailInfo(null)}
                      className="p-1 rounded-lg hover:bg-gray-100 dark:hover:bg-gray-800 text-gray-500"
                    >
                      <X className="w-4 h-4" />
                    </button>
                  </div>
                  {selectedMailInfo.kind === 'queue' ? (() => {
                    const q = selectedMailInfo.item;
                    const qRecips = Array.isArray(q.recipients) ? q.recipients : [];
                    return (
                      <div className="space-y-2 text-xs text-gray-700 dark:text-gray-300">
                        <div><strong>Form:</strong> {q.formTitle}</div>
                        <div><strong>Status:</strong> <span className="uppercase font-bold text-indigo-600">{q.status || 'active'}</span></div>
                        <div><strong>Schedule:</strong> {q.frequency} at {q.scheduleTime} IST</div>
                        <div><strong>Report Window:</strong> {formatWindowSummary((q.reportWindow || 'yesterday') as TimePeriodKey, q.customStartDate, q.customEndDate)}</div>
                        <div><strong>Timestamp Mode:</strong> {q.timestampMode || 'standard'}</div>
                        {q.nextScheduledTime && (
                          <div><strong>Next Run:</strong> {new Date(q.nextScheduledTime).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata' })} IST</div>
                        )}
                        {q.lastSentAt && (
                          <div><strong>Last Sent:</strong> {new Date(q.lastSentAt).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata' })} IST</div>
                        )}
                        <div><strong>Included Forms:</strong> {Array.isArray(q.formIds) && q.formIds.length > 0 ? `${q.formIds.length} selected form(s)` : 'All accessible forms'}</div>
                        <div>
                          <strong>Recipients ({qRecips.length}):</strong>
                          <div className="mt-1 max-h-28 overflow-y-auto bg-gray-50 dark:bg-gray-800 p-2 rounded-lg space-y-0.5">
                            {qRecips.map((r: any, i: number) => (
                              <div key={i} className="truncate">{r.type === 'email_cc' ? 'CC: ' : 'To: '}{r.value}</div>
                            ))}
                          </div>
                        </div>
                      </div>
                    );
                  })() : (() => {
                    const h = selectedMailInfo.item;
                    return (
                      <div className="space-y-2 text-xs text-gray-700 dark:text-gray-300">
                        <div><strong>Form:</strong> {h.formTitle || 'Report Mail'}</div>
                        <div><strong>Recipient:</strong> {h.recipient || '-'}</div>
                        <div><strong>Channel / Role:</strong> {h.type === 'email_cc' ? 'CC Email' : (h.type || 'email')}</div>
                        <div><strong>Status:</strong> <span className={`uppercase font-bold ${h.status === 'failed' ? 'text-red-600' : 'text-emerald-600'}`}>{h.status || 'sent'}</span></div>
                        {h.sentAt && (
                          <div><strong>Timestamp:</strong> {new Date(h.sentAt).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata' })} IST</div>
                        )}
                        {h.reportWindow && <div><strong>Report Window:</strong> {h.reportWindow}</div>}
                        {h.dataRangeLabel && <div><strong>Data Range:</strong> {h.dataRangeLabel}</div>}
                        {Array.isArray(h.details?.attachments) && h.details.attachments.length > 0 && (
                          <div>
                            <strong>Attachments ({h.details.attachments.length}):</strong>
                            <div className="mt-1 bg-gray-50 dark:bg-gray-800 p-2 rounded-lg space-y-0.5">
                              {h.details.attachments.map((att: string, i: number) => (
                                <div key={i} className="truncate">• {att}</div>
                              ))}
                            </div>
                          </div>
                        )}
                        {(h.errorMessage || h.details?.error) && (
                          <div className="p-2 rounded-lg bg-red-50 dark:bg-red-950/30 border border-red-200 dark:border-red-800 text-red-700 dark:text-red-300">
                            <strong>Error:</strong> {h.errorMessage || h.details?.error}
                          </div>
                        )}
                      </div>
                    );
                  })()}
                </div>
              </div>
            )}
          </div>
        </div>

        {/* Footer */}
        <div className="flex items-center justify-between px-6 py-4.5 border-t border-gray-200 dark:border-gray-700 bg-slate-50/80 dark:bg-gray-800/80">
          <div className="text-xs text-gray-600 dark:text-gray-300 flex items-center gap-2 font-medium">
            <Info className="w-4 h-4 text-emerald-600 shrink-0" />
            <span>Sends automated email with Responses Tab Excel attached to Main To with CC copy.</span>
          </div>

          <div className="flex items-center gap-3">
            <button
              onClick={onClose}
              disabled={isSending}
              className="px-5 py-2.5 text-sm font-semibold text-gray-700 dark:text-gray-300 bg-gray-100 dark:bg-gray-700 rounded-xl hover:bg-gray-200 dark:hover:bg-gray-600 transition-colors"
            >
              Cancel
            </button>
            <button
              onClick={handleSend}
              disabled={isSending || invites.length === 0}
              className="px-6 py-2.5 bg-emerald-600 hover:bg-emerald-700 text-white rounded-xl text-sm font-bold transition-all disabled:opacity-50 disabled:cursor-not-allowed flex items-center gap-2 shadow-xs hover:shadow-md"
            >
              {isSending ? (
                <>
                  <Loader2 className="w-4 h-4 animate-spin" />
                  <span>{sendingStep || 'Generating Excel & Sending...'}</span>
                </>
              ) : (
                <>
                  <Send className="w-4 h-4" />
                  <span>Send Responses Excel ({invites.length})</span>
                </>
              )}
            </button>
          </div>
        </div>
      </div>

      {/* Unified 3-in-1 Report Preview Modal */}
      {unifiedPreview && reportTemplates && (() => {
        const activeItem = unifiedPreview[activeUnifiedTab];
        const isPpt = activeUnifiedTab.includes('ppt') || Boolean(activeItem?.pptSlides && activeItem.pptSlides.length > 0);
        const wb = activeItem?.wb;
        const activeSheetName = wb?.SheetNames?.includes(activePreviewSheet)
          ? activePreviewSheet
          : (wb?.SheetNames?.[0] || '');
        const ws = wb?.Sheets?.[activeSheetName];
        const ref = ws?.['!ref'];
        const range = ref ? XLSX.utils.decode_range(ref) : { s: { r: 0, c: 0 }, e: { r: 0, c: 0 } };
        const merges: Array<{ s: { r: number; c: number }; e: { r: number; c: number } }> = ws?.['!merges'] || [];
        const covered = new Set<string>();
        const mergeTopLeft = new Map<string, { colSpan: number; rowSpan: number }>();
        merges.forEach(m => {
          mergeTopLeft.set(`${m.s.r}:${m.s.c}`, { colSpan: m.e.c - m.s.c + 1, rowSpan: m.e.r - m.s.r + 1 });
          for (let r = m.s.r; r <= m.e.r; r++) {
            for (let c = m.s.c; c <= m.e.c; c++) {
              if (r !== m.s.r || c !== m.s.c) covered.add(`${r}:${c}`);
            }
          }
        });
        const maxRows = Math.min(range.e.r, 150);
        const maxCols = Math.min(range.e.c, 38);
        const slide = isPpt && activeItem?.pptSlides?.length ? (activeItem.pptSlides[activePptSlideIdx] || activeItem.pptSlides[0]) : null;

        return (
          <div className="fixed inset-0 z-[10000] flex items-center justify-center bg-black/70 backdrop-blur-xs p-3 sm:p-5">
            <div className="bg-white dark:bg-gray-900 rounded-2xl shadow-2xl w-full max-w-6xl h-[90vh] flex flex-col overflow-hidden border border-gray-200 dark:border-gray-700">
              {/* Top Bar with 3 Report Tabs */}
              <div className="px-4 sm:px-5 py-3 bg-gray-50 dark:bg-gray-800 border-b border-gray-200 dark:border-gray-700 flex flex-wrap items-center justify-between gap-3 shrink-0">
                <div className="flex items-center gap-1.5 overflow-x-auto">
                  {reportTemplates.map(tpl => {
                    const isTabActive = tpl.id === activeUnifiedTab;
                    const tabIsPpt = tpl.id.includes('ppt');
                    return (
                      <button
                        key={tpl.id}
                        type="button"
                        onClick={() => {
                          setActiveUnifiedTab(tpl.id);
                          setActivePptSlideIdx(0);
                          const nextWb = unifiedPreview[tpl.id]?.wb;
                          if (nextWb?.SheetNames?.length) setActivePreviewSheet(nextWb.SheetNames[0]);
                        }}
                        className={`inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-bold whitespace-nowrap transition-all cursor-pointer ${isTabActive
                          ? tabIsPpt
                            ? 'bg-rose-600 text-white shadow-sm'
                            : 'bg-emerald-600 text-white shadow-sm'
                          : 'bg-white dark:bg-gray-900 text-gray-700 dark:text-gray-200 border border-gray-200 dark:border-gray-700 hover:bg-gray-100 dark:hover:bg-gray-700'
                          }`}
                      >
                        {tabIsPpt ? <FileText className="w-3.5 h-3.5" /> : <FileSpreadsheet className="w-3.5 h-3.5" />}
                        {tpl.label}
                      </button>
                    );
                  })}
                </div>

                <div className="flex items-center gap-2 shrink-0">
                  <span className="hidden md:inline text-xs text-gray-500 dark:text-gray-400 truncate max-w-[220px]">
                    {activeItem?.fileName}
                  </span>
                  <button
                    type="button"
                    onClick={() => handleDownloadUnifiedItem(activeUnifiedTab)}
                    disabled={downloadingPreview}
                    className={`inline-flex items-center gap-1.5 px-3 py-1.5 disabled:opacity-50 text-white rounded-lg text-xs font-bold transition-colors cursor-pointer ${isPpt ? 'bg-rose-600 hover:bg-rose-700' : 'bg-emerald-600 hover:bg-emerald-700'
                      }`}
                  >
                    {downloadingPreview ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Download className="w-3.5 h-3.5" />}
                    {downloadingPreview ? 'Building...' : `Download ${isPpt ? '.pptx' : '.xlsx'}`}
                  </button>
                  <button
                    type="button"
                    onClick={() => setUnifiedPreview(null)}
                    className="p-1.5 text-gray-500 hover:text-gray-800 dark:text-gray-400 dark:hover:text-white rounded-lg hover:bg-gray-200/70 dark:hover:bg-gray-700 cursor-pointer"
                  >
                    <X className="w-5 h-5" />
                  </button>
                </div>
              </div>

              {/* Body: Either PPT Slide View or Excel Sheet View */}
              {isPpt && slide ? (
                <>
                  <div className="flex-1 overflow-auto p-6 bg-gray-200 dark:bg-gray-950 flex items-center justify-center">
                    <PptSlidePreviewCard slide={slide} />
                  </div>
                  <div className="px-4 py-2.5 bg-gray-50 dark:bg-gray-800 border-t border-gray-200 dark:border-gray-700 flex items-center justify-between gap-2 shrink-0">
                    <button
                      type="button"
                      onClick={() => setActivePptSlideIdx(i => Math.max(0, i - 1))}
                      disabled={activePptSlideIdx === 0}
                      className="px-3 py-1 rounded-md text-xs font-bold bg-white dark:bg-gray-900 border border-gray-300 dark:border-gray-700 disabled:opacity-40 cursor-pointer"
                    >
                      ◀ Prev Slide
                    </button>
                    <div className="flex items-center gap-1.5 overflow-x-auto">
                      {(activeItem?.pptSlides || []).map((_, idx) => (
                        <button
                          key={idx}
                          type="button"
                          onClick={() => setActivePptSlideIdx(idx)}
                          className={`px-2.5 py-1 rounded text-xs font-bold cursor-pointer ${idx === activePptSlideIdx ? 'bg-rose-600 text-white' : 'bg-gray-200 dark:bg-gray-700 text-gray-700 dark:text-gray-200'
                            }`}
                        >
                          {idx + 1}
                        </button>
                      ))}
                    </div>
                    <button
                      type="button"
                      onClick={() => setActivePptSlideIdx(i => Math.min((activeItem?.pptSlides?.length || 1) - 1, i + 1))}
                      disabled={activePptSlideIdx >= (activeItem?.pptSlides?.length || 1) - 1}
                      className="px-3 py-1 rounded-md text-xs font-bold bg-white dark:bg-gray-900 border border-gray-300 dark:border-gray-700 disabled:opacity-40 cursor-pointer"
                    >
                      Next Slide ▶
                    </button>
                  </div>
                </>
              ) : (
                <>
                  <div className="flex-1 overflow-auto p-4 bg-gray-100 dark:bg-gray-950 space-y-4">
                    {(ws as any)?.['!chartData'] && (() => {
                      const cd = (ws as any)['!chartData'];
                      const daysArr = Array.from({ length: 31 }, (_, i) => i + 1);
                      const dayVals = daysArr.map(d => Number(cd.dailyTotals?.[d] || 0));
                      const maxDay = Math.max(...dayVals, 5);
                      const topList: Array<{ name: string; qty: number }> = cd.topDefects || [];
                      const maxPareto = Math.max(...topList.map(t => t.qty), 5);
                      const lw = 560, lh = 175, lPadL = 36, lPadR = 16, lPadT = 24, lPadB = 30;
                      const plotW = lw - lPadL - lPadR, plotH = lh - lPadT - lPadB;
                      const points = dayVals.map((v, idx) => ({
                        x: lPadL + (idx / 30) * plotW,
                        y: lPadT + plotH - (v / maxDay) * plotH,
                        v,
                        d: idx + 1
                      }));
                      const polylinePts = points.map(p => `${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(' ');
                      const pw = 560, ph = 175, pPadL = 32, pPadR = 16, pPadT = 26, pPadB = 46;
                      const pPlotW = pw - pPadL - pPadR, pPlotH = ph - pPadT - pPadB;

                      return (
                        <div className="grid grid-cols-1 lg:grid-cols-2 gap-3 bg-white p-3 border border-gray-300 shadow-2xs">
                          <div className="border border-gray-300 p-2 bg-white">
                            <div className="flex items-center justify-between text-[11px] font-bold mb-1">
                              <span className="text-gray-800">{cd.title} — Day wise Trend</span>
                              <span className="text-blue-700">UOM: No of defects</span>
                            </div>
                            <svg viewBox={`0 0 ${lw} ${lh}`} className="w-full h-44">
                              <line x1={lPadL} y1={lPadT} x2={lPadL} y2={lPadT + plotH} stroke="#111827" strokeWidth="1" />
                              <line x1={lPadL} y1={lPadT + plotH} x2={lPadL + plotW} y2={lPadT + plotH} stroke="#111827" strokeWidth="1" />
                              <polyline fill="none" stroke="#ef4444" strokeWidth="2" points={polylinePts} />
                              {points.map(p => (
                                <g key={p.d}>
                                  <circle cx={p.x} cy={p.y} r="2.5" fill="#111827" />
                                  {p.v > 0 && <text x={p.x} y={p.y - 6} textAnchor="middle" fontSize="8.5" fontWeight="bold" fill="#111827">{p.v}</text>}
                                  <text x={p.x} y={lPadT + plotH + 12} textAnchor="middle" fontSize="8" fill="#374151">{p.d}</text>
                                </g>
                              ))}
                            </svg>
                          </div>
                          <div className="border border-gray-300 p-2 bg-white">
                            <div className="text-center text-xs font-bold text-gray-700 mb-1">
                              Top Defect Pareto ({cd.title}) - {cd.monthLabel}
                            </div>
                            <svg viewBox={`0 0 ${pw} ${ph}`} className="w-full h-44">
                              <line x1={pPadL} y1={pPadT} x2={pPadL} y2={pPadT + pPlotH} stroke="#111827" strokeWidth="1" />
                              <line x1={pPadL} y1={pPadT + pPlotH} x2={pPadL + pPlotW} y2={pPadT + pPlotH} stroke="#111827" strokeWidth="1" />
                              {topList.map((item, idx) => {
                                const slotW = pPlotW / Math.max(topList.length, 1);
                                const barW = Math.min(28, slotW * 0.55);
                                const x = pPadL + idx * slotW + (slotW - barW) / 2;
                                const barH = (item.qty / maxPareto) * pPlotH;
                                const y = pPadT + pPlotH - barH;
                                const shortName = item.name.length > 14 ? `${item.name.slice(0, 13)}…` : item.name;
                                return (
                                  <g key={idx}>
                                    <rect x={x} y={y} width={barW} height={barH} fill="#ef4444" />
                                    <text x={x + barW / 2} y={y - 5} textAnchor="middle" fontSize="9" fontWeight="bold" fill="#111827">{item.qty}</text>
                                    <text x={x + barW / 2} y={pPadT + pPlotH + 12} textAnchor="middle" fontSize="7.5" fill="#374151">{shortName}</text>
                                  </g>
                                );
                              })}
                            </svg>
                          </div>
                        </div>
                      );
                    })()}
                    <div className="inline-block min-w-full bg-white shadow-xs border border-gray-300">
                      <table className="border-collapse w-full text-xs font-sans">
                        <tbody>
                          {Array.from({ length: maxRows - range.s.r + 1 }, (_, rOffset) => {
                            const r = range.s.r + rOffset;
                            return (
                              <tr key={r}>
                                {Array.from({ length: maxCols - range.s.c + 1 }, (_, cOffset) => {
                                  const c = range.s.c + cOffset;
                                  const key = `${r}:${c}`;
                                  if (covered.has(key)) return null;
                                  const addr = XLSX.utils.encode_cell({ r, c });
                                  const cell = ws?.[addr];
                                  const span = mergeTopLeft.get(key);
                                  const rawBg = cell?.s?.fill?.fgColor?.rgb;
                                  const bg = rawBg ? `#${String(rawBg).replace(/^FF/i, '')}` : undefined;
                                  const isBold = Boolean(cell?.s?.font?.bold);
                                  const hasBorder = Boolean(cell?.s?.border?.top || cell?.s?.border?.bottom || cell?.s?.border?.left || cell?.s?.border?.right);
                                  const align = cell?.s?.alignment?.horizontal || (typeof cell?.v === 'number' ? 'center' : 'left');
                                  const val = cell?.v !== undefined && cell?.v !== null ? String(cell.v) : '';
                                  return (
                                    <td
                                      key={key}
                                      colSpan={span?.colSpan}
                                      rowSpan={span?.rowSpan}
                                      style={{ backgroundColor: bg, textAlign: align as any }}
                                      className={`px-2.5 py-1.5 whitespace-nowrap ${hasBorder ? 'border border-gray-800' : 'border border-gray-200'} ${isBold ? 'font-bold text-gray-900' : 'text-gray-800'}`}
                                    >
                                      {val || '\u00A0'}
                                    </td>
                                  );
                                })}
                              </tr>
                            );
                          })}
                        </tbody>
                      </table>
                    </div>
                  </div>
                  {wb?.SheetNames?.length > 0 && (
                    <div className="px-4 py-2 bg-gray-50 dark:bg-gray-800 border-t border-gray-200 dark:border-gray-700 flex items-center gap-1.5 overflow-x-auto shrink-0">
                      {wb.SheetNames.map((sName: string) => (
                        <button
                          key={sName}
                          type="button"
                          onClick={() => setActivePreviewSheet(sName)}
                          className={`px-3 py-1.5 rounded-md text-xs font-semibold whitespace-nowrap cursor-pointer ${sName === activeSheetName
                            ? 'bg-white dark:bg-gray-900 text-emerald-700 dark:text-emerald-400 border border-emerald-500 shadow-2xs'
                            : 'text-gray-600 dark:text-gray-300 hover:bg-gray-200/70 dark:hover:bg-gray-700'
                            }`}
                        >
                          {sName}
                        </button>
                      ))}
                    </div>
                  )}
                </>
              )}
            </div>
          </div>
        );
      })()}

      {/* Excel Preview Modal */}
      {previewWorkbook && (() => {
        const ws = previewWorkbook.wb.Sheets[activePreviewSheet] || previewWorkbook.wb.Sheets[previewWorkbook.wb.SheetNames[0]];
        const ref = ws?.['!ref'];
        const range = ref ? XLSX.utils.decode_range(ref) : { s: { r: 0, c: 0 }, e: { r: 0, c: 0 } };
        const merges: Array<{ s: { r: number; c: number }; e: { r: number; c: number } }> = ws?.['!merges'] || [];
        const covered = new Set<string>();
        const mergeTopLeft = new Map<string, { colSpan: number; rowSpan: number }>();
        merges.forEach(m => {
          mergeTopLeft.set(`${m.s.r}:${m.s.c}`, {
            colSpan: m.e.c - m.s.c + 1,
            rowSpan: m.e.r - m.s.r + 1
          });
          for (let r = m.s.r; r <= m.e.r; r++) {
            for (let c = m.s.c; c <= m.e.c; c++) {
              if (r !== m.s.r || c !== m.s.c) covered.add(`${r}:${c}`);
            }
          }
        });

        const maxRows = Math.min(range.e.r, 150);
        const maxCols = Math.min(range.e.c, 25);

        return (
          <div className="fixed inset-0 z-[10000] flex items-center justify-center bg-black/65 backdrop-blur-xs p-3 sm:p-6">
            <div className="bg-white dark:bg-gray-900 rounded-2xl shadow-2xl w-full max-w-6xl h-[88vh] flex flex-col overflow-hidden border border-gray-200 dark:border-gray-700">
              {/* Preview Header */}
              <div className="px-5 py-3.5 bg-gray-50 dark:bg-gray-800 border-b border-gray-200 dark:border-gray-700 flex items-center justify-between gap-3 shrink-0">
                <div className="flex items-center gap-2.5 min-w-0">
                  <FileSpreadsheet className="w-5 h-5 text-emerald-600 shrink-0" />
                  <div className="min-w-0">
                    <h4 className="text-sm font-bold text-gray-900 dark:text-white truncate">
                      Excel Preview — {previewWorkbook.fileName}
                    </h4>
                    <p className="text-xs text-gray-500 dark:text-gray-400">
                      Exact workbook layout that will be attached to the email
                    </p>
                  </div>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  <button
                    type="button"
                    onClick={handleDownloadPreviewExcel}
                    disabled={downloadingPreview}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 text-white rounded-lg text-xs font-bold transition-colors cursor-pointer"
                  >
                    {downloadingPreview ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Download className="w-3.5 h-3.5" />}
                    {downloadingPreview ? 'Building .xlsx...' : 'Download .xlsx'}
                  </button>
                  <button
                    type="button"
                    onClick={() => setPreviewWorkbook(null)}
                    className="p-1.5 text-gray-500 hover:text-gray-800 dark:text-gray-400 dark:hover:text-white rounded-lg hover:bg-gray-200/70 dark:hover:bg-gray-700 cursor-pointer"
                  >
                    <X className="w-5 h-5" />
                  </button>
                </div>
              </div>

              {/* Spreadsheet Grid */}
              <div className="flex-1 overflow-auto p-4 bg-gray-100 dark:bg-gray-950 space-y-4">
                {(ws as any)?.['!chartData'] && (() => {
                  const cd = (ws as any)['!chartData'];
                  const daysArr = Array.from({ length: 31 }, (_, i) => i + 1);
                  const dayVals = daysArr.map(d => Number(cd.dailyTotals?.[d] || 0));
                  const maxDay = Math.max(...dayVals, 5);
                  const topList: Array<{ name: string; qty: number }> = cd.topDefects || [];
                  const maxPareto = Math.max(...topList.map(t => t.qty), 5);

                  // SVG Line Chart coordinates (width 560, height 180)
                  const lw = 560, lh = 175, lPadL = 36, lPadR = 16, lPadT = 24, lPadB = 30;
                  const plotW = lw - lPadL - lPadR;
                  const plotH = lh - lPadT - lPadB;
                  const points = dayVals.map((v, idx) => {
                    const x = lPadL + (idx / 30) * plotW;
                    const y = lPadT + plotH - (v / maxDay) * plotH;
                    return { x, y, v, d: idx + 1 };
                  });
                  const polylinePts = points.map(p => `${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(' ');

                  // SVG Pareto Bar Chart coordinates
                  const pw = 560, ph = 175, pPadL = 32, pPadR = 16, pPadT = 26, pPadB = 46;
                  const pPlotW = pw - pPadL - pPadR;
                  const pPlotH = ph - pPadT - pPadB;

                  return (
                    <div className="grid grid-cols-1 lg:grid-cols-2 gap-3 bg-white p-3 border border-gray-300 shadow-2xs">
                      {/* Left: Day wise Trend */}
                      <div className="border border-gray-300 p-2 bg-white">
                        <div className="flex items-center justify-between text-[11px] font-bold mb-1">
                          <span className="text-gray-800">{cd.title} — Day wise Trend</span>
                          <span className="text-blue-700">UOM: No of defects</span>
                        </div>
                        <svg viewBox={`0 0 ${lw} ${lh}`} className="w-full h-44">
                          <line x1={lPadL} y1={lPadT} x2={lPadL} y2={lPadT + plotH} stroke="#111827" strokeWidth="1" />
                          <line x1={lPadL} y1={lPadT + plotH} x2={lPadL + plotW} y2={lPadT + plotH} stroke="#111827" strokeWidth="1" />
                          <polyline fill="none" stroke="#ef4444" strokeWidth="2" points={polylinePts} />
                          {points.map(p => (
                            <g key={p.d}>
                              <circle cx={p.x} cy={p.y} r="2.5" fill="#111827" />
                              {p.v > 0 && (
                                <text x={p.x} y={p.y - 6} textAnchor="middle" fontSize="8.5" fontWeight="bold" fill="#111827">
                                  {p.v}
                                </text>
                              )}
                              <text x={p.x} y={lPadT + plotH + 12} textAnchor="middle" fontSize="8" fill="#374151">
                                {p.d}
                              </text>
                            </g>
                          ))}
                          <text x={lPadL + plotW / 2} y={lh - 3} textAnchor="middle" fontSize="9.5" fontWeight="bold" fill="#111827">
                            Day wise Trend
                          </text>
                        </svg>
                      </div>

                      {/* Right: Top Defect Pareto */}
                      <div className="border border-gray-300 p-2 bg-white">
                        <div className="text-center text-xs font-bold text-gray-700 mb-1">
                          Top Defect Pareto ({cd.title}) - {cd.monthLabel}
                        </div>
                        <svg viewBox={`0 0 ${pw} ${ph}`} className="w-full h-44">
                          <line x1={pPadL} y1={pPadT} x2={pPadL} y2={pPadT + pPlotH} stroke="#111827" strokeWidth="1" />
                          <line x1={pPadL} y1={pPadT + pPlotH} x2={pPadL + pPlotW} y2={pPadT + pPlotH} stroke="#111827" strokeWidth="1" />
                          {topList.map((item, idx) => {
                            const slotW = pPlotW / Math.max(topList.length, 1);
                            const barW = Math.min(28, slotW * 0.55);
                            const x = pPadL + idx * slotW + (slotW - barW) / 2;
                            const barH = (item.qty / maxPareto) * pPlotH;
                            const y = pPadT + pPlotH - barH;
                            const shortName = item.name.length > 14 ? `${item.name.slice(0, 13)}…` : item.name;
                            return (
                              <g key={idx}>
                                <rect x={x} y={y} width={barW} height={barH} fill="#ef4444" />
                                <text x={x + barW / 2} y={y - 5} textAnchor="middle" fontSize="9" fontWeight="bold" fill="#111827">
                                  {item.qty}
                                </text>
                                <text x={x + barW / 2} y={pPadT + pPlotH + 12} textAnchor="middle" fontSize="7.5" fill="#374151">
                                  {shortName}
                                </text>
                              </g>
                            );
                          })}
                        </svg>
                      </div>
                    </div>
                  );
                })()}
                <div className="inline-block min-w-full bg-white shadow-xs border border-gray-300">
                  <table className="border-collapse w-full text-xs font-sans">
                    <tbody>
                      {Array.from({ length: maxRows - range.s.r + 1 }, (_, rOffset) => {
                        const r = range.s.r + rOffset;
                        return (
                          <tr key={r}>
                            {Array.from({ length: maxCols - range.s.c + 1 }, (_, cOffset) => {
                              const c = range.s.c + cOffset;
                              const key = `${r}:${c}`;
                              if (covered.has(key)) return null;
                              const addr = XLSX.utils.encode_cell({ r, c });
                              const cell = ws?.[addr];
                              const span = mergeTopLeft.get(key);
                              const rawBg = cell?.s?.fill?.fgColor?.rgb;
                              const bg = rawBg ? `#${String(rawBg).replace(/^FF/i, '')}` : undefined;
                              const isBold = Boolean(cell?.s?.font?.bold);
                              const hasBorder = Boolean(cell?.s?.border?.top || cell?.s?.border?.bottom || cell?.s?.border?.left || cell?.s?.border?.right);
                              const align = cell?.s?.alignment?.horizontal || (typeof cell?.v === 'number' ? 'center' : 'left');
                              const val = cell?.v !== undefined && cell?.v !== null ? String(cell.v) : '';

                              return (
                                <td
                                  key={key}
                                  colSpan={span?.colSpan}
                                  rowSpan={span?.rowSpan}
                                  style={{
                                    backgroundColor: bg,
                                    textAlign: align as any,
                                  }}
                                  className={`px-2.5 py-1.5 whitespace-nowrap ${hasBorder ? 'border border-gray-800' : 'border border-gray-200'
                                    } ${isBold ? 'font-bold text-gray-900' : 'text-gray-800'}`}
                                >
                                  {val || '\u00A0'}
                                </td>
                              );
                            })}
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              </div>

              {/* Excel Sheet Tabs Footer */}
              <div className="px-4 py-2 bg-gray-50 dark:bg-gray-800 border-t border-gray-200 dark:border-gray-700 flex items-center gap-1.5 overflow-x-auto shrink-0">
                {previewWorkbook.wb.SheetNames.map((sName: string) => {
                  const isActive = sName === activePreviewSheet;
                  return (
                    <button
                      key={sName}
                      type="button"
                      onClick={() => setActivePreviewSheet(sName)}
                      className={`px-3 py-1.5 rounded-md text-xs font-semibold whitespace-nowrap transition-colors cursor-pointer ${isActive
                        ? 'bg-white dark:bg-gray-900 text-emerald-700 dark:text-emerald-400 border border-emerald-500 shadow-2xs'
                        : 'text-gray-600 dark:text-gray-300 hover:bg-gray-200/70 dark:hover:bg-gray-700'
                        }`}
                    >
                      {sName}
                    </button>
                  );
                })}
              </div>
            </div>
          </div>
        );
      })()}

      {/* PowerPoint Slide-by-Slide Preview Modal */}
      {previewPpt && previewPpt.slides.length > 0 && (() => {
        const slide = previewPpt.slides[activePptSlideIdx] || previewPpt.slides[0];
        return (
          <div className="fixed inset-0 z-[10000] flex items-center justify-center bg-black/65 backdrop-blur-xs p-3 sm:p-6">
            <div className="bg-white dark:bg-gray-900 rounded-2xl shadow-2xl w-full max-w-5xl h-[88vh] flex flex-col overflow-hidden border border-gray-200 dark:border-gray-700">
              {/* PPT Preview Header */}
              <div className="px-5 py-3.5 bg-gray-50 dark:bg-gray-800 border-b border-gray-200 dark:border-gray-700 flex items-center justify-between gap-3 shrink-0">
                <div className="flex items-center gap-2.5 min-w-0">
                  <FileText className="w-5 h-5 text-rose-600 shrink-0" />
                  <div className="min-w-0">
                    <h4 className="text-sm font-bold text-gray-900 dark:text-white truncate">
                      PowerPoint Preview — {previewPpt.fileName}
                    </h4>
                    <p className="text-xs text-gray-500 dark:text-gray-400">
                      Slide {activePptSlideIdx + 1} of {previewPpt.slides.length}
                    </p>
                  </div>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  <button
                    type="button"
                    onClick={handleDownloadPpt}
                    disabled={downloadingPreview}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-rose-600 hover:bg-rose-700 disabled:opacity-50 text-white rounded-lg text-xs font-bold transition-colors cursor-pointer"
                  >
                    {downloadingPreview ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Download className="w-3.5 h-3.5" />}
                    {downloadingPreview ? 'Building .pptx...' : 'Download .pptx'}
                  </button>
                  <button
                    type="button"
                    onClick={() => setPreviewPpt(null)}
                    className="p-1.5 text-gray-500 hover:text-gray-800 dark:text-gray-400 dark:hover:text-white rounded-lg hover:bg-gray-200/70 dark:hover:bg-gray-700 cursor-pointer"
                  >
                    <X className="w-5 h-5" />
                  </button>
                </div>
              </div>

              {/* Active 16:9 Slide Canvas */}
              <div className="flex-1 overflow-auto p-6 bg-gray-200 dark:bg-gray-950 flex items-center justify-center">
                <PptSlidePreviewCard slide={slide} />
              </div>

              {/* Slide Navigation Footer */}
              <div className="px-4 py-2.5 bg-gray-50 dark:bg-gray-800 border-t border-gray-200 dark:border-gray-700 flex items-center justify-between gap-2 shrink-0">
                <button
                  type="button"
                  onClick={() => setActivePptSlideIdx(i => Math.max(0, i - 1))}
                  disabled={activePptSlideIdx === 0}
                  className="px-3 py-1 rounded-md text-xs font-bold bg-white dark:bg-gray-900 border border-gray-300 dark:border-gray-700 disabled:opacity-40 cursor-pointer"
                >
                  ◀ Prev Slide
                </button>
                <div className="flex items-center gap-1.5 overflow-x-auto">
                  {previewPpt.slides.map((_, idx) => (
                    <button
                      key={idx}
                      type="button"
                      onClick={() => setActivePptSlideIdx(idx)}
                      className={`px-2.5 py-1 rounded text-xs font-bold cursor-pointer ${idx === activePptSlideIdx
                        ? 'bg-rose-600 text-white'
                        : 'bg-gray-200 dark:bg-gray-700 text-gray-700 dark:text-gray-200'
                        }`}
                    >
                      {idx + 1}
                    </button>
                  ))}
                </div>
                <button
                  type="button"
                  onClick={() => setActivePptSlideIdx(i => Math.min(previewPpt.slides.length - 1, i + 1))}
                  disabled={activePptSlideIdx >= previewPpt.slides.length - 1}
                  className="px-3 py-1 rounded-md text-xs font-bold bg-white dark:bg-gray-900 border border-gray-300 dark:border-gray-700 disabled:opacity-40 cursor-pointer"
                >
                  Next Slide ▶
                </button>
              </div>
            </div>
          </div>
        );
      })()}

      {/* Toast Notification */}
      {toast && (
        <div
          className={`fixed bottom-5 right-5 px-5 py-3 rounded-xl shadow-2xl text-white text-sm font-bold z-[99999] flex items-center gap-2.5 animate-in slide-in-from-bottom-2 duration-200 ${toast.type === 'success'
            ? 'bg-emerald-600'
            : toast.type === 'error'
              ? 'bg-rose-600'
              : 'bg-indigo-600'
            }`}
        >
          {toast.type === 'success' && <CheckCircle className="w-5 h-5 text-white shrink-0" />}
          {toast.type === 'error' && <AlertCircle className="w-5 h-5 text-white shrink-0" />}
          <span>{toast.message}</span>
        </div>
      )}
    </div>
  );
};

export default ShareAnalyticsModal;