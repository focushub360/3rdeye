// Automatically detect environment and set API base URL
const API_BASE_URL = (() => {
  const hostname = window.location.hostname;
  const isLocal =
    hostname === "localhost" ||
    hostname === "127.0.0.1" ||
    hostname.startsWith("192.168.") ||
    hostname.startsWith("10.") ||
    hostname.startsWith("172.");

  const isStaging =
    hostname.includes("netlify.app") ||
    hostname.includes("netlify.live") ||
    hostname.includes("3-w-nu.vercel.app") ||
    (hostname.includes("vercel.app") && !hostname.includes("focus3rdeye.com"));

  const getBaseUrl = (): string => {
    const hostname = window.location.hostname;
    
    // Explicit environment variable override
    if (import.meta.env.VITE_API_URL) {
      return import.meta.env.VITE_API_URL;
    }

    // Development/Local
    if (hostname === 'localhost' || hostname === '127.0.0.1' || hostname.startsWith("192.168.") || hostname.startsWith("10.") || hostname.startsWith("172.")) {
      return "http://127.0.0.1:5000/api";
    }

    // Focus 3rd Eye domain
    if (hostname.includes('focus3rdeye.com')) {
      return "https://www.focus3rdeye.com/api";
    }

    // AWS Production Deployment
    if (hostname === '3wheelertvs.focusengineeringapp.com') {
      return "https://3wheelertvsbackend.focusengineeringapp.com/api";
    }

    if (hostname === '3wtvs.focusengineeringapp.com' || hostname.includes('3wtvs')) {
      return "https://3wbackend.focusengineeringapp.com/api";
    }

    // Developer Test / Staging backend on Vercel
    if (isStaging) {
      return "https://3-w-s53g.vercel.app/api";
    }

    // Direct IP or self-hosted Lightsail server
    if (/^\d{1,3}\.\d{1,3}\.\d{1,3}\.\d{1,3}$/.test(hostname)) {
      return `${window.location.origin}/api`;
    }

    // Production backend on AWS EC2
    return "https://www.focus3rdeye.com/api";
  };

  const baseUrl = getBaseUrl();

  console.log(`[API] Detected hostname: ${hostname}`);
  console.log(`[API] Using backend URL: ${baseUrl}`);

  console.log(
    `🔗 API Base URL: ${baseUrl} (Environment: ${isLocal ? "Local" : isStaging ? "Staging" : "Production"
    })`,
  );
  return baseUrl;
})();
interface ApiResponse<T> {
  success: boolean;
  message?: string;
  data?: T;
  errors?: string[];
}
interface ApiResponse<T> {
  success: boolean;
  message?: string;
  data?: T;
  errors?: string[];
}

class ApiError extends Error {
  constructor(
    public status: number,
    public response: any,
    message?: string,
  ) {
    super(message || "API Error");
    this.name = "ApiError";
  }
}

class ApiClient {
  private baseUrl: string;
  private _token: string | null = null;
  private memoryCache = new Map<string, { data: any, timestamp: number }>();
  private _suggestionsCache = new Map<string, { data: any; exp: number }>();

  get token(): string | null {
    if (typeof localStorage !== "undefined") {
      const stored = localStorage.getItem("auth_token");
      if (stored) {
        this._token = stored;
        return stored;
      }
    }
    return this._token;
  }

  set token(val: string | null) {
    this._token = val;
  }

  constructor(baseUrl: string = API_BASE_URL) {
    this.baseUrl = baseUrl;
    this._token = typeof localStorage !== "undefined" ? localStorage.getItem("auth_token") : null;
  }

  setToken(token: string) {
    this._token = token;
    localStorage.setItem("auth_token", token);
    this.memoryCache.clear();
    try {
      Object.keys(localStorage).forEach((key) => {
        if (key.startsWith("api_cache:")) {
          localStorage.removeItem(key);
        }
      });
    } catch (_) { }
  }

  clearToken() {
    this._token = null;
    localStorage.removeItem("auth_token");
    this.memoryCache.clear();
    try {
      Object.keys(localStorage).forEach((key) => {
        if (key.startsWith("api_cache:")) {
          localStorage.removeItem(key);
        }
      });
    } catch (_) { }
  }

  private getTenantKey(): string {
    try {
      const userJson = typeof localStorage !== "undefined" ? localStorage.getItem("cached_user") : null;
      if (userJson) {
        const u = JSON.parse(userJson);
        if (u.tenantId) return String(u.tenantId);
        if (u.role) return String(u.role);
      }
    } catch (_) {}
    return "global";
  }

  public getCachedData<T>(endpoint: string): T | null {
    const tenantKey = this.getTenantKey();
    const cacheKey = `api_cache:${tenantKey}:${endpoint}`;
    const legacyKey = `api_cache:${endpoint}`;
    
    // Check memory cache first
    for (const k of [cacheKey, legacyKey]) {
      if (this.memoryCache.has(k)) {
        const { data, timestamp } = this.memoryCache.get(k)!;
        const TTL = 5 * 60 * 1000;
        if (Date.now() - timestamp < TTL) {
          return data as T;
        }
      }
    }

    // Fallback to localStorage
    try {
      for (const k of [cacheKey, legacyKey]) {
        const cached = localStorage.getItem(k);
        if (cached) {
          const { data, timestamp } = JSON.parse(cached);
          const TTL = 10 * 60 * 1000;
          if (Date.now() - timestamp < TTL) {
            return data as T;
          }
        }
      }
    } catch (_) { }
    return null;
  }

  public getAnyCachedList<T>(endpointPrefix: string): T | null {
    const TTL = 2 * 60 * 1000;
    const now = Date.now();
    const cachePrefix = `api_cache:${endpointPrefix}`;

    const isMatch = (key: string) => key === cachePrefix || key.startsWith(`${cachePrefix}?`);

    for (const [key, value] of this.memoryCache.entries()) {
      if (isMatch(key)) {
        if (now - value.timestamp < TTL) {
          return value.data as T;
        }
      }
    }

    try {
      for (let i = 0; i < localStorage.length; i++) {
        const key = localStorage.key(i);
        if (key && isMatch(key)) {
          const cached = localStorage.getItem(key);
          if (cached) {
            const parsed = JSON.parse(cached);
            if (now - parsed.timestamp < TTL) {
              return parsed.data as T;
            }
          }
        }
      }
    } catch (_) {}
    return null;
  }

  public getFormFromAnyCache(id: string): any | null {
    const TTL = 5 * 60 * 1000; // 5 mins
    const now = Date.now();

    const checkEntry = (entry: any) => {
      if (!entry || !entry.data || typeof entry.data !== 'object') return null;
      if (entry.data.forms && Array.isArray(entry.data.forms)) {
        return entry.data.forms.find((f: any) => f.id === id || f._id === id);
      }
      return null;
    };

    // 1. Check memory cache
    for (const [key, value] of this.memoryCache.entries()) {
      if (key.startsWith("api_cache:/forms") && !key.includes(`/${id}`)) {
        if (now - value.timestamp < TTL) {
          const form = checkEntry(value);
          if (form) return form;
        }
      }
    }

    // 2. Check localStorage
    try {
      for (let i = 0; i < localStorage.length; i++) {
        const key = localStorage.key(i);
        if (key && key.startsWith("api_cache:/forms") && !key.includes(`/${id}`)) {
          const cached = localStorage.getItem(key);
          if (cached) {
            const parsed = JSON.parse(cached);
            if (now - parsed.timestamp < TTL) {
              const form = checkEntry(parsed);
              if (form) return form;
            }
          }
        }
      }
    } catch (_) {}

    return null;
  }

  public invalidateFormsCache() {
    // 1. Clear memory cache for forms, responses, and analytics
    for (const key of Array.from(this.memoryCache.keys())) {
      if (key.includes("/forms") || key.includes("/responses") || key.includes("/analytics")) {
        this.memoryCache.delete(key);
      }
    }

    // 2. Clear localStorage cache for forms, responses, and analytics
    try {
      if (typeof localStorage !== "undefined") {
        const keysToRemove: string[] = [];
        for (let i = 0; i < localStorage.length; i++) {
          const key = localStorage.key(i);
          if (
            key &&
            ((key.startsWith("api_cache:") && (key.includes("/forms") || key.includes("/responses") || key.includes("/analytics"))) ||
              key.startsWith("dashboard_forms_") ||
              key === "forms" ||
              key === "form_questions" ||
              key.startsWith("offline_") ||
              key.startsWith("form_drafts"))
          ) {
            keysToRemove.push(key);
          }
        }
        keysToRemove.forEach((k) => localStorage.removeItem(k));
      }
    } catch (_) {}
  }

  public getResponseFromAnyCache(id: string): any | null {
    const TTL = 5 * 60 * 1000; // 5 mins
    const now = Date.now();

    const checkEntry = (entry: any) => {
      if (!entry || !entry.data || typeof entry.data !== 'object') return null;
      if (entry.data.responses && Array.isArray(entry.data.responses)) {
        return entry.data.responses.find((r: any) => r.id === id || r._id === id);
      }
      return null;
    };

    // 1. Check memory cache
    for (const [key, value] of this.memoryCache.entries()) {
      if (key.startsWith("api_cache:/responses") && !key.includes(`/${id}`)) {
        if (now - value.timestamp < TTL) {
          const resp = checkEntry(value);
          if (resp) return resp;
        }
      }
    }

    // 2. Check localStorage
    try {
      for (let i = 0; i < localStorage.length; i++) {
        const key = localStorage.key(i);
        if (key && key.startsWith("api_cache:/responses") && !key.includes(`/${id}`)) {
          const cached = localStorage.getItem(key);
          if (cached) {
            const parsed = JSON.parse(cached);
            if (now - parsed.timestamp < TTL) {
              const resp = checkEntry(parsed);
              if (resp) return resp;
            }
          }
        }
      }
    } catch (_) {}

    return null;
  }

  public isCacheFresh(endpoint: string, freshnessSeconds = 30): boolean {
    const tenantKey = this.getTenantKey();
    const cacheKey = `api_cache:${tenantKey}:${endpoint}`;
    
    // Check memory cache first
    if (this.memoryCache.has(cacheKey)) {
      const { timestamp } = this.memoryCache.get(cacheKey)!;
      if (Date.now() - timestamp < freshnessSeconds * 1000) {
        return true;
      }
    }

    // Fallback to localStorage
    try {
      const cached = localStorage.getItem(cacheKey);
      if (cached) {
        const { timestamp } = JSON.parse(cached);
        if (Date.now() - timestamp < freshnessSeconds * 1000) {
          return true;
        }
      }
    } catch (_) { }
    return false;
  }

  public getBaseUrl() {
    return this.baseUrl;
  }

  public async request<T>(
    endpoint: string,
    options: RequestInit & { timeout?: number; forceNetwork?: boolean } = {},
  ): Promise<T> {
    const method = (options.method || "GET").toUpperCase();
    const CACHE_BLACKLIST = [
      "/auth/me",
      "/auth/status",
      "/auth/login",
      "/users/me",
      "/chat",
      "/messages",
      "/notifications",
      "/otp",
      "/verify",
      "/rank",
      "/previous-answers",
      "/suggested-answers",
      "/hr/attendance/my-status",
    ];

    const isCacheable =
      method === "GET" &&
      !CACHE_BLACKLIST.some((path) => endpoint.includes(path));

    const tenantKey = this.getTenantKey();
    const cacheKey = `api_cache:${tenantKey}:${endpoint}`;

    if (isCacheable && !options.forceNetwork) {
      // Check memory cache first
      if (this.memoryCache.has(cacheKey)) {
        const { data, timestamp } = this.memoryCache.get(cacheKey)!;
        const TTL = 2 * 60 * 1000;
        if (Date.now() - timestamp < TTL) {
          console.log(`[CACHE HIT] Returning fast memory cached data for: ${endpoint}`);
          return data as T;
        }
      }

      // Fallback to localStorage
      try {
        const cached = localStorage.getItem(cacheKey);
        if (cached) {
          const { data, timestamp } = JSON.parse(cached);
          const TTL = 2 * 60 * 1000; // 2 minutes TTL
          if (Date.now() - timestamp < TTL) {
            console.log(`[CACHE HIT] Returning local storage data for: ${endpoint}`);
            this.memoryCache.set(cacheKey, { data, timestamp }); // Populate memory cache
            return data as T;
          }
        }
      } catch (err) {
        console.warn("Failed to read from cache:", err);
      }
    }

    const isMutation = ["POST", "PUT", "DELETE", "PATCH"].includes(method);
    
    // Only invalidate cache if the mutation affects core data entities
    const coreEntities = ["/responses", "/forms", "/tenants", "/users", "/roles", "/settings"];
    const affectsCoreEntity = coreEntities.some(entity => endpoint.startsWith(entity));

    if (isMutation && affectsCoreEntity) {
      console.log(`[CACHE INVALIDATION] Cleared cache due to mutation on core entity: ${method} ${endpoint}`);
      this.memoryCache.clear();
      try {
        Object.keys(localStorage).forEach((key) => {
          if (key.startsWith("api_cache:")) {
            localStorage.removeItem(key);
          }
        });
        console.log("[CACHE INVALIDATION] Cleared all GET cache keys due to mutation request.");
      } catch (err) {
        console.warn("Failed to clear cache:", err);
      }
    }

    const url = `${this.baseUrl}${endpoint}`;

    const headers: Record<string, string> = {
      "Content-Type": "application/json",
      "X-App-Type": "website",
      ...(options.headers as Record<string, string>),
    };

    const effectiveToken = this.token || (typeof localStorage !== "undefined" ? localStorage.getItem("auth_token") : null);
    if (effectiveToken && !endpoint.includes("/auth/login")) {
      headers.Authorization = `Bearer ${effectiveToken}`;
    } else if (!endpoint.includes("/auth/login")) {
      const guestToken = typeof localStorage !== "undefined" ? localStorage.getItem("guest_auth_token") : null;
      if (guestToken) {
        headers.Authorization = `Bearer ${guestToken}`;
      }
    }

    const controller = new AbortController();
    let timeout = options.timeout || 120000; // Increased to 120s globally for Render cold starts
    if (this.isHeavyAnalyticsEndpoint(endpoint)) {
      timeout = options.timeout || 180000; // 3 minutes for heavy analytics if cold starting
    }
    const timeoutId = setTimeout(() => controller.abort(), timeout);

    const config: RequestInit = {
      ...options,
      headers,
      signal: controller.signal,
    };

    if (typeof navigator !== "undefined" && navigator.onLine === false) {
      clearTimeout(timeoutId);
      throw new ApiError(0, null, "No internet connection. Please connect to the internet.");
    }

    try {
      const response = await fetch(url, config);
      clearTimeout(timeoutId);
      const data: ApiResponse<T> = await response.json();

      if (!response.ok) {
        let errorMessage = data.message || "Request failed";
        if (data.errors && Array.isArray(data.errors)) {
          const errorDetails = data.errors
            .map((err: any) =>
              typeof err === "string" ? err : `${err.field}: ${err.message}`,
            )
            .join(", ");
          errorMessage = `${errorMessage}: ${errorDetails}`;
        }
        throw new ApiError(response.status, data, errorMessage);
      }

      if (!data.success) {
        let errorMessage = data.message || "Request failed";
        if (data.errors && Array.isArray(data.errors)) {
          const errorDetails = data.errors
            .map((err: any) =>
              typeof err === "string" ? err : `${err.field}: ${err.message}`,
            )
            .join(", ");
          errorMessage = `${errorMessage}: ${errorDetails}`;
        }
        throw new ApiError(response.status, data, errorMessage);
      }

      if (isCacheable) {
        // Always save to fast memory cache (0ms RAM access with no 5MB size limit)
        this.memoryCache.set(cacheKey, { data: data.data, timestamp: Date.now() });

        // Only persist lightweight items (e.g. form schemas, user profile, settings) to localStorage.
        // Skip heavy analytics and bulk response payloads to prevent 5MB quota exhaustion and main-thread serialization lag.
        const isLargePayload = endpoint.includes("analytics=true") || endpoint.includes("/responses") || endpoint.includes("/bulk");
        if (!isLargePayload) {
          try {
            localStorage.setItem(
              cacheKey,
              JSON.stringify({ data: data.data, timestamp: Date.now() })
            );
          } catch (err) {
            // Quota exceeded: safely ignore since data is already in fast memory cache
          }
        }
      }

      if (data.data !== undefined) {
        if (data.summary !== undefined && typeof data.data === 'object' && data.data !== null) {
          (data.data as any).summary = data.summary;
        }
        if (data.totalResponses !== undefined && typeof data.data === 'object' && data.data !== null) {
          (data.data as any).totalResponses = data.totalResponses;
        }
        return data.data as T;
      }
      return data as unknown as T;
    } catch (error) {
      clearTimeout(timeoutId);
      if (error instanceof ApiError) {
        throw error;
      }
      if (error instanceof DOMException && error.name === "AbortError") {
        throw new ApiError(
          408,
          null,
          "Request timed out. The server took too long to respond.",
        );
      }
      const isOffline = typeof navigator !== "undefined" && navigator.onLine === false;
      if (isOffline) {
        throw new ApiError(0, null, "No internet connection. Please connect to the internet.");
      }
      if (
        (error instanceof TypeError && error.message.toLowerCase().includes("failed to fetch")) ||
        (error instanceof Error && (
          error.message.toLowerCase().includes("networkerror") ||
          error.message.toLowerCase().includes("failed to fetch") ||
          error.message.toLowerCase().includes("load failed")
        ))
      ) {
        const isLocalHost = typeof window !== "undefined" && (
          window.location.hostname === "localhost" ||
          window.location.hostname === "127.0.0.1"
        );
        const serverMsg = isLocalHost
          ? "Unable to connect to local server (http://127.0.0.1:5000). Please make sure the backend server is running."
          : "Server is unreachable. Please check if the server is available or try again later.";
        throw new ApiError(0, null, serverMsg);
      }
      throw new ApiError(500, null, "Network error or server unavailable");
    }
  }

  // HTTP Helper Methods
  public async get<T>(
    endpoint: string,
    options: RequestInit & { timeout?: number; forceNetwork?: boolean } = {},
  ): Promise<{ success: boolean; data: T; summary?: any; totalResponses?: number; message?: string }> {
    const data = await this.request<T>(endpoint, { ...options, method: "GET" });
    const summary = (data as any)?.summary;
    const totalResponses = (data as any)?.totalResponses;
    return { success: true, data, summary, totalResponses };
  }

  public async post<T>(
    endpoint: string,
    body: any,
    options: RequestInit = {},
  ): Promise<{ success: boolean; data: T; message?: string }> {
    const data = await this.request<T>(endpoint, {
      ...options,
      method: "POST",
      body: JSON.stringify(body),
    });
    return { success: true, data };
  }

  public async put<T>(
    endpoint: string,
    body: any,
    options: RequestInit = {},
  ): Promise<{ success: boolean; data: T; message?: string }> {
    const data = await this.request<T>(endpoint, {
      ...options,
      method: "PUT",
      body: JSON.stringify(body),
    });
    return { success: true, data };
  }

  public async delete<T>(
    endpoint: string,
    options: RequestInit = {},
  ): Promise<{ success: boolean; data: T; message?: string }> {
    const data = await this.request<T>(endpoint, {
      ...options,
      method: "DELETE",
    });
    return { success: true, data };
  }

  private ensureAbsoluteFileUrl(value: any) {
    if (!value || typeof value !== "string") {
      if (value && typeof value === "object") {
        const candidate = value.url || value.publicUrl || value.secureUrl || value.location;
        if (typeof candidate === "string" && candidate) {
          return this.ensureAbsoluteFileUrl(candidate);
        }
      }
      return "";
    }
    if (
      value.startsWith("http://") ||
      value.startsWith("https://") ||
      value.startsWith("data:")
    ) {
      return value;
    }
    const normalized = value.startsWith("/") ? value : `/${value}`;
    try {
      const url = new URL(this.baseUrl);
      return `${url.origin}${normalized}`;
    } catch {
      return normalized;
    }
  }

  private isHeavyAnalyticsEndpoint(endpoint: string): boolean {
    const heavyEndpoints = [
      '/analytics/performance-table',
      '/analytics/quality-summary',
      '/responses/form/',
      '/analytics/inspector-summary',
      '/responses/bulk'
    ];
    return heavyEndpoints.some(path => endpoint.includes(path));
  }


  // Authentication
  async login(credentials: {
    email: string;
    password: string;
    tenantSlug?: string;
    location?: any;
  }) {
    const data = await this.request<{
      user: any;
      token: string;
      tenant?: any;
      sessionLogId?: string;
      initialData?: {
        forms: any[];
        myReviewStats: any;
      };
    }>("/auth/login", {
      method: "POST",
      body: JSON.stringify(credentials),
      timeout: 45000,
    });

    this.setToken(data.token);
    
    // Idea A: Instantly inject backend prefetched data into memory cache!
    // Note: Do NOT cache initialData.forms under /forms because initialData.forms lacks aggregated response counts (responseCount)
    if (data.initialData) {
      const now = Date.now();
      if (data.initialData.myReviewStats) {
        this.memoryCache.set(`api_cache:/analytics/my-review-stats`, { timestamp: now, data: data.initialData.myReviewStats });
      }
    }

    return data;
  }

  async signup(signupData: {
    name: string;
    slug: string;
    companyName: string;
    adminEmail: string;
    adminPassword: string;
    adminFirstName: string;
    adminLastName: string;
  }) {
    return this.request<{ tenant: any; admin: any }>("/auth/signup", {
      method: "POST",
      body: JSON.stringify(signupData),
    });
  }

  async logout(sessionLogId?: string) {
    try {
      await this.request("/auth/logout", {
        method: "POST",
        body: JSON.stringify({ sessionLogId }),
      });
    } catch (e) {
      console.warn("Logout request failed:", e);
    } finally {
      this.clearToken();
    }
  }

  async getProfile() {
    return this.request<{ user: any; tenant?: any }>("/auth/profile");
  }

  async changePassword(passwords: {
    currentPassword: string;
    newPassword: string;
  }) {
    return this.request("/auth/change-password", {
      method: "PUT",
      body: JSON.stringify(passwords),
    });
  }

  // Forgot Password - Step 1: Request OTP via email (triggers SMS to registered mobile)
  async forgotPassword(email: string) {
    return this.request<{
      success: boolean;
      message: string;
      data?: any;
    }>("/auth/forgot-password", {
      method: "POST",
      body: JSON.stringify({ email: email.toLowerCase().trim() }),
    });
  }

  // Forgot Password - Resend OTP
  async resendForgotOtp(email: string) {
    return this.request<{
      success: boolean;
      message: string;
      data?: any;
    }>("/auth/resend-otp", {
      method: "POST",
      body: JSON.stringify({ email: email.toLowerCase().trim() }),
    });
  }

  // Forgot Password - Step 2: Verify OTP
  async verifyForgotOtp(email: string, otp: string) {
    return this.request<{
      success: boolean;
      message: string;
      verificationId?: string;
      data?: { verificationId?: string };
    }>("/auth/verify-forgot-otp", {
      method: "POST",
      body: JSON.stringify({ email: email.toLowerCase().trim(), otp }),
    });
  }

  // Forgot Password - Step 3: Reset password
  async resetPassword(email: string, verificationId: string, newPassword: string) {
    return this.request<{
      success: boolean;
      message: string;
    }>("/auth/reset-password", {
      method: "POST",
      body: JSON.stringify({ email: email.toLowerCase().trim(), verificationId, newPassword }),
    });
  }

  // Users
  async getUsersHierarchy(params?: { role?: string; forImport?: boolean; allTenants?: boolean }) {
    const query = new URLSearchParams();
    if (params?.role) query.set("role", params.role);
    if (params?.forImport) query.set("forImport", "true");
    if (params?.allTenants) query.set("allTenants", "true");
    const qs = query.toString() ? `?${query.toString()}` : "";
    return this.request<{ users: any[] }>(
      `/users/hierarchy${qs}`,
    );
  }

  // Forms: Scoped inspectors for a specific form template
  async getFormInspectors(formId: string) {
    return this.request<{
      tenant: { _id: string; name: string; slug?: string } | null;
      inspectors: Array<{
        _id?: string | null;
        name: string;
        firstName?: string;
        lastName?: string;
        email?: string;
        role?: string;
        tenantId?: string;
        tenantName?: string;
      }>;
      tenantName?: string;
    }>(`/forms/${formId}/inspectors`);
  }

  async getUserActivityLogs(params?: {
    page?: number;
    limit?: number;
    search?: string;
    startDate?: string;
    endDate?: string;
  }) {
    const query = new URLSearchParams();
    if (params?.page) query.set("page", params.page.toString());
    if (params?.limit) query.set("limit", params.limit.toString());
    if (params?.search) query.set("search", params.search);
    if (params?.startDate) query.set("startDate", params.startDate);
    if (params?.endDate) query.set("endDate", params.endDate);

    return this.request<{ logs: any[]; pagination: any }>(
      `/users/activity-logs?${query.toString()}`,
    );
  }

  // SuperAdmin: Get all tenants performance
  async getAllTenantsPerformance(params?: {
    startDate?: string;
    endDate?: string;
    search?: string;
    page?: number;
    limit?: number;
  }) {
    const query = new URLSearchParams();
    if (params?.startDate) query.set("startDate", params.startDate);
    if (params?.endDate) query.set("endDate", params.endDate);
    if (params?.search) query.set("search", params.search);
    if (params?.page) query.set("page", params.page.toString());
    if (params?.limit) query.set("limit", params.limit.toString());

    return this.request<{
      users: any[];
      pagination: {
        currentPage: number;
        totalPages: number;
        totalUsers: number;
        hasNextPage: boolean;
        hasPrevPage: boolean;
      };
    }>(`/users/all-tenants-performance?${query.toString()}`);
  }

  // SuperAdmin: Get response details for a specific tenant
  async getTenantResponseDetails(
    tenantId: string,
    params?: { startDate?: string; endDate?: string },
  ) {
    const query = new URLSearchParams();
    if (params?.startDate) query.set("startDate", params.startDate);
    if (params?.endDate) query.set("endDate", params.endDate);

    const endpoint = `/analytics/superadmin/tenant/${tenantId}/response-details${query.toString() ? `?${query.toString()}` : ""}`;
    return this.request<{
      totalResponses: number;
      statusBreakdown: { pending: number; verified: number; rejected: number };
      yesNoNA: { yes: number; no: number; na: number };
      formBreakdown: {
        formId: string;
        formTitle: string;
        yes: number;
        no: number;
        na: number;
        responseCount: number;
        avgTimeSpent?: number;
        totalTimeSpent?: number;
      }[];
    }>(endpoint);
  }

  // Users
  async getUsers(params?: {
    role?: string;
    search?: string;
    page?: number;
    limit?: number;
    tenantId?: string;
    forceNetwork?: boolean;
  }) {
    const query = new URLSearchParams();

    if (params?.role) {
      query.set("role", params.role);
    }

    if (params?.search) {
      query.set("search", params.search);
    }

    if (typeof params?.page === "number") {
      query.set("page", params.page.toString());
    }

    if (typeof params?.limit === "number") {
      query.set("limit", params.limit.toString());
    }

    if (params?.tenantId) {
      query.set("tenantId", params.tenantId);
    }

    const endpoint = `/users${query.toString() ? `?${query.toString()}` : ""}`;

    return this.request<{ users: any[]; pagination: any }>(endpoint, {
      forceNetwork: params?.forceNetwork,
    });
  }

  async createUser(userData: any) {
    return this.request<{ user: any }>("/users", {
      method: "POST",
      body: JSON.stringify(userData),
    });
  }

  async updateUser(id: string, userData: any) {
    return this.request<{ user: any }>(`/users/${id}`, {
      method: "PUT",
      body: JSON.stringify(userData),
    });
  }

  async deleteUser(id: string) {
    return this.request(`/users/${id}`, {
      method: "DELETE",
    });
  }

  async resetUserPassword(id: string, newPassword: string) {
    return this.request(`/users/${id}/reset-password`, {
      method: "PUT",
      body: JSON.stringify({ newPassword }),
    });
  }

  async updateGranularPermissions(
    id: string,
    permissions: {
      canEditAttendanceTime?: boolean;
      canEditInvoices?: boolean;
      canEditPricing?: boolean;
    },
  ) {
    return this.request<{ user: any }>(`/users/${id}/granular-permissions`, {
      method: "PUT",
      body: JSON.stringify(permissions),
    });
  }

  // Forms
  async getForms(params?: { isGlobal?: boolean; search?: string; tenantId?: string; allTenants?: boolean; limit?: number; forceNetwork?: boolean }) {
    const query = new URLSearchParams();
    if (params?.isGlobal !== undefined) {
      query.set("isGlobal", params.isGlobal.toString());
    }
    if (params?.search) {
      query.set("search", params.search);
    }
    if (params?.tenantId) {
      query.set("tenantId", params.tenantId);
    }
    if (params?.allTenants !== undefined) {
      query.set("allTenants", params.allTenants.toString());
    }
    if (params?.limit !== undefined) {
      query.set("limit", params.limit.toString());
    }
    const endpoint = `/forms${query.toString() ? `?${query.toString()}` : ""}`;

    const result = await this.request<{ forms: any[] }>(endpoint, {
      timeout: 60000,
      forceNetwork: params?.forceNetwork ?? false,
    });

    return result;
  }

  async getPublicForms(tenantSlug?: string) {
    const endpoint = tenantSlug
      ? `/forms/public/${tenantSlug}`
      : "/forms/public";
    return this.request<{ forms: any[] }>(endpoint);
  }

  async getForm(id: string) {
    return this.request<{ form: any }>(`/forms/${id}`);
  }

  async getFormById(id: string) {
    return this.request<{ form: any }>(`/forms/${id}`);
  }

  async getPublicForm(id: string, tenantSlug?: string) {
    // IMPORTANT: tenantSlug is REQUIRED for public access
    if (!tenantSlug) {
      // You need to get the tenantSlug from somewhere
      // Maybe from the URL params or a default value
      console.error("tenantSlug is required for public form access");
      throw new Error("tenantSlug is required");
    }

    // This matches your backend route exactly: /forms/:id/public/:tenantSlug
    const endpoint = `/forms/${id}/public/${tenantSlug}`;
    const url = `${this.baseUrl}${endpoint}`;

    const response = await fetch(url);
    const data: ApiResponse<{ form: any }> = await response.json();

    if (!response.ok) {
      throw new ApiError(response.status, data, data.message);
    }

    if (!data.success) {
      throw new ApiError(response.status, data, data.message);
    }

    return data.data;
  }
  async submitPublicResponse(
    formId: string,
    data: {
      inviteId: string;
      answers: any;
      location?: any;
      submissionMetadata?: any;
      startedAt?: Date | string;
      completedAt?: Date | string;
      sessionId?: string;
      isSectionSubmit?: boolean;
      sectionIndex?: number;
    },
  ) {
    const url = `${this.baseUrl}/forms/${formId}/public/submit`;

    const headers: Record<string, string> = {
      "Content-Type": "application/json",
    };

    // Include auth token if available
    if (this.token) {
      headers["Authorization"] = `Bearer ${this.token}`;
    }

    const response = await fetch(url, {
      method: "POST",
      headers,
      body: JSON.stringify(data),
    });

    const result = await response.json();

    console.log("Submit response status:", response.status);
    console.log("Submit response body:", result);

    if (!response.ok) {
      throw new ApiError(
        response.status,
        result,
        result.message || "Submission failed",
      );
    }

    if (!result.success) {
      throw new ApiError(
        response.status,
        result,
        result.message || "Submission failed",
      );
    }

    // Log the data being returned
    console.log("submitPublicResponse result.data:", result.data);

    return result.data;
  }
  async createForm(formData: any) {
    const res = await this.request<{ form: any }>("/forms", {
      method: "POST",
      body: JSON.stringify(formData),
    });
    this.invalidateFormsCache();
    return res;
  }

  async updateForm(id: string, formData: any) {
    const res = await this.request<{ form: any }>(`/forms/${id}`, {
      method: "PUT",
      body: JSON.stringify(formData),
    });
    this.invalidateFormsCache();
    return res;
  }

  async deleteForm(id: string) {
    const res = await this.request(`/forms/${id}`, {
      method: "DELETE",
    });
    this.invalidateFormsCache();
    return res;
  }

  async getRecycleBinForms() {
    return this.request(`/forms/recycle-bin`, {
      method: "GET",
    });
  }

  async restoreForm(id: string) {
    const res = await this.request(`/forms/${id}/restore`, {
      method: "POST",
    });
    this.invalidateFormsCache();
    return res;
  }

  async permanentDeleteForm(id: string) {
    const res = await this.request(`/forms/${id}/permanent`, {
      method: "DELETE",
    });
    this.invalidateFormsCache();
    return res;
  }

  async updateFormVisibility(id: string, isVisible: boolean, isHidden?: boolean) {
    const res = await this.request(`/forms/${id}/visibility`, {
      method: "PATCH",
      body: JSON.stringify({ isVisible, isHidden }),
    });
    this.invalidateFormsCache();
    return res;
  }

  async updateFormHide(id: string, isHidden: boolean) {
    const res = await this.request(`/forms/${id}/hide`, {
      method: "PATCH",
      body: JSON.stringify({ isHidden, isVisible: !isHidden }),
    });
    this.invalidateFormsCache();
    return res;
  }

  async updateFormLocationEnabled(id: string, locationEnabled: boolean) {
    const res = await this.request(`/forms/${id}/location`, {
      method: "PATCH",
      body: JSON.stringify({ locationEnabled }),
    });
    this.invalidateFormsCache();
    return res;
  }

  async updateFormActiveStatus(id: string, isActive: boolean) {
    const res = await this.request(`/forms/${id}/active`, {
      method: "PATCH",
      body: JSON.stringify({ isActive }),
    });
    this.invalidateFormsCache();
    return res;
  }

  async updateFormViewType(
    id: string,
    viewType: "section-wise" | "question-wise",
  ) {
    const res = await this.request(`/forms/${id}/view-type`, {
      method: "PATCH",
      body: JSON.stringify({ viewType }),
    });
    this.invalidateFormsCache();
    return res;
  }

  async duplicateForm(id: string) {
    const res = await this.request<{ form: any }>(`/forms/${id}/duplicate`, {
      method: "POST",
    });
    this.invalidateFormsCache();
    return res;
  }

  async getAutoSendConfig(formId: string) {
    return this.get<any>(`/forms/${formId}/autosend/config`);
  }

  async updateAutoSendConfig(formId: string, config: any) {
    return this.put<any>(`/forms/${formId}/autosend/config`, {
      autoSendConfig: config,
    });
  }

  async getAutoSendHistory(formId: string, page: number = 1) {
    return this.get<any>(`/forms/${formId}/autosend/history?page=${page}`);
  }

  async deleteAutoSendConfig(formId: string) {
    return this.delete<any>(`/forms/${formId}/autosend/config`);
  }

  async getAutoSendOverview(formId: string = 'all', limit: number = 25) {
    return this.get<any>(`/forms/${formId}/autosend/overview?limit=${limit}`);
  }

  async runAutoSendNow(formId: string) {
    return this.post<any>(`/forms/${formId}/autosend/run-now`, {});
  }

  // Child Form Management (Parent-Child Relationships)
  async linkChildForm(parentFormId: string, childFormId: string) {
    const res = await this.request<{ parentForm: any; childForm: any }>(
      `/forms/${parentFormId}/child-forms`,
      {
        method: "POST",
        body: JSON.stringify({ childFormId }),
      },
    );
    this.invalidateFormsCache();
    return res;
  }

  async unlinkChildForm(parentFormId: string, childFormId: string) {
    const res = await this.request(`/forms/${parentFormId}/child-forms/${childFormId}`, {
      method: "DELETE",
    });
    this.invalidateFormsCache();
    return res;
  }

  async getChildForms(parentFormId: string) {
    return this.request<{
      parentFormId: string;
      parentFormTitle: string;
      childForms: any[];
    }>(`/forms/${parentFormId}/child-forms`);
  }

  async reorderChildForms(parentFormId: string, childFormOrder: string[]) {
    return this.request(`/forms/${parentFormId}/child-forms/reorder`, {
      method: "PUT",
      body: JSON.stringify({ childFormOrder }),
    });
  }

  // Responses
  async getResponses(params?: { formIds?: string; limit?: number; forceNetwork?: boolean }) {
    const query = new URLSearchParams();
    query.set("limit", (params?.limit ?? 1000).toString());
    if (params?.formIds) {
      query.set("formIds", params.formIds);
    }
    return this.request<{ responses: any[]; pagination?: any }>(
      `/responses?${query.toString()}`, { timeout: 60000, forceNetwork: params?.forceNetwork }
    );
  }

  async getResponsesByForm(formId: string, options?: any) {
    return this.getFormResponses(formId, options);
  }

  async getFormResponses(
    formId: string,
    options?: {
      analytics?: boolean;
      includeParentMatch?: boolean;
      page?: number;
      limit?: number;
      status?: string;
      includePartial?: boolean;
      forceNetwork?: boolean;
      batchId?: string;
      uploadOnly?: boolean;
      units?: string;
      identificationNumber?: string;
      chassisNumber?: string;
      rangeStart?: string;
      rangeEnd?: string;
      startDate?: string;
      endDate?: string;
      dispatch?: string;
      tvsStatus?: string;
      biwStatus?: string;
      reviewDate?: string;
      submittedBy?: string;
      biwReviewedBy?: string;
      reviewedCombined?: string;
      units?: string;
      identificationNumber?: string;
      chassisNumber?: string;
      rangeStart?: string;
      rangeEnd?: string;
    },
  ) {
    const query = new URLSearchParams();
    if (options?.analytics) query.set("analytics", "true");
    if (options?.includeParentMatch) query.set("includeParentMatch", "true");
    if (options?.page) query.set("page", options.page.toString());
    if (options?.limit) query.set("limit", options.limit.toString());
    if (options?.status) query.set("status", options.status);
    if (options?.includePartial) query.set("includePartial", "true");
    if (options?.batchId) query.set("batchId", options.batchId);
    if (options?.uploadOnly) query.set("uploadOnly", "true");
    if (options?.dispatch) query.set("dispatch", options.dispatch);
    if (options?.tvsStatus) query.set("tvsStatus", options.tvsStatus);
    if (options?.biwStatus) query.set("biwStatus", options.biwStatus);
    if (options?.reviewDate) query.set("reviewDate", options.reviewDate);
    if (options?.submittedBy) query.set("submittedBy", options.submittedBy);
    if (options?.biwReviewedBy) query.set("biwReviewedBy", options.biwReviewedBy);
    if (options?.reviewedCombined) query.set("reviewedCombined", options.reviewedCombined);
    if (options?.startDate) query.set("startDate", options.startDate);
    if (options?.endDate) query.set("endDate", options.endDate);
    if (options?.units) query.set("units", options.units);
    if (options?.identificationNumber) query.set("identificationNumber", options.identificationNumber);
    if (options?.chassisNumber) query.set("chassisNumber", options.chassisNumber);
    if (options?.rangeStart) query.set("rangeStart", options.rangeStart);
    if (options?.rangeEnd) query.set("rangeEnd", options.rangeEnd);

    const queryString = query.toString() ? `?${query.toString()}` : "";
    // Analytics requests are now paginated (500 rows/page) instead of
    // fetching a form's entire history in one shot, so they no longer
    // need a multi-minute timeout - 30s is generous for a bounded batch
    // and fails fast if something's actually wrong, instead of the UI
    // silently hanging.
    const timeout = 60000;
    return this.request<{ responses: any[]; form: any; pagination: any }>(
      `/responses/form/${formId}${queryString}`,
      { forceNetwork: options?.forceNetwork, timeout }
    );
  }


  async getResponse(id: string) {
    return this.request<{ response: any }>(`/responses/${id}`);
  }

  // In client.ts - replace the createResponse method
  async createResponse(
    tenantSlug: string,
    formId: string,
    responseData: any
  ) {
    // Build the URL with tenant slug and form ID in the path
    const url = `${this.baseUrl}/responses/${tenantSlug}/forms/${formId}/responses`;

    const headers: Record<string, string> = {
      "Content-Type": "application/json",
      "X-App-Type": "website",
    };

    if (this.token) {
      headers.Authorization = `Bearer ${this.token}`;
    }

    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), 60000);
    try {
      let res = await fetch(url, {
        method: "POST",
        headers,
        body: JSON.stringify(responseData),
        signal: controller.signal,
      });

      // If token is invalid or expired (401), retry without Authorization header
      if (res.status === 401 && headers.Authorization) {
        console.warn("[ApiClient] createResponse received 401 with token. Retrying unauthenticated...");
        const retryHeaders = { ...headers };
        delete retryHeaders.Authorization;
        res = await fetch(url, {
          method: "POST",
          headers: retryHeaders,
          body: JSON.stringify(responseData),
          signal: controller.signal,
        });
      }

      clearTimeout(timeoutId);
      const json = await res.json();

      if (!res.ok) {
        throw new ApiError(
          res.status,
          json,
          json.message || "Failed to create response",
        );
      }

      // The backend returns { success, message, data }
      // But we want to return the data directly for consistency
      if (json.success && json.data) {
        return json.data;
      }

      return json;
    } catch (err: any) {
      clearTimeout(timeoutId);
      if (err.name === "AbortError") {
        throw new ApiError(
          408,
          null,
          "Request timed out. The server took too long to respond.",
        );
      }
      if (err instanceof ApiError) throw err;
      throw new ApiError(500, null, err.message || "Failed to create response");
    }
  }

  async batchImportResponses(batchData: any) {
    const responses = batchData?.responses;
    const CHUNK_SIZE = 250;

    // If small batch (<= 50 responses) or invalid array, process in single request
    if (!Array.isArray(responses) || responses.length <= CHUNK_SIZE) {
      const response = await this.request<any>("/responses/batch/import", {
        method: "POST",
        body: JSON.stringify(batchData),
        timeout: 300000,
      });
      return response?.data || response;
    }

    // For large imports (e.g. 1002 items), chunk into batches of 50 per HTTP request
    // This avoids HTTP 413 (Request Entity Too Large) from NGINX/reverse proxies.
    let totalImported = 0;
    let totalFailed = 0;
    const allCreatedResponses: any[] = [];
    const allErrors: any[] = [];
    const totalCount = responses.length;
    const baseBatchId = batchData.batchId || `batch-${Date.now()}`;

    for (let i = 0; i < totalCount; i += CHUNK_SIZE) {
      const chunkResponses = responses.slice(i, i + CHUNK_SIZE);
      const chunkPayload = {
        ...batchData,
        batchId: `${baseBatchId}-chunk-${Math.floor(i / CHUNK_SIZE) + 1}`,
        responses: chunkResponses,
      };

      const result = await this.request<any>("/responses/batch/import", {
        method: "POST",
        body: JSON.stringify(chunkPayload),
        timeout: 300000,
      });

      const resData = result?.data || result;
      if (resData) {
        totalImported += resData.imported ?? resData.createdResponses?.length ?? chunkResponses.length;
        totalFailed += resData.failed ?? 0;
        if (Array.isArray(resData.createdResponses)) {
          allCreatedResponses.push(...resData.createdResponses);
        }
        if (Array.isArray(resData.errors)) {
          allErrors.push(...resData.errors);
        }
      }
    }

    return {
      success: true,
      message: `Batch import completed: ${totalImported} responses imported successfully`,
      imported: totalImported,
      total: totalCount,
      failed: totalFailed,
      createdResponses: allCreatedResponses,
      errors: allErrors.length > 0 ? allErrors : undefined,
      data: {
        imported: totalImported,
        total: totalCount,
        failed: totalFailed,
        createdResponses: allCreatedResponses,
        errors: allErrors.length > 0 ? allErrors : undefined,
      },
    };
  }

  async getImportHistory(params?: {
    formId?: string;
    actionType?: string;
    search?: string;
    page?: number;
    limit?: number;
  }) {
    const query = new URLSearchParams();
    if (params?.formId) query.append("formId", params.formId);
    if (params?.actionType) query.append("actionType", params.actionType);
    if (params?.search) query.append("search", params.search);
    if (params?.page) query.append("page", String(params.page));
    if (params?.limit) query.append("limit", String(params.limit));

    const queryString = query.toString();
    const endpoint = queryString ? `/import-history?${queryString}` : "/import-history";
    return this.request<any>(endpoint, { forceNetwork: true });
  }

  async getImportHistoryStats() {
    return this.request<any>("/import-history/stats", { forceNetwork: true });
  }

  async deleteImportHistory(id: string, deleteResponses?: boolean) {
    const query = deleteResponses ? '?deleteResponses=true' : '';
    return this.request<any>(`/import-history/${id}${query}`, {
      method: "DELETE",
    });
  }

  async getImportHistoryResponses(id: string) {
    return this.request<any>(`/import-history/${id}/responses`);
  }

  async undoImportHistory(id: string) {
    return this.request<{
      success: boolean;
      message: string;
      data?: { restoredCount: number; historyId: string; undoneAt: string };
    }>(`/import-history/${id}/undo`, {
      method: "POST",
    });
  }

  async deleteResponse(id: string) {
    return this.request<{ success: boolean; message: string }>(`/responses/${id}`, {
      method: "DELETE",
    });
  }

  async processImages(answers: any, submissionId?: string) {
    return this.request<any>("/responses/process-images", {
      method: "POST",
      body: JSON.stringify({ answers, submissionId }),
    });
  }

  async convertImageUrl(imageUrl: string) {
    return this.request<{ cloudinaryUrl: string }>("/responses/convert-image", {
      method: "POST",
      body: JSON.stringify({ imageUrl }),
    });
  }

  async submitResponse(
    formId: string,
    arg2: any,
    arg3?: any,
  ) {
    let tenantSlug: string | undefined;
    let responseData: any;

    if (typeof arg2 === "string" && arg3 !== undefined) {
      tenantSlug = arg2;
      responseData = arg3;
    } else {
      responseData = arg2;
    }

    return this.request<{ response: any }>(`/responses/${formId}`, {
      method: "POST",
      body: JSON.stringify(responseData),
    });
  }

  async updateResponse(id: string, responseData: any) {
    console.log("API Client: Updating response", id, responseData);
    const result = await this.request<{ response: any }>(`/responses/${id}`, {
      method: "PUT",
      body: JSON.stringify(responseData),
    });
    console.log("API Client: Update response result", result);
    return result;
  }

  async autoFillChassisNumbers(formId: string) {
    console.log("API Client: Auto-filling chassis numbers for form", formId);
    const result = await this.request<{
      defaultValue: string;
      matchedCount: number;
      modifiedCount: number;
    }>(`/responses/form/${formId}/auto-fill-chassis`, {
      method: "POST",
      body: JSON.stringify({}),
    });
    console.log("API Client: Auto-fill chassis result", result);
    return result;
  }

  async bulkUpdateBiwReview(ids: string[], status: "Accepted" | "Rejected" | "Reworked" | null) {
    console.log("API Client: Bulk updating BIW reviews", { ids, status });
    return this.request<{
      success: boolean;
      message: string;
      updatedCount: number;
      skippedCount: number;
    }>(`/responses/bulk-biw-review`, {
      method: "PATCH",
      body: JSON.stringify({ ids, status }),
    });
  }

  async importBiwReviews(formId: string, reviews: any[], fileName?: string, batchId?: string, isFinalBatch: boolean = true) {
    console.log("API Client: Importing BIW reviews via Excel", { formId, count: reviews.length, fileName, batchId, isFinalBatch });
    return this.request<{
      success: boolean;
      message: string;
      data: {
        total: number;
        updatedCount: number;
        unmatchedCount: number;
        skippedCount: number;
        errors: Array<{ row: number; chassis: string; error: string }>;
      };
    }>(`/responses/biw-reviews/import`, {
      method: "POST",
      body: JSON.stringify({ formId, reviews, fileName, batchId, isFinalBatch }),
      timeout: 180000,
    });
  }

  async assignResponse(id: string, assignedTo: string) {
    return this.request(`/responses/${id}/assign`, {
      method: "PATCH",
      body: JSON.stringify({ assignedTo }),
    });
  }

  async exportFormResponses(formId: string, format: "excel" | "csv" = "excel") {
    const headers: Record<string, string> = {};

    if (this.token) {
      headers.Authorization = `Bearer ${this.token}`;
    }

    const response = await fetch(
      `${this.baseUrl}/responses/form/${formId}/export?format=${format}`,
      {
        headers,
      },
    );

    if (!response.ok) {
      throw new ApiError(response.status, null, "Export failed");
    }

    return response.blob();
  }

  // Analytics
  async getDashboardAnalytics() {
    return this.request<any>("/analytics/dashboard");
  }

  async getOverallAnalytics(options?: { startDate?: string; endDate?: string; formIds?: string[] }) {
    const params = new URLSearchParams();
    if (options?.startDate) params.append("startDate", options.startDate);
    if (options?.endDate) params.append("endDate", options.endDate);
    if (options?.formIds && options.formIds.length > 0) {
      params.append("formIds", options.formIds.join(","));
    }
    const query = params.toString() ? `?${params.toString()}` : "";
    return this.request<any>(`/analytics/overall${query}`);
  }

  async getFormAnalytics(formId: string) {
    return this.request<any>(`/analytics/form/${formId}`);
  }

  async getMyReviewStats() {
    return this.get<{
      totalResponses: number;
      reviewed: number;
      accepted: number;
      rejected: number;
      rework: number;
      performanceScore: number;
    }>("/analytics/my-review-stats");
  }

  async getMonthlyCounts(params?: {
    year?: string | number;
    formIds?: string[] | string;
    timestampMode?: 'standard' | 'responsive' | 'dispatched';
  }) {
    const searchParams = new URLSearchParams();
    if (params?.year) searchParams.append("year", String(params.year));
    if (params?.timestampMode) searchParams.append("timestampMode", params.timestampMode);
    if (params?.formIds) {
      const f = Array.isArray(params.formIds) ? params.formIds.join(",") : params.formIds;
      if (f) searchParams.append("formIds", f);
    }
    const qs = searchParams.toString();
    return this.request<any>(`/analytics/monthly-counts${qs ? `?${qs}` : ""}`);
  }

  async getDefectTracker(params?: {
    startDate?: string;
    endDate?: string;
    formIds?: string[] | string;
    timestampMode?: 'standard' | 'responsive' | 'dispatched';
  }) {
    const searchParams = new URLSearchParams();
    if (params?.startDate) searchParams.append("startDate", params.startDate);
    if (params?.endDate) searchParams.append("endDate", params.endDate);
    if (params?.timestampMode) searchParams.append("timestampMode", params.timestampMode);
    if (params?.formIds) {
      const idsStr = Array.isArray(params.formIds) ? params.formIds.join(",") : params.formIds;
      if (idsStr) searchParams.append("formIds", idsStr);
    }
    const query = searchParams.toString();
    return this.get<{
      success: boolean;
      data: { forms: any[]; monthLabel: string };
    }>(`/analytics/defect-tracker${query ? `?${query}` : ""}`);
  }

  async getPerformanceTable(params?: {
    startDate?: string;
    endDate?: string;
    formId?: string;
    formIds?: string[] | string;
    tenantId?: string;
    page?: number;
    limit?: number;
    bypassCache?: boolean;
    forceNetwork?: boolean;
    timestampMode?: 'standard' | 'responsive' | 'dispatched';
  }) {
    let url = "/analytics/performance-table";
    if (params) {
      const searchParams = new URLSearchParams();
      if (params.startDate) searchParams.append("startDate", params.startDate);
      if (params.endDate) searchParams.append("endDate", params.endDate);
      if (params.timestampMode) searchParams.append("timestampMode", params.timestampMode);
      if (params.formIds) {
        const idsStr = Array.isArray(params.formIds) ? params.formIds.join(",") : params.formIds;
        searchParams.append("formIds", idsStr);
      } else if (params.formId) {
        searchParams.append("formId", params.formId);
      }
      if (params.tenantId) searchParams.append("tenantId", params.tenantId);
      if (params.bypassCache || params.forceNetwork) {
        searchParams.append("bypassCache", "true");
        searchParams.append("forceNetwork", "true");
      }
      searchParams.append("page", String(params.page || 1));
      searchParams.append("limit", String(params.limit || 50));
      const query = searchParams.toString();
      if (query) url += `?${query}`;
    }
    return this.get<{
      success: boolean;
      data: any[];
      summary: any;
      meta: any;
      pagination: { page: number; limit: number; hasMore: boolean };
    }>(url, { timeout: 90000 });
  }

  async getInternalTrackingPerformance(params?: { page?: number; limit?: number; search?: string; sortBy?: string; sortOrder?: string }) {
    const query = new URLSearchParams();
    if (params?.page) query.set("page", params.page.toString());
    if (params?.limit) query.set("limit", params.limit.toString());
    if (params?.search) query.set("search", params.search);
    if (params?.sortBy) query.set("sortBy", params.sortBy);
    if (params?.sortOrder) query.set("sortOrder", params.sortOrder);
    return this.get<{ tenants: any[]; users: any[]; pagination: any }>(`/internal-tracking/performance?${query.toString()}`);
  }

  async getTenantPerformanceDetails(tenantId: string) {
    return this.get<{ users: any[]; tenant: any }>(`/internal-tracking/tenant/${tenantId}/performance`);
  }

  // ── Form Session Tracking ─────────────────────────────────────────────────
  // Start a time-tracking session when a user opens a form
  // NOTE: Uses raw fetch because the backend returns { success, sessionId, startedAt }
  // at the top level (not wrapped in data:{}), so the standard request() wrapper won't work.
  async startFormSession(
    formId: string,
    formTitle?: string,
  ): Promise<{ sessionId: string; startedAt: string }> {
    try {
      const headers: Record<string, string> = {
        "Content-Type": "application/json",
      };
      if (this.token) headers.Authorization = `Bearer ${this.token}`;

      const res = await fetch(`${this.baseUrl}/forms/${formId}/track/start`, {
        method: "POST",
        headers,
        body: JSON.stringify({ formTitle }),
      });
      const json = await res.json();

      if (json.sessionId) {
        return {
          sessionId: json.sessionId,
          startedAt: json.startedAt || new Date().toISOString(),
        };
      }
      // Also handle if backend ever wraps it: { success, data: { sessionId } }
      if (json.data?.sessionId) {
        return {
          sessionId: json.data.sessionId,
          startedAt: json.data.startedAt || new Date().toISOString(),
        };
      }
      throw new Error("No sessionId in response");
    } catch (err) {
      console.warn(
        "[apiClient.startFormSession] Failed, using client-side fallback:",
        err,
      );
      // Fallback: local session — startedAt still tracked correctly on the client
      return {
        sessionId: `local-${Date.now()}`,
        startedAt: new Date().toISOString(),
      };
    }
  }

  // Track time spent on an individual question
  async trackQuestionTime(
    formId: string,
    data: {
      sessionId: string;
      questionId: string;
      questionText?: string;
      questionType?: string;
      sectionId?: string;
      sectionTitle?: string;
      timeSpent: number;
      answer?: any;
    },
  ) {
    try {
      return await this.request<any>(`/forms/${formId}/track/question`, {
        method: "POST",
        body: JSON.stringify(data),
      });
    } catch (err) {
      console.warn("[apiClient.trackQuestionTime] Failed (non-critical):", err);
    }
  }

  // Track section completion progress
  async trackFormProgress(
    formId: string,
    data: {
      sessionId: string;
      sectionId?: string;
      sectionTitle?: string;
      timeSpent?: number;
      questionCount?: number;
    },
  ) {
    try {
      return await this.request<any>(`/forms/${formId}/track/progress`, {
        method: "POST",
        body: JSON.stringify(data),
      });
    } catch (err) {
      console.warn("[apiClient.trackFormProgress] Failed (non-critical):", err);
    }
  }

  // Mark the session as complete just before form submission
  async trackFormComplete(
    formId: string,
    data: {
      sessionId: string;
      answers?: any;
    },
  ) {
    try {
      return await this.request<any>(`/forms/${formId}/track/complete`, {
        method: "POST",
        body: JSON.stringify(data),
      });
    } catch (err) {
      console.warn("[apiClient.trackFormComplete] Failed (non-critical):", err);
    }
  }

  // Send a periodic heartbeat to show the session is still alive
  async sendHeartbeat(data: { url?: string; formSessionId?: string }) {
    try {
      return await this.request<any>(`/activity/heartbeat`, {
        method: "POST",
        body: JSON.stringify(data),
      });
    } catch (err) {
      // Heartbeat failures are expected (network issues, etc.) – silently ignore
    }
  }

  // Rank tracking
  async getResponseRank(
    formId: string,
    questionId: string,
    answer: any,
    tenantSlug?: string,
  ) {
    const endpoint = tenantSlug
      ? `/responses/${tenantSlug}/forms/${formId}/rank`
      : `/responses/rank`;

    // Handle array answers (checkboxes) by converting to string if needed
    // The backend expects a single value for matching
    const answerParam = Array.isArray(answer) ? JSON.stringify(answer) : answer;

    const queryParams = new URLSearchParams({
      formId,
      questionId,
      answer: String(answerParam),
    });

    return this.request<{ rank: number }>(
      `${endpoint}?${queryParams.toString()}`,
      { forceNetwork: true }
    );
  }

  async getGlobalFormStats(formId: string) {
    return this.request<{ stats: any[] }>(`/forms/${formId}/global-stats`);
  }

  async getUserAnalytics() {
    return this.request<any>("/analytics/users");
  }

  // OTP Verification
  async sendOtp(mobile: string) {
    return this.request<{ success: boolean; message: string; otp?: string }>(
      "/otp/send",
      {
        method: "POST",
        body: JSON.stringify({ mobile }),
      },
    );
  }

  async verifyOtp(mobile: string, otp: string) {
    return this.request<{ success: boolean; message: string }>("/otp/verify", {
      method: "POST",
      body: JSON.stringify({ mobile, otp }),
    });
  }

  async getSuggestedAnswers(
    formId: string,
    questionId: string,
    answer: any,
    tenantSlug?: string,
  ) {
    const cleanAnswer = String(answer || "").trim().toLowerCase();
    const cacheKey = `${formId}:${questionId}:${cleanAnswer}:${tenantSlug || ""}`;
    const cached = this._suggestionsCache.get(cacheKey);
    if (cached && Date.now() < cached.exp) {
      return cached.data;
    }

    const endpoint = tenantSlug
      ? `/responses/${tenantSlug}/forms/${formId}/suggestions`
      : `/responses/suggestions`;

    const queryParams = new URLSearchParams({
      formId,
      questionId,
      answer: String(answer),
    });

    const result = await this.request<{ suggestedAnswers: Record<string, any> }>(
      `${endpoint}?${queryParams.toString()}`,
      { forceNetwork: true }
    );

    if (result && result.suggestedAnswers) {
      if (this._suggestionsCache.size > 500) this._suggestionsCache.clear();
      this._suggestionsCache.set(cacheKey, { data: result, exp: Date.now() + 60000 });
    }

    return result;
  }

  async getQuestionPreviousAnswers(
    formId: string,
    questionId: string,
    tenantSlug?: string,
  ) {
    const endpoint = tenantSlug
      ? `/responses/${tenantSlug}/forms/${formId}/previous-answers`
      : `/responses/previous-answers`;

    const queryParams = new URLSearchParams({
      formId,
      questionId,
    });

    return this.request<{ answers: string[] }>(
      `${endpoint}?${queryParams.toString()}`,
      { forceNetwork: true }
    );
  }

  async checkChassisExists(
    formId: string,
    chassisNumber: string,
    tenantSlug?: string
  ): Promise<{
    exists: boolean;
    count: number;
    chassisNumber: string;
    lastSubmission?: {
      id: string;
      status: string;
      submittedBy: string;
      createdAt: string;
      biwReview?: string | null;
    } | null;
  }> {
    const endpoint = tenantSlug
      ? `/responses/${tenantSlug}/forms/${formId}/check-chassis`
      : `/responses/check-chassis`;

    const queryParams = new URLSearchParams({
      formId,
      chassisNumber: String(chassisNumber).trim(),
    });

    try {
      const response = await this.request<{
        success: boolean;
        data: {
          exists: boolean;
          count: number;
          chassisNumber: string;
          lastSubmission?: any;
        };
      }>(`${endpoint}?${queryParams.toString()}`, { forceNetwork: true });

      return response?.data || { exists: false, count: 0, chassisNumber };
    } catch (err) {
      console.warn('[checkChassisExists] Request failed:', err);
      return { exists: false, count: 0, chassisNumber };
    }
  }

  async getFormIdentificationNumbers(
    formId: string,
    tenantSlug?: string
  ): Promise<{
    success: boolean;
    count: number;
    data: string[];
    identificationNumbers: string[];
  }> {
    const endpoint = tenantSlug
      ? `/responses/${tenantSlug}/forms/${formId}/identification-numbers`
      : `/responses/form/${formId}/identification-numbers`;

    try {
      const response = await this.request<{
        success: boolean;
        count: number;
        data: string[];
        identificationNumbers: string[];
      }>(endpoint, { forceNetwork: true });

      const list = Array.isArray(response)
        ? response
        : response?.data || response?.identificationNumbers || [];
      return {
        success: true,
        count: list.length,
        data: list,
        identificationNumbers: list,
      };
    } catch (err) {
      console.warn('[getFormIdentificationNumbers] Request failed:', err);
      return { success: false, count: 0, data: [], identificationNumbers: [] };
    }
  }

  async getAdminPerformance(
    adminId: string,
    params?: { startDate?: string; endDate?: string },
  ) {
    const query = new URLSearchParams();
    if (params?.startDate) query.set("startDate", params.startDate);
    if (params?.endDate) query.set("endDate", params.endDate);

    const endpoint = `/analytics/admin/${adminId}/performance${query.toString() ? `?${query.toString()}` : ""}`;
    return this.request<any>(endpoint);
  }

  async getAdminActivity(
    adminId: string,
    params?: { startDate?: string; endDate?: string; limit?: number },
  ) {
    const query = new URLSearchParams();
    if (params?.startDate) query.set("startDate", params.startDate);
    if (params?.endDate) query.set("endDate", params.endDate);
    if (params?.limit !== undefined)
      query.set("limit", params.limit.toString());

    const endpoint = `/analytics/admin/${adminId}/activity${query.toString() ? `?${query.toString()}` : ""}`;
    return this.request<any>(endpoint);
  }
  // Roles

  async getAdminResponseDetails(
    adminId: string,
    params?: { startDate?: string; endDate?: string },
  ) {
    const query = new URLSearchParams();
    if (params?.startDate) query.set("startDate", params.startDate);
    if (params?.endDate) query.set("endDate", params.endDate);

    const endpoint = `/analytics/admin/${adminId}/response-details${query.toString() ? `?${query.toString()}` : ""}`;
    return this.request<{
      totalResponses: number;
      statusBreakdown: { pending: number; verified: number; rejected: number };
      yesNoNA: { yes: number; no: number; na: number };
      formBreakdown: {
        formId: string;
        formTitle: string;
        yes: number;
        no: number;
        na: number;
        responseCount: number; // Updated name
        avgTimeSpent?: number;
        sessionCount?: number;
      }[];
      personalSubmissions?: {
        id: string;
        formTitle: string;
        submittedAt: string;
        status: string;
      }[];
    }>(endpoint);
  }

  async getTenantSubmissionStats(
    tenantId?: string,
    params?: { startDate?: string; endDate?: string },
  ) {
    const query = new URLSearchParams();
    if (tenantId) query.set("tenantId", tenantId);
    if (params?.startDate) query.set("startDate", params.startDate);
    if (params?.endDate) query.set("endDate", params.endDate);
    return this.request<any>(
      `/analytics/tenant/stats${query.toString() ? `?${query.toString()}` : ""}`,
    );
  }
  async getTenantForms(tenantId?: string) {
    // Re-uses the newly added tenant submission stats.
    return this.getTenantSubmissionStats(tenantId);
  }

  // Roles
  async getRoles() {
    return this.request<{ roles: any[] }>("/roles");
  }

  async createRole(roleData: any) {
    return this.request<{ role: any }>("/roles", {
      method: "POST",
      body: JSON.stringify(roleData),
    });
  }

  async updateRole(id: string, roleData: any) {
    return this.request<{ role: any }>(`/roles/${id}`, {
      method: "PUT",
      body: JSON.stringify(roleData),
    });
  }

  async deleteRole(id: string) {
    return this.request(`/roles/${id}`, {
      method: "DELETE",
    });
  }

  async getAvailablePermissions() {
    return this.request<{ permissions: string[] }>("/roles/permissions");
  }

  async assignRole(userId: string, roleId: string) {
    return this.request("/roles/assign", {
      method: "POST",
      body: JSON.stringify({ userId, roleId }),
    });
  }

  async getUsersByRole(roleId: string) {
    return this.request<{ users: any[]; role: any; pagination: any }>(
      `/roles/${roleId}/users`,
    );
  }

  // Files
  async uploadFile(
    file: File,
    category: string = "general",
    associatedId?: string,
    onProgress?: (progress: {
      percentage: number;
      loaded: number;
      total: number;
      timeRemaining?: number;
      speed?: number;
    }) => void,
  ) {
    // Validate file size (25MB limit)
    const maxSize = 25 * 1024 * 1024;
    if (file.size > maxSize) {
      throw new ApiError(
        400,
        null,
        `File size (${(file.size / 1024 / 1024).toFixed(2)}MB) exceeds maximum limit of 25MB`,
      );
    }

    // Normalize category
    const normalizedCategory = category === "form" ? "forms" : category;

    // Helper for direct Cloudinary upload via backend
    const performDirectUpload = async () => {
      console.log("[ApiClient] Uploading directly to Cloudinary via /upload/direct...");
      const formData = new FormData();
      formData.append("file", file);
      formData.append("category", normalizedCategory);
      if (associatedId) formData.append("associatedId", associatedId);

      const uploadHeaders: Record<string, string> = {};
      if (this.token) {
        uploadHeaders["Authorization"] = `Bearer ${this.token}`;
      }

      const controller = new AbortController();
      const timeoutId = setTimeout(() => controller.abort(), 30000);
      let res: Response;
      try {
        res = await fetch(`${this.baseUrl}/upload/direct`, {
          method: "POST",
          headers: uploadHeaders,
          body: formData,
          signal: controller.signal,
        });
      } finally {
        clearTimeout(timeoutId);
      }

      if (!res.ok) {
        const errText = await res.text();
        console.error("[ApiClient] Direct upload failed:", res.status, errText);
        throw new ApiError(res.status, null, "Failed to upload file");
      }

      const data = await res.json();
      const directUrl = data.publicUrl || data.url;
      console.log("[ApiClient] Direct upload successful:", directUrl);

      if (onProgress) {
        onProgress({ percentage: 100, loaded: file.size, total: file.size });
      }

      return {
        key: data.key || file.name,
        publicUrl: directUrl,
        url: directUrl,
        size: file.size,
        type: file.type,
        name: file.name,
      };
    };

    try {
      // STEP 1: Request presigned URL or direct upload directive from backend
      const presignedEndpoint = "/upload/presigned-url";
      const uploadApiUrl = `${this.baseUrl}${presignedEndpoint}`;

      const headers: Record<string, string> = {
        "Content-Type": "application/json",
      };
      if (this.token) {
        headers["Authorization"] = `Bearer ${this.token}`;
      }

      let presignedData: any = null;
      try {
        const presignedResponse = await fetch(uploadApiUrl, {
          method: "POST",
          headers,
          body: JSON.stringify({
            filename: file.name,
            fileType: file.type,
            category: normalizedCategory,
            ...(associatedId && { associatedId }),
          }),
        });

        if (presignedResponse.ok) {
          presignedData = await presignedResponse.json();
        }
      } catch (pErr) {
        console.warn("[ApiClient] Presigned URL fetch failed, falling back to direct upload:", pErr);
      }

      // If backend asks for direct upload, presigned failed, or uploadUrl is relative/missing, use direct upload
      if (
        !presignedData ||
        presignedData.useDirectUpload ||
        !presignedData.uploadUrl ||
        !presignedData.uploadUrl.startsWith("http") ||
        presignedData.uploadUrl.includes("/upload/direct")
      ) {
        return await performDirectUpload();
      }

      const { uploadUrl, key, publicUrl } = presignedData;

      // STEP 2: Direct S3 upload if presigned URL is valid
      return new Promise((resolve, reject) => {
        const xhr = new XMLHttpRequest();
        const startTime = Date.now();

        xhr.upload.addEventListener("progress", (event) => {
          if (event.lengthComputable && onProgress) {
            const percentage = Math.round((event.loaded / event.total) * 100);
            const elapsed = Date.now() - startTime;
            const speed = event.loaded / (elapsed / 1000);
            const remaining = (event.total - event.loaded) / speed;
            const timeRemaining = isFinite(remaining)
              ? Math.round(remaining)
              : undefined;

            onProgress({
              percentage,
              loaded: event.loaded,
              total: event.total,
              speed,
              timeRemaining,
            });
          }
        });

        xhr.addEventListener("load", () => {
          if (xhr.status >= 200 && xhr.status < 300) {
            console.log("Upload successful:", publicUrl);
            resolve({
              key,
              publicUrl,
              url: publicUrl,
              size: file.size,
              type: file.type,
              name: file.name,
            });
          } else {
            console.warn("S3 upload failed, falling back to direct upload...");
            performDirectUpload().then(resolve).catch(reject);
          }
        });

        xhr.addEventListener("error", () => {
          console.warn("S3 upload network error, falling back to direct upload...");
          performDirectUpload().then(resolve).catch(reject);
        });

        xhr.addEventListener("abort", () => {
          reject(new ApiError(0, null, "Upload aborted by user"));
        });

        xhr.open("PUT", uploadUrl);
        xhr.setRequestHeader("Content-Type", file.type);
        xhr.send(file);
      });
    } catch (error: any) {
      console.warn("Standard upload flow failed, attempting direct upload fallback:", error);
      return await performDirectUpload();
    }
  }

  resolveUploadedFileUrl(uploadResult: any) {
    console.log("[resolveUploadedFileUrl] Input:", uploadResult);

    if (!uploadResult) {
      console.warn("[resolveUploadedFileUrl] No upload result provided");
      return "";
    }

    if (typeof uploadResult === "string") {
      console.log(
        "[resolveUploadedFileUrl] Returning string URL:",
        uploadResult,
      );
      return this.ensureAbsoluteFileUrl(uploadResult);
    }

    if (uploadResult.publicUrl) {
      console.log(
        "[resolveUploadedFileUrl] Using publicUrl:",
        uploadResult.publicUrl,
      );
      return this.ensureAbsoluteFileUrl(uploadResult.publicUrl);
    }

    if (uploadResult.url) {
      console.log("[resolveUploadedFileUrl] Using url:", uploadResult.url);
      return this.ensureAbsoluteFileUrl(uploadResult.url);
    }

    if (uploadResult.secureUrl) {
      console.log(
        "[resolveUploadedFileUrl] Using secureUrl:",
        uploadResult.secureUrl,
      );
      return this.ensureAbsoluteFileUrl(uploadResult.secureUrl);
    }

    if (uploadResult.location) {
      console.log(
        "[resolveUploadedFileUrl] Using location:",
        uploadResult.location,
      );
      return this.ensureAbsoluteFileUrl(uploadResult.location);
    }

    if (uploadResult.file && uploadResult.file.url) {
      console.log(
        "[resolveUploadedFileUrl] Using file.url:",
        uploadResult.file.url,
      );
      return this.ensureAbsoluteFileUrl(uploadResult.file.url);
    }

    console.warn(
      "[resolveUploadedFileUrl] No URL found in result:",
      uploadResult,
    );
    return "";
  }

  async getUserFiles() {
    return this.request<{ files: any[] }>("/files");
  }

  async deleteFile(id: string) {
    return this.request(`/files/${id}`, {
      method: "DELETE",
    });
  }

  getFileUrl(filename: string) {
    return `${this.baseUrl}/files/${filename}`;
  }

  // Profile
  async getUserProfile() {
    return this.request<{ profile: any }>("/profile");
  }

  async updateUserProfile(profileData: any) {
    return this.request<{ profile: any; user?: any }>("/profile", {
      method: "PUT",
      body: JSON.stringify(profileData),
    });
  }

  async updateProfileSettings(settings: any) {
    return this.request<{ profile: any }>("/profile/settings", {
      method: "PATCH",
      body: JSON.stringify(settings),
    });
  }

  async uploadAvatar(file: File) {
    const formData = new FormData();
    formData.append("avatar", file);

    const headers: Record<string, string> = {};

    if (this.token) {
      headers.Authorization = `Bearer ${this.token}`;
    }

    const response = await fetch(`${this.baseUrl}/profile/avatar`, {
      method: "POST",
      headers,
      body: formData,
    });

    const data: ApiResponse<any> = await response.json();

    if (!response.ok || !data.success) {
      throw new ApiError(response.status, data, data.message);
    }

    return data.data;
  }

  // Tenants (SuperAdmin only)
  async getTenants(search: string = "", status: string = "all") {
    return this.request<{ tenants: any[]; total: number }>(
      `/tenants?search=${search}&status=${status}`,
    );
  }

  async getTenantsMinimal() {
    return this.request<{ tenants: any[] }>("/tenants/minimal");
  }

  async getTenant(tenantId: string) {
    return this.request<{ tenant: any }>(`/tenants/${tenantId}`);
  }

  async createTenant(tenantData: any) {
    return this.request<{ tenant: any; admin: any }>("/tenants", {
      method: "POST",
      body: JSON.stringify(tenantData),
    });
  }

  async updateTenant(tenantId: string, tenantData: any) {
    return this.request<{ tenant: any; admin?: any }>(`/tenants/${tenantId}`, {
      method: "PUT",
      body: JSON.stringify(tenantData),
    });
  }

  async deleteTenant(tenantId: string) {
    return this.request(`/tenants/${tenantId}`, {
      method: "DELETE",
    });
  }

  async getTenantStats(tenantId: string) {
    return this.request<{ stats: any }>(`/tenants/${tenantId}/stats`);
  }

  async getOfficeLocation() {
    return this.get<{ lat: number; lng: number; radius: number }>(
      "/tenants/office-location",
    );
  }

  async getTenantMessages() {
    return this.request<any[]>("/messages/tenant-messages");
  }

  async updateOfficeLocation(data: {
    lat: number;
    lng: number;
    radius: number;
  }) {
    console.log("API Client: Updating office location", data);
    const result = await this.request<{ success: boolean }>(
      "/tenants/office-location",
      {
        method: "PUT",
        body: JSON.stringify(data),
      },
    );
    console.log("API Client: Update office location result", result);
    return { success: true, data: result };
  }

  async toggleTenantStatus(tenantId: string) {
    return this.request<{ tenant: any }>(`/tenants/${tenantId}/toggle-status`, {
      method: "PATCH",
    });
  }

  async addAdminToTenant(
    tenantId: string,
    adminData: {
      firstName: string;
      lastName: string;
      email: string;
      password: string;
    },
  ) {
    return this.request<{
      admin: {
        _id: string;
        firstName: string;
        lastName: string;
        email: string;
        role: string;
        isActive: boolean;
      };
    }>(`/tenants/${tenantId}/add-admin`, {
      method: "POST",
      body: JSON.stringify(adminData),
    });
  }

  async removeAdminFromTenant(tenantId: string, adminId: string) {
    return this.request(`/tenants/${tenantId}/remove-admin/${adminId}`, {
      method: "DELETE",
    });
  }

  async updateTenantInternalTracking(
    tenantId: string,
    data: { internalTrackingEnabled: boolean; allowedTenantIds: string[] },
  ) {
    return this.request<any>(`/internal-tracking/${tenantId}`, {
      method: "PUT",
      body: JSON.stringify(data),
    });
  }

  // Parameters
  async getParameters(params?: {
    type?: "main" | "followup";
    search?: string;
    formId?: string;
  }) {
    const query = new URLSearchParams();

    if (params?.type) {
      query.set("type", params.type);
    }

    if (params?.search) {
      query.set("search", params.search);
    }

    if (params?.formId) {
      query.set("formId", params.formId);
    }

    const endpoint = `/parameters${query.toString() ? `?${query.toString()}` : ""
      }`;

    return this.request<{ parameters: any[] }>(endpoint);
  }

  async createParameter(parameterData: {
    name: string;
    type: "main" | "followup";
    formId: string;
    tenantId?: string;
  }) {
    return this.request<{ parameter: any }>("/parameters", {
      method: "POST",
      body: JSON.stringify(parameterData),
    });
  }

  async updateParameter(
    id: string,
    parameterData: {
      name: string;
      type: "main" | "followup";
      formId: string;
    },
  ) {
    return this.request<{ parameter: any }>(`/parameters/${id}`, {
      method: "PUT",
      body: JSON.stringify(parameterData),
    });
  }

  async deleteParameter(id: string) {
    return this.request(`/parameters/${id}`, {
      method: "DELETE",
    });
  }
  async processBulkImages(answers: any, batchId?: string) {
    return this.request<any>("/responses/process-bulk-images", {
      method: "POST",

      body: JSON.stringify({ answers, batchId }),
    });
  }

  async generatePDF(options: {
    htmlContent: string;
    filename?: string;
    format?: "custom" | "a4" | "a4-portrait";
    compressed?: boolean;
  }): Promise<Blob> {
    const url = `${this.baseUrl}/pdf/generate`;
    const headers: Record<string, string> = {
      "Content-Type": "application/json",
    };

    if (this.token) {
      headers.Authorization = `Bearer ${this.token}`;
    }

    const requestBody = {
      htmlContent: options.htmlContent,
      filename: options.filename || "report.pdf",
      format: options.format || "custom",
      compressed: false,
    };

    try {
      const controller = new AbortController();
      const timeoutId = setTimeout(() => controller.abort(), 120000); // 2 minute timeout

      const response = await fetch(url, {
        method: "POST",
        headers,
        body: JSON.stringify(requestBody),
        signal: controller.signal,
      });

      clearTimeout(timeoutId);

      if (!response.ok) {
        const errorData = await response.json().catch(() => ({}));
        console.error("API Error Response:", errorData);
        throw new Error(
          errorData.details ||
          errorData.error ||
          `PDF generation failed: ${response.statusText}`,
        );
      }

      return response.blob();
    } catch (error: any) {
      if (error.name === "AbortError") {
        throw new Error(
          "PDF generation timed out (120s). The document may be too large. Try with fewer sections or images.",
        );
      }
      throw error;
    }
  }
  // Add this new method to your client class
  async generateOverallPDF(options: {
    htmlContent: string;
    filename?: string;
  }): Promise<Blob> {
    const url = `${this.baseUrl}/pdf/generate-overall`;
    const headers: Record<string, string> = {
      "Content-Type": "application/json",
    };

    if (this.token) {
      headers.Authorization = `Bearer ${this.token}`;
    }

    const requestBody = {
      htmlContent: options.htmlContent,
      filename: options.filename || "overall-report.pdf",
    };

    try {
      const controller = new AbortController();
      const timeoutId = setTimeout(() => controller.abort(), 120000);

      const response = await fetch(url, {
        method: "POST",
        headers,
        body: JSON.stringify(requestBody),
        signal: controller.signal,
      });

      clearTimeout(timeoutId);

      if (!response.ok) {
        const errorData = await response.json().catch(() => ({}));
        throw new Error(
          errorData.details || errorData.error || `PDF generation failed: ${response.statusText}`
        );
      }

      return response.blob();
    } catch (error: any) {
      if (error.name === "AbortError") {
        throw new Error("PDF generation timed out (120s).");
      }
      throw error;
    }
  }
  // Form Invite Management
  async uploadInvites(formId: string, formData: FormData) {
    const url = `${this.baseUrl}/forms/${formId}/invites/upload`;

    const headers: Record<string, string> = {};

    if (this.token) {
      headers.Authorization = `Bearer ${this.token}`;
    }

    // Don't set Content-Type for FormData - browser will set it automatically with boundary

    const response = await fetch(url, {
      method: "POST",
      headers,
      body: formData,
    });

    const data: ApiResponse<any> = await response.json();

    if (!response.ok || !data.success) {
      throw new ApiError(response.status, data, data.message);
    }

    return data;
  }

  async sendInvites(
    formId: string,
    data: { emails: Array<{ email: string; phone?: string }> },
  ) {
    const response = await this.request<any>(`/forms/${formId}/invites/send`, {
      method: "POST",
      body: JSON.stringify(data),
    });

    // Your backend returns {success: true, message: '...', data: {...}}
    // The this.request() method already extracts the 'data' field
    // So 'response' here IS the data object
    return {
      success: true, // Manually add this back
      message: "Invites processed successfully",
      data: response, // response contains {total, successful, failed, results, failures}
    };
  }

  async getInviteStats(formId: string) {
    return this.request<{
      form: any;
      invites: {
        total: number;
        sent: number;
        responded: number;
        expired: number;
        responseRate: number;
      };
      responses: {
        total: number;
        invited: number;
        public: number;
      };
    }>(`/forms/${formId}/invites/stats`);
  }

  async getFormInvites(
    formId: string,
    options?: {
      page?: number;
      limit?: number;
      search?: string;
      status?: string;
      dateFilter?: string;
      startDate?: string;
      endDate?: string;
      sortBy?: string;
      sortOrder?: string;
    },
  ) {
    const query = new URLSearchParams();

    if (options) {
      Object.entries(options).forEach(([key, value]) => {
        if (value !== undefined && value !== "") {
          query.append(key, value.toString());
        }
      });
    }

    const endpoint = `/forms/${formId}/invites${query.toString() ? `?${query.toString()}` : ""
      }`;
    const url = `${this.baseUrl}${endpoint}`;

    const headers: Record<string, string> = {
      "Content-Type": "application/json",
    };

    if (this.token) {
      headers.Authorization = `Bearer ${this.token}`;
    }

    const response = await fetch(url, {
      headers,
    });

    const data: ApiResponse<any> = await response.json();

    if (!response.ok || !data.success) {
      throw new ApiError(
        response.status,
        data,
        data.message || "Failed to fetch invites",
      );
    }

    return data.data;
  }

  // WhatsApp Invite Management
  async uploadWhatsAppInvites(formId: string, formData: FormData) {
    const url = `${this.baseUrl}/forms/${formId}/invites/whatsapp/upload`;

    const headers: Record<string, string> = {};

    if (this.token) {
      headers.Authorization = `Bearer ${this.token}`;
    }

    const response = await fetch(url, {
      method: "POST",
      headers,
      body: formData,
    });

    const data: ApiResponse<any> = await response.json();

    if (!response.ok || !data.success) {
      throw new ApiError(response.status, data, data.message);
    }

    return data;
  }

  async sendWhatsAppInvites(
    formId: string,
    data: { phones: Array<{ phone: string; email?: string }> },
  ) {
    const response = await this.request<any>(
      `/forms/${formId}/invites/whatsapp/send`,
      {
        method: "POST",
        body: JSON.stringify(data),
      },
    );

    return {
      success: true,
      message: "WhatsApp invites processed successfully",
      data: response,
    };
  }

  // SMS Invite Management
  async sendSMSInvites(
    formId: string,
    data: { phones: Array<{ phone: string; email?: string }> },
  ) {
    const response = await this.request<any>(
      `/forms/${formId}/invites/sms/send`,
      {
        method: "POST",
        body: JSON.stringify(data),
      },
    );

    return {
      success: true,
      message: "SMS invites processed successfully",
      data: response,
    };
  }

  async getUnassignedResponses(params?: {
    tenantId?: string;
    startDate?: string;
    endDate?: string;
    limit?: number;
  }) {
    const query = new URLSearchParams();
    if (params?.tenantId) query.set("tenantId", params.tenantId);
    if (params?.startDate) query.set("startDate", params.startDate);
    if (params?.endDate) query.set("endDate", params.endDate);
    if (params?.limit) query.set("limit", params.limit.toString());

    const endpoint = `/responses/unassigned${query.toString() ? `?${query.toString()}` : ""}`;
    return this.request<{ responses: any[]; total: number; hasMore: boolean }>(
      endpoint,
    );
  }

  async assignResponses(data: { responseIds: string[]; adminId: string }) {
    return this.request<{ modifiedCount: number }>("/responses/assign", {
      method: "POST",
      body: JSON.stringify(data),
    });
  }

  async autoAssignResponse(
    responseId: string,
    data: {
      tenantId: string;
    },
  ) {
    console.log(`[API] Calling autoAssignResponse with:`, { responseId, data });
    try {
      const result = await this.request<{
        responseId: string;
        assignedTo: string;
        adminLoad: Record<string, number>;
      }>(`/responses/${responseId}/auto-assign`, {
        method: "POST",
        body: JSON.stringify(data),
      });
      console.log(`[API] autoAssignResponse result:`, result);
      return result;
    } catch (error) {
      console.error(`[API] autoAssignResponse error:`, error);
      throw error;
    }
  }

  // Also add this helper method to get available admins for assignment
  async getAvailableAdmins(params?: { tenantId?: string; role?: string }) {
    const query = new URLSearchParams();
    if (params?.tenantId) query.set("tenantId", params.tenantId);
    if (params?.role) query.set("role", params.role);

    const endpoint = `/users/available${query.toString() ? `?${query.toString()}` : ""}`;
    return this.request<{ users: any[] }>(endpoint);
  }

  // Activity Analytics
  async getTenantActivitySummary(
    tenantId: string,
    params?: { startDate?: string; endDate?: string; role?: string },
  ) {
    const query = new URLSearchParams();
    if (params?.startDate) query.set("startDate", params.startDate);
    if (params?.endDate) query.set("endDate", params.endDate);
    if (params?.role) query.set("role", params.role);

    return this.request<any>(
      `/activity/tenant/${tenantId}/summary${query.toString() ? `?${query.toString()}` : ""}`,
    );
  }

  async getUserTimeline(
    userId: string,
    params?: { limit?: number; startDate?: string; endDate?: string },
  ) {
    const query = new URLSearchParams();
    if (params?.limit) query.set("limit", params.limit.toString());
    if (params?.startDate) query.set("startDate", params.startDate);
    if (params?.endDate) query.set("endDate", params.endDate);

    return this.request<any>(
      `/activity/user/${userId}/timeline${query.toString() ? `?${query.toString()}` : ""}`,
    );
  }

  async getFormSessions(
    formId: string,
    params?: { startDate?: string; endDate?: string },
  ) {
    const query = new URLSearchParams();
    if (params?.startDate) query.set("startDate", params.startDate);
    if (params?.endDate) query.set("endDate", params.endDate);

    return this.request<any>(
      `/activity/forms/${formId}/sessions${query.toString() ? `?${query.toString()}` : ""}`,
    );
  }

  // Attendance
  async getAttendance(params?: {
    startDate?: string;
    endDate?: string;
    userId?: string;
    page?: number;
    limit?: number;
    tenantId?: string;
  }) {
    const query = new URLSearchParams();
    if (params?.startDate) query.set("startDate", params.startDate);
    if (params?.endDate) query.set("endDate", params.endDate);
    if (params?.userId) query.set("userId", params.userId);
    if (params?.page) query.set("page", params.page.toString());
    if (params?.limit) query.set("limit", params.limit.toString());
    if (params?.tenantId) query.set("tenantId", params.tenantId);

    const url = `${this.baseUrl}/attendance${query.toString() ? `?${query.toString()}` : ""}`;
    const headers: Record<string, string> = { "Content-Type": "application/json" };
    if (this.token) headers.Authorization = `Bearer ${this.token}`;

    const res = await fetch(url, { headers });
    const json = await res.json();

    console.log("📥 [getAttendance] raw response:", json);

    if (!res.ok) {
      throw new ApiError(res.status, json, json.message || "Failed to fetch attendance");
    }

    // Handle both shapes defensively
    if (json.data?.logs) return { logs: json.data.logs, pagination: json.data.pagination };
    if (json.logs) return { logs: json.logs, pagination: json.pagination };
    return { logs: [], pagination: null };
  }

  async getAttendanceSummary(date?: string) {
    const query = date ? `?date=${date}` : "";
    return this.request<{
      date: string;
      totalUsers: number;
      present: number;
      absent: number;
      activeNow: number;
      users: any[];
    }>(`/attendance/summary${query}`);
  }

  async getMyAttendance(params?: {
    startDate?: string;
    endDate?: string;
    page?: number;
    limit?: number;
  }) {
    const query = new URLSearchParams();
    if (params?.startDate) query.set("startDate", params.startDate);
    if (params?.endDate) query.set("endDate", params.endDate);
    if (params?.page) query.set("page", params.page.toString());
    if (params?.limit) query.set("limit", params.limit.toString());

    return this.request<{ logs: any[]; summary: any; pagination: any }>(
      `/attendance/my${query.toString() ? `?${query.toString()}` : ""}`,
    );
  }

  async getAttendanceUsers() {
    return this.request<{ users: any[] }>("/attendance/users");
  }

  async exportAttendance(params?: {
    startDate?: string;
    endDate?: string;
    userId?: string;
    tenantId?: string;
  }) {
    const query = new URLSearchParams();
    if (params?.startDate) query.set("startDate", params.startDate);
    if (params?.endDate) query.set("endDate", params.endDate);
    if (params?.userId) query.set("userId", params.userId);
    if (params?.tenantId) query.set("tenantId", params.tenantId);

    return this.request<any[]>(
      `/attendance/export${query.toString() ? `?${query.toString()}` : ""}`,
    );
  }

  async updateLastActive(sessionLogId: string) {
    return this.request("/attendance/heartbeat", {
      method: "POST",
      body: JSON.stringify({ sessionLogId }),
    });
  }

  async updateLoginLocation(sessionLogId: string, location: any) {
    return this.request("/attendance/login-location", {
      method: "PUT",
      body: JSON.stringify({ sessionLogId, location }),
    });
  }

  async createShift(shiftData: any) {
    return this.request("/hr/shifts", {
      method: "POST",
      body: JSON.stringify(shiftData),
    });
  }

  async getShifts(options?: { forceNetwork?: boolean }) {
    return this.request<{ data: any[] }>("/hr/shifts", { forceNetwork: options?.forceNetwork });
  }

  async updateShift(id: string, shiftData: any) {
    return this.request(`/hr/shifts/${id}`, {
      method: "PUT",
      body: JSON.stringify(shiftData),
    });
  }

  async deleteShift(id: string) {
    return this.request(`/hr/shifts/${id}`, {
      method: "DELETE",
    });
  }

  async getAvailableInspectors() {
    return this.request<{ data: any[] }>("/hr/shifts/available-inspectors");
  }

  async assignInspectorsToShift(shiftId: string, inspectorIds: string[]) {
    return this.request(`/hr/shifts/${shiftId}/assign`, {
      method: "POST",
      body: JSON.stringify({ inspectorIds }),
    });
  }

  async removeInspectorsFromShift(shiftId: string, inspectorIds: string[]) {
    return this.request(`/hr/shifts/${shiftId}/remove`, {
      method: "DELETE",
      body: JSON.stringify({ inspectorIds }),
    });
  }

  async sendAttendanceOTP() {
    return this.request("/hr/attendance/send-otp", {
      method: "POST",
    });
  }

  async checkIn(location: {
    lat: number;
    lng: number;
    accuracy: number;
    otp?: string;
  }) {
    const res = await this.request<{ data: any }>("/hr/attendance/checkin", {
      method: "POST",
      body: JSON.stringify(location),
    });
    this.invalidateCacheByPrefix("/hr/attendance");
    return res;
  }

  async checkOut(location: { lat: number; lng: number; accuracy: number }) {
    const res = await this.request<{ data: any }>("/hr/attendance/checkout", {
      method: "POST",
      body: JSON.stringify(location),
    });
    this.invalidateCacheByPrefix("/hr/attendance");
    return res;
  }

  async startLunchBreak() {
    const res = await this.request<{ data: any }>("/hr/attendance/lunch-start", {
      method: "POST",
    });
    this.invalidateCacheByPrefix("/hr/attendance");
    return res;
  }

  async endLunchBreak() {
    const res = await this.request<{ data: any }>("/hr/attendance/lunch-end", {
      method: "POST",
    });
    this.invalidateCacheByPrefix("/hr/attendance");
    return res;
  }

  async getMyHRAttendanceStatus() {
    return this.request<{ data: any }>("/hr/attendance/my-status", {
      forceNetwork: true,
    });
  }

  async getMyHRAttendanceHistory(params?: { page?: number; limit?: number }) {
    const query = new URLSearchParams();
    if (params?.page) query.set("page", params.page.toString());
    if (params?.limit) query.set("limit", params.limit.toString());
    return this.request<{ data: any }>(
      "/hr/attendance/my-history" +
      (query.toString() ? `?${query.toString()}` : ""),
    );
  }

  async getMyMonthlyAttendanceSummary(params?: {
    month?: number;
    year?: number;
    inspectorId?: string;
  }) {
    const query = new URLSearchParams();
    if (params?.month) query.set("month", params.month.toString());
    if (params?.year) query.set("year", params.year.toString());
    if (params?.inspectorId) query.set("inspectorId", params.inspectorId);
    return this.request<{
      data: {
        month: number;
        year: number;
        monthName: string;
        totalWorkingHours: number;
        targetMonthlyHours: number;
        expectedHoursSoFar: number;
        presentDays: number;
        halfDays: number;
        lateDays: number;
        earlyCheckoutDays: number;
        avgDailyHours: number;
        daysInMonth: number;
        currentDay: number;
        workingDaysSoFar: number;
        totalWorkingDaysInMonth: number;
        attendanceRate: number;
        records: Array<{
          _id: string;
          date: string;
          checkInTime?: string;
          checkOutTime?: string;
          workingHours?: number;
          status?: string;
          isLate?: boolean;
          isHalfDay?: boolean;
          isEarlyCheckout?: boolean;
          shift?: any;
          shiftName?: string;
          punches?: any[];
        }>;
      };
    }>(
      "/hr/attendance/my-monthly-summary" +
      (query.toString() ? `?${query.toString()}` : ""),
    );
  }

  async getMyHRShift() {
    return this.request<{ data: any }>("/hr/attendance/my-shift");
  }

  async getHRShifts() {
    return this.request<{ data: any[] }>("/hr/shifts");
  }

  async getHRAttendanceReport(params: {
    startDate: string;
    endDate: string;
    inspectorId?: string;
    status?: string;
    shiftId?: string;
    role?: string;
    forceNetwork?: boolean;
  }) {
    const query = new URLSearchParams();
    Object.entries(params).forEach(([key, value]) => {
      if (key === 'forceNetwork') {
        if (value === true) query.set('forceNetwork', 'true');
      } else if (value) {
        query.set(key, String(value));
      }
    });
    console.log("getHRAttendanceReport - query:", query.toString());
    return this.request<{ data: any }>(
      "/hr/attendance/report?" + query.toString(),
      { forceNetwork: params.forceNetwork }
    );
  }

  async exportHRAttendanceReport(params: {
    startDate: string;
    endDate: string;
    inspectorId?: string;
    status?: string;
    shiftId?: string;
    role?: string;
  }) {
    const query = new URLSearchParams();
    Object.entries(params).forEach(([key, value]) => {
      if (value) query.set(key, value);
    });

    const headers: Record<string, string> = {};
    if (this.token) headers.Authorization = `Bearer ${this.token}`;

    const response = await fetch(
      `${this.baseUrl}/hr/attendance/export?${query.toString()}`,
      { headers },
    );
    if (!response.ok)
      throw new ApiError(response.status, null, "Export failed");
    return response.blob();
  }

  async getHRTenantSummary() {
    return this.request<{ data: any }>("/hr/attendance/summary");
  }



  async updateAttendanceTime(
    id: string,
    data: {
      checkIn?: string | null;
      checkOut?: string | null;
      status?: string;
      shift?: string;
    }
  ): Promise<{ data: any; success: boolean; message?: string }> {
    console.log("📤 [API] updateAttendanceTime called:", { id, data });

    try {
      const result = await this.request<{ data: any }>(`/attendance/${id}/time`, {
        method: "PUT",
        body: JSON.stringify(data),
      });
      console.log("📥 [API] updateAttendanceTime response:", result);
      return result;
    } catch (error) {
      console.error("❌ [API] updateAttendanceTime error:", error);
      throw error;
    }
  }

  async createAttendance(data: {
    userId: string;
    date: string;
    status: string;
    checkIn?: string | null;
    checkOut?: string | null;
    workingHours?: number;
    shift?: string;
  }) {
    return this.request<{ data: any }>("/attendance/create", {
      method: "POST",
      body: JSON.stringify(data),
    });
  }

  // --- LEAVE MANAGEMENT ---
  async applyLeave(data: {
    leaveType: string;
    startDate: string;
    endDate: string;
    reason: string;
  }) {
    return this.request<{ success: boolean; data: any }>("/hr/leaves/apply", {
      method: "POST",
      body: JSON.stringify(data),
    });
  }

  async getMyLeaves(params?: { page?: number; limit?: number }) {
    const query = new URLSearchParams();
    if (params?.page) query.set("page", params.page.toString());
    if (params?.limit) query.set("limit", params.limit.toString());
    const url =
      "/hr/leaves/my" + (query.toString() ? `?${query.toString()}` : "");
    const res = await this.request<{
      success: boolean;
      data: any[];
      pagination?: any;
    }>(url);
    console.log("getMyLeaves raw response:", res);
    return res;
  }

  async getAllLeaves(
    params?:
      | { page?: number; limit?: number; getAll?: boolean; status?: string }
      | string,
  ) {
    let url = "/hr/leaves/all";
    if (typeof params === "string") {
      url += params ? `?status=${params}` : "";
    } else if (params) {
      const query = new URLSearchParams();
      if (params.page) query.set("page", params.page.toString());
      if (params.limit) query.set("limit", params.limit.toString());
      if (params.getAll) query.set("getAll", "true");
      if (params.status) query.set("status", params.status);
      if (query.toString()) url += `?${query.toString()}`;
    }
    return this.request<{ success: boolean; data: any[]; pagination?: any }>(
      url,
    );
  }

  async updateLeaveStatus(
    id: string,
    status: "approved" | "rejected",
    comments?: string,
  ) {
    return this.request<{ success: boolean; data: any }>(
      `/hr/leaves/${id}/status`,
      {
        method: "PUT",
        body: JSON.stringify({ status, comments }),
      },
    );
  }

  // --- PERMISSION MANAGEMENT ---
  async applyPermission(data: {
    permissionType: string;
    date: string;
    startTime: string;
    endTime: string;
    duration: number;
    reason: string;
  }) {
    return this.request<{ success: boolean; data: any }>(
      "/hr/permissions/apply",
      {
        method: "POST",
        body: JSON.stringify(data),
      },
    );
  }

  async getMyPermissions() {
    return this.request<{ success: boolean; data: any[] }>(
      "/hr/permissions/my",
    );
  }

  async getAllPermissions(status?: string) {
    const url = "/hr/permissions/all" + (status ? `?status=${status}` : "");
    return this.request<{ success: boolean; data: any[] }>(url);
  }

  async updatePermissionStatus(id: string, status: "approved" | "rejected") {
    return this.request<{ success: boolean; data: any }>(
      `/hr/permissions/${id}/status`,
      {
        method: "PUT",
        body: JSON.stringify({ status }),
      },
    );
  }

  // --- NOTIFICATIONS ---
  async getMyNotifications() {
    if (!this.token) throw new Error("No auth token");

    const url = `${this.baseUrl}/hr/notifications/my`;
    const headers: Record<string, string> = {
      "Content-Type": "application/json",
      Authorization: `Bearer ${this.token}`,
    };

    const response = await fetch(url, { headers });
    const data = await response.json();

    // Return both data and unreadCount
    return {
      data: data.data || [],
      unreadCount: data.unreadCount || 0,
    };
  }

  async markNotificationAsRead(id: string) {
    return this.request<{ success: boolean }>(`/hr/notifications/${id}/read`, {
      method: "PUT",
    });
  }

  async markAllNotificationsAsRead() {
    return this.request<{ success: boolean }>(
      "/hr/notifications/mark-all-read",
      {
        method: "PUT",
      },
    );
  }

  // --- ANALYTICS INVITES ---
  async uploadAnalyticsInvites(formId: string, file: File) {
    const formData = new FormData();
    formData.append("file", file);
    return this.request<{
      total: number;
      valid: number;
      invalid: number;
      preview: any[];
    }>(`/analytics-invites/${formId}/upload`, {
      method: "POST",
      body: formData,
      headers: {}, // Let browser set Content-Type for FormData
    });
  }

  async sendAnalyticsInvites(
    formId: string,
    invites: any[],
    channels: string[] = ["email"],
    customMessage?: string,
    pdfHtml?: string,
    shareMode: string = "excel",
    excelBase64?: string,
    excelFileName?: string,
    extraAttachments?: Array<{ base64: string; fileName: string }>,
    backgroundDispatch: boolean = false,
    customSubject?: string,
    reportPeriodLabel?: string,
    customEmailBody?: string,
  ) {
    console.log('📤 [API] sendAnalyticsInvites called with:', {
      formId,
      invitesCount: invites.length,
      channels,
      shareMode,
      hasPdfHtml: !!pdfHtml,
      hasExcelBase64: !!excelBase64
    });

    try {
      const url = `${this.baseUrl}/analytics-invites/${formId}/send`;
      console.log('📤 [API] Full URL:', url);

      const headers: Record<string, string> = {
        "Content-Type": "application/json",
        "X-App-Type": "website",
      };

      if (this.token) {
        headers.Authorization = `Bearer ${this.token}`;
      }

      const response = await fetch(url, {
        method: "POST",
        headers,
        body: JSON.stringify({
          invites,
          channels,
          customMessage,
          pdfHtml,
          shareMode,
          excelBase64,
          excelFileName,
          extraAttachments,
          backgroundDispatch,
          customSubject,
          reportPeriodLabel,
          customEmailBody,
        }),
      });

      console.log('📥 [API] Response status:', response.status);

      const data = await response.json();
      console.log('📥 [API] Response data:', data);

      if (!response.ok) {
        throw new Error(data.message || `HTTP ${response.status}`);
      }

      if (!data.success) {
        throw new Error(data.message || 'Request failed');
      }

      // ✅ Handle the response format - data.data contains the actual data
      return {
        sent: data.data?.sent || 0,
        failed: data.data?.failed || 0,
        allSuccessful: data.data?.allSuccessful || false,
        details: data.data?.details || [],
        message: data.message || 'Invites processed'
      };
    } catch (error: any) {
      console.error('❌ [API] sendAnalyticsInvites error:', error);
      return {
        sent: 0,
        failed: 0,
        allSuccessful: false,
        details: [],
        message: error.message || 'Failed to send invites'
      };
    }
  }

  async requestAnalyticsOTP(
    formId: string,
    email: string,
    phone: string,
    channel: "email" | "sms" = "email",
  ) {
    return this.request<{
      success: boolean;
      message: string;
    }>("/analytics-invites/request-otp", {
      method: "POST",
      body: JSON.stringify({ formId, email, phone, channel }),
    });
  }

  async verifyAnalyticsOTP(formId: string, email: string | null, phone: string | null, otp: string) {
    return this.request<{
      token: string;
      email?: string;
      phone?: string;
      formId: string;
      expiresAt: string;
    }>("/analytics-invites/verify-otp", {
      method: "POST",
      body: JSON.stringify({ formId, email, phone, otp }),
    });
  }

  async deleteNotification(id: string) {
    return this.request<{ success: boolean }>(`/hr/notifications/${id}`, {
      method: "DELETE",
    });
  }

  async deleteAllNotifications() {
    return this.request<{ success: boolean }>("/hr/notifications", {
      method: "DELETE",
    });
  }

  async getPerformanceScores() {
    return this.request<Record<string, number>>("/users/performance-scores");
  }

  async submitReview(reviewData: {
    responseId: string;
    reviewerId: string;
    submitterId: string;
    reviewOption: string;
    tenantId: string;
    remark?: string;
    reason?: string;
    message?: string;
  }) {
    console.log("Calling submitReview API with:", reviewData);

    // Use fetch directly to avoid the request() wrapper issues
    const url = `${this.baseUrl}/users/reviews`;
    const headers: Record<string, string> = {
      "Content-Type": "application/json",
      "X-App-Type": "website",
    };

    if (this.token) {
      headers.Authorization = `Bearer ${this.token}`;
    }

    const response = await fetch(url, {
      method: "POST",
      headers,
      body: JSON.stringify(reviewData),
    });

    const data = await response.json();
    console.log("submitReview raw response:", {
      status: response.status,
      data,
    });

    if (!response.ok) {
      throw new Error(data.message || "Failed to submit review");
    }

    // Return in the format your component expects
    return {
      success: data.success,
      message: data.message,
      data: data.data,
    };
  }

  async getReviewsForResponse(responseId: string) {
    // Backend returns { success, reviews } without a 'data' key so use raw fetch
    // Now a public endpoint, no authentication required
    const url = `${this.baseUrl}/responses/reviews/${responseId}`;
    const headers: Record<string, string> = {
      "Content-Type": "application/json",
      "X-App-Type": "website",
    };
    // Reviews are now public, so no Authorization header needed
    const res = await fetch(url, { headers });
    if (!res.ok) throw new Error(`Failed to fetch reviews: ${res.status}`);
    return res.json() as Promise<{
      success: boolean;
      reviews: Array<{
        id: string;
        reviewer: { id: string; name: string; email: string };
        option: string;
        scoreChange: number;
        createdAt: string;
      }>;
    }>;
  }

  async getInspectorSummary(params: { startDate?: string; endDate?: string; formId?: string }) {
    const queryParams = new URLSearchParams();
    if (params.startDate) queryParams.append("startDate", params.startDate);
    if (params.endDate) queryParams.append("endDate", params.endDate);
    if (params.formId) queryParams.append("formId", params.formId);
    return this.request<{
      summary: Array<{
        tenantName: string;
        date: string;
        shift: string;
        formTitle: string;
        qcInspector: string;
        role: string;
        username: string;
        email: string;
        isActive: boolean;
        status: string;
        totalInspection: number;
        statusCounts: {
          'Direct Ok': number;
          'Rework QC Completed': number;
          'Rework QC Pending': number;
          'Rejected': number;
          'Dispatched'?: number;
        };
        userId: string;
        formId: string;
      }>;
      allStatuses: string[];
    }>(`/analytics/inspector-summary?${queryParams.toString()}`);
  }

  async getInspectors() {
    return this.request<Array<{
      _id: string;
      firstName: string;
      lastName: string;
      username: string;
      email: string;
      role: string;
    }>>("/attendance/inspectors");
  }

  async swapResponses(payload: {
    sourceUserId: string;
    targetUserId: string;
    sourceDate: string;     // ✅ Changed
    targetDate: string;     // ✅ New
    formId: string;
    quantities: {
      directOk?: number;
      reworkCompleted?: number;
      reworkPending?: number;
      rejected?: number;
    };
  }) {
    console.log("📤 [API] swapResponses called with:", payload);

    // Use fetch directly to avoid the request() wrapper issues
    const url = `${this.baseUrl}/attendance/swap-responses`;
    const headers: Record<string, string> = {
      "Content-Type": "application/json",
      "X-App-Type": "website",
    };

    if (this.token) {
      headers.Authorization = `Bearer ${this.token}`;
    }

    try {
      const response = await fetch(url, {
        method: "POST",
        headers,
        body: JSON.stringify(payload),
      });

      const data = await response.json();
      console.log("📥 [API] swapResponses raw response:", data);

      if (!response.ok) {
        throw new Error(data.message || `HTTP ${response.status}: Swap failed`);
      }

      // ✅ The backend returns { success, message, data }
      // Return it as-is for the frontend to handle
      return data;
    } catch (error) {
      console.error("📥 [API] swapResponses error:", error);
      throw error;
    }
  }

  async getAllFormResponses(
    formId: string,
    options?: {
      status?: string;
      includePartial?: boolean;
      analytics?: boolean;
      includeParentMatch?: boolean;
      forceNetwork?: boolean;
      startDate?: string;
      endDate?: string;
      batchId?: string;
      uploadOnly?: boolean;
      dispatch?: string;
      tvsStatus?: string;
      biwStatus?: string;
      reviewDate?: string;
      submittedBy?: string;
      biwReviewedBy?: string;
      reviewedCombined?: string;
      units?: string;
      identificationNumber?: string;
      chassisNumber?: string;
      rangeStart?: string;
      rangeEnd?: string;
      // Called after each page is fetched, with just that page's rows plus
      // running progress. Lets callers (e.g. the analytics dashboard)
      // render/merge data incrementally instead of waiting for every page
      // to finish before showing anything - the backend now paginates
      // analytics requests (500 rows/page) instead of returning the whole
      // form's history in one unbounded request, so a big form arrives as
      // a stream of quick requests rather than one multi-minute one.
      onPage?: (page: {
        responses: any[];
        pageNumber: number;
        totalPages: number;
        totalResponses?: number;
        isLast: boolean;
      }) => void;
    },
  ) {
    // Analytics used to request one giant 10000-row page to "reduce round
    // trips" - that's exactly what made a single request take minutes on
    // large forms. Now it matches the backend's per-page cap (500) so each
    // round trip stays fast and predictable regardless of the form's total
    const pageLimit = options?.analytics ? 500 : 2000;
    const firstResult = await this.getFormResponses(formId, {
      status: options?.status,
      includePartial: options?.includePartial,
      analytics: options?.analytics,
      includeParentMatch: options?.includeParentMatch,
      page: 1,
      limit: pageLimit,
      forceNetwork: options?.forceNetwork,
      startDate: options?.startDate,
      endDate: options?.endDate,
      batchId: options?.batchId,
      uploadOnly: options?.uploadOnly,
      dispatch: options?.dispatch,
      tvsStatus: options?.tvsStatus,
      biwStatus: options?.biwStatus,
      reviewDate: options?.reviewDate,
      submittedBy: options?.submittedBy,
      biwReviewedBy: options?.biwReviewedBy,
      reviewedCombined: options?.reviewedCombined,
      units: options?.units,
      identificationNumber: options?.identificationNumber,
      chassisNumber: options?.chassisNumber,
      rangeStart: options?.rangeStart,
      rangeEnd: options?.rangeEnd,
    });

    const firstPageResponses = firstResult.responses || [];
    let allResponses = [...firstPageResponses];
    const form = firstResult.form;
    const totalPages = firstResult.pagination?.totalPages ?? 1;
    const totalResponses = firstResult.pagination?.totalResponses ?? firstPageResponses.length;

    options?.onPage?.({
      responses: firstPageResponses,
      pageNumber: 1,
      totalPages,
      totalResponses,
      isLast: totalPages <= 1,
    });

    if (totalPages > 1) {
      // Fetch remaining pages in parallel batches of 5 for fast streaming, or 6 for exports
      const batchSize = options?.onPage ? 5 : 6;
      const remainingPages = Array.from({ length: totalPages - 1 }, (_, i) => i + 2);

      for (let i = 0; i < remainingPages.length; i += batchSize) {
        const batch = remainingPages.slice(i, i + batchSize);
        const batchResults = await Promise.allSettled(
          batch.map((p) =>
            this.getFormResponses(formId, {
              status: options?.status,
              includePartial: options?.includePartial,
              analytics: options?.analytics,
              includeParentMatch: options?.includeParentMatch,
              page: p,
              limit: pageLimit,
              forceNetwork: options?.forceNetwork,
              startDate: options?.startDate,
              endDate: options?.endDate,
              batchId: options?.batchId,
              uploadOnly: options?.uploadOnly,
              dispatch: options?.dispatch,
              tvsStatus: options?.tvsStatus,
              biwStatus: options?.biwStatus,
              reviewDate: options?.reviewDate,
              submittedBy: options?.submittedBy,
              biwReviewedBy: options?.biwReviewedBy,
              reviewedCombined: options?.reviewedCombined,
            }).then((res) => ({ pageNumber: p, responses: res.responses || [] }))
          )
        );

        for (let idx = 0; idx < batchResults.length; idx++) {
          const res = batchResults[idx];
          if (res.status === "fulfilled" && res.value) {
            const { pageNumber, responses: pageResponses } = res.value;
            allResponses = allResponses.concat(pageResponses);
            options?.onPage?.({
              responses: pageResponses,
              pageNumber,
              totalPages,
              totalResponses,
              isLast: pageNumber === totalPages,
            });
          } else if (res.status === "rejected") {
            const p = batch[idx];
            console.warn(`[getAllFormResponses] Retrying page ${p} after failure:`, res.reason);
            try {
              const retryRes = await this.getFormResponses(formId, {
                status: options?.status,
                includePartial: options?.includePartial,
                analytics: options?.analytics,
                page: p,
                limit: pageLimit,
                forceNetwork: true,
                startDate: options?.startDate,
                endDate: options?.endDate,
                batchId: options?.batchId,
                uploadOnly: options?.uploadOnly,
                dispatch: options?.dispatch,
                tvsStatus: options?.tvsStatus,
                biwStatus: options?.biwStatus,
                reviewDate: options?.reviewDate,
                submittedBy: options?.submittedBy,
                biwReviewedBy: options?.biwReviewedBy,
                reviewedCombined: options?.reviewedCombined,
              });
              const retryResponses = retryRes.responses || [];
              allResponses = allResponses.concat(retryResponses);
              options?.onPage?.({
                responses: retryResponses,
                pageNumber: p,
                totalPages,
                totalResponses,
                isLast: p === totalPages,
              });
            } catch (retryErr) {
              console.error(`[getAllFormResponses] Retry failed for page ${p}:`, retryErr);
            }
          }
        }
      }

      // Guarantee completion notification even if the last page failed
      options?.onPage?.({
        responses: [],
        pageNumber: totalPages,
        totalPages,
        totalResponses: allResponses.length,
        isLast: true,
      });
    }

    return { responses: allResponses, form };
  }

  /**
   * Dedicated export ingestion: Fetches the entire dataset for export across pages,
   * applying server-side date range and filter constraints.
   */
  async getAllResponsesForExport(
    formId: string,
    params?: {
      status?: string;
      startDate?: string;
      endDate?: string;
      batchId?: string;
      uploadOnly?: boolean;
      units?: string;
      identificationNumber?: string;
      chassisNumber?: string;
      rangeStart?: string;
      rangeEnd?: string;
      forceNetwork?: boolean;
    },
  ): Promise<any[]> {
    const res = await this.getAllFormResponses(formId, {
      analytics: true,
      forceNetwork: params?.forceNetwork ?? true,
      status: params?.status,
      startDate: params?.startDate,
      endDate: params?.endDate,
      batchId: params?.batchId,
      uploadOnly: params?.uploadOnly,
    });
    return res.responses || [];
  }

  async getBiwSummary(params?: { formId?: string; formIds?: string[] | string; tenantId?: string; startDate?: string; endDate?: string; forceNetwork?: boolean }) {
    const query = new URLSearchParams();
    if (params?.formId) query.set("formId", params.formId);
    if (params?.formIds) {
      const idsStr = Array.isArray(params.formIds) ? params.formIds.join(",") : params.formIds;
      query.set("formIds", idsStr);
    }
    if (params?.tenantId) query.set("tenantId", params.tenantId);
    if (params?.startDate) query.set("startDate", params.startDate);
    if (params?.endDate) query.set("endDate", params.endDate);
    const queryString = query.toString() ? `?${query.toString()}` : "";
    return this.get<
      Array<{
        name: string;
        totalSubmitted: number;
        dispatched: number;
        accepted: number;
        rejected: number;
        rework: number;
        totalReviewed: number;
        performanceScore: number;
      }>
    >(`/responses/biw-summary${queryString}`, { forceNetwork: params?.forceNetwork });
  }

  async getQualitySummary(params?: {
    formId?: string;
    formIds?: string[];
    startDate?: string;
    endDate?: string;
    tenantId?: string;
    forceNetwork?: boolean;
    timestampMode?: 'standard' | 'responsive' | 'dispatched';
  }) {
    const query = new URLSearchParams();
    if (params?.formIds && params.formIds.length > 0) {
      query.append("formIds", params.formIds.join(","));
    } else if (params?.formId) {
      query.append("formId", params.formId);
    }
    if (params?.startDate) query.append("startDate", params.startDate);
    if (params?.endDate) query.append("endDate", params.endDate);
    if (params?.tenantId) query.append("tenantId", params.tenantId);
    if (params?.timestampMode) query.append("timestampMode", params.timestampMode);
    if (params?.forceNetwork === true) query.append("forceNetwork", "true");

    const queryString = query.toString();
    const endpoint = `/analytics/quality-summary${queryString ? `?${queryString}` : ""}`;
    return this.get<any>(endpoint, { forceNetwork: params?.forceNetwork === true });
  }

  async getInspectorActivityHistory(params?: {
    days?: number;
    startDate?: string;
    endDate?: string;
    tenantId?: string;
    forceNetwork?: boolean;
  }) {
    const query = new URLSearchParams();
    if (params?.days) query.append("days", params.days.toString());
    if (params?.startDate) query.append("startDate", params.startDate);
    if (params?.endDate) query.append("endDate", params.endDate);
    if (params?.tenantId) query.append("tenantId", params.tenantId);
    if (params?.forceNetwork === true) query.append("forceNetwork", "true");

    const queryString = query.toString();
    const endpoint = `/analytics/inspector-activity-history${queryString ? `?${queryString}` : ""}`;
    return this.get<any>(endpoint, { forceNetwork: params?.forceNetwork === true });
  }
}

// Create and export a singleton instance
export const apiClient = new ApiClient();
export { ApiClient, ApiError };