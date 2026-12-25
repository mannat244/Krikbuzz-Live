import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { BallFeedTab } from '../src/components/BallFeedTab.jsx';
import { LiveVoiceModal } from '../src/components/LiveVoiceModal.jsx';

function makeOverBalls() {
  return Array.from({ length: 6 }, (_, i) => ({
    seq: i + 1,
    cycleNumber: 1,
    innings: 1,
    over: 1,
    ballInOver: i + 1,
    isLegal: true,
    extraType: 'none',
    batRuns: i === 5 ? 4 : 1,
    extraRuns: 0,
    totalRuns: i === 5 ? 4 : 1,
    isWicket: false,
    batter: 'Virat Kohli',
    bowler: 'Mitchell Starc',
    battingTeam: 'IND',
    commentary: `Ball ${i + 1} commentary`,
    commentaryStatus: 'ready',
  }));
}

beforeEach(() => {
  vi.stubGlobal('speechSynthesis', {
    speaking: false,
    cancel: vi.fn(),
    speak: vi.fn((u) => {
      u.onend?.();
    }),
    getVoices: vi.fn(() => [{ lang: 'en-IN', name: 'Natural en-IN' }]),
  });
  vi.stubGlobal(
    'SpeechSynthesisUtterance',
    class MockUtterance {
      constructor(text) {
        this.text = text;
      }
    }
  );
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('BallFeedTab — Radio Mode & End-of-Over Dividers', () => {
  it('renders End-of-Over summary divider and cycles Radio Mode pill', async () => {
    const user = userEvent.setup();
    render(<BallFeedTab balls={makeOverBalls()} summaries={[]} loading={false} />);

    // 1 + 1 + 1 + 1 + 1 + 4 = 9 runs
    expect(screen.getByText(/End of Over 1 · 9 runs/i)).toBeInTheDocument();
    expect(screen.getByText('IND 9/0')).toBeInTheDocument();

    const radioBtn = screen.getByRole('button', { name: /Radio: Off/i });
    await user.click(radioBtn);
    expect(screen.getByRole('button', { name: /Radio: Key Moments/i })).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: /Radio: Key Moments/i }));
    expect(screen.getByRole('button', { name: /Radio: All Balls/i })).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: /Radio: All Balls/i }));
    expect(screen.getByRole('button', { name: /Radio: Off/i })).toBeInTheDocument();
  });
});

describe('LiveVoiceModal — token-safe guards & caching', () => {
  it('caches repeated questions on the same lastSeq with zero extra API calls and closes on Escape', async () => {
    let spokenScript = 'Who is the top scorer?';
    class MockSpeechRecognition {
      start() {
        this.onstart?.();
        setTimeout(() => {
          this.onresult?.({
            resultIndex: 0,
            results: [{ isFinal: true, 0: { transcript: spokenScript } }],
          });
          this.onend?.();
        }, 5);
      }
      stop() {}
    }

    vi.stubGlobal('SpeechRecognition', MockSpeechRecognition);

    const fetchMock = vi.fn(async () => ({
      ok: true,
      status: 200,
      headers: new Headers({ 'content-type': 'application/json' }),
      json: async () => ({ answer: 'Virat Kohli leads with 9 runs.' }),
    }));
    vi.stubGlobal('fetch', fetchMock);

    const onClose = vi.fn();
    const user = userEvent.setup();
    render(
      <LiveVoiceModal
        isOpen={true}
        onClose={onClose}
        matchId="demo"
        scoreboard={{ battingTeam: 'IND', runs: 9, wickets: 0, overs: '1.0', lastSeq: 6 }}
      />
    );

    expect(screen.getByText('IND 9/0 · 1.0 ov')).toBeInTheDocument();

    // First ask -> calls POST /ask once
    await user.click(screen.getByRole('button', { name: /Tap to Speak/i }));
    await waitFor(() => expect(screen.getByText('Virat Kohli leads with 9 runs.')).toBeInTheDocument());
    expect(fetchMock).toHaveBeenCalledTimes(1);

    // Repeat identical question on same lastSeq -> served from cache (0 extra calls!)
    await user.click(screen.getByRole('button', { name: /Tap to Speak/i }));
    await waitFor(() => expect(screen.getByText(/Cached · 0 tokens/i)).toBeInTheDocument());
    expect(fetchMock).toHaveBeenCalledTimes(1);

    // Filler noise is ignored (0 extra calls!)
    spokenScript = 'um';
    await user.click(screen.getByRole('button', { name: /Tap to Speak/i }));
    await waitFor(() => expect(screen.getByText(/Heard filler or very short audio/i)).toBeInTheDocument());
    expect(fetchMock).toHaveBeenCalledTimes(1);

    // Escape closes modal
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});
