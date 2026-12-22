const CACHE_PREFIX = 'krikbuzz_snapshot_v1_';

/**
 * Persist a lightweight match snapshot in localStorage for instant boot & offline PWA viewing.
 */
export function saveSnapshot(matchId, snapshot) {
  try {
    const payload = {
      ...snapshot,
      savedAt: new Date().toISOString(),
    };
    window.localStorage.setItem(`${CACHE_PREFIX}${matchId}`, JSON.stringify(payload));
  } catch {
    // Ignore storage quota errors gracefully.
  }
}

export function loadSnapshot(matchId) {
  try {
    const raw = window.localStorage.getItem(`${CACHE_PREFIX}${matchId}`);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? parsed : null;
  } catch {
    return null;
  }
}
