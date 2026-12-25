import { Bell, BellOff, LogOut, Mic, Radio, User } from 'lucide-react';

function StatusBadge({ status }) {
  const styles = {
    live: 'bg-[#ECFDF5] text-[#047857] border-[#A7F3D0]',
    connecting: 'bg-[#F1F5F9] text-[#475569] border-[#CBD5E1]',
    reconnecting: 'bg-[#FFFBEB] text-[#B45309] border-[#FDE68A]',
    offline: 'bg-[#FEF2F2] text-[#B91C1C] border-[#FECACA]',
  };
  const labels = {
    live: 'Live',
    connecting: 'Connecting',
    reconnecting: 'Reconnecting',
    offline: 'Offline',
  };

  return (
    <span
      className={`inline-flex items-center gap-1.5 rounded-full border px-2 py-0.5 text-[11px] font-semibold leading-none ${styles[status] || styles.connecting}`}
    >
      <span
        className={`h-1.5 w-1.5 rounded-full ${
          status === 'live'
            ? 'bg-[#059669] animate-pulse'
            : status === 'reconnecting'
              ? 'bg-[#D97706]'
              : status === 'offline'
                ? 'bg-[#DC2626]'
                : 'bg-[#64748B]'
        }`}
      />
      {labels[status] || 'Connecting'}
    </span>
  );
}

export function HeaderBar({
  matches = [],
  matchId,
  onSelectMatch,
  status,
  alertsEnabled,
  alertsPermission,
  onToggleAlerts,
  onOpenVoice,
  user,
  onOpenAuth,
  onLogout,
}) {
  const alertTitle =
    alertsPermission === 'denied'
      ? 'Wicket alerts blocked in browser settings'
      : alertsPermission === 'unsupported'
        ? 'Browser notifications not supported'
        : alertsEnabled
          ? 'Wicket alerts on — click to disable'
          : 'Enable live wicket alerts';

  return (
    <header className="sticky top-0 z-30 border-b border-[#E6E8E3] bg-white/95 backdrop-blur-md">
      <div className="mx-auto flex h-12 max-w-lg items-center justify-between gap-2 px-3 lg:max-w-6xl lg:px-6">
        {/* Brand + optional match selector */}
        <div className="flex min-w-0 items-center gap-2.5">
          <div className="flex items-center gap-1.5 shrink-0">
            <span className="flex h-6 w-6 items-center justify-center rounded-md bg-[#0B1A16] text-white">
              <Radio className="h-3.5 w-3.5 text-[#10B981]" aria-hidden="true" />
            </span>
            <span className="text-[14px] font-extrabold tracking-tight text-[#0B1A16]">
              Krikbuzz
            </span>
          </div>

          {matches.length > 1 && (
            <select
              aria-label="Select match"
              value={matchId}
              onChange={(e) => onSelectMatch?.(e.target.value)}
              className="max-w-[140px] truncate rounded-md border border-[#E6E8E3] bg-[#F5F6F3] px-2 py-1 text-xs font-medium text-[#18221F]"
            >
              {matches.map((m) => (
                <option key={m.id} value={m.id}>
                  {m.teamA} vs {m.teamB}
                </option>
              ))}
            </select>
          )}

          <div className="hidden sm:block">
            <StatusBadge status={status} />
          </div>
        </div>

        {/* Right actions */}
        <div className="flex items-center gap-1.5 shrink-0">
          <button
            type="button"
            onClick={onOpenVoice}
            aria-label="Open Live Voice Studio"
            className="inline-flex h-8 items-center gap-1.5 rounded-full border border-[#A7F3D0] bg-[#ECFDF5] px-2.5 text-[11px] font-bold text-[#047857] transition-colors hover:bg-[#D1FAE5]"
          >
            <Mic className="h-3 w-3" aria-hidden="true" />
            <span className="hidden sm:inline">Live Voice</span>
          </button>

          <button
            type="button"
            onClick={onToggleAlerts}
            title={alertTitle}
            aria-label={alertTitle}
            aria-pressed={alertsEnabled}
            className={`inline-flex h-8 w-8 items-center justify-center rounded-full border transition-colors ${
              alertsEnabled && alertsPermission === 'granted'
                ? 'border-[#A7F3D0] bg-[#ECFDF5] text-[#059669]'
                : 'border-[#E6E8E3] bg-white text-[#475569] hover:bg-[#F5F6F3]'
            }`}
          >
            {alertsEnabled && alertsPermission === 'granted' ? (
              <Bell className="h-3.5 w-3.5" aria-hidden="true" />
            ) : (
              <BellOff className="h-3.5 w-3.5" aria-hidden="true" />
            )}
          </button>

          {user ? (
            <div className="flex items-center gap-1.5">
              <span className="inline-flex items-center gap-1.5 rounded-full border border-[#E6E8E3] bg-[#F5F6F3] px-2.5 py-1 text-xs font-semibold text-[#18221F]">
                <User className="h-3 w-3 text-[#059669]" aria-hidden="true" />
                <span className="max-w-[90px] truncate">{user.name}</span>
                {user.role === 'admin' && (
                  <span className="rounded bg-[#0B1A16] px-1.5 py-0.5 text-[9px] font-bold uppercase tracking-wider text-[#10B981]">
                    Admin
                  </span>
                )}
              </span>
              <button
                type="button"
                onClick={onLogout}
                aria-label="Sign out"
                title="Sign out"
                className="inline-flex h-8 w-8 items-center justify-center rounded-full border border-[#E6E8E3] bg-white text-[#475569] hover:bg-[#FEF2F2] hover:text-[#DC2626] transition-colors"
              >
                <LogOut className="h-3.5 w-3.5" aria-hidden="true" />
              </button>
            </div>
          ) : (
            <button
              type="button"
              onClick={onOpenAuth}
              className="inline-flex h-8 items-center rounded-full bg-[#0B1A16] px-3 text-xs font-semibold text-white transition-colors hover:bg-[#132C25]"
            >
              Sign in
            </button>
          )}
        </div>
      </div>
    </header>
  );
}
