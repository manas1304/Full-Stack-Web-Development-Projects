const API_BASE_URL =
  process.env.NEXT_PUBLIC_API_URL || 'http://localhost:5000/api/v1';

export class ApiError extends Error {
  status: number;
  code: string;

  constructor(status: number, code: string, message: string) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

// Singleton lock so concurrent 401 responses trigger only ONE /auth/refresh rotation
let refreshPromise: Promise<boolean> | null = null;

async function attemptSilentRefresh(): Promise<boolean> {
  if (!refreshPromise) {
    refreshPromise = (async () => {
      try {
        const res = await fetch(`${API_BASE_URL}/auth/refresh`, {
          method: 'POST',
          credentials: 'include',
        });
        return res.ok;
      } catch {
        return false;
      } finally {
        refreshPromise = null;
      }
    })();
  }
  return refreshPromise;
}

export async function apiFetch<T>(
  endpoint: string,
  options: RequestInit = {},
  isRetry = false
): Promise<T> {
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    ...((options.headers as Record<string, string>) || {}),
  };

  const response = await fetch(`${API_BASE_URL}${endpoint}`, {
    ...options,
    headers,
    credentials: 'include', // Sends HttpOnly cookies automatically
  });

  // If access token expired (401), silently rotate via HttpOnly refresh cookie and retry once
  const isAuthEndpoint =
    endpoint.startsWith('/auth/login') ||
    endpoint.startsWith('/auth/signup') ||
    endpoint.startsWith('/auth/refresh');

  if (response.status === 401 && !isRetry && !isAuthEndpoint) {
    const refreshed = await attemptSilentRefresh();
    if (refreshed) {
      return apiFetch<T>(endpoint, options, true);
    }
  }

  const json = await response.json().catch(() => null);

  if (!response.ok || !json?.success) {
    const code = json?.error?.code || 'REQUEST_FAILED';
    const message =
      json?.error?.message || `Request failed with status ${response.status}`;
    throw new ApiError(response.status, code, message);
  }

  return json.data as T;
}

export function formatINR(paise: number): string {
  const rupees = paise / 100;
  return new Intl.NumberFormat('en-IN', {
    style: 'currency',
    currency: 'INR',
    maximumFractionDigits: 0,
  }).format(rupees);
}