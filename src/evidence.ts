import { readFileSync } from "node:fs";

export type Strip = {
  id: string;
  words: string;
  slots: number[];
  marks: string;
  ink: number;
  fibres: number;
  level: number;
  turn: boolean;
};

export type Fact = { kind: string; a: string; b: string };
export type Probe = Fact & { id: string; cost: number; patches: string[] };
export type Card = Fact & { box: string; yes: boolean };
export type Collection = {
  name: string;
  length: number;
  budget: number;
  allowance: number;
  fragments: Strip[];
  cards: Card[];
  tests: Probe[];
};

export type Reading = { test: string; answer: string; revision: number };
export type Position = { budget: number; readings: Reading[] };

export type ModelRecord = {
  version: string;
  kind?: string;
  features?: string[];
  scales?: number[];
  w: number[];
  brier?: number;
  trainingRows?: number;
  seed?: number;
  command?: string;
};

export function validateCollection(c: Collection): void {
  if (!Number.isInteger(c.length) || c.length < 4 || c.length > 7) {
    throw new Error(`Invalid row length ${c.length}: expected 4..7`);
  }
  if (!Array.isArray(c.fragments) || c.fragments.length > 14) {
    throw new Error(`Invalid fragments count: expected <= 14`);
  }
  if (!Array.isArray(c.cards) || c.cards.length > 12) {
    throw new Error(`Invalid cards count: expected <= 12`);
  }
  if (!Array.isArray(c.tests) || c.tests.length > 10) {
    throw new Error(`Invalid tests count: expected <= 10`);
  }
}

const load = (name: string) =>
  JSON.parse(readFileSync("data/" + name + ".json", "utf8"));

export const collection: Collection = load(
  process.env.COLLECTION === "ash" ? "ash" : "flood",
);
validateCollection(collection);

export const model: ModelRecord = load("model");

export function clampProbability(p: number): number {
  return Math.min(1 - 1e-9, Math.max(1e-9, p));
}

export function probabilityWithModel(
  s: { ink: number; fibres: number; gap: number },
  m: ModelRecord = model,
): number {
  if (m.kind === "constant") {
    return clampProbability(m.w[0]);
  }
  const ink = s.ink / 100;
  const fibres = s.fibres / 100;
  const gap = s.gap / 25;
  const x =
    m.kind === "poly-logit"
      ? [1, ink, fibres, gap, ink * fibres, gap * gap]
      : [1, ink, fibres, gap];
  const z = x.reduce((n, val, i) => n + val * (m.w[i] ?? 0), 0);
  return clampProbability(1 / (1 + Math.exp(-z)));
}

export function probability(s: { ink: number; fibres: number; gap: number }) {
  return probabilityWithModel(s, model);
}

export type Tile = Strip & { reverse: boolean; left: string; right: string };
export type Rows = Tile[][];

export function holds(rows: Rows, rule: Fact) {
  const a = rows.findIndex((row) => row.some((t) => t.id === rule.a));
  const b = rows.findIndex((row) => row.some((t) => t.id === rule.b));
  if (a === -1) return false;
  switch (rule.kind) {
    case "upper":
      return a === 0;
    case "same":
      return b !== -1 && a === b;
    case "turned":
      return rows[a].some((t) => t.id === rule.a && t.reverse);
    case "before":
      return (
        b !== -1 &&
        a === b &&
        rows[a].findIndex((t) => t.id === rule.a) <
          rows[b].findIndex((t) => t.id === rule.b)
      );
    default:
      return false;
  }
}

export const join = (left: string, right: string) =>
  left === "?" || right === "?" || left === right;

function edge(a: Tile, b: Tile, m: ModelRecord = model) {
  const x = {
    ink: 100 - Math.abs(a.ink - b.ink),
    fibres: 100 - Math.abs(a.fibres - b.fibres),
    gap: Math.abs(a.level - b.level),
  };
  return { from: a.id, to: b.id, ...x, p: probabilityWithModel(x, m) };
}

function asciiCmp(a: string, b: string) {
  return a < b ? -1 : a > b ? 1 : 0;
}

export function describeRows(
  rows: Rows,
  col: Collection = collection,
  m: ModelRecord = model,
) {
  const rejectedCards = col.cards.filter((c) => holds(rows, c) !== c.yes);
  const rejectedByBox: Record<string, Card[]> = {};
  for (const c of rejectedCards) {
    if (!rejectedByBox[c.box]) rejectedByBox[c.box] = [];
    rejectedByBox[c.box].push(c);
  }
  const rejected = Object.keys(rejectedByBox).sort(asciiCmp);
  const seams = rows.flatMap((row) =>
    row.slice(1).map((b, i) => edge(row[i], b, m)),
  );
  const names = rows.map((row) =>
    row.map((t) => t.id + (t.reverse ? "-" : "+")),
  );
  const key = names.map((row) => row.join(".")).join("/");
  const score = seams.reduce((n, e) => n + Math.log(clampProbability(e.p)), 0);
  const denied = holds(rows, { kind: "same", a: "Q", b: "N" });
  return {
    key,
    names,
    denied,
    rejected,
    rejectedByBox,
    score,
    seams,
    lines: rows.map((r) => r.map((t) => t.words).join(" ")),
    answers: Object.fromEntries(
      col.tests.map((t) => [t.id, holds(rows, t) ? "yes" : "no"]),
    ),
  };
}

export type World = ReturnType<typeof describeRows> & { idx: number };

export function enumerateCollection(
  col: Collection = collection,
  m: ModelRecord = model,
): World[] {
  validateCollection(col);
  const out: Omit<World, "idx">[] = [];
  const size = col.length;
  const used = new Set<string>();
  const rows: Rows = [[], []];
  function visit(n: number) {
    if (n === 2 * size) {
      const w = describeRows(rows, col, m);
      if (w.rejected.length <= col.allowance) out.push(w);
      return;
    }
    const colIdx = n % size;
    const r = Math.floor(n / size);
    const line = rows[r];
    for (const s of col.fragments) {
      if (
        used.has(s.id) ||
        !s.slots.includes(colIdx) ||
        (colIdx === 0 && s.id !== (r === 0 ? "A" : "B"))
      )
        continue;
      for (const reverse of s.turn ? [false, true] : [false]) {
        const left = s.marks[reverse ? 1 : 0];
        const right = s.marks[reverse ? 0 : 1];
        if (colIdx && !join(line[colIdx - 1].right, left)) continue;
        if ((!colIdx && left !== "^") || (colIdx === size - 1 && right !== "$"))
          continue;
        line.push({ ...s, reverse, left, right });
        used.add(s.id);
        visit(n + 1);
        used.delete(s.id);
        line.pop();
      }
    }
  }
  visit(0);
  out.sort((a, b) => b.score - a.score || asciiCmp(a.key, b.key));
  return out.map((w, idx) => ({ ...w, idx }));
}

const worlds = enumerateCollection(collection, model);

function filterWorlds(pool: World[], readings: Reading[]) {
  return pool.filter((w) =>
    readings.every(
      (r) => r.answer === "blank" || w.answers[r.test] === r.answer,
    ),
  );
}

function survivors(readings: Reading[]) {
  return filterWorlds(worlds, readings);
}

export function inspect(key: string, readings: Reading[]) {
  return survivors(readings).find((w) => w.key === key) ?? null;
}

export function diagnoseArrangement(
  key: string,
  readings: Reading[],
  col: Collection = collection,
) {
  const parts = key.trim().split("/");
  if (parts.length !== 2) {
    return {
      valid: false,
      reasons: ["Arrangement must have Dawn and Dusk separated by '/'."],
    };
  }
  const rowTokens = parts.map((p) => p.split(".").filter(Boolean));
  const reasons: string[] = [];
  if (
    rowTokens[0].length !== col.length ||
    rowTokens[1].length !== col.length
  ) {
    reasons.push(`Each row must contain exactly ${col.length} strips.`);
  }
  const fragMap = new Map(col.fragments.map((f) => [f.id, f]));
  const seen = new Set<string>();
  const rows: Rows = [[], []];
  for (let r = 0; r < 2; r++) {
    for (let c = 0; c < rowTokens[r].length; c++) {
      const tok = rowTokens[r][c];
      const m = /^([A-Za-z0-9]+)([+-])$/.exec(tok);
      if (!m) {
        reasons.push(
          `Malformed token '${tok}' in row ${r === 0 ? "Dawn" : "Dusk"}.`,
        );
        continue;
      }
      const [, id, dir] = m;
      const frag = fragMap.get(id);
      if (!frag) {
        reasons.push(`Unknown fragment '${id}'.`);
        continue;
      }
      if (seen.has(id)) {
        reasons.push(`Fragment '${id}' appears more than once.`);
      }
      seen.add(id);
      const reverse = dir === "-";
      if (reverse && !frag.turn) {
        reasons.push(`Fragment '${id}' cannot be reversed.`);
      }
      if (!frag.slots.includes(c)) {
        reasons.push(`Fragment '${id}' is not permitted at column ${c}.`);
      }
      if (c === 0 && id !== (r === 0 ? "A" : "B")) {
        reasons.push(
          `Column 0 of ${r === 0 ? "Dawn" : "Dusk"} must hold '${r === 0 ? "A" : "B"}'.`,
        );
      }
      const left = frag.marks[reverse ? 1 : 0];
      const right = frag.marks[reverse ? 0 : 1];
      if (c === 0 && left !== "^") {
        reasons.push(`Left exterior edge of '${id}' must carry '^'.`);
      }
      if (c === col.length - 1 && right !== "$") {
        reasons.push(`Right exterior edge of '${id}' must carry '$'.`);
      }
      if (c > 0 && c < col.length - 1 && (left === "^" || right === "$")) {
        reasons.push(
          `Exterior marker on '${id}' is illegal at an internal seam.`,
        );
      }
      if (c > 0 && rows[r][c - 1]) {
        const prev = rows[r][c - 1];
        if (!join(prev.right, left)) {
          reasons.push(
            `Seam mismatch between ${prev.id} (${prev.right}) and ${id} (${left}).`,
          );
        }
      }
      rows[r].push({ ...frag, reverse, left, right });
    }
  }
  if (seen.size !== col.fragments.length) {
    const missing = col.fragments
      .map((f) => f.id)
      .filter((id) => !seen.has(id));
    if (missing.length) {
      reasons.push(`Missing fragments: ${missing.join(", ")}.`);
    }
  }
  if (reasons.length) {
    return { valid: false, reasons };
  }
  const desc = describeRows(rows, col, model);
  if (desc.rejected.length > col.allowance) {
    reasons.push(
      `Disputes ${desc.rejected.length} boxes (${desc.rejected.join(", ")}), exceeding allowance ${col.allowance}.`,
    );
  }
  for (const r of readings) {
    if (r.answer !== "blank" && desc.answers[r.test] !== r.answer) {
      reasons.push(
        `Contradicts inspection ${r.test} (recorded ${r.answer}, arrangement gives ${desc.answers[r.test]}).`,
      );
    }
  }
  return {
    valid: reasons.length === 0,
    reasons,
    arrangement: reasons.length === 0 ? desc : null,
  };
}

function counts(pool: World[]) {
  const negative = pool.filter((w) => w.denied).length;
  const positive = pool.length - negative;
  return {
    negative,
    positive,
    pairs: negative * positive,
  };
}

function combinationsOfSize<T>(arr: T[], k: number): T[][] {
  const res: T[][] = [];
  function bt(start: number, cur: T[]) {
    if (cur.length === k) {
      res.push([...cur]);
      return;
    }
    for (let i = start; i <= arr.length - (k - cur.length); i++) {
      cur.push(arr[i]);
      bt(i + 1, cur);
      cur.pop();
    }
  }
  bt(0, []);
  return res;
}

function verdictOf(pool: World[]) {
  const { negative, positive } = counts(pool);
  return !pool.length
    ? "Conflict"
    : !negative
      ? "Affirmed"
      : !positive
        ? "Denied"
        : "Disputed";
}

export function explainFinding(
  readings: Reading[],
  allWorlds: World[] = worlds,
) {
  const pool = filterWorlds(allWorlds, readings);
  const verdict = verdictOf(pool);
  const nonblank = [...readings]
    .filter((r) => r.answer !== "blank")
    .sort((a, b) => asciiCmp(a.test, b.test));

  if (verdict === "Affirmed" || verdict === "Denied") {
    for (let k = 0; k <= nonblank.length; k++) {
      for (const sub of combinationsOfSize(nonblank, k)) {
        const subPool = filterWorlds(allWorlds, sub);
        if (verdictOf(subPool) === verdict) {
          return {
            kind: "decisive" as const,
            verdict,
            minimalSet: sub.map((r) => r.test),
            note:
              k === 0
                ? "Fixed physical rules and legacy cards alone establish this finding."
                : `Smallest nonblank reading subset establishing ${verdict}: ${sub.map((r) => r.test).join(", ")}.`,
          };
        }
      }
    }
  }

  if (verdict === "Conflict") {
    let conflictCore: string[] = [];
    for (let k = 0; k <= nonblank.length; k++) {
      let found = false;
      for (const sub of combinationsOfSize(nonblank, k)) {
        if (filterWorlds(allWorlds, sub).length === 0) {
          conflictCore = sub.map((r) => r.test);
          found = true;
          break;
        }
      }
      if (found) break;
    }

    let repairSet: string[] | null = null;
    if (allWorlds.length > 0) {
      for (let k = 1; k <= nonblank.length; k++) {
        let found = false;
        for (const rem of combinationsOfSize(nonblank, k)) {
          const remIds = new Set(rem.map((r) => r.test));
          const kept = nonblank.filter((r) => !remIds.has(r.test));
          if (filterWorlds(allWorlds, kept).length > 0) {
            repairSet = rem.map((r) => r.test);
            found = true;
            break;
          }
        }
        if (found) break;
      }
    }

    return {
      kind: "conflict" as const,
      verdict,
      conflictCore,
      repairSet,
      repairable: repairSet !== null,
      note:
        repairSet === null
          ? "Opening evidence alone is inconsistent; no withdrawal of modern readings can repair it."
          : `Conflict core (${conflictCore.join(", ") || "opening"}) is already inconsistent; withdrawing (${repairSet.join(", ")}) restores admissibility.`,
    };
  }

  return {
    kind: "disputed" as const,
    verdict,
    minimalSet: [] as string[],
    note: "Both affirmation and denial arrangements survive.",
  };
}

function buildMuseumLabel(
  verdict: string,
  pool: World[],
  readings: Reading[],
  col: Collection,
): string {
  const nonblank = readings
    .filter((r) => r.answer !== "blank")
    .map((r) => `${r.test}=${r.answer}`)
    .join(", ");
  const evText = nonblank ? `Modern readings (${nonblank})` : "Opening rules";
  if (verdict === "Affirmed") {
    return `${col.name}: Surviving witnesses affirm that the depositions separate Queen Saira from the negation (${pool[0]?.lines.join(" / ") ?? ""}). ${evText} exclude every denial. This inscription records what the surviving documents state, not an independent historical verdict on the queen's conduct.`;
  }
  if (verdict === "Denied") {
    return `${col.name}: Surviving witnesses place the negation with Queen Saira (${pool[0]?.lines.join(" / ") ?? ""}). ${evText} exclude every affirmation. This label reports what the surviving manuscripts state, not a separate historical verdict on the queen's conduct.`;
  }
  if (verdict === "Conflict") {
    return `${col.name}: Recorded evidence (${evText}) leaves no admissible arrangement. Publication is withheld pending review of the conflicting readings. No historical verdict on the queen's conduct is implied.`;
  }
  const aff = pool.find((w) => !w.denied);
  const den = pool.find((w) => w.denied);
  return `${col.name}: Manuscript evidence remains disputed. Both an affirmation (${aff?.lines[0] ?? ""}) and a denial (${den?.lines[0] ?? ""}) survive under ${evText}. The archive records competing readings rather than a historical verdict on the queen's conduct.`;
}

export function analyse(
  readings: Reading[],
  col: Collection = collection,
  allWorlds: World[] = worlds,
) {
  const pool = filterWorlds(allWorlds, readings);
  const { negative, positive, pairs } = counts(pool);
  const verdict = verdictOf(pool);
  const distinctTranscriptions = new Set(pool.map((w) => w.lines.join("\n")))
    .size;
  const sample = pool.slice(0, 12);
  const weights = pool.map((w) => Math.exp(w.score - (pool[0]?.score || 0)));
  const mass = weights.reduce((a, b) => a + b, 0);

  const firstAffirmation = pool.find((w) => !w.denied) ?? null;
  const firstDenial = pool.find((w) => w.denied) ?? null;
  let comparison = null;
  if (firstAffirmation && firstDenial) {
    const changedPositions: {
      row: string;
      col: number;
      affirmation: string;
      denial: string;
    }[] = [];
    for (let r = 0; r < 2; r++) {
      for (let c = 0; c < firstAffirmation.names[r].length; c++) {
        if (firstAffirmation.names[r][c] !== firstDenial.names[r][c]) {
          changedPositions.push({
            row: r === 0 ? "Dawn" : "Dusk",
            col: c,
            affirmation: firstAffirmation.names[r][c],
            denial: firstDenial.names[r][c],
          });
        }
      }
    }
    const seamDiffs = firstAffirmation.seams.map((s, idx) => {
      const ds = firstDenial.seams[idx];
      return {
        index: idx,
        affirmationSeam: `${s.from}->${s.to}`,
        denialSeam: `${ds.from}->${ds.to}`,
        logDiff:
          Math.log(clampProbability(s.p)) - Math.log(clampProbability(ds.p)),
      };
    });
    comparison = {
      affirmationKey: firstAffirmation.key,
      denialKey: firstDenial.key,
      changedPositions,
      seamDiffs,
      constrainingCards: col.cards.map(
        (c) => `${c.box}: ${c.kind}(${c.a}${c.b ? "," + c.b : ""})=${c.yes}`,
      ),
      constrainingReadings: readings.filter((r) => r.answer !== "blank"),
    };
  }

  return {
    verdict,
    negative,
    positive,
    pairs,
    total: pool.length,
    distinctTranscriptions,
    confidence: mass
      ? weights.filter((_, i) => pool[i].denied).reduce((a, b) => a + b, 0) /
        mass
      : null,
    candidates: sample.map(
      ({
        key,
        score,
        denied,
        lines,
        rejected,
        rejectedByBox,
        names,
        seams,
      }) => ({
        key,
        score,
        denied,
        lines,
        rejected,
        rejectedByBox,
        names,
        seams,
      }),
    ),
    contrast: pool.find((w) => w.denied !== pool[0]?.denied)?.key,
    comparison,
    explanation: explainFinding(readings, allWorlds),
    museumLabel: buildMuseumLabel(verdict, pool, readings, col),
  };
}

export function remaining(s: Position, col: Collection = collection) {
  const used = col.tests.filter((t) => s.readings.some((r) => r.test === t.id));
  const patches = used.flatMap((t) => t.patches);
  return col.tests.filter(
    (t) =>
      t.cost <= s.budget &&
      !s.readings.some((r) => r.test === t.id) &&
      !t.patches.some((p) => patches.includes(p)),
  );
}

export type PlanBranch = {
  answer: string;
  probability: number;
  size: number;
  pairs: number;
  worst: number;
  expected: number;
  expectedCost: number;
  nextDecision?: string;
  nextChoices?: {
    id: string;
    worst: number;
    expected: number;
    expectedCost: number;
  }[];
};

export type PlanChoice = {
  id: string;
  cost: number;
  worst: number;
  expected: number;
  expectedCost: number;
  branches: PlanBranch[];
};

type PolicyNode = {
  bestId: string;
  worst: number;
  expected: number;
  expectedCost: number;
  choices: PlanChoice[];
};

const EPS = 1e-9;

function compareOptions(
  a: { id: string; worst: number; expected: number; expectedCost: number },
  b: { id: string; worst: number; expected: number; expectedCost: number },
) {
  if (a.worst !== b.worst) return a.worst - b.worst;
  if (Math.abs(a.expected - b.expected) > EPS) return a.expected - b.expected;
  if (Math.abs(a.expectedCost - b.expectedCost) > EPS)
    return a.expectedCost - b.expectedCost;
  if (a.id === "STOP" && b.id !== "STOP") return -1;
  if (b.id === "STOP" && a.id !== "STOP") return 1;
  return asciiCmp(a.id, b.id);
}

export function recommend(
  s: Position,
  col: Collection = collection,
  allWorlds: World[] = worlds,
) {
  const pool = filterWorlds(allWorlds, s.readings);
  if (pool.length === 0) {
    return {
      suspended: true,
      reason: "Conflict suspends planning until the evidence is reviewed.",
      best: null,
      choices: [] as PlanChoice[],
      states: 0,
    };
  }

  const memo = new Map<string, PolicyNode>();

  function solve(
    curPool: World[],
    availTests: Probe[],
    credits: number,
    blankAllowed: boolean,
    depth: number,
  ): PolicyNode {
    const key =
      curPool.map((w) => w.idx).join(",") +
      "|" +
      availTests.map((t) => t.id).join(",") +
      "|" +
      credits +
      "|" +
      (blankAllowed ? "1" : "0");
    const cached = memo.get(key);
    if (cached && depth > 1) return cached;

    const { pairs } = counts(curPool);
    const stopChoice: PlanChoice = {
      id: "STOP",
      cost: 0,
      worst: pairs,
      expected: pairs,
      expectedCost: 0,
      branches: [],
    };

    const candidates: PlanChoice[] = [stopChoice];
    if (pairs > 0) {
      for (const t of availTests) {
        if (t.cost > credits) continue;
        const rest = availTests.filter(
          (u) => u.id !== t.id && !u.patches.some((p) => t.patches.includes(p)),
        );
        const yesPool = curPool.filter((w) => w.answers[t.id] === "yes");
        const noPool = curPool.filter((w) => w.answers[t.id] === "no");
        const total = curPool.length;
        const nonBlankMass = blankAllowed ? 0.8 : 1.0;

        const rawBranches: {
          answer: string;
          nextPool: World[];
          prob: number;
          nextBlank: boolean;
        }[] = [];
        if (yesPool.length > 0) {
          rawBranches.push({
            answer: "yes",
            nextPool: yesPool,
            prob: nonBlankMass * (yesPool.length / total),
            nextBlank: blankAllowed,
          });
        }
        if (noPool.length > 0) {
          rawBranches.push({
            answer: "no",
            nextPool: noPool,
            prob: nonBlankMass * (noPool.length / total),
            nextBlank: blankAllowed,
          });
        }
        if (blankAllowed) {
          rawBranches.push({
            answer: "blank",
            nextPool: curPool,
            prob: 0.2,
            nextBlank: false,
          });
        }

        const branches: PlanBranch[] = rawBranches.map((b) => {
          const child = solve(
            b.nextPool,
            rest,
            credits - t.cost,
            b.nextBlank,
            depth + 1,
          );
          const branchObj: PlanBranch = {
            answer: b.answer,
            probability: b.prob,
            size: b.nextPool.length,
            pairs: counts(b.nextPool).pairs,
            worst: child.worst,
            expected: child.expected,
            expectedCost: child.expectedCost,
          };
          if (depth < 2) {
            branchObj.nextDecision = child.bestId;
            branchObj.nextChoices = child.choices.slice(0, 5).map((ch) => ({
              id: ch.id,
              worst: ch.worst,
              expected: ch.expected,
              expectedCost: ch.expectedCost,
            }));
          }
          return branchObj;
        });

        const worst = Math.max(...branches.map((b) => b.worst));
        const expected = branches.reduce(
          (acc, b) => acc + b.probability * b.expected,
          0,
        );
        const expectedCost =
          t.cost +
          branches.reduce((acc, b) => acc + b.probability * b.expectedCost, 0);

        candidates.push({
          id: t.id,
          cost: t.cost,
          worst,
          expected,
          expectedCost,
          branches,
        });
      }
    }

    candidates.sort(compareOptions);
    const best = candidates[0];
    const node: PolicyNode = {
      bestId: best.id,
      worst: best.worst,
      expected: best.expected,
      expectedCost: best.expectedCost,
      choices: candidates,
    };
    memo.set(key, node);
    return node;
  }

  const root = solve(
    pool,
    remaining(s, col),
    s.budget,
    !s.readings.some((r) => r.answer === "blank"),
    0,
  );
  return {
    suspended: false,
    best: root.bestId,
    choices: root.choices,
    states: memo.size,
  };
}
