const { login, request } = require("./rehearsal.cjs");
const base = process.env.BASE_URL || "http://127.0.0.1:3000";

async function timedFetch(path, token, body) {
  const t = performance.now();
  const r = await fetch(base + "/" + path, {
    headers: {
      "Content-Type": "application/json",
      Authorization: "Bearer " + token,
    },
    method: body ? "POST" : "GET",
    body: body ? JSON.stringify(body) : undefined,
  });
  const ms = performance.now() - t;
  const node = r.headers.get("x-node") || "unknown";
  const text = await r.text();
  return { ok: r.ok, status: r.status, ms, node, text };
}

async function run() {
  const curatorToken = await login("curator");
  const historianToken = await login("historian");

  // Warm with 100 reads
  for (let i = 0; i < 100; i++) {
    await timedFetch("api/folio/citadel", historianToken);
  }

  const totalOps = Number(process.env.LOAD_OPS || 1000);
  const clients = Number(process.env.LOAD_CLIENTS || 20);
  const opsPerClient = Math.floor(totalOps / clients);
  const readDurations = [];
  const writeDurations = [];
  const nodeCounts = {};
  const acceptedKeys = [];
  let unexpectedErrors = 0;
  let conflicts = 0;
  let timeouts = 0;

  const tStart = performance.now();
  await Promise.all(
    Array.from({ length: clients }, async (_, cIdx) => {
      for (let n = 0; n < opsPerClient; n++) {
        const isDecision = n % 9 === 0; // ~11% decisions (>100 across 1000 ops)
        if (isDecision) {
          const folioId = `load-${cIdx}-${n}-${Date.now() % 100000}`;
          const key = `k-${cIdx}-${n}-${Math.random().toString(36).slice(2, 8)}`;
          try {
            const res = await timedFetch(`api/folio/${folioId}`, curatorToken, {
              action: "open",
              version: 0,
              key,
            });
            nodeCounts[res.node] = (nodeCounts[res.node] || 0) + 1;
            if (res.ok) {
              writeDurations.push(res.ms);
              acceptedKeys.push({ folioId, key });
            } else if (res.status === 409) {
              conflicts++;
            } else {
              unexpectedErrors++;
            }
          } catch {
            timeouts++;
          }
        } else {
          try {
            const res = await timedFetch("api/folio/citadel", historianToken);
            nodeCounts[res.node] = (nodeCounts[res.node] || 0) + 1;
            if (res.ok) readDurations.push(res.ms);
            else unexpectedErrors++;
          } catch {
            timeouts++;
          }
        }
      }
    }),
  );
  const elapsedSec = (performance.now() - tStart) / 1000;

  readDurations.sort((a, b) => a - b);
  writeDurations.sort((a, b) => a - b);
  const pct = (arr, q) =>
    arr.length ? arr[Math.ceil(arr.length * q) - 1] : null;

  const summary = {
    totalOps: clients * opsPerClient,
    reads: readDurations.length,
    decisions: writeDurations.length,
    conflicts,
    unexpectedErrors,
    timeouts,
    throughputRps: Number(((clients * opsPerClient) / elapsedSec).toFixed(2)),
    readP50ms: pct(readDurations, 0.5),
    readP95ms: pct(readDurations, 0.95),
    writeP95ms: pct(writeDurations, 0.95),
    nodeCounts,
  };
  console.log(JSON.stringify(summary, null, 2));
  if (unexpectedErrors > clients * opsPerClient * 0.01) {
    process.exitCode = 1;
  }
}

run();
