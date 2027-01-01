const rows = require("../data/archive.json");
const {
  collection,
  model,
  probability,
  probabilityWithModel,
  enumerateCollection,
  analyse,
} = require("../dist/evidence");

const fitSet = rows.filter((r) => r.batch <= 90);
const testSet = rows.filter((r) => r.batch > 90);
const mean = (a) => (a.length ? a.reduce((n, v) => n + v, 0) / a.length : null);
const constantP = mean(fitSet.map((s) => s.joined));

function summary(predict) {
  const bins = Array.from({ length: 5 }, () => []);
  const obs = testSet.map((row) => {
    const p = predict(row);
    const idx = p >= 1 ? 4 : Math.min(4, Math.floor(p * 5));
    bins[idx].push({ p, y: row.joined });
    return (p - row.joined) ** 2;
  });
  return {
    n: obs.length,
    brier: mean(obs),
    bands: bins.map((b, i) => ({
      interval:
        i === 4
          ? "[0.8, 1.0]"
          : `[${(i * 0.2).toFixed(1)}, ${((i + 1) * 0.2).toFixed(1)})`,
      n: b.length,
      predicted: mean(b.map((s) => s.p)),
      observed: mean(b.map((s) => s.y)),
    })),
  };
}

const constModel = { version: "constant-1", kind: "constant", w: [constantP] };
const constWorlds = enumerateCollection(collection, constModel);
const constAnalysis = analyse([], collection, constWorlds);
const opAnalysis = analyse([]);

console.log(
  JSON.stringify(
    {
      modelVersion: model.version,
      constant: summary(() => constantP),
      operational: summary(probability),
      constantBaselineRanking: {
        verdict: constAnalysis.verdict,
        total: constAnalysis.total,
        confidence: constAnalysis.confidence,
        top5: constAnalysis.candidates.slice(0, 5).map((c) => ({
          key: c.key,
          score: c.score,
          denied: c.denied,
        })),
      },
      operationalRanking: {
        verdict: opAnalysis.verdict,
        total: opAnalysis.total,
        confidence: opAnalysis.confidence,
        top5: opAnalysis.candidates.slice(0, 5).map((c) => ({
          key: c.key,
          score: c.score,
          denied: c.denied,
        })),
        comparison: opAnalysis.comparison,
      },
    },
    null,
    2,
  ),
);
