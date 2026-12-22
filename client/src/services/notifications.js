const PREF_KEY = 'krikbuzz_wicket_alerts_enabled';

export function isNotificationsSupported() {
  return typeof window !== 'undefined' && 'Notification' in window;
}

export function getNotificationPermission() {
  if (!isNotificationsSupported()) return 'unsupported';
  return Notification.permission;
}

export function getAlertsPreference() {
  try {
    return window.localStorage.getItem(PREF_KEY) === 'true';
  } catch {
    return false;
  }
}

export function setAlertsPreference(enabled) {
  try {
    window.localStorage.setItem(PREF_KEY, enabled ? 'true' : 'false');
  } catch {
    // Ignore.
  }
}

export async function requestAlertsPermission() {
  if (!isNotificationsSupported()) return 'unsupported';
  const permission = await Notification.requestPermission();
  setAlertsPreference(permission === 'granted');
  return permission;
}

/**
 * Fire a wicket browser notification via Service Worker registration when available,
 * falling back to window.Notification.
 */
export async function showWicketNotification(ball) {
  if (!isNotificationsSupported() || Notification.permission !== 'granted' || !getAlertsPreference()) {
    return false;
  }

  const dismissed = ball.dismissedPlayer || ball.batter || 'Batter';
  const title = `WICKET! ${ball.battingTeam} lose ${dismissed}`;
  const body = `${ball.bowler} strikes on ${ball.over}.${ball.ballInOver} (${ball.wicketType || 'out'}).`;

  try {
    if ('serviceWorker' in navigator) {
      const reg = await navigator.serviceWorker.getRegistration();
      if (reg && typeof reg.showNotification === 'function') {
        await reg.showNotification(title, {
          body,
          icon: '/icons/icon-192.svg',
          badge: '/icons/icon-192.svg',
          tag: `wicket-${ball.matchId}-${ball.seq}`,
        });
        return true;
      }
    }
    new Notification(title, {
      body,
      icon: '/icons/icon-192.svg',
      tag: `wicket-${ball.matchId}-${ball.seq}`,
    });
    return true;
  } catch {
    return false;
  }
}
