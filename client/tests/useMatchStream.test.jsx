import { act, renderHook, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useMatchStream } from '../src/hooks/useMatchStream.js';
import { saveSnapshot } from '../src/services/offlineCache.js';

class MockWebSocket {
  static instances = [];
  constructor(url) {
    this.url = url;
    this.readyState = 1;
    this.onopen = null;
    this.onmessage = null;
    this.onclose = null;
    this.onerror = null;
    MockWebSocket.instances.push(this);
  }
  emitOpen() {
    this.onopen?.();
  }
  emitMessage(data) {
    this.onmessage?.({ data: JSON.stringify(data) });
  }
  close() {
    this.readyState = 3;
    this.onclose?.();
  }
}

const DEMO_MATCH = {
  id: 'demo',
  title: 'India XI vs Australia XI',
  teamA: 'IND',
  teamB: 'AUS',
  oversPerInnings: 20,
  status: 'live',
  currentInnings: 1,
  battingTeam: 'IND',
  bowlingTeam: 'AUS',
  lastSeq: 1,
  cycleNumber: 1,
};

const BALL_1 = {
  type: 'ball',
  seq: 1,
  id: 'b1',
  matchId: 'demo',
  cycleNumber: 1,
  innings: 1,
  over: 1,
  ballInOver: 1,
  isLegal: true,
  extraType: 'none',
  batRuns: 4,
  extraRuns: 0,
  totalRuns: 4,
  isWicket: false,
  batter: 'Virat Kohli',
  bowler: 'Mitchell Starc',
  battingTeam: 'IND',
  commentary: null,
  commentaryStatus: 'pending',
  createdAt: new Date().toISOString(),
};

beforeEach(() => {
  MockWebSocket.instances = [];
  window.localStorage.clear();
  vi.stubGlobal('WebSocket', MockWebSocket);
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe('useMatchStream', () => {
  it('hydrates from REST, opens /ws with since=lastSeq, deduplicates balls, patches commentary, and handles cycle rollover', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url) => {
        const path = String(url);
        if (path.endsWith('/api/matches')) return { ok: true, headers: new Headers({ 'content-type': 'application/json' }), json: async () => ({ matches: [DEMO_MATCH] }) };
        if (path.includes('/balls')) return { ok: true, headers: new Headers({ 'content-type': 'application/json' }), json: async () => ({ balls: [BALL_1] }) };
        if (path.includes('/chat')) return { ok: true, headers: new Headers({ 'content-type': 'application/json' }), json: async () => ({ messages: [] }) };
        if (path.includes('/leaderboard')) return { ok: true, headers: new Headers({ 'content-type': 'application/json' }), json: async () => ({ leaderboard: [] }) };
        if (path.includes('/summaries')) return { ok: true, headers: new Headers({ 'content-type': 'application/json' }), json: async () => ({ summaries: [] }) };
        return { ok: true, headers: new Headers({ 'content-type': 'application/json' }), json: async () => ({}) };
      })
    );

    const { result } = renderHook(() => useMatchStream({ matchId: 'demo' }));

    await waitFor(() => expect(MockWebSocket.instances.length).toBe(1));
    const ws1 = MockWebSocket.instances[0];
    expect(ws1.url).toContain('matchId=demo');
    expect(ws1.url).toContain('since=1');

    act(() => ws1.emitOpen());
    expect(result.current.status).toBe('live');
    expect(result.current.scoreboard.runs).toBe(4);

    // Duplicate seq=1 is ignored
    act(() => ws1.emitMessage(BALL_1));
    expect(result.current.balls.length).toBe(1);

    // New live ball seq=2 updates scoreboard immediately
    const ball2 = { ...BALL_1, seq: 2, id: 'b2', ballInOver: 2, batRuns: 6, totalRuns: 6 };
    act(() => ws1.emitMessage(ball2));
    expect(result.current.balls.length).toBe(2);
    expect(result.current.scoreboard.runs).toBe(10);

    // Async commentary patches seq=2 in place
    act(() =>
      ws1.emitMessage({
        type: 'commentary',
        matchId: 'demo',
        seq: 2,
        commentary: 'SIX over mid-wicket!',
        commentaryStatus: 'ready',
      })
    );
    expect(result.current.balls.find((b) => b.seq === 2).commentary).toBe('SIX over mid-wicket!');

    // Cycle rollover resets displayed cycle balls while keeping seq monotonic
    const cycle2Ball = {
      ...BALL_1,
      seq: 3,
      id: 'b3',
      cycleNumber: 2,
      ballInOver: 1,
      batRuns: 1,
      totalRuns: 1,
    };
    act(() => ws1.emitMessage(cycle2Ball));
    expect(result.current.balls.length).toBe(1);
    expect(result.current.balls[0].seq).toBe(3);
    expect(result.current.scoreboard.runs).toBe(1);
  });

  it('filters multi-cycle REST balls strictly to activeCycle while keeping lastSeq monotonic', async () => {
    const cycle1Balls = Array.from({ length: 10 }, (_, i) => ({
      ...BALL_1,
      seq: i + 1,
      id: `c1-b${i + 1}`,
      cycleNumber: 1,
      innings: 2,
      over: Math.floor(i / 6) + 1,
      ballInOver: (i % 6) + 1,
      batRuns: 4,
      totalRuns: 4,
      isWicket: i >= 6,
    }));

    const cycle2Balls = Array.from({ length: 3 }, (_, i) => ({
      ...BALL_1,
      seq: 11 + i,
      id: `c2-b${i + 1}`,
      cycleNumber: 2,
      innings: 1,
      over: 1,
      ballInOver: i + 1,
      batRuns: 2,
      totalRuns: 2,
      isWicket: false,
    }));

    const cycle2Match = {
      ...DEMO_MATCH,
      cycleNumber: 2,
      currentInnings: 1,
      targetRuns: null,
      lastSeq: 13,
      status: 'live',
    };

    vi.stubGlobal(
      'fetch',
      vi.fn(async (url) => {
        const path = String(url);
        const mkRes = (data) => ({
          ok: true,
          headers: new Headers({ 'content-type': 'application/json' }),
          json: async () => data,
        });
        if (path.endsWith('/api/matches')) return mkRes({ matches: [cycle2Match] });
        if (path.includes('/balls')) return mkRes({ balls: [...cycle1Balls, ...cycle2Balls] });
        if (path.includes('/chat')) return mkRes({ messages: [] });
        if (path.includes('/leaderboard')) return mkRes({ leaderboard: [] });
        if (path.includes('/summaries')) return mkRes({ summaries: [] });
        return mkRes({});
      })
    );

    const { result } = renderHook(() => useMatchStream({ matchId: 'demo' }));

    await waitFor(() => expect(MockWebSocket.instances.length).toBe(1));
    const ws = MockWebSocket.instances[0];

    // Monotonic lastSeq stays 13 across both cycles
    expect(ws.url).toContain('since=13');

    // Displayed feed contains ONLY the 3 Cycle 2 balls
    expect(result.current.balls.map((b) => b.seq)).toEqual([11, 12, 13]);

    // Scoreboard reflects Cycle 2 Innings 1 (6/0 in 0.3), NOT Cycle 1 finished Innings 2
    expect(result.current.scoreboard.activeInnings).toBe(1);
    expect(result.current.scoreboard.runs).toBe(6);
    expect(result.current.scoreboard.wickets).toBe(0);
    expect(result.current.scoreboard.targetRuns).toBeNull();
    expect(result.current.scoreboard.nextPredictableOver).toBe(2);
  });

  it('falls back to cached offline scorecard when network fetch fails', async () => {
    saveSnapshot('demo', {
      match: DEMO_MATCH,
      balls: [BALL_1],
      lastSeq: 1,
      summaries: [],
      leaderboard: [],
    });

    vi.stubGlobal(
      'fetch',
      vi.fn(async () => {
        throw new Error('Offline');
      })
    );

    const { result } = renderHook(() => useMatchStream({ matchId: 'demo' }));

    await waitFor(() => expect(result.current.status).toBe('offline'));
    expect(result.current.scoreboard.runs).toBe(4);
  });
});
