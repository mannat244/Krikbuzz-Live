import WebSocket from 'ws';

function getArg(name) {
  const idx = process.argv.indexOf(`--${name}`);
  if (idx !== -1 && process.argv[idx + 1] && !process.argv[idx + 1].startsWith('--')) {
    return process.argv[idx + 1];
  }
  return null;
}

function hasFlag(name) {
  return process.argv.includes(`--${name}`);
}

const baseUrl = (getArg('url') || process.env.API_BASE_URL || 'http://localhost:4000').replace(
  /\/+$/,
  ''
);
const wsBaseUrl = (
  getArg('ws-url') ||
  process.env.WS_URL ||
  `${baseUrl.replace(/^http/, 'ws')}/ws`
).replace(/\/+$/, '');
const testRateLimit =
  hasFlag('test-rate-limit') || String(process.env.TEST_RATE_LIMIT || '').toLowerCase() === 'true';
const adminEmail = process.env.VERIFY_ADMIN_EMAIL || '';
const adminPassword = process.env.VERIFY_ADMIN_PASSWORD || '';

const results = [];

function pass(label, detail = '') {
  results.push({ ok: true, label, detail });
  console.log(`  PASS  ${label}${detail ? ` — ${detail}` : ''}`);
}

function fail(label, detail = '') {
  results.push({ ok: false, label, detail });
  console.error(`  FAIL  ${label}${detail ? ` — ${detail}` : ''}`);
}

async function req(path, { method = 'GET', body, token } = {}) {
  const headers = {};
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  if (token) headers.Authorization = `Bearer ${token}`;
  const res = await fetch(`${baseUrl}${path}`, {
    method,
    headers,
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  let json = null;
  try {
    json = JSON.parse(text);
  } catch {
    json = null;
  }
  return { status: res.status, headers: res.headers, json, text };
}

function waitForLiveBall(url, sinceSeq, timeoutMs = 10000) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(url);
    const timer = setTimeout(() => {
      ws.close();
      reject(new Error(`Timed out after ${timeoutMs}ms waiting for seq > ${sinceSeq}`));
    }, timeoutMs);

    ws.on('message', (raw) => {
      try {
        const msg = JSON.parse(raw.toString());
        if (msg.type === 'ball' && Number.isInteger(msg.seq) && msg.seq > sinceSeq) {
          clearTimeout(timer);
          ws.close();
          resolve(msg);
        }
      } catch {
        // Ignore malformed frame.
      }
    });

    ws.on('error', (err) => {
      clearTimeout(timer);
      reject(err);
    });
  });
}

async function main() {
  console.log(`Verifying contract against ${baseUrl} (WS: ${wsBaseUrl})\n`);

  // 1. Health
  const health = await req('/api/health');
  if (health.status === 200 && health.json?.status === 'ok' && Object.keys(health.json).length === 1) {
    pass('GET /api/health', '200 exact {"status":"ok"}');
  } else {
    fail('GET /api/health', `status=${health.status} body=${health.text}`);
  }

  // 2. Signup (forced fan role, no passwordHash)
  const uniqueEmail = `contract-${Date.now()}@example.com`;
  const password = 'Password123!';
  const signup = await req('/api/auth/signup', {
    method: 'POST',
    body: { email: uniqueEmail, password, name: 'Contract Tester', role: 'admin' },
  });
  const fanToken = signup.json?.token || '';
  if (
    signup.status === 201 &&
    fanToken &&
    signup.json?.user?.role === 'fan' &&
    signup.json?.user?.passwordHash === undefined
  ) {
    pass('POST /api/auth/signup', '201 forced role=fan, no passwordHash');
  } else {
    fail('POST /api/auth/signup', `status=${signup.status} role=${signup.json?.user?.role}`);
  }

  // 3. Login (ok + 401)
  const loginOk = await req('/api/auth/login', {
    method: 'POST',
    body: { email: uniqueEmail, password },
  });
  const loginBad = await req('/api/auth/login', {
    method: 'POST',
    body: { email: uniqueEmail, password: 'WrongPassword!' },
  });
  if (loginOk.status === 200 && loginOk.json?.token && loginBad.status === 401) {
    pass('POST /api/auth/login', '200 valid, 401 invalid');
  } else {
    fail('POST /api/auth/login', `ok=${loginOk.status} bad=${loginBad.status}`);
  }

  // 4. Matches
  const matches = await req('/api/matches');
  const demoMatch = matches.json?.matches?.find((m) => m.id === 'demo');
  if (matches.status === 200 && demoMatch && demoMatch.scoreboard) {
    pass('GET /api/matches', `demo found (${demoMatch.scoreboard.runs}/${demoMatch.scoreboard.wickets} in ${demoMatch.scoreboard.overs})`);
  } else {
    fail('GET /api/matches', `status=${matches.status}`);
  }

  // 5. Balls since=0
  const balls = await req('/api/matches/demo/balls?since=0');
  const ballList = balls.json?.balls || [];
  let ascending = true;
  for (let i = 1; i < ballList.length; i += 1) {
    if (ballList[i].seq <= ballList[i - 1].seq) {
      ascending = false;
      break;
    }
  }
  const latestSeq = ballList.length > 0 ? ballList[ballList.length - 1].seq : 0;
  if (balls.status === 200 && Array.isArray(ballList) && ascending) {
    pass('GET /api/matches/demo/balls?since=0', `${ballList.length} balls, latest seq=${latestSeq}`);
  } else {
    fail('GET /api/matches/demo/balls?since=0', `status=${balls.status} ascending=${ascending}`);
  }

  // 6. Simulate RBAC
  const simNoAuth = await req('/api/matches/demo/simulate', { method: 'POST', body: {} });
  const simFan = await req('/api/matches/demo/simulate', { method: 'POST', body: {}, token: fanToken });
  let simDetail = `noAuth=${simNoAuth.status}, fan=${simFan.status}`;
  let simOk = simNoAuth.status === 401 && simFan.status === 403;

  if (adminEmail && adminPassword) {
    const adminLogin = await req('/api/auth/login', {
      method: 'POST',
      body: { email: adminEmail, password: adminPassword },
    });
    if (adminLogin.status === 200 && adminLogin.json?.token) {
      const simAdmin = await req('/api/matches/demo/simulate', {
        method: 'POST',
        body: {},
        token: adminLogin.json.token,
      });
      simOk = simOk && simAdmin.status === 201;
      simDetail += `, admin=${simAdmin.status}`;
    } else {
      simOk = false;
      simDetail += `, adminLogin=${adminLogin.status}`;
    }
  }

  if (simOk) {
    pass('POST /api/matches/demo/simulate RBAC', simDetail);
  } else {
    fail('POST /api/matches/demo/simulate RBAC', simDetail);
  }

  // 7. Predictions (201 + 409 duplicate)
  const targetOver = demoMatch?.scoreboard?.nextPredictableOver;
  const targetInnings = demoMatch?.currentInnings || 1;
  if (targetOver != null && fanToken) {
    const pred1 = await req('/api/matches/demo/predictions', {
      method: 'POST',
      token: fanToken,
      body: { innings: targetInnings, over: targetOver, bucket: '6-10' },
    });
    const pred2 = await req('/api/matches/demo/predictions', {
      method: 'POST',
      token: fanToken,
      body: { innings: targetInnings, over: targetOver, bucket: '11+' },
    });
    if (pred1.status === 201 && pred2.status === 409) {
      pass('POST /api/matches/demo/predictions', `201 over ${targetOver}, 409 duplicate`);
    } else {
      fail('POST /api/matches/demo/predictions', `first=${pred1.status} second=${pred2.status}`);
    }
  } else {
    pass('POST /api/matches/demo/predictions', 'skipped (no predictable over open right now)');
  }

  // 8. Leaderboard
  const lb = await req('/api/matches/demo/leaderboard');
  if (lb.status === 200 && Array.isArray(lb.json?.leaderboard)) {
    pass('GET /api/matches/demo/leaderboard', `${lb.json.leaderboard.length} entries`);
  } else {
    fail('GET /api/matches/demo/leaderboard', `status=${lb.status}`);
  }

  // 9. Chat moderation (201 safe + 422 abusive + optional 429)
  const safeChat = await req('/api/matches/demo/chat', {
    method: 'POST',
    token: fanToken,
    body: { text: 'Great energy out there today!' },
  });
  const badChat = await req('/api/matches/demo/chat', {
    method: 'POST',
    token: fanToken,
    body: { text: 'go die right now' },
  });
  if (safeChat.status === 201 && badChat.status === 422) {
    pass('POST /api/matches/demo/chat', '201 safe, 422 abusive blocked');
  } else {
    fail('POST /api/matches/demo/chat', `safe=${safeChat.status} bad=${badChat.status}`);
  }

  if (testRateLimit && fanToken) {
    let saw429 = false;
    let retryAfter = null;
    for (let i = 0; i < 6; i += 1) {
      const r = await req('/api/matches/demo/chat', {
        method: 'POST',
        token: fanToken,
        body: { text: `Rate check ${i + 1}` },
      });
      if (r.status === 429) {
        saw429 = true;
        retryAfter = r.headers.get('retry-after');
        break;
      }
    }
    if (saw429) {
      pass('Chat rate limit (5 / 10s)', `429 received (Retry-After: ${retryAfter || 'set'})`);
    } else {
      fail('Chat rate limit (5 / 10s)', 'did not receive 429');
    }
  }

  // 10. Ask the Match (grounded + refusal)
  const askFact = await req('/api/matches/demo/ask', {
    method: 'POST',
    body: { question: 'Who is the top scorer?' },
  });
  const askRefuse = await req('/api/matches/demo/ask', {
    method: 'POST',
    body: { question: 'What is the weather temperature at the stadium right now?' },
  });
  if (
    askFact.status === 200 &&
    typeof askFact.json?.answer === 'string' &&
    askRefuse.status === 200 &&
    /not contain|unavailable|cannot|don't have|do not have|no /i.test(askRefuse.json?.answer || '')
  ) {
    pass('POST /api/matches/demo/ask', '200 grounded answer + weather refusal');
  } else {
    fail(
      'POST /api/matches/demo/ask',
      `fact=${askFact.status} refuse=${askRefuse.status} refuseBody="${String(askRefuse.json?.answer || '').slice(0, 80)}"`
    );
  }

  // 11. WebSocket live stream
  const sinceForWs = Math.max(0, latestSeq - 1);
  try {
    const wsBall = await waitForLiveBall(
      `${wsBaseUrl}?matchId=demo&since=${sinceForWs}`,
      sinceForWs,
      10000
    );
    pass('WS /ws?matchId=demo&since=...', `received type="ball" seq=${wsBall.seq}`);
  } catch (err) {
    fail('WS /ws?matchId=demo&since=...', err.message);
  }

  const passed = results.filter((r) => r.ok).length;
  const failed = results.length - passed;
  console.log(`\nSummary: ${passed}/${results.length} passed, ${failed} failed.`);
  if (failed > 0) process.exit(1);
}

main().catch((err) => {
  console.error(`verify:contract crashed: ${err.message}`);
  process.exit(1);
});
