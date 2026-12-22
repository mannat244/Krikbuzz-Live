import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { api } from '../services/apiClient.js';
import { loadSnapshot, saveSnapshot } from '../services/offlineCache.js';
import { createWsClient } from '../services/wsClient.js';
import { computeClientScoreboard } from '../utils/scoreboard.js';

/**
 * Single source of truth for live match data, WebSocket gapless reconnect,
 * cycle rollover, offline cache hydration, chat, leaderboard, and innings summaries.
 */
function resolveActiveCycle(targetMatch, allBalls = []) {
  const maxBallCycle =
    allBalls.length > 0 ? Math.max(...allBalls.map((b) => b.cycleNumber ?? 1)) : 1;
  return Math.max(targetMatch?.cycleNumber ?? 1, maxBallCycle);
}

function filterActiveCycleBalls(allBalls = [], activeCycle = 1) {
  return allBalls.filter((b) => (b.cycleNumber ?? activeCycle) === activeCycle);
}

export function useMatchStream({ matchId = 'demo', user = null, onLiveWicket } = {}) {
  const cached = useMemo(() => loadSnapshot(matchId), [matchId]);
  const initialCycle = useMemo(
    () => resolveActiveCycle(cached?.match, cached?.balls || []),
    [cached]
  );

  const [matches, setMatches] = useState(() => (cached?.match ? [cached.match] : []));
  const [match, setMatch] = useState(() => cached?.match || null);
  const [balls, setBalls] = useState(() =>
    filterActiveCycleBalls(cached?.balls || [], initialCycle)
  );
  const [chatMessages, setChatMessages] = useState([]);
  const [leaderboard, setLeaderboard] = useState(() => cached?.leaderboard || []);
  const [summaries, setSummaries] = useState(() => cached?.summaries || []);
  const [myPredictions, setMyPredictions] = useState([]);
  const [status, setStatus] = useState('connecting'); // connecting | live | reconnecting | offline
  const [loading, setLoading] = useState(() => !cached);
  const [error, setError] = useState(null);
  const [lastSyncedAt, setLastSyncedAt] = useState(() => cached?.savedAt || null);
  const [lastEventFlash, setLastEventFlash] = useState(null); // { key, kind: 'wicket'|'four'|'six' }

  const lastSeqRef = useRef(cached?.lastSeq || 0);
  const cycleNumberRef = useRef(initialCycle);
  const hydratedRef = useRef(false);
  const wsClientRef = useRef(null);
  const onLiveWicketRef = useRef(onLiveWicket);
  onLiveWicketRef.current = onLiveWicket;

  const persistSnapshot = useCallback(
    (nextMatch, nextBalls, nextSummaries, nextLeaderboard) => {
      if (!nextMatch) return;
      saveSnapshot(matchId, {
        match: nextMatch,
        balls: nextBalls.slice(-150),
        lastSeq: lastSeqRef.current,
        summaries: nextSummaries,
        leaderboard: nextLeaderboard,
      });
      setLastSyncedAt(new Date().toISOString());
    },
    [matchId]
  );

  const refreshMyPredictions = useCallback(async () => {
    if (!user) {
      setMyPredictions([]);
      return;
    }
    try {
      const res = await api.getMyPredictions(matchId);
      setMyPredictions(res.predictions || []);
    } catch {
      // Non-fatal.
    }
  }, [matchId, user]);

  useEffect(() => {
    refreshMyPredictions();
  }, [refreshMyPredictions]);

  const hydrateFromRest = useCallback(async () => {
    try {
      setError(null);
      const [matchesRes, ballsRes, chatRes, lbRes, sumRes] = await Promise.all([
        api.getMatches(),
        api.getBallsSince(matchId, 0),
        api.getChat(matchId, 50),
        api.getLeaderboard(matchId),
        api.getSummaries(matchId),
      ]);

      const allMatches = matchesRes?.matches || [];
      const activeMatch = allMatches.find((m) => m.id === matchId) || allMatches[0] || null;
      setMatches(allMatches);
      setMatch(activeMatch);

      const allBalls = ballsRes?.balls || [];
      const maxSeq = allBalls.reduce((max, b) => Math.max(max, b.seq || 0), 0);
      lastSeqRef.current = Math.max(lastSeqRef.current, maxSeq, activeMatch?.lastSeq || 0);

      const activeCycle = resolveActiveCycle(activeMatch, allBalls);
      cycleNumberRef.current = activeCycle;
      const cycleBalls = filterActiveCycleBalls(allBalls, activeCycle);

      setBalls(cycleBalls);
      setChatMessages(chatRes?.messages || []);
      setLeaderboard(lbRes?.leaderboard || []);
      setSummaries(sumRes?.summaries || []);
      hydratedRef.current = true;

      persistSnapshot(
        activeMatch,
        cycleBalls,
        sumRes?.summaries || [],
        lbRes?.leaderboard || []
      );
      setLoading(false);
      return true;
    } catch (err) {
      const fallback = loadSnapshot(matchId);
      if (fallback) {
        const fallbackBalls = fallback.balls || [];
        const fallbackMaxSeq = fallbackBalls.reduce((max, b) => Math.max(max, b.seq || 0), 0);
        lastSeqRef.current = Math.max(fallback.lastSeq || 0, fallbackMaxSeq);

        const fallbackCycle = resolveActiveCycle(fallback.match, fallbackBalls);
        cycleNumberRef.current = fallbackCycle;

        setMatch(fallback.match || null);
        setBalls(filterActiveCycleBalls(fallbackBalls, fallbackCycle));
        setLeaderboard(fallback.leaderboard || []);
        setSummaries(fallback.summaries || []);
        setLastSyncedAt(fallback.savedAt || null);
        setStatus('offline');
        setError(null);
      } else {
        setStatus('offline');
        setError(err.message || 'Failed to connect to Krikbuzz Live server.');
      }
      setLoading(false);
      return false;
    }
  }, [matchId, persistSnapshot]);

  const handleWsMessage = useCallback(
    (msg) => {
      if (!msg || typeof msg !== 'object') return;

      if (msg.type === 'ball') {
        const incomingSeq = msg.seq ?? 0;
        const incomingCycle = msg.cycleNumber ?? cycleNumberRef.current;

        // Always advance monotonic lastSeq regardless of cycle filtering.
        lastSeqRef.current = Math.max(lastSeqRef.current, incomingSeq);

        // Ignore stale replayed balls from earlier cycles for UI display.
        if (incomingCycle < cycleNumberRef.current) {
          return;
        }

        if (incomingCycle > cycleNumberRef.current) {
          cycleNumberRef.current = incomingCycle;
          setSummaries([]);
          const rolledMatch = match
            ? {
                ...match,
                cycleNumber: incomingCycle,
                currentInnings: 1,
                targetRuns: null,
                status: 'live',
              }
            : null;
          if (rolledMatch) setMatch(rolledMatch);
          setBalls([msg]);
          persistSnapshot(rolledMatch || match, [msg], [], leaderboard);
        } else {
          setBalls((prev) => {
            if (prev.some((b) => b.seq === incomingSeq)) {
              return prev;
            }
            const nextBalls = filterActiveCycleBalls(
              [...prev, msg].sort((a, b) => a.seq - b.seq),
              cycleNumberRef.current
            );
            persistSnapshot(match, nextBalls, summaries, leaderboard);
            return nextBalls;
          });
        }

        // Subtle scoreboard hairline flash for boundaries and wickets
        if (msg.isWicket) {
          setLastEventFlash({ key: incomingSeq, kind: 'wicket' });
        } else if (msg.batRuns === 6) {
          setLastEventFlash({ key: incomingSeq, kind: 'six' });
        } else if (msg.batRuns === 4) {
          setLastEventFlash({ key: incomingSeq, kind: 'four' });
        }

        // Live wicket push notification (strictly live, never on old replay)
        if (msg.isWicket && hydratedRef.current) {
          const ageMs = Date.now() - Date.parse(msg.createdAt || '');
          if (Number.isFinite(ageMs) && ageMs < 15000) {
            onLiveWicketRef.current?.(msg);
          }
        }
        return;
      }

      if (msg.type === 'commentary') {
        setBalls((prev) =>
          prev.map((ball) =>
            ball.seq === msg.seq
              ? {
                  ...ball,
                  commentary: msg.commentary,
                  commentaryStatus: msg.commentaryStatus || 'ready',
                }
              : ball
          )
        );
        return;
      }

      if (msg.type === 'chat') {
        setChatMessages((prev) => {
          if (prev.some((m) => m.id === msg.id)) return prev;
          return [...prev, msg];
        });
        return;
      }

      if (msg.type === 'leaderboard') {
        if (Array.isArray(msg.leaderboard)) {
          setLeaderboard(msg.leaderboard);
        }
        refreshMyPredictions();
        return;
      }

      if (msg.type === 'innings_summary') {
        setSummaries((prev) => {
          const filtered = prev.filter(
            (s) => !(s.cycleNumber === msg.cycleNumber && s.innings === msg.innings)
          );
          return [...filtered, msg].sort((a, b) => a.innings - b.innings);
        });
      }
    },
    [leaderboard, match, persistSnapshot, refreshMyPredictions, summaries]
  );

  useEffect(() => {
    let cancelled = false;
    setLoading(!loadSnapshot(matchId));

    hydrateFromRest().then((ok) => {
      if (cancelled || !ok) return;
      wsClientRef.current = createWsClient({
        matchId,
        getSinceSeq: () => lastSeqRef.current,
        onStatusChange: (nextStatus) => {
          if (!cancelled) setStatus(nextStatus);
        },
        onMessage: (data) => {
          if (!cancelled) handleWsMessage(data);
        },
      });
    });

    return () => {
      cancelled = true;
      if (wsClientRef.current) {
        wsClientRef.current.close();
        wsClientRef.current = null;
      }
    };
    // Intentionally scoped to matchId so reconnect handles live message callbacks via ref/closures.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [matchId]);

  const scoreboard = useMemo(
    () => computeClientScoreboard(balls, match || {}),
    [balls, match]
  );

  const appendLocalChatMessage = useCallback((message) => {
    setChatMessages((prev) => {
      if (prev.some((m) => m.id === message.id)) return prev;
      return [...prev, message];
    });
  }, []);

  const appendLocalPrediction = useCallback((prediction) => {
    setMyPredictions((prev) => {
      const exists = prev.some(
        (p) => p.innings === prediction.innings && p.over === prediction.over
      );
      if (exists) return prev;
      return [...prev, prediction].sort((a, b) => a.innings - b.innings || a.over - b.over);
    });
  }, []);

  const retrySync = useCallback(() => {
    hydrateFromRest();
    wsClientRef.current?.reconnectNow();
  }, [hydrateFromRest]);

  return {
    matches,
    match,
    balls,
    scoreboard,
    chatMessages,
    leaderboard,
    summaries,
    myPredictions,
    status,
    loading,
    error,
    lastSyncedAt,
    lastEventFlash,
    setError,
    appendLocalChatMessage,
    appendLocalPrediction,
    refreshMyPredictions,
    retrySync,
  };
}
