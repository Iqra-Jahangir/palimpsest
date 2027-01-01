import React, {
  useState,
  useEffect,
  useMemo,
  createContext,
  useContext,
} from "react";
import { createRoot } from "react-dom/client";
import {
  HashRouter,
  Routes,
  Route,
  NavLink,
  useLocation,
  useNavigate,
  useParams,
} from "react-router-dom";
import { Provider, useSelector, useDispatch } from "react-redux";
import { configureStore, createSlice } from "@reduxjs/toolkit";
import "bootstrap/dist/css/bootstrap.min.css";
import "./style.css";

const API_BASE = (import.meta.env.VITE_API_URL || "").replace(/\/+$/, "");

const api = async (path, body) => {
  const r = await fetch(`${API_BASE}/${path}`, {
    method: body ? "POST" : "GET",
    headers: {
      "Content-Type": "application/json",
      Authorization: "Bearer " + (sessionStorage.token || ""),
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  let data = {};
  try {
    data = await r.json();
  } catch {
    data = {};
  }
  if (!r.ok) {
    const err = new Error(data.message || r.statusText);
    err.status = r.status;
    throw err;
  }
  return data;
};

const selection = createSlice({
  name: "selection",
  initialState: { pinned: [], draftKey: "" },
  reducers: {
    setPinned: (state, { payload }) => {
      state.pinned = payload;
    },
    setDraftKey: (state, { payload }) => {
      state.draftKey = payload;
    },
    clearAll: (state) => {
      state.pinned = [];
      state.draftKey = "";
    },
  },
});

const store = configureStore({ reducer: selection.reducer });
const Folio = createContext(null);
const pct = (n) => (100 * n).toFixed(1) + "%";

function useFolio(id, onExpired) {
  const [folio, set] = useState(null);
  const [error, fail] = useState("");
  const [connState, setConn] = useState("connecting");

  const refresh = () =>
    api("api/folio/" + id)
      .then((s) => {
        set(s);
        fail("");
        setConn("connected");
      })
      .catch((e) => {
        if (e.status === 401) {
          setConn("expired-session");
          onExpired?.();
        } else {
          setConn("disconnected");
        }
        fail(e.message);
      });

  useEffect(() => {
    set(null);
    refresh();
    const t = setInterval(refresh, 4000);
    return () => clearInterval(t);
  }, [id]);

  return { folio, error, connState, refresh, set };
}

function Login({ enter }) {
  const [name, user] = useState("curator");
  const [password, pass] = useState("");
  const [error, msg] = useState("");
  const location = useLocation();
  const navigate = useNavigate();

  async function login(e) {
    e.preventDefault();
    try {
      const info = await api("login", { name, password });
      sessionStorage.token = info.token;
      sessionStorage.role = info.role;
      enter(info.role);
      const target =
        location.state?.from ||
        (location.pathname && location.pathname !== "/login"
          ? location.pathname
          : "/");
      navigate(target, { replace: true });
    } catch (x) {
      msg(x.message);
    }
  }

  return (
    <main className="container auth">
      <small>ROYAL ARCHIVE / THE TWO DEPOSITIONS</small>
      <h1>Palimpsest</h1>
      <p>One word survives. Which account did it belong to?</p>
      <form onSubmit={login}>
        <label>
          Console
          <select value={name} onChange={(e) => user(e.target.value)}>
            {["curator", "examiner", "historian"].map((n) => (
              <option key={n}>{n}</option>
            ))}
          </select>
        </label>
        <label>
          Password
          <input
            required
            type="password"
            value={password}
            onChange={(e) => pass(e.target.value)}
          />
        </label>
        <button type="submit">Sign in</button>
        {error && <p role="alert">{error}</p>}
      </form>
    </main>
  );
}

const fact = (r) =>
  r.kind === "upper"
    ? r.a + " in Dawn"
    : r.kind === "turned"
      ? r.a + " turned"
      : r.a + (r.kind === "same" ? " with " : " precedes ") + r.b;

function Finding({ f }) {
  return (
    <section className="metrics" aria-label="Archive finding summary">
      <div>
        <small>Archive finding</small>
        <strong>{f.verdict}</strong>
      </div>
      <div>
        <small>Physical / Transcriptions</small>
        <strong>
          {f.total} / {f.distinctTranscriptions ?? "—"}
        </strong>
      </div>
      <div>
        <small>Denied / Affirmed (Pairs)</small>
        <strong>
          {f.negative} / {f.positive} ({f.pairs})
        </strong>
      </div>
      <div>
        <small>Weight for denial</small>
        <strong>{f.confidence == null ? "—" : pct(f.confidence)}</strong>
      </div>
    </section>
  );
}

function Witness({ code, highlightPositions = [] }) {
  const { s, path, run } = useContext(Folio);
  const [item, show] = useState(null);

  useEffect(() => {
    if (!code) {
      show(null);
      return;
    }
    run(async () => show(await api(path + "/check", { key: code })));
  }, [code, s.version]);

  if (!item || !item.key) return null;

  const changedSet = new Set(
    highlightPositions.map((p) => `${p.row}:${p.col}`),
  );
  const boxEntries = Object.entries(item.rejectedByBox || {});

  return (
    <div className="paper">
      <div className="mb-2">
        <span className="badge-tag">
          {item.denied ? "[DENIAL]" : "[AFFIRMATION]"}
        </span>
        <span className="badge-tag">Key: {item.key}</span>
      </div>
      {item.lines.map((text, i) => {
        const rowLabel = i === 0 ? "Dawn" : "Dusk";
        return (
          <div key={i} className="mb-2">
            <small>
              {rowLabel} ·{" "}
              {item.names[i].map((tok, colIdx) => (
                <span
                  key={colIdx}
                  className={
                    changedSet.has(`${rowLabel}:${colIdx}`)
                      ? "badge-tag"
                      : "me-2"
                  }
                >
                  {tok}
                  {changedSet.has(`${rowLabel}:${colIdx}`) ? " *" : ""}
                </span>
              ))}
            </small>
            <h3>{text}</h3>
          </div>
        );
      })}
      <details>
        <summary>
          Seam record · score {item.score.toFixed(4)} · {item.rejected.length}{" "}
          disputed boxes
        </summary>
        {boxEntries.length === 0 ? (
          <p>Disagrees with no legacy boxes.</p>
        ) : (
          <ul>
            {boxEntries.map(([box, cards]) => (
              <li key={box}>
                <b>Box {box}</b>:{" "}
                {cards.map((c, idx) => (
                  <span key={idx} className="me-2">
                    {fact(c)} (recorded {c.yes ? "yes" : "no"})
                  </span>
                ))}
              </li>
            ))}
          </ul>
        )}
        <table>
          <thead>
            <tr>
              <th>Seam</th>
              <th>Ink</th>
              <th>Fibres</th>
              <th>Gap</th>
              <th>Fit</th>
            </tr>
          </thead>
          <tbody>
            {item.seams.map((e) => (
              <tr key={`${e.from}-${e.to}`}>
                <td>
                  {e.from} → {e.to}
                </td>
                <td>{e.ink}</td>
                <td>{e.fibres}</td>
                <td>{e.gap}</td>
                <td>{pct(e.p)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </details>
    </div>
  );
}

function Table() {
  const { c, s, run, path } = useContext(Folio);
  const f = s.finding;
  const pinned = useSelector((v) => v.pinned);
  const draftKey = useSelector((v) => v.draftKey);
  const dispatch = useDispatch();

  const [notice, report] = useState("");
  const [rejectReasons, setReasons] = useState([]);
  const [wordQuery, setWordQuery] = useState("");
  const [selectedSlot, setSelectedSlot] = useState(null);

  const initialRows = useMemo(() => {
    const first = f.candidates[0]?.names;
    if (first) {
      return first.map((row) =>
        row.map((tok) => ({
          id: tok.slice(0, -1),
          rev: tok.endsWith("-"),
        })),
      );
    }
    return [Array(c.length).fill(null), Array(c.length).fill(null)];
  }, [c.length, f.candidates[0]?.key]);

  const [board, setBoard] = useState(initialRows);
  useEffect(() => {
    setBoard(initialRows);
  }, [initialRows]);

  const boardKey = useMemo(
    () =>
      board
        .map((row) =>
          row
            .map((cell) => (cell ? cell.id + (cell.rev ? "-" : "+") : "?"))
            .join("."),
        )
        .join("/"),
    [board],
  );

  const choices = useMemo(
    () =>
      Array.from(
        new Set(
          [...f.candidates.map((t) => t.key), f.contrast].filter(Boolean),
        ),
      ),
    [f],
  );

  const activeCandidate = draftKey || choices[0] || "";
  const fragMap = useMemo(
    () => new Map(c.fragments.map((fr) => [fr.id, fr])),
    [c.fragments],
  );

  const matchingFragments = useMemo(() => {
    const q = wordQuery.trim().toLowerCase();
    if (!q) return c.fragments;
    return c.fragments.filter(
      (fr) => fr.words.toLowerCase().includes(q) || fr.id.toLowerCase() === q,
    );
  }, [c.fragments, wordQuery]);

  function swapSlots(r1, c1, r2, c2) {
    setBoard((prev) => {
      const next = prev.map((row) => [...row]);
      const tmp = next[r1][c1];
      next[r1][c1] = next[r2][c2];
      next[r2][c2] = tmp;
      return next;
    });
  }

  function reverseAt(r, col) {
    setBoard((prev) => {
      const cell = prev[r][col];
      if (!cell) return prev;
      const frag = fragMap.get(cell.id);
      if (!frag?.turn) return prev;
      const next = prev.map((row) => [...row]);
      next[r][col] = { ...cell, rev: !cell.rev };
      return next;
    });
  }

  function checkKey(keyToCheck) {
    run(async () => {
      const data = await api(path + "/check", { key: keyToCheck });
      if (data?.key) {
        report("Admitted: " + data.key);
        setReasons([]);
        dispatch(selection.actions.setDraftKey(data.key));
      } else {
        report("Rejected");
        setReasons(data?.reasons || ["Arrangement is not admissible."]);
      }
    });
  }

  return (
    <>
      <Finding f={f} />
      <div className="row g-4">
        <section className="col-lg-7">
          <h2>Interactive reading desk</h2>
          <p>
            Select two strips to swap them, or press Reverse on turnable strips.
            Text layout: <code>{boardKey}</code>
          </p>
          {[0, 1].map((rIdx) => (
            <div key={rIdx}>
              <small>{rIdx === 0 ? "Dawn (Row 0)" : "Dusk (Row 1)"}</small>
              <div
                className="workbench-row"
                role="group"
                aria-label={rIdx === 0 ? "Dawn row" : "Dusk row"}
              >
                {board[rIdx].map((cell, cIdx) => {
                  const frag = cell ? fragMap.get(cell.id) : null;
                  const isSel =
                    selectedSlot?.r === rIdx && selectedSlot?.c === cIdx;
                  const marks = frag
                    ? cell.rev
                      ? frag.marks[1] + frag.marks[0]
                      : frag.marks
                    : "--";
                  return (
                    <div
                      key={cIdx}
                      className={`slot-card ${isSel ? "selected" : ""}`}
                    >
                      <small>
                        Col {cIdx} ·{" "}
                        {cell ? cell.id + (cell.rev ? "-" : "+") : "Empty"}
                      </small>
                      <div>
                        <strong>{frag?.words || "—"}</strong>
                      </div>
                      <small>Marks: {marks}</small>
                      <div className="mt-1">
                        <button
                          type="button"
                          className="secondary"
                          onClick={() => {
                            if (!selectedSlot) {
                              setSelectedSlot({ r: rIdx, c: cIdx });
                            } else {
                              swapSlots(
                                selectedSlot.r,
                                selectedSlot.c,
                                rIdx,
                                cIdx,
                              );
                              setSelectedSlot(null);
                            }
                          }}
                        >
                          {isSel
                            ? "Cancel"
                            : selectedSlot
                              ? "Swap here"
                              : "Select"}
                        </button>
                        {frag?.turn && (
                          <button
                            type="button"
                            className="secondary"
                            onClick={() => reverseAt(rIdx, cIdx)}
                          >
                            Reverse
                          </button>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          ))}
          <div className="mb-3">
            <button type="button" onClick={() => checkKey(boardKey)}>
              Check workbench arrangement
            </button>
            {notice && <span className="ms-2 badge-tag">{notice}</span>}
          </div>
          {rejectReasons.length > 0 && (
            <div role="alert" className="paper">
              <strong>Rejected placement reasons:</strong>
              <ul>
                {rejectReasons.map((reason, idx) => (
                  <li key={idx}>{reason}</li>
                ))}
              </ul>
            </div>
          )}

          <h2>Surviving reconstructions</h2>
          {choices.length > 0 && (
            <>
              <label>
                Candidate
                <select
                  value={activeCandidate}
                  onChange={(e) =>
                    dispatch(selection.actions.setDraftKey(e.target.value))
                  }
                >
                  {choices.map((v) => (
                    <option key={v} value={v}>
                      {v}
                    </option>
                  ))}
                </select>
              </label>
              <Witness
                code={activeCandidate}
                highlightPositions={f.comparison?.changedPositions || []}
              />
              <button
                type="button"
                onClick={() =>
                  dispatch(selection.actions.setPinned([activeCandidate]))
                }
              >
                Pin reading
              </button>
              {f.contrast && (
                <button
                  type="button"
                  onClick={() =>
                    dispatch(selection.actions.setDraftKey(f.contrast))
                  }
                >
                  Opposing reading
                </button>
              )}
              {pinned[0] && (
                <>
                  <h3>Pinned comparison</h3>
                  <Witness
                    code={pinned[0]}
                    highlightPositions={f.comparison?.changedPositions || []}
                  />
                </>
              )}
            </>
          )}
          <form
            className="mt-3"
            onSubmit={(e) => {
              e.preventDefault();
              checkKey(e.target.order.value);
            }}
          >
            <label>
              Manual order
              <input name="order" placeholder="A+.Q+…/B+.W+…" required />
            </label>
            <button type="submit">Check order</button>
          </form>
        </section>

        <aside className="col-lg-5">
          <h2>Word & Fragment Tray</h2>
          <label>
            Lookup word or fragment ID
            <input
              type="search"
              placeholder="e.g. queen, not, order..."
              value={wordQuery}
              onChange={(e) => setWordQuery(e.target.value)}
            />
          </label>
          <div className="tray">
            {matchingFragments.map((t) => (
              <div key={t.id}>
                <small>
                  {t.id} / {t.marks} {t.turn ? "↻" : ""} · slots [
                  {t.slots.join(",")}]
                </small>
                <span>{t.words}</span>
                <small>
                  Ink {t.ink} · Fibres {t.fibres} · Lvl {t.level}
                </small>
              </div>
            ))}
          </div>
          <h3>Archive cards</h3>
          {c.cards.map((r, i) => (
            <p key={i}>
              <b>{r.box}</b> · {fact(r)} / {r.yes ? "yes" : "no"}
            </p>
          ))}
        </aside>
      </div>
    </>
  );
}

function Lab() {
  const { s, c, path, role, send, run } = useContext(Folio);
  const [guide, save] = useState(null);

  useEffect(() => {
    if (s.phase === "Study") run(async () => save(await api(path + "/plan")));
    else save(null);
  }, [s.version]);

  const revisable = s.readings.filter((r) => r.answer !== "blank");
  const blankUsed = s.readings.some((r) => r.answer === "blank");
  const isConflict = s.finding.verdict === "Conflict";

  return (
    <>
      <Finding f={s.finding} />
      <div className="row g-4">
        <section className="col-lg-7">
          <h2>Conservation desk</h2>
          <p>
            Remaining budget: <strong>{s.budget}</strong> credits · Blank
            allowance:{" "}
            <strong>
              {blankUsed ? "Used (0 left)" : "Available (1 left)"}
            </strong>{" "}
            · Consumed patches:{" "}
            <strong>{s.usedPatches?.join(", ") || "None"}</strong>
          </p>
          {isConflict && (
            <p role="alert">
              Conflict state: new authorisations are suspended until the
              evidence is reviewed or revised.
            </p>
          )}
          {role === "curator" && s.phase === "Sealed" && (
            <button onClick={() => send({ action: "open" })}>
              Open collection
            </button>
          )}
          {role === "curator" && s.phase === "Study" && (
            <button onClick={() => send({ action: "submit" })}>
              Submit for review
            </button>
          )}
          {role === "historian" && s.phase === "Review" && (
            <button onClick={() => send({ action: "publish" })}>
              Publish finding
            </button>
          )}
          {s.pending && (
            <div className="paper">
              <h3>Pending · {s.pending}</h3>
              {role === "examiner" ? (
                ["yes", "no", "blank"]
                  .filter((ans) => !(ans === "blank" && blankUsed))
                  .map((answer) => (
                    <button
                      key={answer}
                      onClick={() =>
                        send({ action: "record", test: s.pending, answer })
                      }
                    >
                      Record {answer}
                    </button>
                  ))
              ) : (
                <p>Awaiting examiner transcript.</p>
              )}
            </div>
          )}
          <table>
            <thead>
              <tr>
                <th>Test</th>
                <th>Question</th>
                <th>Sites</th>
                <th>Cost</th>
                <th>Result</th>
              </tr>
            </thead>
            <tbody>
              {c.tests.map((t) => {
                const r = s.readings.find((x) => x.test === t.id);
                return (
                  <tr key={t.id}>
                    <td>{t.id}</td>
                    <td>{fact(t)}</td>
                    <td>{t.patches.join(", ")}</td>
                    <td>{t.cost}</td>
                    <td>
                      {r ? `${r.answer} (rev ${r.revision})` : "—"}
                      {s.phase === "Study" &&
                        role === "curator" &&
                        !isConflict &&
                        s.available.includes(t.id) && (
                          <button
                            onClick={() =>
                              send({ action: "authorise", test: t.id })
                            }
                          >
                            Use {t.id}
                          </button>
                        )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
          {role === "examiner" &&
            s.phase === "Study" &&
            revisable.length > 0 && (
              <form
                className="mt-3"
                onSubmit={(e) => {
                  e.preventDefault();
                  const d = new FormData(e.target);
                  send({
                    action: "revise",
                    ...Object.fromEntries(d.entries()),
                  });
                }}
              >
                <h3>Transcript revision (Appeal)</h3>
                <select aria-label="Reading" name="test">
                  {revisable.map((r) => (
                    <option key={r.test} value={r.test}>
                      {r.test} (currently {r.answer})
                    </option>
                  ))}
                </select>
                <select aria-label="Answer" name="answer">
                  <option value="yes">yes</option>
                  <option value="no">no</option>
                </select>
                <input
                  aria-label="Reason"
                  name="reason"
                  required
                  placeholder="Nonempty reason for correction"
                />
                <button type="submit">Revise</button>
              </form>
            )}
        </section>

        <aside className="col-lg-5">
          <h2>Inspection policy</h2>
          {guide?.suspended && <p role="alert">{guide.reason}</p>}
          {guide && !guide.suspended && (
            <>
              <p>
                Preferred: <strong>{guide.best}</strong> · {guide.states}{" "}
                distinct states examined
              </p>
              {guide.choices.map((t) => (
                <details key={t.id} open={t.id === guide.best}>
                  <summary>
                    <strong>{t.id}</strong> · worst {t.worst} · exp{" "}
                    {t.expected.toFixed(3)} · expCost{" "}
                    {t.expectedCost.toFixed(3)}
                  </summary>
                  {t.branches.length === 0 ? (
                    <p>Stop immediately (0 additional cost).</p>
                  ) : (
                    t.branches.map((b) => (
                      <div key={b.answer} className="ms-2 mb-2">
                        <small>
                          {b.answer} (p={b.probability.toFixed(3)}) → {b.size}{" "}
                          arrangements, {b.pairs} pairs, next:{" "}
                          <b>{b.nextDecision || "STOP"}</b> (worst {b.worst},
                          exp {b.expected.toFixed(3)})
                        </small>
                        {b.nextChoices && b.nextChoices.length > 0 && (
                          <ul>
                            {b.nextChoices.slice(0, 3).map((nc) => (
                              <li key={nc.id}>
                                {nc.id}: worst {nc.worst}, exp{" "}
                                {nc.expected.toFixed(2)}, cost{" "}
                                {nc.expectedCost.toFixed(2)}
                              </li>
                            ))}
                          </ul>
                        )}
                      </div>
                    ))
                  )}
                </details>
              ))}
            </>
          )}
        </aside>
      </div>
    </>
  );
}

function Archive() {
  const { s, c, id, path, run } = useContext(Folio);
  const { version: routeVersion } = useParams();
  const [past, set] = useState(null);
  const [events, list] = useState([]);
  const [preview, show] = useState(null);

  useEffect(() => {
    run(async () => list(await api(path + "/events")));
  }, [s.version, id]);

  useEffect(() => {
    if (routeVersion !== undefined) {
      run(async () => set(await api(path + "?at=" + routeVersion)));
    }
  }, [routeVersion, id]);

  const v = past || s;
  const exp = v.explanation || v.finding?.explanation;

  const evidencePackage = useMemo(
    () => ({
      exportedAt: new Date().toISOString(),
      folio: id,
      version: v.version,
      collection: c.name,
      modelVersion: c.model?.version,
      state: v,
      events,
    }),
    [id, v, c, events],
  );

  return (
    <>
      <h2>
        Ledger · version {v.version}{" "}
        {past ? (
          <span className="badge-tag">HISTORICAL VIEW</span>
        ) : (
          <span className="badge-tag">LIVE</span>
        )}
      </h2>
      <div className="mb-2">
        <button
          type="button"
          onClick={() => {
            set(null);
            show(null);
          }}
        >
          Return to live
        </button>
        <a
          className="ms-2 me-2"
          download={`${id}-v${v.version}-evidence.json`}
          href={
            "data:application/json;charset=utf-8," +
            encodeURIComponent(JSON.stringify(evidencePackage, null, 2))
          }
        >
          Export portable evidence package
        </a>
        <button type="button" onClick={() => window.print()}>
          Print finding
        </button>
      </div>

      <Finding f={v.finding} />

      <div className="paper">
        <small>Museum Label</small>
        <p>{v.finding.museumLabel}</p>
      </div>

      {exp && (
        <div className="paper">
          <small>Smallest Defensible Explanation</small>
          <p>{exp.note}</p>
          {exp.kind === "decisive" && (
            <p>
              Minimal reading subset:{" "}
              {exp.minimalSet.join(", ") || "∅ (empty set)"}
            </p>
          )}
          {exp.kind === "conflict" && (
            <p>
              Conflict core: {exp.conflictCore.join(", ") || "∅"} · Repair
              withdrawal:{" "}
              {exp.repairable
                ? exp.repairSet.join(", ")
                : "None (unrepairable)"}
            </p>
          )}
        </div>
      )}

      <div className="row g-4">
        <section className="col-md-6">
          <h3>Commands</h3>
          <div>
            <button
              type="button"
              onClick={() =>
                run(async () => {
                  set(await api(path + "?at=0"));
                  show(null);
                })
              }
            >
              v0 (Opening)
            </button>
          </div>
          {events.map((e) => (
            <div key={e.seq} className="mt-1">
              <button
                type="button"
                onClick={() =>
                  run(async () => {
                    set(await api(path + "?at=" + e.version));
                    show(null);
                  })
                }
              >
                v{e.version}
              </button>{" "}
              {e.actor} / {e.command.action} {e.command.test || ""}{" "}
              {e.command.answer || ""} {e.command.reason || ""}
            </div>
          ))}
        </section>
        <section className="col-md-6">
          <h3>Reading history</h3>
          {v.readings.map((r) => (
            <p key={r.test}>
              {r.test} · {r.answer} · rev {r.revision}{" "}
              <button
                type="button"
                onClick={() =>
                  run(async () =>
                    show(
                      await api(
                        path + "/analysis?at=" + v.version + "&omit=" + r.test,
                      ),
                    ),
                  )
                }
              >
                Preview without {r.test}
              </button>
            </p>
          ))}
          {preview && (
            <>
              <h3>Temporary comparison (read-only)</h3>
              <Finding f={preview} />
            </>
          )}
        </section>
      </div>
    </>
  );
}

function Desk({ role, logout }) {
  const params = useParams();
  const navigate = useNavigate();
  const [id, open] = useState(params.id || localStorage.folio || "citadel");
  const [c, save] = useState(null);
  const [msg, note] = useState("");
  const [txStatus, setTxStatus] = useState("idle");

  useEffect(() => {
    if (params.id && params.id !== id) {
      open(params.id);
    }
  }, [params.id]);

  const {
    folio: s,
    error,
    connState,
    refresh,
    set,
  } = useFolio(id, () => {
    setTxStatus("expired-session");
  });
  const path = "api/folio/" + id;

  const run = async (fn) => {
    try {
      note("");
      await fn();
    } catch (e) {
      note(e.message);
      setTxStatus("rejected");
    }
  };

  useEffect(() => {
    run(async () => save(await api("api/collection")));
  }, []);

  const send = (body) =>
    run(async () => {
      setTxStatus("pending");
      const next = await api(path, {
        ...body,
        version: s.version,
        key: crypto.randomUUID(),
      });
      set(next);
      setTxStatus("accepted");
    });

  return (
    <main className="container py-3">
      <header>
        <b>PALIMPSEST / {role}</b>
        <span className="status-pill" aria-live="polite">
          {connState === "connected" ? txStatus : connState}
        </span>
        <form
          onSubmit={(e) => {
            e.preventDefault();
            const nextId = e.target.folio.value;
            localStorage.folio = nextId;
            open(nextId);
            store.dispatch(selection.actions.clearAll());
            navigate(`/folio/${nextId}`);
          }}
        >
          <input
            name="folio"
            aria-label="Folio"
            defaultValue={id}
            pattern="[a-z0-9\-]{1,40}"
            required
          />
          <button type="submit">Load</button>
        </form>
        <button type="button" onClick={logout}>
          Sign out
        </button>
      </header>
      <nav aria-label="Console navigation">
        <NavLink to={`/folio/${id}`}>Reconstructions</NavLink>
        <NavLink to={`/lab/${id}`}>Inspections</NavLink>
        <NavLink to={`/ledger/${id}`}>Ledger</NavLink>
      </nav>
      {(msg || error) && (
        <p role="alert">
          {msg || error}{" "}
          <button type="button" onClick={refresh}>
            Refresh
          </button>
        </p>
      )}
      {s && c ? (
        <Folio.Provider value={{ s, c, path, id, run, send, role }}>
          <p>
            {c.name} / {id} / {s.phase} / v{s.version} · {s.budget} credits left
          </p>
          <Routes>
            <Route path="/" element={<Table />} />
            <Route path="/folio/:id" element={<Table />} />
            <Route path="/lab" element={<Lab />} />
            <Route path="/lab/:id" element={<Lab />} />
            <Route path="/ledger" element={<Archive />} />
            <Route path="/ledger/:id" element={<Archive />} />
            <Route path="/ledger/:id/v/:version" element={<Archive />} />
          </Routes>
        </Folio.Provider>
      ) : (
        <p>Reading the archive…</p>
      )}
    </main>
  );
}

function App() {
  const [role, enter] = useState(sessionStorage.role || "");
  const location = useLocation();
  const navigate = useNavigate();

  if (!role) {
    return (
      <Routes>
        <Route path="/login" element={<Login enter={enter} />} />
        <Route
          path="*"
          element={<Login enter={enter} key={location.pathname} />}
        />
      </Routes>
    );
  }

  return (
    <Routes>
      <Route
        path="/*"
        element={
          <Desk
            role={role}
            logout={() => {
              sessionStorage.clear();
              store.dispatch(selection.actions.clearAll());
              enter("");
              navigate("/login");
            }}
          />
        }
      />
    </Routes>
  );
}

createRoot(document.getElementById("root")).render(
  <Provider store={store}>
    <HashRouter>
      <App />
    </HashRouter>
  </Provider>,
);
