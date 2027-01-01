const fs = require("node:fs");
const rows = require("../data/archive.json");

const clamp = (p) => Math.min(1 - 1e-9, Math.max(1e-9, p));
const xLogit = (s) => [1, s.ink / 100, s.fibres / 100, s.gap / 25];
const xPoly = (s) => {
  const i = s.ink / 100;
  const f = s.fibres / 100;
  const g = s.gap / 25;
  return [1, i, f, g, i * f, g * g];
};

function fitLogit(data, featFn, dim, epochs = 200, lr = 0.025, l2 = 1e-4) {
  const w = Array(dim).fill(0);
  const predict = (s) =>
    clamp(1 / (1 + Math.exp(-featFn(s).reduce((a, b, i) => a + b * w[i], 0))));
  for (let epoch = 0; epoch < epochs; epoch++) {
    for (const s of data) {
      const x = featFn(s);
      const delta = s.joined - predict(s);
      x.forEach((v, i) => {
        const reg = i === 0 ? 0 : l2 * w[i];
        w[i] += lr * (v * delta - reg);
      });
    }
  }
  return { w, predict };
}

const brier = (data, predict) =>
  data.reduce((a, s) => a + (s.joined - predict(s)) ** 2, 0) / data.length;

const fitSet = rows.filter((r) => r.batch <= 75);
const devSet = rows.filter((r) => r.batch > 75 && r.batch <= 90);
const refitSet = rows.filter((r) => r.batch <= 90);
const evalSet = rows.filter((r) => r.batch > 90);

const constFit = fitSet.reduce((a, s) => a + s.joined, 0) / fitSet.length;
const logitFit = fitLogit(fitSet, xLogit, 4);
const polyFit = fitLogit(fitSet, xPoly, 6);

const devBrier = {
  constant: brier(devSet, () => constFit),
  logit: brier(devSet, logitFit.predict),
  polyLogit: brier(devSet, polyFit.predict),
};

const usePoly = devBrier.polyLogit < devBrier.logit;
const refitModel = usePoly
  ? fitLogit(refitSet, xPoly, 6)
  : fitLogit(refitSet, xLogit, 4);

const constRefit = refitSet.reduce((a, s) => a + s.joined, 0) / refitSet.length;
const logitRefit = fitLogit(refitSet, xLogit, 4);
const polyRefit = fitLogit(refitSet, xPoly, 6);

const evalBrier = {
  constant: brier(evalSet, () => constRefit),
  logit: brier(evalSet, logitRefit.predict),
  polyLogit: brier(evalSet, polyRefit.predict),
};

const model = {
  version: usePoly ? "poly-logit-2" : "logit-2",
  kind: usePoly ? "poly-logit" : "logit",
  trainingInputs:
    "data/archive.json (batches 1..75 fit, 76..90 dev, 1..90 refit, 91..120 eval)",
  features: usePoly
    ? [
        "bias",
        "ink/100",
        "fibres/100",
        "gap/25",
        "(ink/100)*(fibres/100)",
        "(gap/25)^2",
      ]
    : ["bias", "ink/100", "fibres/100", "gap/25"],
  transformations: {
    ink: "clamp(ink, 0, 100) / 100",
    fibres: "clamp(fibres, 0, 100) / 100",
    gap: "clamp(gap, 0, 25) / 25",
    probability: "clamp(sigmoid(w . x), 1e-9, 1 - 1e-9)",
  },
  w: refitModel.w,
  seed: 9377,
  command: "npm run train",
  brier: usePoly ? evalBrier.polyLogit : evalBrier.logit,
  devBrier,
  evalBrier,
  trainingRows: refitSet.length,
};

fs.writeFileSync("data/model.json", JSON.stringify(model, null, 2));
console.log(JSON.stringify(model, null, 2));
