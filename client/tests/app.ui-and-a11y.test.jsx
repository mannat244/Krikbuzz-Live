import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import App from '../src/App.jsx';
import { AuthModal } from '../src/components/AuthModal.jsx';
import { AuthProvider } from '../src/hooks/useAuth.jsx';

class FakeWebSocket {
  constructor() {
    this.readyState = 1;
    this.onopen = null;
    this.onmessage = null;
    this.onclose = null;
    this.onerror = null;
    setTimeout(() => this.onopen?.(), 0);
  }
  close() {
    this.readyState = 3;
  }
}

const MATCH = {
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

const BALL = {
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
  commentary: 'Crisp cover drive for four.',
  commentaryStatus: 'ready',
  createdAt: new Date().toISOString(),
};

function renderApp() {
  return render(
    <AuthProvider>
      <App />
    </AuthProvider>
  );
}

beforeEach(() => {
  window.localStorage.clear();
  vi.stubGlobal('WebSocket', FakeWebSocket);
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('App UI, keyboard accessibility, chat errors, and Ask + Voice', () => {
  it('renders populated scoreboard and feed, switches tabs with arrow keys, and closes AuthModal on Escape', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url) => {
        const path = String(url);
        const json = (data) => ({
          ok: true,
          status: 200,
          headers: new Headers({ 'content-type': 'application/json' }),
          json: async () => data,
        });
        if (path.endsWith('/api/matches')) return json({ matches: [MATCH] });
        if (path.includes('/balls')) return json({ balls: [BALL] });
        if (path.includes('/chat')) return json({ messages: [] });
        if (path.includes('/leaderboard')) return json({ leaderboard: [] });
        if (path.includes('/summaries')) return json({ summaries: [] });
        return json({});
      })
    );

    renderApp();

    await waitFor(() => {
      expect(screen.getByText('4/0')).toBeInTheDocument();
    });
    expect(screen.getAllByText('Crisp cover drive for four.').length).toBeGreaterThanOrEqual(1);

    // Keyboard arrow key switches mobile tab from Feed -> Predict
    const feedTab = screen.getByRole('tab', { name: 'Feed' });
    feedTab.focus();
    fireEvent.keyDown(feedTab, { key: 'ArrowRight' });
    expect(screen.getAllByRole('tab', { name: 'Predict' })[0]).toHaveAttribute('aria-selected', 'true');

    // Open AuthModal and close with Escape
    fireEvent.click(screen.getAllByRole('button', { name: 'Sign in' })[0]);
    expect(screen.getByRole('dialog')).toBeInTheDocument();
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('shows 422 moderation warning and 429 countdown in Chat tab', async () => {
    window.localStorage.setItem('krikbuzz_auth_token', 'fake-token');
    let chatCallCount = 0;

    vi.stubGlobal(
      'fetch',
      vi.fn(async (url, opts) => {
        const path = String(url);
        const mkRes = (ok, status, data, extraHeaders = {}) => ({
          ok,
          status,
          headers: new Headers({ 'content-type': 'application/json', ...extraHeaders }),
          json: async () => data,
        });

        if (path.endsWith('/api/auth/me')) {
          return mkRes(true, 200, { user: { id: 'u1', name: 'Fan One', email: 'fan@x.com', role: 'fan' } });
        }
        if (path.endsWith('/api/matches')) return mkRes(true, 200, { matches: [MATCH] });
        if (path.includes('/balls')) return mkRes(true, 200, { balls: [BALL] });
        if (path.includes('/predictions/me')) return mkRes(true, 200, { predictions: [] });
        if (path.includes('/leaderboard')) return mkRes(true, 200, { leaderboard: [] });
        if (path.includes('/summaries')) return mkRes(true, 200, { summaries: [] });
        if (path.includes('/chat') && (!opts || opts.method === 'GET')) {
          return mkRes(true, 200, { messages: [] });
        }
        if (path.includes('/chat') && opts?.method === 'POST') {
          chatCallCount += 1;
          if (chatCallCount === 1) {
            return mkRes(false, 422, {
              error: 'Message blocked by moderation.',
              code: 'MODERATION_BLOCKED',
              reason: 'Abusive language detected.',
            });
          }
          return mkRes(
            false,
            429,
            { error: 'Rate limit exceeded.', code: 'RATE_LIMIT_EXCEEDED' },
            { 'retry-after': '7' }
          );
        }
        return mkRes(true, 200, {});
      })
    );

    const user = userEvent.setup();
    renderApp();

    await waitFor(() => expect(screen.getByText('Fan One')).toBeInTheDocument());
    await user.click(screen.getAllByRole('tab', { name: 'Chat' })[0]);

    const input = screen.getByLabelText('Chat message');
    await user.type(input, 'bad message');
    await user.click(screen.getByLabelText('Send message'));

    await waitFor(() => expect(screen.getByText('Abusive language detected.')).toBeInTheDocument());

    await user.click(screen.getByLabelText('Send message'));
    await waitFor(() =>
      expect(screen.getByText(/Slow down — try again in 7s/i)).toBeInTheDocument()
    );
  });

  it('Ask the Match submits quick chip and supports mocked Voice SpeechRecognition', async () => {
    class MockSpeechRecognition {
      start() {
        this.onstart?.();
        setTimeout(() => {
          this.onresult?.({
            resultIndex: 0,
            results: [{ isFinal: true, 0: { transcript: 'Who is the top scorer?' } }],
          });
          this.onend?.();
        }, 10);
      }
      stop() {}
    }

    vi.stubGlobal('SpeechRecognition', MockSpeechRecognition);

    vi.stubGlobal(
      'fetch',
      vi.fn(async (url, opts) => {
        const path = String(url);
        const mkRes = (data) => ({
          ok: true,
          status: 200,
          headers: new Headers({ 'content-type': 'application/json' }),
          json: async () => data,
        });
        if (path.endsWith('/api/matches')) return mkRes({ matches: [MATCH] });
        if (path.includes('/balls')) return mkRes({ balls: [BALL] });
        if (path.includes('/chat')) return mkRes({ messages: [] });
        if (path.includes('/leaderboard')) return mkRes({ leaderboard: [] });
        if (path.includes('/summaries')) return mkRes({ summaries: [] });
        if (path.includes('/ask') && opts?.method === 'POST') {
          return mkRes({ answer: 'Virat Kohli is the top scorer with 4 runs.' });
        }
        return mkRes({});
      })
    );

    const user = userEvent.setup();
    renderApp();

    await waitFor(() => expect(screen.getByText('4/0')).toBeInTheDocument());
    await user.click(screen.getAllByRole('tab', { name: 'Ask' })[0]);

    const micBtn = screen.getByLabelText('Ask by voice');
    expect(micBtn).not.toBeDisabled();
    await user.click(micBtn);

    await waitFor(() =>
      expect(screen.getByText('Virat Kohli is the top scorer with 4 runs.')).toBeInTheDocument()
    );
    expect(screen.getByText('Grounded in match data')).toBeInTheDocument();
  });

  it('AuthModal keeps focus in the password input even when parent re-renders with a new onClose', async () => {
    const user = userEvent.setup();
    const { rerender } = render(
      <AuthProvider>
        <AuthModal isOpen={true} onClose={() => {}} />
      </AuthProvider>
    );

    const emailInput = screen.getByLabelText('Email');
    const passwordInput = screen.getByLabelText('Password');

    await user.type(emailInput, 'fan@krikbuzz.local');
    await user.click(passwordInput);
    await user.type(passwordInput, 'sec');

    // Simulate a live ball arrival triggering a parent re-render with a fresh inline onClose
    rerender(
      <AuthProvider>
        <AuthModal isOpen={true} onClose={() => {}} />
      </AuthProvider>
    );

    // Wait longer than AuthModal's 30ms initial focus timer
    await new Promise((r) => setTimeout(r, 80));
    await user.type(passwordInput, 'ret123');

    expect(passwordInput).toHaveFocus();
    expect(emailInput).toHaveValue('fan@krikbuzz.local');
    expect(passwordInput).toHaveValue('secret123');
  });
});
