import React, { useState, useEffect, useMemo, useRef } from 'react';
import {
  Calendar,
  ArrowUp,
  ArrowUpRight,
  ArrowRight,
  ArrowDown,
  CheckCircle2,
  AlertTriangle,
  Award,
  BarChart3,
  RefreshCw,
  Search,
  FileSpreadsheet,
  ArrowLeft,
  List,
  Eye,
  FileText,
  Clock,
  Layers,
  LayoutGrid,
  ChevronDown,
  ChevronRight,
  X,
  Filter,
  Users,
  PieChart as PieChartIcon,
  Wrench,
  Mail
} from 'lucide-react';
import * as XLSX from 'xlsx-js-style';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { Chart as ChartJS, ArcElement, Tooltip as ChartTooltip, Legend as ChartLegend } from 'chart.js';
import { Doughnut } from 'react-chartjs-2';
import { apiClient } from '../../api/client';
import { OverallResponsesTable } from './OverallResponsesTable';
import FormAnalyticsDashboard from './FormAnalyticsDashboard';
import { CombinedDashboard } from './CombinedDashboard';
import PerformanceTable from '../PerformanceTable';
import ShareAnalyticsModal from './ShareAnalyticsModal';
import { buildDailyReportWorkbook, buildDailyReportBase64WithPhotos } from '../../utils/dailyReportExcel';
import { buildDefectTrackerWorkbook, buildDefectTrackerBase64WithCharts } from '../../utils/defectTrackerExcel';
import { buildDefectTrackPpt } from '../../utils/defectTrackPpt';
import { buildAttendanceReportWorkbook } from '../../utils/attendanceReportExcel';

ChartJS.register(ArcElement, ChartTooltip, ChartLegend);

interface InspectorSummary {
  name: string;
  totalChecked: number;
  acceptCount: number;
  defectCount: number;
  acceptRate: number;
  defectRate: number;
  performanceStatus: string;
  tier: 'exemplary' | 'exceeded' | 'met' | 'partially-met';
  arrow: 'up' | 'up-right' | 'right' | 'down';
  biwAcceptCount: number;
  biwDefectCount: number;
  biwAcceptRate: number;
  biwDefectRate: number;
  rework1Count: number;
  topDefects?: Array<{ name: string; count: number }>;
}

interface DefectItem {
  name: string;
  count: number;
}

interface DailyTrendItem {
  date: string;
  totalChecked: number;
  acceptCount: number;
  defectCount: number;
  reworkCount: number;
  passRate: number;
}

interface DailySubmitterItem {
  submitterName: string;
  biwCount: number;
  biwAccepted?: number;
  biwRejected?: number;
  biwReworked?: number;
  tvsCount: number;
  tvsAccepted?: number;
  tvsRejected?: number;
  tvsReworked?: number;
}

interface DailyReviewerItem {
  reviewerName: string;
  biwCount: number;
  biwAccepted?: number;
  biwRejected?: number;
  biwReworked?: number;
  tvsCount: number;
  tvsAccepted?: number;
  tvsRejected?: number;
  tvsReworked?: number;
  submitters?: DailySubmitterItem[];
}

interface DailyReviewEntryItem {
  date: string;
  biwTotal: number;
  biwAccepted?: number;
  biwRejected?: number;
  biwReworked?: number;
  tvsTotal: number;
  tvsAccepted?: number;
  tvsRejected?: number;
  tvsReworked?: number;
  forms: Array<{
    formId?: string;
    formTitle: string;
    tenantName?: string;
    biwCount: number;
    biwAccepted?: number;
    biwRejected?: number;
    biwReworked?: number;
    tvsCount: number;
    tvsAccepted?: number;
    tvsRejected?: number;
    tvsReworked?: number;
    reviewers?: DailyReviewerItem[];
  }>;
  tenants?: Array<{
    tenantName: string;
    biwCount: number;
    biwAccepted?: number;
    biwRejected?: number;
    biwReworked?: number;
    tvsCount: number;
    tvsAccepted?: number;
    tvsRejected?: number;
    tvsReworked?: number;
    reviewers?: DailyReviewerItem[];
  }>;
}

interface RawResponse {
  id: string;
  chassisNumber: string;
  submittedBy: string;
  date: string;
  status: string;
  biwReviewStatus: string;
  defects: string[];
  formTitle?: string;
  chassisVin?: string;
  partDescription?: string;
}

export interface FormSummaryItem {
  id: string;
  _id: string;
  title: string;
  isChildForm?: boolean;
  parentFormId?: string | null;
  parentFormTitle?: string | null;
  childForms?: any[];
  totalChecked: number;
  acceptCount: number;
  defectCount: number;
  rework1Count: number;
  biwAcceptCount: number;
  biwDefectCount: number;
  acceptRate: number;
  defectRate: number;
  totalInspectors: number;
  lastInspectionDate: string | null;
}

interface SummaryData {
  summary: {
    totalChecked: number;
    masterTotalChecked?: number;
    totalAccepted: number;
    totalDefects: number;
    totalRework1: number;
    overallAcceptRate: number;
    overallDefectRate: number;
    totalInspectors: number;
    exemplaryCount: number;
    exceededCount: number;
    metCount: number;
    partiallyMetCount: number;
  };
  formsSummary?: FormSummaryItem[];
  formOptions: Array<{
    id: string;
    _id?: string;
    title: string;
    totalChecked?: number;
    activeChecked?: number;
    masterTotal?: number;
    isChildForm?: boolean;
    parentFormId?: string | null;
    parentFormTitle?: string | null;
  }>;
  inspectors: InspectorSummary[];
  defectBreakdown: DefectItem[];
  dailyTrends: DailyTrendItem[];
  dailyReviewEntries?: DailyReviewEntryItem[];
  rawResponses: RawResponse[];
}

// ─── Module-level SWR Cache with SessionStorage for 0ms Instant Loading ──────
const qualitySummaryClientCache = new Map<string, {
  data: any;
  timestamp: number;
}>();

const SWR_STORAGE_KEY_PREFIX = 'quality_summary_swr_v31_';

const isValidSummaryData = (item: any): boolean => {
  const d = item?.data || item;
  if (!d || !d.summary) return false;
  const fo = d.formOptions;
  const fs = d.formsSummary;
  return (Array.isArray(fo) && fo.length > 0) || (Array.isArray(fs) && fs.length > 0);
};

const getClientCachedData = (key: string) => {
  const mem = qualitySummaryClientCache.get(key);
  if (mem && isValidSummaryData(mem) && Date.now() - mem.timestamp < 86400000) return mem;

  try {
    const raw = sessionStorage.getItem(`${SWR_STORAGE_KEY_PREFIX}${key}`) || localStorage.getItem(`${SWR_STORAGE_KEY_PREFIX}${key}`);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (parsed && isValidSummaryData(parsed) && Date.now() - parsed.timestamp < 86400000) {
        qualitySummaryClientCache.set(key, parsed);
        return parsed;
      }
    }
  } catch (_) { }
  return null;
};

const getLastGoodCachedData = () => {
  const mem = qualitySummaryClientCache.get('last_good');
  if (mem && isValidSummaryData(mem) && Date.now() - mem.timestamp < 7 * 86400000) return mem;

  try {
    const raw = sessionStorage.getItem(`${SWR_STORAGE_KEY_PREFIX}last_good`) || localStorage.getItem(`${SWR_STORAGE_KEY_PREFIX}last_good`);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (parsed && isValidSummaryData(parsed) && Date.now() - parsed.timestamp < 7 * 86400000) {
        qualitySummaryClientCache.set('last_good', parsed);
        return parsed;
      }
    }
  } catch (_) { }
  return null;
};

const setClientCachedData = (key: string, data: any) => {
  if (!isValidSummaryData(data)) return;
  const entry = { data, timestamp: Date.now() };
  qualitySummaryClientCache.set(key, entry);
  qualitySummaryClientCache.set('last_good', entry);
  try {
    const json = JSON.stringify(entry);
    sessionStorage.setItem(`${SWR_STORAGE_KEY_PREFIX}${key}`, json);
    sessionStorage.setItem(`${SWR_STORAGE_KEY_PREFIX}last_good`, json);
    localStorage.setItem(`${SWR_STORAGE_KEY_PREFIX}${key}`, json);
    localStorage.setItem(`${SWR_STORAGE_KEY_PREFIX}last_good`, json);
  } catch (_) { }
};

export const QualityDashboard: React.FC = () => {
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();

  // Multi-form selection state initialized from URL query params (e.g. ?formIds=... or ?formId=...)
  const initialFormIds = useMemo(() => {
    const raw = searchParams.get('formIds') || searchParams.get('formId');
    if (raw && raw !== 'all') {
      return raw.split(',').map(s => s.trim()).filter(Boolean);
    }
    return [];
  }, []);

  const [activeTab, setActiveTab] = useState<'tvs' | 'biw' | 'daily' | 'data' | 'overall' | 'form-dashboard' | 'form-responses' | 'combined-dashboard' | 'performance-table'>(() => {
    if (initialFormIds.length === 1) return 'form-dashboard';
    if (initialFormIds.length > 1) return 'combined-dashboard';
    return 'data';
  });
  const [showMailModal, setShowMailModal] = useState(false);
  const [dateRange, setDateRange] = useState<string>(() => {
    try {
      const param = searchParams.get('dateRange') || searchParams.get('range') || searchParams.get('days');
      if (param && ['all', 'today', '7d', '30d', '60d', '90d', 'this_month', 'last_month', 'cycle_24', 'custom'].includes(param)) {
        return param;
      }
      const stored = sessionStorage.getItem('quality_dashboard_date_range');
      if (stored && ['all', 'today', '7d', '30d', '60d', '90d', 'this_month', 'last_month', 'cycle_24', 'custom'].includes(stored)) {
        return stored;
      }
    } catch (_) { }
    return '30d';
  });
  const [selectedFormIds, setSelectedFormIds] = useState<string[]>(initialFormIds);
  const [isFormDropdownOpen, setIsFormDropdownOpen] = useState<boolean>(false);
  const [formSearchQuery, setFormSearchQuery] = useState<string>('');
  const formDropdownRef = useRef<HTMLDivElement>(null);

  // Preserve all available forms and counts across filtered fetches
  const masterFormsSummaryRef = useRef<any[] | null>(null);
  const currentRequestIdRef = useRef<number>(0);
  const [availableFormOptions, setAvailableFormOptions] = useState<Array<{ id: string; _id?: string; title: string; totalChecked?: number; activeChecked?: number; masterTotal?: number; isChildForm?: boolean; parentFormId?: string | null; parentFormTitle?: string | null }>>(() => {
    try {
      const sortedFormKey = [...initialFormIds].sort().join(',');
      const cacheKey = `v22_${sortedFormKey}__`;
      const cached = getClientCachedData(cacheKey);
      if (cached?.data?.formOptions) return cached.data.formOptions;
    } catch (_) { }
    return [];
  });
  const [customStartDate, setCustomStartDate] = useState<string>(() => {
    try {
      return searchParams.get('startDate') || sessionStorage.getItem('quality_dashboard_custom_start') || '';
    } catch (_) {
      return '';
    }
  });
  const [customEndDate, setCustomEndDate] = useState<string>(() => {
    try {
      return searchParams.get('endDate') || sessionStorage.getItem('quality_dashboard_custom_end') || '';
    } catch (_) {
      return '';
    }
  });
  const [searchInspector, setSearchInspector] = useState<string>('');
  const [dataPage, setDataPage] = useState<number>(1);
  const dataItemsPerPage = 100;
  const [dataViewMode, setDataViewMode] = useState<'cards' | 'table' | 'raw'>('cards');
  const [searchForm, setSearchForm] = useState<string>('');
  const [overallDispatchFilter, setOverallDispatchFilter] = useState<'all' | 'dispatched' | 'pending'>('all');
  const [overallStatusFilter, setOverallStatusFilter] = useState<string>('all');
  const [overallBiwFilter, setOverallBiwFilter] = useState<string>('all');
  const [loading, setLoading] = useState<boolean>(false);
  const [loadingProgress, setLoadingProgress] = useState<number>(0);
  const progressIntervalRef = useRef<any>(null);
  const safetyTimeoutRef = useRef<any>(null);
  const [error, setError] = useState<string | null>(null);
  const [data, setData] = useState<SummaryData | null>(() => {
    try {
      const cached = getLastGoodCachedData();
      return cached ? cached.data : null;
    } catch (_) {
      return null;
    }
  });
  const [, setLoadTimeMs] = useState<number | null>(null);
  const [elapsedMs, setElapsedMs] = useState<number>(0);

  // Master available forms memo
  const allAvailableForms = useMemo(() => {
    let list: any[] = [];
    if (data?.formOptions && data.formOptions.length > 0) {
      list = data.formOptions;
    } else if (data?.formsSummary && data.formsSummary.length > 0) {
      list = data.formsSummary.map((f: any) => ({
        id: f.id || f._id,
        _id: f._id || f.id,
        title: f.title || 'Untitled Form',
        totalChecked: f.totalChecked || 0,
        activeChecked: f.totalChecked || 0,
        masterTotal: f.masterTotal || f.totalChecked || 0,
        isChildForm: Boolean(f.isChildForm || f.parentFormId),
        parentFormId: f.parentFormId || null,
        parentFormTitle: f.parentFormTitle || null
      }));
    } else if (availableFormOptions.length > 0) {
      list = availableFormOptions;
    }
    return list.filter((f: any) => {
      if (!f) return false;
      const title = (f.title || '').trim().toLowerCase();
      // Purge empty draft copy forms and deleted/inactive forms from analytics
      if (title.includes('(copy)') && (!f.totalChecked || f.totalChecked === 0) && (!f.masterTotal || f.masterTotal === 0)) return false;
      if (f.isDeleted === true || f.isActive === false) return false;
      return true;
    });
  }, [availableFormOptions, data?.formOptions, data?.formsSummary]);

  // Master cache map to preserve known form stats and eliminate 0 units flicker
  const formsCacheMapRef = useRef<Map<string, any>>(new Map());

  // Whenever data.formsSummary arrives or updates, store all non-zero form summaries in formsCacheMapRef
  useEffect(() => {
    if (data?.formsSummary && Array.isArray(data.formsSummary)) {
      data.formsSummary.forEach((f: any) => {
        if ((f.totalChecked || 0) > 0) {
          if (f.id) formsCacheMapRef.current.set(String(f.id), f);
          if (f._id) formsCacheMapRef.current.set(String(f._id), f);
        }
      });
    }
  }, [data?.formsSummary]);

  // Real forms summary directly reflecting active date filter response data
  const enrichedFormsSummary = useMemo(() => {
    const baseList = (data?.formsSummary && data.formsSummary.length > 0)
      ? data.formsSummary
      : (masterFormsSummaryRef.current || []);

    return baseList;
  }, [data?.formsSummary]);

  // Handle date range change and persist across sessions and route transitions
  const handleDateRangeChange = (val: string) => {
    setDateRange(val);
    try {
      sessionStorage.setItem('quality_dashboard_date_range', val);
    } catch (_) { }

    setSearchParams(prev => {
      const next = new URLSearchParams(prev);
      if (val !== '30d') {
        next.set('dateRange', val);
      } else {
        next.delete('dateRange');
      }
      if (val !== 'custom') {
        next.delete('startDate');
        next.delete('endDate');
      }
      return next;
    }, { replace: true });

    if (val === 'custom') {
      const today = new Date();
      const end = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}-${String(today.getDate()).padStart(2, '0')}`;
      const past = new Date(today);
      past.setDate(past.getDate() - 30);
      const start = `${past.getFullYear()}-${String(past.getMonth() + 1).padStart(2, '0')}-${String(past.getDate()).padStart(2, '0')}`;
      const effectiveStart = (!customStartDate || customStartDate === end) ? start : customStartDate;
      const effectiveEnd = !customEndDate ? end : customEndDate;
      setCustomStartDate(effectiveStart);
      setCustomEndDate(effectiveEnd);
      try {
        sessionStorage.setItem('quality_dashboard_custom_start', effectiveStart);
        sessionStorage.setItem('quality_dashboard_custom_end', effectiveEnd);
      } catch (_) { }
      setSearchParams(prev => {
        const next = new URLSearchParams(prev);
        next.set('dateRange', 'custom');
        next.set('startDate', effectiveStart);
        next.set('endDate', effectiveEnd);
        return next;
      }, { replace: true });
    }
  };

  // Synchronize selected forms with URL search params
  const updateSelectedForms = (newIds: string[]) => {
    setSelectedFormIds(newIds);
    setSearchParams(prev => {
      const next = new URLSearchParams(prev);
      if (newIds.length > 0) {
        next.set('formIds', newIds.join(','));
      } else {
        next.delete('formIds');
        next.delete('formId');
      }
      if (dateRange && dateRange !== '30d') {
        next.set('dateRange', dateRange);
      }
      return next;
    }, { replace: true });
  };

  // Sync selectedFormIds and dateRange whenever URL search parameters change externally
  useEffect(() => {
    const raw = searchParams.get('formIds') || searchParams.get('formId');
    if (raw && raw !== 'all') {
      const ids = raw.split(',').map(s => s.trim()).filter(Boolean);
      setSelectedFormIds(prev => {
        if (prev.length === ids.length && prev.every((id, i) => id === ids[i])) return prev;
        return ids;
      });
    } else if (!raw || raw === 'all') {
      setSelectedFormIds(prev => prev.length === 0 ? prev : []);
    }

    const rawRange = searchParams.get('dateRange') || searchParams.get('range') || searchParams.get('days');
    if (rawRange && rawRange !== dateRange && ['all', 'today', '7d', '30d', '60d', '90d', 'this_month', 'last_month', 'cycle_24', 'custom'].includes(rawRange)) {
      setDateRange(rawRange);
      try { sessionStorage.setItem('quality_dashboard_date_range', rawRange); } catch (_) { }
    }
  }, [searchParams]);

  // Filter forms list by search query AND selectedFormIds
  const filteredForms = useMemo(() => {
    if (!enrichedFormsSummary) return [];
    let list = enrichedFormsSummary;
    if (selectedFormIds.length > 0) {
      list = list.filter((f: any) => selectedFormIds.includes(f.id) || (f._id && selectedFormIds.includes(f._id)));
    }
    if (!searchForm.trim()) return list;
    const q = (searchForm || '').toLowerCase().trim();
    return list.filter((f: any) => String(f.title || '').toLowerCase().includes(q));
  }, [enrichedFormsSummary, selectedFormIds, searchForm]);

  // BIW Tab State and Form-Related Data Memos
  const [biwInspectorSearch, setBiwInspectorSearch] = useState<string>('');
  const [timestampMode, setTimestampMode] = useState<'standard' | 'responsive'>('standard');
  const [reviewBreakdownTab, setReviewBreakdownTab] = useState<'forms' | 'tenants'>('forms');
  const [expandedReviewRows, setExpandedReviewRows] = useState<Record<string, boolean>>({});

  const biwFormItems = useMemo(() => {
    if (!enrichedFormsSummary) return [];
    if (selectedFormIds.length === 0) return enrichedFormsSummary;
    return enrichedFormsSummary.filter((f: any) => selectedFormIds.includes(f.id) || (f._id && selectedFormIds.includes(f._id)));
  }, [enrichedFormsSummary, selectedFormIds]);

  const biwOverallSummary = useMemo(() => {
    const totalAccept = biwFormItems.reduce((sum: number, f: any) => sum + (f.biwAcceptCount || 0), 0);
    const totalDefect = biwFormItems.reduce((sum: number, f: any) => sum + (f.biwDefectCount || 0), 0);
    const totalReviewed = totalAccept + totalDefect;
    const rate = totalReviewed > 0 ? Math.round((totalAccept / totalReviewed) * 10000) / 100 : 0;
    return { totalAccept, totalDefect, totalReviewed, rate };
  }, [biwFormItems]);

  const biwInspectors = useMemo(() => {
    if (!data?.inspectors) return [];
    const inspectorSet = new Set<string>();
    (biwFormItems || []).forEach((f: any) => {
      (f.inspectors || []).forEach((n: string) => { if (n) inspectorSet.add(n.toLowerCase().trim()); });
    });
    const pool = (selectedFormIds.length > 0 && inspectorSet.size > 0)
      ? data.inspectors.filter(i => inspectorSet.has(String(i.name || '').toLowerCase().trim()))
      : data.inspectors;
    const filtered = pool.filter(insp => (insp.biwAcceptCount > 0 || insp.biwDefectCount > 0));
    const sorted = [...filtered].sort((a, b) => (b.biwAcceptRate - a.biwAcceptRate) || (b.biwAcceptCount - a.biwAcceptCount) || (a.biwDefectCount - b.biwDefectCount) || ((b.totalChecked || 0) - (a.totalChecked || 0)));
    if (!biwInspectorSearch.trim()) return sorted;
    const q = biwInspectorSearch.toLowerCase().trim();
    return sorted.filter(insp => insp.name.toLowerCase().includes(q));
  }, [data?.inspectors, biwFormItems, selectedFormIds, biwInspectorSearch]);

  // TVS Tab State and Form-Related Data Memos
  const [tvsInspectorSearch, setTvsInspectorSearch] = useState<string>('');
  const [tvsInspectorViewMode, setTvsInspectorViewMode] = useState<'cards' | 'table'>('cards');

  const tvsFormItems = useMemo(() => {
    if (!enrichedFormsSummary) return [];
    if (selectedFormIds.length === 0) return enrichedFormsSummary;
    return enrichedFormsSummary.filter((f: any) => selectedFormIds.includes(f.id) || (f._id && selectedFormIds.includes(f._id)));
  }, [enrichedFormsSummary, selectedFormIds]);

  const tvsOverallSummary = useMemo(() => {
    const totalAccept = tvsFormItems.reduce((sum: number, f: any) => sum + (f.tvsAcceptCount || 0), 0);
    const totalReject = tvsFormItems.reduce((sum: number, f: any) => sum + (f.tvsRejectCount || 0), 0);
    const totalRework = tvsFormItems.reduce((sum: number, f: any) => sum + (f.tvsReworkCount || 0), 0);
    const totalDefect = totalReject + totalRework;
    const totalReviewed = tvsFormItems.reduce((sum: number, f: any) => sum + (f.tvsReviewedCount || 0), 0) || (totalAccept + totalDefect);
    const rate = totalReviewed > 0 ? Math.round((totalAccept / totalReviewed) * 10000) / 100 : 0;
    return { totalAccept, totalReject, totalRework, totalDefect, totalReviewed, rate };
  }, [tvsFormItems]);

  const tvsInspectors = useMemo(() => {
    if (!data?.inspectors) return [];
    const inspectorSet = new Set<string>();
    (tvsFormItems || []).forEach((f: any) => {
      (f.inspectors || []).forEach((n: string) => { if (n) inspectorSet.add(n.toLowerCase().trim()); });
    });
    const pool = (selectedFormIds.length > 0 && inspectorSet.size > 0)
      ? data.inspectors.filter(i => inspectorSet.has(String(i.name || '').toLowerCase().trim()))
      : data.inspectors;
    const mapped = pool.map(insp => {
      const tAccept = insp.tvsAcceptCount !== undefined ? insp.tvsAcceptCount : (insp.acceptCount || 0);
      const tDefect = insp.tvsDefectCount !== undefined ? insp.tvsDefectCount : (insp.defectCount || 0);
      const tReviewed = insp.tvsReviewedCount !== undefined ? insp.tvsReviewedCount : (tAccept + tDefect);
      const tRate = insp.tvsAcceptRate !== undefined ? insp.tvsAcceptRate : (tReviewed > 0 ? Math.round((tAccept / tReviewed) * 100) : (insp.acceptRate || 0));
      return {
        ...insp,
        tvsAcceptCount: tAccept,
        tvsDefectCount: tDefect,
        tvsReviewedCount: tReviewed,
        tvsAcceptRate: tRate,
      };
    });
    const filtered = mapped.filter(insp => (insp.tvsReviewedCount > 0 || insp.totalChecked > 0));
    const sorted = [...filtered].sort((a, b) => (b.tvsAcceptRate - a.tvsAcceptRate) || (b.tvsAcceptCount - a.tvsAcceptCount) || (a.tvsDefectCount - b.tvsDefectCount) || ((b.totalChecked || 0) - (a.totalChecked || 0)));
    if (!tvsInspectorSearch.trim()) return sorted;
    const q = tvsInspectorSearch.toLowerCase().trim();
    return sorted.filter(insp => insp.name.toLowerCase().includes(q));
  }, [data?.inspectors, tvsFormItems, selectedFormIds, tvsInspectorSearch]);

  // Overall Quality Pie Chart State & Real Data Sync
  type HoveredSliceType = 'all' | 'directOk' | 'reworkCompleted' | 'accepted' | 'rework' | 'rejected' | 'pendingDispatch' | 'pendingData' | 'pendingTvs' | 'dispatched' | 'biwReviewed' | 'tvsReviewed' | 'tvsAccepted' | 'tvsDefects';
  const [selectedSlice, setSelectedSlice] = useState<HoveredSliceType>('all');
  const [hoverPreview, setHoverPreview] = useState<HoveredSliceType | null>(null);
  const [isChartSliceHovered, setIsChartSliceHovered] = useState(false);
  const hoveredSlice: HoveredSliceType = hoverPreview ?? selectedSlice;

  const handleSelectSlice = (slice: HoveredSliceType) => {
    setSelectedSlice(prev => prev === slice ? 'all' : slice);
    setHoverPreview(null);
  };

  const handleHoverSlice = (slice: HoveredSliceType) => {
    // Only preview hover if no slice is locked, or if hovering over a specific slice while nothing is selected
    if (selectedSlice === 'all') {
      setHoverPreview(slice);
    }
  };

  const handleHoverLeave = () => {
    setHoverPreview(null);
  };

  const [pieSearchQuery, setPieSearchQuery] = useState<string>('');

  // Forms strictly scoped to active selection (or all if nothing selected)
  const activeSelectedForms = useMemo(() => {
    const base = (enrichedFormsSummary && enrichedFormsSummary.length > 0)
      ? enrichedFormsSummary
      : (data?.formsSummary || []);
    if (!base || base.length === 0) return [];
    if (selectedFormIds.length === 0) return base;
    return base.filter((f: any) => selectedFormIds.includes(f.id) || (f._id && selectedFormIds.includes(f._id)));
  }, [enrichedFormsSummary, selectedFormIds, data?.formsSummary]);

  // Filter breakdown list strictly by selected forms (or active contributors in period)
  const filteredFormSummaryList = useMemo(() => {
    if (!activeSelectedForms || activeSelectedForms.length === 0) return [];
    let list = activeSelectedForms;
    if (pieSearchQuery.trim()) {
      const q = (pieSearchQuery || '').toLowerCase().trim();
      list = list.filter((f: any) => String(f.title || '').toLowerCase().includes(q));
    }
    if (dateRange !== 'all') {
      return list.filter((f: any) => (f.totalChecked || 0) > 0);
    }
    return list;
  }, [activeSelectedForms, pieSearchQuery, dateRange]);

  // Dynamically compute active summary for selected combination of forms with 0ms instant reactivity
  const activeSummary = useMemo(() => {
    if (!data?.summary) return null;
    if (selectedFormIds.length === 0) return data.summary;

    const matchedForms = activeSelectedForms;

    if (matchedForms.length === 0) return data.summary;

    const totalChecked = matchedForms.reduce((sum: number, f: any) => sum + (f.totalChecked || 0), 0);
    const totalAccepted = matchedForms.reduce((sum: number, f: any) => sum + (f.acceptCount || 0), 0);
    const totalDefects = matchedForms.reduce((sum: number, f: any) => sum + (f.defectCount || 0), 0);
    const totalRework1 = matchedForms.reduce((sum: number, f: any) => sum + (f.rework1Count || 0), 0);
    const overallAcceptRate = totalChecked > 0 ? Math.round((totalAccepted / totalChecked) * 10000) / 100 : 0;
    const overallDefectRate = totalChecked > 0 ? Math.round((totalDefects / totalChecked) * 10000) / 100 : 0;

    const reworkAcceptedCount = matchedForms.reduce((sum: number, f: any) => sum + (f.reworkAcceptedCount || 0), 0);
    const rejectedCount = matchedForms.reduce((sum: number, f: any) => sum + (f.rejectedCount !== undefined ? f.rejectedCount : Math.max(0, (f.defectCount || 0) - (f.rework1Count || 0))), 0);
    const directOkCount = matchedForms.reduce((sum: number, f: any) => sum + (f.directOkCount !== undefined ? f.directOkCount : Math.max(0, (f.acceptCount || 0) - (f.reworkAcceptedCount || 0))), 0);

    const totalDispatched = matchedForms.reduce((sum: number, f: any) => sum + (f.dispatchedCount || 0), 0);
    const pendingDispatch = matchedForms.reduce((sum: number, f: any) => sum + (f.pendingDispatchCount !== undefined ? f.pendingDispatchCount : Math.max(0, ((f.directOkCount || 0) + (f.reworkAcceptedCount || 0)) - (f.dispatchedCount || 0))), 0);
    const totalBiwReviewed = matchedForms.reduce((sum: number, f: any) => sum + (f.biwReviewedCount !== undefined ? f.biwReviewedCount : ((f.biwAcceptCount || 0) + (f.biwDefectCount || 0))), 0);
    const biwAcceptCount = matchedForms.reduce((sum: number, f: any) => sum + (f.biwAcceptCount || 0), 0);
    const biwDefectCount = matchedForms.reduce((sum: number, f: any) => sum + (f.biwDefectCount || 0), 0);
    const pendingBiw = Math.max(0, totalDispatched - totalBiwReviewed);
    const tvsReviewedCount = matchedForms.reduce((sum: number, f: any) => sum + (f.tvsReviewedCount || 0), 0);
    const tvsAcceptCount = matchedForms.reduce((sum: number, f: any) => sum + (f.tvsAcceptCount || 0), 0);
    const tvsRejectCount = matchedForms.reduce((sum: number, f: any) => sum + (f.tvsRejectCount || 0), 0);
    const tvsReworkCount = matchedForms.reduce((sum: number, f: any) => sum + (f.tvsReworkCount || 0), 0);
    const pendingTvsReview = matchedForms.length > 0
      ? matchedForms.reduce((sum: number, f: any) => sum + (f.pendingTvsCount !== undefined ? f.pendingTvsCount : Math.max(0, (f.totalChecked || f.total || 0) - (f.tvsReviewedCount || 0))), 0)
      : Math.max(0, (totalChecked || data.summary.totalChecked || 0) - tvsReviewedCount);

    const inspectorSet = new Set<string>();
    matchedForms.forEach((f: any) => {
      (f.inspectors || []).forEach((name: string) => { if (name) inspectorSet.add(name.toLowerCase().trim()); });
    });

    const relevantInspectors = (data.inspectors || []).filter(i => inspectorSet.has(String(i.name || '').toLowerCase().trim()));
    const exemplaryCount = relevantInspectors.filter(i => i.tier === 'Exemplary Performer' || i.acceptRate >= 90).length;

    return {
      totalChecked: totalChecked || data.summary.totalChecked,
      totalAccepted: totalAccepted || data.summary.totalAccepted,
      totalDefects: totalDefects !== undefined ? totalDefects : data.summary.totalDefects,
      totalRework1: totalRework1 !== undefined ? totalRework1 : data.summary.totalRework1,
      totalDispatched: totalDispatched || data.summary.totalDispatched,
      pendingDispatch: pendingDispatch !== undefined ? pendingDispatch : data.summary.pendingDispatch,
      totalBiwReviewed: totalBiwReviewed || data.summary.totalBiwReviewed,
      biwAcceptCount: biwAcceptCount || data.summary.biwAcceptCount || 0,
      biwDefectCount: biwDefectCount || data.summary.biwDefectCount || 0,
      pendingBiw: pendingBiw !== undefined ? pendingBiw : data.summary.pendingBiw,
      tvsReviewedCount: tvsReviewedCount || data.summary.tvsReviewedCount || 0,
      tvsAcceptCount: tvsAcceptCount || data.summary.tvsAcceptCount || 0,
      tvsRejectCount: tvsRejectCount || data.summary.tvsRejectCount || 0,
      tvsReworkCount: tvsReworkCount || data.summary.tvsReworkCount || 0,
      pendingTvsReview: pendingTvsReview !== undefined ? pendingTvsReview : (data.summary.pendingTvsReview || 0),
      reworkAcceptedCount: reworkAcceptedCount !== undefined ? reworkAcceptedCount : data.summary.reworkAcceptedCount,
      rejectedCount: rejectedCount !== undefined ? rejectedCount : data.summary.rejectedCount,
      directOkCount: directOkCount !== undefined ? directOkCount : data.summary.directOkCount,
      overallAcceptRate: overallAcceptRate || data.summary.overallAcceptRate,
      overallDefectRate: overallDefectRate !== undefined ? overallDefectRate : data.summary.overallDefectRate,
      totalInspectors: inspectorSet.size || relevantInspectors.length || data.summary.totalInspectors,
      exemplaryCount: exemplaryCount || (relevantInspectors.length > 0 ? exemplaryCount : data.summary.exemplaryCount),
      exceededCount: data.summary.exceededCount,
      metCount: data.summary.metCount,
      partiallyMetCount: data.summary.partiallyMetCount
    };
  }, [data?.summary, enrichedFormsSummary, data?.inspectors, selectedFormIds]);

  const relevantInspectors = useMemo(() => {
    if (!data?.inspectors) return [];
    if (selectedFormIds.length === 0) return data.inspectors;
    const inspectorSet = new Set<string>();
    (enrichedFormsSummary || [])
      .filter((f: any) => selectedFormIds.includes(f.id) || (f._id && selectedFormIds.includes(f._id)))
      .forEach((f: any) => {
        (f.inspectors || []).forEach((n: string) => { if (n) inspectorSet.add(n.toLowerCase().trim()); });
      });
    if (inspectorSet.size === 0) return data.inspectors;
    return data.inspectors.filter(i => inspectorSet.has(String(i.name || '').toLowerCase().trim()));
  }, [data?.inspectors, enrichedFormsSummary, selectedFormIds]);

  const summaryPieDetails = useMemo(() => {
    if (!activeSummary) {
      return {
        directOk: 0,
        reworkCompleted: 0,
        no: 0,
        na: 0,
        defects: 0,
        dispatched: 0,
        pendingDispatch: 0,
        biwReviewed: 0,
        pendingData: 0,
        biwAccepted: 0,
        biwDefects: 0,
        tvsReviewed: 0,
        pendingTvs: 0,
        tvsAccepted: 0,
        tvsDefects: 0,
        counts: {
          directOk: 0,
          reworkCompleted: 0,
          no: 0,
          na: 0,
          defects: 0,
          dispatched: 0,
          pendingDispatch: 0,
          biwReviewed: 0,
          pendingData: 0,
          biwAccepted: 0,
          biwDefects: 0,
          tvsReviewed: 0,
          pendingTvs: 0,
          tvsAccepted: 0,
          tvsDefects: 0,
          total: 0,
        },
      };
    }

    const total = activeSummary.totalChecked || 0;
    const totalAccepted = activeSummary.totalAccepted || 0;
    const totalDefects = activeSummary.totalDefects || 0;
    const totalRework = activeSummary.totalRework1 || 0;
    const totalRejected = activeSummary.rejectedCount !== undefined
      ? activeSummary.rejectedCount
      : Math.max(0, totalDefects - totalRework);

    const formsList = activeSelectedForms;

    // Real Rework Accepted and Direct Ok
    const reworkCompleted = activeSummary.reworkAcceptedCount !== undefined
      ? activeSummary.reworkAcceptedCount
      : formsList.reduce((sum, f) => sum + (f.reworkAcceptedCount || 0), 0);

    const directOk = activeSummary.directOkCount !== undefined
      ? activeSummary.directOkCount
      : Math.max(0, totalAccepted - reworkCompleted);

    // Real BIW reviewed
    const totalBiwReviewed = activeSummary.totalBiwReviewed !== undefined
      ? activeSummary.totalBiwReviewed
      : formsList.reduce((s, f) => s + (f.biwReviewedCount !== undefined ? f.biwReviewedCount : ((f.biwAcceptCount || 0) + (f.biwDefectCount || 0))), 0);

    // Real Dispatched
    const totalDispatched = activeSummary.totalDispatched !== undefined
      ? activeSummary.totalDispatched
      : formsList.reduce((sum, f) => sum + (f.dispatchedCount || 0), 0);

    if (total === 0) {
      return {
        directOk: 0,
        reworkCompleted: 0,
        no: 0,
        na: 0,
        defects: 0,
        dispatched: 0,
        pendingDispatch: 0,
        biwReviewed: 0,
        pendingData: 0,
        biwAccepted: 0,
        biwDefects: 0,
        tvsReviewed: 0,
        pendingTvs: 0,
        tvsAccepted: 0,
        tvsDefects: 0,
        counts: {
          directOk: 0,
          reworkCompleted: 0,
          no: 0,
          na: 0,
          defects: 0,
          dispatched: 0,
          pendingDispatch: 0,
          biwReviewed: 0,
          pendingData: 0,
          biwAccepted: 0,
          biwDefects: 0,
          tvsReviewed: 0,
          pendingTvs: 0,
          tvsAccepted: 0,
          tvsDefects: 0,
          total: 0,
        },
      };
    }

    const directOkPercent = (directOk / total) * 100;
    const reworkCompletedPercent = (reworkCompleted / total) * 100;
    const noPercent = (totalRejected / total) * 100;
    const naPercent = (totalRework / total) * 100;
    const defectsPercent = (totalDefects / total) * 100;

    const dispatchedPercent = (totalDispatched / total) * 100;
    // Pending dispatch BIW: strictly for the last 30 days alone
    const pendingDispatchCount = activeSummary?.pendingDispatch !== undefined
      ? activeSummary.pendingDispatch
      : Math.max(0, (directOk + reworkCompleted) - totalDispatched);
    const pendingDispatchPercent = total > 0 ? (pendingDispatchCount / total) * 100 : 0;

    const biwReviewedCount = Math.min(total, totalBiwReviewed);
    const pendingDataCount = Math.max(0, totalDispatched - biwReviewedCount);
    const biwReviewedPercent = (biwReviewedCount / total) * 100;
    const pendingDataPercent = (pendingDataCount / total) * 100;

    const biwAcceptCount = activeSummary.biwAcceptCount !== undefined
      ? activeSummary.biwAcceptCount
      : formsList.reduce((s, f) => s + (f.biwAcceptCount || 0), 0);
    const biwDefectCount = activeSummary.biwDefectCount !== undefined
      ? activeSummary.biwDefectCount
      : formsList.reduce((s, f) => s + (f.biwDefectCount || 0), 0);
    const biwAcceptPercent = total > 0 ? (biwAcceptCount / total) * 100 : 0;
    const biwDefectPercent = total > 0 ? (biwDefectCount / total) * 100 : 0;

    // Real TVS reviewed
    const tvsReviewedCount = activeSummary.tvsReviewedCount !== undefined
      ? activeSummary.tvsReviewedCount
      : formsList.reduce((s, f) => s + (f.tvsReviewedCount || 0), 0);
    const tvsAcceptCount = activeSummary.tvsAcceptCount !== undefined
      ? activeSummary.tvsAcceptCount
      : formsList.reduce((s, f) => s + (f.tvsAcceptCount || 0), 0);
    const tvsRejectCount = activeSummary.tvsRejectCount !== undefined
      ? activeSummary.tvsRejectCount
      : formsList.reduce((s, f) => s + (f.tvsRejectCount || 0), 0);
    const tvsReworkCount = activeSummary.tvsReworkCount !== undefined
      ? activeSummary.tvsReworkCount
      : formsList.reduce((s, f) => s + (f.tvsReworkCount || 0), 0);
    const tvsDefectsCount = tvsRejectCount + tvsReworkCount;
    // TVS Pending = Dispatched Units - Total TVS Reviewed (matches Performance Table and Rule 5E exactly)
    const pendingTvsCount = activeSummary.pendingTvsReview !== undefined
      ? activeSummary.pendingTvsReview
      : Math.max(0, totalDispatched - tvsReviewedCount);

    const tvsReviewedPercent = totalDispatched > 0 ? (tvsReviewedCount / totalDispatched) * 100 : (total > 0 ? (tvsReviewedCount / total) * 100 : 0);
    const pendingTvsPercent = totalDispatched > 0 ? (pendingTvsCount / totalDispatched) * 100 : 0;
    const tvsAcceptPercent = totalDispatched > 0 ? (tvsAcceptCount / totalDispatched) * 100 : (total > 0 ? (tvsAcceptCount / total) * 100 : 0);
    const tvsDefectsPercent = totalDispatched > 0 ? (tvsDefectsCount / totalDispatched) * 100 : (total > 0 ? (tvsDefectsCount / total) * 100 : 0);

    return {
      directOk: Number(directOkPercent.toFixed(1)),
      reworkCompleted: Number(reworkCompletedPercent.toFixed(1)),
      no: Number(noPercent.toFixed(1)),
      na: Number(naPercent.toFixed(1)),
      defects: Number(defectsPercent.toFixed(1)),
      dispatched: Number(dispatchedPercent.toFixed(1)),
      pendingDispatch: Number(pendingDispatchPercent.toFixed(1)),
      biwReviewed: Number(biwReviewedPercent.toFixed(1)),
      pendingData: Number(pendingDataPercent.toFixed(1)),
      biwAccepted: Number(biwAcceptPercent.toFixed(1)),
      biwDefects: Number(biwDefectPercent.toFixed(1)),
      tvsReviewed: Number(tvsReviewedPercent.toFixed(1)),
      pendingTvs: Number(pendingTvsPercent.toFixed(1)),
      tvsAccepted: Number(tvsAcceptPercent.toFixed(1)),
      tvsDefects: Number(tvsDefectsPercent.toFixed(1)),
      counts: {
        directOk,
        reworkCompleted,
        no: totalRejected,
        na: totalRework,
        defects: totalDefects,
        dispatched: totalDispatched,
        pendingDispatch: pendingDispatchCount,
        biwReviewed: biwReviewedCount,
        pendingData: pendingDataCount,
        biwAccepted: biwAcceptCount,
        biwDefects: biwDefectCount,
        tvsReviewed: tvsReviewedCount,
        pendingTvs: pendingTvsCount,
        tvsAccepted: tvsAcceptCount,
        tvsDefects: tvsDefectsCount,
        total,
      },
    };
  }, [activeSummary, data?.rawResponses, activeSelectedForms]);

  const pieChartData = useMemo(() => {
    return {
      labels: ['Direct Ok', 'Rework Accepted', 'Rejected', 'Rework'],
      datasets: [
        {
          data: [
            summaryPieDetails.counts.directOk,
            summaryPieDetails.counts.reworkCompleted,
            summaryPieDetails.counts.no,
            summaryPieDetails.counts.na
          ],
          backgroundColor: [
            'rgba(34, 197, 94, 0.85)',
            'rgba(59, 130, 246, 0.85)',
            'rgba(239, 68, 68, 0.85)',
            'rgba(234, 179, 8, 0.85)'
          ],
          borderColor: [
            'rgb(34, 197, 94)',
            'rgb(59, 130, 246)',
            'rgb(239, 68, 68)',
            'rgb(234, 179, 8)'
          ],
          borderWidth: 2,
          hoverOffset: 10
        }
      ]
    };
  }, [summaryPieDetails]);

  const pieChartOptions: any = useMemo(() => {
    return {
      responsive: true,
      maintainAspectRatio: false,
      cutout: '62%',
      plugins: {
        legend: {
          display: false
        },
        datalabels: {
          display: false
        },
        tooltip: {
          enabled: true,
          position: 'nearest',
          backgroundColor: '#0f172a',
          borderColor: '#475569',
          borderWidth: 1.5,
          titleColor: '#ffffff',
          titleFont: { size: 14, weight: 'bold' as const, family: 'Inter, system-ui, -apple-system, sans-serif' },
          titleSpacing: 8,
          bodyColor: '#ffffff',
          bodyFont: { size: 13, weight: '600' as const, family: 'Inter, system-ui, -apple-system, sans-serif' },
          bodySpacing: 6,
          padding: 14,
          cornerRadius: 10,
          boxPadding: 6,
          caretPadding: 8,
          callbacks: {
            label: (context: any) => {
              const label = context.label || '';
              const value = Number(context.raw) || 0;
              const total = summaryPieDetails.counts.total || 1;
              const pct = ((value / total) * 100).toFixed(1);
              return ` ${label}: ${pct}% (${value.toLocaleString()} units)`;
            },
            afterBody: (context: any) => {
              if (!context || !context[0]) return [];
              const index = context[0].dataIndex;
              const forms = activeSelectedForms;

              const sliceNames = ['Direct Ok', 'Rework Accepted', 'Rejected', 'Rework'];
              const sliceName = sliceNames[index] || 'Form-Wise';

              const sorted = [...forms].map((f: any) => {
                const total = f.totalChecked || (f.acceptCount || 0) + (f.defectCount || 0);
                const accepted = f.acceptCount || 0;
                const rework = f.rework1Count || 0;
                const rejected = f.rejectedCount !== undefined ? f.rejectedCount : Math.max(0, (f.defectCount || 0) - rework);
                const reworkAccepted = f.reworkAcceptedCount || 0;
                const directOk = f.directOkCount !== undefined ? f.directOkCount : Math.max(0, accepted - reworkAccepted);

                let count = total;
                let sliceTotal = summaryPieDetails.counts.total || 1;
                if (index === 0) {
                  count = directOk;
                  sliceTotal = summaryPieDetails.counts.directOk || 1;
                } else if (index === 1) {
                  count = reworkAccepted;
                  sliceTotal = summaryPieDetails.counts.reworkCompleted || 1;
                } else if (index === 2) {
                  count = rejected;
                  sliceTotal = summaryPieDetails.counts.no || 1;
                } else if (index === 3) {
                  count = rework;
                  sliceTotal = summaryPieDetails.counts.na || 1;
                }

                const pct = sliceTotal > 0 ? ((count / sliceTotal) * 100).toFixed(1) : '0';
                return { title: f.title || f.formTitle || 'Form', count, pct };
              }).sort((a, b) => b.count - a.count);

              const lines: string[] = ['', `Form-Wise ${sliceName} Breakdown:`];
              sorted.forEach(f => {
                if (f.count > 0 || forms.length <= 4) {
                  lines.push(` • ${f.title}: ${f.count.toLocaleString()} (${f.pct}%)`);
                }
              });

              return lines;
            }
          }
        }
      },
      onClick: (_event: any, elements: any[]) => {
        if (elements && elements.length > 0) {
          const idx = elements[0].index;
          if (idx === 0) handleSelectSlice('directOk');
          else if (idx === 1) handleSelectSlice('reworkCompleted');
          else if (idx === 2) handleSelectSlice('rejected');
          else if (idx === 3) handleSelectSlice('rework');
        }
      },
      onHover: (_event: any, elements: any[]) => {
        if (elements && elements.length > 0) {
          setIsChartSliceHovered(true);
          if (selectedSlice === 'all') {
            const idx = elements[0].index;
            if (idx === 0) setHoverPreview('directOk');
            else if (idx === 1) setHoverPreview('reworkCompleted');
            else if (idx === 2) setHoverPreview('rejected');
            else if (idx === 3) setHoverPreview('rework');
          }
        } else {
          setIsChartSliceHovered(false);
          if (selectedSlice === 'all') {
            setHoverPreview(null);
          }
        }
      }
    };
  }, [summaryPieDetails, activeSelectedForms, selectedFormIds, selectedSlice]);

  const selectedFormTitles = useMemo(() => {
    return availableFormOptions
      .filter((f: any) => selectedFormIds.includes(f.id) || selectedFormIds.includes(f._id))
      .map((f: any) => f.title);
  }, [availableFormOptions, selectedFormIds]);

  const formTitlesMap = useMemo(() => {
    const map: Record<string, string> = {};
    (availableFormOptions || []).forEach((f: any) => {
      if (f.id) map[String(f.id)] = f.title;
      if (f._id) map[String(f._id)] = f.title;
    });
    return map;
  }, [availableFormOptions]);

  const mergedInspectors = useMemo(() => {
    const map = new Map<string, any>();
    relevantInspectors.forEach(insp => {
      const cleanName = (insp.name || 'Unknown').trim();
      const key = cleanName.toLowerCase();
      if (!map.has(key)) {
        map.set(key, { ...insp, name: cleanName, tenantName: insp.tenantName || '' });
      } else {
        const existing = map.get(key);
        if (!existing.tenantName && insp.tenantName) existing.tenantName = insp.tenantName;
        existing.totalChecked += (insp.totalChecked || 0);
        existing.acceptCount += (insp.acceptCount || 0);
        existing.defectCount += (insp.defectCount || 0);
        existing.rework1Count = (existing.rework1Count || 0) + (insp.rework1Count || 0);
        existing.biwAcceptCount = (existing.biwAcceptCount || 0) + (insp.biwAcceptCount || 0);
        existing.biwDefectCount = (existing.biwDefectCount || 0) + (insp.biwDefectCount || 0);
        const rate = existing.totalChecked > 0 ? Math.round((existing.acceptCount / existing.totalChecked) * 10000) / 100 : 0;
        existing.acceptRate = rate;
        existing.defectRate = Math.max(0, Math.round((100 - rate) * 100) / 100);
      }
    });
    return Array.from(map.values()).sort((a, b) => b.totalChecked - a.totalChecked);
  }, [relevantInspectors]);

  const biwPieChartData = useMemo(() => {
    const accepted = biwOverallSummary.totalAccept || 0;
    const defects = biwOverallSummary.totalDefect || 0;
    if (accepted === 0 && defects === 0) {
      return {
        labels: ['No Data'],
        datasets: [{
          data: [1],
          backgroundColor: ['#e5e7eb'],
          borderColor: ['#ffffff'],
          borderWidth: 2,
        }]
      };
    }
    return {
      labels: ['BIW Accepted', 'BIW Defects / Rework'],
      datasets: [
        {
          data: [accepted, defects],
          backgroundColor: ['#10b981', '#ef4444'],
          borderColor: ['#ffffff', '#ffffff'],
          borderWidth: 2,
          hoverOffset: 6
        }
      ]
    };
  }, [biwOverallSummary]);

  const biwCenterTextPlugin = useMemo(
    () => ({
      id: 'biwDonutCenterText',
      afterDatasetsDraw(chart: any) {
        const meta = chart.getDatasetMeta(0);
        if (!meta || !meta.data || !meta.data[0]) return;
        const { ctx } = chart;
        const { x, y } = meta.data[0];

        ctx.save();
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';

        ctx.font = 'bold 20px Inter, system-ui, -apple-system, sans-serif';
        ctx.fillStyle = biwOverallSummary.rate >= 90 ? '#059669' : biwOverallSummary.rate >= 75 ? '#2563eb' : '#dc2626';
        ctx.fillText(`${biwOverallSummary.rate}%`, x, y - 7);

        ctx.font = 'bold 9px Inter, system-ui, -apple-system, sans-serif';
        ctx.fillStyle = '#6b7280';
        ctx.fillText('COMPLIANCE', x, y + 12);

        ctx.restore();
      },
    }),
    [biwOverallSummary],
  );

  const biwPieOptions: any = useMemo(() => ({
    responsive: true,
    maintainAspectRatio: false,
    cutout: '72%',
    plugins: {
      legend: { display: false },
      datalabels: { display: false },
      tooltip: {
        enabled: true,
        position: 'nearest',
        backgroundColor: '#0f172a',
        borderColor: '#475569',
        borderWidth: 1.5,
        titleColor: '#ffffff',
        titleFont: { size: 14, weight: 'bold' as const, family: 'Inter, system-ui, -apple-system, sans-serif' },
        titleSpacing: 8,
        bodyColor: '#ffffff',
        bodyFont: { size: 13, weight: '600' as const, family: 'Inter, system-ui, -apple-system, sans-serif' },
        bodySpacing: 6,
        padding: 14,
        cornerRadius: 10,
        boxPadding: 6,
        caretPadding: 8,
        callbacks: {
          label: (context: any) => {
            const label = context.label || '';
            const val = Number(context.raw) || 0;
            const total = biwOverallSummary.totalReviewed || 1;
            const pct = ((val / total) * 100).toFixed(1);
            return ` ${label}: ${val.toLocaleString()} (${pct}%)`;
          },
          afterBody: (context: any) => {
            if (!context || !context[0]) return [];
            const isAccepted = context[0].dataIndex === 0;
            const activeForms = activeSelectedForms;
            const total = isAccepted ? biwOverallSummary.totalAccept : biwOverallSummary.totalDefect;
            const lines: string[] = ['', 'Form-Wise Numbers:'];
            activeForms.forEach((f: any) => {
              const count = isAccepted ? (f.biwAcceptCount || 0) : (f.biwDefectCount || 0);
              const pct = total > 0 ? ((count / total) * 100).toFixed(1) : '0';
              if (count > 0 || activeForms.length <= 3) {
                lines.push(` • ${f.title}: ${count.toLocaleString()} (${pct}%)`);
              }
            });
            return lines;
          }
        }
      }
    }
  }), [biwOverallSummary, activeSelectedForms, selectedFormIds]);

  const tvsPieChartData = useMemo(() => {
    const accepted = tvsOverallSummary.totalAccept || 0;
    const defects = tvsOverallSummary.totalDefect || 0;
    if (accepted === 0 && defects === 0) {
      return {
        labels: ['No Data'],
        datasets: [{
          data: [1],
          backgroundColor: ['#e5e7eb'],
          borderColor: ['#ffffff'],
          borderWidth: 2,
        }]
      };
    }
    return {
      labels: ['TVS Accepted', 'TVS Defects / Rework'],
      datasets: [
        {
          data: [accepted, defects],
          backgroundColor: ['#10b981', '#ef4444'],
          borderColor: ['#ffffff', '#ffffff'],
          borderWidth: 2,
          hoverOffset: 6
        }
      ]
    };
  }, [tvsOverallSummary]);

  const tvsCenterTextPlugin = useMemo(
    () => ({
      id: 'tvsDonutCenterText',
      afterDatasetsDraw(chart: any) {
        const meta = chart.getDatasetMeta(0);
        if (!meta || !meta.data || !meta.data[0]) return;
        const { ctx } = chart;
        const { x, y } = meta.data[0];

        ctx.save();
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';

        ctx.font = 'bold 20px Inter, system-ui, -apple-system, sans-serif';
        ctx.fillStyle = tvsOverallSummary.rate >= 90 ? '#059669' : tvsOverallSummary.rate >= 75 ? '#2563eb' : '#dc2626';
        ctx.fillText(`${tvsOverallSummary.rate}%`, x, y - 7);

        ctx.font = 'bold 9px Inter, system-ui, -apple-system, sans-serif';
        ctx.fillStyle = '#6b7280';
        ctx.fillText('COMPLIANCE', x, y + 12);

        ctx.restore();
      },
    }),
    [tvsOverallSummary],
  );

  const tvsPieOptions: any = useMemo(() => ({
    responsive: true,
    maintainAspectRatio: false,
    cutout: '72%',
    plugins: {
      legend: { display: false },
      datalabels: { display: false },
      tooltip: {
        enabled: true,
        position: 'nearest',
        backgroundColor: '#0f172a',
        borderColor: '#475569',
        borderWidth: 1.5,
        titleColor: '#ffffff',
        titleFont: { size: 14, weight: 'bold' as const, family: 'Inter, system-ui, -apple-system, sans-serif' },
        titleSpacing: 8,
        bodyColor: '#ffffff',
        bodyFont: { size: 13, weight: '600' as const, family: 'Inter, system-ui, -apple-system, sans-serif' },
        bodySpacing: 6,
        padding: 14,
        cornerRadius: 10,
        boxPadding: 6,
        caretPadding: 8,
        callbacks: {
          label: (context: any) => {
            const label = context.label || '';
            const val = Number(context.raw) || 0;
            const total = tvsOverallSummary.totalReviewed || 1;
            const pct = ((val / total) * 100).toFixed(1);
            return ` ${label}: ${val.toLocaleString()} (${pct}%)`;
          },
          afterBody: (context: any) => {
            if (!context || !context[0]) return [];
            const isAccepted = context[0].dataIndex === 0;
            const activeForms = activeSelectedForms;
            const total = isAccepted ? tvsOverallSummary.totalAccept : tvsOverallSummary.totalDefect;
            const lines: string[] = ['', 'Form-Wise Numbers:'];
            activeForms.forEach((f: any) => {
              const count = isAccepted ? (f.tvsAcceptCount || 0) : ((f.tvsRejectCount || 0) + (f.tvsReworkCount || 0));
              const pct = total > 0 ? ((count / total) * 100).toFixed(1) : '0';
              if (count > 0 || activeForms.length <= 3) {
                lines.push(` • ${f.title}: ${count.toLocaleString()} (${pct}%)`);
              }
            });
            return lines;
          }
        }
      }
    }
  }), [tvsOverallSummary, activeSelectedForms, selectedFormIds]);

  const tvsDefectBreakdown = useMemo(() => {
    const list = data?.tvsDefectBreakdown || [];
    if (list.length > 0) {
      if (selectedFormIds.length > 0) {
        const filtered = list.filter((d: any) => {
          if (!d.forms) return true;
          return Object.keys(d.forms).some((formTitle) => {
            const matchedForm = activeSelectedForms.find(f => f.title === formTitle);
            return matchedForm ? true : false;
          });
        });
        return filtered.length > 0 ? filtered : list;
      }
      return list;
    }
    return [];
  }, [data?.tvsDefectBreakdown, selectedFormIds, activeSelectedForms]);

  const biwDefectBreakdown = useMemo(() => {
    const list = data?.biwDefectBreakdown || data?.defectBreakdown || [];
    if (selectedFormIds.length > 0 && list.length > 0) {
      const filtered = list.filter((d: any) => {
        if (!d.forms) return true;
        return Object.keys(d.forms).some((formTitle) => {
          const matchedForm = activeSelectedForms.find(f => f.title === formTitle);
          return matchedForm ? true : false;
        });
      });
      return filtered.length > 0 ? filtered : list;
    }
    return list;
  }, [data?.biwDefectBreakdown, data?.defectBreakdown, selectedFormIds, activeSelectedForms]);

  const totalTvsReworkCount = useMemo(() => {
    const listSum = tvsDefectBreakdown.reduce((sum: number, d: any) => sum + (Number(d.count) || 0), 0);
    return listSum > 0 ? listSum : (tvsOverallSummary.totalRework || tvsOverallSummary.totalDefect || 0);
  }, [tvsDefectBreakdown, tvsOverallSummary]);

  const totalBiwReworkCount = useMemo(() => {
    const listSum = biwDefectBreakdown.reduce((sum: number, d: any) => sum + (Number(d.count) || 0), 0);
    return listSum > 0 ? listSum : (biwOverallSummary.totalDefect || biwOverallSummary.totalRework || 0);
  }, [biwDefectBreakdown, biwOverallSummary]);

  const centerTextPlugin = useMemo(
    () => ({
      id: 'qualityDonutCenterText',
      afterDatasetsDraw(chart: any) {
        const meta = chart.getDatasetMeta(0);
        if (!meta || !meta.data || !meta.data[0]) return;
        const { ctx } = chart;
        const { x, y } = meta.data[0];

        ctx.save();
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';

        let displayCount = ((summaryPieDetails.counts.directOk || 0) + (summaryPieDetails.counts.reworkCompleted || 0));
        let displayLabel = 'ACCEPTED';
        let displayColor = '#16a34a';

        if (hoveredSlice === 'directOk') {
          displayCount = summaryPieDetails.counts.directOk || 0;
          displayLabel = 'DIRECT OK';
          displayColor = '#16a34a';
        } else if (hoveredSlice === 'reworkCompleted') {
          displayCount = summaryPieDetails.counts.reworkCompleted || 0;
          displayLabel = 'REWORK ACC';
          displayColor = '#2563eb';
        } else if (hoveredSlice === 'rework') {
          displayCount = summaryPieDetails.counts.na || 0;
          displayLabel = 'REWORK';
          displayColor = '#d97706';
        } else if (hoveredSlice === 'rejected') {
          displayCount = summaryPieDetails.counts.no || 0;
          displayLabel = 'REJECTED';
          displayColor = '#dc2626';
        } else if (hoveredSlice === 'pendingDispatch') {
          displayCount = summaryPieDetails.counts.pendingDispatch || 0;
          displayLabel = 'PENDING DISPATCH';
          displayColor = '#d97706';
        } else if (hoveredSlice === 'pendingData') {
          displayCount = summaryPieDetails.counts.pendingData || 0;
          displayLabel = 'PENDING BIW DATA';
          displayColor = '#e11d48';
        } else if (hoveredSlice === 'pendingTvs') {
          displayCount = summaryPieDetails.counts.pendingTvs || 0;
          displayLabel = 'PENDING TVS';
          displayColor = '#d97706';
        } else if (hoveredSlice === 'dispatched') {
          displayCount = summaryPieDetails.counts.dispatched || 0;
          displayLabel = 'DISPATCHED';
          displayColor = '#4f46e5';
        } else if (hoveredSlice === 'biwReviewed') {
          displayCount = summaryPieDetails.counts.biwReviewed || 0;
          displayLabel = 'BIW REVIEWED';
          displayColor = '#0d9488';
        } else if (hoveredSlice === 'tvsReviewed') {
          displayCount = summaryPieDetails.counts.tvsReviewed || 0;
          displayLabel = 'TVS REVIEWED';
          displayColor = '#9333ea';
        } else if (hoveredSlice === 'tvsAccepted') {
          displayCount = summaryPieDetails.counts.tvsAccepted || 0;
          displayLabel = 'TVS ACCEPTED';
          displayColor = '#059669';
        } else if (hoveredSlice === 'tvsDefects') {
          displayCount = summaryPieDetails.counts.tvsDefects || 0;
          displayLabel = 'TVS DEFECTS';
          displayColor = '#e11d48';
        }

        ctx.font = 'bold 22px Inter, system-ui, -apple-system, sans-serif';
        ctx.fillStyle = displayColor;
        ctx.fillText(Number(displayCount).toLocaleString(), x, y - 8);

        ctx.font = 'bold 10px Inter, system-ui, -apple-system, sans-serif';
        ctx.fillStyle = '#6b7280';
        ctx.fillText(displayLabel, x, y + 12);

        ctx.restore();
      },
    }),
    [data, hoveredSlice, summaryPieDetails],
  );

  // Compute start/end dates with normalized YYYY-MM-DD format for 100% exact boundary matching
  const todayStr = useMemo(() => {
    const t = new Date();
    return `${t.getFullYear()}-${String(t.getMonth() + 1).padStart(2, '0')}-${String(t.getDate()).padStart(2, '0')}`;
  }, []);

  const { startDate, endDate } = useMemo(() => {
    if (dateRange === 'all') return { startDate: undefined, endDate: undefined };
    if (dateRange === 'custom') {
      return {
        startDate: customStartDate || undefined,
        endDate: customEndDate || undefined
      };
    }
    const today = new Date();
    const endStr = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}-${String(today.getDate()).padStart(2, '0')}`;
    const start = new Date(today);

    if (dateRange === 'today') {
      // today
    } else if (dateRange === '7d') {
      start.setDate(start.getDate() - 7);
    } else if (dateRange === '30d') {
      start.setDate(start.getDate() - 30);
    } else if (dateRange === '60d') {
      start.setDate(start.getDate() - 60);
    } else if (dateRange === '90d') {
      start.setDate(start.getDate() - 90);
    } else if (dateRange === 'this_month') {
      start.setDate(1);
    } else if (dateRange === 'cycle_24') {
      const cycleStart = today.getDate() <= 24
        ? new Date(today.getFullYear(), today.getMonth() - 1, 24)
        : new Date(today.getFullYear(), today.getMonth(), 24);
      const sStr = `${cycleStart.getFullYear()}-${String(cycleStart.getMonth() + 1).padStart(2, '0')}-${String(cycleStart.getDate()).padStart(2, '0')}`;
      return { startDate: sStr, endDate: endStr };
    } else if (dateRange === 'last_month') {
      const firstDayPrev = new Date(today.getFullYear(), today.getMonth() - 1, 1);
      const lastDayPrev = new Date(today.getFullYear(), today.getMonth(), 0);
      const sStr = `${firstDayPrev.getFullYear()}-${String(firstDayPrev.getMonth() + 1).padStart(2, '0')}-${String(firstDayPrev.getDate()).padStart(2, '0')}`;
      const eStr = `${lastDayPrev.getFullYear()}-${String(lastDayPrev.getMonth() + 1).padStart(2, '0')}-${String(lastDayPrev.getDate()).padStart(2, '0')}`;
      return { startDate: sStr, endDate: eStr };
    } else {
      start.setDate(start.getDate() - 90);
    }
    const startStr = `${start.getFullYear()}-${String(start.getMonth() + 1).padStart(2, '0')}-${String(start.getDate()).padStart(2, '0')}`;
    return { startDate: startStr, endDate: endStr };
  }, [dateRange, customStartDate, customEndDate]);

  const fetchSummary = async (forceNetwork = false) => {
    const requestId = ++currentRequestIdRef.current;
    const sortedFormKey = [...selectedFormIds].sort().join(',');
    const cacheKey = `v23_${sortedFormKey}_${startDate || ''}_${endDate || ''}_${timestampMode}`;
    const cached = getClientCachedData(cacheKey) || getLastGoodCachedData();

    // ─── 0ms SWR Instant Loading: Render immediately from cache ONLY IF VALID ────
    if (cached && isValidSummaryData(cached) && !forceNetwork) {
      setData(cached.data);
      setLoading(false);
      setLoadTimeMs(0);

      // Populate available form options and master summary from cached data
      if (cached.data.formOptions && cached.data.formOptions.length > 0) {
        setAvailableFormOptions(cached.data.formOptions);
      }
      if (cached.data.formsSummary && cached.data.formsSummary.length > 0) {
        masterFormsSummaryRef.current = cached.data.formsSummary;
      }

      // Revalidate in background with forceNetwork: true
      apiClient.getQualitySummary({
        formIds: selectedFormIds.length > 0 ? selectedFormIds : undefined,
        startDate,
        endDate,
        timestampMode,
        forceNetwork: true
      }).then(res => {
        if (requestId !== currentRequestIdRef.current) return;
        const actualData = (res?.data?.summary) ? res.data : (res?.summary && res?.formsSummary ? res : (res?.data || res));
        if (actualData && isValidSummaryData(actualData)) {
          setClientCachedData(cacheKey, actualData);
          setData(actualData);
          if (actualData.formOptions && actualData.formOptions.length > 0) {
            setAvailableFormOptions(actualData.formOptions);
          }
          if (actualData.formsSummary && actualData.formsSummary.length > 0) {
            masterFormsSummaryRef.current = actualData.formsSummary;
          }
        }
      }).catch(() => { });
      return;
    }

    try {
      if (progressIntervalRef.current) clearInterval(progressIntervalRef.current);
      if (safetyTimeoutRef.current) clearTimeout(safetyTimeoutRef.current);
      setLoading(true);
      setLoadingProgress(8);
      setError(null);
      setElapsedMs(0);
      setLoadTimeMs(null);

      // Safety timeout: automatically unblock loading if network or server exceeds 30s
      safetyTimeoutRef.current = setTimeout(() => {
        if (requestId === currentRequestIdRef.current) {
          if (progressIntervalRef.current) clearInterval(progressIntervalRef.current);
          setLoadingProgress(100);
          setLoading(false);
          setData((prev) => {
            if (!prev) {
              setError("Dashboard is taking longer than expected to load. Please click Retry.");
            }
            return prev;
          });
        }
      }, 30000);

      progressIntervalRef.current = setInterval(() => {
        setLoadingProgress((prev) => {
          if (prev >= 92) return 92;
          if (prev < 40) return prev + Math.floor(Math.random() * 8) + 6;
          if (prev < 75) return prev + Math.floor(Math.random() * 5) + 3;
          return prev + 1;
        });
      }, 120);

      const timerInterval = setInterval(() => {
        setElapsedMs(prev => prev + 100);
      }, 100);

      const startTime = performance.now();

      const res = await apiClient.getQualitySummary({
        formIds: selectedFormIds.length > 0 ? selectedFormIds : undefined,
        startDate,
        endDate,
        timestampMode,
        forceNetwork: forceNetwork
      });

      clearInterval(timerInterval);
      if (progressIntervalRef.current) clearInterval(progressIntervalRef.current);
      if (safetyTimeoutRef.current) clearTimeout(safetyTimeoutRef.current);
      setLoadingProgress(100);
      const endTime = performance.now();
      setLoadTimeMs(Math.round(endTime - startTime));

      if (requestId !== currentRequestIdRef.current) {
        console.log(`[Quality Dashboard] Discarding outdated response #${requestId} (active is #${currentRequestIdRef.current})`);
        return;
      }

      // Safely unwrap response whether client.ts returns payload directly or nested in data
      let actualData = res;
      if (actualData?.data?.summary) {
        actualData = actualData.data;
      } else if (actualData?.data?.data?.summary) {
        actualData = actualData.data.data;
      } else if (actualData?.data && !actualData?.summary) {
        actualData = actualData.data;
        if (actualData?.data && !actualData?.summary) {
          actualData = actualData.data;
        }
      }

      if (actualData && actualData.summary) {
        // Mutually enrich formOptions and formsSummary if either was omitted
        if ((!actualData.formOptions || actualData.formOptions.length === 0) && actualData.formsSummary?.length > 0) {
          actualData.formOptions = actualData.formsSummary.map((f: any) => ({
            id: f.id || f._id,
            _id: f._id || f.id,
            title: f.title || 'Untitled Form',
            totalChecked: f.totalChecked || 0,
            activeChecked: f.totalChecked || 0,
            masterTotal: f.masterTotal || f.totalChecked || 0,
            isChildForm: Boolean(f.isChildForm || f.parentFormId),
            parentFormId: f.parentFormId || null,
            parentFormTitle: f.parentFormTitle || null
          }));
        }
        if ((!actualData.formsSummary || actualData.formsSummary.length === 0) && actualData.formOptions?.length > 0) {
          actualData.formsSummary = actualData.formOptions.map((f: any) => ({
            id: f.id || f._id,
            _id: f._id || f.id,
            title: f.title || 'Untitled Form',
            totalChecked: f.totalChecked || 0,
            acceptCount: f.totalChecked || 0,
            defectCount: 0,
            acceptRate: 100,
            defectRate: 0,
            totalInspectors: 0,
            inspectors: []
          }));
        }

        setClientCachedData(cacheKey, actualData);
        setData(actualData);
        if (actualData.formOptions && actualData.formOptions.length > 0) {
          setAvailableFormOptions(actualData.formOptions);
        }
        if (actualData.formsSummary && actualData.formsSummary.length > 0) {
          masterFormsSummaryRef.current = actualData.formsSummary;
        }
      } else {
        throw new Error('Invalid response structure');
      }
    } catch (err: any) {
      if (progressIntervalRef.current) clearInterval(progressIntervalRef.current);
      if (requestId === currentRequestIdRef.current) {
        console.error('Error fetching quality summary:', err);
        setError(err.message || 'Failed to load summary data');
        setLoadTimeMs(null);
      }
    } finally {
      if (progressIntervalRef.current) clearInterval(progressIntervalRef.current);
      if (safetyTimeoutRef.current) clearTimeout(safetyTimeoutRef.current);
      setLoadingProgress(100);
      setTimeout(() => {
        setLoading(false);
      }, 150);
    }
  };

  // Clean up any stale legacy caches on mount
  useEffect(() => {
    try {
      const prefixes = ['quality_summary_swr_', 'quality_summary_v15_', 'quality_summary_v16_', 'v15_', 'v16_', 'perf_v5_', 'perf_v6_', 'perf_v7_', 'perf_v8_'];
      for (let i = localStorage.length - 1; i >= 0; i--) {
        const k = localStorage.key(i);
        if (k && prefixes.some(p => k.startsWith(p)) && !k.startsWith(SWR_STORAGE_KEY_PREFIX)) {
          localStorage.removeItem(k);
        }
      }
      for (let i = sessionStorage.length - 1; i >= 0; i--) {
        const k = sessionStorage.key(i);
        if (k && prefixes.some(p => k.startsWith(p)) && !k.startsWith(SWR_STORAGE_KEY_PREFIX)) {
          sessionStorage.removeItem(k);
        }
      }
    } catch (_) { }
  }, []);

  useEffect(() => {
    const timer = setTimeout(() => {
      fetchSummary(false);
    }, 80);
    return () => clearTimeout(timer);
  }, [selectedFormIds, startDate, endDate, timestampMode]);

  // Auto-refresh time-to-time when returning to tab or when another tab imports/updates reviews
  const lastAutoRefreshRef = useRef<number>(Date.now());
  useEffect(() => {
    const triggerRefreshIfStale = (force = false) => {
      const now = Date.now();
      if (force || now - lastAutoRefreshRef.current > 4000) {
        lastAutoRefreshRef.current = now;
        fetchSummary(true);
      }
    };
    const handleVisibility = () => {
      if (document.visibilityState === 'visible') {
        triggerRefreshIfStale(false);
      }
    };
    const handleFocus = () => triggerRefreshIfStale(false);
    const handleStorage = (e: StorageEvent) => {
      if (e.key === 'analytics_data_updated') {
        triggerRefreshIfStale(true);
      }
    };
    document.addEventListener('visibilitychange', handleVisibility);
    window.addEventListener('focus', handleFocus);
    window.addEventListener('storage', handleStorage);
    return () => {
      document.removeEventListener('visibilitychange', handleVisibility);
      window.removeEventListener('focus', handleFocus);
      window.removeEventListener('storage', handleStorage);
    };
  }, [selectedFormIds, startDate, endDate, timestampMode]);

  useEffect(() => {
    const handleClickOutside = (event: MouseEvent) => {
      if (formDropdownRef.current && !formDropdownRef.current.contains(event.target as Node)) {
        setIsFormDropdownOpen(false);
      }
    };
    if (isFormDropdownOpen) {
      document.addEventListener('mousedown', handleClickOutside);
    }
    return () => {
      document.removeEventListener('mousedown', handleClickOutside);
    };
  }, [isFormDropdownOpen]);

  const combinedReportTitle = useMemo(() => {
    if (selectedFormIds.length === 0) return 'Combined Quality Summary (All Forms)';
    const titles = selectedFormIds
      .map(id => allAvailableForms.find(f => f.id === id || f._id === id)?.title)
      .filter(Boolean);
    if (titles.length === 0) return `Combined Quality Summary (${selectedFormIds.length} Forms)`;
    if (titles.length <= 3) return titles.join(' + ');
    return `${titles.slice(0, 2).join(' + ')} + ${titles.length - 2} more`;
  }, [selectedFormIds, allAvailableForms]);

  const buildCombinedExcelInput = async () => {
    if (!data) return null;

    let performanceUsers: any[] = [];
    let defectTrackerForms: any[] = [];
    try {
      const [ptRes, dtRes]: any[] = await Promise.all([
        apiClient.getPerformanceTable({
          startDate,
          endDate,
          formIds: selectedFormIds.length > 0 ? selectedFormIds : undefined,
          limit: 500,
          bypassCache: true
        }),
        apiClient.getDefectTracker({
          startDate,
          endDate,
          formIds: selectedFormIds.length > 0 ? selectedFormIds : undefined
        }).catch(() => null)
      ]);
      performanceUsers = ptRes?.data?.users || ptRes?.users || ptRes?.data || [];
      if (!Array.isArray(performanceUsers)) performanceUsers = [];
      defectTrackerForms = dtRes?.data?.forms || [];
      if (!Array.isArray(defectTrackerForms)) defectTrackerForms = [];
    } catch (err) {
      console.warn('Could not load performance table breakdown for daily report:', err);
    }

    const selectedSet = new Set(selectedFormIds.map(id => String(id).trim()));
    const filteredFormsSummary = selectedSet.size > 0
      ? (data.formsSummary || []).filter(f => selectedSet.has(String(f.id)) || selectedSet.has(String(f._id)))
      : (data.formsSummary || []);

    const filteredRawResponses = selectedSet.size > 0
      ? (data.rawResponses || []).filter((r: any) => !r.formId || selectedSet.has(String(r.formId)) || filteredFormsSummary.some(f => f.title === r.formTitle))
      : (data.rawResponses || []);

    const fmtDmy = (iso: string) => iso.split('-').reverse().join('-');
    const dateLabel = dateRange === 'all'
      ? 'All Time'
      : (startDate && endDate)
        ? (startDate === endDate ? fmtDmy(endDate) : `${fmtDmy(startDate)} to ${fmtDmy(endDate)}`)
        : new Date().toLocaleDateString('en-GB').replace(/\//g, '-');

    const inputPayload = {
      summary: data.summary,
      formsSummary: filteredFormsSummary,
      inspectors: data.inspectors || [],
      defectBreakdown: data.defectBreakdown || [],
      rawResponses: filteredRawResponses,
      performanceUsers,
      defectTrackerForms,
      dateLabel
    };
    return inputPayload;
  };

  const getDailyReportFileName = () => {
    const dateStr = new Date().toISOString().split('T')[0];
    const rangeTag = dateRange === 'custom' && startDate && endDate ? `${startDate}_to_${endDate}` : dateRange;
    if (selectedFormIds.length === 1) {
      const title = allAvailableForms.find(f => f.id === selectedFormIds[0] || f._id === selectedFormIds[0])?.title || 'Form';
      const safeTitle = title.replace(/[^a-zA-Z0-9_-]/g, '_');
      return `${safeTitle}_Daily_Report_${rangeTag}_${dateStr}.xlsx`;
    }
    const prefix = selectedFormIds.length > 1 ? `Daily_Report_${selectedFormIds.length}_Forms` : 'Daily_Report_All_Forms';
    return `${prefix}_${rangeTag}_${dateStr}.xlsx`;
  };

  const handleExportExcel = async () => {
    const payload = await buildCombinedExcelInput();
    if (!payload) return;
    const { base64 } = await buildDailyReportBase64WithPhotos(payload);
    if (!base64) return;
    const bytes = Uint8Array.from(atob(base64), c => c.charCodeAt(0));
    const blob = new Blob([bytes], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = getDailyReportFileName();
    a.click();
    URL.revokeObjectURL(url);
  };

  const generateCombinedExcelBase64 = async (opts?: { previewOnly?: boolean }) => {
    const payload = await buildCombinedExcelInput();
    const fileName = getDailyReportFileName();
    if (!payload) {
      return { base64: '', fileName };
    }
    if (opts?.previewOnly) {
      const wb = buildDailyReportWorkbook(payload);
      return { base64: '', fileName, wb };
    }
    try {
      const { base64, wb } = await buildDailyReportBase64WithPhotos(payload);
      if (base64) return { base64, fileName, wb };
    } catch (err) {
      console.warn('Daily report photo embedding failed, using workbook without photos:', err);
    }
    const wb = buildDailyReportWorkbook(payload);
    const base64 = XLSX.write(wb, { bookType: 'xlsx', type: 'base64' });
    return { base64, fileName, wb };
  };

  const generateAttendanceReportBase64 = async (opts?: { previewOnly?: boolean }) => {
    const todayStr = new Date().toISOString().split('T')[0];
    const effEnd = endDate || todayStr;
    const effStart = startDate || (() => {
      const d = new Date();
      d.setDate(d.getDate() - 29);
      return d.toISOString().split('T')[0];
    })();
    const fileName = `Attendance_Summary_${effStart}_to_${effEnd}.xlsx`;

    try {
      const [hrRes, insRes, ptRes]: any[] = await Promise.all([
        apiClient.getHRAttendanceReport({ startDate: effStart, endDate: effEnd }).catch(() => null),
        apiClient.getInspectors().catch(() => null),
        apiClient.getPerformanceTable({
          startDate: effStart,
          endDate: effEnd,
          formIds: selectedFormIds.length > 0 ? selectedFormIds : undefined,
          limit: 500
        }).catch(() => null)
      ]);
      const logs = hrRes?.detailedLogs || hrRes?.data?.detailedLogs || [];
      const inspectors = Array.isArray(insRes?.data) ? insRes.data : (Array.isArray(insRes) ? insRes : []);
      const perfUsers = ptRes?.data?.users || ptRes?.users || ptRes?.data || [];

      const wb = buildAttendanceReportWorkbook({
        startDate: effStart,
        endDate: effEnd,
        inspectors,
        logs,
        perfUsers
      });
      if (opts?.previewOnly) {
        return { base64: '', fileName, wb };
      }
      const base64 = XLSX.write(wb, { bookType: 'xlsx', type: 'base64' });
      return { base64, fileName, wb };
    } catch (err) {
      console.error('Failed to build Attendance report for email:', err);
      return { base64: '', fileName };
    }
  };

  const generateDefectTrackerBase64 = async (opts?: { previewOnly?: boolean }) => {
    const dateStr = new Date().toISOString().split('T')[0];
    const rangeTag = dateRange === 'custom' && startDate && endDate ? `${startDate}_to_${endDate}` : dateRange;
    const prefix = selectedFormIds.length === 1
      ? (allAvailableForms.find(f => f.id === selectedFormIds[0] || f._id === selectedFormIds[0])?.title || 'Form').replace(/[^a-zA-Z0-9_-]/g, '_')
      : selectedFormIds.length > 1
        ? `${selectedFormIds.length}_Forms`
        : 'All_Forms';
    const fileName = `TVS_Hosur_Defect_Tracker_${prefix}_${rangeTag}_${dateStr}.xlsx`;

    try {
      const [res, ptRes]: any[] = await Promise.all([
        apiClient.getDefectTracker({
          startDate,
          endDate,
          formIds: selectedFormIds.length > 0 ? selectedFormIds : undefined
        }),
        opts?.previewOnly
          ? Promise.resolve(null)
          : apiClient.getPerformanceTable({
            startDate,
            endDate,
            formIds: selectedFormIds.length > 0 ? selectedFormIds : undefined,
            limit: 500
          }).catch(() => null)
      ]);
      const rawTracker = res?.data?.forms ? res.data : (res?.forms ? res : null);
      const fallbackFormsList = (data?.formsSummary || []).filter((f: any) =>
        selectedFormIds.length === 0 || selectedFormIds.includes(f.id) || (f._id && selectedFormIds.includes(f._id))
      );
      const trackerFormsList = (rawTracker?.forms && rawTracker.forms.length > 0)
        ? rawTracker.forms
        : fallbackFormsList.map((f: any) => ({
          id: f.id || f._id,
          _id: f._id || f.id,
          title: f.title,
          ownerTenantName: f.ownerTenantName || f.tenantName,
          dailyTotals: {},
          topDefects: [],
          dailyEfficiency: []
        }));
      const trackerData = {
        forms: trackerFormsList,
        monthLabel: rawTracker?.monthLabel || ''
      };
      const perfUsers: any[] = ptRes?.data?.users || ptRes?.users || ptRes?.data || [];
      const enrichedForms = (trackerData.forms || []).map((f: any) => {
        const formInspectors: any[] = [];
        if (Array.isArray(perfUsers)) {
          perfUsers.forEach(u => {
            const st = Array.isArray(u.formBreakdown)
              ? u.formBreakdown.find((fb: any) => fb.formId === f.id || fb.formId === f._id || fb.formTitle === f.title)
              : (u.formBreakdown?.[f.id] || u.formBreakdown?.[f._id]);
            if (st && (st.totalSubmitted || st.totalChecked)) {
              formInspectors.push({
                name: u.name || u.username || 'Unknown',
                total: st.totalSubmitted ?? st.totalChecked ?? 0,
                directOk: st.directOk ?? st.accepted ?? 0,
                rework: (st.reworkPending ?? 0) + (st.reworkAccepted ?? 0),
                rejected: st.rejected ?? 0,
                dispatched: st.dispatched ?? 0,
                biwAccepted: st.biwAccepted ?? 0,
                biwReworked: st.biwReworked ?? 0,
                tvsAccepted: st.tvsAccepted ?? 0,
                tvsReworked: st.tvsReworked ?? 0
              });
            }
          });
        }
        return { ...f, inspectors: formInspectors };
      });
      const selectedSet = new Set(selectedFormIds.map(id => String(id).trim()));
      const filteredFormsSummary = selectedSet.size > 0
        ? (data?.formsSummary || []).filter(f => selectedSet.has(String(f.id)) || selectedSet.has(String(f._id)))
        : (data?.formsSummary || []);
      const periodLabel = startDate && endDate ? `${startDate} to ${endDate}` : (trackerData.monthLabel || rangeTag);
      const wb = buildDefectTrackerWorkbook({
        forms: enrichedForms,
        monthLabel: periodLabel,
        dashboardSummary: data?.summary,
        formsSummary: filteredFormsSummary
      });
      if (opts?.previewOnly) {
        return { base64: '', fileName, wb };
      }
      let base64 = '';
      try {
        base64 = await buildDefectTrackerBase64WithCharts({
          forms: enrichedForms,
          monthLabel: periodLabel,
          dashboardSummary: data?.summary,
          formsSummary: filteredFormsSummary
        });
      } catch (chartErr) {
        console.warn('Defect tracker chart build failed, using workbook fallback:', chartErr);
      }
      if (!base64) {
        base64 = XLSX.write(wb, { bookType: 'xlsx', type: 'base64' });
      }
      return { base64, fileName, wb };
    } catch (err) {
      console.error('Failed to generate defect tracker Excel:', err);
      return { base64: '', fileName };
    }
  };

  const generatePerformanceCycleExcelBase64 = async (opts?: { previewOnly?: boolean }) => {
    const now = new Date();
    const prevMonth = new Date(now.getFullYear(), now.getMonth() - 1, 24);
    const currMonth24 = new Date(now.getFullYear(), now.getMonth(), 24);
    const fmt = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    const cycleStart = fmt(prevMonth);
    const cycleEnd = fmt(currMonth24);
    const fileName = `Performance_Table_DayWise_${cycleStart}_to_${cycleEnd}.xlsx`;

    try {
      const [ptRes, qsRes]: any[] = await Promise.all([
        apiClient.getPerformanceTable({
          startDate: cycleStart,
          endDate: cycleEnd,
          formIds: selectedFormIds.length > 0 ? selectedFormIds : undefined,
          limit: 500
        }),
        apiClient.getQualitySummary({
          startDate: cycleStart,
          endDate: cycleEnd,
          formIds: selectedFormIds.length > 0 ? selectedFormIds : undefined
        }).catch(() => null)
      ]);

      const users: any[] = ptRes?.data?.users || ptRes?.users || ptRes?.data || [];
      const dayEntries: any[] = qsRes?.data?.dailyReviewEntries || qsRes?.dailyReviewEntries || data?.dailyReviewEntries || [];

      const wb = XLSX.utils.book_new();

      // Sheet 1: Performance Table (24th prev month to 24th current month)
      let sumChecked = 0, sumDir = 0, sumRewAcc = 0, sumRewPend = 0, sumRej = 0, sumDisp = 0;
      let sumBiwRev = 0, sumBiwAcc = 0, sumBiwRej = 0, sumBiwRew = 0;
      let sumTvsRev = 0, sumTvsAcc = 0, sumTvsRej = 0, sumTvsRew = 0;
      const ptDataRows: any[][] = [];
      users.forEach((u: any) => {
        const chk = u.totalChecked ?? u.totalSubmitted ?? 0;
        const dir = u.directOk ?? u.accepted ?? 0;
        const ra = u.reworkAccepted ?? 0;
        const rp = u.reworkPending ?? 0;
        const rej = u.rejected ?? 0;
        const disp = u.dispatched ?? 0;
        const bRev = u.biwTotalReviewed ?? ((u.biwAccepted || 0) + (u.biwRejected || 0) + (u.biwReworked || 0));
        const bAcc = u.biwAccepted ?? 0;
        const bRej = u.biwRejected ?? 0;
        const bRew = u.biwReworked ?? 0;
        const tRev = u.tvsTotalReviewed ?? ((u.tvsAccepted || 0) + (u.tvsRejected || 0) + (u.tvsReworked || 0));
        const tAcc = u.tvsAccepted ?? 0;
        const tRej = u.tvsRejected ?? 0;
        const tRew = u.tvsReworked ?? 0;
        sumChecked += chk; sumDir += dir; sumRewAcc += ra; sumRewPend += rp; sumRej += rej; sumDisp += disp;
        sumBiwRev += bRev; sumBiwAcc += bAcc; sumBiwRej += bRej; sumBiwRew += bRew;
        sumTvsRev += tRev; sumTvsAcc += tAcc; sumTvsRej += tRej; sumTvsRew += tRew;
        ptDataRows.push([
          u.name || u.username || 'Unknown',
          u.tenantName || u.plantName || '',
          chk, dir, ra, rp, rej, disp,
          bRev, bAcc, bRej, bRew,
          tRev, tAcc, tRej, tRew,
          u.performanceScore != null ? `${u.performanceScore}%` : '-'
        ]);
      });

      const ptRows: any[][] = [
        [`Performance Table & Dashboard (${cycleStart} to ${cycleEnd})`],
        ['Total Staff', users.length, 'Total Checked', sumChecked, 'Direct Ok', sumDir, 'Dispatched', sumDisp, 'BIW Reviewed', sumBiwRev, 'TVS Reviewed', sumTvsRev],
        [],
        [
          'Inspector / User', 'Plant / Tenant', 'Total Checked', 'Direct Ok', 'Rework Accepted', 'Rework Pending',
          'Rejected', 'Dispatched', 'BIW Reviewed', 'BIW Accepted', 'BIW Rejected', 'BIW Reworked',
          'TVS Reviewed', 'TVS Accepted', 'TVS Rejected', 'TVS Reworked', 'Score %'
        ],
        ...ptDataRows,
        [
          'TOTAL', `${users.length} Staff`, sumChecked, sumDir, sumRewAcc, sumRewPend, sumRej, sumDisp,
          sumBiwRev, sumBiwAcc, sumBiwRej, sumBiwRew, sumTvsRev, sumTvsAcc, sumTvsRej, sumTvsRew,
          sumChecked > 0 ? `${Math.round((sumDir / sumChecked) * 100)}%` : '-'
        ]
      ];
      const wsPt = XLSX.utils.aoa_to_sheet(ptRows);
      wsPt['!merges'] = [{ s: { r: 0, c: 0 }, e: { r: 0, c: 16 } }];
      wsPt['!cols'] = [{ wch: 24 }, { wch: 16 }, ...Array(15).fill({ wch: 15 })];
      const styleBanner = { font: { bold: true, sz: 12, color: { rgb: 'FFFFFF' } }, fill: { fgColor: { rgb: '1E3A8A' } }, alignment: { horizontal: 'left', vertical: 'center' } };
      const styleSubBold = { font: { bold: true, sz: 10, color: { rgb: '1E293B' } }, fill: { fgColor: { rgb: 'E0E7FF' } }, alignment: { horizontal: 'center', vertical: 'center' } };
      const styleHdr = { font: { bold: true, sz: 10, color: { rgb: 'FFFFFF' } }, fill: { fgColor: { rgb: '334155' } }, alignment: { horizontal: 'center', vertical: 'center', wrapText: true } };
      const styleTot = { font: { bold: true, sz: 10, color: { rgb: '0F172A' } }, fill: { fgColor: { rgb: 'FEF08A' } }, alignment: { horizontal: 'center', vertical: 'center' } };
      for (let c = 0; c <= 16; c++) {
        const c0 = XLSX.utils.encode_cell({ r: 0, c }); if (wsPt[c0]) wsPt[c0].s = styleBanner;
        const c1 = XLSX.utils.encode_cell({ r: 1, c }); if (wsPt[c1]) wsPt[c1].s = styleSubBold;
        const c3 = XLSX.utils.encode_cell({ r: 3, c }); if (wsPt[c3]) wsPt[c3].s = styleHdr;
        const cLast = XLSX.utils.encode_cell({ r: ptRows.length - 1, c }); if (wsPt[cLast]) wsPt[cLast].s = styleTot;
      }
      XLSX.utils.book_append_sheet(wb, wsPt, 'Performance Table');

      // Sheet 2: Day-Wise Contribution
      const dwRows: any[][] = [
        [`Day-Wise BIW & TVS Contribution (${cycleStart} to ${cycleEnd})`],
        [],
        ['Date', 'Form / Tenant', 'BIW Entered', 'BIW Acc', 'BIW Rej', 'BIW Rew', 'TVS Entered', 'TVS Acc', 'TVS Rej', 'TVS Rew', 'Total']
      ];
      let dwBiwEnt = 0, dwBiwAcc = 0, dwBiwRej = 0, dwBiwRew = 0, dwTvsEnt = 0, dwTvsAcc = 0, dwTvsRej = 0, dwTvsRew = 0;
      dayEntries.forEach((d: any) => {
        const dateLabel = d.date || d._id || '';
        const biwEnt = d.biwEntered ?? d.biwCount ?? 0;
        const biwAcc = d.biwAccepted ?? 0;
        const biwRej = d.biwRejected ?? 0;
        const biwRew = d.biwReworked ?? 0;
        const tvsEnt = d.tvsEntered ?? d.tvsCount ?? 0;
        const tvsAcc = d.tvsAccepted ?? 0;
        const tvsRej = d.tvsRejected ?? 0;
        const tvsRew = d.tvsReworked ?? 0;
        dwBiwEnt += biwEnt; dwBiwAcc += biwAcc; dwBiwRej += biwRej; dwBiwRew += biwRew;
        dwTvsEnt += tvsEnt; dwTvsAcc += tvsAcc; dwTvsRej += tvsRej; dwTvsRew += tvsRew;
        dwRows.push([
          dateLabel,
          d.formTitle || d.tenantName || 'All',
          biwEnt,
          biwAcc,
          biwRej,
          biwRew,
          tvsEnt,
          tvsAcc,
          tvsRej,
          tvsRew,
          biwEnt + tvsEnt
        ]);
      });
      dwRows.push([
        'TOTAL', `${dayEntries.length} Days`,
        dwBiwEnt, dwBiwAcc, dwBiwRej, dwBiwRew,
        dwTvsEnt, dwTvsAcc, dwTvsRej, dwTvsRew,
        dwBiwEnt + dwTvsEnt
      ]);
      const wsDw = XLSX.utils.aoa_to_sheet(dwRows);
      wsDw['!merges'] = [{ s: { r: 0, c: 0 }, e: { r: 0, c: 10 } }];
      wsDw['!cols'] = [{ wch: 16 }, { wch: 26 }, ...Array(9).fill({ wch: 13 })];
      for (let c = 0; c <= 10; c++) {
        const c0 = XLSX.utils.encode_cell({ r: 0, c }); if (wsDw[c0]) wsDw[c0].s = styleBanner;
        const c2 = XLSX.utils.encode_cell({ r: 2, c }); if (wsDw[c2]) wsDw[c2].s = styleHdr;
        const cLast = XLSX.utils.encode_cell({ r: dwRows.length - 1, c }); if (wsDw[cLast]) wsDw[cLast].s = styleTot;
      }
      XLSX.utils.book_append_sheet(wb, wsDw, 'Day-Wise Contribution');

      if (opts?.previewOnly) {
        return { base64: '', fileName, wb };
      }
      const base64 = XLSX.write(wb, { bookType: 'xlsx', type: 'base64' });
      return { base64, fileName, wb };
    } catch (err) {
      console.error('Failed to generate Performance & Day-Wise Excel:', err);
      return { base64: '', fileName };
    }
  };

  const generateDefectTrackPptBase64 = async (opts?: { previewOnly?: boolean }) => {
    const dateStr = new Date().toISOString().split('T')[0];
    const rangeTag = dateRange === 'custom' && startDate && endDate ? `${startDate}_to_${endDate}` : dateRange;
    const prefix = selectedFormIds.length === 1
      ? (allAvailableForms.find(f => f.id === selectedFormIds[0] || f._id === selectedFormIds[0])?.title || 'Form').replace(/[^a-zA-Z0-9_-]/g, '_')
      : selectedFormIds.length > 1
        ? `${selectedFormIds.length}_Forms`
        : 'All_Forms';
    const fileName = `Defect_track_${prefix}_${rangeTag}_${dateStr}.pptx`;

    try {
      const [trackerRes, ptRes]: any[] = await Promise.all([
        apiClient.getDefectTracker({
          startDate,
          endDate,
          formIds: selectedFormIds.length > 0 ? selectedFormIds : undefined
        }).catch(() => null),
        apiClient.getPerformanceTable({
          startDate,
          endDate,
          formIds: selectedFormIds.length > 0 ? selectedFormIds : undefined,
          limit: 500
        }).catch(() => null)
      ]);

      const rawTracker = trackerRes?.data?.forms ? trackerRes.data : (trackerRes?.forms ? trackerRes : null);
      const fallbackTopDefects = [
        ...(Array.isArray(data?.defectBreakdown) ? data.defectBreakdown : []),
        ...(Array.isArray(data?.biwDefectBreakdown) ? data.biwDefectBreakdown : [])
      ]
        .map((d: any) => ({
          name: String(d.defectName || d.name || d.title || d._id || 'Defect'),
          qty: Number(d.count ?? d.qty ?? d.total ?? ((d.rejectedCount || 0) + (d.reworkCount || 0)))
        }))
        .filter((d) => d.qty > 0)
        .sort((a, b) => b.qty - a.qty)
        .slice(0, 10);

      const fallbackDailyTotals: Record<number, number> = {};
      const trendSource = Array.isArray(data?.reworkTrend) && data.reworkTrend.length > 0
        ? data.reworkTrend
        : (Array.isArray(data?.dailyTrend) && data.dailyTrend.length > 0
            ? data.dailyTrend
            : (Array.isArray(data?.performanceTrend) ? data.performanceTrend : []));
      trendSource.forEach((d: any) => {
        const dt = d.date ? new Date(d.date) : null;
        if (dt && !Number.isNaN(dt.getTime())) {
          const day = dt.getDate();
          const cnt = Number(
            d.rework ?? d.reworkCount ?? d.rejected ?? d.rejectedCount ?? d.defects ?? d.biwDefects ?? d.tvsDefects ?? d.count ?? 0
          );
          if (cnt > 0) fallbackDailyTotals[day] = (fallbackDailyTotals[day] || 0) + cnt;
        }
      });

      const fallbackPptFormsList = (data?.formsSummary || []).filter((f: any) =>
        selectedFormIds.length === 0 || selectedFormIds.includes(f.id) || (f._id && selectedFormIds.includes(f._id))
      );
      const trackerFormsList = (rawTracker?.forms && rawTracker.forms.length > 0)
        ? rawTracker.forms.map((f: any) => {
          let dailyMap = f.dailyTotals || {};
          const hasDaily = Object.values(dailyMap).some((v: any) => Number(v) > 0);
          if (!hasDaily && Array.isArray(f.dailyEfficiency) && f.dailyEfficiency.length > 0) {
            const effMap: Record<number, number> = {};
            f.dailyEfficiency.forEach((de: any) => {
              const dt = de.date ? new Date(de.date) : null;
              if (dt && !Number.isNaN(dt.getTime())) {
                const cnt = Number(de.rejected || Math.max(0, (de.total || 0) - (de.directOk || 0)));
                if (cnt > 0) effMap[dt.getDate()] = (effMap[dt.getDate()] || 0) + cnt;
              }
            });
            if (Object.keys(effMap).length > 0) dailyMap = effMap;
          }
          const finalHasDaily = Object.values(dailyMap).some((v: any) => Number(v) > 0);
          return {
            ...f,
            dailyTotals: (finalHasDaily || selectedFormIds.length !== 1) ? dailyMap : fallbackDailyTotals,
            topDefects: (Array.isArray(f.topDefects) && f.topDefects.length > 0) || selectedFormIds.length !== 1
              ? (f.topDefects || [])
              : fallbackTopDefects
          };
        })
        : fallbackPptFormsList.map((f: any) => ({
          id: f.id || f._id,
          _id: f._id || f.id,
          title: f.title,
          dailyTotals: fallbackDailyTotals,
          topDefects: fallbackTopDefects,
          dailyEfficiency: []
        }));
      const trackerData = {
        forms: trackerFormsList,
        monthLabel: rawTracker?.monthLabel || ''
      };
      const perfUsers: any[] = ptRes?.data?.users || ptRes?.users || ptRes?.data || [];

      const pptForms = (trackerData.forms || []).map((f: any) => {
        const formInspectors: Array<{ name: string; total: number; directOk: number }> = [];
        if (Array.isArray(perfUsers)) {
          perfUsers.forEach(u => {
            const st = Array.isArray(u.formBreakdown)
              ? u.formBreakdown.find((fb: any) => fb.formId === f.id || fb.formId === f._id || fb.formTitle === f.title)
              : (u.formBreakdown?.[f.id] || u.formBreakdown?.[f._id]);
            if (st && (st.totalSubmitted || st.totalChecked)) {
              formInspectors.push({
                name: u.name || u.username || 'Unknown',
                total: st.totalSubmitted ?? st.totalChecked ?? 0,
                directOk: st.directOk ?? st.accepted ?? 0
              });
            }
          });
        }
        return {
          id: f.id,
          title: f.title,
          dailyTotals: f.dailyTotals || {},
          topDefects: f.topDefects || [],
          dailyEfficiency: f.dailyEfficiency || [],
          inspectors: formInspectors
        };
      });

      const periodLabel = dateRange === 'all'
        ? 'All Time'
        : (startDate && endDate ? `${startDate} to ${endDate}` : dateStr);

      const { base64, slides } = await buildDefectTrackPpt({
        forms: pptForms,
        monthLabel: trackerData.monthLabel || new Date().toLocaleDateString('en-GB', { month: 'short', year: 'numeric' }),
        periodLabel,
        previewOnly: opts?.previewOnly
      });

      return { base64, fileName, pptSlides: slides };
    } catch (err) {
      console.error('Failed to generate Defect Track PPT:', err);
      const fallbackForms = (data?.formsSummary || [])
        .filter((f: any) => selectedFormIds.length === 0 || selectedFormIds.includes(f.id) || (f._id && selectedFormIds.includes(f._id)))
        .map((f: any) => f.title)
        .filter(Boolean);
      return {
        base64: '',
        fileName,
        pptSlides: opts?.previewOnly
          ? [{ kind: 'cover' as const, title: 'Location :', locations: fallbackForms }]
          : []
      };
    }
  };

  const getTierColor = (tier: string) => {
    switch (tier) {
      case 'exemplary': return 'text-green-600 bg-green-50 border-green-200';
      case 'exceeded': return 'text-blue-600 bg-blue-50 border-blue-200';
      case 'met': return 'text-yellow-600 bg-yellow-50 border-yellow-200';
      case 'partially-met': return 'text-red-600 bg-red-50 border-red-200';
      default: return 'text-gray-600 bg-gray-50 border-gray-200';
    }
  };

  const renderArrow = (arrow: string) => {
    switch (arrow) {
      case 'up': return <ArrowUp className="w-4 h-4 text-green-500" />;
      case 'up-right': return <ArrowUpRight className="w-4 h-4 text-blue-500" />;
      case 'right': return <ArrowRight className="w-4 h-4 text-yellow-500" />;
      case 'down': return <ArrowDown className="w-4 h-4 text-red-500" />;
      default: return null;
    }
  };


  const filteredDropdownForms = useMemo(() => {
    if (!formSearchQuery.trim()) return allAvailableForms;
    const q = formSearchQuery.toLowerCase().trim();
    return allAvailableForms.filter(f => String(f.title || '').toLowerCase().includes(q));
  }, [allAvailableForms, formSearchQuery]);

  const totalAllFormsInspections = useMemo(() => {
    return allAvailableForms.reduce((sum, f) => sum + (f.totalChecked || 0), 0);
  }, [allAvailableForms]);

  const selectedFormsInspections = useMemo(() => {
    if (selectedFormIds.length === 0) return data?.summary?.totalChecked || totalAllFormsInspections;
    if (data?.summary?.totalChecked !== undefined && selectedFormIds.length > 0) {
      return data.summary.totalChecked;
    }
    const idSet = new Set<string>();
    selectedFormIds.forEach(id => {
      idSet.add(id);
      const match = allAvailableForms.find(f => f.id === id || f._id === id);
      if (match?.id) idSet.add(match.id);
      if (match?._id) idSet.add(match._id);
    });
    return allAvailableForms
      .filter(f => idSet.has(f.id) || (f._id && idSet.has(f._id)))
      .reduce((sum, f) => sum + (f.totalChecked || 0), 0);
  }, [selectedFormIds, allAvailableForms, data?.summary?.totalChecked, totalAllFormsInspections]);

  const formButtonLabel = useMemo(() => {
    if (selectedFormIds.length === 0) {
      if (loading && !data) return "All My Forms (Loading...)";
      const count = data?.summary?.totalChecked !== undefined ? data.summary.totalChecked : totalAllFormsInspections;
      return dateRange !== 'all'
        ? `All My Forms (${count.toLocaleString()} in Period)`
        : `All My Forms (${count.toLocaleString()} Responses)`;
    }
    if (selectedFormIds.length === 1) {
      const single = allAvailableForms.find(f => f.id === selectedFormIds[0] || (f._id && f._id === selectedFormIds[0]));
      return single
        ? `${single.title} (${single.totalChecked !== undefined ? single.totalChecked.toLocaleString() : '...'} inspections)`
        : '1 Form Selected';
    }
    return `${selectedFormIds.length} Forms Selected (${selectedFormsInspections.toLocaleString()} inspections)`;
  }, [selectedFormIds, allAvailableForms, data?.summary?.totalChecked, totalAllFormsInspections, selectedFormsInspections, dateRange, loading, data]);

  const selectedSingleFormId = selectedFormIds.length === 1 ? selectedFormIds[0] : null;
  const selectedSingleForm = useMemo(() => {
    if (!selectedSingleFormId) return null;
    return allAvailableForms.find(f => f.id === selectedSingleFormId || f._id === selectedSingleFormId) || null;
  }, [selectedSingleFormId, allAvailableForms]);

  // When forms are selected, auto-switch to dashboard tab if currently on general data grid
  useEffect(() => {
    if (selectedFormIds.length === 1) {
      if (activeTab === 'data' || activeTab === 'combined-dashboard') {
        setActiveTab('form-dashboard');
      }
    } else if (selectedFormIds.length > 1) {
      if (activeTab === 'data' || activeTab === 'form-dashboard' || activeTab === 'form-responses') {
        setActiveTab('combined-dashboard');
      }
    } else if (selectedFormIds.length === 0) {
      if (activeTab === 'form-dashboard' || activeTab === 'form-responses' || activeTab === 'combined-dashboard') {
        setActiveTab('data');
      }
    }
  }, [selectedFormIds]);

  const renderDailyReviewEntriesBox = (focusMode: 'tvs' | 'biw') => {
    const entries = (data?.dailyReviewEntries || []).filter(
      (d) => (d.biwTotal || 0) > 0 || (d.tvsTotal || 0) > 0
    );

    const formRelationMap = (() => {
      const map = new Map<string, { isChild: boolean; isParent: boolean; parentTitle?: string; childTitles: string[] }>();
      const formsList = data?.formsSummary || [];
      const titleById = new Map<string, string>();
      formsList.forEach((fs: any) => {
        if (fs.id) titleById.set(String(fs.id), fs.title);
        if (fs._id) titleById.set(String(fs._id), fs.title);
      });
      const childrenByParent = new Map<string, string[]>();
      formsList.forEach((fs: any) => {
        if (fs.parentFormId) {
          const pid = String(fs.parentFormId);
          const list = childrenByParent.get(pid) || [];
          if (fs.title && !list.includes(fs.title)) list.push(fs.title);
          childrenByParent.set(pid, list);
        }
      });
      formsList.forEach((fs: any) => {
        const ids = [fs.id, fs._id].filter(Boolean).map(String);
        const childTitlesFromRefs: string[] = [];
        ids.forEach((fid) => {
          (childrenByParent.get(fid) || []).forEach((t) => {
            if (!childTitlesFromRefs.includes(t)) childTitlesFromRefs.push(t);
          });
        });
        (fs.childForms || []).forEach((cf: any) => {
          const cfId = typeof cf === 'string' ? cf : (cf?.formId || cf?.id || cf?._id);
          const cfTitle = (typeof cf === 'object' && (cf?.title || cf?.formTitle)) || (cfId ? titleById.get(String(cfId)) : undefined);
          if (cfTitle && !childTitlesFromRefs.includes(cfTitle)) childTitlesFromRefs.push(cfTitle);
        });
        const isChild = Boolean(fs.isChildForm || fs.parentFormId);
        const isParent = Boolean((fs.childForms && fs.childForms.length > 0) || childTitlesFromRefs.length > 0);
        const parentTitle = fs.parentFormTitle || (fs.parentFormId ? titleById.get(String(fs.parentFormId)) : undefined);
        const info = { isChild, isParent, parentTitle, childTitles: childTitlesFromRefs };
        ids.forEach((fid) => map.set(fid, info));
      });
      return map;
    })();
    const formatDayLabel = (isoDay: string) => {
      try {
        const d = new Date(`${isoDay}T00:00:00+05:30`);
        return d.toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' });
      } catch {
        return isoDay;
      }
    };

    const navigateToReviewedResponses = (
      formId: string | undefined,
      dayIso: string,
      kind: 'biw' | 'tvs' | 'all',
      outcome: 'reviewed' | 'accepted' | 'rejected' | 'rework' = 'reviewed'
    ) => {
      if (!formId) return;
      const statusParam = kind === 'biw'
        ? `&biwStatus=${outcome}`
        : kind === 'tvs'
          ? `&tvsStatus=${outcome}`
          : '';
      navigate(`/forms/${formId}/analytics?tab=responses${statusParam}&reviewDate=${dayIso}`);
    };

    return (
      <div className="bg-white rounded-xl p-5 border border-gray-200 shadow-xs">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 mb-4 pb-3 border-b border-gray-100">
          <div>
            <h4 className="font-bold text-gray-900 flex items-center gap-2">
              <Calendar className={`w-5 h-5 ${focusMode === 'tvs' ? 'text-purple-600' : 'text-blue-600'}`} />
              <span>Day-Wise BIW &amp; TVS Reviews Entered</span>
            </h4>
            <p className="text-xs text-gray-500 mt-0.5">
              Daily {reviewBreakdownTab === 'forms' ? 'form-wise' : 'tenant-wise'} count of BIW and TVS reviews entered by your organization (click counts to view responses)
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2 self-start sm:self-auto">
            <div className="flex items-center bg-gray-100 p-0.5 rounded-lg text-xs font-semibold">
              <button
                type="button"
                onClick={() => setReviewBreakdownTab('forms')}
                className={`px-2.5 py-1 rounded-md transition-all ${reviewBreakdownTab === 'forms'
                    ? 'bg-white text-purple-700 shadow-xs font-bold'
                    : 'text-gray-600 hover:text-gray-900'
                  }`}
              >
                Form-Wise
              </button>
              <button
                type="button"
                onClick={() => setReviewBreakdownTab('tenants')}
                className={`px-2.5 py-1 rounded-md transition-all ${reviewBreakdownTab === 'tenants'
                    ? 'bg-white text-purple-700 shadow-xs font-bold'
                    : 'text-gray-600 hover:text-gray-900'
                  }`}
              >
                Tenant-Wise
              </button>
            </div>
          </div>
        </div>

        {entries.length === 0 ? (
          <div className="py-10 text-center text-sm text-gray-400">
            No BIW or TVS reviews entered by your organization in this period.
          </div>
        ) : (
          <div className="overflow-x-auto max-h-[460px] overflow-y-auto rounded-xl border border-gray-200">
            <table className="min-w-full divide-y divide-gray-200 text-xs">
              <thead className="bg-gray-50 sticky top-0 z-10">
                <tr>
                  <th className="px-4 py-2.5 text-left font-bold uppercase tracking-wider text-gray-600">
                    {reviewBreakdownTab === 'forms' ? 'Date / Form Name' : 'Date / Tenant Name'}
                  </th>
                  <th className="px-3 py-2.5 text-center font-bold uppercase tracking-wider text-blue-700 bg-blue-50/70 border-l border-blue-100">
                    BIW Entered
                  </th>
                  <th className="px-2.5 py-2.5 text-center font-bold uppercase tracking-wider text-emerald-700 bg-blue-50/40">
                    Acc
                  </th>
                  <th className="px-2.5 py-2.5 text-center font-bold uppercase tracking-wider text-rose-700 bg-blue-50/40">
                    Rej
                  </th>
                  <th className="px-2.5 py-2.5 text-center font-bold uppercase tracking-wider text-amber-700 bg-blue-50/40">
                    Rew
                  </th>
                  <th className="px-3 py-2.5 text-center font-bold uppercase tracking-wider text-purple-700 bg-purple-50/70 border-l border-purple-100">
                    TVS Entered
                  </th>
                  <th className="px-2.5 py-2.5 text-center font-bold uppercase tracking-wider text-emerald-700 bg-purple-50/40">
                    Acc
                  </th>
                  <th className="px-2.5 py-2.5 text-center font-bold uppercase tracking-wider text-rose-700 bg-purple-50/40">
                    Rej
                  </th>
                  <th className="px-2.5 py-2.5 text-center font-bold uppercase tracking-wider text-amber-700 bg-purple-50/40">
                    Rew
                  </th>
                  <th className="px-3 py-2.5 text-center font-bold uppercase tracking-wider text-gray-700 border-l border-gray-200">
                    Total
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-100 bg-white">
                {entries.map((day) => {
                  const dayTotal = (day.biwTotal || 0) + (day.tvsTotal || 0);
                  const tenantRows = day.tenants && day.tenants.length > 0
                    ? day.tenants
                    : Object.values(
                      (day.forms || []).reduce((acc: Record<string, {
                        tenantName: string;
                        biwCount: number; biwAccepted: number; biwRejected: number; biwReworked: number;
                        tvsCount: number; tvsAccepted: number; tvsRejected: number; tvsReworked: number;
                      }>, f) => {
                        const tn = f.tenantName || 'Unknown Plant';
                        if (!acc[tn]) {
                          acc[tn] = {
                            tenantName: tn,
                            biwCount: 0, biwAccepted: 0, biwRejected: 0, biwReworked: 0,
                            tvsCount: 0, tvsAccepted: 0, tvsRejected: 0, tvsReworked: 0
                          };
                        }
                        acc[tn].biwCount += f.biwCount || 0;
                        acc[tn].biwAccepted += f.biwAccepted || 0;
                        acc[tn].biwRejected += f.biwRejected || 0;
                        acc[tn].biwReworked += f.biwReworked || 0;
                        acc[tn].tvsCount += f.tvsCount || 0;
                        acc[tn].tvsAccepted += f.tvsAccepted || 0;
                        acc[tn].tvsRejected += f.tvsRejected || 0;
                        acc[tn].tvsReworked += f.tvsReworked || 0;
                        return acc;
                      }, {})
                    ).sort((a, b) => (b.biwCount + b.tvsCount) - (a.biwCount + a.tvsCount));

                  const childCount = reviewBreakdownTab === 'forms' ? (day.forms || []).length : tenantRows.length;

                  const renderClickableCount = (
                    val: number,
                    formId: string | undefined,
                    kind: 'biw' | 'tvs' | 'all',
                    outcome: 'reviewed' | 'accepted' | 'rejected' | 'rework',
                    hoverClass: string
                  ) => {
                    if (formId && val > 0) {
                      return (
                        <button
                          type="button"
                          onClick={() => navigateToReviewedResponses(formId, day.date, kind, outcome)}
                          title="Click to view filtered responses in Table ↗"
                          className={`px-1.5 py-0.5 rounded hover:underline cursor-pointer ${hoverClass}`}
                        >
                          {val.toLocaleString()}
                        </button>
                      );
                    }
                    return val.toLocaleString();
                  };

                  const renderReviewerAndSubmitterRows = (reviewers: DailyReviewerItem[], parentRowKey: string) =>
                    reviewers.map((rv, rIdx) => {
                      const rvKey = `${parentRowKey}-rv-${rIdx}`;
                      const rvTotal = (rv.biwCount || 0) + (rv.tvsCount || 0);
                      const subs = rv.submitters || [];
                      const hasSubs = subs.length > 0;
                      const isRvExpanded = !!expandedReviewRows[rvKey];
                      return (
                        <React.Fragment key={rvKey}>
                          <tr className="bg-purple-50/20 text-[11px] hover:bg-purple-50/40">
                            <td className="pl-12 pr-4 py-1.5 text-gray-600">
                              <div className="flex items-center gap-1.5">
                                {hasSubs ? (
                                  <button
                                    type="button"
                                    onClick={() => setExpandedReviewRows((prev) => ({ ...prev, [rvKey]: !prev[rvKey] }))}
                                    title="Show tenant inspectors reviewed"
                                    className="p-0.5 rounded hover:bg-purple-200/60 text-purple-600 cursor-pointer"
                                  >
                                    {isRvExpanded ? <ChevronDown className="w-3 h-3" /> : <ChevronRight className="w-3 h-3" />}
                                  </button>
                                ) : (
                                  <span className="text-purple-400">•</span>
                                )}
                                <span className="font-semibold text-gray-800">{rv.reviewerName}</span>
                                {hasSubs && (
                                  <button
                                    type="button"
                                    onClick={() => setExpandedReviewRows((prev) => ({ ...prev, [rvKey]: !prev[rvKey] }))}
                                    className="text-[10px] font-semibold px-1.5 py-0.5 rounded bg-emerald-50 text-emerald-700 hover:bg-emerald-100 cursor-pointer"
                                  >
                                    {subs.length} inspector{subs.length !== 1 ? 's' : ''}
                                  </button>
                                )}
                              </div>
                            </td>
                            <td className="px-3 py-1.5 text-center tabular-nums text-blue-600 border-l border-blue-100">{(rv.biwCount || 0).toLocaleString()}</td>
                            <td className="px-2.5 py-1.5 text-center tabular-nums text-emerald-600">{(rv.biwAccepted || 0).toLocaleString()}</td>
                            <td className="px-2.5 py-1.5 text-center tabular-nums text-rose-600">{(rv.biwRejected || 0).toLocaleString()}</td>
                            <td className="px-2.5 py-1.5 text-center tabular-nums text-amber-600">{(rv.biwReworked || 0).toLocaleString()}</td>
                            <td className="px-3 py-1.5 text-center tabular-nums text-purple-600 border-l border-purple-100">{(rv.tvsCount || 0).toLocaleString()}</td>
                            <td className="px-2.5 py-1.5 text-center tabular-nums text-emerald-600">{(rv.tvsAccepted || 0).toLocaleString()}</td>
                            <td className="px-2.5 py-1.5 text-center tabular-nums text-rose-600">{(rv.tvsRejected || 0).toLocaleString()}</td>
                            <td className="px-2.5 py-1.5 text-center tabular-nums text-amber-600">{(rv.tvsReworked || 0).toLocaleString()}</td>
                            <td className="px-3 py-1.5 text-center tabular-nums font-semibold text-gray-700 border-l border-gray-200">{rvTotal.toLocaleString()}</td>
                          </tr>
                          {isRvExpanded && subs.map((sb, sIdx) => {
                            const sbTotal = (sb.biwCount || 0) + (sb.tvsCount || 0);
                            return (
                              <tr key={`${rvKey}-sb-${sIdx}`} className="bg-emerald-50/25 text-[11px]">
                                <td className="pl-20 pr-4 py-1 text-gray-600">
                                  <span className="text-emerald-500 mr-1.5">↳</span>
                                  <span className="font-medium text-gray-800">{sb.submitterName}</span>
                                </td>
                                <td className="px-3 py-1 text-center tabular-nums text-blue-600 border-l border-blue-100">{(sb.biwCount || 0).toLocaleString()}</td>
                                <td className="px-2.5 py-1 text-center tabular-nums text-emerald-600">{(sb.biwAccepted || 0).toLocaleString()}</td>
                                <td className="px-2.5 py-1 text-center tabular-nums text-rose-600">{(sb.biwRejected || 0).toLocaleString()}</td>
                                <td className="px-2.5 py-1 text-center tabular-nums text-amber-600">{(sb.biwReworked || 0).toLocaleString()}</td>
                                <td className="px-3 py-1 text-center tabular-nums text-purple-600 border-l border-purple-100">{(sb.tvsCount || 0).toLocaleString()}</td>
                                <td className="px-2.5 py-1 text-center tabular-nums text-emerald-600">{(sb.tvsAccepted || 0).toLocaleString()}</td>
                                <td className="px-2.5 py-1 text-center tabular-nums text-rose-600">{(sb.tvsRejected || 0).toLocaleString()}</td>
                                <td className="px-2.5 py-1 text-center tabular-nums text-amber-600">{(sb.tvsReworked || 0).toLocaleString()}</td>
                                <td className="px-3 py-1 text-center tabular-nums font-semibold text-gray-700 border-l border-gray-200">{sbTotal.toLocaleString()}</td>
                              </tr>
                            );
                          })}
                        </React.Fragment>
                      );
                    });

                  return (
                    <React.Fragment key={day.date}>
                      {/* Day Summary Row */}
                      <tr className="bg-slate-50/90 hover:bg-slate-100/80 font-bold">
                        <td className="px-4 py-2.5 text-gray-900 whitespace-nowrap">
                          <div className="flex items-center gap-2">
                            <span>{formatDayLabel(day.date)}</span>
                            <span className="text-[10px] font-semibold px-2 py-0.5 rounded-full bg-gray-200/80 text-gray-700">
                              {childCount} {reviewBreakdownTab === 'forms' ? 'form' : 'tenant'}{childCount !== 1 ? 's' : ''}
                            </span>
                          </div>
                        </td>
                        <td className="px-3 py-2.5 text-center tabular-nums text-blue-700 bg-blue-50/40 border-l border-blue-100">
                          {(day.biwTotal || 0).toLocaleString()}
                        </td>
                        <td className="px-2.5 py-2.5 text-center tabular-nums text-emerald-700 bg-blue-50/20">
                          {(day.biwAccepted || 0).toLocaleString()}
                        </td>
                        <td className="px-2.5 py-2.5 text-center tabular-nums text-rose-700 bg-blue-50/20">
                          {(day.biwRejected || 0).toLocaleString()}
                        </td>
                        <td className="px-2.5 py-2.5 text-center tabular-nums text-amber-700 bg-blue-50/20">
                          {(day.biwReworked || 0).toLocaleString()}
                        </td>
                        <td className="px-3 py-2.5 text-center tabular-nums text-purple-700 bg-purple-50/40 border-l border-purple-100">
                          {(day.tvsTotal || 0).toLocaleString()}
                        </td>
                        <td className="px-2.5 py-2.5 text-center tabular-nums text-emerald-700 bg-purple-50/20">
                          {(day.tvsAccepted || 0).toLocaleString()}
                        </td>
                        <td className="px-2.5 py-2.5 text-center tabular-nums text-rose-700 bg-purple-50/20">
                          {(day.tvsRejected || 0).toLocaleString()}
                        </td>
                        <td className="px-2.5 py-2.5 text-center tabular-nums text-amber-700 bg-purple-50/20">
                          {(day.tvsReworked || 0).toLocaleString()}
                        </td>
                        <td className="px-3 py-2.5 text-center tabular-nums text-gray-900 border-l border-gray-200">
                          {dayTotal.toLocaleString()}
                        </td>
                      </tr>
                      {reviewBreakdownTab === 'forms' ? (
                        (day.forms || []).map((f, idx) => {
                          const fTotal = (f.biwCount || 0) + (f.tvsCount || 0);
                          const rowKey = `${day.date}-f-${f.formId || f.formTitle}-${idx}`;
                          const hasReviewers = (f.reviewers || []).length > 0;
                          const isExpanded = !!expandedReviewRows[rowKey];
                          return (
                            <React.Fragment key={rowKey}>
                              <tr className="hover:bg-gray-50/80">
                                <td className="pl-7 pr-4 py-2 text-gray-700">
                                  <div className="flex items-center gap-1.5">
                                    {hasReviewers ? (
                                      <button
                                        type="button"
                                        onClick={() => setExpandedReviewRows((prev) => ({ ...prev, [rowKey]: !prev[rowKey] }))}
                                        title="Show who entered these reviews"
                                        className="p-0.5 rounded hover:bg-gray-200 text-gray-500 cursor-pointer"
                                      >
                                        {isExpanded ? <ChevronDown className="w-3.5 h-3.5" /> : <ChevronRight className="w-3.5 h-3.5" />}
                                      </button>
                                    ) : (
                                      <span className="text-gray-400">↳</span>
                                    )}
                                    <button
                                      type="button"
                                      disabled={!f.formId}
                                      onClick={() => navigateToReviewedResponses(f.formId, day.date, (f.tvsCount || 0) >= (f.biwCount || 0) ? 'tvs' : 'biw')}
                                      title={f.formId ? `Click to view filtered responses for ${f.formTitle} on ${formatDayLabel(day.date)}` : undefined}
                                      className={`font-medium text-left ${f.formId ? 'hover:text-blue-600 hover:underline cursor-pointer' : ''}`}
                                    >
                                      {f.formTitle}
                                    </button>
                                    {f.tenantName && (
                                      <span className="text-[10px] font-semibold px-1.5 py-0.5 rounded bg-gray-100 text-gray-600">
                                        {f.tenantName}
                                      </span>
                                    )}
                                    {(() => {
                                      const rel = f.formId ? formRelationMap.get(String(f.formId)) : undefined;
                                      if (!rel) return null;
                                      return (
                                        <>
                                          {rel.isParent && (
                                            <span className="relative group inline-flex items-center">
                                              <span className="text-[10px] font-semibold px-1.5 py-0.5 rounded bg-indigo-50 text-indigo-700 border border-indigo-200 cursor-help">
                                                Parent
                                              </span>
                                              <span className="pointer-events-none opacity-0 group-hover:opacity-100 transition-opacity duration-150 absolute left-0 bottom-full mb-1.5 z-50 whitespace-nowrap rounded-md bg-gray-900 px-2.5 py-1 text-[11px] font-medium text-white shadow-lg">
                                                {rel.childTitles.length ? `Child: ${rel.childTitles.join(', ')}` : 'Parent Form'}
                                              </span>
                                            </span>
                                          )}
                                          {rel.isChild && (
                                            <span className="relative group inline-flex items-center">
                                              <span className="text-[10px] font-semibold px-1.5 py-0.5 rounded bg-amber-50 text-amber-700 border border-amber-200 cursor-help">
                                                Child
                                              </span>
                                              <span className="pointer-events-none opacity-0 group-hover:opacity-100 transition-opacity duration-150 absolute left-0 bottom-full mb-1.5 z-50 whitespace-nowrap rounded-md bg-gray-900 px-2.5 py-1 text-[11px] font-medium text-white shadow-lg">
                                                {rel.parentTitle ? `Parent: ${rel.parentTitle}` : 'Child Form'}
                                              </span>
                                            </span>
                                          )}
                                        </>
                                      );
                                    })()}
                                    {hasReviewers && (
                                      <button
                                        type="button"
                                        onClick={() => setExpandedReviewRows((prev) => ({ ...prev, [rowKey]: !prev[rowKey] }))}
                                        className="text-[10px] font-semibold px-1.5 py-0.5 rounded bg-purple-50 text-purple-700 hover:bg-purple-100 cursor-pointer"
                                      >
                                        {f.reviewers!.length} reviewer{f.reviewers!.length !== 1 ? 's' : ''}
                                      </button>
                                    )}
                                  </div>
                                </td>
                                <td className="px-3 py-2 text-center tabular-nums font-semibold text-blue-600 bg-blue-50/20 border-l border-blue-100">
                                  {renderClickableCount(f.biwCount || 0, f.formId, 'biw', 'reviewed', 'hover:bg-blue-100')}
                                </td>
                                <td className="px-2.5 py-2 text-center tabular-nums font-semibold text-emerald-600 bg-blue-50/10">
                                  {renderClickableCount(f.biwAccepted || 0, f.formId, 'biw', 'accepted', 'hover:bg-emerald-100')}
                                </td>
                                <td className="px-2.5 py-2 text-center tabular-nums font-semibold text-rose-600 bg-blue-50/10">
                                  {renderClickableCount(f.biwRejected || 0, f.formId, 'biw', 'rejected', 'hover:bg-rose-100')}
                                </td>
                                <td className="px-2.5 py-2 text-center tabular-nums font-semibold text-amber-600 bg-blue-50/10">
                                  {renderClickableCount(f.biwReworked || 0, f.formId, 'biw', 'rework', 'hover:bg-amber-100')}
                                </td>
                                <td className="px-3 py-2 text-center tabular-nums font-semibold text-purple-600 bg-purple-50/20 border-l border-purple-100">
                                  {renderClickableCount(f.tvsCount || 0, f.formId, 'tvs', 'reviewed', 'hover:bg-purple-100')}
                                </td>
                                <td className="px-2.5 py-2 text-center tabular-nums font-semibold text-emerald-600 bg-purple-50/10">
                                  {renderClickableCount(f.tvsAccepted || 0, f.formId, 'tvs', 'accepted', 'hover:bg-emerald-100')}
                                </td>
                                <td className="px-2.5 py-2 text-center tabular-nums font-semibold text-rose-600 bg-purple-50/10">
                                  {renderClickableCount(f.tvsRejected || 0, f.formId, 'tvs', 'rejected', 'hover:bg-rose-100')}
                                </td>
                                <td className="px-2.5 py-2 text-center tabular-nums font-semibold text-amber-600 bg-purple-50/10">
                                  {renderClickableCount(f.tvsReworked || 0, f.formId, 'tvs', 'rework', 'hover:bg-amber-100')}
                                </td>
                                <td className="px-3 py-2 text-center tabular-nums font-semibold text-gray-700 border-l border-gray-200">
                                  {renderClickableCount(fTotal, f.formId, (f.tvsCount || 0) >= (f.biwCount || 0) ? 'tvs' : 'biw', 'reviewed', 'hover:bg-gray-200')}
                                </td>
                              </tr>
                              {isExpanded && renderReviewerAndSubmitterRows(f.reviewers || [], rowKey)}
                            </React.Fragment>
                          );
                        })
                      ) : (
                        tenantRows.map((t: any, idx) => {
                          const tTotal = (t.biwCount || 0) + (t.tvsCount || 0);
                          const tRowKey = `${day.date}-t-${t.tenantName}-${idx}`;
                          const hasReviewers = (t.reviewers || []).length > 0;
                          const isExpanded = !!expandedReviewRows[tRowKey];
                          return (
                            <React.Fragment key={tRowKey}>
                              <tr className="hover:bg-gray-50/80">
                                <td className="pl-7 pr-4 py-2 text-gray-700">
                                  <div className="flex items-center gap-1.5">
                                    {hasReviewers ? (
                                      <button
                                        type="button"
                                        onClick={() => setExpandedReviewRows((prev) => ({ ...prev, [tRowKey]: !prev[tRowKey] }))}
                                        title="Show who entered these reviews"
                                        className="p-0.5 rounded hover:bg-gray-200 text-gray-500 cursor-pointer"
                                      >
                                        {isExpanded ? <ChevronDown className="w-3.5 h-3.5" /> : <ChevronRight className="w-3.5 h-3.5" />}
                                      </button>
                                    ) : (
                                      <span className="text-gray-400">↳</span>
                                    )}
                                    <span className="font-semibold text-gray-800">{t.tenantName}</span>
                                    {hasReviewers && (
                                      <button
                                        type="button"
                                        onClick={() => setExpandedReviewRows((prev) => ({ ...prev, [tRowKey]: !prev[tRowKey] }))}
                                        className="text-[10px] font-semibold px-1.5 py-0.5 rounded bg-purple-50 text-purple-700 hover:bg-purple-100 cursor-pointer"
                                      >
                                        {t.reviewers.length} reviewer{t.reviewers.length !== 1 ? 's' : ''}
                                      </button>
                                    )}
                                  </div>
                                </td>
                                <td className="px-3 py-2 text-center tabular-nums font-semibold text-blue-600 bg-blue-50/20 border-l border-blue-100">
                                  {(t.biwCount || 0).toLocaleString()}
                                </td>
                                <td className="px-2.5 py-2 text-center tabular-nums font-semibold text-emerald-600 bg-blue-50/10">
                                  {(t.biwAccepted || 0).toLocaleString()}
                                </td>
                                <td className="px-2.5 py-2 text-center tabular-nums font-semibold text-rose-600 bg-blue-50/10">
                                  {(t.biwRejected || 0).toLocaleString()}
                                </td>
                                <td className="px-2.5 py-2 text-center tabular-nums font-semibold text-amber-600 bg-blue-50/10">
                                  {(t.biwReworked || 0).toLocaleString()}
                                </td>
                                <td className="px-3 py-2 text-center tabular-nums font-semibold text-purple-600 bg-purple-50/20 border-l border-purple-100">
                                  {(t.tvsCount || 0).toLocaleString()}
                                </td>
                                <td className="px-2.5 py-2 text-center tabular-nums font-semibold text-emerald-600 bg-purple-50/10">
                                  {(t.tvsAccepted || 0).toLocaleString()}
                                </td>
                                <td className="px-2.5 py-2 text-center tabular-nums font-semibold text-rose-600 bg-purple-50/10">
                                  {(t.tvsRejected || 0).toLocaleString()}
                                </td>
                                <td className="px-2.5 py-2 text-center tabular-nums font-semibold text-amber-600 bg-purple-50/10">
                                  {(t.tvsReworked || 0).toLocaleString()}
                                </td>
                                <td className="px-3 py-2 text-center tabular-nums font-semibold text-gray-700 border-l border-gray-200">
                                  {tTotal.toLocaleString()}
                                </td>
                              </tr>
                              {isExpanded && renderReviewerAndSubmitterRows(t.reviewers || [], tRowKey)}
                            </React.Fragment>
                          );
                        })
                      )}
                    </React.Fragment>
                  );
                })}
              </tbody>
              <tfoot className="bg-gray-100/90 border-t-2 border-gray-200 font-black sticky bottom-0">
                <tr>
                  <td className="px-4 py-2.5 text-gray-900 uppercase tracking-wider">
                    Total ({entries.length} day{entries.length !== 1 ? 's' : ''})
                  </td>
                  <td className="px-3 py-2.5 text-center tabular-nums text-blue-800 border-l border-blue-100">
                    {entries.reduce((s, d) => s + (d.biwTotal || 0), 0).toLocaleString()}
                  </td>
                  <td className="px-2.5 py-2.5 text-center tabular-nums text-emerald-700">
                    {entries.reduce((s, d) => s + (d.biwAccepted || 0), 0).toLocaleString()}
                  </td>
                  <td className="px-2.5 py-2.5 text-center tabular-nums text-rose-700">
                    {entries.reduce((s, d) => s + (d.biwRejected || 0), 0).toLocaleString()}
                  </td>
                  <td className="px-2.5 py-2.5 text-center tabular-nums text-amber-700">
                    {entries.reduce((s, d) => s + (d.biwReworked || 0), 0).toLocaleString()}
                  </td>
                  <td className="px-3 py-2.5 text-center tabular-nums text-purple-800 border-l border-purple-100">
                    {entries.reduce((s, d) => s + (d.tvsTotal || 0), 0).toLocaleString()}
                  </td>
                  <td className="px-2.5 py-2.5 text-center tabular-nums text-emerald-700">
                    {entries.reduce((s, d) => s + (d.tvsAccepted || 0), 0).toLocaleString()}
                  </td>
                  <td className="px-2.5 py-2.5 text-center tabular-nums text-rose-700">
                    {entries.reduce((s, d) => s + (d.tvsRejected || 0), 0).toLocaleString()}
                  </td>
                  <td className="px-2.5 py-2.5 text-center tabular-nums text-amber-700">
                    {entries.reduce((s, d) => s + (d.tvsReworked || 0), 0).toLocaleString()}
                  </td>
                  <td className="px-3 py-2.5 text-center tabular-nums text-gray-900 border-l border-gray-200">
                    {entries.reduce((s, d) => s + (d.biwTotal || 0) + (d.tvsTotal || 0), 0).toLocaleString()}
                  </td>
                </tr>
              </tfoot>
            </table>
          </div>
        )}
      </div>
    );
  };

  const handleToggleForm = (formId: string, formAltId?: string) => {
    const isCurrentlySelected = selectedFormIds.includes(formId) || (formAltId ? selectedFormIds.includes(formAltId) : false);
    const next = isCurrentlySelected
      ? selectedFormIds.filter(id => id !== formId && (!formAltId || id !== formAltId))
      : [...selectedFormIds, formId];
    updateSelectedForms(next);
    if (next.length === 1) {
      setActiveTab('form-dashboard');
    } else if (next.length > 1) {
      setActiveTab('combined-dashboard');
    }
  };

  const handleSelectAllForms = () => {
    updateSelectedForms([]);
  };

  const handleClearAllForms = () => {
    updateSelectedForms([]);
  };

  return (
    <div className="min-h-screen bg-gray-50 flex flex-col">
      {/* Header */}
      <div className="bg-white border-b border-gray-200 px-6 py-4 sticky top-0 z-20 flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div className="flex items-center gap-4">
          <button onClick={() => navigate('/forms/analytics')} className="p-2 hover:bg-gray-100 rounded-full transition-colors text-gray-600">
            <ArrowLeft className="w-5 h-5" />
          </button>
          <div>
            <h1 className="text-xl md:text-2xl font-bold text-gray-900 flex items-center gap-2">
              <BarChart3 className="w-6 h-6 text-blue-600" />
              Quality & Performance Dashboard
            </h1>
            <p className="text-sm text-gray-500">Live analytics across {loading && !data ? '...' : (data?.summary?.totalChecked || 0).toLocaleString()} inspections</p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          {/* Timestamp Mode Selector */}
          <div className="relative flex items-center bg-white border border-gray-300 rounded-lg px-3 py-2 shadow-xs hover:border-blue-400 transition-all">
            <Clock className="w-4 h-4 text-gray-500 mr-2 flex-shrink-0" />
            <select
              value={timestampMode}
              onChange={(e) => setTimestampMode(e.target.value as 'standard' | 'responsive')}
              aria-label="Timestamp Mode"
              className="text-sm font-semibold text-gray-800 bg-transparent focus:outline-none cursor-pointer pr-1"
            >
              <option value="standard">Standard TimeStamp</option>
              <option value="responsive">Responsive TimeStamp</option>
            </select>
          </div>

          {/* Multi-Form Selection Filter Dropdown */}
          <div className="relative" ref={formDropdownRef}>
            <button
              type="button"
              onClick={() => setIsFormDropdownOpen(prev => !prev)}
              className={`flex items-center justify-between gap-2 px-3 py-2 text-sm font-medium border rounded-lg bg-white shadow-xs transition-all max-w-[280px] sm:max-w-[360px] cursor-pointer hover:border-blue-400 ${selectedFormIds.length > 0
                ? 'border-blue-500 ring-2 ring-blue-100 text-blue-900 bg-blue-50/20'
                : 'border-gray-300 text-gray-800'
                }`}
              title={formButtonLabel}
            >
              <div className="flex items-center gap-2 truncate">
                <Layers className={`w-4 h-4 flex-shrink-0 ${selectedFormIds.length > 0 ? 'text-blue-600' : 'text-gray-500'}`} />
                <span className="truncate font-semibold">{formButtonLabel}</span>
              </div>
              <div className="flex items-center gap-1.5 flex-shrink-0">
                {selectedFormIds.length > 1 && (
                  <span className="px-1.5 py-0.5 rounded-full text-[10px] font-black bg-blue-600 text-white leading-none">
                    {selectedFormIds.length}
                  </span>
                )}
                <ChevronDown className={`w-4 h-4 text-gray-400 transition-transform duration-200 ${isFormDropdownOpen ? 'rotate-180 text-blue-600' : ''}`} />
              </div>
            </button>

            {/* Dropdown Menu Popover */}
            {isFormDropdownOpen && (
              <div className="absolute left-0 sm:left-auto sm:right-0 mt-1.5 w-[94vw] sm:w-[580px] md:w-[640px] max-w-[96vw] bg-white rounded-xl shadow-2xl border border-gray-200 z-50 overflow-hidden animate-in fade-in slide-in-from-top-2 duration-150">
                {/* Search Bar */}
                <div className="p-2.5 border-b border-gray-100 bg-gray-50/80 flex items-center gap-2">
                  <div className="relative flex-1">
                    <Search className="w-3.5 h-3.5 text-gray-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
                    <input
                      type="text"
                      value={formSearchQuery}
                      onChange={(e) => setFormSearchQuery(e.target.value)}
                      placeholder="Search forms by name..."
                      className="w-full pl-8 pr-7 py-1.5 text-xs bg-white border border-gray-200 rounded-lg focus:outline-none focus:ring-1 focus:ring-blue-500 text-gray-800 placeholder-gray-400"
                      autoFocus
                    />
                    {formSearchQuery && (
                      <button
                        onClick={() => setFormSearchQuery('')}
                        className="absolute right-2 top-1/2 -translate-y-1/2 text-gray-400 hover:text-gray-600"
                      >
                        <X className="w-3 h-3" />
                      </button>
                    )}
                  </div>
                  <div className="flex items-center gap-1">
                    <button
                      type="button"
                      onClick={handleSelectAllForms}
                      className="text-[11px] font-semibold text-blue-600 hover:text-blue-800 px-2 py-1 hover:bg-blue-50 rounded cursor-pointer"
                    >
                      All
                    </button>
                    {selectedFormIds.length > 0 && (
                      <button
                        type="button"
                        onClick={handleClearAllForms}
                        className="text-[11px] font-semibold text-red-600 hover:text-red-800 px-2 py-1 hover:bg-red-50 rounded cursor-pointer"
                      >
                        Reset
                      </button>
                    )}
                  </div>
                </div>

                {/* Form Options List */}
                <div className="max-h-80 sm:max-h-96 overflow-y-auto divide-y divide-gray-100 p-1">
                  {/* "All My Forms" option */}
                  <div
                    onClick={handleSelectAllForms}
                    className={`flex items-center justify-between px-3 py-2 rounded-lg cursor-pointer transition-colors text-xs font-semibold ${selectedFormIds.length === 0
                      ? 'bg-blue-50 text-blue-900 font-bold'
                      : 'text-gray-700 hover:bg-gray-50'
                      }`}
                  >
                    <div className="flex items-center gap-2.5 min-w-0">
                      <input
                        type="checkbox"
                        checked={selectedFormIds.length === 0}
                        onClick={(e) => e.stopPropagation()}
                        onChange={handleSelectAllForms}
                        className="w-4 h-4 rounded text-blue-600 border-gray-300 focus:ring-blue-500 accent-blue-600 cursor-pointer shrink-0"
                      />
                      <span className="font-bold text-gray-900">All My Forms</span>
                    </div>
                    <span className="text-[11px] font-medium text-gray-500 ml-2 whitespace-nowrap">
                      {dateRange !== 'all' && (data?.summary?.masterTotalChecked || totalAllFormsInspections) ? (
                        <>
                          <strong className="text-blue-700">{totalAllFormsInspections.toLocaleString()}</strong> in period
                          <span className="text-gray-400 text-[10px] ml-1 font-normal">({(data?.summary?.masterTotalChecked || totalAllFormsInspections).toLocaleString()} all time)</span>
                        </>
                      ) : (
                        <>{totalAllFormsInspections.toLocaleString()} total</>
                      )}
                    </span>
                  </div>

                  {/* Individual Forms */}
                  {filteredDropdownForms.map(f => {
                    const isSelected = selectedFormIds.includes(f.id) || (f._id && selectedFormIds.includes(f._id));
                    const isChild = Boolean((f as any).isChildForm || (f as any).parentFormId || (f.title && f.title.toLowerCase().includes('follow up')));
                    return (
                      <div
                        key={f.id || f._id}
                        onClick={() => {
                          setIsFormDropdownOpen(false);
                          updateSelectedForms([f.id || (f as any)._id]);
                          setActiveTab('form-dashboard');
                        }}
                        className={`flex items-center justify-between px-3 py-2 rounded-lg cursor-pointer transition-colors text-xs hover:bg-blue-50/70 group ${isSelected
                          ? 'bg-blue-50/70 text-blue-900 font-bold'
                          : 'text-gray-700'
                          }`}
                      >
                        <div className="flex items-center gap-2.5 min-w-0 flex-1 mr-2">
                          <input
                            type="checkbox"
                            checked={isSelected}
                            onClick={(e) => {
                              e.stopPropagation();
                              handleToggleForm(f.id, (f as any)._id);
                            }}
                            onChange={() => { }}
                            className="w-4 h-4 rounded text-blue-600 border-gray-300 focus:ring-blue-500 accent-blue-600 cursor-pointer shrink-0"
                            title="Filter summary page to this form"
                          />
                          <div className="flex items-center gap-1.5 min-w-0 flex-1">
                            <span className="font-semibold text-gray-800 group-hover:text-blue-700 leading-snug break-words" title={f.title}>{f.title}</span>
                            {isChild && (
                              <span className="text-[10px] font-semibold text-purple-700 bg-purple-100/90 border border-purple-200/80 px-1.5 py-0.5 rounded-full shrink-0">
                                Follow-up
                              </span>
                            )}
                          </div>
                        </div>
                        <div className="flex items-center gap-2 shrink-0">
                          <span className={`text-[11px] font-semibold whitespace-nowrap ${isSelected ? 'text-blue-700' : 'text-gray-500'}`}>
                            {f.totalChecked !== undefined ? f.totalChecked.toLocaleString() : '0'} units
                            {dateRange !== 'all' && (f as any).masterTotal !== undefined && (f as any).masterTotal !== f.totalChecked && (
                              <span className="text-[10px] text-gray-400 font-normal ml-1">
                                ({(f as any).masterTotal.toLocaleString()} all time)
                              </span>
                            )}
                          </span>
                          <span className="opacity-0 group-hover:opacity-100 text-[10px] font-bold text-blue-600 bg-white px-2 py-0.5 rounded border border-blue-200 shadow-2xs flex items-center gap-1 transition-opacity">
                            <BarChart3 className="w-3 h-3" />
                            Dashboard
                          </span>
                        </div>
                      </div>
                    );
                  })}

                  {filteredDropdownForms.length === 0 && (
                    <div className="py-6 text-center text-xs text-gray-400">
                      No forms matching "{formSearchQuery}"
                    </div>
                  )}
                </div>

                {/* Footer status / Done button */}
                <div className="p-2 border-t border-gray-100 bg-gray-50/80 flex items-center justify-between gap-2 text-xs">
                  <span className="text-gray-500 text-[11px] px-1 font-medium">
                    {selectedFormIds.length === 0
                      ? 'Viewing all forms'
                      : `${selectedFormIds.length} form${selectedFormIds.length > 1 ? 's' : ''} active`}
                  </span>
                  <div className="flex items-center gap-1.5">
                    {selectedFormIds.length === 1 && (
                      <button
                        type="button"
                        onClick={() => {
                          setIsFormDropdownOpen(false);
                          setActiveTab('form-dashboard');
                        }}
                        className="px-3 py-1 bg-blue-600 hover:bg-blue-700 text-white font-bold rounded-md shadow-xs text-xs transition-colors flex items-center gap-1 cursor-pointer"
                      >
                        <BarChart3 className="w-3.5 h-3.5" />
                        <span>Show Dashboard</span>
                      </button>
                    )}
                    {selectedFormIds.length > 1 && (
                      <button
                        type="button"
                        onClick={() => {
                          setIsFormDropdownOpen(false);
                          setActiveTab('combined-dashboard');
                        }}
                        className="px-3 py-1 bg-blue-600 hover:bg-blue-700 text-white font-bold rounded-md shadow-xs text-xs transition-colors flex items-center gap-1 cursor-pointer"
                      >
                        <BarChart3 className="w-3.5 h-3.5" />
                        <span>Show Combined Dashboard</span>
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => setIsFormDropdownOpen(false)}
                      className="px-3 py-1 bg-gray-100 hover:bg-gray-200 text-gray-700 font-bold rounded-md shadow-xs text-xs transition-colors cursor-pointer"
                    >
                      Done
                    </button>
                  </div>
                </div>
              </div>
            )}
          </div>

          <div className="flex items-center gap-1.5 bg-white border border-gray-300 rounded-lg px-2.5 py-1.5 shadow-sm">
            <Calendar className="w-4 h-4 text-blue-600 flex-shrink-0" />
            <select
              value={dateRange}
              onChange={(e) => handleDateRangeChange(e.target.value)}
              className="text-sm font-medium border-0 bg-transparent text-gray-700 outline-none cursor-pointer pr-2"
            >
              <option value="all">All Time</option>
              <option value="today">Today</option>
              <option value="7d">Last 7 Days</option>
              <option value="30d">Last 30 Days</option>
              <option value="60d">Last 60 Days</option>
              <option value="90d">Last 90 Days</option>
              <option value="this_month">This Month</option>
              <option value="last_month">Last Month</option>
              <option value="cycle_24">24th to 24th (Cycle)</option>
              <option value="custom">Custom Calendar...</option>
            </select>

            {dateRange === 'custom' && (
              <div className="flex items-center gap-1 pl-2 border-l border-gray-200">
                <input
                  type="date"
                  value={customStartDate}
                  max={customEndDate || todayStr}
                  onChange={(e) => {
                    const newStart = e.target.value;
                    setCustomStartDate(newStart);
                    try { sessionStorage.setItem('quality_dashboard_custom_start', newStart); } catch (_) { }
                    let nextEnd = customEndDate;
                    if (customEndDate && newStart > customEndDate) {
                      setCustomEndDate(newStart);
                      nextEnd = newStart;
                      try { sessionStorage.setItem('quality_dashboard_custom_end', newStart); } catch (_) { }
                    }
                    setSearchParams(prev => {
                      const next = new URLSearchParams(prev);
                      next.set('startDate', newStart);
                      if (nextEnd) next.set('endDate', nextEnd);
                      return next;
                    }, { replace: true });
                  }}
                  className="text-xs border border-gray-200 rounded px-1.5 py-0.5 text-gray-700 focus:outline-none focus:ring-1 focus:ring-blue-500 bg-gray-50"
                  title="From Date (Past)"
                />
                <span className="text-xs text-gray-400 font-medium">to</span>
                <input
                  type="date"
                  value={customEndDate}
                  min={customStartDate || undefined}
                  max={todayStr}
                  onChange={(e) => {
                    const newEnd = e.target.value;
                    setCustomEndDate(newEnd);
                    try { sessionStorage.setItem('quality_dashboard_custom_end', newEnd); } catch (_) { }
                    let nextStart = customStartDate;
                    if (customStartDate && newEnd < customStartDate) {
                      setCustomStartDate(newEnd);
                      nextStart = newEnd;
                      try { sessionStorage.setItem('quality_dashboard_custom_start', newEnd); } catch (_) { }
                    }
                    setSearchParams(prev => {
                      const next = new URLSearchParams(prev);
                      if (nextStart) next.set('startDate', nextStart);
                      next.set('endDate', newEnd);
                      return next;
                    }, { replace: true });
                  }}
                  className="text-xs border border-gray-200 rounded px-1.5 py-0.5 text-gray-700 focus:outline-none focus:ring-1 focus:ring-blue-500 bg-gray-50"
                  title="To Date (Present)"
                />
                {(customStartDate || customEndDate) && (
                  <button
                    onClick={() => {
                      setCustomStartDate('');
                      setCustomEndDate('');
                      try {
                        sessionStorage.removeItem('quality_dashboard_custom_start');
                        sessionStorage.removeItem('quality_dashboard_custom_end');
                      } catch (_) { }
                      setSearchParams(prev => {
                        const next = new URLSearchParams(prev);
                        next.delete('startDate');
                        next.delete('endDate');
                        return next;
                      }, { replace: true });
                    }}
                    className="p-0.5 text-gray-400 hover:text-red-500 rounded cursor-pointer"
                    title="Clear custom dates"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>
            )}
          </div>

          <button
            onClick={() => fetchSummary(true)}
            disabled={loading}
            className="p-2 rounded-lg bg-white border border-gray-300 hover:bg-gray-50 cursor-pointer"
            title="Refresh Data"
          >
            <RefreshCw className={`w-4 h-4 text-gray-600 ${loading ? 'animate-spin' : ''}`} />
          </button>

          {loading && (
            <span className="hidden sm:inline-flex items-center gap-1.5 px-2.5 py-1 bg-blue-50/90 text-blue-700 border border-blue-200/70 rounded-lg text-xs font-semibold animate-pulse shadow-2xs">
              <RefreshCw className="w-3 h-3 animate-spin text-blue-600" />
              <span>Filtering ({loadingProgress}%)...</span>
            </span>
          )}

          <button
            onClick={() => setShowMailModal(true)}
            disabled={!data}
            className="flex items-center px-4 py-2 bg-indigo-600 hover:bg-indigo-700 disabled:opacity-50 text-white rounded-lg font-medium text-sm transition-colors cursor-pointer shadow-xs"
            title="Send Combined Excel Report via Email"
          >
            <Mail className="w-4 h-4 mr-2" />
            Mail Excel
          </button>

          <button
            onClick={handleExportExcel}
            className="flex items-center px-4 py-2 bg-green-600 hover:bg-green-700 text-white rounded-lg font-medium text-sm transition-colors cursor-pointer"
          >
            <FileSpreadsheet className="w-4 h-4 mr-2" />
            Export Excel
          </button>
        </div>
      </div>

      <div className="flex-1 p-4 md:p-6 w-full space-y-6 pb-16">

        {/* Sleek Minimal Loading Line with Dynamic Percentage Width */}
        <div className={`h-1.5 w-full -mt-2 -mb-2 rounded-full overflow-hidden bg-gray-100/70 transition-opacity duration-300 ${loading ? 'opacity-100' : 'opacity-0'}`}>
          <div
            className="h-full bg-gradient-to-r from-blue-500 via-indigo-500 to-emerald-500 transition-all duration-300 ease-out"
            style={{ width: `${Math.max(5, loadingProgress)}%` }}
          ></div>
        </div>

        {/* Error State */}
        {error && (
          <div className="bg-red-50 border border-red-200 text-red-700 px-4 py-3 rounded-lg flex items-center justify-between gap-3">
            <div className="flex items-center">
              <AlertTriangle className="w-5 h-5 mr-3 text-red-500 flex-shrink-0" />
              <span>{error}</span>
            </div>
            <button
              type="button"
              onClick={() => fetchSummary(true)}
              className="px-3 py-1.5 text-xs font-semibold bg-red-600 text-white rounded-lg hover:bg-red-700 transition-colors flex-shrink-0"
            >
              Retry
            </button>
          </div>
        )}

        {/* Fallback when loading finished with no data and no error */}
        {!loading && !data && !error && (
          <div className="flex flex-col items-center justify-center py-16 px-6 bg-white rounded-2xl border border-gray-200 shadow-xs text-center">
            <p className="text-sm font-medium text-gray-600 mb-3">
              No analytics data loaded yet for this period.
            </p>
            <button
              type="button"
              onClick={() => fetchSummary(true)}
              className="px-4 py-2 text-xs font-semibold bg-blue-600 text-white rounded-lg hover:bg-blue-700 transition-colors"
            >
              Reload Dashboard
            </button>
          </div>
        )}

        {/* Loading State with Percentage Progress */}
        {loading && !data && (
          <div className="flex flex-col items-center justify-center py-20 px-6 bg-white rounded-2xl border border-gray-200 shadow-xs">
            {/* Circular Progress with Percentage */}
            <div className="relative w-24 h-24 mb-5">
              <svg className="w-24 h-24 transform -rotate-90">
                <circle
                  cx="48"
                  cy="48"
                  r="40"
                  stroke="currentColor"
                  strokeWidth="7"
                  fill="transparent"
                  className="text-gray-100 dark:text-gray-700"
                />
                <circle
                  cx="48"
                  cy="48"
                  r="40"
                  stroke="url(#qualityLoadingGradient)"
                  strokeWidth="7"
                  fill="transparent"
                  strokeDasharray={`${2 * Math.PI * 40}`}
                  strokeDashoffset={`${2 * Math.PI * 40 * (1 - loadingProgress / 100)}`}
                  strokeLinecap="round"
                  className="transition-all duration-300 ease-out"
                />
                <defs>
                  <linearGradient id="qualityLoadingGradient" x1="0%" y1="0%" x2="100%" y2="100%">
                    <stop offset="0%" stopColor="#3B82F6" />
                    <stop offset="50%" stopColor="#6366F1" />
                    <stop offset="100%" stopColor="#10B981" />
                  </linearGradient>
                </defs>
              </svg>
              <div className="absolute inset-0 flex items-center justify-center">
                <span className="text-xl font-black text-gray-900 tracking-tight">
                  {loadingProgress}%
                </span>
              </div>
            </div>

            {/* Progress Bar */}
            <div className="w-72 max-w-full h-2.5 bg-gray-100 rounded-full overflow-hidden mb-4 shadow-inner">
              <div
                className="h-full bg-gradient-to-r from-blue-500 via-indigo-500 to-emerald-500 rounded-full transition-all duration-300 ease-out"
                style={{ width: `${Math.max(5, loadingProgress)}%` }}
              ></div>
            </div>

            {/* Dynamic Step Text */}
            <p className="text-base font-bold text-gray-800 text-center">
              {loadingProgress < 30
                ? "Initializing inspection data..."
                : loadingProgress < 65
                  ? "Aggregating form responses & quality metrics..."
                  : loadingProgress < 90
                    ? "Calculating BIW & TVS defect distributions..."
                    : "Finalizing summary metrics..."}
            </p>
            <p className="text-xs text-gray-400 mt-1.5 text-center font-medium">
              Please wait while quality analytics are prepared ({loadingProgress}% completed)
            </p>
          </div>
        )}

        {/* Active Filter Pill / Banner */}
        {selectedFormIds.length > 0 && (
          <div className="bg-blue-50/90 border border-blue-200 text-blue-900 px-4 py-3 rounded-xl flex flex-wrap items-center justify-between gap-3 text-xs shadow-xs">
            <div className="flex items-center gap-2 min-w-0">
              <Layers className="w-4 h-4 text-blue-600 flex-shrink-0" />
              <span className="px-2 py-0.5 bg-blue-600 text-white text-[11px] font-bold rounded-md uppercase tracking-wider">Filtered View</span>
              <span className="font-bold text-blue-950 truncate text-sm">{formButtonLabel}</span>
            </div>
            <div className="flex items-center gap-2">
              {selectedFormIds.length === 1 ? (
                <>
                  <button
                    onClick={() => setActiveTab('form-dashboard')}
                    className={`inline-flex items-center gap-1.5 px-3 py-1.5 font-bold rounded-lg transition-all shadow-xs whitespace-nowrap cursor-pointer text-xs ${activeTab === 'form-dashboard'
                      ? 'bg-blue-600 text-white shadow-blue-200'
                      : 'bg-white text-blue-700 hover:bg-blue-100/70 border border-blue-300'
                      }`}
                    title="View this form's analytics dashboard below"
                  >
                    <BarChart3 className="w-3.5 h-3.5" />
                    <span>Dashboard</span>
                  </button>
                  <button
                    onClick={() => setActiveTab('form-responses')}
                    className={`inline-flex items-center gap-1.5 px-3 py-1.5 font-bold rounded-lg transition-all shadow-xs whitespace-nowrap cursor-pointer text-xs ${activeTab === 'form-responses'
                      ? 'bg-emerald-600 text-white shadow-emerald-200'
                      : 'bg-white text-emerald-700 hover:bg-emerald-100/70 border border-emerald-300'
                      }`}
                    title="View this form's responses table below"
                  >
                    <FileSpreadsheet className="w-3.5 h-3.5" />
                    <span>Responses</span>
                  </button>
                </>
              ) : (
                <button
                  onClick={() => setActiveTab('combined-dashboard')}
                  className={`inline-flex items-center gap-1.5 px-3 py-1.5 font-bold rounded-lg transition-all shadow-xs whitespace-nowrap cursor-pointer text-xs ${activeTab === 'combined-dashboard'
                    ? 'bg-blue-600 text-white shadow-blue-200'
                    : 'bg-white text-blue-700 hover:bg-blue-100/70 border border-blue-300'
                    }`}
                  title="View combined analytics dashboard below"
                >
                  <BarChart3 className="w-3.5 h-3.5" />
                  <span>Combined Dashboard</span>
                </button>
              )}
              <button
                onClick={handleClearAllForms}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-white hover:bg-gray-100 text-gray-700 font-bold rounded-lg border border-gray-300 transition-colors shadow-2xs whitespace-nowrap cursor-pointer text-xs"
                title="Show all forms"
              >
                <X className="w-3.5 h-3.5" />
                <span>Show All Forms</span>
              </button>
            </div>
          </div>
        )}

        {/* Top Summary Metric Cards */}
        {activeSummary && (
          <div className={`grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4 transition-opacity duration-200 ${loading && data ? 'opacity-80' : 'opacity-100'}`}>
            <div className="bg-white p-5 rounded-xl border border-gray-200">
              <div className="flex justify-between items-start mb-2">
                <p className="text-xs font-bold text-gray-500 uppercase tracking-wider">Total Checked</p>
                <div className="p-1.5 bg-blue-50 rounded-lg"><CheckCircle2 className="w-4 h-4 text-blue-600" /></div>
              </div>
              <h3 className="text-3xl font-black text-gray-900">{Number(activeSummary.totalChecked).toLocaleString()}</h3>
              <p className="text-sm text-gray-500 mt-1">Across {activeSummary.totalInspectors} inspectors</p>
            </div>

            <div className="bg-white p-5 rounded-xl border border-gray-200 relative overflow-hidden">
              <div className="absolute top-0 right-0 w-2 h-full bg-green-500"></div>
              <div className="flex justify-between items-start mb-2">
                <p className="text-xs font-bold text-gray-500 uppercase tracking-wider">Accept / Pass Rate</p>
                <div className="p-1.5 bg-green-50 rounded-lg"><CheckCircle2 className="w-4 h-4 text-green-600" /></div>
              </div>
              <h3 className="text-3xl font-black text-green-600">{activeSummary.overallAcceptRate}%</h3>
              <p className="text-sm text-gray-500 mt-1">{Number(activeSummary.totalAccepted).toLocaleString()} units accepted</p>
            </div>

            <div className="bg-white p-5 rounded-xl border border-gray-200 relative overflow-hidden">
              <div className="absolute top-0 right-0 w-2 h-full bg-red-500"></div>
              <div className="flex justify-between items-start mb-2">
                <p className="text-xs font-bold text-gray-500 uppercase tracking-wider">Defect Rate</p>
                <div className="p-1.5 bg-red-50 rounded-lg"><AlertTriangle className="w-4 h-4 text-red-600" /></div>
              </div>
              <h3 className="text-3xl font-black text-red-600">{activeSummary.overallDefectRate}%</h3>
              <p className="text-sm text-gray-500 mt-1">{Number(activeSummary.totalDefects).toLocaleString()} defects detected</p>
            </div>

            <div className="bg-white p-5 rounded-xl border border-gray-200">
              <div className="flex justify-between items-start mb-2">
                <p className="text-xs font-bold text-gray-500 uppercase tracking-wider">Exemplary Staff</p>
                <div className="p-1.5 bg-purple-50 rounded-lg"><Award className="w-4 h-4 text-purple-600" /></div>
              </div>
              <h3 className="text-3xl font-black text-gray-900">{activeSummary.exemplaryCount} <span className="text-lg font-medium text-gray-500">Staff</span></h3>
              <p className="text-sm text-gray-500 mt-1">&ge; 90% acceptance performance</p>
            </div>
          </div>
        )}

        {/* Overall Inspection Trend Donut & Pipeline Summary Box (Requested like FormAnalytics) */}
        {data && (
          <div className={`bg-white rounded-xl border border-gray-200 p-5 md:p-6 shadow-xs space-y-4 transition-opacity duration-200 ${loading && data ? 'opacity-80' : 'opacity-100'}`}>
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-3 border-b border-gray-100">
              <div className="flex items-center gap-2.5">
                <div className="p-2 bg-gradient-to-br from-purple-500 to-pink-600 rounded-lg text-white shadow-xs">
                  <PieChartIcon className="w-4 h-4" />
                </div>
                <div>
                  <h3 className="text-base sm:text-lg font-bold text-gray-900">
                    Overall Inspection Trend
                  </h3>
                  <p className="text-[10px] sm:text-xs text-gray-500">
                    Accepted/Rejected/Rework Distribution
                  </p>
                </div>
              </div>

              {/* Status Filter / Focus Pills */}
              <div className="flex flex-wrap items-center gap-1.5 bg-gray-50 p-1 rounded-lg border border-gray-200">
                <button
                  type="button"
                  onClick={() => { setSelectedSlice('all'); setHoverPreview(null); }}
                  className={`px-3 py-1.5 rounded-md text-xs font-semibold transition-all ${hoveredSlice === 'all'
                    ? 'bg-white text-gray-900 shadow-xs border border-gray-200'
                    : 'text-gray-600 hover:text-gray-900'
                    }`}
                >
                  All Statuses ({summaryPieDetails.counts.total.toLocaleString()})
                </button>
                <button
                  type="button"
                  onClick={() => handleSelectSlice('accepted')}
                  className={`px-3 py-1.5 rounded-md text-xs font-semibold flex items-center gap-1.5 transition-all ${hoveredSlice === 'accepted'
                    ? 'bg-green-600 text-white shadow-xs'
                    : 'text-green-700 hover:bg-green-50'
                    }`}
                >
                  <span className="w-2 h-2 rounded-full bg-green-400"></span>
                  Accepted ({((summaryPieDetails.counts.directOk || 0) + (summaryPieDetails.counts.reworkCompleted || 0)).toLocaleString()})
                </button>
                <button
                  type="button"
                  onClick={() => handleSelectSlice('rework')}
                  className={`px-3 py-1.5 rounded-md text-xs font-semibold flex items-center gap-1.5 transition-all ${hoveredSlice === 'rework'
                    ? 'bg-amber-500 text-white shadow-xs'
                    : 'text-amber-700 hover:bg-amber-50'
                    }`}
                >
                  <span className="w-2 h-2 rounded-full bg-amber-400"></span>
                  Rework ({summaryPieDetails.counts.na.toLocaleString()})
                </button>
                <button
                  type="button"
                  onClick={() => handleSelectSlice('rejected')}
                  className={`px-3 py-1.5 rounded-md text-xs font-semibold flex items-center gap-1.5 transition-all ${hoveredSlice === 'rejected'
                    ? 'bg-red-600 text-white shadow-xs'
                    : 'text-red-700 hover:bg-red-50'
                    }`}
                >
                  <span className="w-2 h-2 rounded-full bg-red-400"></span>
                  Rejected ({summaryPieDetails.counts.no.toLocaleString()})
                </button>
              </div>
            </div>

            {/* 3-Column Layout: Left TVS Review Cards | Center Donut Chart | Right BIW Cards */}
            <div className="overflow-x-auto w-full pb-2">
              <div className="grid grid-cols-[135px_minmax(260px,1fr)_280px] sm:grid-cols-[145px_minmax(300px,1fr)_300px] items-center justify-between gap-3 sm:gap-6 py-2 min-w-[720px]">
                {/* Left: 4 TVS Review Pipeline Cards placed Top-to-Bottom */}
                <div className="flex flex-col gap-2.5 justify-center items-center flex-shrink-0">
                  {/* Total TVS Review */}
                  <div
                    onClick={() => handleSelectSlice('tvsReviewed')}
                    onMouseEnter={() => handleHoverSlice('tvsReviewed')}
                    onMouseLeave={handleHoverLeave}
                    className={`text-center p-2.5 rounded-xl border shadow-2xs flex flex-col justify-center items-center h-[72px] w-[135px] sm:w-[145px] transition-all cursor-pointer ${hoveredSlice === 'tvsReviewed'
                      ? 'bg-purple-100/90 border-purple-400 ring-2 ring-purple-300'
                      : 'bg-purple-50/70 border-purple-100 hover:bg-purple-100/60 hover:shadow-xs'
                      }`}
                  >
                    <div className="text-xs sm:text-sm font-bold text-purple-600">
                      {summaryPieDetails.tvsReviewed}%
                    </div>
                    <div className="text-[10px] sm:text-[11px] font-semibold text-purple-700 whitespace-nowrap">
                      Total TVS Review
                    </div>
                    <div className="text-[9px] text-gray-500 font-medium">
                      ({(summaryPieDetails.counts.tvsReviewed || 0).toLocaleString()})
                    </div>
                  </div>

                  {/* Pending TVS Review */}
                  <div
                    onClick={() => handleSelectSlice('pendingTvs')}
                    onMouseEnter={() => handleHoverSlice('pendingTvs')}
                    onMouseLeave={handleHoverLeave}
                    className={`text-center p-2.5 rounded-xl border shadow-2xs flex flex-col justify-center items-center h-[72px] w-[135px] sm:w-[145px] transition-all cursor-pointer ${hoveredSlice === 'pendingTvs'
                      ? 'bg-amber-100/90 border-amber-400 ring-2 ring-amber-300'
                      : 'bg-amber-50/70 border-amber-100 hover:bg-amber-100/60 hover:shadow-xs'
                      }`}
                  >
                    <div className="text-xs sm:text-sm font-bold text-amber-600">
                      {summaryPieDetails.pendingTvs}%
                    </div>
                    <div className="text-[10px] sm:text-[11px] font-semibold text-amber-700 whitespace-nowrap">
                      Pending TVS Review
                    </div>
                    <div className="text-[9px] text-gray-500 font-medium">
                      ({(summaryPieDetails.counts.pendingTvs || 0).toLocaleString()})
                    </div>
                  </div>

                  {/* TVS Accepted */}
                  <div
                    onClick={() => handleSelectSlice('tvsAccepted')}
                    onMouseEnter={() => handleHoverSlice('tvsAccepted')}
                    onMouseLeave={handleHoverLeave}
                    className={`text-center p-2.5 rounded-xl border shadow-2xs flex flex-col justify-center items-center h-[72px] w-[135px] sm:w-[145px] transition-all cursor-pointer ${hoveredSlice === 'tvsAccepted'
                      ? 'bg-emerald-100/90 border-emerald-400 ring-2 ring-emerald-300'
                      : 'bg-emerald-50/70 border-emerald-100 hover:bg-emerald-100/60 hover:shadow-xs'
                      }`}
                  >
                    <div className="text-xs sm:text-sm font-bold text-emerald-600">
                      {summaryPieDetails.tvsAccepted}%
                    </div>
                    <div className="text-[10px] sm:text-[11px] font-semibold text-emerald-700 whitespace-nowrap">
                      TVS Accepted
                    </div>
                    <div className="text-[9px] text-gray-500 font-medium">
                      ({(summaryPieDetails.counts.tvsAccepted || 0).toLocaleString()})
                    </div>
                  </div>

                  {/* TVS Defects / Rework */}
                  <div
                    onClick={() => handleSelectSlice('tvsDefects')}
                    onMouseEnter={() => handleHoverSlice('tvsDefects')}
                    onMouseLeave={handleHoverLeave}
                    className={`text-center p-2.5 rounded-xl border shadow-2xs flex flex-col justify-center items-center h-[72px] w-[135px] sm:w-[145px] transition-all cursor-pointer ${hoveredSlice === 'tvsDefects'
                      ? 'bg-rose-100/90 border-rose-400 ring-2 ring-rose-300'
                      : 'bg-rose-50/70 border-rose-200 hover:bg-rose-100/60 hover:shadow-xs'
                      }`}
                  >
                    <div className="text-xs sm:text-sm font-bold text-rose-600">
                      {summaryPieDetails.tvsDefects}%
                    </div>
                    <div className="text-[10px] sm:text-[11px] font-semibold text-rose-700 whitespace-nowrap">
                      TVS Defects / Rework
                    </div>
                    <div className="text-[9px] text-gray-500 font-medium">
                      ({(summaryPieDetails.counts.tvsDefects || 0).toLocaleString()})
                    </div>
                  </div>
                </div>

                {/* Center / Left: Doughnut Chart */}
                <div className="flex-1 w-full min-w-0 flex flex-col items-center justify-center">
                  <div
                    className="relative w-full max-w-[320px] h-[240px] sm:h-[260px] flex items-center justify-center"
                    onMouseLeave={() => {
                      setIsChartSliceHovered(false);
                      handleHoverLeave();
                    }}
                  >
                    <Doughnut data={pieChartData} options={pieChartOptions} />
                    <div
                      onClick={() => {
                        if (hoveredSlice === 'pendingDispatch' || (!hoveredSlice || hoveredSlice === 'all')) {
                          setOverallDispatchFilter('pending');
                          setActiveTab('overall');
                          const el = document.getElementById('analytics-tabs-section');
                          if (el) el.scrollIntoView({ behavior: 'smooth' });
                        }
                      }}
                      className={`absolute flex flex-col items-center justify-center select-none cursor-pointer transition-all duration-150 ${isChartSliceHovered ? 'opacity-0 pointer-events-none scale-95' : 'opacity-100 hover:scale-105'
                        }`}
                      style={{ top: "calc(50% - 10px)", left: "50%", transform: "translate(-50%, -50%)" }}
                      title="Click to view responses in table"
                    >
                      <span className="text-2xl sm:text-3xl font-black text-gray-900 leading-none tracking-tight">
                        {hoveredSlice === 'directOk'
                          ? summaryPieDetails.counts.directOk.toLocaleString()
                          : hoveredSlice === 'reworkCompleted'
                            ? summaryPieDetails.counts.reworkCompleted.toLocaleString()
                            : hoveredSlice === 'rejected'
                              ? summaryPieDetails.counts.no.toLocaleString()
                              : hoveredSlice === 'rework'
                                ? summaryPieDetails.counts.na.toLocaleString()
                                : hoveredSlice === 'pendingDispatch'
                                  ? summaryPieDetails.counts.pendingDispatch.toLocaleString()
                                  : hoveredSlice === 'pendingData'
                                    ? summaryPieDetails.counts.pendingData.toLocaleString()
                                    : hoveredSlice === 'pendingTvs'
                                      ? summaryPieDetails.counts.pendingTvs.toLocaleString()
                                      : hoveredSlice === 'dispatched'
                                        ? summaryPieDetails.counts.dispatched.toLocaleString()
                                        : hoveredSlice === 'biwReviewed'
                                          ? summaryPieDetails.counts.biwReviewed.toLocaleString()
                                          : hoveredSlice === 'biwAccepted'
                                            ? summaryPieDetails.counts.biwAccepted.toLocaleString()
                                            : hoveredSlice === 'biwDefects'
                                              ? summaryPieDetails.counts.biwDefects.toLocaleString()
                                              : hoveredSlice === 'tvsReviewed'
                                                ? summaryPieDetails.counts.tvsReviewed.toLocaleString()
                                                : hoveredSlice === 'tvsAccepted'
                                                  ? summaryPieDetails.counts.tvsAccepted.toLocaleString()
                                                  : hoveredSlice === 'tvsDefects'
                                                    ? summaryPieDetails.counts.tvsDefects.toLocaleString()
                                                    : ((summaryPieDetails.counts.directOk || 0) + (summaryPieDetails.counts.reworkCompleted || 0)).toLocaleString()}
                      </span>
                      <span className={`text-[10px] font-bold tracking-wider mt-1 uppercase ${hoveredSlice === 'directOk' ? 'text-green-600' :
                        hoveredSlice === 'reworkCompleted' ? 'text-blue-600' :
                          hoveredSlice === 'rejected' ? 'text-red-600' :
                            hoveredSlice === 'rework' ? 'text-amber-600' :
                              hoveredSlice === 'pendingDispatch' ? 'text-amber-600' :
                                hoveredSlice === 'pendingData' ? 'text-rose-600' :
                                  hoveredSlice === 'pendingTvs' ? 'text-amber-600' :
                                    hoveredSlice === 'dispatched' ? 'text-indigo-600' :
                                      hoveredSlice === 'biwReviewed' ? 'text-teal-600' :
                                        hoveredSlice === 'biwAccepted' ? 'text-emerald-600' :
                                          hoveredSlice === 'biwDefects' ? 'text-rose-600' :
                                            hoveredSlice === 'tvsReviewed' ? 'text-purple-600' :
                                              hoveredSlice === 'tvsAccepted' ? 'text-emerald-600' :
                                                hoveredSlice === 'tvsDefects' ? 'text-rose-600' : 'text-gray-500'
                        }`}>
                        {hoveredSlice === 'directOk' ? 'DIRECT OK' :
                          hoveredSlice === 'reworkCompleted' ? 'REWORK ACC' :
                            hoveredSlice === 'rejected' ? 'REJECTED' :
                              hoveredSlice === 'rework' ? 'REWORK' :
                                hoveredSlice === 'pendingDispatch' ? 'PENDING DISPATCH' :
                                  hoveredSlice === 'pendingData' ? 'PENDING BIW DATA' :
                                    hoveredSlice === 'pendingTvs' ? 'PENDING TVS' :
                                      hoveredSlice === 'dispatched' ? 'DISPATCHED' :
                                        hoveredSlice === 'biwReviewed' ? 'BIW REVIEWED' :
                                          hoveredSlice === 'biwAccepted' ? 'BIW ACCEPTED' :
                                            hoveredSlice === 'biwDefects' ? 'BIW DEFECTS' :
                                              hoveredSlice === 'tvsReviewed' ? 'TVS REVIEWED' :
                                                hoveredSlice === 'tvsAccepted' ? 'TVS ACCEPTED' :
                                                  hoveredSlice === 'tvsDefects' ? 'TVS DEFECTS' : 'ACCEPTED'}
                      </span>
                    </div>
                  </div>

                  {/* 4 Legend Badges Underneath Chart with exact color dots */}
                  <div className="flex flex-wrap items-center justify-center gap-3 sm:gap-4 mt-3">
                    <div
                      onClick={() => handleSelectSlice('directOk')}
                      onMouseEnter={() => handleHoverSlice('directOk')}
                      onMouseLeave={handleHoverLeave}
                      className={`flex items-center gap-1.5 text-xs font-semibold cursor-pointer px-2 py-0.5 rounded-md transition-all ${hoveredSlice === 'directOk' ? 'bg-green-100 text-green-800 ring-1 ring-green-400' : 'text-gray-700 hover:text-green-700 hover:bg-green-50'
                        }`}
                    >
                      <span className="w-2.5 h-2.5 rounded-full bg-green-500"></span>
                      <span>Direct Ok</span>
                    </div>
                    <div
                      onClick={() => handleSelectSlice('reworkCompleted')}
                      onMouseEnter={() => handleHoverSlice('reworkCompleted')}
                      onMouseLeave={handleHoverLeave}
                      className={`flex items-center gap-1.5 text-xs font-semibold cursor-pointer px-2 py-0.5 rounded-md transition-all ${hoveredSlice === 'reworkCompleted' ? 'bg-blue-100 text-blue-800 ring-1 ring-blue-400' : 'text-gray-700 hover:text-blue-700 hover:bg-blue-50'
                        }`}
                    >
                      <span className="w-2.5 h-2.5 rounded-full bg-blue-500"></span>
                      <span>Rework Accepted</span>
                    </div>
                    <div
                      onClick={() => handleSelectSlice('rejected')}
                      onMouseEnter={() => handleHoverSlice('rejected')}
                      onMouseLeave={handleHoverLeave}
                      className={`flex items-center gap-1.5 text-xs font-semibold cursor-pointer px-2 py-0.5 rounded-md transition-all ${hoveredSlice === 'rejected' ? 'bg-red-100 text-red-800 ring-1 ring-red-400' : 'text-gray-700 hover:text-red-700 hover:bg-red-50'
                        }`}
                    >
                      <span className="w-2.5 h-2.5 rounded-full bg-red-500"></span>
                      <span>Rejected</span>
                    </div>
                    <div
                      onClick={() => handleSelectSlice('rework')}
                      onMouseEnter={() => handleHoverSlice('rework')}
                      onMouseLeave={handleHoverLeave}
                      className={`flex items-center gap-1.5 text-xs font-semibold cursor-pointer px-2 py-0.5 rounded-md transition-all ${hoveredSlice === 'rework' ? 'bg-amber-100 text-amber-800 ring-1 ring-amber-400' : 'text-gray-700 hover:text-amber-700 hover:bg-amber-50'
                        }`}
                    >
                      <span className="w-2.5 h-2.5 rounded-full bg-amber-400"></span>
                      <span>Rework</span>
                    </div>
                  </div>
                </div>

                {/* Right: Pipeline / Dispatch & BIW Review Cards in 2 columns */}
                <div className="grid grid-cols-2 gap-2 sm:gap-2.5 justify-center items-center flex-shrink-0 w-[280px] sm:w-[300px]">
                  {/* Dispatched */}
                  <div
                    onClick={() => handleSelectSlice('dispatched')}
                    onMouseEnter={() => handleHoverSlice('dispatched')}
                    onMouseLeave={handleHoverLeave}
                    className={`text-center p-2.5 rounded-xl border shadow-2xs flex flex-col justify-center items-center h-[72px] w-[135px] sm:w-[145px] transition-all cursor-pointer ${hoveredSlice === 'dispatched'
                      ? 'bg-indigo-100/90 border-indigo-400 ring-2 ring-indigo-300'
                      : 'bg-indigo-50/70 border-indigo-100 hover:bg-indigo-100/60 hover:shadow-xs'
                      }`}
                  >
                    <div className="text-xs sm:text-sm font-bold text-indigo-600">
                      {summaryPieDetails.dispatched}%
                    </div>
                    <div className="text-[10px] sm:text-[11px] font-semibold text-indigo-700 whitespace-nowrap">
                      Dispatched
                    </div>
                    <div className="text-[9px] text-gray-500 font-medium">
                      ({summaryPieDetails.counts.dispatched.toLocaleString()})
                    </div>
                  </div>

                  {/* Pending Dispatch */}
                  <div
                    onClick={() => handleSelectSlice('pendingDispatch')}
                    onMouseEnter={() => handleHoverSlice('pendingDispatch')}
                    onMouseLeave={handleHoverLeave}
                    title="Click to view and lock Pending Dispatch forms"
                    className={`text-center p-2.5 rounded-xl border shadow-2xs flex flex-col justify-center items-center h-[72px] w-[135px] sm:w-[145px] transition-all cursor-pointer ${hoveredSlice === 'pendingDispatch'
                      ? 'bg-amber-100/90 border-amber-400 ring-2 ring-amber-300 hover:bg-amber-200/80 shadow-xs'
                      : 'bg-amber-50/70 border-amber-100 hover:bg-amber-100/60 hover:shadow-xs'
                      }`}
                  >
                    <div className="text-xs sm:text-sm font-bold text-amber-600 flex items-center justify-center gap-1">
                      <span>{summaryPieDetails.pendingDispatch}%</span>
                      {hoveredSlice === 'pendingDispatch' && <ArrowUpRight className="w-3.5 h-3.5 text-amber-700" />}
                    </div>
                    <div className="text-[10px] sm:text-[11px] font-semibold text-amber-700 whitespace-nowrap">
                      Pending Dispatch
                    </div>
                    <div className="text-[9px] text-gray-500 font-medium">
                      ({summaryPieDetails.counts.pendingDispatch.toLocaleString()})
                    </div>
                  </div>

                  {/* Total BIW Review */}
                  <div
                    onClick={() => handleSelectSlice('biwReviewed')}
                    onMouseEnter={() => handleHoverSlice('biwReviewed')}
                    onMouseLeave={handleHoverLeave}
                    className={`text-center p-2.5 rounded-xl border shadow-2xs flex flex-col justify-center items-center h-[72px] w-[135px] sm:w-[145px] transition-all cursor-pointer ${hoveredSlice === 'biwReviewed'
                      ? 'bg-teal-100/90 border-teal-400 ring-2 ring-teal-300'
                      : 'bg-teal-50/70 border-teal-100 hover:bg-teal-100/60 hover:shadow-xs'
                      }`}
                  >
                    <div className="text-xs sm:text-sm font-bold text-teal-600">
                      {summaryPieDetails.biwReviewed}%
                    </div>
                    <div className="text-[10px] sm:text-[11px] font-semibold text-teal-700 whitespace-nowrap">
                      Total BIW Review
                    </div>
                    <div className="text-[9px] text-gray-500 font-medium">
                      ({summaryPieDetails.counts.biwReviewed.toLocaleString()})
                    </div>
                  </div>

                  {/* Pending Data */}
                  <div
                    onClick={() => handleSelectSlice('pendingData')}
                    onMouseEnter={() => handleHoverSlice('pendingData')}
                    onMouseLeave={handleHoverLeave}
                    className={`text-center p-2.5 rounded-xl border shadow-2xs flex flex-col justify-center items-center h-[72px] w-[135px] sm:w-[145px] transition-all cursor-pointer ${hoveredSlice === 'pendingData'
                      ? 'bg-rose-100/90 border-rose-400 ring-2 ring-rose-300'
                      : 'bg-rose-50/70 border-rose-200 hover:bg-rose-100/60 hover:shadow-xs'
                      }`}
                  >
                    <div className="text-xs sm:text-sm font-bold text-rose-600">
                      {summaryPieDetails.pendingData}%
                    </div>
                    <div className="text-[10px] sm:text-[11px] font-semibold text-rose-700 whitespace-nowrap">
                      Pending Data
                    </div>
                    <div className="text-[9px] text-gray-500 font-medium">
                      ({summaryPieDetails.counts.pendingData.toLocaleString()})
                    </div>
                  </div>

                  {/* BIW Accepted */}
                  <div
                    onClick={() => handleSelectSlice('biwAccepted')}
                    onMouseEnter={() => handleHoverSlice('biwAccepted')}
                    onMouseLeave={handleHoverLeave}
                    className={`text-center p-2.5 rounded-xl border shadow-2xs flex flex-col justify-center items-center h-[72px] w-[135px] sm:w-[145px] transition-all cursor-pointer ${hoveredSlice === 'biwAccepted'
                      ? 'bg-emerald-100/90 border-emerald-400 ring-2 ring-emerald-300'
                      : 'bg-emerald-50/70 border-emerald-100 hover:bg-emerald-100/60 hover:shadow-xs'
                      }`}
                  >
                    <div className="text-xs sm:text-sm font-bold text-emerald-600">
                      {summaryPieDetails.biwAccepted}%
                    </div>
                    <div className="text-[10px] sm:text-[11px] font-semibold text-emerald-700 whitespace-nowrap">
                      BIW Accepted
                    </div>
                    <div className="text-[9px] text-gray-500 font-medium">
                      ({(summaryPieDetails.counts.biwAccepted || 0).toLocaleString()})
                    </div>
                  </div>

                  {/* BIW Defects / Rework */}
                  <div
                    onClick={() => handleSelectSlice('biwDefects')}
                    onMouseEnter={() => handleHoverSlice('biwDefects')}
                    onMouseLeave={handleHoverLeave}
                    className={`text-center p-2.5 rounded-xl border shadow-2xs flex flex-col justify-center items-center h-[72px] w-[135px] sm:w-[145px] transition-all cursor-pointer ${hoveredSlice === 'biwDefects'
                      ? 'bg-rose-100/90 border-rose-400 ring-2 ring-rose-300'
                      : 'bg-rose-50/70 border-rose-200 hover:bg-rose-100/60 hover:shadow-xs'
                      }`}
                  >
                    <div className="text-xs sm:text-sm font-bold text-rose-600">
                      {summaryPieDetails.biwDefects}%
                    </div>
                    <div className="text-[10px] sm:text-[11px] font-semibold text-rose-700 whitespace-nowrap">
                      BIW Defects / Rework
                    </div>
                    <div className="text-[9px] text-gray-500 font-medium">
                      ({(summaryPieDetails.counts.biwDefects || 0).toLocaleString()})
                    </div>
                  </div>
                </div>
              </div>
            </div>

            {/* Bottom: 6 Core Inspection Status Cards */}
            <div className="grid grid-cols-2 xs:grid-cols-3 sm:grid-cols-6 gap-2 pt-3 border-t border-gray-100">
              {/* Total Submissions */}
              <div
                onClick={() => { setSelectedSlice('all'); setHoverPreview(null); }}
                onMouseEnter={() => handleHoverSlice('all')}
                onMouseLeave={handleHoverLeave}
                className={`text-center p-2.5 rounded-xl border shadow-2xs flex flex-col justify-center items-center h-[72px] cursor-pointer transition-all ${hoveredSlice === 'all'
                  ? 'bg-purple-100/90 border-purple-400 ring-2 ring-purple-300'
                  : 'bg-purple-50/70 border-purple-100 hover:bg-purple-100/60'
                  }`}
              >
                <div className="text-xs sm:text-sm font-bold text-purple-600">
                  100%
                </div>
                <div className="text-[10px] sm:text-[11px] font-semibold text-gray-700 whitespace-nowrap">
                  Total Submissions
                </div>
                <div className="text-[9px] text-gray-500 font-medium">
                  ({summaryPieDetails.counts.total.toLocaleString()})
                </div>
              </div>

              {/* Direct Ok */}
              <div
                onClick={() => handleSelectSlice('directOk')}
                onMouseEnter={() => handleHoverSlice('directOk')}
                onMouseLeave={handleHoverLeave}
                className={`text-center p-2.5 rounded-xl border shadow-2xs flex flex-col justify-center items-center h-[72px] cursor-pointer transition-all ${hoveredSlice === 'directOk'
                  ? 'bg-green-100/90 border-green-400 ring-2 ring-green-300'
                  : 'bg-green-50/70 border-green-100 hover:bg-green-100/60'
                  }`}
              >
                <div className="text-xs sm:text-sm font-bold text-green-600">
                  {summaryPieDetails.directOk}%
                </div>
                <div className="text-[10px] sm:text-[11px] font-semibold text-gray-700 whitespace-nowrap">
                  Direct Ok
                </div>
                <div className="text-[9px] text-gray-500 font-medium">
                  ({summaryPieDetails.counts.directOk.toLocaleString()})
                </div>
              </div>

              {/* Rework Accepted */}
              <div
                onClick={() => handleSelectSlice('reworkCompleted')}
                onMouseEnter={() => handleHoverSlice('reworkCompleted')}
                onMouseLeave={handleHoverLeave}
                className={`text-center p-2.5 rounded-xl border shadow-2xs flex flex-col justify-center items-center h-[72px] cursor-pointer transition-all ${hoveredSlice === 'reworkCompleted'
                  ? 'bg-blue-100/90 border-blue-400 ring-2 ring-blue-300'
                  : 'bg-blue-50/70 border-blue-100 hover:bg-blue-100/60'
                  }`}
              >
                <div className="text-xs sm:text-sm font-bold text-blue-600">
                  {summaryPieDetails.reworkCompleted}%
                </div>
                <div className="text-[10px] sm:text-[11px] font-semibold text-gray-700 whitespace-nowrap">
                  Rework Accepted
                </div>
                <div className="text-[9px] text-gray-500 font-medium">
                  ({summaryPieDetails.counts.reworkCompleted.toLocaleString()})
                </div>
              </div>

              {/* Rework */}
              <div
                onClick={() => handleSelectSlice('rework')}
                onMouseEnter={() => handleHoverSlice('rework')}
                onMouseLeave={handleHoverLeave}
                className={`text-center p-2.5 rounded-xl border shadow-2xs flex flex-col justify-center items-center h-[72px] cursor-pointer transition-all ${hoveredSlice === 'rework'
                  ? 'bg-amber-100/90 border-amber-400 ring-2 ring-amber-300'
                  : 'bg-amber-50/70 border-amber-100 hover:bg-amber-100/60'
                  }`}
              >
                <div className="text-xs sm:text-sm font-bold text-amber-600">
                  {summaryPieDetails.na}%
                </div>
                <div className="text-[10px] sm:text-[11px] font-semibold text-gray-700 whitespace-nowrap">
                  Rework
                </div>
                <div className="text-[9px] text-gray-500 font-medium">
                  ({summaryPieDetails.counts.na.toLocaleString()})
                </div>
              </div>

              {/* Rejected */}
              <div
                onClick={() => handleSelectSlice('rejected')}
                onMouseEnter={() => handleHoverSlice('rejected')}
                onMouseLeave={handleHoverLeave}
                className={`text-center p-2.5 rounded-xl border shadow-2xs flex flex-col justify-center items-center h-[72px] cursor-pointer transition-all ${hoveredSlice === 'rejected'
                  ? 'bg-red-100/90 border-red-400 ring-2 ring-red-300'
                  : 'bg-red-50/70 border-red-100 hover:bg-red-100/60'
                  }`}
              >
                <div className="text-xs sm:text-sm font-bold text-red-600">
                  {summaryPieDetails.no}%
                </div>
                <div className="text-[10px] sm:text-[11px] font-semibold text-gray-700 whitespace-nowrap">
                  Rejected
                </div>
                <div className="text-[9px] text-gray-500 font-medium">
                  ({summaryPieDetails.counts.no.toLocaleString()})
                </div>
              </div>

              {/* Total Defects */}
              <div
                onClick={() => handleSelectSlice('rejected')}
                onMouseEnter={() => handleHoverSlice('rejected')}
                onMouseLeave={handleHoverLeave}
                className={`text-center p-2.5 rounded-xl border shadow-2xs flex flex-col justify-center items-center h-[72px] cursor-pointer transition-all ${hoveredSlice === 'rejected'
                  ? 'bg-rose-100/90 border-rose-400 ring-2 ring-rose-300'
                  : 'bg-rose-50/70 border-rose-200 hover:bg-rose-100/60'
                  }`}
              >
                <div className="text-xs sm:text-sm font-bold text-rose-600">
                  {summaryPieDetails.defects}%
                </div>
                <div className="text-[10px] sm:text-[11px] font-semibold text-rose-700 whitespace-nowrap">
                  Total Defects
                </div>
                <div className="text-[9px] text-rose-600 font-medium">
                  ({summaryPieDetails.counts.defects.toLocaleString()})
                </div>
              </div>
            </div>

            {/* Form-Wise Breakdown (Expandable / Inline List) */}
            {filteredFormSummaryList.length > 0 && (
              <div className="pt-4 border-t border-gray-100">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 mb-3">
                  <div className="flex items-center gap-2">
                    <span className={`w-2.5 h-2.5 rounded-full ${hoveredSlice === 'directOk' || hoveredSlice === 'accepted' ? 'bg-green-500 animate-pulse' :
                      hoveredSlice === 'reworkCompleted' ? 'bg-blue-500 animate-pulse' :
                        hoveredSlice === 'rework' || hoveredSlice === 'pendingDispatch' || hoveredSlice === 'pendingTvs' ? 'bg-amber-500 animate-pulse' :
                          hoveredSlice === 'rejected' || hoveredSlice === 'pendingData' || hoveredSlice === 'tvsDefects' ? 'bg-red-500 animate-pulse' :
                            hoveredSlice === 'dispatched' ? 'bg-indigo-500 animate-pulse' :
                              hoveredSlice === 'biwReviewed' ? 'bg-teal-500 animate-pulse' :
                                hoveredSlice === 'tvsReviewed' ? 'bg-purple-500 animate-pulse' :
                                  hoveredSlice === 'tvsAccepted' ? 'bg-emerald-500 animate-pulse' : 'bg-blue-600'
                      }`}></span>
                    <h4 className="text-xs sm:text-sm font-bold text-gray-800">
                      {hoveredSlice === 'directOk' && (
                        <span className="flex items-center gap-1.5 flex-wrap">
                          <span>Form-Wise Direct Ok Contribution</span>
                          <button
                            type="button"
                            onClick={() => {
                              setOverallStatusFilter('Direct Ok');
                              setOverallDispatchFilter('all');
                              setOverallBiwFilter('all');
                              setActiveTab('overall');
                              const el = document.getElementById('analytics-tabs-section');
                              if (el) el.scrollIntoView({ behavior: 'smooth' });
                            }}
                            className="ml-2 text-[11px] font-bold text-green-900 bg-green-100 hover:bg-green-200 border border-green-300 px-2.5 py-0.5 rounded-md transition-colors inline-flex items-center gap-1 cursor-pointer shadow-2xs"
                            title="View all Direct Ok responses in Overall Responses table"
                          >
                            <FileSpreadsheet className="w-3.5 h-3.5 text-green-700" />
                            <span>View All ({(summaryPieDetails.counts.directOk || 0).toLocaleString()}) in Table ↗</span>
                          </button>
                        </span>
                      )}
                      {hoveredSlice === 'reworkCompleted' && (
                        <span className="flex items-center gap-1.5 flex-wrap">
                          <span>Form-Wise Rework Accepted Contribution</span>
                          <button
                            type="button"
                            onClick={() => {
                              setOverallStatusFilter('Rework Accepted');
                              setOverallDispatchFilter('all');
                              setOverallBiwFilter('all');
                              setActiveTab('overall');
                              const el = document.getElementById('analytics-tabs-section');
                              if (el) el.scrollIntoView({ behavior: 'smooth' });
                            }}
                            className="ml-2 text-[11px] font-bold text-blue-900 bg-blue-100 hover:bg-blue-200 border border-blue-300 px-2.5 py-0.5 rounded-md transition-colors inline-flex items-center gap-1 cursor-pointer shadow-2xs"
                            title="View all Rework Accepted responses in Overall Responses table"
                          >
                            <FileSpreadsheet className="w-3.5 h-3.5 text-blue-700" />
                            <span>View All ({(summaryPieDetails.counts.reworkCompleted || 0).toLocaleString()}) in Table ↗</span>
                          </button>
                        </span>
                      )}
                      {hoveredSlice === 'accepted' && (
                        <span className="flex items-center gap-1.5 flex-wrap">
                          <span>Form-Wise Accepted Contributions</span>
                          <button
                            type="button"
                            onClick={() => {
                              setOverallStatusFilter('all');
                              setOverallDispatchFilter('all');
                              setOverallBiwFilter('all');
                              setActiveTab('overall');
                              const el = document.getElementById('analytics-tabs-section');
                              if (el) el.scrollIntoView({ behavior: 'smooth' });
                            }}
                            className="ml-2 text-[11px] font-bold text-green-900 bg-green-100 hover:bg-green-200 border border-green-300 px-2.5 py-0.5 rounded-md transition-colors inline-flex items-center gap-1 cursor-pointer shadow-2xs"
                            title="View all Accepted responses in Overall Responses table"
                          >
                            <FileSpreadsheet className="w-3.5 h-3.5 text-green-700" />
                            <span>View All ({((summaryPieDetails.counts.directOk || 0) + (summaryPieDetails.counts.reworkCompleted || 0)).toLocaleString()}) in Table ↗</span>
                          </button>
                        </span>
                      )}
                      {hoveredSlice === 'rework' && (
                        <span className="flex items-center gap-1.5 flex-wrap">
                          <span>Form-Wise Ongoing Rework Contribution</span>
                          <button
                            type="button"
                            onClick={() => {
                              setOverallStatusFilter('Rework 1');
                              setOverallDispatchFilter('all');
                              setOverallBiwFilter('all');
                              setActiveTab('overall');
                              const el = document.getElementById('analytics-tabs-section');
                              if (el) el.scrollIntoView({ behavior: 'smooth' });
                            }}
                            className="ml-2 text-[11px] font-bold text-amber-900 bg-amber-100 hover:bg-amber-200 border border-amber-300 px-2.5 py-0.5 rounded-md transition-colors inline-flex items-center gap-1 cursor-pointer shadow-2xs"
                            title="View all Ongoing Rework responses in Overall Responses table"
                          >
                            <FileSpreadsheet className="w-3.5 h-3.5 text-amber-700" />
                            <span>View All ({(summaryPieDetails.counts.na || 0).toLocaleString()}) in Table ↗</span>
                          </button>
                        </span>
                      )}
                      {hoveredSlice === 'rejected' && (
                        <span className="flex items-center gap-1.5 flex-wrap">
                          <span>Form-Wise Rejected Contribution</span>
                          <button
                            type="button"
                            onClick={() => {
                              setOverallStatusFilter('Rejected');
                              setOverallDispatchFilter('all');
                              setOverallBiwFilter('all');
                              setActiveTab('overall');
                              const el = document.getElementById('analytics-tabs-section');
                              if (el) el.scrollIntoView({ behavior: 'smooth' });
                            }}
                            className="ml-2 text-[11px] font-bold text-red-900 bg-red-100 hover:bg-red-200 border border-red-300 px-2.5 py-0.5 rounded-md transition-colors inline-flex items-center gap-1 cursor-pointer shadow-2xs"
                            title="View all Rejected responses in Overall Responses table"
                          >
                            <FileSpreadsheet className="w-3.5 h-3.5 text-red-700" />
                            <span>View All ({(summaryPieDetails.counts.no || 0).toLocaleString()}) in Table ↗</span>
                          </button>
                        </span>
                      )}
                      {hoveredSlice === 'pendingDispatch' && (
                        <span className="flex items-center gap-1.5 flex-wrap">
                          <span>Form-Wise Pending Dispatch Contribution (Last 30 Days)</span>
                          <button
                            type="button"
                            onClick={() => {
                              setOverallDispatchFilter('pending');
                              setOverallBiwFilter('all');
                              setOverallStatusFilter('all');
                              setActiveTab('overall');
                              const el = document.getElementById('analytics-tabs-section');
                              if (el) el.scrollIntoView({ behavior: 'smooth' });
                            }}
                            className="ml-2 text-[11px] font-bold text-amber-900 bg-amber-100 hover:bg-amber-200 border border-amber-300 px-2.5 py-0.5 rounded-md transition-colors inline-flex items-center gap-1 cursor-pointer shadow-2xs"
                            title="View all Pending Dispatch responses in Overall Responses table"
                          >
                            <FileSpreadsheet className="w-3.5 h-3.5 text-amber-700" />
                            <span>View All ({summaryPieDetails.counts.pendingDispatch.toLocaleString()}) in Table ↗</span>
                          </button>
                        </span>
                      )}
                      {hoveredSlice === 'pendingData' && (
                        <span className="flex items-center gap-1.5 flex-wrap">
                          <span>Form-Wise Pending Data (BIW Review) Contribution</span>
                          <button
                            type="button"
                            onClick={() => {
                              setOverallBiwFilter('Pending');
                              setOverallDispatchFilter('dispatched');
                              setOverallStatusFilter('all');
                              setActiveTab('overall');
                              const el = document.getElementById('analytics-tabs-section');
                              if (el) el.scrollIntoView({ behavior: 'smooth' });
                            }}
                            className="ml-2 text-[11px] font-bold text-rose-900 bg-rose-100 hover:bg-rose-200 border border-rose-300 px-2.5 py-0.5 rounded-md transition-colors inline-flex items-center gap-1 cursor-pointer shadow-2xs"
                            title="View all Pending BIW Data responses in Overall Responses table"
                          >
                            <FileSpreadsheet className="w-3.5 h-3.5 text-rose-700" />
                            <span>View All ({(summaryPieDetails.counts.pendingData || 0).toLocaleString()}) in Table ↗</span>
                          </button>
                        </span>
                      )}
                      {hoveredSlice === 'pendingTvs' && (
                        <span className="flex items-center gap-1.5 flex-wrap">
                          <span>Form-Wise Pending TVS Review Contribution</span>
                          <button
                            type="button"
                            onClick={() => {
                              setActiveTab('tvs');
                              const el = document.getElementById('analytics-tabs-section');
                              if (el) el.scrollIntoView({ behavior: 'smooth' });
                            }}
                            className="ml-2 text-[11px] font-bold text-amber-900 bg-amber-100 hover:bg-amber-200 border border-amber-300 px-2.5 py-0.5 rounded-md transition-colors inline-flex items-center gap-1 cursor-pointer shadow-2xs"
                            title="View Pending TVS Review breakdown in TVS Tab"
                          >
                            <FileSpreadsheet className="w-3.5 h-3.5 text-amber-700" />
                            <span>View All ({(summaryPieDetails.counts.pendingTvs || 0).toLocaleString()}) in TVS Tab ↗</span>
                          </button>
                        </span>
                      )}
                      {hoveredSlice === 'dispatched' && (
                        <span className="flex items-center gap-1.5 flex-wrap">
                          <span>Form-Wise Dispatched Contribution</span>
                          <button
                            type="button"
                            onClick={() => {
                              setOverallDispatchFilter('dispatched');
                              setOverallBiwFilter('all');
                              setOverallStatusFilter('all');
                              setActiveTab('overall');
                              const el = document.getElementById('analytics-tabs-section');
                              if (el) el.scrollIntoView({ behavior: 'smooth' });
                            }}
                            className="ml-2 text-[11px] font-bold text-indigo-900 bg-indigo-100 hover:bg-indigo-200 border border-indigo-300 px-2.5 py-0.5 rounded-md transition-colors inline-flex items-center gap-1 cursor-pointer shadow-2xs"
                            title="View all Dispatched responses in Overall Responses table"
                          >
                            <FileSpreadsheet className="w-3.5 h-3.5 text-indigo-700" />
                            <span>View All ({(summaryPieDetails.counts.dispatched || 0).toLocaleString()}) in Table ↗</span>
                          </button>
                        </span>
                      )}
                      {hoveredSlice === 'biwReviewed' && (
                        <span className="flex items-center gap-1.5 flex-wrap">
                          <span>Form-Wise BIW Review Contribution</span>
                          <button
                            type="button"
                            onClick={() => {
                              setOverallBiwFilter('reviewed');
                              setOverallDispatchFilter('all');
                              setOverallStatusFilter('all');
                              setActiveTab('overall');
                              const el = document.getElementById('analytics-tabs-section');
                              if (el) el.scrollIntoView({ behavior: 'smooth' });
                            }}
                            className="ml-2 text-[11px] font-bold text-teal-900 bg-teal-100 hover:bg-teal-200 border border-teal-300 px-2.5 py-0.5 rounded-md transition-colors inline-flex items-center gap-1 cursor-pointer shadow-2xs"
                            title="View all BIW Reviewed responses in Overall Responses table"
                          >
                            <FileSpreadsheet className="w-3.5 h-3.5 text-teal-700" />
                            <span>View All ({(summaryPieDetails.counts.biwReviewed || 0).toLocaleString()}) in Table ↗</span>
                          </button>
                        </span>
                      )}
                      {hoveredSlice === 'tvsReviewed' && (
                        <span className="flex items-center gap-1.5 flex-wrap">
                          <span>Form-Wise TVS Review Contribution</span>
                          <button
                            type="button"
                            onClick={() => {
                              setActiveTab('tvs');
                              const el = document.getElementById('analytics-tabs-section');
                              if (el) el.scrollIntoView({ behavior: 'smooth' });
                            }}
                            className="ml-2 text-[11px] font-bold text-purple-900 bg-purple-100 hover:bg-purple-200 border border-purple-300 px-2.5 py-0.5 rounded-md transition-colors inline-flex items-center gap-1 cursor-pointer shadow-2xs"
                            title="View all TVS Reviewed responses in TVS Tab"
                          >
                            <FileSpreadsheet className="w-3.5 h-3.5 text-purple-700" />
                            <span>View All ({(summaryPieDetails.counts.tvsReviewed || 0).toLocaleString()}) in TVS Tab ↗</span>
                          </button>
                        </span>
                      )}
                      {hoveredSlice === 'tvsAccepted' && (
                        <span className="flex items-center gap-1.5 flex-wrap">
                          <span>Form-Wise TVS Accepted Contribution</span>
                          <button
                            type="button"
                            onClick={() => {
                              setActiveTab('tvs');
                              const el = document.getElementById('analytics-tabs-section');
                              if (el) el.scrollIntoView({ behavior: 'smooth' });
                            }}
                            className="ml-2 text-[11px] font-bold text-emerald-900 bg-emerald-100 hover:bg-emerald-200 border border-emerald-300 px-2.5 py-0.5 rounded-md transition-colors inline-flex items-center gap-1 cursor-pointer shadow-2xs"
                            title="View TVS Accepted responses in TVS Tab"
                          >
                            <FileSpreadsheet className="w-3.5 h-3.5 text-emerald-700" />
                            <span>View All ({(summaryPieDetails.counts.tvsAccepted || 0).toLocaleString()}) in TVS Tab ↗</span>
                          </button>
                        </span>
                      )}
                      {hoveredSlice === 'tvsDefects' && (
                        <span className="flex items-center gap-1.5 flex-wrap">
                          <span>Form-Wise TVS Defects Contribution</span>
                          <button
                            type="button"
                            onClick={() => {
                              setActiveTab('tvs');
                              const el = document.getElementById('analytics-tabs-section');
                              if (el) el.scrollIntoView({ behavior: 'smooth' });
                            }}
                            className="ml-2 text-[11px] font-bold text-rose-900 bg-rose-100 hover:bg-rose-200 border border-rose-300 px-2.5 py-0.5 rounded-md transition-colors inline-flex items-center gap-1 cursor-pointer shadow-2xs"
                            title="View TVS Defects responses in TVS Tab"
                          >
                            <FileSpreadsheet className="w-3.5 h-3.5 text-rose-700" />
                            <span>View All ({(summaryPieDetails.counts.tvsDefects || 0).toLocaleString()}) in TVS Tab ↗</span>
                          </button>
                        </span>
                      )}
                      {hoveredSlice === 'all' && `Form-Wise Quality & Volume Contribution (${filteredFormSummaryList.length} ${selectedFormIds.length > 0 ? 'selected ' : ''}forms)`}
                    </h4>
                  </div>
                  <div className="flex items-center gap-2">
                    {hoveredSlice !== 'all' && (
                      <button
                        type="button"
                        onClick={() => { setSelectedSlice('all'); setHoverPreview(null); }}
                        className="text-[11px] font-bold text-blue-600 hover:text-blue-800 bg-blue-50 hover:bg-blue-100 px-2.5 py-1 rounded-md transition-colors cursor-pointer"
                      >
                        Reset Filter
                      </button>
                    )}
                    <div className="relative w-44 md:w-52">
                      <Search className="w-3.5 h-3.5 absolute left-2.5 top-1/2 -translate-y-1/2 text-gray-400" />
                      <input
                        type="text"
                        placeholder="Filter form..."
                        value={pieSearchQuery}
                        onChange={(e) => setPieSearchQuery(e.target.value)}
                        className="w-full pl-8 pr-2.5 py-1 text-xs bg-gray-50 border border-gray-200 rounded-md focus:bg-white focus:ring-1 focus:ring-blue-500 outline-none"
                      />
                    </div>
                  </div>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-2.5 max-h-56 overflow-y-auto pr-1">
                  {[...filteredFormSummaryList].sort((a: any, b: any) => {
                    if (hoveredSlice === 'all') return 0;
                    const getVal = (f: any) => {
                      const rwk = f.rework1Count || 0;
                      const rej = f.rejectedCount !== undefined ? f.rejectedCount : Math.max(0, (f.defectCount || 0) - rwk);
                      const acc = f.acceptCount || 0;
                      const rwkAcc = f.reworkAcceptedCount || 0;
                      const dirOk = f.directOkCount !== undefined ? f.directOkCount : Math.max(0, acc - rwkAcc);
                      const disp = f.dispatchedCount || 0;
                      const biw = f.biwReviewedCount !== undefined ? f.biwReviewedCount : ((f.biwAcceptCount || 0) + (f.biwDefectCount || 0));
                      const tvs = f.tvsReviewedCount || 0;
                      if (hoveredSlice === 'directOk') return dirOk;
                      if (hoveredSlice === 'reworkCompleted') return rwkAcc;
                      if (hoveredSlice === 'accepted') return acc;
                      if (hoveredSlice === 'rework') return rwk;
                      if (hoveredSlice === 'rejected') return rej;
                      if (hoveredSlice === 'pendingDispatch') return f.pendingDispatchCount !== undefined ? f.pendingDispatchCount : Math.max(0, (dirOk + rwkAcc) - disp);
                      if (hoveredSlice === 'pendingData') return Math.max(0, disp - biw);
                      if (hoveredSlice === 'pendingTvs') return Math.max(0, disp - tvs);
                      if (hoveredSlice === 'dispatched') return disp;
                      if (hoveredSlice === 'biwReviewed') return biw;
                      if (hoveredSlice === 'tvsReviewed') return tvs;
                      if (hoveredSlice === 'tvsAccepted') return f.tvsAcceptCount || 0;
                      if (hoveredSlice === 'tvsDefects') return (f.tvsRejectCount || 0) + (f.tvsReworkCount || 0);
                      return 0;
                    };
                    return getVal(b) - getVal(a);
                  }).map((form) => {
                    const rework = form.rework1Count || 0;
                    const rejected = form.rejectedCount !== undefined ? form.rejectedCount : Math.max(0, (form.defectCount || 0) - rework);
                    const accepted = form.acceptCount || 0;
                    const total = form.totalChecked || (accepted + rework + rejected);

                    const reworkAccepted = form.reworkAcceptedCount || 0;
                    const directOk = form.directOkCount !== undefined ? form.directOkCount : Math.max(0, accepted - reworkAccepted);

                    // Form-level pipeline and review metrics
                    const formDispatched = form.dispatchedApprovedCount !== undefined ? form.dispatchedApprovedCount : (form.dispatchedCount || 0);
                    const formTotalDispatchedRaw = form.dispatchedCount || 0;
                    const formBiwReviewed = form.biwReviewedCount !== undefined
                      ? form.biwReviewedCount
                      : ((form.biwAcceptCount || 0) + (form.biwDefectCount || 0));
                    const formTvsReviewed = form.tvsReviewedCount || 0;
                    const formTvsAccepted = form.tvsAcceptCount || 0;
                    const formTvsReject = form.tvsRejectCount || 0;
                    const formTvsRework = form.tvsReworkCount || 0;
                    const formTvsDefects = formTvsReject + formTvsRework;

                    const formPendingDispatch = form.pendingDispatchCount !== undefined
                      ? form.pendingDispatchCount
                      : Math.max(0, (directOk + reworkAccepted) - formDispatched);
                    const formPendingData = Math.max(0, formDispatched - formBiwReviewed);
                    const formPendingTvs = form.pendingTvsCount !== undefined
                      ? form.pendingTvsCount
                      : Math.max(0, formDispatched - formTvsReviewed);

                    let displayCount = total;
                    let displayPct = '100';
                    let tagColor = 'text-gray-700 bg-gray-50 border-gray-200';
                    let activeLabel = 'Total';

                    if (hoveredSlice === 'directOk') {
                      displayCount = directOk;
                      displayPct = summaryPieDetails.counts.directOk > 0
                        ? ((directOk / summaryPieDetails.counts.directOk) * 100).toFixed(1)
                        : '0';
                      tagColor = 'text-green-700 bg-green-50 border-green-300';
                      activeLabel = 'Direct Ok';
                    } else if (hoveredSlice === 'reworkCompleted') {
                      displayCount = reworkAccepted;
                      displayPct = summaryPieDetails.counts.reworkCompleted > 0
                        ? ((reworkAccepted / summaryPieDetails.counts.reworkCompleted) * 100).toFixed(1)
                        : '0';
                      tagColor = 'text-blue-700 bg-blue-50 border-blue-300';
                      activeLabel = 'Rework Acc';
                    } else if (hoveredSlice === 'accepted') {
                      displayCount = accepted;
                      const totalAcc = summaryPieDetails.counts.directOk + summaryPieDetails.counts.reworkCompleted;
                      displayPct = totalAcc > 0 ? ((accepted / totalAcc) * 100).toFixed(1) : '0';
                      tagColor = 'text-green-700 bg-green-50 border-green-300';
                      activeLabel = 'Accepted';
                    } else if (hoveredSlice === 'rework') {
                      displayCount = rework;
                      displayPct = summaryPieDetails.counts.na > 0
                        ? ((rework / summaryPieDetails.counts.na) * 100).toFixed(1)
                        : '0';
                      tagColor = 'text-amber-700 bg-amber-50 border-amber-300';
                      activeLabel = 'Rework';
                    } else if (hoveredSlice === 'rejected') {
                      displayCount = rejected;
                      displayPct = summaryPieDetails.counts.no > 0
                        ? ((rejected / summaryPieDetails.counts.no) * 100).toFixed(1)
                        : '0';
                      tagColor = 'text-red-700 bg-red-50 border-red-300';
                      activeLabel = 'Rejected';
                    } else if (hoveredSlice === 'pendingDispatch') {
                      displayCount = formPendingDispatch;
                      const formApproved = (directOk + reworkAccepted);
                      displayPct = formApproved > 0
                        ? ((formPendingDispatch / formApproved) * 100).toFixed(1)
                        : '0';
                      tagColor = 'text-amber-700 bg-amber-50 border-amber-300';
                      activeLabel = 'Pending Dispatch';
                    } else if (hoveredSlice === 'pendingData') {
                      displayCount = formPendingData;
                      displayPct = formDispatched > 0
                        ? ((formPendingData / formDispatched) * 100).toFixed(1)
                        : '0';
                      tagColor = 'text-rose-700 bg-rose-50 border-rose-300';
                      activeLabel = 'Pending BIW Data';
                    } else if (hoveredSlice === 'pendingTvs') {
                      displayCount = formPendingTvs;
                      displayPct = formDispatched > 0
                        ? ((formPendingTvs / formDispatched) * 100).toFixed(1)
                        : '0';
                      tagColor = 'text-amber-700 bg-amber-50 border-amber-300';
                      activeLabel = 'Pending TVS';
                    } else if (hoveredSlice === 'dispatched') {
                      displayCount = formDispatched;
                      const formApproved = (directOk + reworkAccepted);
                      displayPct = formApproved > 0
                        ? ((formDispatched / formApproved) * 100).toFixed(1)
                        : '0';
                      tagColor = 'text-indigo-700 bg-indigo-50 border-indigo-300';
                      activeLabel = 'Dispatched';
                    } else if (hoveredSlice === 'biwReviewed') {
                      displayCount = formBiwReviewed;
                      displayPct = formDispatched > 0
                        ? ((formBiwReviewed / formDispatched) * 100).toFixed(1)
                        : '0';
                      tagColor = 'text-teal-700 bg-teal-50 border-teal-300';
                      activeLabel = 'BIW Reviewed';
                    } else if (hoveredSlice === 'biwAccepted') {
                      displayCount = form.biwAcceptCount || 0;
                      displayPct = summaryPieDetails.counts.biwAccepted > 0
                        ? (((form.biwAcceptCount || 0) / summaryPieDetails.counts.biwAccepted) * 100).toFixed(1)
                        : '0';
                      tagColor = 'text-emerald-700 bg-emerald-50 border-emerald-300';
                      activeLabel = 'BIW Accepted';
                    } else if (hoveredSlice === 'biwDefects') {
                      displayCount = form.biwDefectCount || 0;
                      displayPct = summaryPieDetails.counts.biwDefects > 0
                        ? (((form.biwDefectCount || 0) / summaryPieDetails.counts.biwDefects) * 100).toFixed(1)
                        : '0';
                      tagColor = 'text-rose-700 bg-rose-50 border-rose-300';
                      activeLabel = 'BIW Defects';
                    } else if (hoveredSlice === 'tvsReviewed') {
                      displayCount = formTvsReviewed;
                      displayPct = formDispatched > 0
                        ? ((formTvsReviewed / formDispatched) * 100).toFixed(1)
                        : '0';
                      tagColor = 'text-purple-700 bg-purple-50 border-purple-300';
                      activeLabel = 'TVS Reviewed';
                    } else if (hoveredSlice === 'tvsAccepted') {
                      displayCount = formTvsAccepted;
                      displayPct = formDispatched > 0
                        ? ((formTvsAccepted / formDispatched) * 100).toFixed(1)
                        : '0';
                      tagColor = 'text-emerald-700 bg-emerald-50 border-emerald-300';
                      activeLabel = 'TVS Accepted';
                    } else if (hoveredSlice === 'tvsDefects') {
                      displayCount = formTvsDefects;
                      displayPct = formDispatched > 0
                        ? ((formTvsDefects / formDispatched) * 100).toFixed(1)
                        : '0';
                      tagColor = 'text-rose-700 bg-rose-50 border-rose-300';
                      activeLabel = 'TVS Defects';
                    }

                    const formIdStr = form.id || form._id;
                    const dateQuerySuffix = dateRange === 'all'
                      ? '&dateRange=all'
                      : `${startDate ? `&startDate=${encodeURIComponent(startDate)}` : ''}${endDate ? `&endDate=${encodeURIComponent(endDate)}` : ''}`;
                    const getFormMetricUrl = (slice: string) => {
                      if (slice === 'pendingDispatch') return `/forms/${formIdStr}/analytics?tab=responses&dispatch=pending${dateQuerySuffix}`;
                      if (slice === 'dispatched') return `/forms/${formIdStr}/analytics?tab=responses&dispatch=dispatched${dateQuerySuffix}`;
                      if (slice === 'biwReviewed') return `/forms/${formIdStr}/analytics?tab=responses&biwStatus=accepted${dateQuerySuffix}`;
                      if (slice === 'biwAccepted') return `/forms/${formIdStr}/analytics?tab=responses&biwStatus=accepted${dateQuerySuffix}`;
                      if (slice === 'biwDefects') return `/forms/${formIdStr}/analytics?tab=responses&biwStatus=rework${dateQuerySuffix}`;
                      if (slice === 'pendingData') return `/forms/${formIdStr}/analytics?tab=responses&dispatch=dispatched&biwStatus=pending${dateQuerySuffix}`;
                      if (slice === 'tvsReviewed') return `/forms/${formIdStr}/analytics?tab=responses&tvsStatus=reviewed${dateQuerySuffix}`;
                      if (slice === 'tvsAccepted') return `/forms/${formIdStr}/analytics?tab=responses&tvsStatus=accepted${dateQuerySuffix}`;
                      if (slice === 'tvsDefects') return `/forms/${formIdStr}/analytics?tab=responses&tvsStatus=rework${dateQuerySuffix}`;
                      if (slice === 'pendingTvs') return `/forms/${formIdStr}/analytics?tab=responses&tvsStatus=pending${dateQuerySuffix}`;
                      if (slice === 'directOk') return `/forms/${formIdStr}/analytics?tab=responses&status=Direct Ok${dateQuerySuffix}`;
                      if (slice === 'reworkCompleted') return `/forms/${formIdStr}/analytics?tab=responses&status=Rework Accepted${dateQuerySuffix}`;
                      if (slice === 'rework') return `/forms/${formIdStr}/analytics?tab=responses&status=Rework${dateQuerySuffix}`;
                      if (slice === 'rejected') return `/forms/${formIdStr}/analytics?tab=responses&status=Rejected${dateQuerySuffix}`;
                      return `/forms/${formIdStr}/analytics?tab=responses${dateQuerySuffix}`;
                    };

                    return (
                      <div
                        key={formIdStr}
                        onClick={() => {
                          navigate(getFormMetricUrl(hoveredSlice));
                        }}
                        className={`p-2.5 rounded-lg border transition-all text-xs flex flex-col gap-1.5 cursor-pointer hover:shadow-md hover:scale-[1.008] ${hoveredSlice === 'pendingDispatch'
                          ? 'bg-white shadow-xs border-amber-300 ring-1 ring-amber-100 hover:border-amber-400 hover:bg-amber-50/20'
                          : hoveredSlice === 'biwReviewed'
                            ? 'bg-white shadow-xs border-teal-300 ring-1 ring-teal-100 hover:border-teal-400 hover:bg-teal-50/20'
                            : hoveredSlice === 'pendingData'
                              ? 'bg-white shadow-xs border-rose-300 ring-1 ring-rose-100 hover:border-rose-400 hover:bg-rose-50/20'
                              : hoveredSlice === 'dispatched'
                                ? 'bg-white shadow-xs border-indigo-300 ring-1 ring-indigo-100 hover:border-indigo-400 hover:bg-indigo-50/20'
                                : hoveredSlice === 'tvsAccepted'
                                  ? 'bg-white shadow-xs border-emerald-300 ring-1 ring-emerald-100 hover:border-emerald-400 hover:bg-emerald-50/20'
                                  : hoveredSlice === 'tvsDefects'
                                    ? 'bg-white shadow-xs border-rose-300 ring-1 ring-rose-100 hover:border-rose-400 hover:bg-rose-50/20'
                                    : hoveredSlice === 'pendingTvs' || hoveredSlice === 'tvsReviewed'
                                      ? 'bg-white shadow-xs border-purple-300 ring-1 ring-purple-100 hover:border-purple-400 hover:bg-purple-50/20'
                                      : hoveredSlice !== 'all'
                                        ? 'bg-white shadow-xs border-blue-300 ring-1 ring-blue-100 hover:border-blue-400'
                                        : 'bg-gray-50/80 hover:bg-blue-50/50 border-gray-200/80'
                          }`}
                        title={`Click to view ${hoveredSlice !== 'all' ? `${displayCount.toLocaleString()} ${activeLabel}` : form.title} responses`}
                      >
                        <div className="flex items-center justify-between font-semibold text-gray-800">
                          <span className="truncate pr-2 font-medium">{form.title}</span>
                          <span
                            onClick={(e) => {
                              e.stopPropagation();
                              navigate(getFormMetricUrl(hoveredSlice));
                            }}
                            title={`Click to filter ${displayCount.toLocaleString()} ${activeLabel} responses`}
                            className={`px-2 py-0.5 rounded text-[11px] font-black border ${tagColor} cursor-pointer hover:scale-105 transition-transform flex items-center gap-1 shadow-2xs`}
                          >
                            {hoveredSlice !== 'all' ? `${activeLabel}: ` : ''}
                            {displayCount.toLocaleString()} {hoveredSlice !== 'all' ? `(${displayPct}%)` : 'units'}
                            <ArrowUpRight className="w-3 h-3 inline text-current" />
                          </span>
                        </div>

                        {/* Mini Progress Bar reflecting active pipeline metric */}
                        {hoveredSlice === 'pendingDispatch' || hoveredSlice === 'dispatched' ? (
                          <div className="w-full bg-gray-200 h-1.5 rounded-full overflow-hidden flex">
                            <div style={{ width: `${(formDispatched / ((directOk + reworkAccepted) || 1)) * 100}%` }} className="bg-indigo-500 h-full" title={`Dispatched: ${formDispatched}`} />
                            <div style={{ width: `${(formPendingDispatch / ((directOk + reworkAccepted) || 1)) * 100}%` }} className="bg-amber-400 h-full" title={`Pending Dispatch: ${formPendingDispatch}`} />
                          </div>
                        ) : hoveredSlice === 'pendingData' || hoveredSlice === 'biwReviewed' ? (
                          <div className="w-full bg-gray-200 h-1.5 rounded-full overflow-hidden flex">
                            <div style={{ width: `${(formBiwReviewed / (formDispatched || 1)) * 100}%` }} className="bg-teal-500 h-full" title={`BIW Reviewed: ${formBiwReviewed}`} />
                            <div style={{ width: `${(formPendingData / (formDispatched || 1)) * 100}%` }} className="bg-rose-400 h-full" title={`Pending Data: ${formPendingData}`} />
                          </div>
                        ) : hoveredSlice === 'pendingTvs' || hoveredSlice === 'tvsReviewed' || hoveredSlice === 'tvsAccepted' || hoveredSlice === 'tvsDefects' ? (
                          <div className="w-full bg-gray-200 h-1.5 rounded-full overflow-hidden flex">
                            <div style={{ width: `${(formTvsAccepted / (formDispatched || 1)) * 100}%` }} className="bg-emerald-500 h-full" title={`TVS Accepted: ${formTvsAccepted}`} />
                            <div style={{ width: `${(formTvsDefects / (formDispatched || 1)) * 100}%` }} className="bg-rose-500 h-full" title={`TVS Defects: ${formTvsDefects}`} />
                            <div style={{ width: `${(formPendingTvs / (formDispatched || 1)) * 100}%` }} className="bg-amber-400 h-full" title={`Pending TVS: ${formPendingTvs}`} />
                          </div>
                        ) : (
                          <div className="w-full bg-gray-200 h-1.5 rounded-full overflow-hidden flex">
                            <div style={{ width: `${(accepted / (total || 1)) * 100}%` }} className="bg-green-500 h-full" title={`Accepted: ${accepted}`} />
                            <div style={{ width: `${(rework / (total || 1)) * 100}%` }} className="bg-amber-400 h-full" title={`Rework: ${rework}`} />
                            <div style={{ width: `${(rejected / (total || 1)) * 100}%` }} className="bg-red-500 h-full" title={`Rejected: ${rejected}`} />
                          </div>
                        )}

                        {/* Sub-Stats Row reflecting specific breakdown */}
                        {hoveredSlice === 'pendingDispatch' || hoveredSlice === 'dispatched' ? (
                          <div className="flex justify-between items-center text-[10px] text-gray-500">
                            <span className="text-gray-700 font-medium">
                              {(directOk + reworkAccepted).toLocaleString()} Approved
                            </span>
                            <span
                              className={`font-extrabold underline cursor-pointer px-1.5 py-0.5 rounded flex items-center gap-0.5 transition-all ${hoveredSlice === 'dispatched'
                                ? 'text-indigo-900 bg-indigo-100 hover:bg-indigo-200'
                                : 'text-indigo-700 hover:text-indigo-900'
                                }`}
                              onClick={(e) => {
                                e.stopPropagation();
                                navigate(getFormMetricUrl('dispatched'));
                              }}
                              title="Click to view Dispatched responses"
                            >
                              <span>{formDispatched.toLocaleString()} Dispatched ({directOk + reworkAccepted > 0 ? ((formDispatched / (directOk + reworkAccepted)) * 100).toFixed(1) : 0}%)</span>
                              <ArrowUpRight className="w-3 h-3 inline" />
                            </span>
                            <span
                              onClick={(e) => {
                                e.stopPropagation();
                                navigate(getFormMetricUrl('pendingDispatch'));
                              }}
                              title={`Click to view ${formPendingDispatch.toLocaleString()} Pending Dispatch responses`}
                              className={`font-extrabold underline cursor-pointer px-1.5 py-0.5 rounded flex items-center gap-0.5 transition-all ${hoveredSlice === 'pendingDispatch'
                                ? 'text-amber-900 bg-amber-100 hover:bg-amber-200'
                                : 'text-amber-700 hover:text-amber-900'
                                }`}
                            >
                              <span>{formPendingDispatch.toLocaleString()} Pending ({directOk + reworkAccepted > 0 ? ((formPendingDispatch / (directOk + reworkAccepted)) * 100).toFixed(1) : 0}%)</span>
                              <ArrowUpRight className="w-3 h-3 inline" />
                            </span>
                          </div>
                        ) : hoveredSlice === 'pendingData' || hoveredSlice === 'biwReviewed' ? (
                          <div className="flex justify-between items-center text-[10px] text-gray-500">
                            <span className="text-gray-700 font-medium">
                              {formDispatched.toLocaleString()} Dispatched
                            </span>
                            <span
                              className={`font-extrabold underline cursor-pointer px-1.5 py-0.5 rounded flex items-center gap-0.5 transition-all ${hoveredSlice === 'biwReviewed'
                                ? 'text-teal-900 bg-teal-100 hover:bg-teal-200'
                                : 'text-teal-700 hover:text-teal-900'
                                }`}
                              onClick={(e) => {
                                e.stopPropagation();
                                navigate(getFormMetricUrl('biwReviewed'));
                              }}
                              title="Click to view BIW Reviewed responses"
                            >
                              <span>{formBiwReviewed.toLocaleString()} BIW ({formDispatched > 0 ? ((formBiwReviewed / formDispatched) * 100).toFixed(1) : 0}%)</span>
                              <ArrowUpRight className="w-3 h-3 inline" />
                            </span>
                            <span
                              className={`font-extrabold underline cursor-pointer px-1.5 py-0.5 rounded flex items-center gap-0.5 transition-all ${hoveredSlice === 'pendingData'
                                ? 'text-rose-900 bg-rose-100 hover:bg-rose-200'
                                : 'text-rose-700 hover:text-rose-900'
                                }`}
                              onClick={(e) => {
                                e.stopPropagation();
                                navigate(getFormMetricUrl('pendingData'));
                              }}
                              title="Click to view Pending BIW Data responses"
                            >
                              <span>{formPendingData.toLocaleString()} Pending Data ({formDispatched > 0 ? ((formPendingData / formDispatched) * 100).toFixed(1) : 0}%)</span>
                              <ArrowUpRight className="w-3 h-3 inline" />
                            </span>
                          </div>
                        ) : hoveredSlice === 'pendingTvs' || hoveredSlice === 'tvsReviewed' || hoveredSlice === 'tvsAccepted' || hoveredSlice === 'tvsDefects' ? (
                          <div className="flex justify-between items-center text-[10px] text-gray-500">
                            <span
                              className={`font-extrabold underline cursor-pointer px-1 py-0.5 rounded flex items-center gap-0.5 transition-all ${hoveredSlice === 'tvsAccepted'
                                ? 'text-emerald-900 bg-emerald-100 hover:bg-emerald-200'
                                : 'text-emerald-700 hover:text-emerald-900'
                                }`}
                              onClick={(e) => {
                                e.stopPropagation();
                                navigate(getFormMetricUrl('tvsAccepted'));
                              }}
                              title="Click to view TVS Accepted responses"
                            >
                              <span>{formTvsAccepted.toLocaleString()} Acc</span>
                              <ArrowUpRight className="w-2.5 h-2.5 inline" />
                            </span>
                            <span
                              className={`font-extrabold underline cursor-pointer px-1 py-0.5 rounded flex items-center gap-0.5 transition-all ${hoveredSlice === 'tvsDefects'
                                ? 'text-rose-900 bg-rose-100 hover:bg-rose-200'
                                : 'text-rose-700 hover:text-rose-900'
                                }`}
                              onClick={(e) => {
                                e.stopPropagation();
                                navigate(getFormMetricUrl('tvsDefects'));
                              }}
                              title="Click to view TVS Defects responses"
                            >
                              <span>{formTvsDefects.toLocaleString()} Def/Rew</span>
                              <ArrowUpRight className="w-2.5 h-2.5 inline" />
                            </span>
                            <span
                              className={`font-extrabold underline cursor-pointer px-1 py-0.5 rounded flex items-center gap-0.5 transition-all ${hoveredSlice === 'tvsReviewed'
                                ? 'text-purple-900 bg-purple-100 hover:bg-purple-200'
                                : 'text-purple-700 hover:text-purple-900'
                                }`}
                              onClick={(e) => {
                                e.stopPropagation();
                                navigate(getFormMetricUrl('tvsReviewed'));
                              }}
                              title="Click to view TVS Reviewed responses"
                            >
                              <span>{formTvsReviewed.toLocaleString()} Rev</span>
                              <ArrowUpRight className="w-2.5 h-2.5 inline" />
                            </span>
                            <span
                              className={`font-extrabold underline cursor-pointer px-1 py-0.5 rounded flex items-center gap-0.5 transition-all ${hoveredSlice === 'pendingTvs'
                                ? 'text-amber-900 bg-amber-100 hover:bg-amber-200'
                                : 'text-amber-700 hover:text-amber-900'
                                }`}
                              onClick={(e) => {
                                e.stopPropagation();
                                navigate(getFormMetricUrl('pendingTvs'));
                              }}
                              title="Click to view Pending TVS responses"
                            >
                              <span>{formPendingTvs.toLocaleString()} Pending</span>
                              <ArrowUpRight className="w-2.5 h-2.5 inline" />
                            </span>
                          </div>
                        ) : (
                          <div className="flex justify-between items-center text-[10px] text-gray-500">
                            <span
                              className={`font-extrabold underline cursor-pointer px-1.5 py-0.5 rounded flex items-center gap-0.5 transition-all ${hoveredSlice === 'directOk'
                                ? 'text-green-900 bg-green-100 hover:bg-green-200'
                                : 'text-green-700 hover:text-green-900'
                                }`}
                              onClick={(e) => {
                                e.stopPropagation();
                                navigate(getFormMetricUrl('directOk'));
                              }}
                              title="Click to view Direct Ok responses"
                            >
                              <span>{directOk.toLocaleString()} Direct Ok</span>
                              <ArrowUpRight className="w-3 h-3 inline" />
                            </span>
                            <span
                              className={`font-extrabold underline cursor-pointer px-1.5 py-0.5 rounded flex items-center gap-0.5 transition-all ${hoveredSlice === 'reworkCompleted'
                                ? 'text-blue-900 bg-blue-100 hover:bg-blue-200'
                                : 'text-blue-700 hover:text-blue-900'
                                }`}
                              onClick={(e) => {
                                e.stopPropagation();
                                navigate(getFormMetricUrl('reworkCompleted'));
                              }}
                              title="Click to view Rework Accepted responses"
                            >
                              <span>{reworkAccepted.toLocaleString()} Rework Acc</span>
                              <ArrowUpRight className="w-3 h-3 inline" />
                            </span>
                            <span
                              className={`font-extrabold underline cursor-pointer px-1.5 py-0.5 rounded flex items-center gap-0.5 transition-all ${hoveredSlice === 'rework'
                                ? 'text-amber-900 bg-amber-100 hover:bg-amber-200'
                                : 'text-amber-700 hover:text-amber-900'
                                }`}
                              onClick={(e) => {
                                e.stopPropagation();
                                navigate(getFormMetricUrl('rework'));
                              }}
                              title="Click to view Ongoing Rework responses"
                            >
                              <span>{rework.toLocaleString()} Rew</span>
                              <ArrowUpRight className="w-3 h-3 inline" />
                            </span>
                            <span
                              className={`font-extrabold underline cursor-pointer px-1.5 py-0.5 rounded flex items-center gap-0.5 transition-all ${hoveredSlice === 'rejected'
                                ? 'text-red-900 bg-red-100 hover:bg-red-200'
                                : 'text-red-700 hover:text-red-900'
                                }`}
                              onClick={(e) => {
                                e.stopPropagation();
                                navigate(getFormMetricUrl('rejected'));
                              }}
                              title="Click to view Rejected responses"
                            >
                              <span>{rejected.toLocaleString()} Rej</span>
                              <ArrowUpRight className="w-3 h-3 inline" />
                            </span>
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              </div>
            )}
          </div>
        )}

        {/* Tab Navigation */}
        {data && (
          <div id="analytics-tabs-section" className="bg-white rounded-xl border border-gray-200 shadow-sm overflow-hidden flex flex-col min-h-[550px]">
            <div className="flex border-b border-gray-200 bg-gray-50 overflow-x-auto">
              {selectedSingleFormId && (
                <>
                  <button
                    onClick={() => setActiveTab('form-dashboard')}
                    className={`flex-1 py-3 px-4 text-sm font-bold flex items-center justify-center transition-colors whitespace-nowrap ${activeTab === 'form-dashboard'
                      ? 'bg-white text-blue-700 border-b-2 border-blue-600 shadow-xs'
                      : 'text-gray-600 hover:bg-gray-100'
                      }`}
                  >
                    <BarChart3 className="w-4 h-4 mr-2 text-blue-600" />
                    <span>Form Dashboard</span>
                    {selectedSingleForm?.title && (
                      <span className="ml-1.5 px-2 py-0.5 rounded-full text-[11px] bg-blue-100 text-blue-800 font-extrabold max-w-[150px] truncate">
                        {selectedSingleForm.title}
                      </span>
                    )}
                  </button>
                  <button
                    onClick={() => setActiveTab('form-responses')}
                    className={`flex-1 py-3 px-4 text-sm font-bold flex items-center justify-center transition-colors whitespace-nowrap ${activeTab === 'form-responses'
                      ? 'bg-white text-emerald-700 border-b-2 border-emerald-600 shadow-xs'
                      : 'text-gray-600 hover:bg-gray-100'
                      }`}
                  >
                    <FileSpreadsheet className="w-4 h-4 mr-2 text-green-600" />
                    <span>Form Responses</span>
                  </button>
                </>
              )}
              {selectedFormIds.length > 1 && (
                <button
                  onClick={() => setActiveTab('combined-dashboard')}
                  className={`flex-1 py-3 px-4 text-sm font-bold flex items-center justify-center transition-colors whitespace-nowrap ${activeTab === 'combined-dashboard'
                    ? 'bg-white text-blue-700 border-b-2 border-blue-600 shadow-xs'
                    : 'text-gray-600 hover:bg-gray-100'
                    }`}
                >
                  <BarChart3 className="w-4 h-4 mr-2 text-blue-600" />
                  <span>Combined Dashboard</span>
                  <span className="ml-1.5 px-2 py-0.5 rounded-full text-[11px] bg-blue-100 text-blue-800 font-extrabold">
                    {selectedFormIds.length} Forms
                  </span>
                </button>
              )}
              <button
                onClick={() => setActiveTab('data')}
                className={`flex-1 py-3 px-4 text-sm font-semibold flex items-center justify-center transition-colors whitespace-nowrap ${activeTab === 'data' ? 'bg-white text-blue-700 border-b-2 border-blue-600' : 'text-gray-600 hover:bg-gray-100'}`}
              >
                <Layers className="w-4 h-4 mr-2" />
                Forms Data Grid ({filteredForms.length})
              </button>
              <button
                onClick={() => setActiveTab('tvs')}
                className={`flex-1 py-3 px-4 text-sm font-semibold flex items-center justify-center transition-colors whitespace-nowrap ${activeTab === 'tvs' ? 'bg-white text-blue-700 border-b-2 border-blue-600' : 'text-gray-600 hover:bg-gray-100'}`}
              >
                <Award className="w-4 h-4 mr-2" />
                TVS Quality & Defect Breakdown
              </button>
              <button
                onClick={() => setActiveTab('biw')}
                className={`flex-1 py-3 px-4 text-sm font-semibold flex items-center justify-center transition-colors whitespace-nowrap ${activeTab === 'biw' ? 'bg-white text-blue-700 border-b-2 border-blue-600' : 'text-gray-600 hover:bg-gray-100'}`}
              >
                <Search className="w-4 h-4 mr-2" />
                BIW Quality & Defect Breakdown
              </button>
              <button
                onClick={() => setActiveTab('overall')}
                className={`flex-1 py-3 px-4 text-sm font-semibold flex items-center justify-center transition-colors whitespace-nowrap ${activeTab === 'overall' ? 'bg-white text-blue-700 border-b-2 border-blue-600' : 'text-gray-600 hover:bg-gray-100'}`}
              >
                <List className="w-4 h-4 mr-2" />
                Overall Responses
              </button>
              <button
                onClick={() => setActiveTab('performance-table')}
                className={`flex-1 py-3 px-4 text-sm font-semibold flex items-center justify-center transition-colors whitespace-nowrap ${activeTab === 'performance-table' ? 'bg-white text-blue-700 border-b-2 border-blue-600 font-bold' : 'text-gray-600 hover:bg-gray-100'}`}
              >
                <Users className="w-4 h-4 mr-2" />
                Performance Table
              </button>
            </div>

            {/* Content Area */}
            <div className="flex-1 flex flex-col bg-white">

              {/* EMBEDDED FORM DASHBOARD */}
              {activeTab === 'form-dashboard' && selectedSingleFormId && (
                <div className="p-2 sm:p-4 bg-gray-50/50 min-h-[600px]">
                  <FormAnalyticsDashboard
                    key={`dash-${selectedSingleFormId}`}
                    formId={selectedSingleFormId}
                    embedded={true}
                    initialTab="dashboard"
                    externalDateRange={{
                      type: dateRange === 'all' ? 'all' : 'range',
                      startDate: startDate || '',
                      endDate: endDate || '',
                    }}
                    externalStatusSlice={selectedSlice}
                  />
                </div>
              )}

              {/* EMBEDDED FORM RESPONSES */}
              {activeTab === 'form-responses' && selectedSingleFormId && (
                <div className="p-2 sm:p-4 bg-gray-50/50 min-h-[600px]">
                  <FormAnalyticsDashboard
                    key={`resp-${selectedSingleFormId}`}
                    formId={selectedSingleFormId}
                    embedded={true}
                    initialTab="responses"
                    externalDateRange={{
                      type: dateRange === 'all' ? 'all' : 'range',
                      startDate: startDate || '',
                      endDate: endDate || '',
                    }}
                    externalStatusSlice={selectedSlice}
                  />
                </div>
              )}

              {/* COMBINED MULTI-FORM DASHBOARD */}
              {activeTab === 'combined-dashboard' && selectedFormIds.length > 1 && activeSummary && (
                <div className="min-h-[600px]">
                  <CombinedDashboard
                    summary={activeSummary}
                    forms={filteredForms.length > 0 ? filteredForms : filteredFormSummaryList}
                    dailyTrends={data.dailyTrends}
                    defectBreakdown={data.defectBreakdown}
                    inspectors={data.inspectors}
                    recentResponses={data.recentResponses || data.rawResponses}
                    rawResponses={data.rawResponses}
                    startDate={startDate}
                    endDate={endDate}
                    selectedFormIds={selectedFormIds}
                    onIsolateForm={(formId) => {
                      updateSelectedForms([formId]);
                      setActiveTab('form-dashboard');
                    }}
                  />
                </div>
              )}

              {/* DEDICATED PERFORMANCE TABLE TAB (kept mounted for instant 0ms tab switching) */}
              <div className={`p-4 bg-gray-50/50 min-h-[600px] space-y-6 ${activeTab === 'performance-table' ? 'block' : 'hidden'}`}>
                <PerformanceTable
                  startDate={startDate}
                  endDate={endDate}
                  formIds={selectedFormIds.length > 0 ? selectedFormIds : undefined}
                  formTitlesMap={formTitlesMap}
                  title={selectedFormIds.length > 1 ? `Combined Performance Table (${selectedFormIds.length} Forms)` : undefined}
                  selectedSlice={selectedSlice}
                  onClearSlice={() => handleSelectSlice('all')}
                  timestampMode={timestampMode}
                />
                {renderDailyReviewEntriesBox('tvs')}
              </div>

              {/* FORMS DATA GRID (Each form of this login shown with summary metrics) */}
              {activeTab === 'data' && (
                <div className="flex flex-col">
                  {/* Grid Toolbar */}
                  <div className="p-3 border-b border-gray-200 bg-gray-50 flex flex-wrap items-center justify-between gap-3">
                    <div className="flex items-center gap-3">
                      <div className="relative">
                        <Search className="w-4 h-4 text-gray-400 absolute left-3 top-1/2 -translate-y-1/2" />
                        <input
                          type="text"
                          value={searchForm}
                          onChange={(e) => setSearchForm(e.target.value)}
                          placeholder="Search forms in this login..."
                          className="pl-9 pr-3 py-1.5 text-xs bg-white border border-gray-300 rounded-lg focus:outline-none focus:ring-1 focus:ring-blue-500 w-64"
                        />
                      </div>
                      <span className="text-xs text-gray-500 font-medium">
                        Showing {filteredForms.length} of {data.formsSummary?.length || 0} Forms
                      </span>
                    </div>

                    {/* View Switcher: Cards vs Table vs Raw Log */}
                    <div className="flex items-center bg-gray-200 p-0.5 rounded-lg text-xs font-semibold">
                      <button
                        onClick={() => setDataViewMode('cards')}
                        className={`flex items-center px-2.5 py-1 rounded-md transition-all ${dataViewMode === 'cards' ? 'bg-white text-blue-600 shadow-sm' : 'text-gray-600 hover:text-gray-900'}`}
                        title="Card Grid View"
                      >
                        <LayoutGrid className="w-3.5 h-3.5 mr-1" />
                        Forms Cards
                      </button>
                      <button
                        onClick={() => setDataViewMode('table')}
                        className={`flex items-center px-2.5 py-1 rounded-md transition-all ${dataViewMode === 'table' ? 'bg-white text-blue-600 shadow-sm' : 'text-gray-600 hover:text-gray-900'}`}
                        title="Form Metrics Table"
                      >
                        <FileSpreadsheet className="w-3.5 h-3.5 mr-1" />
                        Forms Table
                      </button>
                      <button
                        onClick={() => setDataViewMode('raw')}
                        className={`flex items-center px-2.5 py-1 rounded-md transition-all ${dataViewMode === 'raw' ? 'bg-white text-blue-600 shadow-sm' : 'text-gray-600 hover:text-gray-900'}`}
                        title="Individual Response Records"
                      >
                        <List className="w-3.5 h-3.5 mr-1" />
                        Raw Responses ({data.rawResponses?.length || 0})
                      </button>
                    </div>
                  </div>

                  {/* 1. CARDS VIEW (Clean, unclipped responsive grid of each form) */}
                  {dataViewMode === 'cards' && (
                    <div className="p-4 md:p-6 bg-gray-50/50">
                      {filteredForms.length === 0 ? (
                        <div className="text-center py-16 text-gray-400">
                          <FileText className="w-12 h-12 mx-auto mb-2 text-gray-300" />
                          <p className="text-sm">No forms found matching your search</p>
                        </div>
                      ) : (
                        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-5">
                          {filteredForms.map((form) => {
                            const isCurrentSelected = selectedFormIds.includes(form.id) || selectedFormIds.includes(form._id);
                            const passRateColor =
                              form.acceptRate >= 95 ? 'text-green-600 bg-green-50 border-green-200' :
                                form.acceptRate >= 80 ? 'text-blue-600 bg-blue-50 border-blue-200' :
                                  form.acceptRate > 0 ? 'text-amber-600 bg-amber-50 border-amber-200' :
                                    'text-gray-500 bg-gray-50 border-gray-200';

                            const progressBg =
                              form.acceptRate >= 95 ? 'bg-green-500' :
                                form.acceptRate >= 80 ? 'bg-blue-500' :
                                  form.acceptRate > 0 ? 'bg-amber-500' :
                                    'bg-gray-300';

                            return (
                              <div
                                key={form.id || form._id}
                                className={`bg-white rounded-xl border p-4 sm:p-5 shadow-sm hover:shadow-md transition-all flex flex-col justify-between ${isCurrentSelected ? 'border-blue-500 ring-2 ring-blue-100' : 'border-gray-200 hover:border-gray-300'}`}
                              >
                                <div>
                                  {/* Form Header */}
                                  <div className="flex items-start justify-between gap-2 mb-3">
                                    <div className="flex items-center gap-2.5 min-w-0">
                                      <div className="p-2 bg-blue-50 text-blue-600 rounded-lg flex-shrink-0">
                                        <FileText className="w-5 h-5" />
                                      </div>
                                      <div className="min-w-0">
                                        <h4 className="font-bold text-gray-900 text-sm truncate" title={form.title}>
                                          {form.title}
                                        </h4>
                                        <p className="text-[11px] text-gray-400 flex items-center gap-1 mt-0.5">
                                          <Clock className="w-3 h-3" />
                                          {form.lastInspectionDate ? `Last: ${form.lastInspectionDate}` : 'No submissions yet'}
                                        </p>
                                      </div>
                                    </div>
                                    <span className="text-xs font-black px-2.5 py-1 rounded-full bg-gray-100 text-gray-700 whitespace-nowrap shadow-xs">
                                      {form.totalChecked} Checked
                                    </span>
                                  </div>

                                  {/* Pass Rate Progress */}
                                  <div className="mb-3 bg-gray-50 p-2.5 rounded-lg border border-gray-100">
                                    <div className="flex items-center justify-between text-xs mb-1.5">
                                      <span className="font-semibold text-gray-600">Pass / Accept Rate</span>
                                      <span className={`font-black px-1.5 py-0.5 rounded border text-[11px] ${passRateColor}`}>
                                        {form.acceptRate}%
                                      </span>
                                    </div>
                                    <div className="w-full bg-gray-200 rounded-full h-2 overflow-hidden">
                                      <div
                                        className={`h-full rounded-full transition-all duration-500 ${progressBg}`}
                                        style={{ width: `${form.acceptRate}%` }}
                                      />
                                    </div>
                                  </div>

                                  {/* Metrics Grid */}
                                  <div className="grid grid-cols-3 gap-2 text-center text-xs mb-3">
                                    <div className="bg-green-50/70 p-2 rounded-lg border border-green-100">
                                      <span className="text-[10px] text-green-700 block font-medium">Direct OK</span>
                                      <span className="font-black text-green-800 text-sm">{form.acceptCount}</span>
                                    </div>
                                    <div className="bg-red-50/70 p-2 rounded-lg border border-red-100">
                                      <span className="text-[10px] text-red-700 block font-medium">Defects</span>
                                      <span className="font-black text-red-800 text-sm">{form.defectCount}</span>
                                    </div>
                                    <div className="bg-blue-50/70 p-2 rounded-lg border border-blue-100">
                                      <span className="text-[10px] text-blue-700 block font-medium">Inspectors</span>
                                      <span className="font-black text-blue-800 text-sm">{form.totalInspectors}</span>
                                    </div>
                                  </div>

                                  {/* BIW Review Breakdown */}
                                  <div className="flex items-center justify-between text-[11px] text-gray-500 py-1.5 px-2.5 bg-gray-50 rounded-md">
                                    <span>BIW Review:</span>
                                    <span className="font-medium text-gray-700">
                                      <span className="text-green-600 font-bold">{form.biwAcceptCount}</span> Acc / <span className="text-red-600 font-bold">{form.biwDefectCount}</span> Def
                                    </span>
                                  </div>
                                </div>

                                {/* Form Action Buttons */}
                                <div className="pt-3 mt-3 border-t border-gray-100 flex items-center justify-between gap-2 text-xs">
                                  <button
                                    onClick={() => {
                                      updateSelectedForms([form.id || form._id]);
                                      setActiveTab('form-dashboard');
                                    }}
                                    className="flex-1 py-2 px-3 rounded-lg font-bold transition-all text-center shadow-sm bg-blue-600 hover:bg-blue-700 text-white shadow-blue-200 flex items-center justify-center gap-1.5"
                                    title="View Form Analytics Dashboard right here"
                                  >
                                    <BarChart3 className="w-3.5 h-3.5" />
                                    <span>Dashboard</span>
                                  </button>
                                  <button
                                    onClick={() => {
                                      updateSelectedForms([form.id || form._id]);
                                      setActiveTab('form-responses');
                                    }}
                                    className="px-2.5 py-2 rounded-lg border border-gray-200 bg-white text-gray-700 hover:text-emerald-600 hover:border-emerald-300 hover:bg-emerald-50/50 transition-all flex items-center gap-1 font-medium shadow-sm"
                                    title="View responses table right here"
                                  >
                                    <FileSpreadsheet className="w-3.5 h-3.5 text-green-600" />
                                    <span>Responses</span>
                                  </button>
                                  <button
                                    onClick={() => handleToggleForm(form.id || form._id)}
                                    className={`p-2 rounded-lg border transition-all shadow-sm ${isCurrentSelected ? 'border-blue-500 bg-blue-50 text-blue-700 font-bold' : 'border-gray-200 bg-white text-gray-600 hover:bg-gray-50'}`}
                                    title={isCurrentSelected ? "Filtered view active" : "Filter summary to this form"}
                                  >
                                    <Layers className="w-4 h-4" />
                                  </button>
                                  <button
                                    onClick={() => navigate(`/forms/${form.id || form._id}/preview`)}
                                    className="p-2 rounded-lg border border-gray-200 bg-white text-gray-600 hover:text-blue-600 hover:border-blue-300 hover:bg-blue-50/50 transition-all shadow-sm"
                                    title="Preview form questions"
                                  >
                                    <Eye className="w-4 h-4" />
                                  </button>
                                </div>
                              </div>
                            );
                          })}
                        </div>
                      )}
                    </div>
                  )}

                  {/* 2. TABLE VIEW (Dense summary row per form) */}
                  {dataViewMode === 'table' && (
                    <div className="overflow-x-auto max-h-[600px] overflow-y-auto">
                      <table className="w-full text-left text-xs border-collapse">
                        <thead className="bg-gray-100 sticky top-0 z-10">
                          <tr>
                            <th className="px-3 py-2 font-bold text-gray-700 border border-gray-300 bg-gray-200/60">Form Title</th>
                            <th className="px-3 py-2 font-bold text-gray-700 border border-gray-300 bg-gray-200/60 text-center w-24">Total Checked</th>
                            <th className="px-3 py-2 font-bold text-gray-700 border border-gray-300 bg-gray-200/60 text-center w-24">Pass Rate</th>
                            <th className="px-3 py-2 font-bold text-gray-700 border border-gray-300 bg-gray-200/60 text-center w-20">Direct OK</th>
                            <th className="px-3 py-2 font-bold text-gray-700 border border-gray-300 bg-gray-200/60 text-center w-20">Defects</th>
                            <th className="px-3 py-2 font-bold text-gray-700 border border-gray-300 bg-gray-200/60 text-center w-28">BIW (Acc / Def)</th>
                            <th className="px-3 py-2 font-bold text-gray-700 border border-gray-300 bg-gray-200/60 text-center w-24">Inspectors</th>
                            <th className="px-3 py-2 font-bold text-gray-700 border border-gray-300 bg-gray-200/60 text-center w-28">Last Activity</th>
                            <th className="px-3 py-2 font-bold text-gray-700 border border-gray-300 bg-gray-200/60 text-center w-36">Actions</th>
                          </tr>
                        </thead>
                        <tbody className="bg-white">
                          {filteredForms.map((form) => (
                            <tr key={form.id || form._id} className="hover:bg-blue-50/50 even:bg-gray-50/40 transition-colors">
                              <td className="px-3 py-2 border border-gray-300 font-semibold text-gray-900">
                                <div className="flex items-center gap-2">
                                  <FileText className="w-4 h-4 text-blue-600 flex-shrink-0" />
                                  <span className="truncate">{form.title}</span>
                                </div>
                              </td>
                              <td className="px-3 py-2 border border-gray-300 text-center font-bold text-gray-800">
                                {form.totalChecked}
                              </td>
                              <td className="px-3 py-2 border border-gray-300 text-center font-bold">
                                <span className={`inline-block px-1.5 py-0.5 rounded text-[11px] ${form.acceptRate >= 90 ? 'text-green-700 bg-green-100' : form.acceptRate >= 70 ? 'text-amber-700 bg-amber-100' : 'text-red-700 bg-red-100'}`}>
                                  {form.acceptRate}%
                                </span>
                              </td>
                              <td className="px-3 py-2 border border-gray-300 text-center text-green-700 font-semibold">
                                {form.acceptCount}
                              </td>
                              <td className="px-3 py-2 border border-gray-300 text-center text-red-700 font-semibold">
                                {form.defectCount}
                              </td>
                              <td className="px-3 py-2 border border-gray-300 text-center text-gray-700">
                                <span className="text-green-700 font-bold">{form.biwAcceptCount}</span> / <span className="text-red-700 font-bold">{form.biwDefectCount}</span>
                              </td>
                              <td className="px-3 py-2 border border-gray-300 text-center text-gray-700">
                                {form.totalInspectors}
                              </td>
                              <td className="px-3 py-2 border border-gray-300 text-center text-gray-500 whitespace-nowrap text-[11px]">
                                {form.lastInspectionDate || '-'}
                              </td>
                              <td className="px-3 py-2 border border-gray-300 text-center whitespace-nowrap">
                                <div className="flex items-center justify-center gap-1.5">
                                  <button
                                    onClick={() => navigate(`/forms/${form.id || form._id}/analytics?tab=dashboard`)}
                                    className="px-2.5 py-1 font-bold rounded text-[11px] bg-blue-600 hover:bg-blue-700 text-white flex items-center gap-1 shadow-2xs"
                                    title="Open Form Analytics Dashboard"
                                  >
                                    <BarChart3 className="w-3 h-3" />
                                    <span>Dashboard</span>
                                  </button>
                                  <button
                                    onClick={() => navigate(`/forms/${form.id || form._id}/analytics?tab=responses`)}
                                    className="p-1 hover:bg-gray-100 text-gray-600 rounded"
                                    title="Open Responses Table"
                                  >
                                    <FileSpreadsheet className="w-3.5 h-3.5 text-green-600" />
                                  </button>
                                  <button
                                    onClick={() => handleToggleForm(form.id || form._id)}
                                    className={`p-1 rounded text-[11px] border ${selectedFormIds.includes(form.id) || selectedFormIds.includes(form._id) ? 'border-blue-500 bg-blue-50 text-blue-700 font-bold' : 'border-gray-200 text-gray-500 hover:bg-gray-100'}`}
                                    title="Toggle filter"
                                  >
                                    <Layers className="w-3.5 h-3.5" />
                                  </button>
                                </div>
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}

                  {/* 3. RAW RESPONSES LOG VIEW */}
                  {dataViewMode === 'raw' && (
                    <div className="flex flex-col">
                      <div className="overflow-x-auto max-h-[600px] overflow-y-auto">
                        <table className="w-full text-left text-xs border-collapse">
                          <thead className="bg-gray-100 sticky top-0 z-10">
                            <tr>
                              <th className="px-3 py-1.5 font-bold text-gray-700 border border-gray-300 bg-gray-200/50 w-24">Date</th>
                              <th className="px-3 py-1.5 font-bold text-gray-700 border border-gray-300 bg-gray-200/50">Chassis / VIN</th>
                              <th className="px-3 py-1.5 font-bold text-gray-700 border border-gray-300 bg-gray-200/50">Inspector</th>
                              <th className="px-3 py-1.5 font-bold text-gray-700 border border-gray-300 bg-gray-200/50 w-28">Status</th>
                              <th className="px-3 py-1.5 font-bold text-gray-700 border border-gray-300 bg-gray-200/50 w-32">BIW Review</th>
                              <th className="px-3 py-1.5 font-bold text-gray-700 border border-gray-300 bg-gray-200/50">Defects Found</th>
                            </tr>
                          </thead>
                          <tbody className="bg-white">
                            {(data.rawResponses || []).slice((dataPage - 1) * dataItemsPerPage, dataPage * dataItemsPerPage).map((row) => (
                              <tr key={row.id} className="hover:bg-blue-50 even:bg-gray-50/50 transition-colors">
                                <td className="px-3 py-1.5 border border-gray-300 whitespace-nowrap text-gray-600">{row.date}</td>
                                <td className="px-3 py-1.5 border border-gray-300 font-medium text-gray-900">{row.chassisNumber}</td>
                                <td className="px-3 py-1.5 border border-gray-300 text-gray-800">{row.submittedBy}</td>
                                <td className="px-3 py-1.5 border border-gray-300">
                                  <span className={`inline-flex items-center px-1.5 py-0.5 rounded text-[10px] uppercase tracking-wider font-bold ${String(row.status || '').toLowerCase().includes('ok') || String(row.status || '').toLowerCase() === 'accepted' ? 'text-green-700 bg-green-100/50' : 'text-red-700 bg-red-100/50'}`}>
                                    {row.status}
                                  </span>
                                </td>
                                <td className="px-3 py-1.5 border border-gray-300">
                                  <span className={`inline-flex items-center px-1.5 py-0.5 rounded text-[10px] uppercase tracking-wider font-bold ${row.biwReviewStatus === 'Accepted' ? 'text-green-700 bg-green-100/50' : row.biwReviewStatus === 'Rejected' ? 'text-red-700 bg-red-100/50' : 'text-gray-600 bg-gray-100'}`}>
                                    {row.biwReviewStatus}
                                  </span>
                                </td>
                                <td className="px-3 py-1.5 border border-gray-300 text-red-600 text-xs">
                                  {row.defects && row.defects.length > 0 ? row.defects.join(', ') : <span className="text-gray-400 italic">None</span>}
                                </td>
                              </tr>
                            ))}
                            {(!data.rawResponses || data.rawResponses.length === 0) && (
                              <tr>
                                <td colSpan={6} className="px-4 py-8 text-center text-gray-500 border border-gray-300">No forms data found for this selection.</td>
                              </tr>
                            )}
                          </tbody>
                        </table>
                      </div>
                      {/* Pagination */}
                      {(data.rawResponses?.length || 0) > dataItemsPerPage && (
                        <div className="p-3 border-t border-gray-200 bg-white flex items-center justify-between">
                          <div className="text-xs text-gray-500">
                            Page {dataPage} of {Math.ceil((data.rawResponses?.length || 0) / dataItemsPerPage)}
                          </div>
                          <div className="flex items-center gap-2">
                            <button
                              onClick={() => setDataPage(p => Math.max(1, p - 1))}
                              disabled={dataPage === 1}
                              className="px-2 py-1 text-xs border border-gray-300 rounded hover:bg-gray-50 disabled:opacity-50"
                            >
                              Prev
                            </button>
                            <button
                              onClick={() => setDataPage(p => Math.min(Math.ceil((data.rawResponses?.length || 0) / dataItemsPerPage), p + 1))}
                              disabled={dataPage === Math.ceil((data.rawResponses?.length || 0) / dataItemsPerPage)}
                              className="px-2 py-1 text-xs border border-gray-300 rounded hover:bg-gray-50 disabled:opacity-50"
                            >
                              Next
                            </button>
                          </div>
                        </div>
                      )}
                    </div>
                  )}
                </div>
              )}

              {/* TVS QUALITY & DEFECT BREAKDOWN TAB */}
              {activeTab === 'tvs' && (
                <div className="p-6 space-y-6">
                  {/* Form-Related TVS Summary Banner */}
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-4">
                    <div className="bg-purple-50/60 border border-purple-200 rounded-xl p-4">
                      <p className="text-xs font-semibold text-purple-700 uppercase tracking-wider">Total TVS Reviewed</p>
                      <p className="text-2xl font-black text-purple-950 mt-1">{tvsOverallSummary.totalReviewed.toLocaleString()}</p>
                      <p className="text-[11px] text-purple-600 mt-0.5">Across {tvsFormItems.length} selected form{tvsFormItems.length > 1 ? 's' : ''}</p>
                    </div>

                    <div className="bg-emerald-50/60 border border-emerald-200 rounded-xl p-4">
                      <p className="text-xs font-semibold text-emerald-700 uppercase tracking-wider">TVS Accepted</p>
                      <p className="text-2xl font-black text-emerald-800 mt-1">{tvsOverallSummary.totalAccept.toLocaleString()}</p>
                      <p className="text-[11px] text-emerald-600 mt-0.5 font-bold">{tvsOverallSummary.rate}% Compliance</p>
                    </div>

                    <div className="bg-red-50/60 border border-red-200 rounded-xl p-4">
                      <p className="text-xs font-semibold text-red-700 uppercase tracking-wider">TVS Defects / Rework</p>
                      <p className="text-2xl font-black text-red-700 mt-1">{tvsOverallSummary.totalDefect.toLocaleString()}</p>
                      <p className="text-[11px] text-red-600 mt-0.5 font-bold">
                        {tvsOverallSummary.totalReviewed > 0
                          ? ((tvsOverallSummary.totalDefect / tvsOverallSummary.totalReviewed) * 100).toFixed(1) + '%'
                          : '0%'} defect rate
                      </p>
                    </div>

                    <div className="bg-indigo-50/60 border border-indigo-200 rounded-xl p-4">
                      <p className="text-xs font-semibold text-indigo-700 uppercase tracking-wider">Active TVS Inspectors</p>
                      <p className="text-2xl font-black text-indigo-900 mt-1">{tvsInspectors.length}</p>
                      <p className="text-[11px] text-indigo-600 mt-0.5">Assigned to selected forms</p>
                    </div>
                  </div>

                  {/* Main Grid: TVS Pie Chart (Left), Form-Wise Breakdown (Middle), Top Defect Types (Right) */}
                  <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">

                    {/* 1. TVS Quality & Review Distribution Donut / Pie Chart */}
                    <div className="bg-white rounded-xl p-5 border border-gray-200 shadow-xs flex flex-col">
                      <div className="flex items-center justify-between mb-4 pb-3 border-b border-gray-100">
                        <h4 className="font-bold text-gray-900 flex items-center gap-2">
                          <PieChartIcon className="w-5 h-5 text-purple-600" />
                          <span>TVS Quality Distribution</span>
                        </h4>
                        <span className="text-xs font-semibold text-emerald-700 bg-emerald-50 px-2.5 py-1 rounded-full border border-emerald-100">
                          {tvsOverallSummary.rate}% Pass
                        </span>
                      </div>

                      <div className="h-64 relative flex items-center justify-center my-auto">
                        <Doughnut data={tvsPieChartData} options={tvsPieOptions} plugins={[tvsCenterTextPlugin]} />
                      </div>

                      <div className="mt-4 pt-3 border-t border-gray-100 grid grid-cols-2 gap-2 text-xs">
                        <div className="bg-emerald-50/70 border border-emerald-100 rounded-lg p-2.5 text-center">
                          <span className="text-[11px] text-emerald-700 font-semibold block">Accepted</span>
                          <span className="text-base font-black text-emerald-900">{tvsOverallSummary.totalAccept.toLocaleString()}</span>
                          <span className="text-[10px] text-emerald-600 block mt-0.5 font-medium">{tvsOverallSummary.rate}%</span>
                        </div>
                        <div className="bg-red-50/70 border border-red-100 rounded-lg p-2.5 text-center">
                          <span className="text-[11px] text-red-700 font-semibold block">Defects / Rework</span>
                          <span className="text-base font-black text-red-900">{tvsOverallSummary.totalDefect.toLocaleString()}</span>
                          <span className="text-[10px] text-red-600 block mt-0.5 font-medium">
                            {tvsOverallSummary.totalReviewed > 0 ? (100 - tvsOverallSummary.rate).toFixed(1) : '0'}%
                          </span>
                        </div>
                      </div>
                    </div>

                    {/* 2. Form-Wise TVS Review Breakdown */}
                    <div className="bg-white rounded-xl p-5 border border-gray-200 shadow-xs flex flex-col">
                      <div className="flex items-center justify-between mb-4 pb-3 border-b border-gray-100">
                        <h4 className="font-bold text-gray-900 flex items-center gap-2">
                          <CheckCircle2 className="w-5 h-5 text-purple-600" />
                          <span>Form-Wise TVS Quality Breakdown</span>
                        </h4>
                        <span className="text-xs font-medium text-gray-500 bg-gray-100 px-2.5 py-1 rounded-full">
                          {tvsFormItems.length} Form{tvsFormItems.length > 1 ? 's' : ''}
                        </span>
                      </div>

                      <div className="space-y-3.5 max-h-[460px] overflow-y-auto pr-1">
                        {tvsFormItems.map((form) => {
                          const formTotal = (form.tvsReviewedCount || 0) || ((form.tvsAcceptCount || 0) + (form.tvsRejectCount || 0) + (form.tvsReworkCount || 0));
                          const defects = (form.tvsRejectCount || 0) + (form.tvsReworkCount || 0);
                          const passRate = formTotal > 0 ? Math.round(((form.tvsAcceptCount || 0) / formTotal) * 1000) / 10 : (form.totalChecked > 0 ? 100 : 0);
                          return (
                            <div key={form.id || form._id} className="p-4 rounded-xl border border-gray-200/90 hover:border-purple-300 bg-gray-50/40 hover:bg-white transition-all shadow-xs">
                              <div className="flex items-center justify-between gap-3 mb-2">
                                <div className="min-w-0">
                                  <h5 className="font-bold text-sm text-gray-900 truncate" title={form.title}>{form.title}</h5>
                                  <p className="text-xs text-gray-500 mt-0.5">
                                    {formTotal > 0 ? `${formTotal.toLocaleString()} units reviewed` : `${form.totalChecked.toLocaleString()} total inspected`}
                                  </p>
                                </div>
                                <div className="flex items-center gap-2 flex-shrink-0">
                                  <span className={`px-2 py-0.5 rounded-full text-xs font-black ${passRate >= 95 ? 'bg-green-100 text-green-800' :
                                    passRate >= 80 ? 'bg-blue-100 text-blue-800' :
                                      'bg-red-100 text-red-800'
                                    }`}>
                                    {passRate}% Rate
                                  </span>
                                  <button
                                    onClick={() => {
                                      const dq = dateRange === 'all' ? '&dateRange=all' : `${startDate ? `&startDate=${encodeURIComponent(startDate)}` : ''}${endDate ? `&endDate=${encodeURIComponent(endDate)}` : ''}`;
                                      navigate(`/forms/${form.id || form._id}/analytics?tab=responses&tvsStatus=reviewed${dq}`);
                                    }}
                                    className="p-1 hover:bg-gray-100 text-gray-500 hover:text-purple-600 rounded transition-colors"
                                    title="View TVS Reviewed responses"
                                  >
                                    <FileSpreadsheet className="w-4 h-4" />
                                  </button>
                                </div>
                              </div>

                              {/* Progress bar */}
                              <div className="w-full bg-gray-200 rounded-full h-2 overflow-hidden flex my-2">
                                <div className="bg-green-500 h-full transition-all duration-500" style={{ width: `${passRate}%` }} />
                                <div className="bg-red-500 h-full transition-all duration-500" style={{ width: `${100 - passRate}%` }} />
                              </div>

                              {/* Badges */}
                              <div className="flex items-center justify-between text-xs pt-1 text-gray-600">
                                <div className="flex items-center gap-3">
                                  <button
                                    type="button"
                                    onClick={() => {
                                      const dq = dateRange === 'all' ? '&dateRange=all' : `${startDate ? `&startDate=${encodeURIComponent(startDate)}` : ''}${endDate ? `&endDate=${encodeURIComponent(endDate)}` : ''}`;
                                      navigate(`/forms/${form.id || form._id}/analytics?tab=responses&tvsStatus=accepted${dq}`);
                                    }}
                                    className="font-semibold text-green-700 hover:text-green-900 hover:underline cursor-pointer"
                                    title="View TVS Accepted responses"
                                  >
                                    ✓ Accepted: <b className="font-black text-green-900">{form.tvsAcceptCount || 0}</b>
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => {
                                      const dq = dateRange === 'all' ? '&dateRange=all' : `${startDate ? `&startDate=${encodeURIComponent(startDate)}` : ''}${endDate ? `&endDate=${encodeURIComponent(endDate)}` : ''}`;
                                      navigate(`/forms/${form.id || form._id}/analytics?tab=responses&tvsStatus=rework${dq}`);
                                    }}
                                    className="font-semibold text-red-600 hover:text-red-900 hover:underline cursor-pointer"
                                    title="View TVS Defects / Rework responses"
                                  >
                                    ✕ Defects: <b className="font-black text-red-800">{defects}</b>
                                  </button>
                                </div>
                                <span className="text-[11px] text-gray-400 font-medium">
                                  {form.totalInspectors} inspector{form.totalInspectors !== 1 ? 's' : ''}
                                </span>
                              </div>
                            </div>
                          );
                        })}

                        {tvsFormItems.length === 0 && (
                          <div className="py-12 text-center text-gray-400 text-sm">
                            No forms found for the current selection.
                          </div>
                        )}
                      </div>
                    </div>

                    {/* 3. Top Defect Types & Flagged Defect Breakdown */}
                    <div className="bg-white rounded-xl p-5 border border-gray-200 shadow-xs flex flex-col">
                      <div className="flex items-center justify-between mb-4 pb-3 border-b border-gray-100 flex-wrap gap-2">
                        <h4 className="font-bold text-gray-900 flex items-center gap-2">
                          <AlertTriangle className="w-5 h-5 text-red-500" />
                          <span>Top Defect Types & Flagged Issues</span>
                        </h4>
                        <div className="flex items-center gap-2 flex-wrap">
                          <span className="text-xs font-bold text-amber-800 bg-amber-50 border border-amber-200 px-2.5 py-1 rounded-full flex items-center gap-1.5 shadow-2xs">
                            <Wrench className="w-3.5 h-3.5 text-amber-600 inline" />
                            <span>Total Rework: <strong className="text-amber-950 font-black">{totalTvsReworkCount.toLocaleString()}</strong></span>
                          </span>
                          <span className="text-xs font-semibold text-red-600 bg-red-50 border border-red-100 px-2.5 py-1 rounded-full">
                            {tvsDefectBreakdown.length} Categories
                          </span>
                        </div>
                      </div>

                      <div className="max-h-[460px] overflow-y-auto pr-1 space-y-2.5">
                        {tvsDefectBreakdown.length > 0 ? (
                          tvsDefectBreakdown.map((defect: any, idx: number) => {
                            const maxCount = tvsDefectBreakdown[0].count;
                            const percentage = Math.max(5, (defect.count / maxCount) * 100);
                            return (
                              <div key={idx} className="bg-white p-3 rounded-xl border border-gray-200 relative overflow-hidden shadow-xs hover:border-red-200 transition-colors">
                                <div
                                  className="absolute top-0 left-0 h-full bg-red-50/70 z-0 transition-all duration-700"
                                  style={{ width: `${percentage}%` }}
                                />
                                <div className="relative z-10 flex justify-between items-center gap-3">
                                  <span className="font-semibold text-gray-900 truncate text-xs sm:text-sm">{defect.name}</span>
                                  <div className="flex items-center gap-2 flex-shrink-0">
                                    <span className="text-[11px] text-gray-500 font-medium">#{idx + 1}</span>
                                    <span className="font-black text-red-700 bg-red-100/80 border border-red-200 px-2 py-0.5 rounded-md text-xs">
                                      {defect.count}
                                    </span>
                                  </div>
                                </div>
                              </div>
                            );
                          })
                        ) : (
                          <div className="py-20 flex flex-col items-center justify-center text-gray-400">
                            <CheckCircle2 className="w-12 h-12 mb-3 text-green-500 opacity-70" />
                            <p className="font-medium text-gray-600">Zero defects reported in TVS review for selected forms</p>
                            <p className="text-xs text-gray-400 mt-1">All inspection units meet quality standards</p>
                          </div>
                        )}
                      </div>
                    </div>

                  </div>

                  {/* 3. Inspector TVS Validation Overview */}
                  <div className="bg-white rounded-xl p-5 border border-gray-200 shadow-xs">
                    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 mb-4 pb-3 border-b border-gray-100">
                      <div>
                        <h4 className="font-bold text-gray-900 flex items-center gap-2">
                          <Award className="w-5 h-5 text-purple-600" />
                          <span>Inspector TVS Performance</span>
                        </h4>
                        <p className="text-xs text-gray-500 mt-0.5">Validation metrics for staff assigned to selected forms</p>
                      </div>
                      <div className="flex items-center gap-2.5 flex-wrap sm:flex-nowrap">
                        <div className="flex items-center bg-gray-100 p-0.5 rounded-lg text-xs font-semibold">
                          <button
                            onClick={() => setTvsInspectorViewMode('cards')}
                            className={`flex items-center px-2.5 py-1 rounded-md transition-all ${tvsInspectorViewMode === 'cards' ? 'bg-white text-purple-700 shadow-xs font-bold' : 'text-gray-600 hover:text-gray-900'}`}
                          >
                            <LayoutGrid className="w-3.5 h-3.5 mr-1" />
                            Cards
                          </button>
                          <button
                            onClick={() => setTvsInspectorViewMode('table')}
                            className={`flex items-center px-2.5 py-1 rounded-md transition-all ${tvsInspectorViewMode === 'table' ? 'bg-white text-purple-700 shadow-xs font-bold' : 'text-gray-600 hover:text-gray-900'}`}
                          >
                            <FileSpreadsheet className="w-3.5 h-3.5 mr-1" />
                            Table
                          </button>
                        </div>
                        <div className="relative w-full sm:w-56">
                          <Search className="w-3.5 h-3.5 text-gray-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
                          <input
                            type="text"
                            value={tvsInspectorSearch}
                            onChange={(e) => setTvsInspectorSearch(e.target.value)}
                            placeholder="Search inspector..."
                            className="w-full pl-8 pr-3 py-1.5 text-xs bg-gray-50 border border-gray-200 rounded-lg focus:outline-none focus:ring-1 focus:ring-purple-500 text-gray-800 placeholder-gray-400"
                          />
                        </div>
                      </div>
                    </div>

                    {tvsInspectorViewMode === 'cards' ? (
                      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3 max-h-[360px] overflow-y-auto pr-1">
                        {tvsInspectors.map((insp: any, idx: number) => (
                          <div key={idx} className="bg-gray-50/70 p-3 rounded-xl border border-gray-200 flex items-center justify-between hover:bg-white transition-colors shadow-xs">
                            <div className="min-w-0 pr-2 flex items-center gap-2">
                              <span className={`px-1.5 py-0.5 rounded text-[10px] font-black flex-shrink-0 ${idx === 0 ? "bg-amber-100 text-amber-800 border border-amber-300" :
                                idx === 1 ? "bg-slate-200 text-slate-700 border border-slate-300" :
                                  idx === 2 ? "bg-amber-50 text-amber-700 border border-amber-200" :
                                    "bg-gray-100 text-gray-500"
                                }`}>
                                #{idx + 1}
                              </span>
                              <div className="min-w-0">
                                <span className="font-semibold text-gray-800 truncate text-xs block">{insp.name}</span>
                                {insp.tenantName && (
                                  <span className="text-[10px] text-gray-400 truncate block mt-0.5">({insp.tenantName})</span>
                                )}
                              </div>
                            </div>
                            <div className="flex items-center gap-2 text-xs flex-shrink-0">
                              <div className="text-center px-1.5 py-0.5 rounded bg-green-50 border border-green-100">
                                <p className="text-[9px] text-green-700 uppercase font-black">Acc</p>
                                <p className="font-black text-green-800">{insp.tvsAcceptCount || 0}</p>
                              </div>
                              <div className="text-center px-1.5 py-0.5 rounded bg-red-50 border border-red-100">
                                <p className="text-[9px] text-red-700 uppercase font-black">Def</p>
                                <p className="font-black text-red-700">{insp.tvsDefectCount || 0}</p>
                              </div>
                              <div className="text-center pl-2 border-l border-gray-200">
                                <p className="text-[9px] text-gray-400 uppercase font-bold">Rate</p>
                                <p className="font-black text-gray-900">{insp.tvsAcceptRate}%</p>
                              </div>
                            </div>
                          </div>
                        ))}

                        {tvsInspectors.length === 0 && (
                          <div className="col-span-full py-8 text-center text-xs text-gray-400">
                            No inspectors found matching "{tvsInspectorSearch}"
                          </div>
                        )}
                      </div>
                    ) : (
                      <div className="overflow-x-auto max-h-[360px] overflow-y-auto p-0">
                        <table className="w-full text-left text-sm whitespace-nowrap">
                          <thead className="bg-gray-50 sticky top-0 z-10 border-b border-gray-200">
                            <tr>
                              <th className="px-6 py-3 font-semibold text-gray-700">Inspector</th>
                              <th className="px-6 py-3 font-semibold text-gray-700 text-center">Total Checked</th>
                              <th className="px-6 py-3 font-semibold text-gray-700 text-center">Pass / Fail</th>
                              <th className="px-6 py-3 font-semibold text-gray-700 text-center">Accept Rate</th>
                              <th className="px-6 py-3 font-semibold text-gray-700 text-center">Defect Rate</th>
                              <th className="px-6 py-3 font-semibold text-gray-700">Performance Status</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-gray-100">
                            {tvsInspectors.map((insp: any, idx: number) => (
                              <tr key={idx} className="hover:bg-blue-50/50 transition-colors group">
                                <td className="px-6 py-4 font-medium text-gray-900">
                                  {insp.name}
                                  {insp.tenantName && (
                                    <span className="ml-1.5 text-xs font-normal text-gray-500">
                                      ({insp.tenantName})
                                    </span>
                                  )}
                                </td>
                                <td className="px-6 py-4 text-center font-semibold">{insp.tvsReviewedCount || insp.totalChecked}</td>
                                <td className="px-6 py-4 text-center">
                                  <div className="flex items-center justify-center gap-2">
                                    <span className="text-green-600 font-medium">{insp.tvsAcceptCount || insp.acceptCount}</span>
                                    <span className="text-gray-300">/</span>
                                    <span className="text-red-600 font-medium">{insp.tvsDefectCount !== undefined ? insp.tvsDefectCount : insp.defectCount}</span>
                                  </div>
                                </td>
                                <td className="px-6 py-4 text-center font-bold text-green-600">{insp.tvsAcceptRate}%</td>
                                <td className="px-6 py-4 text-center font-bold text-red-500">{100 - insp.tvsAcceptRate}%</td>
                                <td className="px-6 py-4">
                                  <span className={`inline-flex items-center px-2.5 py-1 rounded-full text-xs font-bold border ${getTierColor(insp.tier)}`}>
                                    {renderArrow(insp.arrow)}
                                    <span className="ml-1.5">{insp.performanceStatus || (insp.tvsAcceptRate >= 90 ? 'Compliant' : 'Needs Review')}</span>
                                  </span>
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    )}
                  </div>
                </div>
              )}

              {/* BIW QUALITY TAB */}
              {activeTab === 'biw' && (
                <div className="p-6 space-y-6">
                  {/* Form-Related BIW Summary Banner */}
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-4">
                    <div className="bg-blue-50/60 border border-blue-200 rounded-xl p-4">
                      <p className="text-xs font-semibold text-blue-700 uppercase tracking-wider">Total BIW Reviewed</p>
                      <p className="text-2xl font-black text-blue-950 mt-1">{biwOverallSummary.totalReviewed.toLocaleString()}</p>
                      <p className="text-[11px] text-blue-600 mt-0.5">Across {biwFormItems.length} selected form{biwFormItems.length > 1 ? 's' : ''}</p>
                    </div>

                    <div className="bg-emerald-50/60 border border-emerald-200 rounded-xl p-4">
                      <p className="text-xs font-semibold text-emerald-700 uppercase tracking-wider">BIW Accepted</p>
                      <p className="text-2xl font-black text-emerald-800 mt-1">{biwOverallSummary.totalAccept.toLocaleString()}</p>
                      <p className="text-[11px] text-emerald-600 mt-0.5 font-bold">{biwOverallSummary.rate}% Compliance</p>
                    </div>

                    <div className="bg-red-50/60 border border-red-200 rounded-xl p-4">
                      <p className="text-xs font-semibold text-red-700 uppercase tracking-wider">BIW Defects / Rework</p>
                      <p className="text-2xl font-black text-red-700 mt-1">{biwOverallSummary.totalDefect.toLocaleString()}</p>
                      <p className="text-[11px] text-red-600 mt-0.5 font-bold">
                        {biwOverallSummary.totalReviewed > 0
                          ? ((biwOverallSummary.totalDefect / biwOverallSummary.totalReviewed) * 100).toFixed(1) + '%'
                          : '0%'} defect rate
                      </p>
                    </div>

                    <div className="bg-purple-50/60 border border-purple-200 rounded-xl p-4">
                      <p className="text-xs font-semibold text-purple-700 uppercase tracking-wider">Active BIW Inspectors</p>
                      <p className="text-2xl font-black text-purple-900 mt-1">{biwInspectors.length}</p>
                      <p className="text-[11px] text-purple-600 mt-0.5">Assigned to selected forms</p>
                    </div>
                  </div>

                  {/* Main Grid: BIW Pie Chart (Left), Form-Wise Breakdown (Middle), Top Defect Types (Right) */}
                  <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">

                    {/* 1. BIW Quality & Review Distribution Donut / Pie Chart */}
                    <div className="bg-white rounded-xl p-5 border border-gray-200 shadow-xs flex flex-col">
                      <div className="flex items-center justify-between mb-4 pb-3 border-b border-gray-100">
                        <h4 className="font-bold text-gray-900 flex items-center gap-2">
                          <PieChartIcon className="w-5 h-5 text-indigo-600" />
                          <span>BIW Quality Distribution</span>
                        </h4>
                        <span className="text-xs font-semibold text-emerald-700 bg-emerald-50 px-2.5 py-1 rounded-full border border-emerald-100">
                          {biwOverallSummary.rate}% Pass
                        </span>
                      </div>

                      <div className="h-64 relative flex items-center justify-center my-auto">
                        <Doughnut data={biwPieChartData} options={biwPieOptions} plugins={[biwCenterTextPlugin]} />
                      </div>

                      <div className="mt-4 pt-3 border-t border-gray-100 grid grid-cols-2 gap-2 text-xs">
                        <div className="bg-emerald-50/70 border border-emerald-100 rounded-lg p-2.5 text-center">
                          <span className="text-[11px] text-emerald-700 font-semibold block">Accepted</span>
                          <span className="text-base font-black text-emerald-900">{biwOverallSummary.totalAccept.toLocaleString()}</span>
                          <span className="text-[10px] text-emerald-600 block mt-0.5 font-medium">{biwOverallSummary.rate}%</span>
                        </div>
                        <div className="bg-red-50/70 border border-red-100 rounded-lg p-2.5 text-center">
                          <span className="text-[11px] text-red-700 font-semibold block">Defects / Rework</span>
                          <span className="text-base font-black text-red-900">{biwOverallSummary.totalDefect.toLocaleString()}</span>
                          <span className="text-[10px] text-red-600 block mt-0.5 font-medium">
                            {biwOverallSummary.totalReviewed > 0 ? (100 - biwOverallSummary.rate).toFixed(1) : '0'}%
                          </span>
                        </div>
                      </div>
                    </div>

                    {/* 2. Form-Wise BIW Review Breakdown */}
                    <div className="bg-white rounded-xl p-5 border border-gray-200 shadow-xs flex flex-col">
                      <div className="flex items-center justify-between mb-4 pb-3 border-b border-gray-100">
                        <h4 className="font-bold text-gray-900 flex items-center gap-2">
                          <CheckCircle2 className="w-5 h-5 text-blue-600" />
                          <span>Form-Wise BIW Quality Breakdown</span>
                        </h4>
                        <span className="text-xs font-medium text-gray-500 bg-gray-100 px-2.5 py-1 rounded-full">
                          {biwFormItems.length} Form{biwFormItems.length > 1 ? 's' : ''}
                        </span>
                      </div>

                      <div className="space-y-3.5 max-h-[460px] overflow-y-auto pr-1">
                        {biwFormItems.map((form) => {
                          const formTotal = (form.biwAcceptCount || 0) + (form.biwDefectCount || 0);
                          const passRate = formTotal > 0 ? Math.round((form.biwAcceptCount / formTotal) * 1000) / 10 : (form.totalChecked > 0 ? 100 : 0);
                          return (
                            <div key={form.id || form._id} className="p-4 rounded-xl border border-gray-200/90 hover:border-blue-300 bg-gray-50/40 hover:bg-white transition-all shadow-xs">
                              <div className="flex items-center justify-between gap-3 mb-2">
                                <div className="min-w-0">
                                  <h5 className="font-bold text-sm text-gray-900 truncate" title={form.title}>{form.title}</h5>
                                  <p className="text-xs text-gray-500 mt-0.5">
                                    {formTotal > 0 ? `${formTotal.toLocaleString()} units reviewed` : `${form.totalChecked.toLocaleString()} total inspected`}
                                  </p>
                                </div>
                                <div className="flex items-center gap-2 flex-shrink-0">
                                  <span className={`px-2 py-0.5 rounded-full text-xs font-black ${passRate >= 95 ? 'bg-green-100 text-green-800' :
                                    passRate >= 80 ? 'bg-blue-100 text-blue-800' :
                                      'bg-red-100 text-red-800'
                                    }`}>
                                    {passRate}% Rate
                                  </span>
                                  <button
                                    onClick={() => navigate(`/forms/${form.id || form._id}/analytics?tab=responses&biwStatus=accepted`)}
                                    className="p-1 hover:bg-gray-100 text-gray-500 hover:text-blue-600 rounded transition-colors"
                                    title="View BIW Reviewed responses"
                                  >
                                    <FileSpreadsheet className="w-4 h-4" />
                                  </button>
                                </div>
                              </div>

                              {/* Progress bar */}
                              <div className="w-full bg-gray-200 rounded-full h-2 overflow-hidden flex my-2">
                                <div className="bg-green-500 h-full transition-all duration-500" style={{ width: `${passRate}%` }} />
                                <div className="bg-red-500 h-full transition-all duration-500" style={{ width: `${100 - passRate}%` }} />
                              </div>

                              {/* Badges */}
                              <div className="flex items-center justify-between text-xs pt-1 text-gray-600">
                                <div className="flex items-center gap-3">
                                  <button
                                    type="button"
                                    onClick={() => navigate(`/forms/${form.id || form._id}/analytics?tab=responses&biwStatus=accepted`)}
                                    className="font-semibold text-green-700 hover:text-green-900 hover:underline cursor-pointer"
                                    title="View BIW Accepted responses"
                                  >
                                    ✓ Accepted: <b className="font-black text-green-900">{form.biwAcceptCount || 0}</b>
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => navigate(`/forms/${form.id || form._id}/analytics?tab=responses&biwStatus=rejected`)}
                                    className="font-semibold text-red-600 hover:text-red-900 hover:underline cursor-pointer"
                                    title="View BIW Defect / Rejected responses"
                                  >
                                    ✕ Defects: <b className="font-black text-red-800">{form.biwDefectCount || 0}</b>
                                  </button>
                                </div>
                                <span className="text-[11px] text-gray-400 font-medium">
                                  {form.totalInspectors} inspector{form.totalInspectors !== 1 ? 's' : ''}
                                </span>
                              </div>
                            </div>
                          );
                        })}

                        {biwFormItems.length === 0 && (
                          <div className="py-12 text-center text-gray-400 text-sm">
                            No forms found for the current selection.
                          </div>
                        )}
                      </div>
                    </div>

                    {/* 2. Top Defect Types & Flagged Defect Breakdown */}
                    <div className="bg-white rounded-xl p-5 border border-gray-200 shadow-xs flex flex-col">
                      <div className="flex items-center justify-between mb-4 pb-3 border-b border-gray-100 flex-wrap gap-2">
                        <h4 className="font-bold text-gray-900 flex items-center gap-2">
                          <AlertTriangle className="w-5 h-5 text-red-500" />
                          <span>Top Defect Types & Flagged Issues</span>
                        </h4>
                        <div className="flex items-center gap-2 flex-wrap">
                          <span className="text-xs font-bold text-amber-800 bg-amber-50 border border-amber-200 px-2.5 py-1 rounded-full flex items-center gap-1.5 shadow-2xs">
                            <Wrench className="w-3.5 h-3.5 text-amber-600 inline" />
                            <span>Total Rework: <strong className="text-amber-950 font-black">{totalBiwReworkCount.toLocaleString()}</strong></span>
                          </span>
                          <span className="text-xs font-semibold text-red-600 bg-red-50 border border-red-100 px-2.5 py-1 rounded-full">
                            {biwDefectBreakdown.length} Categories
                          </span>
                        </div>
                      </div>

                      <div className="max-h-[460px] overflow-y-auto pr-1 space-y-2.5">
                        {biwDefectBreakdown.length > 0 ? (
                          biwDefectBreakdown.map((defect: any, idx: number) => {
                            const maxCount = biwDefectBreakdown[0].count;
                            const percentage = Math.max(5, (defect.count / maxCount) * 100);
                            return (
                              <div key={idx} className="bg-white p-3 rounded-xl border border-gray-200 relative overflow-hidden shadow-xs hover:border-red-200 transition-colors">
                                <div
                                  className="absolute top-0 left-0 h-full bg-red-50/70 z-0 transition-all duration-700"
                                  style={{ width: `${percentage}%` }}
                                />
                                <div className="relative z-10 flex justify-between items-center gap-3">
                                  <span className="font-semibold text-gray-900 truncate text-xs sm:text-sm">{defect.name}</span>
                                  <div className="flex items-center gap-2 flex-shrink-0">
                                    <span className="text-[11px] text-gray-500 font-medium">#{idx + 1}</span>
                                    <span className="font-black text-red-700 bg-red-100/80 border border-red-200 px-2 py-0.5 rounded-md text-xs">
                                      {defect.count}
                                    </span>
                                  </div>
                                </div>
                              </div>
                            );
                          })
                        ) : (
                          <div className="py-20 flex flex-col items-center justify-center text-gray-400">
                            <CheckCircle2 className="w-12 h-12 mb-3 text-green-500 opacity-70" />
                            <p className="font-medium text-gray-600">Zero defects reported for selected forms</p>
                            <p className="text-xs text-gray-400 mt-1">All inspection units meet quality standards</p>
                          </div>
                        )}
                      </div>
                    </div>

                  </div>

                  {/* 3. Inspector BIW Validation Overview */}
                  <div className="bg-white rounded-xl p-5 border border-gray-200 shadow-xs">
                    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 mb-4 pb-3 border-b border-gray-100">
                      <div>
                        <h4 className="font-bold text-gray-900 flex items-center gap-2">
                          <Award className="w-5 h-5 text-blue-600" />
                          <span>Inspector BIW Performance</span>
                        </h4>
                        <p className="text-xs text-gray-500 mt-0.5">Validation metrics for staff assigned to selected forms</p>
                      </div>
                      <div className="relative w-full sm:w-64">
                        <Search className="w-3.5 h-3.5 text-gray-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
                        <input
                          type="text"
                          value={biwInspectorSearch}
                          onChange={(e) => setBiwInspectorSearch(e.target.value)}
                          placeholder="Search inspector..."
                          className="w-full pl-8 pr-3 py-1.5 text-xs bg-gray-50 border border-gray-200 rounded-lg focus:outline-none focus:ring-1 focus:ring-blue-500 text-gray-800 placeholder-gray-400"
                        />
                      </div>
                    </div>

                    <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3 max-h-[360px] overflow-y-auto pr-1">
                      {biwInspectors.map((insp, idx) => (
                        <div key={idx} className="bg-gray-50/70 p-3 rounded-xl border border-gray-200 flex items-center justify-between hover:bg-white transition-colors shadow-xs">
                          <div className="min-w-0 pr-2 flex items-center gap-2">
                            <span className={`px-1.5 py-0.5 rounded text-[10px] font-black flex-shrink-0 ${idx === 0 ? "bg-amber-100 text-amber-800 border border-amber-300" :
                              idx === 1 ? "bg-slate-200 text-slate-700 border border-slate-300" :
                                idx === 2 ? "bg-amber-50 text-amber-700 border border-amber-200" :
                                  "bg-gray-100 text-gray-500"
                              }`}>
                              #{idx + 1}
                            </span>
                            <span className="font-semibold text-gray-800 truncate text-xs block max-w-[120px] sm:max-w-[140px]">{insp.name}</span>
                          </div>
                          <div className="flex items-center gap-2.5 text-xs">
                            <div className="text-center px-1.5 py-0.5 rounded bg-green-50 border border-green-100">
                              <p className="text-[9px] text-green-700 uppercase font-black">Acc</p>
                              <p className="font-black text-green-800">{insp.biwAcceptCount}</p>
                            </div>
                            <div className="text-center px-1.5 py-0.5 rounded bg-red-50 border border-red-100">
                              <p className="text-[9px] text-red-700 uppercase font-black">Def</p>
                              <p className="font-black text-red-700">{insp.biwDefectCount}</p>
                            </div>
                            <div className="text-center pl-2 border-l border-gray-200">
                              <p className="text-[9px] text-gray-400 uppercase font-bold">Rate</p>
                              <p className="font-black text-gray-900">{insp.biwAcceptRate}%</p>
                            </div>
                          </div>
                        </div>
                      ))}

                      {biwInspectors.length === 0 && (
                        <div className="col-span-full py-8 text-center text-xs text-gray-400">
                          No inspectors found matching "{biwInspectorSearch}"
                        </div>
                      )}
                    </div>
                  </div>
                </div>
              )}

              {/* OVERALL RESPONSES TABLE */}
              {activeTab === 'overall' && (
                <div className="min-h-[550px]">
                  <OverallResponsesTable
                    rawResponses={data.rawResponses}
                    formOptions={allAvailableForms}
                    initialFormFilter={selectedFormIds.length === 1 ? selectedFormIds[0] : 'all'}
                    initialDispatchFilter={overallDispatchFilter}
                    initialBiwFilter={overallBiwFilter}
                    initialStatusFilter={overallStatusFilter}
                    selectedFormIds={selectedFormIds}
                  />
                </div>
              )}
            </div>
          </div>
        )}

      </div>

      {/* Mail Combined Excel Report Modal */}
      <ShareAnalyticsModal
        isOpen={showMailModal}
        onClose={() => setShowMailModal(false)}
        formId={selectedFormIds[0] || data?.formsSummary?.[0]?.id || allAvailableForms?.[0]?.id || ''}
        formIds={selectedFormIds}
        availableForms={allAvailableForms.length > 0 ? allAvailableForms : (data?.formsSummary || [])}
        initialTimeRange={
          dateRange === '1d' ? 'today' :
          dateRange === 'yesterday' ? 'yesterday' :
          dateRange === '7d' ? 'last7' :
          dateRange === '30d' ? 'last30' :
          dateRange === 'custom' && customStartDate && customStartDate === customEndDate ? 'single_day' :
          dateRange === 'custom' ? 'custom' : 'all'
        }
        initialStartDate={customStartDate}
        initialEndDate={customEndDate}
        formTitle={combinedReportTitle}
        analyticsData={activeSummary || data?.summary}
        onFilterChange={(fids, timeRange, startD, endD) => {
          setSelectedFormIds(fids);
          if (timeRange === 'today') setDateRange('1d');
          else if (timeRange === 'yesterday') setDateRange('yesterday');
          else if (timeRange === 'last7') setDateRange('7d');
          else if (timeRange === 'last30') setDateRange('30d');
          else if (timeRange === 'all') setDateRange('all');
          else if (timeRange === 'single_day') {
            const d = startD || endD;
            if (d) { setCustomStartDate(d); setCustomEndDate(d); }
            setDateRange('custom');
          }
          else if (timeRange === 'custom') {
            if (startD) setCustomStartDate(startD);
            if (endD) setCustomEndDate(endD);
            setDateRange('custom');
          }
        }}
        customExcelGenerator={generateCombinedExcelBase64}
        reportTemplates={[
          {
            id: 'daily_report',
            label: 'Daily Report (.xlsx)',
            description: 'Summary sheet + per-form shift & defect breakdown tabs.',
            generate: generateCombinedExcelBase64
          },
          {
            id: 'defect_tracker',
            label: 'Defect Tracker (.xlsx)',
            description: 'TVS Hosur Defect Tracker: Day 1–31 defect matrix, totals, and Top 10 defects per form.',
            generate: generateDefectTrackerBase64
          },
          {
            id: 'defect_track_ppt',
            label: 'Defect Track (.pptx)',
            description: 'TVS PowerPoint deck: Location cover + 2 slides per form (Defect Tracking & Efficiency Tracker).',
            generate: generateDefectTrackPptBase64
          },
          {
            id: 'attendance_report',
            label: 'Attendance (.xlsx)',
            description: 'Attendance summary with Vendor Name, Shift Allotment, Present/Absent, Hours, OT Hrs (8h=1d), and Performance Score.',
            generate: generateAttendanceReportBase64
          },
          {
            id: 'performance_cycle',
            label: 'Performance & Day-Wise (.xlsx)',
            description: '24th prev month to 24th this month: Performance Table + Day-Wise BIW & TVS Contribution.',
            generate: generatePerformanceCycleExcelBase64
          }
        ]}
      />
    </div>
  );
};
