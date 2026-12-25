import { useCallback, useEffect, useRef, useState } from 'react';
import { RefreshCw, X } from 'lucide-react';
import { AdminSimulateBar } from './components/AdminSimulateBar.jsx';
import { AskMatchTab } from './components/AskMatchTab.jsx';
import { AuthModal } from './components/AuthModal.jsx';
import { BallFeedTab } from './components/BallFeedTab.jsx';
import { ChatTab } from './components/ChatTab.jsx';
import { HeaderBar } from './components/HeaderBar.jsx';
import { LiveVoiceModal } from './components/LiveVoiceModal.jsx';
import { PredictionsTab } from './components/PredictionsTab.jsx';
import { ScoreboardHero } from './components/ScoreboardHero.jsx';
import { ServerWakeModal } from './components/ServerWakeModal.jsx';
import { WicketToast } from './components/WicketToast.jsx';
import { useAuth } from './hooks/useAuth.jsx';
import { useMatchStream } from './hooks/useMatchStream.js';
import {
  getAlertsPreference,
  getNotificationPermission,
  requestAlertsPermission,
  setAlertsPreference,
  showWicketNotification,
} from './services/notifications.js';

const MOBILE_TABS = [
  { id: 'feed', label: 'Feed' },
  { id: 'predict', label: 'Predict' },
  { id: 'chat', label: 'Chat' },
  { id: 'ask', label: 'Ask' },
];

const DESKTOP_RAIL_TABS = [
  { id: 'predict', label: 'Predict' },
  { id: 'chat', label: 'Chat' },
  { id: 'ask', label: 'Ask' },
];

function useTabKeyboard(tabs, activeId, setActiveId, tabRefs) {
  return useCallback(
    (e) => {
      const idx = tabs.findIndex((t) => t.id === activeId);
      if (idx === -1) return;

      let nextIdx = null;
      if (e.key === 'ArrowRight') nextIdx = (idx + 1) % tabs.length;
      else if (e.key === 'ArrowLeft') nextIdx = (idx - 1 + tabs.length) % tabs.length;
      else if (e.key === 'Home') nextIdx = 0;
      else if (e.key === 'End') nextIdx = tabs.length - 1;

      if (nextIdx !== null) {
        e.preventDefault();
        const nextTab = tabs[nextIdx];
        setActiveId(nextTab.id);
        tabRefs.current[nextTab.id]?.focus();
      }
    },
    [tabs, activeId, setActiveId, tabRefs]
  );
}

export default function App() {
  const { user, logout } = useAuth();
  const [matchId, setMatchId] = useState('demo');
  const [mobileTab, setMobileTab] = useState('feed');
  const [desktopTab, setDesktopTab] = useState('predict');
  const [authOpen, setAuthOpen] = useState(false);
  const [voiceOpen, setVoiceOpen] = useState(false);
  const [wakeDismissed, setWakeDismissed] = useState(false);
  const [slowStart, setSlowStart] = useState(false);
  const [wicketToast, setWicketToast] = useState(null);
  const [alertsEnabled, setAlertsEnabled] = useState(() => getAlertsPreference());
  const [alertsPermission, setAlertsPermission] = useState(() => getNotificationPermission());

  const mobileTabRefs = useRef({});
  const desktopTabRefs = useRef({});
  const toastTimerRef = useRef(null);

  const handleLiveWicket = useCallback((ball) => {
    setWicketToast(ball);
    if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
    toastTimerRef.current = setTimeout(() => setWicketToast(null), 5000);
    showWicketNotification(ball);
  }, []);

  const stream = useMatchStream({
    matchId,
    user,
    onLiveWicket: handleLiveWicket,
  });

  // Show the wake-up dialog if Render stays asleep (offline) or initial connection stalls > 4s.
  useEffect(() => {
    if (stream.status === 'live') {
      setSlowStart(false);
      setWakeDismissed(false);
      return;
    }
    if (stream.status !== 'connecting') {
      setSlowStart(false);
      return;
    }
    const timer = setTimeout(() => {
      setSlowStart(true);
    }, 4000);
    return () => clearTimeout(timer);
  }, [stream.status]);

  const showWakeModal =
    !wakeDismissed && (stream.status === 'offline' || (stream.status === 'connecting' && slowStart));

  const handleToggleAlerts = useCallback(async () => {
    const currentPerm = getNotificationPermission();
    setAlertsPermission(currentPerm);

    if (currentPerm === 'unsupported' || currentPerm === 'denied') {
      return;
    }

    if (currentPerm === 'granted') {
      const next = !alertsEnabled;
      setAlertsPreference(next);
      setAlertsEnabled(next);
      return;
    }

    const result = await requestAlertsPermission();
    setAlertsPermission(result);
    setAlertsEnabled(result === 'granted');
  }, [alertsEnabled]);

  const handleMobileKeyDown = useTabKeyboard(MOBILE_TABS, mobileTab, setMobileTab, mobileTabRefs);
  const handleDesktopKeyDown = useTabKeyboard(
    DESKTOP_RAIL_TABS,
    desktopTab,
    setDesktopTab,
    desktopTabRefs
  );

  const openAuth = useCallback(() => setAuthOpen(true), []);
  const closeAuth = useCallback(() => setAuthOpen(false), []);
  const openVoice = useCallback(() => setVoiceOpen(true), []);
  const closeVoice = useCallback(() => setVoiceOpen(false), []);

  return (
    <div className="min-h-screen bg-[#F5F6F3] text-[#18221F]">
      <HeaderBar
        matches={stream.matches}
        matchId={matchId}
        onSelectMatch={(nextId) => setMatchId(nextId)}
        status={stream.status}
        alertsEnabled={alertsEnabled}
        alertsPermission={alertsPermission}
        onToggleAlerts={handleToggleAlerts}
        onOpenVoice={openVoice}
        user={user}
        onOpenAuth={openAuth}
        onLogout={logout}
      />

      <ScoreboardHero
        match={stream.match}
        scoreboard={stream.scoreboard}
        status={stream.status}
        lastSyncedAt={stream.lastSyncedAt}
        lastEventFlash={stream.lastEventFlash}
        loading={stream.loading}
      />

      <AdminSimulateBar
        matchId={matchId}
        user={user}
        onAfterReset={() => stream.retrySync()}
      />

      {/* Mobile-only translucent liquid-glass tab bar */}
      <nav
        aria-label="Match sections"
        className="sticky top-12 z-20 border-b border-[#E6E8E3] bg-white/85 backdrop-blur-md lg:hidden"
      >
        <div
          role="tablist"
          aria-label="Match view tabs"
          onKeyDown={handleMobileKeyDown}
          className="mx-auto grid max-w-lg grid-cols-4 px-2"
        >
          {MOBILE_TABS.map((tab) => {
            const selected = mobileTab === tab.id;
            return (
              <button
                key={tab.id}
                ref={(el) => {
                  mobileTabRefs.current[tab.id] = el;
                }}
                id={`mobile-tab-${tab.id}`}
                type="button"
                role="tab"
                aria-selected={selected}
                aria-controls={`mobile-panel-${tab.id}`}
                tabIndex={selected ? 0 : -1}
                onClick={() => setMobileTab(tab.id)}
                className={`relative flex min-h-[44px] items-center justify-center text-[13px] font-semibold transition-colors ${
                  selected ? 'text-[#059669]' : 'text-[#64748B] hover:text-[#18221F]'
                }`}
              >
                {tab.label}
                {selected && (
                  <span className="absolute bottom-0 left-3 right-3 h-[2px] rounded-full bg-[#059669]" />
                )}
              </button>
            );
          })}
        </div>
      </nav>

      {/* Main Content */}
      <main className="mx-auto max-w-lg px-3 py-3 lg:max-w-6xl lg:px-6 lg:py-5">
        {/* Dismissible error banner */}
        {stream.error && (
          <div
            role="alert"
            className="mb-3 flex items-center justify-between gap-2 rounded-lg border border-[#FECACA] bg-[#FEF2F2] px-3.5 py-2.5 text-[13px] text-[#B91C1C]"
          >
            <span>{stream.error}</span>
            <div className="flex items-center gap-1.5 shrink-0">
              <button
                type="button"
                onClick={stream.retrySync}
                className="inline-flex items-center gap-1 rounded-md border border-[#FCA5A5] bg-white px-2 py-1 text-[11px] font-semibold text-[#B91C1C] hover:bg-[#FEF2F2]"
              >
                <RefreshCw className="h-3 w-3" aria-hidden="true" />
                Retry
              </button>
              <button
                type="button"
                onClick={() => stream.setError(null)}
                aria-label="Dismiss error"
                className="rounded p-1 hover:bg-[#FEE2E2]"
              >
                <X className="h-3.5 w-3.5" aria-hidden="true" />
              </button>
            </div>
          </div>
        )}

        {/* Mobile Tab Panel */}
        <div
          id={`mobile-panel-${mobileTab}`}
          role="tabpanel"
          aria-labelledby={`mobile-tab-${mobileTab}`}
          className="lg:hidden"
        >
          {mobileTab === 'feed' && (
            <BallFeedTab
              balls={stream.balls}
              summaries={stream.summaries}
              loading={stream.loading}
              voiceModalOpen={voiceOpen}
            />
          )}
          {mobileTab === 'predict' && (
            <PredictionsTab
              matchId={matchId}
              scoreboard={stream.scoreboard}
              leaderboard={stream.leaderboard}
              myPredictions={stream.myPredictions}
              user={user}
              onOpenAuth={openAuth}
              onPredictionSaved={stream.appendLocalPrediction}
            />
          )}
          {mobileTab === 'chat' && (
            <ChatTab
              matchId={matchId}
              messages={stream.chatMessages}
              user={user}
              onOpenAuth={openAuth}
              onMessageSent={stream.appendLocalChatMessage}
            />
          )}
          {mobileTab === 'ask' && <AskMatchTab matchId={matchId} onOpenVoice={openVoice} />}
        </div>

        {/* Desktop 2-Column Match Centre */}
        <div className="hidden lg:grid lg:grid-cols-12 lg:gap-6">
          {/* Left Primary Column (60% -> 7/12): Live Feed + Innings Summaries */}
          <div className="lg:col-span-7">
            <h1 className="sr-only">Live Commentary</h1>
            <BallFeedTab
              balls={stream.balls}
              summaries={stream.summaries}
              loading={stream.loading}
              voiceModalOpen={voiceOpen}
            />
          </div>

          {/* Right Companion Rail (40% -> 5/12): Predict / Chat / Ask */}
          <aside className="lg:col-span-5">
            <div className="flex flex-col space-y-3 lg:sticky lg:top-4 lg:h-[calc(100vh-11rem)]">
              <div
                role="tablist"
                aria-label="Match companion tabs"
                onKeyDown={handleDesktopKeyDown}
                className="grid shrink-0 grid-cols-3 rounded-lg border border-[#E6E8E3] bg-white/90 p-1 backdrop-blur-md"
              >
                {DESKTOP_RAIL_TABS.map((tab) => {
                  const selected = desktopTab === tab.id;
                  return (
                    <button
                      key={tab.id}
                      ref={(el) => {
                        desktopTabRefs.current[tab.id] = el;
                      }}
                      id={`desktop-tab-${tab.id}`}
                      type="button"
                      role="tab"
                      aria-selected={selected}
                      aria-controls={`desktop-panel-${tab.id}`}
                      tabIndex={selected ? 0 : -1}
                      onClick={() => setDesktopTab(tab.id)}
                      className={`min-h-[38px] rounded-md text-[13px] font-semibold transition-colors ${
                        selected
                          ? 'bg-[#0B1A16] text-white'
                          : 'text-[#64748B] hover:bg-[#F5F6F3] hover:text-[#18221F]'
                      }`}
                    >
                      {tab.label}
                    </button>
                  );
                })}
              </div>

              <div
                id={`desktop-panel-${desktopTab}`}
                role="tabpanel"
                aria-labelledby={`desktop-tab-${desktopTab}`}
                className="min-h-0 flex-1 overflow-y-auto thin-scroll"
              >
                {desktopTab === 'predict' && (
                  <PredictionsTab
                    matchId={matchId}
                    scoreboard={stream.scoreboard}
                    leaderboard={stream.leaderboard}
                    myPredictions={stream.myPredictions}
                    user={user}
                    onOpenAuth={openAuth}
                    onPredictionSaved={stream.appendLocalPrediction}
                  />
                )}
                {desktopTab === 'chat' && (
                  <ChatTab
                    matchId={matchId}
                    messages={stream.chatMessages}
                    user={user}
                    onOpenAuth={openAuth}
                    onMessageSent={stream.appendLocalChatMessage}
                  />
                )}
                {desktopTab === 'ask' && <AskMatchTab matchId={matchId} onOpenVoice={openVoice} />}
              </div>
            </div>
          </aside>
        </div>
      </main>

      <AuthModal isOpen={authOpen} onClose={closeAuth} />
      <LiveVoiceModal
        isOpen={voiceOpen}
        onClose={closeVoice}
        matchId={matchId}
        scoreboard={stream.scoreboard}
      />
      <ServerWakeModal
        isOpen={showWakeModal}
        onAwake={() => {
          setWakeDismissed(false);
          setSlowStart(false);
          stream.retrySync();
        }}
        onDismiss={() => setWakeDismissed(true)}
      />
      <WicketToast ball={wicketToast} onDismiss={() => setWicketToast(null)} />
    </div>
  );
}
