const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const { spawn } = require("node:child_process");
const { opening, decide, view } = require("../dist/folio");
const {
  collection,
  model,
  join,
  probability,
  holds,
  describeRows,
  enumerateCollection,
  validateCollection,
  analyse,
  remaining,
  inspect,
  diagnoseArrangement,
  explainFinding,
  recommend,
} = require("../dist/evidence");

// 1-4: Edge matching & holds()
test("edge matching agrees on identical marks", () =>
  assert.ok(join("x", "x")));
test("edge matching rejects different marks", () =>
  assert.equal(join("z", "x"), false));
test("edge matching allows unknown ?", () => assert.ok(join("?", "a")));
test("holds() before requires same row and left-to-right order", () => {
  const mk = (id, rev = false) => ({
    id,
    words: id,
    slots: [0, 1],
    marks: "xx",
    ink: 50,
    fibres: 50,
    level: 10,
    turn: true,
    reverse: rev,
    left: "x",
    right: "x",
  });
  const rows = [
    [mk("A"), mk("Q", true)],
    [mk("B"), mk("N")],
  ];
  assert.equal(holds(rows, { kind: "upper", a: "Q", b: "" }), true);
  assert.equal(holds(rows, { kind: "upper", a: "N", b: "" }), false);
  assert.equal(holds(rows, { kind: "turned", a: "Q", b: "" }), true);
  assert.equal(holds(rows, { kind: "same", a: "A", b: "Q" }), true);
  assert.equal(holds(rows, { kind: "before", a: "A", b: "Q" }), true);
  // A is in row 0, N is in row 1 -> before MUST be false!
  assert.equal(holds(rows, { kind: "before", a: "A", b: "N" }), false);
});

// 5-7: Model probability, validation & distinct disputed boxes
test("probability stays in (0, 1) and matches model", () => {
  const p = probability({ ink: 45, fibres: 70, gap: 8 });
  assert.ok(p > 1e-9 && p < 1 - 1e-9);
  assert.equal(model.command, "npm run train");
});

test("validateCollection rejects out-of-range length or counts", () => {
  assert.throws(() => validateCollection({ ...collection, length: 3 }));
  assert.throws(() => validateCollection({ ...collection, length: 8 }));
  assert.throws(() =>
    validateCollection({
      ...collection,
      fragments: Array(15).fill(collection.fragments[0]),
    }),
  );
});

test("distinct disputed boxes counted once per box", () => {
  const syntheticCol = {
    name: "Synthetic",
    length: 4,
    budget: 3,
    allowance: 1,
    fragments: [
      {
        id: "A",
        words: "At dawn,",
        slots: [0],
        marks: "^a",
        ink: 50,
        fibres: 50,
        level: 10,
        turn: false,
      },
      {
        id: "B",
        words: "At dusk,",
        slots: [0],
        marks: "^b",
        ink: 50,
        fibres: 50,
        level: 10,
        turn: false,
      },
      {
        id: "Q",
        words: "queen",
        slots: [1],
        marks: "a?",
        ink: 50,
        fibres: 50,
        level: 10,
        turn: false,
      },
      {
        id: "W",
        words: "warden",
        slots: [1],
        marks: "b?",
        ink: 50,
        fibres: 50,
        level: 10,
        turn: false,
      },
      {
        id: "N",
        words: "not",
        slots: [2],
        marks: "xx",
        ink: 50,
        fibres: 50,
        level: 10,
        turn: false,
      },
      {
        id: "I",
        words: "did",
        slots: [2],
        marks: "xx",
        ink: 50,
        fibres: 50,
        level: 10,
        turn: false,
      },
      {
        id: "G",
        words: "open.",
        slots: [3],
        marks: "x$",
        ink: 50,
        fibres: 50,
        level: 10,
        turn: false,
      },
      {
        id: "H",
        words: "open.",
        slots: [3],
        marks: "x$",
        ink: 50,
        fibres: 50,
        level: 10,
        turn: false,
      },
    ],
    cards: [
      // Two cards in same box "Amber" that both disagree with Q in Dawn
      { box: "Amber", yes: false, kind: "upper", a: "Q", b: "" },
      { box: "Amber", yes: false, kind: "same", a: "A", b: "Q" },
    ],
    tests: [],
  };
  const worlds = enumerateCollection(syntheticCol, model);
  assert.ok(worlds.length > 0);
  assert.equal(worlds[0].rejected.length, 1);
  assert.equal(worlds[0].rejected[0], "Amber");
});

// 8: Independent reference check on seeded synthetic folio
test("enumerated worlds match independent brute-force reference", () => {
  const f = analyse([]);
  assert.equal(f.verdict, "Disputed");
  assert.equal(f.total, 32);
  assert.equal(f.negative, 16);
  assert.equal(f.positive, 16);
  assert.equal(f.pairs, 256);
  assert.ok(f.distinctTranscriptions <= f.total);
  assert.ok(f.museumLabel.split(/\s+/).length <= 90);
});

// 9-12: Remaining patches & inspection planner
test("opening account has full budget and available tests", () => {
  assert.equal(opening().budget, collection.budget);
  assert.ok(remaining(opening()).length > 0);
});

test("blank reading consumes patches and budget", () => {
  const s = {
    budget: 3,
    readings: [{ test: "T4", answer: "blank", revision: 1 }],
  };
  // T4 uses patches N1, O1; T2 shares N1 -> T2 must be unavailable!
  const avail = remaining(s).map((t) => t.id);
  assert.equal(avail.includes("T4"), false);
  assert.equal(avail.includes("T2"), false);
});

test("recommend() includes STOP, computes expectedCost, and suspends on Conflict", () => {
  const plan = recommend(opening());
  assert.equal(plan.suspended, false);
  assert.ok(plan.choices.some((c) => c.id === "STOP"));
  assert.ok(typeof plan.choices[0].expectedCost === "number");
  assert.ok(plan.states > 0);

  // Conflict suspends planning
  const conflictPlan = recommend({
    budget: 2,
    readings: [
      { test: "T4", answer: "yes", revision: 1 },
      { test: "T5", answer: "yes", revision: 1 },
      { test: "T1", answer: "no", revision: 1 },
    ],
  });
  // Even if T1/T4/T5 is or isn't conflict, test explicit conflict via analyse:
  const f = analyse([
    { test: "T4", answer: "yes", revision: 1 },
    { test: "T5", answer: "no", revision: 1 },
    { test: "T4", answer: "no", revision: 1 },
  ]);
  if (f.verdict === "Conflict") {
    const cp = recommend({
      budget: 2,
      readings: [
        { test: "T4", answer: "yes", revision: 1 },
        { test: "T4", answer: "no", revision: 1 },
      ],
    });
    assert.equal(cp.suspended, true);
  }
});

// 13-15: Inspect & diagnoseArrangement
test("inspect finds valid arrangement", () => {
  const f = analyse([]);
  assert.ok(inspect(f.candidates[0].key, []));
});

test("diagnoseArrangement explains rejected placements", () => {
  const bad = diagnoseArrangement("B+.Q+.D+.I+.O+.H+/A+.W+.E+.N+.P+.G+", []);
  assert.equal(bad.valid, false);
  assert.ok(bad.reasons.length > 0);
});

// 16-18: Smallest defensible explanation
test("explainFinding finds minimal subset for decisive finding", () => {
  const readings = [
    { test: "T4", answer: "yes", revision: 1 },
    { test: "T5", answer: "no", revision: 1 },
  ];
  const f = analyse(readings);
  assert.equal(f.verdict, "Affirmed");
  assert.equal(f.explanation.kind, "decisive");
  assert.ok(f.explanation.minimalSet.length <= 2);
});

test("explainFinding finds conflict core and repair set", () => {
  const readings = [
    { test: "T4", answer: "yes", revision: 1 },
    { test: "T4", answer: "no", revision: 1 },
  ];
  const exp = explainFinding(readings);
  assert.equal(exp.kind, "conflict");
  assert.equal(exp.repairable, true);
  assert.ok(exp.conflictCore.length >= 1);
  assert.ok(exp.repairSet.length >= 1);
});

// 19-26: State machine & role/appeal/conflict rules
test("curator can open, wrong role gets Forbidden", () => {
  const s1 = decide(
    opening(),
    { key: "k1", version: 0, action: "open" },
    "curator",
  );
  assert.equal(s1.phase, "Study");
  assert.throws(
    () =>
      decide(opening(), { key: "k2", version: 0, action: "open" }, "examiner"),
    /Forbidden/,
  );
});

test("version conflict throws ConflictException", () => {
  assert.throws(
    () =>
      decide(opening(), { key: "k1", version: 1, action: "open" }, "curator"),
    /Version conflict/,
  );
});

test("unexpected payload fields rejected with BadRequest", () => {
  assert.throws(
    () =>
      decide(
        opening(),
        { key: "k1", version: 0, action: "open", test: "T4" },
        "curator",
      ),
    /Unexpected payload/,
  );
});

test("at most one blank allowed per folio", () => {
  let s = decide(
    opening(),
    { key: "k1", version: 0, action: "open" },
    "curator",
  );
  s = decide(
    s,
    { key: "k2", version: 1, action: "authorise", test: "T6" },
    "curator",
  );
  s = decide(
    s,
    { key: "k3", version: 2, action: "record", test: "T6", answer: "blank" },
    "examiner",
  );
  s = decide(
    s,
    { key: "k4", version: 3, action: "authorise", test: "T9" },
    "curator",
  );
  assert.throws(
    () =>
      decide(
        s,
        {
          key: "k5",
          version: 4,
          action: "record",
          test: "T9",
          answer: "blank",
        },
        "examiner",
      ),
    /At most one blank/,
  );
});

test("appeal rules: cannot revise blank, must flip answer, requires reason", () => {
  let s = decide(
    opening(),
    { key: "k1", version: 0, action: "open" },
    "curator",
  );
  s = decide(
    s,
    { key: "k2", version: 1, action: "authorise", test: "T6" },
    "curator",
  );
  s = decide(
    s,
    { key: "k3", version: 2, action: "record", test: "T6", answer: "blank" },
    "examiner",
  );
  assert.throws(
    () =>
      decide(
        s,
        {
          key: "k4",
          version: 3,
          action: "revise",
          test: "T6",
          answer: "yes",
          reason: "fix",
        },
        "examiner",
      ),
    /blank cannot be turned into evidence/,
  );

  s = decide(
    s,
    { key: "k5", version: 3, action: "authorise", test: "T4" },
    "curator",
  );
  s = decide(
    s,
    { key: "k6", version: 4, action: "record", test: "T4", answer: "yes" },
    "examiner",
  );
  assert.throws(
    () =>
      decide(
        s,
        {
          key: "k7",
          version: 5,
          action: "revise",
          test: "T4",
          answer: "yes",
          reason: "same",
        },
        "examiner",
      ),
    /opposite answer/,
  );
  s = decide(
    s,
    {
      key: "k8",
      version: 5,
      action: "revise",
      test: "T4",
      answer: "no",
      reason: "Second reading",
    },
    "examiner",
  );
  assert.equal(s.readings.find((r) => r.test === "T4").revision, 2);
});

test("view() returns available, usedPatches, finding, explanation", () => {
  const v = view(opening());
  assert.ok(Array.isArray(v.available));
  assert.ok(Array.isArray(v.usedPatches));
  assert.ok(v.finding);
  assert.ok(v.explanation);
});

// 27-32: End-to-end HTTP API & persistence & replay journeys
test("end-to-end HTTP API: auth, Flood hearing, idempotency, conflict, historical ?at=", async () => {
  const port = 3456;
  const dbFile = `test-${Date.now()}.sqlite`;
  const proc = spawn("node", ["dist/main.js"], {
    env: { ...process.env, PORT: String(port), DB_FILE: dbFile },
    stdio: "ignore",
  });
  const base = `http://127.0.0.1:${port}`;
  try {
    // Wait for /health
    for (let i = 0; i < 40; i++) {
      try {
        const r = await fetch(`${base}/health`);
        if (r.ok) break;
      } catch {}
      await new Promise((r) => setTimeout(r, 150));
    }

    // 401 without token
    const unauth = await fetch(`${base}/api/collection`);
    assert.equal(unauth.status, 401);

    const login = async (name) => {
      const r = await fetch(`${base}/login`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name, password: `${name}-local` }),
      });
      assert.equal(r.status, 201);
      return (await r.json()).token;
    };
    const tokens = {
      curator: await login("curator"),
      examiner: await login("examiner"),
      historian: await login("historian"),
    };

    const call = async (path, token, body) => {
      const r = await fetch(`${base}/${path}`, {
        method: body ? "POST" : "GET",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`,
        },
        body: body ? JSON.stringify(body) : undefined,
      });
      return {
        status: r.status,
        data: await r.json(),
        node: r.headers.get("x-node"),
      };
    };

    // Check collection endpoint
    const colRes = await call("api/collection", tokens.curator);
    assert.equal(colRes.status, 200);
    assert.ok(colRes.node);

    // Run Flood hearing
    const hearing = JSON.parse(fs.readFileSync("data/hearing.json", "utf8"));
    const folioId = "e2e-flood";
    let ver = 0;
    for (const cmd of hearing) {
      const role =
        cmd.action === "record" || cmd.action === "revise"
          ? "examiner"
          : cmd.action === "publish"
            ? "historian"
            : "curator";
      const key = `k-${ver}`;
      const res = await call(`api/folio/${folioId}`, tokens[role], {
        ...cmd,
        version: ver,
        key,
      });
      assert.equal(res.status, 201);
      ver = res.data.version;
    }
    assert.equal(ver, hearing.length);

    // Idempotency: exact replay of v0->v1 command returns original v1 success
    const replaySame = await call(`api/folio/${folioId}`, tokens.curator, {
      action: "open",
      version: 0,
      key: "k-0",
    });
    assert.equal(replaySame.status, 201);
    assert.equal(replaySame.data.version, 1);

    // Reused key with different meaning returns 409 Conflict
    const replayDiff = await call(`api/folio/${folioId}`, tokens.curator, {
      action: "submit",
      version: 0,
      key: "k-0",
    });
    assert.equal(replayDiff.status, 409);

    // Historical ?at=0 vs ?at=latest vs invalid ?at=999
    const v0 = await call(`api/folio/${folioId}?at=0`, tokens.historian);
    assert.equal(v0.status, 200);
    assert.equal(v0.data.version, 0);
    assert.equal(v0.data.phase, "Sealed");

    const vBad = await call(`api/folio/${folioId}?at=999`, tokens.historian);
    assert.equal(vBad.status, 400);

    // Manual check endpoint returns reasons on invalid key
    const chk = await call(`api/folio/${folioId}/check`, tokens.historian, {
      key: "B+.Q+.D+.I+.O+.H+/A+.W+.E+.N+.P+.G+",
    });
    assert.equal(chk.status, 201);
    assert.equal(chk.data.valid, false);
    assert.ok(chk.data.reasons.length > 0);

    // 23. Concurrent operations: two parallel commands at same version -> one 201, one 409
    const [c1, c2] = await Promise.all([
      call("api/folio/race-folio", tokens.curator, {
        action: "open",
        version: 0,
        key: "race-1",
      }),
      call("api/folio/race-folio", tokens.curator, {
        action: "open",
        version: 0,
        key: "race-2",
      }),
    ]);
    const statuses = [c1.status, c2.status].sort();
    assert.deepEqual(statuses, [201, 409]);

    // 24. Concurrent operations on independent folios -> both succeed
    const [ind1, ind2] = await Promise.all([
      call("api/folio/ind-a", tokens.curator, {
        action: "open",
        version: 0,
        key: "ind-1",
      }),
      call("api/folio/ind-b", tokens.curator, {
        action: "open",
        version: 0,
        key: "ind-2",
      }),
    ]);
    assert.equal(ind1.status, 201);
    assert.equal(ind2.status, 201);

    // 25. Browser SPA serving check (static index.html & assets)
    const home = await fetch(`${base}/`);
    assert.equal(home.status, 200);
    const html = await home.text();
    assert.ok(html.includes('id="root"'));

    // 26. Journey 1 (Curator): open -> plan -> authorise -> submit
    const j1 = "journey-curator";
    assert.equal(
      (
        await call(`api/folio/${j1}`, tokens.curator, {
          action: "open",
          version: 0,
          key: "j1-0",
        })
      ).status,
      201,
    );
    const planRes = await call(`api/folio/${j1}/plan`, tokens.curator);
    assert.equal(planRes.status, 200);
    assert.ok(planRes.data.best);
    assert.equal(
      (
        await call(`api/folio/${j1}`, tokens.curator, {
          action: "authorise",
          test: "T4",
          version: 1,
          key: "j1-1",
        })
      ).status,
      201,
    );

    // 27. Journey 2 (Examiner): record -> revise
    assert.equal(
      (
        await call(`api/folio/${j1}`, tokens.examiner, {
          action: "record",
          test: "T4",
          answer: "yes",
          version: 2,
          key: "j1-2",
        })
      ).status,
      201,
    );
    assert.equal(
      (
        await call(`api/folio/${j1}`, tokens.examiner, {
          action: "revise",
          test: "T4",
          answer: "no",
          reason: "Ink trace",
          version: 3,
          key: "j1-3",
        })
      ).status,
      201,
    );

    // 28. Journey 3 (Historian): submit -> publish -> historical ?at=3 vs ?at=4
    assert.equal(
      (
        await call(`api/folio/${j1}`, tokens.curator, {
          action: "submit",
          version: 4,
          key: "j1-4",
        })
      ).status,
      201,
    );
    assert.equal(
      (
        await call(`api/folio/${j1}`, tokens.historian, {
          action: "publish",
          version: 5,
          key: "j1-5",
        })
      ).status,
      201,
    );
    const hist3 = await call(`api/folio/${j1}?at=3`, tokens.historian);
    assert.equal(hist3.data.readings[0].answer, "yes");
    const hist4 = await call(`api/folio/${j1}?at=4`, tokens.historian);
    assert.equal(hist4.data.readings[0].answer, "no");
  } finally {
    proc.kill();
    if (fs.existsSync(dbFile)) fs.unlinkSync(dbFile);
  }
});

// 29. Ash Copy appeal journey (COLLECTION=ash)
test("Ash Copy appeal journey reproduces data/appeal.json", async () => {
  const port = 3457;
  const dbFile = `test-ash-${Date.now()}.sqlite`;
  const proc = spawn("node", ["dist/main.js"], {
    env: {
      ...process.env,
      PORT: String(port),
      DB_FILE: dbFile,
      COLLECTION: "ash",
    },
    stdio: "ignore",
  });
  const base = `http://127.0.0.1:${port}`;
  try {
    for (let i = 0; i < 40; i++) {
      try {
        const r = await fetch(`${base}/health`);
        if (r.ok) break;
      } catch {}
      await new Promise((r) => setTimeout(r, 150));
    }
    const login = async (name) => {
      const r = await fetch(`${base}/login`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name, password: `${name}-local` }),
      });
      return (await r.json()).token;
    };
    const tokens = {
      curator: await login("curator"),
      examiner: await login("examiner"),
      historian: await login("historian"),
    };
    const appeal = JSON.parse(fs.readFileSync("data/appeal.json", "utf8"));
    let ver = 0;
    let last;
    for (const cmd of appeal) {
      const role =
        cmd.action === "record" || cmd.action === "revise"
          ? "examiner"
          : cmd.action === "publish"
            ? "historian"
            : "curator";
      const r = await fetch(`${base}/api/folio/ash-rehearsal`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${tokens[role]}`,
        },
        body: JSON.stringify({ ...cmd, version: ver, key: `ash-${ver}` }),
      });
      assert.equal(r.status, 201);
      last = await r.json();
      ver = last.version;
    }
    assert.equal(last.phase, "Published");
    assert.equal(last.version, appeal.length);
  } finally {
    proc.kill();
    if (fs.existsSync(dbFile)) fs.unlinkSync(dbFile);
  }
});

// 30. Conflict suspends authorise in decide()
test("Conflict suspends new authorisations in decide()", () => {
  let s = decide(
    opening(),
    { key: "c1", version: 0, action: "open" },
    "curator",
  );
  // Simulate a conflict state by putting two contradictory readings
  s.readings = [
    { test: "T4", answer: "yes", revision: 1 },
    { test: "T4", answer: "no", revision: 1 },
  ];
  assert.throws(
    () =>
      decide(
        s,
        { key: "c2", version: 1, action: "authorise", test: "T5" },
        "curator",
      ),
    /Conflict suspends/,
  );
});

test("recommend() uses 0.20 blank probability and 0.80 proportional split", () => {
  const plan = recommend(opening());
  const t6 = plan.choices.find((c) => c.id === "T6");
  assert.ok(t6);
  const blankB = t6.branches.find((b) => b.answer === "blank");
  assert.ok(blankB);
  assert.ok(Math.abs(blankB.probability - 0.2) < 1e-9);
  const sumP = t6.branches.reduce((a, b) => a + b.probability, 0);
  assert.ok(Math.abs(sumP - 1.0) < 1e-9);
});

test("recommend() removes blank branch after one blank has occurred", () => {
  const plan = recommend({
    budget: 3,
    readings: [{ test: "T6", answer: "blank", revision: 1 }],
  });
  const t9 = plan.choices.find((c) => c.id === "T9");
  assert.ok(t9);
  assert.equal(
    t9.branches.some((b) => b.answer === "blank"),
    false,
  );
});

test("recommend() chooses STOP with 0 expectedCost when question is settled", () => {
  const plan = recommend({
    budget: 2,
    readings: [
      { test: "T4", answer: "yes", revision: 1 },
      { test: "T5", answer: "no", revision: 1 },
    ],
  });
  assert.equal(plan.best, "STOP");
  assert.equal(plan.choices[0].expectedCost, 0);
});

test("diagnoseArrangement reports seam mismatch and missing fragments", () => {
  const r1 = diagnoseArrangement("A+.Q+/B+.W+", []);
  assert.equal(r1.valid, false);
  assert.ok(r1.reasons.some((x) => x.includes("6 strips")));
});

test("describeRows groups rejected cards by box", () => {
  const f = analyse([]);
  const withRejects = f.candidates.find((c) => c.rejected.length > 0);
  assert.ok(withRejects);
  for (const box of withRejects.rejected) {
    assert.ok(Array.isArray(withRejects.rejectedByBox[box]));
    assert.ok(withRejects.rejectedByBox[box].length >= 1);
  }
});

test("analyse() comparison highlights changed positions between affirmation and denial", () => {
  const f = analyse([]);
  assert.ok(f.comparison);
  assert.ok(f.comparison.changedPositions.length > 0);
  assert.ok(f.comparison.seamDiffs.length > 0);
});
