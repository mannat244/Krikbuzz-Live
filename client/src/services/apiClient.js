const TOKEN_STORAGE_KEY = 'krikbuzz_auth_token';

/**
 * Structured API error preserving HTTP status, machine code, moderation reason, and Retry-After.
 */
export class ApiError extends Error {
  constructor(message, { status = 0, code = 'NETWORK_ERROR', reason = null, retryAfter = null } = {}) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.code = code;
    this.reason = reason;
    this.retryAfter = retryAfter;
  }
}

export function getStoredToken() {
  try {
    return window.localStorage.getItem(TOKEN_STORAGE_KEY) || '';
  } catch {
    return '';
  }
}

export function setStoredToken(token) {
  try {
    if (token) window.localStorage.setItem(TOKEN_STORAGE_KEY, token);
    else window.localStorage.removeItem(TOKEN_STORAGE_KEY);
  } catch {
    // Ignore storage errors (private browsing, quota).
  }
}

export function getApiBaseUrl() {
  const configured = import.meta.env.VITE_API_URL;
  if (!configured) return '';
  return String(configured).replace(/\/+$/, '').replace(/\/api$/, '');
}

/**
 * Thin fetch wrapper attaching Bearer token and normalizing JSON error payloads.
 */
export async function apiRequest(path, { method = 'GET', body, token } = {}) {
  const base = getApiBaseUrl();
  const normalizedPath = path.startsWith('/') ? path : `/${path}`;
  const url = `${base}${normalizedPath}`;

  const authToken = token !== undefined ? token : getStoredToken();
  const headers = {};
  if (body !== undefined) {
    headers['Content-Type'] = 'application/json';
  }
  if (authToken) {
    headers.Authorization = `Bearer ${authToken}`;
  }

  let response;
  try {
    response = await fetch(url, {
      method,
      headers,
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
  } catch {
    throw new ApiError('Network unavailable. Showing cached data if available.', {
      status: 0,
      code: 'NETWORK_ERROR',
    });
  }

  let payload = null;
  const contentType = response.headers.get('content-type') || '';
  if (contentType.includes('application/json')) {
    payload = await response.json().catch(() => null);
  }

  if (!response.ok) {
    const retryAfterHeader = response.headers.get('retry-after');
    const retryAfter = retryAfterHeader ? Math.max(1, Number(retryAfterHeader) || 10) : null;
    throw new ApiError(payload?.error || `Request failed (${response.status})`, {
      status: response.status,
      code: payload?.code || 'HTTP_ERROR',
      reason: payload?.reason || null,
      retryAfter,
    });
  }

  return payload;
}

export const api = {
  getHealth: () => apiRequest('/api/health'),
  signup: (data) => apiRequest('/api/auth/signup', { method: 'POST', body: data }),
  login: (data) => apiRequest('/api/auth/login', { method: 'POST', body: data }),
  me: (token) => apiRequest('/api/auth/me', { token }),
  getMatches: () => apiRequest('/api/matches'),
  getBallsSince: (matchId, since = 0) =>
    apiRequest(`/api/matches/${encodeURIComponent(matchId)}/balls?since=${since}`),
  getChat: (matchId, limit = 50) =>
    apiRequest(`/api/matches/${encodeURIComponent(matchId)}/chat?limit=${limit}`),
  postChat: (matchId, text) =>
    apiRequest(`/api/matches/${encodeURIComponent(matchId)}/chat`, {
      method: 'POST',
      body: { text },
    }),
  getLeaderboard: (matchId) =>
    apiRequest(`/api/matches/${encodeURIComponent(matchId)}/leaderboard`),
  getMyPredictions: (matchId) =>
    apiRequest(`/api/matches/${encodeURIComponent(matchId)}/predictions/me`),
  submitPrediction: (matchId, data) =>
    apiRequest(`/api/matches/${encodeURIComponent(matchId)}/predictions`, {
      method: 'POST',
      body: data,
    }),
  askMatch: (matchId, question) =>
    apiRequest(`/api/matches/${encodeURIComponent(matchId)}/ask`, {
      method: 'POST',
      body: { question },
    }),
  getSummaries: (matchId) =>
    apiRequest(`/api/matches/${encodeURIComponent(matchId)}/summaries`),
  simulate: (matchId, data = {}) =>
    apiRequest(`/api/matches/${encodeURIComponent(matchId)}/simulate`, {
      method: 'POST',
      body: data,
    }),
  getCommentarySetting: () => apiRequest('/api/matches/settings/commentary'),
  setCommentarySetting: (enabled) =>
    apiRequest('/api/matches/settings/commentary', {
      method: 'POST',
      body: { enabled },
    }),
};
