import React, {
  useState,
  useMemo,
  useRef,
  useEffect,
  useCallback,
  ChangeEvent,
} from "react";
import { useNavigate } from "react-router-dom";
import {
  FileText,
  Eye,
  EyeOff,
  Users,
  Calendar,
  Layers,
  ChevronRight,
  Trash2,
  Edit2,
  PlusCircle,
  Plus,
  GitBranch,
  Sparkles,
  Search,
  Copy,
  BarChart3,
  List,
  MoreVertical,
  Link2,
  Share2,
  Check,
  Upload,
  Download,
  MapPin,
  X,
  Save,
  ChevronDown,
  Folder,
  Layout,
  Split,
  History,
  LogIn,
  AlertCircle,
  SlidersHorizontal,
  Pin,
  RotateCcw,
  RefreshCw,
  Unlink,
} from "lucide-react";
import ImportHistoryModal from "../history/ImportHistoryModal";
import { QualitySummaryModal } from "./QualitySummaryModal";
import { useForms, useMutation } from "../../hooks/useApi";
import { apiClient } from "../../api/client";
import { useNotification } from "../../context/NotificationContext";
import {
  downloadFormImportTemplate,
  downloadNestedFormImportTemplate,
  parseFormWorkbook,
} from "../../utils/exportUtils";
import AnswerTemplateImport from "../AnswerTemplateImport";
import type { Question as FormQuestion } from "../../types";
import { Mail, MessageCircle, MessageSquare } from "lucide-react";
import EmailInviteModal from "../EmailInviteModal";
import WhatsAppInviteModal from "../WhatsAppInviteModal";
import SMSInviteModal from "../SMSInviteModal";
import ShareAnalyticsModal from "./ShareAnalyticsModal";
import AutoSendModal from "../forms/AutoSendModal";
import { io } from "socket.io-client";

import { useAuth } from "../../context/AuthContext";

// Add this interface for the dropdown options
interface TemplateOption {
  id: "flat" | "nested" | "linking" | "bulk-response";
  label: string;
  description: string;
}

interface FormItem {
  _id: string;
  id?: string;
  title: string;
  tenantId?: string;
  chassisTenantAssignments?: any[];
  description?: string;
  isVisible?: boolean;
  isHidden?: boolean;
  locationEnabled?: boolean;
  isActive?: boolean;
  viewType?: "section-wise" | "question-wise";
  sections?: any[];
  questions?: any[];
  createdAt?: string;
  updatedAt?: string;
  latestResponseAt?: string;
  lastActivityAt?: string;
  createdBy?: any;
  responseCount?: number;
  parentFormId?: string | null;
  childForms?: Array<{
    formId: string;
    formTitle?: string;
    order?: number;
  }>;
}

interface ResponseData {
  responses: any[];
}

export default function FormsAnalytics() {
  const navigate = useNavigate();
  const { user } = useAuth();

  // --- Pinned Forms State & Persistence ---
  const [pinnedFormIds, setPinnedFormIds] = useState<string[]>(() => {
    try {
      const userKey = user?.id || user?._id || user?.email || 'default';
      const saved = localStorage.getItem(`pinned_forms_${userKey}`);
      return saved ? JSON.parse(saved) : [];
    } catch (_) {
      return [];
    }
  });

  useEffect(() => {
    if (!user) return;
    try {
      const userKey = user?.id || user?._id || user?.email || 'default';
      const saved = localStorage.getItem(`pinned_forms_${userKey}`);
      if (saved) {
        setPinnedFormIds(JSON.parse(saved));
      }
    } catch (_) { }
  }, [user?.id, user?._id, user?.email]);

  const togglePinForm = useCallback((id: string) => {
    if (!id) return;
    setPinnedFormIds((prev) => {
      const strId = String(id);
      const isPinned = prev.includes(strId);
      const next = isPinned
        ? prev.filter((item) => item !== strId)
        : [strId, ...prev]; // Newly pinned goes to the top
      try {
        const userKey = user?.id || user?._id || user?.email || 'default';
        localStorage.setItem(`pinned_forms_${userKey}`, JSON.stringify(next));
      } catch (_) { }
      return next;
    });
  }, [user]);

  // --- Permission Helpers ---
  const userPermissions = user?.permissions || [];
  const userRole = user?.role;

  const isAdminOrTenantAdmin =
    userRole === 'admin' ||
    userRole === 'superadmin' ||
    userRole === 'tenant_admin';

  // Check if user has a specific permission
  const hasPermission = (permissionId: string): boolean => {
    if (isAdminOrTenantAdmin) {
      return true;
    }
    return userPermissions.includes(permissionId);
  };

  // Check if user has any of the given permissions
  const hasAnyPermission = (permissionIds: string[]): boolean => {
    if (isAdminOrTenantAdmin) {
      return true;
    }
    return permissionIds.some(id => userPermissions.includes(id));
  };

  // Check if user has analytics form permission for a specific form
  const hasFormAnalyticsPermission = (formIdOrObj: string | FormItem, subType: string = 'response'): boolean => {
    if (isAdminOrTenantAdmin) {
      return true;
    }

    const idsToCheck: string[] = [];
    if (typeof formIdOrObj === 'string') {
      if (formIdOrObj) idsToCheck.push(formIdOrObj);
    } else if (formIdOrObj) {
      if (formIdOrObj._id) idsToCheck.push(formIdOrObj._id);
      if (formIdOrObj.id) idsToCheck.push(formIdOrObj.id);
    }

    // SPECIAL RULE: Preview is AVAILABLE BY DEFAULT for all users!
    if (subType === 'preview') {
      for (const fId of idsToCheck) {
        if (
          userPermissions.includes(`analytics:form:${fId}:no_preview`) ||
          userPermissions.includes(`analytics:form:${fId}:deny_preview`)
        ) {
          return false;
        }
      }
      return true; // Default available for all users!
    }

    if (subType === 'edit' && (
      userPermissions.includes('analytics:editForms') ||
      userPermissions.includes('analytics:manageForms') ||
      userPermissions.includes('analytics:manage') ||
      userPermissions.includes('analytics:edit') ||
      userPermissions.includes('analytics:*')
    )) {
      return true;
    }

    if (subType === 'duplicate' && (
      userPermissions.includes('analytics:duplicateForms') ||
      userPermissions.includes('analytics:manageForms') ||
      userPermissions.includes('analytics:manage') ||
      userPermissions.includes('analytics:duplicate') ||
      userPermissions.includes('analytics:*')
    )) {
      return true;
    }

    if (subType === 'delete' && (
      userPermissions.includes('analytics:deleteForms') ||
      userPermissions.includes('analytics:manageForms') ||
      userPermissions.includes('analytics:manage') ||
      userPermissions.includes('analytics:delete') ||
      userPermissions.includes('analytics:*')
    )) {
      return true;
    }

    if (userPermissions.includes('analytics:view') || userPermissions.includes('analytics:*')) {
      if (subType === 'edit' || subType === 'delete' || subType === 'duplicate') {
        if (userPermissions.includes('analytics:manage') || userPermissions.includes('analytics:manageForms') || userPermissions.includes('analytics:*')) {
          return true;
        }
      } else {
        return true;
      }
    }

    for (const fId of idsToCheck) {
      if (
        userPermissions.includes(`analytics:form:${fId}:${subType}`) ||
        (userPermissions.includes(`analytics:form:${fId}`) && subType !== 'delete')
      ) {
        return true;
      }
    }

    return false;
  };

  // Check if user can view a specific form
  const canViewForm = (formItem: FormItem | string): boolean => {
    if (!formItem) return false;
    if (isAdminOrTenantAdmin) {
      return true;
    }

    if (userPermissions.includes('analytics:view') || userPermissions.includes('analytics:*')) {
      return true;
    }

    const idsToCheck: string[] = [];
    if (typeof formItem === 'string') {
      idsToCheck.push(formItem);
    } else {
      if (formItem._id) idsToCheck.push(formItem._id);
      if (formItem.id) idsToCheck.push(formItem.id);
    }

    for (const fId of idsToCheck) {
      if (
        userPermissions.includes(`analytics:form:${fId}:no_preview`) ||
        userPermissions.includes(`analytics:form:${fId}:deny_preview`)
      ) {
        const subTypes = ['response', 'dashboard', 'overall', 'questions', 'sections', 'edit', 'duplicate', 'delete', 'uploads'];
        if (userPermissions.includes(`analytics:form:${fId}`)) return true;
        for (const subType of subTypes) {
          if (userPermissions.includes(`analytics:form:${fId}:${subType}`)) {
            return true;
          }
        }
        return false;
      }
    }

    // Default: all forms can be viewed/previewed by all users
    return true;
  };

  // Check if user has specific analytics global permissions
  const canDownloadTemplate = hasPermission('analytics:downloadTemplate');
  const canImportExcel = hasPermission('analytics:importExcel');
  const canCreateServiceForm = hasPermission('analytics:createService');
  const canGlobalManageForms = hasPermission('analytics:manageForms') || hasPermission('analytics:manage');
  const canGlobalEditForms = hasPermission('analytics:editForms') || hasPermission('analytics:edit') || canGlobalManageForms;
  const canGlobalDuplicateForms = hasPermission('analytics:duplicateForms') || hasPermission('analytics:duplicate') || canGlobalManageForms;
  const canGlobalDeleteForms = hasPermission('analytics:deleteForms') || hasPermission('analytics:delete') || canGlobalManageForms;
  const canViewDashboard = hasPermission('dashboard:view');
  const canViewOverall = hasPermission('Overall:view');

  // Role-based checks
  const isInspector = user?.role === "inspector";
  const canManage =
    (user?.role === "admin" ||
      user?.role === "superadmin" ||
      user?.role === "subadmin" ||
      canGlobalManageForms) &&
    !isInspector;

  const canBulkSelectResponses =
    user?.role === "superadmin" ||
    (user?.role === "admin" && user?.granularPermissions?.canBulkSelectResponses === true);

  // Check if user can edit/delete forms (admin or superadmin or granted global permissions)
  const canEdit = user?.role === "admin" || user?.role === "superadmin" || canGlobalEditForms;
  const canDelete = user?.role === "admin" || user?.role === "superadmin" || canGlobalDeleteForms;
  const canDuplicate = canEdit || canGlobalDuplicateForms;

  const { showSuccess, showError, showConfirm } = useNotification();
  const [searchTerm, setSearchTerm] = useState("");
  const [openMenuId, setOpenMenuId] = useState<string | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [isImporting, setIsImporting] = useState(false);
  const [isAnswerTemplateOpen, setIsAnswerTemplateOpen] = useState(false);
  const [isHistoryModalOpen, setIsHistoryModalOpen] = useState(false);
  const [isQualitySummaryOpen, setIsQualitySummaryOpen] = useState(false);
  const [previewFormData, setPreviewFormData] = useState<FormQuestion | null>(
    null,
  );
  const [isPreviewOpen, setIsPreviewOpen] = useState(false);
  const [isSavingForm, setIsSavingForm] = useState(false);
  // Add these states for template dropdown
  const [isTemplateDropdownOpen, setIsTemplateDropdownOpen] = useState(false);
  const [isMobileActionsOpen, setIsMobileActionsOpen] = useState(false);
  const [isMobileTemplatesOpen, setIsMobileTemplatesOpen] = useState(false);
  const [selectedTemplate, setSelectedTemplate] =
    useState<TemplateOption | null>(null);

  const [actualResponseCounts, setActualResponseCounts] = useState<Record<string, number>>({});
  const [expandedChildFormIds, setExpandedChildFormIds] = useState<Record<string, boolean>>({});
  const [deletingFormId, setDeletingFormId] = useState<string | null>(null);
  const [deleteModalState, setDeleteModalState] = useState<{
    isOpen: boolean;
    formId: string;
    formTitle: string;
    inputName: string;
    isOwner: boolean;
    ownerOrgName?: string;
  }>({
    isOpen: false,
    formId: "",
    formTitle: "",
    inputName: "",
    isOwner: true,
    ownerOrgName: "",
  });

  const [recycleBinOpen, setRecycleBinOpen] = useState(false);
  const [recycleBinForms, setRecycleBinForms] = useState<any[]>([]);
  const [recycleBinLoading, setRecycleBinLoading] = useState(false);
  const [recycleBinActionId, setRecycleBinActionId] = useState<string | null>(null);

  const fetchRecycleBin = useCallback(async () => {
    try {
      setRecycleBinLoading(true);
      const res: any = await apiClient.getRecycleBinForms();
      setRecycleBinForms(Array.isArray(res?.data) ? res.data : []);
    } catch (err) {
      console.error("Failed to fetch recycle bin:", err);
    } finally {
      setRecycleBinLoading(false);
    }
  }, []);

  useEffect(() => {
    fetchRecycleBin();
  }, [fetchRecycleBin]);

  // Add Follow-up Form Modal state
  const [addFollowUpModalOpen, setAddFollowUpModalOpen] = useState(false);
  const [targetParentForm, setTargetParentForm] = useState<any>(null);
  const [followUpTitle, setFollowUpTitle] = useState("");
  const [followUpDescription, setFollowUpDescription] = useState("");
  const [followUpSource, setFollowUpSource] = useState<"parent" | "empty">("parent");
  const [isCreatingFollowUp, setIsCreatingFollowUp] = useState(false);
  const [activeFollowUpTab, setActiveFollowUpTab] = useState<"create" | "link">("create");
  const [selectedExistingFormId, setSelectedExistingFormId] = useState("");
  const [targetChildrenCount, setTargetChildrenCount] = useState(0);
  const [followUpSequenceNumber, setFollowUpSequenceNumber] = useState(1);
  const [selectedPresetFormat, setSelectedPresetFormat] = useState<"standard" | "xFormat" | "ordinal" | "child" | "custom">("standard");
  const [allCrossTenantForms, setAllCrossTenantForms] = useState<any[]>([]);
  const [tenantsList, setTenantsList] = useState<any[]>([]);

  // Preload tenants minimal list for resolving assigned tenant names and badges
  useEffect(() => {
    let mounted = true;
    apiClient.getTenantsMinimal()
      .then((res: any) => {
        if (mounted) {
          const list = res?.tenants || res?.data?.tenants || [];
          setTenantsList(list);
        }
      })
      .catch((err) => {
        console.warn("Could not load tenants for labels:", err);
      });
    return () => { mounted = false; };
  }, []);

  const tenantMap = useMemo(() => {
    const map = new Map<string, string>();
    (tenantsList || []).forEach((t: any) => {
      const id = String(t._id || t.id);
      const name = t.companyName || t.name;
      if (id && name) map.set(id, name);
    });
    return map;
  }, [tenantsList]);

  const getAssignedTenantNames = useCallback((formItem: any): string[] => {
    if (!formItem) return [];
    const names = new Set<string>();

    // 1. From sharedWithTenants
    if (Array.isArray(formItem.sharedWithTenants)) {
      formItem.sharedWithTenants.forEach((t: any) => {
        const tId = String(typeof t === "object" && t ? (t._id || t.id) : t);
        const name = tenantMap.get(tId) || (typeof t === "object" && t ? (t.companyName || t.name) : null);
        if (name) names.add(name);
      });
    }

    // 2. From chassisTenantAssignments
    if (Array.isArray(formItem.chassisTenantAssignments)) {
      formItem.chassisTenantAssignments.forEach((a: any) => {
        if (Array.isArray(a.assignedTenants)) {
          a.assignedTenants.forEach((tId: any) => {
            const strId = String(typeof tId === "object" && tId ? (tId._id || tId.id) : tId);
            const name = tenantMap.get(strId) || (typeof tId === "object" && tId ? (tId.companyName || tId.name) : null);
            if (name) names.add(name);
          });
        }
      });
    }

    return Array.from(names);
  }, [tenantMap]);

  // Preload cross-tenant forms so admins in any tenant can link forms across all tenants
  useEffect(() => {
    let mounted = true;
    apiClient.getForms({ allTenants: true, limit: 1000 })
      .then((res: any) => {
        if (mounted && res?.forms && Array.isArray(res.forms)) {
          setAllCrossTenantForms(res.forms);
        }
      })
      .catch((err) => {
        console.warn("Could not preload cross-tenant forms:", err);
      });
    return () => { mounted = false; };
  }, []);

  const getBaseFormTitle = (title: string) => {
    return (title || "")
      .replace(/(\s*-\s*Follow\s*up\s*(?:x\d+|\d+))+$/i, "")
      .replace(/(\s*-\s*\d+(?:st|nd|rd|th)\s*Follow-?up)+$/i, "")
      .replace(/(\s*-\s*Child\s*Follow\s*up\s*\d+)+$/i, "")
      .trim();
  };

  const getOrdinal = (n: number) => {
    const s = ["th", "st", "nd", "rd"];
    const v = n % 100;
    return n + (s[(v - 20) % 10] || s[v] || s[0]);
  };

  const getPresetTitle = (
    presetType: "standard" | "xFormat" | "ordinal" | "child",
    seq: number,
    baseName?: string
  ) => {
    const base = baseName || getBaseFormTitle(targetParentForm?.title || "Form");
    switch (presetType) {
      case "standard":
        return `${base} - Follow up ${seq}`;
      case "xFormat":
        return `${base} - Follow up x${seq}`;
      case "ordinal":
        return `${base} - ${getOrdinal(seq)} Follow-up`;
      case "child":
        return `${base} - Child Follow-up ${seq}`;
      default:
        return `${base} - Follow up ${seq}`;
    }
  };

  const handleApplyPreset = (presetType: "standard" | "xFormat" | "ordinal" | "child", seq?: number) => {
    const num = seq !== undefined ? seq : followUpSequenceNumber;
    setSelectedPresetFormat(presetType);
    const newTitle = getPresetTitle(presetType, num);
    setFollowUpTitle(newTitle);
  };

  const handleSequenceChange = (newSeq: number) => {
    if (newSeq < 1) return;
    setFollowUpSequenceNumber(newSeq);
    if (selectedPresetFormat !== "custom") {
      setFollowUpTitle(getPresetTitle(selectedPresetFormat, newSeq));
    }
  };

  const handleOpenAddFollowUpModal = async (parentForm: any, existingChildren: any[] = []) => {
    setTargetParentForm(parentForm);
    const count = Math.max(existingChildren?.length || 0, parentForm?.childForms?.length || 0);
    setTargetChildrenCount(count);
    const nextNum = count + 1;
    const base = getBaseFormTitle(parentForm.title || "Form");

    setFollowUpSequenceNumber(nextNum);
    setSelectedPresetFormat("standard");
    setFollowUpTitle(`${base} - Follow up ${nextNum}`);
    setFollowUpDescription(`Follow-up form for ${parentForm.title || base}`);
    setFollowUpSource("parent");
    setActiveFollowUpTab("create");
    setSelectedExistingFormId("");
    setAddFollowUpModalOpen(true);

    // Refresh cross-tenant forms to include newly created forms from Saify, LMPL, etc.
    apiClient.getForms({ allTenants: true, limit: 1000, forceNetwork: true })
      .then((res: any) => {
        if (res?.forms && Array.isArray(res.forms)) {
          setAllCrossTenantForms(res.forms);
        }
      })
      .catch(() => { });

    // Fetch full form from backend to guarantee complete sections, questions, and childForms
    const parentId = parentForm._id || parentForm.id;
    if (parentId) {
      try {
        const res = await apiClient.getForm(parentId);
        const fullForm = (res as any)?.form || (res as any)?.data?.form || res;
        if (fullForm) {
          setTargetParentForm(fullForm);
        }
      } catch (err) {
        console.warn("Could not fetch full parent form details:", err);
      }
    }
  };



  const toggleChildForms = (parentFormId: string) => {
    setExpandedChildFormIds((prev) => ({
      ...prev,
      [parentFormId]: !prev[parentFormId],
    }));
  };

  const templateOptions: TemplateOption[] = [
    {
      id: "flat",
      label: "Follow-up Only",
      description: "Flat structure with unlimited main follow-ups (FU1-FU99)",
    },
    {
      id: "nested",
      label: "Nested Follow-up",
      description:
        "Hierarchical structure with nested follow-ups (FU1.1, FU1.1.1)",
    },
    {
      id: "bulk-response",
      label: "Bulk Response Import",
      description:
        "Import responses for an existing form using an Excel template",
    },
  ];

  useEffect(() => {
    if (templateOptions.length > 0 && !selectedTemplate) {
      setSelectedTemplate(templateOptions[0]);
    }
  }, []);

  // Close dropdown when clicking outside
  useEffect(() => {
    const handleClickOutside = (event: MouseEvent) => {
      if (
        templateDropdownRef.current &&
        !templateDropdownRef.current.contains(event.target as Node) &&
        menuRef.current &&
        !menuRef.current.contains(event.target as Node)
      ) {
        setIsTemplateDropdownOpen(false);
      }
      if (
        mobileActionsDropdownRef.current &&
        !mobileActionsDropdownRef.current.contains(event.target as Node)
      ) {
        setIsMobileActionsOpen(false);
      }
    };

    if (isTemplateDropdownOpen || isMobileActionsOpen) {
      document.addEventListener("mousedown", handleClickOutside);
    }

    return () => {
      document.removeEventListener("mousedown", handleClickOutside);
    };
  }, [isTemplateDropdownOpen, isMobileActionsOpen]);

  const fileInputRef = useRef<HTMLInputElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const templateDropdownRef = useRef<HTMLDivElement>(null);
  const mobileActionsDropdownRef = useRef<HTMLDivElement>(null);

  const {
    data: formsData,
    loading,
    error,
    execute: refetchForms,
  } = useForms(!isAnswerTemplateOpen);

  useEffect(() => {
    refetchForms({ forceNetwork: true });
  }, [user?.tenantId]);

  // Real-time synchronization across all logins and systems without latency
  useEffect(() => {
    const getSocketUrl = () => {
      const apiBase = apiClient.getBaseUrl();
      if (apiBase) {
        return apiBase.replace(/\/api\/?$/, "");
      }
      return window.location.origin;
    };

    const socketUrl = getSocketUrl();
    const socket = io(socketUrl, {
      reconnection: true,
      reconnectionAttempts: 5,
      reconnectionDelay: 2000,
      reconnectionDelayMax: 10000,
      transports: ["websocket", "polling"],
      withCredentials: true,
    });

    socket.on("connect", () => {
      console.log("✅ [FormsAnalytics] Connected to real-time forms sync socket");
      socket.emit("join-dashboard-analytics");
    });

    const handleFormsChanged = () => {
      console.log("🔔 [FormsAnalytics] Real-time forms-changed received, instant refresh across logins");
      apiClient.invalidateFormsCache();
      refetchForms({ forceNetwork: true });
    };

    socket.on("forms-changed", handleFormsChanged);

    return () => {
      socket.off("forms-changed", handleFormsChanged);
      socket.disconnect();
    };
  }, [refetchForms]);

  const deleteMutation = useMutation((id: string) => apiClient.deleteForm(id), {
    onSuccess: (data: any) => {
      refetchForms({ forceNetwork: true });
      const msg = data?.message || "Operation completed successfully";
      showSuccess(msg, "Success");
    },
    onError: (error: any) => {
      console.error("Delete form error:", error);
      showError(
        typeof error === "string" ? error : error?.message || "Failed to process form request",
        "Action Failed"
      );
    },
  });

  const duplicateMutation = useMutation(
    (id: string) => apiClient.duplicateForm(id),
    {
      onSuccess: () => {
        refetchForms();
      },
    },
  );

  const visibilityMutation = useMutation(
    ({ id, isVisible }: { id: string; isVisible: boolean }) =>
      apiClient.updateFormVisibility(id, isVisible, !isVisible),
    {
      onSuccess: () => {
        refetchForms({ forceNetwork: true });
      },
    },
  );

  const locationMutation = useMutation(
    ({ id, locationEnabled }: { id: string; locationEnabled: boolean }) =>
      apiClient.updateFormLocationEnabled(id, locationEnabled),
    {
      onSuccess: () => {
        refetchForms();
      },
      onError: (error: any) => {
        showError(
          error.message || "Failed to update location setting",
          "Error",
        );
      },
    },
  );


  const viewTypeMutation = useMutation(
    ({
      id,
      viewType,
    }: {
      id: string;
      viewType: "section-wise" | "question-wise";
    }) => apiClient.updateFormViewType(id, viewType),
    {
      onSuccess: () => {
        refetchForms();
        showSuccess("Form view type updated successfully");
      },
      onError: (error: any) => {
        console.error("View Type Update Error:", error);
        showError(
          typeof error === "string"
            ? error
            : error.message || "Failed to update view type setting",
          "Error",
        );
      },
    },
  );

  const forms = formsData?.forms || [];
  const parentForms = forms.filter((form: FormItem) => !form.parentFormId);

  const availableFormsToLink = useMemo(() => {
    if (!targetParentForm) return [];
    const parentMongoId = targetParentForm._id ? String(targetParentForm._id) : "";
    const parentUuid = targetParentForm.id ? String(targetParentForm.id) : "";

    const existingChildIds = new Set(
      (targetParentForm.childForms || []).map((cf: any) =>
        String(typeof cf === "string" ? cf : cf.formId || cf.id || cf._id || "")
      )
    );

    // Merge forms with allCrossTenantForms to ensure Saify, Sreedevi, and other tenants' forms are available to link
    const combinedMap = new Map<string, any>();
    (forms || []).forEach((f: any) => {
      const k = String(f._id || f.id);
      if (k) combinedMap.set(k, f);
    });
    (allCrossTenantForms || []).forEach((f: any) => {
      const k = String(f._id || f.id);
      if (k && !combinedMap.has(k)) combinedMap.set(k, f);
    });
    const formPool = Array.from(combinedMap.values());

    return formPool.filter((f: any) => {
      const fMongoId = f._id ? String(f._id) : "";
      const fUuid = f.id ? String(f.id) : "";
      const isSelf = (parentMongoId && fMongoId === parentMongoId) || (parentUuid && fUuid === parentUuid);
      const isAlreadyChild =
        (fMongoId && existingChildIds.has(fMongoId)) ||
        (fUuid && existingChildIds.has(fUuid));
      return !isSelf && !isAlreadyChild;
    });
  }, [forms, allCrossTenantForms, targetParentForm]);

  const formsGroupedByTenant = useMemo(() => {
    const groups: Record<string, any[]> = {};
    availableFormsToLink.forEach((f: any) => {
      let tName = "";
      if (typeof f.tenantId === "object" && f.tenantId) {
        tName = f.tenantId.companyName || f.tenantId.name || f.tenantId.slug || "";
      } else if (f.tenantName) {
        tName = f.tenantName;
      }
      if (!tName) {
        tName = f.isGlobal ? "Global / Common" : "General";
      }
      if (!groups[tName]) groups[tName] = [];
      groups[tName].push(f);
    });

    const userTenant = user?.tenantId
      ? String(typeof user.tenantId === 'object' ? (user.tenantId?.companyName || user.tenantId?.name || '') : '')
      : '';

    const sortedEntries = Object.entries(groups).sort(([a], [b]) => {
      if (userTenant && a.toLowerCase() === userTenant.toLowerCase()) return -1;
      if (userTenant && b.toLowerCase() === userTenant.toLowerCase()) return 1;
      return a.localeCompare(b);
    });
    return Object.fromEntries(sortedEntries);
  }, [availableFormsToLink, user?.tenantId]);

  const handleCreateFollowUpForm = async (openEditor: boolean = false) => {
    if (!targetParentForm || !followUpTitle.trim()) return;
    try {
      setIsCreatingFollowUp(true);
      const parentId = targetParentForm._id || targetParentForm.id;
      const parentTenantId =
        typeof targetParentForm.tenantId === "object"
          ? targetParentForm.tenantId?._id
          : targetParentForm.tenantId || user?.tenantId;

      let parentSections = targetParentForm.sections || [];
      if (followUpSource === "parent" && parentSections.length === 0) {
        try {
          const res = await apiClient.getForm(parentId);
          const fullForm = (res as any)?.form || (res as any)?.data?.form || res;
          if (fullForm?.sections?.length) {
            parentSections = fullForm.sections;
          }
        } catch (err) {
          console.warn("Could not fetch full parent form sections on create:", err);
        }
      }

      let sections = [];
      if (followUpSource === "parent" && parentSections.length > 0) {
        sections = parentSections.map((sec: any, sIdx: number) => {
          const { _id: _secId, ...secRest } = sec;
          return {
            ...secRest,
            id: crypto.randomUUID(),
            questions: (sec.questions || []).map((q: any, qIdx: number) => {
              const { _id: _qId, ...qRest } = q;
              if (sIdx === 0 && qIdx === 0) {
                return {
                  ...qRest,
                  id: crypto.randomUUID(),
                  text: q.text && q.text.toLowerCase().includes("chassis") ? q.text : "Chassis Number",
                  trackResponseQuestion: true,
                  trackResponseRank: true,
                  trackResponseRankLabel: "Chassis Number",
                  trackResponseQuestionLabel: "Chassis Number",
                  placeholder: "Enter Chassis Number / VIN...",
                };
              }
              return {
                ...qRest,
                id: crypto.randomUUID(),
              };
            }),
          };
        });
      } else {
        sections = [
          {
            id: crypto.randomUUID(),
            title: "Chassis Details",
            description: "Chassis identification and tracking",
            questions: [
              {
                id: crypto.randomUUID(),
                text: "Chassis Number",
                type: "text",
                required: true,
                trackResponseQuestion: true,
                trackResponseRank: true,
                trackResponseRankLabel: "Chassis Number",
                trackResponseQuestionLabel: "Chassis Number",
                placeholder: "Enter Chassis Number / VIN...",
              },
            ],
          },
        ];
      }

      const payload = {
        title: followUpTitle.trim(),
        description:
          followUpDescription.trim() ||
          `Follow-up form for ${targetParentForm.title}`,
        parentFormId: parentId,
        parentFormTitle: targetParentForm.title,
        tenantId: parentTenantId,
        isGlobal: Boolean(targetParentForm.isGlobal),
        isVisible: true,
        sections,
        chassisNumbers: targetParentForm.chassisNumbers || [],
        chassisTenantAssignments: [],
        sharedWithTenants: [],
      };

      const res = await apiClient.createForm(payload);
      const createdForm = (res as any).form || (res as any).data?.form || res;
      const newFormId = createdForm?._id || createdForm?.id;

      setAddFollowUpModalOpen(false);
      showSuccess(
        `Follow-up form "${followUpTitle}" created and linked successfully!`,
        "Follow-up Created"
      );

      setExpandedChildFormIds((prev) => ({
        ...prev,
        [parentId]: true,
      }));

      apiClient.invalidateFormsCache();
      await refetchForms({ forceNetwork: true });

      if (openEditor && newFormId) {
        navigate(`/forms/${newFormId}/edit`);
      }
    } catch (err: any) {
      showError(err.message || "Failed to create follow-up form", "Error");
    } finally {
      setIsCreatingFollowUp(false);
    }
  };

  const handleLinkExistingFollowUp = async () => {
    if (!targetParentForm || !selectedExistingFormId) return;
    try {
      setIsCreatingFollowUp(true);
      const parentId = targetParentForm._id || targetParentForm.id;
      await apiClient.linkChildForm(parentId, selectedExistingFormId);
      setAddFollowUpModalOpen(false);
      showSuccess("Follow-up form linked successfully!", "Success");
      setExpandedChildFormIds((prev) => ({
        ...prev,
        [parentId]: true,
      }));
      apiClient.invalidateFormsCache();
      await refetchForms({ forceNetwork: true });
    } catch (err: any) {
      showError(err.message || "Failed to link follow-up form", "Error");
    } finally {
      setIsCreatingFollowUp(false);
    }
  };

  // Debug logging
  console.log("User role:", userRole);
  console.log("User permissions:", userPermissions);
  console.log("All forms from API:", forms.map(f => ({ id: f._id, title: f.title })));

  // Filter forms based on permissions
  const visibleForms = useMemo(() => {
    const filtered = forms.filter((form: FormItem) => {
      const formId = form._id || form.id;
      if (!formId) {
        console.log("Form missing ID:", form);
        return false;
      }

      // For inspector and subadmin: Hidden forms must NEVER be visible
      if (userRole === 'inspector' || userRole === 'subadmin') {
        if (form.isHidden === true || form.isVisible === false) {
          return false;
        }
      }

      // Admins and superadmins see all forms (including hidden ones)
      if (userRole === 'admin' || userRole === 'superadmin') {
        console.log(`Admin/Superadmin - showing form: ${formId}`);
        return true;
      }

      // For inspector/subadmin, check if they have permission for this form
      const hasPermission = canViewForm(formId);
      console.log(`Form ${formId} (${form.title}) - has permission: ${hasPermission}`);
      return hasPermission;
    });

    console.log("Visible forms count:", filtered.length);
    console.log("Visible forms:", filtered.map(f => ({ id: f._id, title: f.title })));
    return filtered;
  }, [forms, userRole, userPermissions]);
  useEffect(() => {
    if (!visibleForms.length) return;
    const counts: Record<string, number> = {};
    for (const form of visibleForms) {
      const c = form.responseCount || 0;
      if (form._id) counts[form._id] = c;
      if (form.id) counts[form.id] = c;
    }
    setActualResponseCounts(counts);
  }, [visibleForms]);

  // Set of all child form IDs linked in any form's childForms array or with parentFormId
  const allChildFormIds = useMemo(() => {
    const set = new Set<string>();
    forms.forEach((form: FormItem) => {
      if (Array.isArray(form.childForms)) {
        form.childForms.forEach((cf: any) => {
          const cfId = typeof cf === "string" ? cf : cf.formId || cf.id || cf._id;
          if (cfId) set.add(String(cfId));
        });
      }
      if (form.parentFormId) {
        if (form.id) set.add(String(form.id));
        if (form._id) set.add(String(form._id));
      }
    });
    return set;
  }, [forms]);

  const isFormAChild = useCallback(
    (form: FormItem) => {
      if (form.parentFormId) return true;
      const formIdStr = form.id ? String(form.id) : "";
      const formMongoIdStr = form._id ? String(form._id) : "";
      return (
        Boolean(formIdStr && allChildFormIds.has(formIdStr)) ||
        Boolean(formMongoIdStr && allChildFormIds.has(formMongoIdStr))
      );
    },
    [allChildFormIds],
  );

  const totalForms = visibleForms.length;
  const activeFormsCount = visibleForms.filter(
    (form: FormItem) => form.isActive === true,
  ).length;
  const inactiveFormsCount = visibleForms.filter(
    (form: FormItem) => form.isActive === false,
  ).length;

  const formsMap = useMemo(() => {
    const map = new Map<string, FormItem>();
    visibleForms.forEach((form) => {
      if (form._id) {
        map.set(form._id, form);
      }
      if (form.id) {
        map.set(form.id, form);
      }
    });
    return map;
  }, [visibleForms]);

  const filteredForms = visibleForms.filter((form: FormItem) => {
    const titleMatch = form.title
      ?.toLowerCase()
      .includes(searchTerm.toLowerCase());
    const descriptionMatch = form.description
      ?.toLowerCase()
      .includes(searchTerm.toLowerCase());
    return titleMatch || descriptionMatch;
  });

  const groupedForms = useMemo(() => {
    const result: Record<string, { parent: FormItem | null; children: FormItem[] }> = {};
    const keyToCanonicalKey = new Map<string, string>();

    // Helper to find the canonical key for any form identifier
    const getCanonicalKey = (idOrUuid: string) => {
      if (!idOrUuid) return "";
      if (keyToCanonicalKey.has(idOrUuid)) return keyToCanonicalKey.get(idOrUuid)!;
      const f = formsMap.get(idOrUuid);
      const canonical = f ? String(f._id || f.id) : idOrUuid;
      keyToCanonicalKey.set(idOrUuid, canonical);
      return canonical;
    };

    // First pass: register all non-child parent forms
    filteredForms.forEach((form) => {
      if (!isFormAChild(form)) {
        // Exclude foreign tenant forms from being registered as top-level parent cards on this tenant's screen.
        // A foreign form should only appear if it is a global form, or if the user is superadmin.
        const ownerTenantId =
          typeof form.tenantId === "object"
            ? (form.tenantId?._id || form.tenantId?.id)
            : form.tenantId;
        const userTenantId =
          typeof user?.tenantId === "object"
            ? (user?.tenantId?._id || user?.tenantId?.id)
            : user?.tenantId;
        const isForeignTenant =
          ownerTenantId &&
          userTenantId &&
          String(ownerTenantId) !== String(userTenantId) &&
          userRole !== "superadmin";

        const isSharedWithUser =
          Array.isArray(form.sharedWithTenants) &&
          form.sharedWithTenants.some(
            (t: any) => String(t?._id || t?.id || t) === String(userTenantId)
          );

        const hasChassisShare =
          Array.isArray(form.chassisTenantAssignments) &&
          form.chassisTenantAssignments.some(
            (a: any) =>
              Array.isArray(a.assignedTenants) &&
              a.assignedTenants.some((t: any) => String(t?._id || t?.id || t) === String(userTenantId))
          );

        const hasChildOwnedByUser =
          Array.isArray(form.childForms) &&
          form.childForms.some((cf: any) => {
            const cfId = typeof cf === "string" ? cf : cf.formId || cf.id || cf._id;
            const childFormObj = formsMap.get(String(cfId));
            if (!childFormObj) return false;
            const childOwnerId =
              typeof childFormObj.tenantId === "object"
                ? (childFormObj.tenantId?._id || childFormObj.tenantId?.id)
                : childFormObj.tenantId;
            return childOwnerId && String(childOwnerId) === String(userTenantId);
          });

        if (
          isForeignTenant &&
          !form.isGlobal &&
          !isSharedWithUser &&
          !hasChassisShare &&
          !hasChildOwnedByUser
        ) {
          return;
        }

        const canonicalKey = String(form._id || form.id);
        if (canonicalKey) {
          if (form._id) keyToCanonicalKey.set(String(form._id), canonicalKey);
          if (form.id) keyToCanonicalKey.set(String(form.id), canonicalKey);
          result[canonicalKey] = {
            parent: form,
            children: [],
          };
        }
      }
    });

    // Second pass: attach child forms to their respective parent
    filteredForms.forEach((form) => {
      if (isFormAChild(form)) {
        let parentKey = form.parentFormId ? getCanonicalKey(form.parentFormId) : "";

        // If parentKey couldn't be found via parentFormId, search which parent contains this form in childForms
        if (!parentKey || !result[parentKey]) {
          const formUuid = form.id ? String(form.id) : "";
          const formMongo = form._id ? String(form._id) : "";
          for (const potentialParent of visibleForms) {
            const hasChild = (potentialParent.childForms || []).some((cf: any) => {
              const cfId = typeof cf === "string" ? cf : cf.formId || cf.id || cf._id;
              const cfIdStr = cfId ? String(cfId) : "";
              return (formUuid && cfIdStr === formUuid) || (formMongo && cfIdStr === formMongo);
            });
            if (hasChild) {
              parentKey = getCanonicalKey(String(potentialParent._id || potentialParent.id));
              break;
            }
          }
        }

        if (parentKey && result[parentKey]?.parent) {
          const childKey = String(form._id || form.id);
          if (!result[parentKey].children.some((c) => String(c._id || c.id) === childKey)) {
            result[parentKey].children.push(form);
          }
        } else {
          // Parent is not accessible or not shown for this tenant; keep child form visible as its own standalone card
          const childKey = getCanonicalKey(String(form._id || form.id));
          if (childKey && !result[childKey]) {
            result[childKey] = {
              parent: form,
              children: [],
            };
          }
        }
      }
    });

    // Third pass: order children according to parent.childForms, and include any linked children from formsMap
    Object.values(result).forEach((group) => {
      const parent = group.parent;
      if (!parent) {
        return;
      }

      const childRefs = [...(parent.childForms || [])].sort(
        (a, b) => (a.order ?? 0) - (b.order ?? 0),
      );

      const existingChildrenMap = new Map<string, FormItem>();
      group.children.forEach((child) => {
        if (child._id) existingChildrenMap.set(String(child._id), child);
        if (child.id) existingChildrenMap.set(String(child.id), child);
      });

      const orderedChildren: FormItem[] = [];
      const usedChildIds = new Set<string>();

      childRefs.forEach((childRef) => {
        const childId = childRef.formId ? String(childRef.formId) : "";
        if (!childId) return;

        let child =
          existingChildrenMap.get(childId) ||
          formsMap.get(childId) ||
          (allCrossTenantForms || []).find((f: any) => String(f._id || f.id) === childId);
        if (child) {
          const canonical = String(child._id || child.id);
          if (!usedChildIds.has(canonical)) {
            usedChildIds.add(canonical);
            if (child.id) usedChildIds.add(String(child.id));
            if (child._id) usedChildIds.add(String(child._id));
            orderedChildren.push(child);
          }
        }
      });

      // Add any remaining children detected via parentFormId that weren't listed in childRefs
      group.children.forEach((child) => {
        const canonical = String(child._id || child.id);
        if (!usedChildIds.has(canonical)) {
          usedChildIds.add(canonical);
          if (child.id) usedChildIds.add(String(child.id));
          if (child._id) usedChildIds.add(String(child._id));
          orderedChildren.push(child);
        }
      });

      group.children = orderedChildren;
    });

    return result;
  }, [filteredForms, visibleForms, formsMap, isFormAChild]);

  const isFormGroupAssigned = useCallback(
    (group: { parent: FormItem; children: FormItem[] }) => {
      if (!group?.parent) return false;
      const userTenantId =
        typeof user?.tenantId === "object"
          ? (user?.tenantId?._id || user?.tenantId?.id)
          : user?.tenantId;
      const userTenantIdStr = userTenantId ? String(userTenantId) : "";
      if (!userTenantIdStr || userRole === "superadmin") return false;

      const checkFormAssigned = (f: any) => {
        if (!f) return false;
        const ownerId =
          typeof f.tenantId === "object"
            ? (f.tenantId?._id || f.tenantId?.id)
            : f.tenantId;
        const ownerIdStr = ownerId ? String(ownerId) : "";

        // If owned by current user's organization, it is not an incoming assigned form
        if (!ownerIdStr || ownerIdStr === userTenantIdStr) return false;

        // Form belongs to another tenant: check if shared with user's tenant
        const isShared =
          Array.isArray(f.sharedWithTenants) &&
          f.sharedWithTenants.some(
            (t: any) =>
              String(typeof t === "object" && t ? (t._id || t.id) : t) === userTenantIdStr
          );
        const isChassisShared =
          Array.isArray(f.chassisTenantAssignments) &&
          f.chassisTenantAssignments.some(
            (a: any) =>
              Array.isArray(a.assignedTenants) &&
              a.assignedTenants.some(
                (t: any) =>
                  String(typeof t === "object" && t ? (t._id || t.id) : t) === userTenantIdStr
              )
          );

        return isShared || isChassisShared || !f.isGlobal;
      };

      if (checkFormAssigned(group.parent)) return true;
      if (Array.isArray(group.children) && group.children.some(checkFormAssigned)) return true;

      return false;
    },
    [user, userRole]
  );

  const sortedGroupedForms = useMemo(() => {
    return Object.values(groupedForms).sort((a, b) => {
      if (!a.parent || !b.parent) return 0;
      const aId = String(a.parent._id || a.parent.id || "");
      const bId = String(b.parent._id || b.parent.id || "");
      const aPinned = pinnedFormIds.includes(aId);
      const bPinned = pinnedFormIds.includes(bId);

      // 1. Pinned forms always at the very top (in user-pinned order)
      if (aPinned && !bPinned) return -1;
      if (!aPinned && bPinned) return 1;
      if (aPinned && bPinned) {
        return pinnedFormIds.indexOf(aId) - pinnedFormIds.indexOf(bId);
      }

      // 2. After pinned forms: Order by latest worked or entered form (like WhatsApp chat - recent chat in first!)
      const getFormActivityTime = (group: { parent: FormItem | null; children: FormItem[] }) => {
        if (!group?.parent) return 0;
        const allInGroup = [group.parent, ...(group.children || [])];
        let maxTime = 0;
        for (const f of allInGroup) {
          const tResp = (f as any).latestResponseAt ? new Date((f as any).latestResponseAt).getTime() : 0;
          const tAct = (f as any).lastActivityAt ? new Date((f as any).lastActivityAt).getTime() : 0;
          const tUpd = f.updatedAt ? new Date(f.updatedAt).getTime() : 0;
          const tCre = f.createdAt ? new Date(f.createdAt).getTime() : 0;
          maxTime = Math.max(maxTime, tResp, tAct, tUpd, tCre);
        }
        return maxTime;
      };

      const aTime = getFormActivityTime(a);
      const bTime = getFormActivityTime(b);

      return bTime - aTime;
    });
  }, [groupedForms, pinnedFormIds]);

  const allForms = filteredForms.length;
  const totalResponses = filteredForms.reduce((sum, form) => {
    return sum + (form.responseCount || 0);
  }, 0);

  const handleDelete = (id: string, title: string, isOwner: boolean = true, ownerOrgName?: string) => {
    setDeleteModalState({
      isOpen: true,
      formId: id,
      formTitle: title || "",
      inputName: "",
      isOwner,
      ownerOrgName,
    });
  };

  const handleConfirmDelete = async () => {
    const { formId, formTitle, inputName, isOwner } = deleteModalState;
    if (inputName.trim().toLowerCase() !== formTitle.trim().toLowerCase()) {
      return;
    }

    try {
      setDeletingFormId(formId);
      const res = await deleteMutation.mutate(formId);
      if (res) {
        apiClient.invalidateFormsCache();
        await Promise.all([refetchForms({ forceNetwork: true }), fetchRecycleBin()]);
        setDeleteModalState({ isOpen: false, formId: "", formTitle: "", inputName: "", isOwner: true, ownerOrgName: "" });
      }
    } catch (err: any) {
      console.error("Delete/Remove error:", err);
      showError(err?.message || (isOwner ? "Failed to delete form" : "Failed to remove form"), isOwner ? "Delete Failed" : "Remove Failed");
    } finally {
      setDeletingFormId(null);
    }
  };

  const handleUnlinkChildForm = (parentId: string, childId: string, childTitle: string) => {
    showConfirm(
      `Are you sure you want to unlink "${childTitle}" from this parent form? The form will remain intact in its organization.`,
      async () => {
        try {
          setDeletingFormId(childId);
          await apiClient.unlinkChildForm(parentId, childId);
          showSuccess(`"${childTitle}" unlinked successfully!`, "Success");
        } catch (err: any) {
          console.error("Unlink error:", err);
          if (
            err?.message?.includes("No child forms linked") ||
            err?.message?.includes("not found in parent")
          ) {
            showSuccess(`"${childTitle}" unlinked successfully!`, "Success");
          } else {
            showError(err?.message || "Failed to unlink follow-up form", "Unlink Failed");
          }
        } finally {
          setDeletingFormId(null);
          apiClient.invalidateFormsCache();
          await refetchForms({ forceNetwork: true });
        }
      },
      "Unlink Follow-up Form",
      "Unlink",
      "Cancel",
    );
  };

  const handleDuplicate = async (id: string) => {
    await duplicateMutation.mutate(id);
  };

  const handleToggleVisibility = async (
    id: string,
    currentVisibility: boolean | undefined,
  ) => {
    const nextVisibility = !currentVisibility;
    await visibilityMutation.mutate({
      id,
      isVisible: nextVisibility,
    });
  };

  const handleToggleHide = async (
    id: string,
    currentlyHidden: boolean,
  ) => {
    try {
      const nextHidden = !currentlyHidden;
      await apiClient.updateFormHide(id, nextHidden);
      showSuccess(
        nextHidden
          ? "Form hidden. No inspectors or subadmins can view or access this form."
          : "Form unhidden. Inspectors and subadmins can now view and access this form.",
        nextHidden ? "Form Hidden" : "Form Unhidden"
      );
      refetchForms({ forceNetwork: true });
    } catch (err: any) {
      showError(err.message || "Failed to update form visibility", "Error");
    }
  };

  const handleToggleLocation = async (
    id: string,
    currentLocationEnabled: boolean | undefined,
  ) => {
    const isCurrentlyEnabled = currentLocationEnabled !== false;
    await locationMutation.mutate({
      id,
      locationEnabled: !isCurrentlyEnabled,
    });
  };

  const handleToggleViewType = (
    id: string,
    currentViewType: "section-wise" | "question-wise" | undefined,
  ) => {
    console.log("Toggling view type for ID:", id, "current:", currentViewType);
    const nextViewType =
      currentViewType === "question-wise" ? "section-wise" : "question-wise";

    viewTypeMutation.mutate({
      id,
      viewType: nextViewType,
    });
  };

  const handleExportTemplate = (
    templateId?: "flat" | "nested" | "linking" | "bulk-response",
  ) => {
    const templateToUse =
      templateId || (selectedTemplate?.id as "flat" | "nested");

    if (templateToUse === "nested") {
      downloadNestedFormImportTemplate();
      showSuccess("Nested Follow-up template downloaded", "Success");
    } else {
      downloadFormImportTemplate();
      showSuccess("Follow-up Only template downloaded", "Success");
    }

    setIsTemplateDropdownOpen(false);
  };

  const handleTemplateSelect = (template: TemplateOption) => {
    setSelectedTemplate(template);
    if (template.id === "bulk-response") {
      setIsAnswerTemplateOpen(true);
      setIsTemplateDropdownOpen(false);
    } else {
      handleExportTemplate(template.id);
    }
  };

  const toggleTemplateDropdown = () => {
    setIsTemplateDropdownOpen(!isTemplateDropdownOpen);
  };

  const handleFileInputChange = async (
    event: ChangeEvent<HTMLInputElement>,
  ) => {
    const file = event.target.files?.[0];
    if (!file) {
      return;
    }
    const isValidType =
      file.type ===
      "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" ||
      file.name.toLowerCase().endsWith(".xlsx");
    if (!isValidType) {
      showError("Please select a valid .xlsx file", "Invalid File");
      return;
    }

    setIsImporting(true);

    try {
      const parsed = await parseFormWorkbook(file);
      const formPayload = {
        ...parsed,
        isVisible: parsed.isVisible ?? true,
        followUpQuestions: parsed.followUpQuestions || [],
      } as FormQuestion;

      setPreviewFormData(formPayload);
      setIsPreviewOpen(true);
    } catch (error: any) {
      showError(error?.message || "Failed to parse form", "Import Failed");
    } finally {
      setIsImporting(false);
      if (fileInputRef.current) {
        fileInputRef.current.value = "";
      }
    }
  };

  const handleConfirmImport = async () => {
    if (!previewFormData) return;

    setIsSavingForm(true);

    try {
      await apiClient.createForm(previewFormData);
      showSuccess("Form imported successfully", "Import Complete");
      apiClient.invalidateFormsCache();
      await refetchForms({ forceNetwork: true });
      setIsPreviewOpen(false);
      setPreviewFormData(null);
    } catch (error: any) {
      showError(error?.message || "Failed to import form", "Import Failed");
    } finally {
      setIsSavingForm(false);
    }
  };

  const handleCancelImport = () => {
    setIsPreviewOpen(false);
    setPreviewFormData(null);
  };

  const handleImportClick = () => {
    if (isImporting) {
      return;
    }
    fileInputRef.current?.click();
  };

  const toggleMenu = (formId: string) => {
    setOpenMenuId(openMenuId === formId ? null : formId);
  };

  const handleManageChildForms = (formId: string) => {
    navigate(`/forms/${formId}/edit`);
    setOpenMenuId(null);
    setTimeout(() => {
      const childFormsSection = document.querySelector(
        '[data-section="child-forms"]',
      );
      if (childFormsSection) {
        childFormsSection.scrollIntoView({
          behavior: "smooth",
          block: "start",
        });
      }
    }, 500);
  };

  const handleLinkToParent = (formId: string) => {
    navigate(`/forms/${formId}/edit`);
    setOpenMenuId(null);
    setTimeout(() => {
      const childFormsSection = document.querySelector(
        '[data-section="child-forms"]',
      );
      if (childFormsSection) {
        childFormsSection.scrollIntoView({
          behavior: "smooth",
          block: "start",
        });
      }
    }, 500);
  };

  const handleCopyShareLink = (formId: string, tenantSlug?: string) => {
    const baseUrl = window.location.origin;
    const shareLink = tenantSlug
      ? `${baseUrl}/${tenantSlug}/form/${formId}`
      : `${baseUrl}/form/${formId}`;

    navigator.clipboard.writeText(shareLink).then(() => {
      setCopiedId(formId);
      setTimeout(() => setCopiedId(null), 2000);
    });
    setOpenMenuId(null);
  };

  // Close menu when clicking outside
  useEffect(() => {
    const handleClickOutside = (event: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(event.target as Node)) {
        setOpenMenuId(null);
      }
    };

    if (openMenuId) {
      document.addEventListener("mousedown", handleClickOutside);
    }

    return () => {
      document.removeEventListener("mousedown", handleClickOutside);
    };
  }, [openMenuId]);

  const [emailInviteModal, setEmailInviteModal] = useState<{
    open: boolean;
    formId: string | null;
    formTitle: string;
  }>({ open: false, formId: null, formTitle: "" });

  const [whatsappInviteModal, setWhatsappInviteModal] = useState<{
    open: boolean;
    formId: string | null;
    formTitle: string;
  }>({ open: false, formId: null, formTitle: "" });

  const [smsInviteModal, setSmsInviteModal] = useState<{
    open: boolean;
    formId: string | null;
    formTitle: string;
  }>({ open: false, formId: null, formTitle: "" });

  const [shareAnalyticsModal, setShareAnalyticsModal] = useState<{
    open: boolean;
    formId: string | null;
    formTitle: string;
  }>({ open: false, formId: null, formTitle: "" });

  const [autoSendModal, setAutoSendModal] = useState<{
    open: boolean;
    formId: string | null;
    formTitle: string;
  }>({ open: false, formId: null, formTitle: "" });

  const [inviteCounts, setInviteCounts] = useState<Record<string, number>>({});

  const openEmailInviteModal = (formId: string) => {
    const form = forms.find((f) => f.id === formId || f._id === formId);
    if (form) {
      setEmailInviteModal({
        open: true,
        formId,
        formTitle: form.title,
      });
    }
  };

  const openWhatsAppInviteModal = (formId: string) => {
    const form = forms.find((f) => f.id === formId || f._id === formId);
    if (form) {
      setWhatsappInviteModal({
        open: true,
        formId,
        formTitle: form.title,
      });
    }
  };

  const openSMSInviteModal = (formId: string) => {
    const form = forms.find((f) => f.id === formId || f._id === formId);
    if (form) {
      setSmsInviteModal({
        open: true,
        formId,
        formTitle: form.title,
      });
    }
  };

  const openShareAnalyticsModal = (formId: string) => {
    const form = forms.find((f) => f.id === formId || f._id === formId);
    if (form) {
      setShareAnalyticsModal({
        open: true,
        formId,
        formTitle: form.title,
      });
    }
  };

  useEffect(() => {
    if (formsData?.forms) {
      console.log("📊 Forms data with response counts:", formsData.forms.map(f => ({
        title: f.title,
        _id: f._id,
        responseCount: f.responseCount,
        hasResponseCount: 'responseCount' in f
      })));
    }
  }, [formsData]);
  const openAutoSendModal = (formId: string) => {
    const form = forms.find((f) => f.id === formId || f._id === formId);
    if (form) {
      setAutoSendModal({
        open: true,
        formId,
        formTitle: form.title,
      });
    }
  };

  // Removed wasteful bulk getInviteStats loop that blocked the network with 20+ parallel requests

  const isDataLoading = loading && !formsData;
  const combinedError = error;

  const isAuthError = Boolean(
    combinedError &&
    (String(combinedError).toLowerCase().includes("invalid token") ||
      String(combinedError).toLowerCase().includes("jwt expired") ||
      String(combinedError).toLowerCase().includes("unauthorized") ||
      String(combinedError).toLowerCase().includes("401") ||
      String(combinedError).toLowerCase().includes("not authorized") ||
      String(combinedError).toLowerCase().includes("no token provided") ||
      String(combinedError).toLowerCase().includes("access denied"))
  );

  if (combinedError) {
    return (
      <div className="p-6">
        <div className="text-center py-12 max-w-md mx-auto">
          <div className={`rounded-2xl p-6 mb-4 border shadow-sm ${isAuthError
            ? "bg-blue-50 dark:bg-blue-900/20 border-blue-100 dark:border-blue-800/40"
            : "bg-red-50 dark:bg-red-900/20 border-red-100 dark:border-red-800/40"
            }`}>
            {isAuthError ? (
              <LogIn className="w-12 h-12 text-blue-600 dark:text-blue-400 mx-auto mb-4" />
            ) : (
              <AlertCircle className="w-12 h-12 text-red-500 mx-auto mb-4" />
            )}
            <h3 className="text-base font-bold text-gray-900 dark:text-white mb-2">
              {isAuthError ? "Session Expired" : "Error Loading Analytics"}
            </h3>
            <p className="text-sm font-medium text-gray-600 dark:text-gray-300">
              {isAuthError
                ? "Your login session has expired. Please log in again to continue managing forms."
                : String(combinedError)}
            </p>
          </div>

          <div className="flex gap-3 justify-center flex-wrap">
            {isAuthError ? (
              <button
                onClick={() => {
                  window.location.href = `/login?redirect=${encodeURIComponent(window.location.pathname + window.location.search)}`;
                }}
                className="px-6 py-2.5 bg-blue-600 hover:bg-blue-700 text-white rounded-xl font-bold flex items-center gap-2 transition-all shadow-md cursor-pointer"
              >
                <LogIn className="w-4 h-4" />
                Log In Again
              </button>
            ) : (
              <button
                onClick={() => refetchForms({ forceNetwork: true })}
                className="px-6 py-2.5 bg-blue-600 hover:bg-blue-700 text-white rounded-xl font-bold transition-all shadow-md cursor-pointer"
              >
                Try Again
              </button>
            )}
          </div>
        </div>
      </div>
    );
  }

  const renderFormCard = (
    form: FormItem,
    options?: {
      isChild?: boolean;
      parentForm?: FormItem | null;
      children?: FormItem[];
    }
  ) => {
    if (!form) return null;
    const formId = form._id || form.id;
    if (!formId) return null;

    const isChild = options?.isChild || Boolean(form.parentFormId);
    const parentForm = options?.parentForm;
    const parentTitle =
      parentForm?.title ||
      (form as any).parentFormTitle ||
      (form.parentFormId ? formsMap.get(form.parentFormId)?.title : null);
    const children = options?.children || [];

    const canViewThisForm = canViewForm(form);
    if (!canViewThisForm) return null;

    const hasPreviewPermission = hasFormAnalyticsPermission(form, "preview");
    const hasResponsePermission = hasFormAnalyticsPermission(form, "response");
    const hasDashboardPermission = hasFormAnalyticsPermission(form, "dashboard");
    const hasOverallPermission = hasFormAnalyticsPermission(form, "overall");
    const hasQuestionsPermission = hasFormAnalyticsPermission(form, "questions");
    const hasSectionsPermission = hasFormAnalyticsPermission(form, "sections");
    const hasEditPermission = hasFormAnalyticsPermission(form, "edit");
    const hasDuplicatePermission = hasFormAnalyticsPermission(form, "duplicate");
    const hasDeletePermission = hasFormAnalyticsPermission(form, "delete");
    const hasUploadsPermission = hasFormAnalyticsPermission(form, "uploads");

    const ownerTenantId =
      typeof form.tenantId === "object"
        ? (form.tenantId?._id || form.tenantId?.id)
        : form.tenantId;
    const userTenantId =
      typeof user?.tenantId === "object"
        ? (user?.tenantId?._id || user?.tenantId?.id)
        : user?.tenantId;

    const ownerTenantIdStr = ownerTenantId ? String(ownerTenantId) : "";
    const userTenantIdStr = userTenantId ? String(userTenantId) : "";

    const isOwner =
      userRole === "superadmin" ||
      !form.tenantId ||
      (ownerTenantIdStr && userTenantIdStr && ownerTenantIdStr === userTenantIdStr);

    const canHideThisForm =
      userRole === "superadmin" ||
      (userRole === "admin" && isOwner);

    const tenantName =
      (typeof form.tenantId === "object"
        ? form.tenantId?.companyName || form.tenantId?.name || form.tenantId?.slug
        : null) ||
      (form.tenantId ? tenantMap.get(String(form.tenantId)) : null) ||
      (form as any).tenantName ||
      null;

    const isPinned = pinnedFormIds.includes(String(formId));
    const responseCount =
      (form.id && actualResponseCounts[form.id]) ||
      (form._id && actualResponseCounts[form._id]) ||
      actualResponseCounts[formId] ||
      form.responseCount ||
      0;
    const isLocationEnabled = form.locationEnabled !== false;
    const parentIdForUnlink = parentForm?._id || parentForm?.id || form.parentFormId;

    return (
      <div
        key={formId}
        className={`card p-6 transition-all duration-200 ${
          isChild
            ? "border-l-4 border-l-purple-500 bg-gradient-to-r from-purple-50/25 via-white to-transparent dark:from-purple-950/15 dark:via-gray-900 shadow-xs hover:border-purple-400"
            : isOwner
              ? "border-l-4 border-l-emerald-500 bg-gradient-to-r from-emerald-50/20 via-white to-transparent dark:from-emerald-950/15 dark:via-gray-900 shadow-2xs hover:border-emerald-400"
              : isPinned
                ? "border-amber-300 ring-1 ring-amber-200/60 dark:border-amber-600/50 bg-gradient-to-r from-amber-50/15 via-white to-transparent dark:from-amber-950/10 dark:via-gray-900 shadow-sm"
                : "border-l-4 border-l-indigo-400 bg-gradient-to-r from-indigo-50/10 via-white to-transparent dark:from-indigo-950/10 dark:via-gray-900 hover:border-indigo-400"
        }`}
      >
        <div className="flex items-start justify-between mb-4 gap-3">
          <div className="flex-1 min-w-0">
            <div className="flex items-center gap-2 mb-2 flex-wrap">
              <h3 className="font-medium text-primary-800 line-clamp-2 mb-0">
                {form.title}
              </h3>

              {isChild ? (
                <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-bold bg-purple-100 text-purple-900 border border-purple-300 dark:bg-purple-950/70 dark:text-purple-200 dark:border-purple-700 shadow-xs">
                  <GitBranch className="w-3.5 h-3.5 text-purple-700 dark:text-purple-300" />
                  <span>Triggered Form</span>
                </span>
              ) : (
                isOwner && (
                  <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-xs font-bold bg-emerald-100 text-emerald-900 border border-emerald-300 dark:bg-emerald-950/60 dark:text-emerald-200 dark:border-emerald-700 shadow-2xs">
                    <span className="w-1.5 h-1.5 rounded-full bg-emerald-500 animate-pulse"></span>
                    <span>Own Form</span>
                  </span>
                )
              )}

              {isChild && parentTitle && (
                <span
                  className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs bg-blue-50 text-blue-900 border border-blue-300 dark:bg-blue-950/70 dark:text-blue-100 dark:border-blue-700 shadow-xs"
                  title={`Follow-up form linked to: ${parentTitle}`}
                >
                  <Link2 className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400 shrink-0" />
                  <span className="text-blue-700 dark:text-blue-300 font-semibold">Parent:</span>
                  <span className="font-bold text-blue-950 dark:text-white">{parentTitle}</span>
                </span>
              )}

              {isPinned && (
                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded text-[10px] font-bold bg-amber-50 text-amber-700 border border-amber-200 uppercase tracking-wider dark:bg-amber-950/40 dark:text-amber-300 dark:border-amber-800 shadow-2xs">
                  <Pin className="w-2.5 h-2.5 fill-amber-600 text-amber-600 rotate-45" />
                  <span>Pinned</span>
                </span>
              )}

              {!isOwner && userRole !== "superadmin" && (
                <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[10px] font-bold bg-indigo-50 text-indigo-700 border border-indigo-200 dark:bg-indigo-950/40 dark:text-indigo-300 dark:border-indigo-800 shadow-2xs">
                  <Share2 className="w-3 h-3 text-indigo-600 dark:text-indigo-400" />
                  <span>Assigned from {tenantName || "Partner Org"}</span>
                </span>
              )}

              {(isOwner || userRole === "superadmin") &&
                getAssignedTenantNames(form).map((tName) => (
                  <span
                    key={tName}
                    className="inline-flex items-center px-2 py-0.5 rounded text-[10px] font-bold bg-purple-50 text-purple-700 border border-purple-200 uppercase tracking-wider dark:bg-purple-950/40 dark:text-purple-300 dark:border-purple-800 shadow-2xs"
                    title={`Assigned to ${tName}`}
                  >
                    {tName}
                  </span>
                ))}
            </div>

            <p className="text-sm text-primary-600 line-clamp-2">
              {form.description}
            </p>
          </div>

          {/* Quick Pin / Unpin Button */}
          <button
            onClick={(e) => {
              e.stopPropagation();
              togglePinForm(formId);
            }}
            className={`p-1.5 sm:px-2.5 sm:py-1.5 rounded-lg transition-all flex items-center gap-1 text-xs font-semibold flex-shrink-0 ${isPinned
              ? "bg-amber-100/90 text-amber-800 hover:bg-amber-200 border border-amber-300 shadow-2xs dark:bg-amber-900/50 dark:text-amber-300 dark:border-amber-700"
              : "text-gray-400 hover:text-amber-600 hover:bg-amber-50/70 border border-gray-200 hover:border-amber-300 dark:hover:bg-gray-800"
              }`}
            title={isPinned ? "Unpin form (click to unpin from top)" : "Pin form (click to show at the top)"}
          >
            <Pin className={`w-3.5 h-3.5 ${isPinned ? "fill-amber-600 text-amber-600 rotate-45" : ""}`} />
            <span className="hidden sm:inline">{isPinned ? "Pinned" : "Pin"}</span>
          </button>
        </div>

        <div className="flex flex-col sm:flex-row sm:items-center justify-between text-xs text-primary-500 mb-6 gap-4">
          <div className="flex flex-wrap items-center gap-4">
            <div className="flex items-center bg-primary-50 dark:bg-gray-800 px-2 py-1 rounded-md">
              <Users className="w-3.5 h-3.5 mr-1.5 text-primary-600" />
              <span className="font-medium text-primary-700">
                {responseCount}
              </span>
              <span className="ml-1 text-primary-500">responses</span>
            </div>
            {isOwner && (
              <div className="flex items-center gap-1 bg-white dark:bg-gray-900 border border-primary-100 rounded-lg p-0.5">
                <button
                  onClick={(e) => {
                    e.stopPropagation();
                    openEmailInviteModal(formId);
                  }}
                  title="Send Email Invites"
                  className="p-1.5 rounded-md hover:bg-blue-50 transition-colors group relative"
                >
                  <Mail className="w-4 h-4 text-blue-600 group-hover:text-blue-700" />
                  {inviteCounts[formId] > 0 && (
                    <span className="absolute -top-1 -right-1 bg-blue-500 text-white text-[8px] rounded-full w-4 h-4 flex items-center justify-center font-bold">
                      {inviteCounts[formId]}
                    </span>
                  )}
                </button>
                <button
                  onClick={(e) => {
                    e.stopPropagation();
                    openWhatsAppInviteModal(formId);
                  }}
                  title="Send WhatsApp Invites"
                  className="p-1.5 rounded-md hover:bg-green-50 transition-colors group"
                >
                  <MessageCircle className="w-4 h-4 text-green-600 group-hover:text-green-700" />
                </button>
                <button
                  onClick={(e) => {
                    e.stopPropagation();
                    openSMSInviteModal(formId);
                  }}
                  title="Send SMS Invites"
                  className="p-1.5 rounded-md hover:bg-purple-50 transition-colors group"
                >
                  <MessageSquare className="w-4 h-4 text-purple-600 group-hover:text-purple-700" />
                </button>
              </div>
            )}
          </div>
          <div className="flex items-center justify-between sm:justify-end gap-3 w-full sm:w-auto border-t sm:border-t-0 border-primary-50 pt-3 sm:pt-0">
            <div className="relative">
              <button
                onClick={() => setOpenMenuId(openMenuId === formId ? null : formId)}
                className="flex items-center gap-1 px-3 py-1.5 text-sm font-medium text-primary-600 border border-primary-200 rounded-lg hover:bg-primary-50 transition-colors"
              >
                <MoreVertical className="w-4 h-4" />
                <span>Options</span>
              </button>

              {openMenuId === formId && (
                <>
                  <div className="fixed inset-0 z-40" onClick={() => setOpenMenuId(null)} />
                  <div className="fixed z-50 left-4 right-4 sm:absolute sm:left-auto sm:right-0 sm:w-64 top-1/2 -translate-y-1/2 sm:top-10 sm:translate-y-0 bg-white dark:bg-gray-900 rounded-xl shadow-2xl border border-primary-100 py-2 animate-fadeIn overflow-hidden max-h-[80vh] overflow-y-auto">
                    <div className="px-4 py-2 border-b border-primary-50 mb-1 flex items-center justify-between">
                      <span className="text-[10px] font-bold text-primary-400 uppercase tracking-wider">
                        Form Actions
                      </span>
                      <button
                        onClick={() => setOpenMenuId(null)}
                        className="p-1 rounded-lg hover:bg-gray-100 dark:hover:bg-gray-700 text-gray-400 hover:text-gray-600 transition-colors"
                        title="Close"
                      >
                        <X className="w-4 h-4" />
                      </button>
                    </div>

                    {/* Pin / Unpin Action in Menu */}
                    <button
                      onClick={() => {
                        togglePinForm(formId);
                        setOpenMenuId(null);
                      }}
                      className="w-full flex items-center gap-3 px-4 py-2.5 text-sm text-amber-800 hover:bg-amber-50 dark:text-amber-300 dark:hover:bg-amber-900/30 transition-colors border-b border-primary-50"
                    >
                      <div className="p-1.5 bg-amber-100 dark:bg-amber-900/50 rounded-lg">
                        <Pin className={`w-4 h-4 text-amber-600 dark:text-amber-400 ${isPinned ? "fill-amber-600 rotate-45" : ""}`} />
                      </div>
                      <div className="text-left flex-1">
                        <div className="font-semibold text-amber-900 dark:text-amber-100">
                          {isPinned ? "Unpin from Top" : "Pin Form to Top"}
                        </div>
                        <div className="text-[10px] text-amber-600 dark:text-amber-400">
                          {isPinned ? "Remove priority position" : "Keep this form at the top of the list"}
                        </div>
                      </div>
                      {isPinned && (
                        <span className="px-2 py-0.5 bg-amber-500 text-white text-[10px] font-bold rounded-full">
                          Pinned
                        </span>
                      )}
                    </button>

                    {/* If parent form: Add Follow-up Form */}
                    {!isChild && isOwner && canEdit && (
                      <button
                        onClick={() => {
                          setOpenMenuId(null);
                          handleOpenAddFollowUpModal(form, children);
                        }}
                        className="w-full flex items-center gap-3 px-4 py-2.5 text-sm text-purple-700 hover:bg-purple-50 dark:text-purple-300 dark:hover:bg-purple-900/30 transition-colors"
                      >
                        <div className="p-1.5 bg-purple-100 dark:bg-purple-900/50 rounded-lg">
                          <Plus className="w-4 h-4 text-purple-600 dark:text-purple-300" />
                        </div>
                        <div className="text-left flex-1">
                          <div className="font-semibold text-purple-900 dark:text-purple-100">
                            Add Follow-up Form
                          </div>
                          <div className="text-[10px] text-purple-500 dark:text-purple-400">
                            Create or link follow-up {children.length + 1}
                          </div>
                        </div>
                      </button>
                    )}

                    {/* If child form: Unlink from Parent */}
                    {isChild && parentIdForUnlink && (
                      <button
                        onClick={() => {
                          setOpenMenuId(null);
                          handleUnlinkChildForm(parentIdForUnlink, formId, form.title || "");
                        }}
                        className="w-full flex items-center gap-3 px-4 py-2.5 text-sm text-amber-700 hover:bg-amber-50 dark:text-amber-300 dark:hover:bg-amber-900/30 transition-colors"
                      >
                        <div className="p-1.5 bg-amber-100 dark:bg-amber-900/50 rounded-lg">
                          <Unlink className="w-4 h-4 text-amber-600 dark:text-amber-400" />
                        </div>
                        <div className="text-left flex-1">
                          <div className="font-semibold text-amber-900 dark:text-amber-100">
                            Unlink from Parent
                          </div>
                          <div className="text-[10px] text-amber-500 dark:text-amber-400">
                            Detach from {parentTitle || "parent form"}
                          </div>
                        </div>
                      </button>
                    )}

                    {!isChild && isOwner && (
                      <>
                        <button
                          onClick={() => handleManageChildForms(formId)}
                          className="w-full flex items-center gap-3 px-4 py-2.5 text-sm text-primary-700 hover:bg-primary-50 transition-colors"
                        >
                          <div className="p-1.5 bg-primary-50 rounded-lg">
                            <Layers className="w-4 h-4 text-primary-600" />
                          </div>
                          <div className="text-left flex-1">
                            <div className="font-medium">Manage Follow-up Forms</div>
                            <div className="text-[10px] text-primary-500">Link & organize forms</div>
                          </div>
                          {children.length > 0 && (
                            <span className="px-2 py-0.5 bg-primary-600 text-white text-[10px] font-bold rounded-full">
                              {children.length}
                            </span>
                          )}
                        </button>

                        <button
                          onClick={() => handleLinkToParent(formId)}
                          className="w-full flex items-center gap-3 px-4 py-2.5 text-sm text-primary-700 hover:bg-primary-50 transition-colors"
                        >
                          <div className="p-1.5 bg-blue-50 rounded-lg">
                            <Link2 className="w-4 h-4 text-blue-600" />
                          </div>
                          <div className="text-left">
                            <div className="font-medium">Link to Parent</div>
                            <div className="text-[10px] text-primary-500">Connect to existing form</div>
                          </div>
                        </button>
                      </>
                    )}

                    {isOwner && (
                      <button
                        onClick={() => handleToggleViewType(form._id || form.id, form.viewType)}
                        className="w-full flex items-center gap-3 px-4 py-2.5 text-sm text-primary-700 hover:bg-primary-50 transition-colors"
                      >
                        <div className="p-1.5 bg-orange-50 rounded-lg">
                          {form.viewType === "question-wise" ? (
                            <Layout className="w-4 h-4 text-orange-600" />
                          ) : (
                            <Split className="w-4 h-4 text-orange-600" />
                          )}
                        </div>
                        <div className="text-left">
                          <div className="font-medium">
                            {form.viewType === "question-wise" ? "Section-wise View" : "Question-wise View"}
                          </div>
                          <div className="text-[10px] text-primary-500">Change display layout</div>
                        </div>
                      </button>
                    )}

                    {canHideThisForm && (
                      <button
                        onClick={() => {
                          setOpenMenuId(null);
                          handleToggleHide(formId, form.isHidden ?? (form.isVisible === false));
                        }}
                        className="w-full flex items-center gap-3 px-4 py-2.5 text-sm text-primary-700 hover:bg-primary-50 transition-colors"
                      >
                        <div className={`p-1.5 rounded-lg ${(form.isHidden || form.isVisible === false) ? "bg-amber-100" : "bg-slate-100"}`}>
                          {(form.isHidden || form.isVisible === false) ? (
                            <Eye className="w-4 h-4 text-amber-600" />
                          ) : (
                            <EyeOff className="w-4 h-4 text-slate-600" />
                          )}
                        </div>
                        <div className="text-left">
                          <div className="font-medium">
                            {(form.isHidden || form.isVisible === false) ? "Unhide Form" : "Hide Form"}
                          </div>
                          <div className="text-[10px] text-primary-500">
                            {(form.isHidden || form.isVisible === false)
                              ? "Make visible to inspectors & subadmins"
                              : "Hide from inspectors & subadmins"}
                          </div>
                        </div>
                      </button>
                    )}

                    <div className="border-t border-primary-50 my-1"></div>
                    <div className="px-4 py-2">
                      <span className="text-[10px] font-bold text-primary-400 uppercase tracking-wider">
                        Sharing
                      </span>
                    </div>

                    <button
                      onClick={() => handleCopyShareLink(formId)}
                      className="w-full flex items-center gap-3 px-4 py-2.5 text-sm text-primary-700 hover:bg-primary-50 transition-colors"
                    >
                      <div className="p-1.5 bg-green-50 rounded-lg">
                        {copiedId === formId ? (
                          <Check className="w-4 h-4 text-green-600" />
                        ) : (
                          <Link2 className="w-4 h-4 text-green-600" />
                        )}
                      </div>
                      <div className="text-left">
                        <div className="font-medium">
                          {copiedId === formId ? "Link Copied!" : "Copy Form Link"}
                        </div>
                        <div className="text-[10px] text-primary-500">Share with responders</div>
                      </div>
                    </button>

                    {isOwner && (
                      <button
                        onClick={() => openShareAnalyticsModal(formId)}
                        className="w-full flex items-center gap-3 px-4 py-2.5 text-sm text-primary-700 hover:bg-primary-50 transition-colors"
                      >
                        <div className="p-1.5 bg-indigo-50 rounded-lg">
                          <Share2 className="w-4 h-4 text-indigo-600" />
                        </div>
                        <div className="text-left">
                          <div className="font-medium">Share Analytics</div>
                          <div className="text-[10px] text-primary-500">Invite external viewers</div>
                        </div>
                      </button>
                    )}
                  </div>
                </>
              )}
            </div>

            <div className="flex items-center text-primary-500 font-medium text-xs">
              <Calendar className="w-3.5 h-3.5 mr-1.5 text-primary-400" />
              {form.latestResponseAt ? (
                <span title={`Latest entry: ${new Date(form.latestResponseAt).toLocaleString()}`} className="font-semibold text-primary-600 dark:text-primary-300">
                  Active {new Date(form.latestResponseAt).toLocaleDateString()}
                </span>
              ) : form.createdAt ? (
                new Date(form.createdAt).toLocaleDateString()
              ) : (
                "Unknown"
              )}
            </div>
          </div>
        </div>

        <div className="flex flex-col md:flex-row md:items-center md:justify-between gap-3 mb-4">
          <div className="flex flex-wrap items-center gap-1.5 sm:gap-2">
            {(isOwner && (form.isHidden || form.isVisible === false)) ? (
              <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[10px] sm:text-xs font-bold bg-amber-100 text-amber-900 border border-amber-300 dark:bg-amber-950/70 dark:text-amber-200 dark:border-amber-700 shadow-2xs">
                <EyeOff className="w-3 h-3 text-amber-700 dark:text-amber-300" />
                <span>Hidden from Own Staff</span>
              </span>
            ) : (
              <span
                className={`inline-flex items-center px-1.5 py-0.5 sm:px-2 sm:py-1 rounded-full text-[10px] sm:text-xs font-medium ${
                  (isOwner ? form.isVisible : true)
                    ? "bg-green-100 text-green-800"
                    : "bg-yellow-100 text-yellow-800"
                  }`}
              >
                {(isOwner ? form.isVisible : true) ? "Public" : "Private"}
              </span>
            )}

            {/* Informational follow-up badge on parent card */}
            {!isChild && children.length > 0 && (
              <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-semibold bg-purple-100 text-purple-900 border border-purple-300 dark:bg-purple-950/60 dark:text-purple-200 dark:border-purple-700 shadow-xs">
                <GitBranch className="w-3.5 h-3.5 text-purple-700 dark:text-purple-300" />
                <span>Has {children.length} Follow-up{children.length > 1 ? "s" : ""}</span>
              </span>
            )}

            <span
              className={`inline-flex items-center gap-1 px-1.5 py-0.5 sm:px-2 sm:py-1 rounded-full text-[10px] sm:text-xs font-medium ${isLocationEnabled
                ? "bg-blue-100 text-blue-800"
                : "bg-neutral-200 text-neutral-700"
                }`}
            >
              <MapPin className="w-3 h-3" />
              {isLocationEnabled ? "Location Enabled" : "Location Disabled"}
            </span>
            <span
              className={`inline-flex items-center gap-1 px-1.5 py-0.5 sm:px-2.5 sm:py-0.5 rounded-full text-[9px] sm:text-[10px] font-medium border ${form.viewType === "question-wise"
                ? "bg-orange-100 text-orange-800 border-orange-200"
                : "bg-blue-100 text-blue-800 border-blue-200"
                }`}
            >
              {form.viewType === "question-wise" ? (
                <>
                  <Split className="w-2.5 h-2.5 sm:w-3 sm:h-3" />
                  Question-wise
                </>
              ) : (
                <>
                  <Layout className="w-2.5 h-2.5 sm:w-3 sm:h-3" />
                  Section-wise
                </>
              )}
            </span>
          </div>

          {isOwner && (
            <div className="flex items-center gap-2 sm:gap-3">
              {canHideThisForm && (
                <button
                  onClick={() => handleToggleVisibility(formId, form.isVisible)}
                  disabled={visibilityMutation.loading}
                  className={`relative inline-flex h-5 w-9 sm:h-6 sm:w-11 items-center rounded-full transition-colors focus:outline-none focus:ring-2 focus:ring-offset-2 ${form.isVisible
                    ? "bg-green-500 focus:ring-green-500"
                    : "bg-red-500 focus:ring-red-500"
                    } ${visibilityMutation.loading ? "opacity-50 cursor-not-allowed" : "cursor-pointer"}`}
                  title={form.isVisible ? "Visible to all - Click to hide from inspectors & subadmins" : "Hidden - Click to unhide"}
                >
                  <span
                    className={`inline-block h-3 w-3 sm:h-4 sm:w-4 transform rounded-full bg-white transition-transform ${form.isVisible ? "translate-x-5 sm:translate-x-6" : "translate-x-1"
                      }`}
                  />
                </button>
              )}
              <button
                onClick={() => handleToggleLocation(formId, form.locationEnabled)}
                disabled={locationMutation.loading}
                className={`relative inline-flex h-5 w-9 sm:h-6 sm:w-11 items-center rounded-full transition-colors focus:outline-none focus:ring-2 focus:ring-offset-2 ${isLocationEnabled
                  ? "bg-primary-600 focus:ring-primary-600"
                  : "bg-neutral-400 focus:ring-neutral-400"
                  } ${locationMutation.loading ? "opacity-50 cursor-not-allowed" : "cursor-pointer"}`}
                title={isLocationEnabled ? "Location enabled - Click to disable" : "Location disabled - Click to enable"}
              >
                <span
                  className={`inline-block h-3 w-3 sm:h-4 sm:w-4 transform rounded-full bg-white transition-transform ${isLocationEnabled ? "translate-x-5 sm:translate-x-6" : "translate-x-1"
                    }`}
                />
              </button>
              <button
                onClick={() => handleToggleViewType(form._id || form.id, form.viewType)}
                disabled={viewTypeMutation.loading}
                className={`relative inline-flex h-5 w-9 sm:h-6 sm:w-11 items-center rounded-full transition-colors focus:outline-none focus:ring-2 focus:ring-offset-2 ${form.viewType === "question-wise"
                  ? "bg-orange-500 focus:ring-orange-500"
                  : "bg-blue-500 focus:ring-blue-500"
                  } ${viewTypeMutation.loading ? "opacity-50 cursor-not-allowed" : "cursor-pointer"}`}
                title={form.viewType === "question-wise" ? "Question-wise view - Click for Section-wise" : "Section-wise view - Click for Question-wise"}
              >
                <span
                  className={`inline-block h-3 w-3 sm:h-4 sm:w-4 transform rounded-full bg-white transition-transform ${form.viewType === "question-wise" ? "translate-x-5 sm:translate-x-6" : "translate-x-1"
                    }`}
                />
              </button>
            </div>
          )}
        </div>

        <div className="flex flex-col gap-4">
          <div className="flex flex-wrap items-center gap-2">
            {isOwner && (
              <>
                {hasPreviewPermission && (
                  <button
                    onClick={() => navigate(`/forms/${formId}/preview`)}
                    className={`flex-1 sm:flex-none px-3 py-2 text-xs sm:text-sm font-medium text-white rounded-lg transition-colors flex items-center justify-center gap-1.5 shadow-2xs ${
                      isChild
                        ? "bg-purple-600 hover:bg-purple-700"
                        : "bg-emerald-600 hover:bg-emerald-700"
                    }`}
                    title={isChild ? "View Triggered Form" : "View Own Form"}
                  >
                    <Eye className="w-3.5 h-3.5" />
                    <span>View</span>
                  </button>
                )}
                {(canEdit || hasEditPermission) && (
                  <button
                    onClick={() => navigate(`/forms/${formId}/edit`)}
                    className="flex-1 sm:flex-none px-3 py-2 text-xs sm:text-sm font-medium text-white bg-primary-600 rounded-lg transition-colors hover:bg-primary-700 flex items-center justify-center gap-1.5"
                    title="Edit form"
                  >
                    <Edit2 className="w-3.5 h-3.5" />
                    <span>Edit</span>
                  </button>
                )}
                {(hasPreviewPermission || hasResponsePermission || hasDashboardPermission || hasOverallPermission || hasQuestionsPermission || hasSectionsPermission) && (
                  <button
                    onClick={() => navigate(`/forms/${formId}/analytics`)}
                    className="flex-1 sm:flex-none px-3 py-2 text-xs sm:text-sm font-medium text-white bg-primary-600 rounded-lg transition-colors hover:bg-primary-700 flex items-center justify-center gap-1.5"
                    title="View analytics"
                  >
                    <BarChart3 className="w-3.5 h-3.5" />
                    <span>Analytics</span>
                  </button>
                )}
                {(canManage || hasUploadsPermission || hasResponsePermission) && (
                  <button
                    onClick={() => navigate(`/forms/${formId}/uploads`)}
                    className="flex-1 sm:flex-none px-3 py-2 text-xs sm:text-sm font-medium text-white bg-primary-600 rounded-lg transition-colors hover:bg-primary-700 flex items-center justify-center gap-1.5"
                    title="View uploads"
                  >
                    <Folder className="w-3.5 h-3.5" />
                    <span>Uploads</span>
                  </button>
                )}
              </>
            )}

            {!isOwner && (
              <div className="flex flex-wrap gap-2 w-full sm:w-auto">
                {hasPreviewPermission && (
                  <button
                    onClick={() => navigate(`/forms/${formId}/preview`)}
                    className={`flex-1 sm:flex-none px-3 py-2 text-xs sm:text-sm font-medium text-white rounded-lg transition-colors flex items-center justify-center gap-1.5 shadow-2xs ${
                      isChild
                        ? "bg-purple-600 hover:bg-purple-700"
                        : "bg-indigo-600 hover:bg-indigo-700"
                    }`}
                    title={isChild ? "View Triggered Form" : "View Shared Form"}
                  >
                    <Eye className="w-3.5 h-3.5" />
                    <span>View</span>
                  </button>
                )}
                {(canEdit || hasEditPermission) && (
                  <button
                    onClick={() => navigate(`/forms/${formId}/edit`)}
                    className="flex-1 sm:flex-none px-3 py-2 text-xs sm:text-sm font-medium text-white bg-indigo-600 rounded-lg transition-colors hover:bg-indigo-700 flex items-center justify-center gap-1.5"
                    title="Edit Shared Form"
                  >
                    <Edit2 className="w-3.5 h-3.5" />
                    <span>Edit</span>
                  </button>
                )}
                {(hasPreviewPermission || hasResponsePermission || hasDashboardPermission || hasOverallPermission || hasQuestionsPermission || hasSectionsPermission) && (
                  <button
                    onClick={() => navigate(`/forms/${formId}/analytics`)}
                    className="flex-1 sm:flex-none px-3 py-2 text-xs sm:text-sm font-medium text-white bg-indigo-600 rounded-lg transition-colors hover:bg-indigo-700 flex items-center justify-center gap-1.5"
                    title="View Shared Responses"
                  >
                    <List className="w-3.5 h-3.5" />
                    <span>Analytics</span>
                  </button>
                )}
                {(hasUploadsPermission || hasResponsePermission) && (
                  <button
                    onClick={() => navigate(`/forms/${formId}/uploads`)}
                    className="flex-1 sm:flex-none px-3 py-2 text-xs sm:text-sm font-medium text-white bg-indigo-600 rounded-lg transition-colors hover:bg-indigo-700 flex items-center justify-center gap-1.5"
                    title="View Shared Uploads"
                  >
                    <Folder className="w-3.5 h-3.5" />
                    <span>Uploads</span>
                  </button>
                )}
              </div>
            )}

            {/* Duplicate & Delete Actions */}
            {((isOwner && canDelete) || hasDuplicatePermission || hasDeletePermission) && (
              <div className="flex gap-2 w-full sm:w-auto mt-2 sm:mt-0">
                {((isOwner && canEdit) || hasDuplicatePermission) && (
                  <button
                    onClick={() => handleDuplicate(formId)}
                    className="flex-1 sm:flex-none px-3 py-2 text-xs sm:text-sm font-medium text-white bg-primary-600 rounded-lg transition-colors hover:bg-primary-700 flex items-center justify-center gap-1.5"
                    title="Duplicate form"
                    disabled={duplicateMutation.loading}
                  >
                    <Copy className="w-3.5 h-3.5" />
                    <span>Duplicate</span>
                  </button>
                )}
                {((isOwner && canDelete) || hasDeletePermission) && (
                  <button
                    onClick={() => handleDelete(formId, form.title, isOwner, tenantName || undefined)}
                    className="flex-1 sm:flex-none px-3 py-2 text-xs sm:text-sm font-medium text-white bg-red-600 rounded-lg transition-colors hover:bg-red-700 flex items-center justify-center gap-1.5 disabled:opacity-50 disabled:cursor-not-allowed"
                    title={isOwner ? "Delete form permanently" : "Remove shared form from your organization"}
                    disabled={deleteMutation.loading && deletingFormId === formId}
                  >
                    {deleteMutation.loading && deletingFormId === formId ? (
                      <>
                        <div className="w-3.5 h-3.5 border-2 border-white border-t-transparent rounded-full animate-spin" />
                        <span>{isOwner ? "Deleting..." : "Removing..."}</span>
                      </>
                    ) : (
                      <>
                        <Trash2 className="w-3.5 h-3.5" />
                        <span>{isOwner ? "Delete" : "Remove"}</span>
                      </>
                    )}
                  </button>
                )}
              </div>
            )}

            {/* Hide / Unhide Action Button */}
            {canHideThisForm && (
              <button
                onClick={() => handleToggleHide(formId, form.isHidden ?? (form.isVisible === false))}
                disabled={visibilityMutation.loading}
                className={`flex-1 sm:flex-none px-3 py-2 text-xs sm:text-sm font-medium text-white rounded-lg transition-colors flex items-center justify-center gap-1.5 ${
                  (form.isHidden || form.isVisible === false)
                    ? "bg-amber-600 hover:bg-amber-700 shadow-xs"
                    : "bg-slate-700 hover:bg-slate-800 dark:bg-slate-600 dark:hover:bg-slate-500"
                } ${visibilityMutation.loading ? "opacity-50 cursor-not-allowed" : ""}`}
                title={(form.isHidden || form.isVisible === false) ? "Hidden from inspectors & subadmins - Click to Unhide" : "Hide form - prevents inspectors & subadmins from seeing or accessing it"}
              >
                {(form.isHidden || form.isVisible === false) ? (
                  <>
                    <Eye className="w-3.5 h-3.5" />
                    <span>Unhide</span>
                  </>
                ) : (
                  <>
                    <EyeOff className="w-3.5 h-3.5" />
                    <span>Hide</span>
                  </>
                )}
              </button>
            )}
          </div>
        </div>
      </div>
    );
  };

  return (
    <div className="p-6 space-y-6">
      <input
        ref={fileInputRef}
        type="file"
        accept=".xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
        className="hidden"
        onChange={handleFileInputChange}
      />
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div>
          <h1 className="text-xl sm:text-2xl font-bold text-primary-800">
            Service Analytics
          </h1>
          <p className="text-xs sm:text-sm text-primary-600">
            Create, edit, and analyze service request forms
          </p>
        </div>
        <div className="w-full sm:w-auto">
          {/* Only show action buttons for users who have permissions or are admin/superadmin */}
          {(userRole === 'admin' || userRole === 'superadmin' || canManage) && (
            <>
              {/* --- MOBILE VIEW: Single Compact Actions Dropdown --- */}
              <div className="relative w-full sm:hidden" ref={mobileActionsDropdownRef}>
                <button
                  type="button"
                  onClick={() => setIsMobileActionsOpen(!isMobileActionsOpen)}
                  className="btn-secondary w-full flex items-center justify-between px-3.5 py-2 text-xs font-semibold rounded-lg bg-white dark:bg-gray-800 border border-neutral-200 dark:border-gray-700 shadow-xs"
                >
                  <div className="flex items-center text-primary-700 dark:text-primary-300">
                    <SlidersHorizontal className="w-3.5 h-3.5 mr-2 text-primary-600 dark:text-primary-400" />
                    <span>Form Actions & Tools</span>
                  </div>
                  <ChevronDown
                    className={`w-3.5 h-3.5 text-primary-500 transition-transform ${isMobileActionsOpen ? "rotate-180" : ""
                      }`}
                  />
                </button>

                {isMobileActionsOpen && (
                  <div className="absolute top-full left-0 right-0 mt-1.5 bg-white dark:bg-gray-900 rounded-xl shadow-2xl border border-neutral-200 dark:border-gray-700 p-2 z-50 animate-fadeIn space-y-1">
                    {/* Create New Service Form */}
                    {(userRole === 'admin' || userRole === 'superadmin' || canCreateServiceForm) && (
                      <button
                        type="button"
                        onClick={() => {
                          setIsMobileActionsOpen(false);
                          navigate("/forms/create", { state: { mode: "create" } });
                        }}
                        className="w-full flex items-center px-3 py-2 rounded-lg text-left bg-primary-50/80 dark:bg-primary-900/40 text-primary-700 dark:text-primary-300 hover:bg-primary-100 transition-colors"
                      >
                        <div className="p-1.5 bg-primary-600 text-white rounded-md mr-2.5 shrink-0">
                          <PlusCircle className="w-3.5 h-3.5" />
                        </div>
                        <div className="flex-1 min-w-0">
                          <div className="text-xs font-bold text-primary-800 dark:text-primary-100">
                            Create New Service Form
                          </div>
                          <div className="text-[10px] text-primary-600 dark:text-primary-400 truncate">
                            Design a new inspection form
                          </div>
                        </div>
                      </button>
                    )}

                    {/* Summary Box */}
                    <button
                      type="button"
                      onClick={() => {
                        setIsMobileActionsOpen(false);
                        navigate("/forms/analytics/summary");
                      }}
                      className="w-full flex items-center px-3 py-2 rounded-lg text-left hover:bg-gray-50 dark:hover:bg-gray-800 transition-colors"
                    >
                      <div className="p-1.5 bg-blue-50 dark:bg-blue-900/40 text-blue-600 dark:text-blue-400 rounded-md mr-2.5 shrink-0">
                        <BarChart3 className="w-3.5 h-3.5" />
                      </div>
                      <div className="flex-1 min-w-0">
                        <div className="text-xs font-semibold text-gray-800 dark:text-gray-200">
                          Summary Box
                        </div>
                        <div className="text-[10px] text-gray-500 truncate">
                          Inspector performance & daily trends
                        </div>
                      </div>
                    </button>

                    {/* Download Template Accordion */}
                    {(userRole === 'admin' || userRole === 'superadmin' || canDownloadTemplate) && (
                      <div className="border-t border-b border-gray-100 dark:border-gray-800 py-0.5">
                        <button
                          type="button"
                          onClick={() => setIsMobileTemplatesOpen(!isMobileTemplatesOpen)}
                          className="w-full flex items-center justify-between px-3 py-2 rounded-lg text-left hover:bg-gray-50 dark:hover:bg-gray-800 transition-colors"
                        >
                          <div className="flex items-center min-w-0">
                            <div className="p-1.5 bg-indigo-50 dark:bg-indigo-900/40 text-indigo-600 dark:text-indigo-400 rounded-md mr-2.5 shrink-0">
                              <Download className="w-3.5 h-3.5" />
                            </div>
                            <div className="min-w-0">
                              <div className="text-xs font-semibold text-gray-800 dark:text-gray-200">
                                Download Import Template
                              </div>
                              <div className="text-[10px] text-gray-500 truncate">
                                Select Excel schema template
                              </div>
                            </div>
                          </div>
                          <ChevronDown
                            className={`w-3.5 h-3.5 text-gray-400 shrink-0 transition-transform ${isMobileTemplatesOpen ? "rotate-180" : ""
                              }`}
                          />
                        </button>

                        {isMobileTemplatesOpen && (
                          <div className="pl-9 pr-2 py-1 space-y-1 bg-gray-50 dark:bg-gray-800/40 rounded-lg mt-1">
                            {templateOptions.map((template) => (
                              <button
                                key={template.id}
                                type="button"
                                onClick={() => {
                                  handleTemplateSelect(template);
                                  setIsMobileActionsOpen(false);
                                  setIsMobileTemplatesOpen(false);
                                }}
                                className="w-full text-left py-1.5 px-2 text-[11px] font-medium text-primary-700 dark:text-primary-300 hover:text-primary-900 flex items-center justify-between rounded hover:bg-primary-50 dark:hover:bg-primary-900/30"
                              >
                                <span className="truncate">{template.label} Template</span>
                                <Download className="w-3 h-3 text-gray-400 shrink-0 ml-1" />
                              </button>
                            ))}
                          </div>
                        )}
                      </div>
                    )}

                    {/* Import Form (Excel) */}
                    {(userRole === 'admin' || userRole === 'superadmin' || canImportExcel) && (
                      <button
                        type="button"
                        onClick={() => {
                          setIsMobileActionsOpen(false);
                          handleImportClick();
                        }}
                        disabled={isImporting}
                        className="w-full flex items-center px-3 py-2 rounded-lg text-left hover:bg-gray-50 dark:hover:bg-gray-800 transition-colors"
                      >
                        <div className="p-1.5 bg-green-50 dark:bg-green-900/40 text-green-600 dark:text-green-400 rounded-md mr-2.5 shrink-0">
                          <Upload className="w-3.5 h-3.5" />
                        </div>
                        <div className="flex-1 min-w-0">
                          <div className="text-xs font-semibold text-gray-800 dark:text-gray-200">
                            {isImporting ? "Importing..." : "Import Form (Excel)"}
                          </div>
                          <div className="text-[10px] text-gray-500 truncate">
                            Upload form schema from workbook
                          </div>
                        </div>
                      </button>
                    )}

                    {/* Bulk Import Responses & History (if permitted) */}
                    {canBulkSelectResponses && (
                      <>
                        <button
                          type="button"
                          onClick={() => {
                            setIsMobileActionsOpen(false);
                            setIsAnswerTemplateOpen(true);
                          }}
                          className="w-full flex items-center px-3 py-2 rounded-lg text-left hover:bg-gray-50 dark:hover:bg-gray-800 transition-colors"
                        >
                          <div className="p-1.5 bg-amber-50 dark:bg-amber-900/40 text-amber-600 dark:text-amber-400 rounded-md mr-2.5 shrink-0">
                            <Upload className="w-3.5 h-3.5" />
                          </div>
                          <div className="flex-1 min-w-0">
                            <div className="text-xs font-semibold text-gray-800 dark:text-gray-200">
                              Bulk Import Responses
                            </div>
                            <div className="text-[10px] text-gray-500 truncate">
                              Upload historical responses
                            </div>
                          </div>
                        </button>

                        <button
                          type="button"
                          onClick={() => {
                            setIsMobileActionsOpen(false);
                            setIsHistoryModalOpen(true);
                          }}
                          className="w-full flex items-center px-3 py-2 rounded-lg text-left hover:bg-gray-50 dark:hover:bg-gray-800 transition-colors"
                        >
                          <div className="p-1.5 bg-purple-50 dark:bg-purple-900/40 text-purple-600 dark:text-purple-400 rounded-md mr-2.5 shrink-0">
                            <History className="w-3.5 h-3.5" />
                          </div>
                          <div className="flex-1 min-w-0">
                            <div className="text-xs font-semibold text-gray-800 dark:text-gray-200">
                              Import History
                            </div>
                            <div className="text-[10px] text-gray-500 truncate">
                              View uploads & activity history
                            </div>
                          </div>
                        </button>
                      </>
                    )}
                  </div>
                )}
              </div>

              {/* --- DESKTOP VIEW: Full Horizontal Action Buttons --- */}
              <div className="hidden sm:flex sm:items-center gap-2">
                {/* Summary Box Button */}
                <button
                  onClick={() => navigate('/forms/analytics/summary')}
                  className="btn-secondary flex items-center justify-center px-4 py-2 bg-gradient-to-r from-blue-50 to-indigo-50 hover:from-blue-100 hover:to-indigo-100 border border-blue-200 dark:border-blue-800 text-blue-700 dark:text-blue-300 text-sm font-semibold rounded-lg transition-all whitespace-nowrap"
                  title="View Inspector TVS performance, BIW quality defects & daily trend summary"
                >
                  <BarChart3 className="w-4 h-4 mr-2 text-blue-600 dark:text-blue-400" />
                  Summary Box
                </button>

                {/* Recycle Bin Button (Last 30 Days) */}
                {(userRole === 'admin' || userRole === 'subadmin' || userRole === 'superadmin') && (
                  <button
                    onClick={() => { setRecycleBinOpen(true); fetchRecycleBin(); }}
                    className="btn-secondary flex items-center justify-center px-3.5 py-2 bg-amber-50 hover:bg-amber-100 border border-amber-200 dark:border-amber-800 text-amber-800 dark:text-amber-300 text-sm font-semibold rounded-lg transition-all whitespace-nowrap"
                    title="Restore deleted forms from the last 30 days"
                  >
                    <Trash2 className="w-4 h-4 mr-1.5 text-amber-600 dark:text-amber-400" />
                    Recycle Bin
                    {recycleBinForms.length > 0 && (
                      <span className="ml-1.5 px-1.5 py-0.5 text-[11px] font-bold rounded-full bg-amber-600 text-white">
                        {recycleBinForms.length}
                      </span>
                    )}
                  </button>
                )}

                {/* Download Template - admins always see this, others need permission */}
                {(userRole === 'admin' || userRole === 'superadmin' || canDownloadTemplate) && (
                  <div
                    className="relative sm:w-auto"
                    ref={templateDropdownRef}
                  >
                    <button
                      onClick={toggleTemplateDropdown}
                      className="btn-secondary flex items-center justify-center sm:min-w-[240px]"
                    >
                      <Download className="w-4 h-4 mr-2" />
                      <span className="truncate">
                        {selectedTemplate
                          ? `Download ${selectedTemplate.label} Template`
                          : "Download Import Template"}
                      </span>
                      <ChevronDown
                        className={`w-4 h-4 ml-2 flex-shrink-0 transition-transform ${isTemplateDropdownOpen ? "rotate-180" : ""}`}
                      />
                    </button>

                    {/* Dropdown Menu */}
                    {isTemplateDropdownOpen && (
                      <div className="absolute top-full left-0 mt-1 sm:w-72 bg-white dark:bg-gray-900 rounded-lg shadow-xl border border-primary-200 py-2 z-50 animate-fadeIn">
                        <div className="px-4 py-2 border-b border-primary-100">
                          <p className="text-xs font-medium text-primary-700">
                            Select Template Type:
                          </p>
                        </div>

                        {templateOptions.map((template) => (
                          <button
                            key={template.id}
                            onClick={() => handleTemplateSelect(template)}
                            className={`w-full flex flex-col items-start px-4 py-3 text-left hover:bg-primary-50 transition-colors ${selectedTemplate?.id === template.id ? "bg-primary-50 border-l-4 border-primary-600" : ""}`}
                          >
                            <div className="flex items-center w-full">
                              <div
                                className={`p-1.5 rounded-lg mr-3 ${selectedTemplate?.id === template.id ? "bg-primary-100" : "bg-primary-50"}`}
                              >
                                {template.id === "flat" ? (
                                  <Layers className="w-4 h-4 text-primary-600" />
                                ) : template.id === "bulk-response" ? (
                                  <Upload className="w-4 h-4 text-green-600" />
                                ) : (
                                  <Layers className="w-4 h-4 text-purple-600" />
                                )}
                              </div>
                              <div className="flex-1">
                                <div className="font-medium text-primary-800 text-sm">
                                  {template.label}
                                </div>
                                <div className="text-[10px] text-primary-600 mt-0.5">
                                  {template.description}
                                </div>
                              </div>
                              {selectedTemplate?.id === template.id && (
                                <Check className="w-4 h-4 text-primary-600 ml-2" />
                              )}
                            </div>
                          </button>
                        ))}

                        <div className="px-4 py-2 border-t border-primary-100 mt-1">
                          <p className="text-[10px] text-primary-500">
                            {selectedTemplate?.id === "flat"
                              ? "Each question can have unlimited main-level follow-ups"
                              : "Supports hierarchical follow-up questions with nesting"}
                          </p>
                        </div>
                      </div>
                    )}
                  </div>
                )}

                {/* Import Form (Excel) - admins always see this, others need permission */}
                {(userRole === 'admin' || userRole === 'superadmin' || canImportExcel) && (
                  <button
                    onClick={handleImportClick}
                    className="btn-secondary flex items-center justify-center sm:w-auto"
                    disabled={isImporting}
                  >
                    <Upload className="w-4 h-4 mr-2" />
                    {isImporting ? "Importing..." : "Import Form (Excel)"}
                  </button>
                )}

                {canBulkSelectResponses && (
                  <>
                    <button
                      onClick={() => setIsAnswerTemplateOpen(true)}
                      className="btn-secondary flex items-center justify-center sm:w-auto"
                      title="Bulk import responses for a form"
                    >
                      <Upload className="w-4 h-4 mr-2" />
                      Bulk Import Responses
                    </button>

                    <button
                      onClick={() => setIsHistoryModalOpen(true)}
                      className="btn-secondary flex items-center justify-center sm:w-auto text-blue-600 dark:text-blue-400 hover:text-blue-700 dark:hover:text-blue-300"
                      title="View Bulk Import & Activity Timeline History"
                    >
                      <History className="w-4 h-4 mr-2" />
                      Import History
                    </button>
                  </>
                )}

                {/* Create New Service Form - admins always see this, others need permission */}
                {(userRole === 'admin' || userRole === 'superadmin' || canCreateServiceForm) && (
                  <button
                    onClick={() =>
                      navigate("/forms/create", { state: { mode: "create" } })
                    }
                    className="btn-primary flex items-center justify-center sm:w-auto"
                  >
                    <PlusCircle className="w-4 h-4 mr-2" />
                    Create New Service Form
                  </button>
                )}
              </div>
            </>
          )}
        </div>
      </div>

      {/* Stats cards - always show for admins, others need permission */}
      {(userRole === 'admin' || userRole === 'superadmin' || canViewDashboard || canViewOverall) && (
        <div className="grid grid-cols-3 gap-2 sm:gap-6">
          <div className="card p-2 sm:p-6">
            <div className="flex flex-col sm:flex-row items-center sm:items-center text-center sm:text-left">
              <div className="p-1.5 sm:p-3 bg-primary-50 dark:bg-primary-900/30 rounded-lg mb-1 sm:mb-0 sm:mr-4 shrink-0">
                <FileText className="w-4 h-4 sm:w-6 sm:h-6 text-primary-600 dark:text-primary-400" />
              </div>
              <div className="min-w-0">
                <div className="text-base sm:text-2xl font-bold sm:font-medium text-primary-600 dark:text-primary-400 leading-tight">
                  {totalForms}
                </div>
                <div className="text-[10px] sm:text-sm text-primary-500 dark:text-primary-400 font-medium leading-tight mt-0.5">Total Forms</div>
              </div>
            </div>
          </div>
          <div className="card p-2 sm:p-6">
            <div className="flex flex-col sm:flex-row items-center sm:items-center text-center sm:text-left">
              <div className="p-1.5 sm:p-3 bg-primary-50 dark:bg-primary-900/30 rounded-lg mb-1 sm:mb-0 sm:mr-4 shrink-0">
                <Users className="w-4 h-4 sm:w-6 sm:h-6 text-primary-600 dark:text-primary-400" />
              </div>
              <div className="min-w-0">
                <div className="text-base sm:text-2xl font-bold sm:font-medium text-primary-600 dark:text-primary-400 leading-tight">
                  {totalResponses}
                </div>
                <div className="text-[10px] sm:text-sm text-primary-500 dark:text-primary-400 font-medium leading-tight mt-0.5">Total Responses</div>
              </div>
            </div>
          </div>
          <div className="card p-2 sm:p-6">
            <div className="flex flex-col sm:flex-row items-center sm:items-center text-center sm:text-left">
              <div className="p-1.5 sm:p-3 bg-primary-50 dark:bg-primary-900/30 rounded-lg mb-1 sm:mb-0 sm:mr-4 shrink-0">
                <Layers className="w-4 h-4 sm:w-6 sm:h-6 text-primary-600 dark:text-primary-400" />
              </div>
              <div className="min-w-0">
                <div className="text-base sm:text-2xl font-bold sm:font-medium text-primary-600 dark:text-primary-400 leading-tight">
                  {Object.keys(groupedForms).length}
                </div>
                <div className="text-[10px] sm:text-sm text-primary-500 dark:text-primary-400 font-medium leading-tight mt-0.5">Form Groups</div>
              </div>
            </div>
          </div>
        </div>
      )}

      <div className="relative">
        <Search className="absolute left-3 top-1/2 transform -translate-y-1/2 text-primary-400 w-4 h-4" />
        <input
          type="text"
          placeholder="Search service forms..."
          value={searchTerm}
          onChange={(e) => setSearchTerm(e.target.value)}
          className="pl-10 input-field"
        />
      </div>

      {loading && forms.length > 0 && (
        <div className="inline-flex items-center gap-2 px-3 py-1 bg-blue-50/80 border border-blue-200 text-blue-700 text-xs font-semibold rounded-lg animate-pulse shadow-2xs">
          <RefreshCw className="w-3.5 h-3.5 animate-spin text-blue-600" />
          Syncing latest forms in background...
        </div>
      )}

      {filteredForms.length === 0 ? (
        loading ? (
          <div className="space-y-4 animate-pulse">
            {[1, 2, 3, 4].map((i) => (
              <div key={i} className="card p-6 bg-white dark:bg-gray-800 border border-gray-200 dark:border-gray-700">
                <div className="h-5 w-48 bg-gray-200 dark:bg-gray-700 rounded mb-3"></div>
                <div className="h-3 w-72 bg-gray-100 dark:bg-gray-700/60 rounded mb-4"></div>
                <div className="flex gap-2">
                  <div className="h-8 w-20 bg-gray-200 dark:bg-gray-700 rounded-lg"></div>
                  <div className="h-8 w-20 bg-gray-200 dark:bg-gray-700 rounded-lg"></div>
                </div>
              </div>
            ))}
          </div>
        ) : (
          <div className="text-center py-12 bg-white dark:bg-gray-900 rounded-lg border border-neutral-200 dark:border-gray-700">
            <FileText className="w-12 h-12 text-primary-300 mx-auto mb-4" />
            <h3 className="text-lg font-medium text-primary-600 mb-2">
              {searchTerm
                ? "No service forms found"
                : "No service forms available"}
            </h3>
            <p className="text-primary-500 mb-6">
              {searchTerm ? "Try adjusting your search criteria" : "You don't have permission to view any forms or no forms have been created yet."}
            </p>
            {!searchTerm && (userRole === 'admin' || userRole === 'superadmin' || canCreateServiceForm) && (
              <button
                onClick={() => navigate("/forms/create")}
                className="btn-primary"
              >
                <PlusCircle className="w-4 h-4 mr-2" />
                Create Your First Form            </button>
            )}
          </div>
        )
      ) : (
        <div className="space-y-6">
          {sortedGroupedForms.map(({ parent, children }) => {
            if (!parent) return null;
            const parentKey = parent._id || parent.id;

            return (
              <React.Fragment key={parentKey}>
                {/* Parent Form Card */}
                {renderFormCard(parent, { isChild: false, children })}

                {/* Child Follow-up Form Cards (Full normal form size, right under parent) */}
                {children.map((child) => {
                  const childKey = child._id || child.id;
                  return (
                    <React.Fragment key={childKey}>
                      {renderFormCard(child, { isChild: true, parentForm: parent })}
                    </React.Fragment>
                  );
                })}
              </React.Fragment>
            );
          })}
        </div>
      )}

      <AnswerTemplateImport
        isOpen={isAnswerTemplateOpen}
        onClose={() => setIsAnswerTemplateOpen(false)}
        onSuccess={() => {
          refetchForms();
        }}
      />

      <ImportHistoryModal
        isOpen={isHistoryModalOpen}
        onClose={() => setIsHistoryModalOpen(false)}
      />

      {isPreviewOpen && previewFormData && (
        <div className="fixed inset-0 bg-black bg-opacity-50 z-50 flex items-center justify-center p-4">
          <div className="bg-white dark:bg-gray-900 rounded-lg shadow-xl max-w-4xl w-full max-h-[95vh] overflow-y-auto">
            <div className="sticky top-0 bg-white dark:bg-gray-900 border-b border-gray-200 dark:border-gray-700 p-6 flex items-center justify-between">
              <div>
                <h2 className="text-xl font-bold text-primary-800 dark:text-primary-100">
                  Edit Imported Form
                </h2>
                <p className="text-sm text-primary-600 dark:text-primary-400">
                  Modify form details and then save
                </p>
              </div>
              <button
                onClick={handleCancelImport}
                className="p-1 hover:bg-gray-100 dark:hover:bg-gray-800 rounded-lg transition-colors"
              >
                <X className="w-6 h-6 text-gray-500" />
              </button>
            </div>

            <div className="p-6 space-y-6">
              <div className="space-y-4">
                <div>
                  <label className="block text-sm font-medium text-primary-700 dark:text-primary-300 mb-2">
                    Form Title
                  </label>
                  <input
                    type="text"
                    value={previewFormData.title || ""}
                    onChange={(e) =>
                      setPreviewFormData({
                        ...previewFormData,
                        title: e.target.value,
                      })
                    }
                    className="w-full px-3 py-2 border border-gray-300 dark:border-gray-600 rounded-lg bg-white dark:bg-gray-800 text-gray-900 dark:text-gray-100 focus:outline-none focus:border-primary-500"
                    placeholder="Enter form title"
                  />
                </div>

                <div>
                  <label className="block text-sm font-medium text-primary-700 dark:text-primary-300 mb-2">
                    Description
                  </label>
                  <textarea
                    value={previewFormData.description || ""}
                    onChange={(e) =>
                      setPreviewFormData({
                        ...previewFormData,
                        description: e.target.value,
                      })
                    }
                    rows={3}
                    className="w-full px-3 py-2 border border-gray-300 dark:border-gray-600 rounded-lg bg-white dark:bg-gray-800 text-gray-900 dark:text-gray-100 focus:outline-none focus:border-primary-500"
                    placeholder="Enter form description (optional)"
                  />
                </div>

                <div className="grid grid-cols-2 gap-4">
                  <div>
                    <label className="block text-sm font-medium text-primary-700 dark:text-primary-300 mb-2">
                      Sections
                    </label>
                    <p className="text-gray-800 dark:text-gray-200 bg-gray-50 dark:bg-gray-800 p-3 rounded-lg font-medium">
                      {previewFormData.sections?.length || 0} section(s)
                    </p>
                  </div>
                  <div>
                    <label className="block text-sm font-medium text-primary-700 dark:text-primary-300 mb-2">
                      Total Questions
                    </label>
                    <p className="text-gray-800 dark:text-gray-200 bg-gray-50 dark:bg-gray-800 p-3 rounded-lg font-medium">
                      {previewFormData.sections?.reduce(
                        (sum, s) => sum + (s.questions?.length || 0),
                        0,
                      ) || 0}{" "}
                      question(s)
                    </p>
                  </div>
                </div>

                {previewFormData.sections &&
                  previewFormData.sections.length > 0 && (
                    <div>
                      <label className="block text-sm font-medium text-primary-700 dark:text-primary-300 mb-3">
                        Sections & Questions
                      </label>
                      <div className="space-y-3 max-h-96 overflow-y-auto border border-gray-200 dark:border-gray-700 rounded-lg p-3 bg-gray-50 dark:bg-gray-800">
                        {previewFormData.sections.map((section, idx) => (
                          <div
                            key={idx}
                            className="bg-white dark:bg-gray-900 p-4 rounded-lg border border-gray-200 dark:border-gray-700"
                          >
                            <div className="mb-3">
                              <label className="text-xs font-medium text-primary-600 dark:text-primary-400 block mb-1">
                                Section {idx + 1} Title
                              </label>
                              <input
                                type="text"
                                value={section.title || ""}
                                onChange={(e) => {
                                  const updatedSections = [
                                    ...(previewFormData.sections || []),
                                  ];
                                  updatedSections[idx] = {
                                    ...updatedSections[idx],
                                    title: e.target.value,
                                  };
                                  setPreviewFormData({
                                    ...previewFormData,
                                    sections: updatedSections,
                                  });
                                }}
                                className="w-full px-2 py-1 text-sm border border-gray-300 dark:border-gray-600 rounded bg-white dark:bg-gray-800 text-gray-900 dark:text-gray-100 focus:outline-none focus:border-primary-500"
                              />
                            </div>
                            <div className="text-sm text-gray-600 dark:text-gray-400 space-y-1">
                              <p className="font-medium">
                                Questions ({section.questions?.length || 0}):
                              </p>
                              {section.questions &&
                                section.questions.length > 0 ? (
                                <ul className="space-y-1 ml-2">
                                  {section.questions.map((q, qIdx) => (
                                    <li
                                      key={qIdx}
                                      className="text-xs text-gray-600 dark:text-gray-400 flex items-start"
                                    >
                                      <span className="mr-2">•</span>
                                      <span className="break-words">
                                        {q.text || `Question ${qIdx + 1}`}
                                      </span>
                                    </li>
                                  ))}
                                </ul>
                              ) : (
                                <p className="text-xs text-gray-500 ml-2">
                                  No questions
                                </p>
                              )}
                            </div>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}
              </div>

              <div className="flex gap-3 pt-4 border-t border-gray-200 dark:border-gray-700">
                <button
                  onClick={handleCancelImport}
                  disabled={isSavingForm}
                  className="flex-1 px-4 py-2 bg-gray-200 dark:bg-gray-700 text-gray-800 dark:text-white rounded-lg hover:bg-gray-300 dark:hover:bg-gray-600 transition-colors font-medium disabled:opacity-50 disabled:cursor-not-allowed"
                >
                  Cancel
                </button>
                <button
                  onClick={handleConfirmImport}
                  disabled={isSavingForm || !previewFormData.title?.trim()}
                  className="flex-1 px-4 py-2 bg-primary-600 text-white rounded-lg hover:bg-primary-700 transition-colors font-medium disabled:opacity-50 disabled:cursor-not-allowed flex items-center justify-center gap-2"
                >
                  {isSavingForm ? (
                    <>
                      <div className="animate-spin rounded-full h-4 w-4 border-b-2 border-white"></div>
                      Saving...
                    </>
                  ) : (
                    <>
                      <Save className="w-4 h-4" />
                      Save Form
                    </>
                  )}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Add Follow-up Modal */}
      {addFollowUpModalOpen && targetParentForm && (
        <div className="fixed inset-0 bg-black/60 backdrop-blur-sm z-50 flex items-center justify-center p-4">
          <div className="bg-white dark:bg-gray-900 rounded-2xl shadow-2xl max-w-xl w-full border border-purple-100 dark:border-gray-800 overflow-hidden animate-fadeIn">
            {/* Modal Header */}
            <div className="p-5 bg-gradient-to-r from-purple-600 to-indigo-600 text-white flex items-center justify-between">
              <div className="flex items-center space-x-3">
                <div className="p-2.5 bg-white/20 backdrop-blur-md rounded-xl">
                  <GitBranch className="w-5 h-5 text-white" />
                </div>
                <div>
                  <h3 className="text-lg font-bold">Add Follow-up Form</h3>
                  <p className="text-xs text-purple-100">
                    Target Form: <span className="font-semibold text-white">{targetParentForm.title}</span>
                  </p>
                </div>
              </div>
              <button
                onClick={() => setAddFollowUpModalOpen(false)}
                className="p-1.5 hover:bg-white/20 rounded-lg transition-colors text-white/80 hover:text-white"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {/* Modal Tabs */}
            <div className="flex border-b border-gray-200 dark:border-gray-800 px-6 pt-3 bg-gray-50/50 dark:bg-gray-900/50">
              <button
                onClick={() => setActiveFollowUpTab("create")}
                className={`pb-3 px-4 text-xs font-semibold border-b-2 transition-all flex items-center gap-2 ${activeFollowUpTab === "create"
                  ? "border-purple-600 text-purple-700 dark:text-purple-400"
                  : "border-transparent text-gray-500 hover:text-gray-700"
                  }`}
              >
                <Sparkles className="w-4 h-4" />
                Create New Follow-up
              </button>
              <button
                onClick={() => setActiveFollowUpTab("link")}
                className={`pb-3 px-4 text-xs font-semibold border-b-2 transition-all flex items-center gap-2 ${activeFollowUpTab === "link"
                  ? "border-purple-600 text-purple-700 dark:text-purple-400"
                  : "border-transparent text-gray-500 hover:text-gray-700"
                  }`}
              >
                <Link2 className="w-4 h-4" />
                Link Existing Form
              </button>
            </div>

            {/* Modal Content */}
            <div className="p-6 space-y-5 max-h-[75vh] overflow-y-auto">
              {activeFollowUpTab === "create" ? (
                <>
                  {/* Sequence & Preset Selection */}
                  <div className="bg-purple-50/70 dark:bg-purple-950/30 border border-purple-200 dark:border-purple-800 rounded-xl p-4 space-y-3">
                    <div className="flex items-center justify-between">
                      <span className="text-xs font-bold text-purple-900 dark:text-purple-200 uppercase tracking-wider flex items-center gap-1.5">
                        <Sparkles className="w-3.5 h-3.5 text-purple-600" />
                        Follow-up Sequence & Preset Names
                      </span>
                      <div className="flex items-center space-x-1.5 bg-white dark:bg-gray-800 px-2 py-1 rounded-lg border border-purple-200 dark:border-purple-700 shadow-sm">
                        <span className="text-xs font-medium text-gray-500 mr-1">Seq:</span>
                        <button
                          type="button"
                          onClick={() => handleSequenceChange(followUpSequenceNumber - 1)}
                          disabled={followUpSequenceNumber <= 1}
                          className="w-5 h-5 flex items-center justify-center rounded bg-gray-100 hover:bg-gray-200 dark:bg-gray-700 text-gray-700 dark:text-gray-200 text-xs font-bold disabled:opacity-40"
                        >
                          -
                        </button>
                        <span className="text-xs font-bold px-1.5 text-purple-700 dark:text-purple-300">
                          {followUpSequenceNumber}
                        </span>
                        <button
                          type="button"
                          onClick={() => handleSequenceChange(followUpSequenceNumber + 1)}
                          className="w-5 h-5 flex items-center justify-center rounded bg-gray-100 hover:bg-gray-200 dark:bg-gray-700 text-gray-700 dark:text-gray-200 text-xs font-bold"
                        >
                          +
                        </button>
                      </div>
                    </div>

                    {/* Presets Chips */}
                    <div className="grid grid-cols-2 gap-2 pt-1">
                      <button
                        type="button"
                        onClick={() => handleApplyPreset("standard")}
                        className={`px-3 py-2 rounded-lg text-xs font-medium text-left border transition-all cursor-pointer ${selectedPresetFormat === "standard"
                          ? "bg-purple-600 text-white border-purple-600 shadow-sm"
                          : "bg-white dark:bg-gray-800 text-gray-700 dark:text-gray-200 border-gray-200 dark:border-gray-700 hover:border-purple-400"
                          }`}
                      >
                        <div className="text-[10px] opacity-75 font-semibold">Standard</div>
                        <div className="font-semibold truncate">Follow up {followUpSequenceNumber}</div>
                      </button>

                      <button
                        type="button"
                        onClick={() => handleApplyPreset("xFormat")}
                        className={`px-3 py-2 rounded-lg text-xs font-medium text-left border transition-all cursor-pointer ${selectedPresetFormat === "xFormat"
                          ? "bg-purple-600 text-white border-purple-600 shadow-sm"
                          : "bg-white dark:bg-gray-800 text-gray-700 dark:text-gray-200 border-gray-200 dark:border-gray-700 hover:border-purple-400"
                          }`}
                      >
                        <div className="text-[10px] opacity-75 font-semibold">x-Format</div>
                        <div className="font-semibold truncate">Follow up x{followUpSequenceNumber}</div>
                      </button>

                      <button
                        type="button"
                        onClick={() => handleApplyPreset("ordinal")}
                        className={`px-3 py-2 rounded-lg text-xs font-medium text-left border transition-all cursor-pointer ${selectedPresetFormat === "ordinal"
                          ? "bg-purple-600 text-white border-purple-600 shadow-sm"
                          : "bg-white dark:bg-gray-800 text-gray-700 dark:text-gray-200 border-gray-200 dark:border-gray-700 hover:border-purple-400"
                          }`}
                      >
                        <div className="text-[10px] opacity-75 font-semibold">Ordinal Format</div>
                        <div className="font-semibold truncate">{getOrdinal(followUpSequenceNumber)} Follow-up</div>
                      </button>

                      <button
                        type="button"
                        onClick={() => handleApplyPreset("child")}
                        className={`px-3 py-2 rounded-lg text-xs font-medium text-left border transition-all cursor-pointer ${selectedPresetFormat === "child"
                          ? "bg-purple-600 text-white border-purple-600 shadow-sm"
                          : "bg-white dark:bg-gray-800 text-gray-700 dark:text-gray-200 border-gray-200 dark:border-gray-700 hover:border-purple-400"
                          }`}
                      >
                        <div className="text-[10px] opacity-75 font-semibold">Child Format</div>
                        <div className="font-semibold truncate">Child Follow-up {followUpSequenceNumber}</div>
                      </button>
                    </div>
                  </div>

                  {/* Title Input */}
                  <div>
                    <label className="block text-xs font-semibold text-gray-700 dark:text-gray-300 mb-1.5">
                      Follow-up Form Title <span className="text-red-500">*</span>
                    </label>
                    <input
                      type="text"
                      value={followUpTitle}
                      onChange={(e) => {
                        setFollowUpTitle(e.target.value);
                        setSelectedPresetFormat("custom");
                      }}
                      placeholder="e.g. Chassis N603 (Imported) - Follow up 2"
                      className="w-full px-3.5 py-2.5 text-sm border border-gray-300 dark:border-gray-700 rounded-xl bg-white dark:bg-gray-800 text-gray-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-purple-500 font-medium"
                    />
                  </div>

                  {/* Description Input */}
                  <div>
                    <label className="block text-xs font-semibold text-gray-700 dark:text-gray-300 mb-1.5">
                      Description (Optional)
                    </label>
                    <textarea
                      rows={2}
                      value={followUpDescription}
                      onChange={(e) => setFollowUpDescription(e.target.value)}
                      placeholder="Purpose of this follow-up form..."
                      className="w-full px-3.5 py-2 text-sm border border-gray-300 dark:border-gray-700 rounded-xl bg-white dark:bg-gray-800 text-gray-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-purple-500 resize-none"
                    />
                  </div>

                  {/* Template Source Option */}
                  <div>
                    <label className="block text-xs font-semibold text-gray-700 dark:text-gray-300 mb-2">
                      Questions & Template Source
                    </label>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      <label
                        className={`flex items-start p-3 rounded-xl border cursor-pointer transition-all ${followUpSource === "parent"
                          ? "border-purple-500 bg-purple-50/50 dark:bg-purple-950/20"
                          : "border-gray-200 dark:border-gray-700 hover:bg-gray-50 dark:hover:bg-gray-800"
                          }`}
                      >
                        <input
                          type="radio"
                          name="followUpSource"
                          value="parent"
                          checked={followUpSource === "parent"}
                          onChange={() => setFollowUpSource("parent")}
                          className="mt-0.5 text-purple-600 focus:ring-purple-500"
                        />
                        <div className="ml-2.5">
                          <span className="text-xs font-semibold text-gray-900 dark:text-white block">
                            Copy from Parent
                          </span>
                          <span className="text-[11px] text-gray-500 dark:text-gray-400 block mt-0.5">
                            Duplicate {targetParentForm?.sections?.length || 0} sections & questions
                          </span>
                        </div>
                      </label>

                      <label
                        className={`flex items-start p-3 rounded-xl border cursor-pointer transition-all ${followUpSource === "empty"
                          ? "border-purple-500 bg-purple-50/50 dark:bg-purple-950/20"
                          : "border-gray-200 dark:border-gray-700 hover:bg-gray-50 dark:hover:bg-gray-800"
                          }`}
                      >
                        <input
                          type="radio"
                          name="followUpSource"
                          value="empty"
                          checked={followUpSource === "empty"}
                          onChange={() => setFollowUpSource("empty")}
                          className="mt-0.5 text-purple-600 focus:ring-purple-500"
                        />
                        <div className="ml-2.5">
                          <span className="text-xs font-semibold text-gray-900 dark:text-white block">
                            Start Blank
                          </span>
                          <span className="text-[11px] text-gray-500 dark:text-gray-400 block mt-0.5">
                            Fresh inspection questions
                          </span>
                        </div>
                      </label>
                    </div>
                  </div>
                </>
              ) : (
                /* Link Existing Tab */
                <div className="space-y-4">
                  <div>
                    <label className="block text-xs font-semibold text-gray-700 dark:text-gray-300 mb-2">
                      Select Existing Form to Link as Follow-up
                    </label>
                    <select
                      value={selectedExistingFormId}
                      onChange={(e) => setSelectedExistingFormId(e.target.value)}
                      className="w-full px-3.5 py-2.5 text-sm border border-gray-300 dark:border-gray-700 rounded-xl bg-white dark:bg-gray-800 text-gray-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-purple-500 font-medium"
                    >
                      <option value="">-- Choose a form to link --</option>
                      {Object.entries(formsGroupedByTenant).map(([tenantName, tenantForms]) => (
                        <optgroup key={tenantName} label={tenantName}>
                          {tenantForms.map((f: any) => (
                            <option key={f._id || f.id} value={f._id || f.id}>
                              {f.title}
                            </option>
                          ))}
                        </optgroup>
                      ))}
                    </select>
                    {availableFormsToLink.length === 0 && (
                      <p className="text-xs text-amber-600 mt-2">
                        No other unlinked forms found. Create a new follow-up form instead.
                      </p>
                    )}
                  </div>
                </div>
              )}
            </div>

            {/* Modal Footer */}
            <div className="p-4 bg-gray-50 dark:bg-gray-800/80 border-t border-gray-200 dark:border-gray-800 flex flex-col sm:flex-row items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => setAddFollowUpModalOpen(false)}
                className="w-full sm:w-auto px-4 py-2 text-xs font-semibold text-gray-700 dark:text-gray-300 hover:bg-gray-200 dark:hover:bg-gray-700 rounded-xl transition-colors cursor-pointer"
              >
                Cancel
              </button>

              {activeFollowUpTab === "create" ? (
                <>
                  <button
                    type="button"
                    disabled={isCreatingFollowUp || !followUpTitle.trim()}
                    onClick={() => handleCreateFollowUpForm(false)}
                    className="w-full sm:w-auto px-4 py-2 text-xs font-semibold text-purple-700 bg-purple-100 hover:bg-purple-200 dark:bg-purple-900/50 dark:text-purple-300 rounded-xl transition-all disabled:opacity-50 flex items-center justify-center gap-1.5 cursor-pointer"
                  >
                    {isCreatingFollowUp ? (
                      <div className="w-3.5 h-3.5 border-2 border-purple-600 border-t-transparent rounded-full animate-spin" />
                    ) : (
                      <Check className="w-3.5 h-3.5" />
                    )}
                    Quick Create & Link
                  </button>

                  <button
                    type="button"
                    disabled={isCreatingFollowUp || !followUpTitle.trim()}
                    onClick={() => handleCreateFollowUpForm(true)}
                    className="w-full sm:w-auto px-4 py-2 text-xs font-semibold text-white bg-gradient-to-r from-purple-600 to-indigo-600 hover:from-purple-700 hover:to-indigo-700 rounded-xl shadow-md transition-all disabled:opacity-50 flex items-center justify-center gap-1.5 cursor-pointer"
                  >
                    {isCreatingFollowUp ? (
                      <div className="w-3.5 h-3.5 border-2 border-white border-t-transparent rounded-full animate-spin" />
                    ) : (
                      <Edit2 className="w-3.5 h-3.5" />
                    )}
                    Create & Open Builder
                  </button>
                </>
              ) : (
                <button
                  type="button"
                  disabled={isCreatingFollowUp || !selectedExistingFormId}
                  onClick={handleLinkExistingFollowUp}
                  className="w-full sm:w-auto px-5 py-2 text-xs font-semibold text-white bg-gradient-to-r from-purple-600 to-indigo-600 hover:from-purple-700 hover:to-indigo-700 rounded-xl shadow-md transition-all disabled:opacity-50 flex items-center justify-center gap-1.5 cursor-pointer"
                >
                  {isCreatingFollowUp ? (
                    <div className="w-3.5 h-3.5 border-2 border-white border-t-transparent rounded-full animate-spin" />
                  ) : (
                    <Link2 className="w-3.5 h-3.5" />
                  )}
                  Link Selected Form
                </button>
              )}
            </div>
          </div>
        </div>
      )}

      <EmailInviteModal
        isOpen={emailInviteModal.open}
        onClose={() =>
          setEmailInviteModal((prev) => ({ ...prev, open: false }))
        }
        formId={emailInviteModal.formId || ""}
        formTitle={emailInviteModal.formTitle}
      />
      <WhatsAppInviteModal
        isOpen={whatsappInviteModal.open}
        onClose={() =>
          setWhatsappInviteModal((prev) => ({ ...prev, open: false }))
        }
        formId={whatsappInviteModal.formId || ""}
        formTitle={whatsappInviteModal.formTitle}
      />
      <SMSInviteModal
        isOpen={smsInviteModal.open}
        onClose={() => setSmsInviteModal((prev) => ({ ...prev, open: false }))}
        formId={smsInviteModal.formId || ""}
        formTitle={smsInviteModal.formTitle}
      />
      <ShareAnalyticsModal
        isOpen={shareAnalyticsModal.open}
        onClose={() =>
          setShareAnalyticsModal((prev) => ({ ...prev, open: false }))
        }
        formId={shareAnalyticsModal.formId || ""}
        formTitle={shareAnalyticsModal.formTitle}
        formSchema={forms.find((f: any) => f.id === shareAnalyticsModal.formId || f._id === shareAnalyticsModal.formId)}
      />

      {/* Delete Form Confirmation Modal with Text Name Validation */}
      {deleteModalState.isOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60 backdrop-blur-xs animate-in fade-in duration-200">
          <div
            className="bg-white dark:bg-gray-850 rounded-2xl max-w-md w-full shadow-2xl border border-red-100 dark:border-red-900/40 overflow-hidden animate-in zoom-in-95 duration-200"
            role="dialog"
            aria-modal="true"
            aria-labelledby="delete-form-title"
          >
            {/* Modal Header */}
            <div className="p-5 pb-4 border-b border-gray-100 dark:border-gray-700/60 flex items-start justify-between">
              <div className="flex items-center gap-3">
                <div
                  className={`w-10 h-10 rounded-full flex items-center justify-center shrink-0 ${deleteModalState.isOwner
                    ? "bg-red-100 dark:bg-red-900/40 text-red-600 dark:text-red-400"
                    : "bg-amber-100 dark:bg-amber-900/40 text-amber-600 dark:text-amber-400"
                    }`}
                >
                  <AlertCircle className="w-5 h-5" />
                </div>
                <div>
                  <h3 id="delete-form-title" className="text-base font-bold text-gray-900 dark:text-white">
                    {deleteModalState.isOwner ? "Move Form to Recycle Bin" : "Remove Form from Organization"}
                  </h3>
                  <p className="text-xs text-gray-500 dark:text-gray-400">
                    {deleteModalState.isOwner
                      ? "Can be restored from Recycle Bin within 30 days"
                      : "This form will no longer appear in your organization's dashboard"}
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setDeleteModalState({ isOpen: false, formId: "", formTitle: "", inputName: "", isOwner: true, ownerOrgName: "" })}
                className="text-gray-400 hover:text-gray-600 dark:hover:text-gray-200 p-1 rounded-lg transition-colors"
                disabled={deleteMutation.loading}
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {/* Modal Body */}
            <div className="p-5 space-y-4">
              <div
                className={`p-3.5 border rounded-xl text-xs leading-relaxed ${deleteModalState.isOwner
                  ? "bg-red-50 dark:bg-red-950/30 border-red-200 dark:border-red-800/40 text-red-800 dark:text-red-300"
                  : "bg-amber-50 dark:bg-amber-950/30 border-amber-200 dark:border-amber-800/40 text-amber-800 dark:text-amber-300"
                  }`}
              >
                {deleteModalState.isOwner ? (
                  <>
                    You are about to delete <strong>{deleteModalState.formTitle}</strong>. It will be moved to the <strong>Recycle Bin</strong> (with all responses preserved) and can be restored anytime within <strong>30 days</strong>.
                  </>
                ) : (
                  <>
                    You are about to remove <strong>{deleteModalState.formTitle}</strong> from your organization.
                    {deleteModalState.ownerOrgName ? ` The master form template in ${deleteModalState.ownerOrgName} will remain safely intact.` : ' The master form template will remain safely intact.'}
                  </>
                )}
              </div>

              <div>
                <label className="block text-xs font-semibold text-gray-700 dark:text-gray-300 mb-1.5">
                  To confirm, type <span className={`font-bold select-all font-mono px-1.5 py-0.5 rounded ${deleteModalState.isOwner
                    ? "text-red-600 dark:text-red-400 bg-red-50 dark:bg-red-950/40"
                    : "text-amber-600 dark:text-amber-400 bg-amber-50 dark:bg-amber-950/40"
                    }`}>{deleteModalState.formTitle}</span> below:
                </label>
                <input
                  type="text"
                  autoFocus
                  value={deleteModalState.inputName}
                  onChange={(e) =>
                    setDeleteModalState((prev) => ({
                      ...prev,
                      inputName: e.target.value,
                    }))
                  }
                  onKeyDown={(e) => {
                    if (
                      e.key === "Enter" &&
                      deleteModalState.inputName.trim().toLowerCase() === deleteModalState.formTitle.trim().toLowerCase() &&
                      !deleteMutation.loading
                    ) {
                      handleConfirmDelete();
                    }
                  }}
                  placeholder={deleteModalState.formTitle}
                  className="w-full px-3.5 py-2.5 text-sm bg-gray-50 dark:bg-gray-900/60 border border-gray-300 dark:border-gray-700 rounded-xl text-gray-900 dark:text-white placeholder-gray-400 focus:outline-none focus:ring-2 focus:ring-red-500 focus:border-red-500 transition-all font-medium"
                />
                <div className="mt-1.5 flex items-center justify-between text-[11px]">
                  {deleteModalState.inputName.length === 0 ? (
                    <span className="text-gray-400">Type exact form name to enable {deleteModalState.isOwner ? "delete" : "remove"}</span>
                  ) : deleteModalState.inputName.trim().toLowerCase() === deleteModalState.formTitle.trim().toLowerCase() ? (
                    <span className="text-emerald-600 dark:text-emerald-400 font-semibold flex items-center gap-1">
                      <Check className="w-3.5 h-3.5" /> Form name verified
                    </span>
                  ) : (
                    <span className="text-amber-600 dark:text-amber-400 font-medium">
                      Name does not match
                    </span>
                  )}
                </div>
              </div>
            </div>

            {/* Modal Footer */}
            <div className="p-4 bg-gray-50 dark:bg-gray-800/80 border-t border-gray-100 dark:border-gray-700/60 flex items-center justify-end gap-2.5">
              <button
                type="button"
                onClick={() => setDeleteModalState({ isOpen: false, formId: "", formTitle: "", inputName: "", isOwner: true, ownerOrgName: "" })}
                className="px-4 py-2 text-xs font-semibold text-gray-700 dark:text-gray-300 hover:bg-gray-200/60 dark:hover:bg-gray-700 rounded-xl transition-colors"
                disabled={deleteMutation.loading}
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={handleConfirmDelete}
                disabled={
                  deleteModalState.inputName.trim().toLowerCase() !== deleteModalState.formTitle.trim().toLowerCase() ||
                  deleteMutation.loading
                }
                className="px-4 py-2 text-xs font-bold rounded-xl transition-all flex items-center gap-2 shadow-xs disabled:opacity-40 disabled:cursor-not-allowed bg-red-600 hover:bg-red-700 text-white disabled:hover:bg-red-600"
              >
                {deleteMutation.loading ? (
                  <>
                    <div className="w-3.5 h-3.5 border-2 border-white border-t-transparent rounded-full animate-spin" />
                    <span>{deleteModalState.isOwner ? "Deleting..." : "Removing..."}</span>
                  </>
                ) : (
                  <>
                    <Trash2 className="w-3.5 h-3.5" />
                    <span>{deleteModalState.isOwner ? "Delete Form" : "Remove Form"}</span>
                  </>
                )}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Recycle Bin Modal (Last 30 Days) */}
      {recycleBinOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/50 backdrop-blur-xs">
          <div className="bg-white dark:bg-gray-900 rounded-2xl shadow-2xl border border-gray-200 dark:border-gray-700 w-full max-w-2xl max-h-[85vh] flex flex-col overflow-hidden">
            <div className="p-5 border-b border-gray-100 dark:border-gray-800 flex items-center justify-between">
              <div className="flex items-center gap-3">
                <div className="w-10 h-10 rounded-full bg-amber-100 dark:bg-amber-900/40 text-amber-600 dark:text-amber-400 flex items-center justify-center">
                  <Trash2 className="w-5 h-5" />
                </div>
                <div>
                  <h3 className="text-base font-bold text-gray-900 dark:text-white">Recycle Bin (Last 30 Days)</h3>
                  <p className="text-xs text-gray-500 dark:text-gray-400">
                    Deleted forms and their responses are kept for 30 days before permanent removal.
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setRecycleBinOpen(false)}
                className="text-gray-400 hover:text-gray-600 dark:hover:text-gray-200 p-1 rounded-lg"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="p-5 overflow-y-auto flex-1 space-y-3">
              {recycleBinLoading ? (
                <div className="py-12 text-center text-sm text-gray-500">Loading Recycle Bin...</div>
              ) : recycleBinForms.length === 0 ? (
                <div className="py-12 text-center text-sm text-gray-500">
                  Recycle Bin is empty. No forms deleted in the last 30 days.
                </div>
              ) : (
                recycleBinForms.map((item: any) => {
                  const fid = item.id || item._id;
                  const isBusy = recycleBinActionId === fid;
                  return (
                    <div
                      key={fid}
                      className="p-4 rounded-xl border border-gray-200 dark:border-gray-700 bg-gray-50/70 dark:bg-gray-800/50 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                    >
                      <div className="min-w-0">
                        <div className="flex items-center gap-2 flex-wrap">
                          <h4 className="font-bold text-sm text-gray-900 dark:text-white truncate">{item.title}</h4>
                          <span className="px-2 py-0.5 text-[11px] font-semibold rounded-full bg-amber-100 dark:bg-amber-900/40 text-amber-800 dark:text-amber-300">
                            {item.daysRemaining}d left
                          </span>
                        </div>
                        <p className="text-xs text-gray-500 dark:text-gray-400 mt-1">
                          {item.responseCount ?? 0} responses • Deleted {item.deletedAt ? new Date(item.deletedAt).toLocaleDateString('en-GB') : '-'}
                          {item.deletedByName ? ` by ${item.deletedByName}` : ''}
                        </p>
                      </div>
                      <div className="flex items-center gap-2 shrink-0">
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={async () => {
                            try {
                              setRecycleBinActionId(fid);
                              await apiClient.restoreForm(fid);
                              await Promise.all([fetchRecycleBin(), refetchForms({ forceNetwork: true })]);
                            } catch (e: any) {
                              showError(e?.message || "Failed to restore form", "Restore Failed");
                            } finally {
                              setRecycleBinActionId(null);
                            }
                          }}
                          className="px-3 py-1.5 text-xs font-bold rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white flex items-center gap-1.5 disabled:opacity-50"
                        >
                          <RotateCcw className="w-3.5 h-3.5" />
                          Restore
                        </button>
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={async () => {
                            if (!window.confirm(`Permanently delete "${item.title}" and all its responses? This cannot be undone.`)) return;
                            try {
                              setRecycleBinActionId(fid);
                              await apiClient.permanentDeleteForm(fid);
                              await fetchRecycleBin();
                            } catch (e: any) {
                              showError(e?.message || "Failed to permanently delete form", "Delete Failed");
                            } finally {
                              setRecycleBinActionId(null);
                            }
                          }}
                          className="px-3 py-1.5 text-xs font-semibold rounded-lg border border-red-200 dark:border-red-800 text-red-600 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-900/20 disabled:opacity-50"
                        >
                          Delete Forever
                        </button>
                      </div>
                    </div>
                  );
                })
              )}
            </div>
          </div>
        </div>
      )}

      <QualitySummaryModal
        isOpen={isQualitySummaryOpen}
        onClose={() => setIsQualitySummaryOpen(false)}
        forms={(forms || []).map((f: any) => ({ id: f.id || f._id, title: f.title }))}
      />
    </div>
  );
}