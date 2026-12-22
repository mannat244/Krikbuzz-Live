import WebSocket from 'ws';

function getArg(name) {
  const idx = process.argv.indexOf(`--${name}`);
  if (idx !== -1 && process.argv[idx + 1] && !process.argv[idx + 1].startsWith('--')) {
    return process.argv[idx + 1];
  }
  return null;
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
const clientCount = Number(getArg('clients') || process.env.CLIENT_COUNT || 50);
const targetBalls = Number(getArg('balls') || process.env.TARGET_BALLS || 3);
const offlineBalls = Number(getArg('offline-balls') || process.env.RECONNECT_OFFLINE_BALLS || 2);
const timeoutMs = Number(getArg('timeout') || process.env.TIMEOUT_MS || 35000);
const reconnectCount = Math.min(10, Math.floor(clientCount / 2));

function openClient(sinceSeq) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(`${wsBaseUrl}?matchId=demo&since=${sinceSeq}`);
    const client = {
      ws,
      seqs: [],
      arrivals: new Map(),
      lastSeq: sinceSeq,
    };

    const timer = setTimeout(() => {
      ws.close();
      reject(new Error(`Client open timeout after 10000ms`));
    }, 10000);

    ws.once('open', () => {
      clearTimeout(timer);
      resolve(client);
    });

    ws.once('error', (err) => {
      clearTimeout(timer);
      reject(err);
    });

    ws.on('message', (raw) => {
      try {
        const msg = JSON.parse(raw.toString());
        if (msg.type === 'ball' && Number.isInteger(msg.seq)) {
          client.seqs.push(msg.seq);
          client.arrivals.set(msg.seq, Date.now());
          if (msg.seq > client.lastSeq) client.lastSeq = msg.seq;
        }
      } catch {
        // Ignore malformed frame.
      }
    });
  });
}

function waitUntil(predicate, label, maxMs) {
  return new Promise((resolve, reject) => {
    if (predicate()) {
      resolve();
      return;
    }
    const start = Date.now();
    const timer = setInterval(() => {
      if (predicate()) {
        clearInterval(timer);
        resolve();
      } else if (Date.now() - start > maxMs) {
        clearInterval(timer);
        reject(new Error(`Timed out waiting for: ${label} (${maxMs}ms)`));
      }
    }, 25);
  });
}

function hasGapsOrDuplicates(seqList) {
  let gaps = 0;
  let duplicates = 0;
  const seen = new Set();
  for (let i = 0; i < seqList.length; i += 1) {
    if (seen.has(seqList[i])) duplicates += 1;
    seen.add(seqList[i]);
    if (i > 0 && seqList[i] !== seqList[i - 1] + 1) {
      gaps += 1;
    }
  }
  return { gaps, duplicates };
}

async function main() {
  console.log(
    `Starting live ${clientCount}-client load & reconnect test against ${wsBaseUrl} (timeout=${timeoutMs}ms)...`
  );

  // 1. Fetch current baselineSeq
  const matchRes = await fetch(`${baseUrl}/api/matches`);
  if (!matchRes.ok) {
    throw new Error(`GET /api/matches failed with HTTP ${matchRes.status}`);
  }
  const matchData = await matchRes.json();
  const demo = matchData?.matches?.find((m) => m.id === 'demo');
  if (!demo) {
    throw new Error('Demo match not found in GET /api/matches');
  }
  const baselineSeq = demo.lastSeq ?? demo.scoreboard?.lastSeq ?? 0;
  console.log(`Baseline seq=${baselineSeq}. Opening ${clientCount} WebSocket clients...`);

  // 2. Open all clients simultaneously
  const clients = await Promise.all(Array.from({ length: clientCount }, () => openClient(baselineSeq)));

  try {
    // 3. Wait for at least `targetBalls` live balls on all clients
    const firstPhaseTarget = baselineSeq + targetBalls;
    await waitUntil(
      () => clients.every((c) => c.arrivals.has(firstPhaseTarget)),
      `${clientCount} clients reaching seq=${firstPhaseTarget}`,
      timeoutMs
    );

    // Measure per-ball fan-out spread across all clients
    const spreads = [];
    const observedSeqs = [];
    for (let s = baselineSeq + 1; s <= firstPhaseTarget; s += 1) {
      const times = clients.map((c) => c.arrivals.get(s)).filter((t) => typeof t === 'number');
      if (times.length === clientCount) {
        spreads.push(Math.max(...times) - Math.min(...times));
        observedSeqs.push(s);
      }
    }

    const sortedSpreads = [...spreads].sort((a, b) => a - b);
    const maxSpreadMs = sortedSpreads[sortedSpreads.length - 1] ?? 0;
    const p95SpreadMs = sortedSpreads[Math.floor(sortedSpreads.length * 0.95)] ?? 0;

    // 4. Disconnect `reconnectCount` clients, wait for `offlineBalls`, reconnect, wait for 1 final ball
    const offlineClients = clients.slice(0, reconnectCount);
    const onlineClients = clients.slice(reconnectCount);
    const savedLastSeqs = offlineClients.map((c) => c.lastSeq);
    const savedPrefixes = offlineClients.map((c) => [...c.seqs]);

    await Promise.all(
      offlineClients.map(
        (c) =>
          new Promise((resolve) => {
            c.ws.once('close', resolve);
            c.ws.close();
          })
      )
    );

    const offlineTargetSeq = firstPhaseTarget + offlineBalls;
    console.log(
      `Disconnected ${reconnectCount} clients at seq=${firstPhaseTarget}; waiting for ${offlineBalls} offline balls (seq=${offlineTargetSeq})...`
    );
    await waitUntil(
      () => onlineClients.every((c) => c.arrivals.has(offlineTargetSeq)),
      `online clients reaching seq=${offlineTargetSeq}`,
      timeoutMs
    );

    // Reconnect offline clients with their saved lastSeq
    const reconnectedClients = await Promise.all(savedLastSeqs.map((seq) => openClient(seq)));

    const finalSeq = offlineTargetSeq + 1;
    const allCurrent = [...reconnectedClients, ...onlineClients];
    await waitUntil(
      () => allCurrent.every((c) => c.arrivals.has(finalSeq)),
      `all ${clientCount} clients reaching final seq=${finalSeq}`,
      timeoutMs
    );

    // 5. Verify exact gap-free, duplicate-free seq list on every client
    const expectedSeqs = Array.from(
      { length: finalSeq - baselineSeq },
      (_, idx) => baselineSeq + 1 + idx
    );

    let totalGaps = 0;
    let totalDuplicates = 0;

    for (const c of onlineClients) {
      const { gaps, duplicates } = hasGapsOrDuplicates(c.seqs);
      totalGaps += gaps;
      totalDuplicates += duplicates;
      if (JSON.stringify(c.seqs) !== JSON.stringify(expectedSeqs)) {
        throw new Error(`Online client sequence mismatch (len=${c.seqs.length} expected=${expectedSeqs.length})`);
      }
    }

    for (let i = 0; i < reconnectedClients.length; i += 1) {
      const combined = [...savedPrefixes[i], ...reconnectedClients[i].seqs];
      const { gaps, duplicates } = hasGapsOrDuplicates(combined);
      totalGaps += gaps;
      totalDuplicates += duplicates;
      if (JSON.stringify(combined) !== JSON.stringify(expectedSeqs)) {
        throw new Error(`Reconnected client #${i} sequence mismatch (len=${combined.length} expected=${expectedSeqs.length})`);
      }
    }

    console.log(
      JSON.stringify(
        {
          clients: clientCount,
          ballsObserved: observedSeqs.length,
          p95SpreadMs,
          maxSpreadMs,
          reconnectedClients: reconnectCount,
          gaps: totalGaps,
          duplicates: totalDuplicates,
        },
        null,
        2
      )
    );

    if (maxSpreadMs >= 1000) {
      throw new Error(`Fan-out max spread ${maxSpreadMs}ms exceeded 1000ms threshold`);
    }

    await Promise.all(
      allCurrent.map(
        (c) =>
          new Promise((resolve) => {
            c.ws.once('close', resolve);
            c.ws.close();
          })
      )
    );

    console.log('LIVE 50-CLIENT VERIFICATION PASSED.');
  } catch (err) {
    for (const c of clients) {
      try {
        c.ws.terminate();
      } catch {
        // Ignore.
      }
    }
    throw err;
  }
}

main().catch((err) => {
  console.error(`verify:live50 FAILED: ${err.message}`);
  process.exit(1);
});
