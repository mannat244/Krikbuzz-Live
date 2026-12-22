/**
 * Build the WebSocket URL for a match room, respecting VITE_WS_URL, VITE_API_URL,
 * or deriving from window.location.host (works seamlessly with Vite dev proxy).
 */
export function buildWsUrl(matchId, sinceSeq = 0) {
  const configuredWs = import.meta.env.VITE_WS_URL;
  const configuredApi = import.meta.env.VITE_API_URL;
  let baseUrl = '';

  if (configuredWs) {
    baseUrl = String(configuredWs).replace(/\/+$/, '');
    if (!baseUrl.endsWith('/ws')) {
      baseUrl = `${baseUrl}/ws`;
    }
  } else if (configuredApi) {
    const httpBase = String(configuredApi).replace(/\/+$/, '').replace(/\/api$/, '');
    baseUrl = `${httpBase.replace(/^http/, 'ws')}/ws`;
  } else {
    const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    baseUrl = `${proto}//${window.location.host}/ws`;
  }

  const params = new URLSearchParams({ matchId });
  if (typeof sinceSeq === 'number' && sinceSeq >= 0) {
    params.set('since', String(sinceSeq));
  }
  return `${baseUrl}?${params.toString()}`;
}

const BACKOFF_MS = [1000, 2000, 4000, 8000, 10000];

/**
 * Resilient WebSocket client with exponential backoff reconnect and window "online" recovery.
 */
export function createWsClient({
  matchId,
  getSinceSeq,
  onStatusChange,
  onMessage,
  WebSocketImpl = globalThis.WebSocket,
}) {
  let ws = null;
  let closedByUser = false;
  let retryAttempt = 0;
  let retryTimer = null;

  function clearRetryTimer() {
    if (retryTimer) {
      clearTimeout(retryTimer);
      retryTimer = null;
    }
  }

  function connect() {
    if (closedByUser || !WebSocketImpl) return;
    clearRetryTimer();

    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
      onStatusChange?.('offline');
      return;
    }

    onStatusChange?.(retryAttempt === 0 ? 'connecting' : 'reconnecting');

    const since = getSinceSeq ? getSinceSeq() : 0;
    const url = buildWsUrl(matchId, since);

    try {
      ws = new WebSocketImpl(url);
    } catch {
      scheduleReconnect();
      return;
    }

    ws.onopen = () => {
      retryAttempt = 0;
      onStatusChange?.('live');
    };

    ws.onmessage = (event) => {
      try {
        const data = JSON.parse(event.data);
        onMessage?.(data);
      } catch {
        // Ignore malformed frame safely.
      }
    };

    ws.onerror = () => {
      // onclose handles reconnection.
    };

    ws.onclose = () => {
      ws = null;
      if (closedByUser) return;
      if (typeof navigator !== 'undefined' && navigator.onLine === false) {
        onStatusChange?.('offline');
        return;
      }
      scheduleReconnect();
    };
  }

  function scheduleReconnect() {
    if (closedByUser) return;
    clearRetryTimer();
    const delay = BACKOFF_MS[Math.min(retryAttempt, BACKOFF_MS.length - 1)];
    retryAttempt += 1;
    onStatusChange?.('reconnecting');
    retryTimer = setTimeout(connect, delay);
  }

  function handleOnline() {
    if (closedByUser) return;
    retryAttempt = 0;
    if (!ws || ws.readyState === 3 /* CLOSED */) {
      connect();
    }
  }

  function handleOffline() {
    if (closedByUser) return;
    clearRetryTimer();
    onStatusChange?.('offline');
  }

  if (typeof window !== 'undefined') {
    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);
  }

  connect();

  return {
    reconnectNow() {
      retryAttempt = 0;
      if (ws) {
        try {
          ws.close();
        } catch {
          // Ignore.
        }
        ws = null;
      }
      connect();
    },
    close() {
      closedByUser = true;
      clearRetryTimer();
      if (typeof window !== 'undefined') {
        window.removeEventListener('online', handleOnline);
        window.removeEventListener('offline', handleOffline);
      }
      if (ws) {
        try {
          ws.close(1000, 'Client unmounted');
        } catch {
          // Ignore.
        }
        ws = null;
      }
    },
  };
}
