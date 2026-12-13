const assert = require("node:assert/strict");
const core = require("../assistant-core.js");
const optics = require("../optics.js");
const p = {
  kind: "circle",
  diameter: 0.32,
  width: 0.08,
  spacing: 0.3,
  count: 4,
  height: 0.48,
  rotation: 0,
  wavelength: 532,
  distance: 10,
  fieldWidth: 200,
  gain: 3,
};
const snapshot = (patch = {}) => ({
  parameters: { ...p, ...patch },
  metrics: optics.apertureMetrics(
    { ...p, ...patch },
    new Float32Array(256 * 256),
  ),
  marks: [],
  customRevision: 0,
});
let passed = 0;
function test(name, fn) {
  fn();
  passed++;
  console.log(`PASS ${name}`);
}
test("Guidance uses the Airy zero of the independent optics model", () => {
  const s = snapshot(),
    f = core.feature(s.parameters);
  assert.ok(optics.analyticIntensity(s.parameters, f.value, 0) < 1e-12);
  assert.match(core.guidance(s, "explain").text, /20.28 mm/);
  assert.equal(core.guidance(s, "explain").highlight, "ring");
});
test("Diameter comparison is immutable and gives half the radius", () => {
  const s = snapshot(),
    before = JSON.stringify(s),
    plan = core.makePlan(s, "diameter");
  assert.equal(plan.to, 0.64);
  assert.equal(JSON.stringify(s), before);
  assert.equal(
    core.feature({ ...p, diameter: plan.to }).value / core.feature(p).value,
    0.5,
  );
});
test("Plans reject incompatible aperture, overlap, grid mismatch, and out-of-range values", () => {
  assert.throws(() => core.makePlan(snapshot({ kind: "single" }), "diameter"));
  assert.throws(() => core.makePlan(snapshot({ diameter: 0.36 }), "diameter"));
  assert.throws(() =>
    core.makePlan(
      snapshot({ kind: "double", spacing: 0.18, width: 0.1 }),
      "spacing",
    ),
  );
  assert.throws(() =>
    core.makePlan(snapshot({ kind: "double", spacing: 0.305 }), "spacing"),
  );
  assert.throws(() =>
    core.makePlan(snapshot({ wavelength: 650 }), "wavelength"),
  );
  assert.throws(() => core.makePlan(snapshot(), "arbitrary-command"));
});
test("Double-slit spacing plan doubles the interference period", () => {
  const s = snapshot({ kind: "double" }),
    plan = core.makePlan(s, "spacing");
  assert.equal(plan.to, 0.15);
  assert.equal(
    core.feature({ ...s.parameters, spacing: plan.to }).value /
      core.feature(s.parameters).value,
    2,
  );
});
test("Wavelength comparison scales lengths by the wavelength ratio", () => {
  const s = snapshot(),
    plan = core.makePlan(s, "wavelength");
  assert.equal(plan.to, 650);
  assert.ok(
    Math.abs(
      core.feature({ ...p, wavelength: plan.to }).value /
        core.feature(p).value -
        650 / 532,
    ) < 1e-12,
  );
});
test("Snapshot invalidation covers optical changes and custom drawing, not gain", () => {
  const s = snapshot();
  assert.notEqual(
    core.signature(s),
    core.signature(snapshot({ diameter: 0.64 })),
  );
  assert.equal(core.signature(s), core.signature(snapshot({ gain: 5 })));
  assert.notEqual(
    core.signature(s),
    core.signature({ ...s, customRevision: 1 }),
  );
});
test("Change explanation compares captured before and after values", () => {
  assert.match(
    core.guidance(snapshot({ diameter: 0.64 }), "change", snapshot()).text,
    /20.28 mm 变为 10.14 mm/,
  );
  assert.match(core.guidance(snapshot(), "change").text, /还没有/);
});
test("Measurement checks handle missing points and rotated projection", () => {
  assert.match(core.guidance(snapshot(), "measure").text, /至少两点/);
  const s = snapshot({ kind: "double", rotation: 90 });
  s.marks = [
    { x: 0, y: 0, intensity: 1 },
    { x: 0, y: 10, intensity: 0.1 },
  ];
  assert.match(core.guidance(s, "measure").text, /投影间距为 10.000 mm/);
  assert.match(core.guidance(s, "measure").text, /任意两点不一定/);
});
test("Empty aperture has no misleading highlight", () => {
  const s = snapshot({ kind: "custom" });
  s.metrics.area = 0;
  const answer = core.guidance(s, "explain");
  assert.match(answer.text, /零光强/);
  assert.equal(answer.highlight, undefined);
});
test("Prediction evaluation distinguishes right, wrong, and missing answers", () => {
  assert.equal(core.evaluatePrediction("smaller").correct, true);
  assert.equal(core.evaluatePrediction("larger").correct, false);
  assert.equal(core.evaluatePrediction("same").correct, false);
  assert.throws(() => core.evaluatePrediction(null));
});
test("Natural language dialogue answers physics questions with live snapshot data", () => {
  const s = snapshot();
  const airy = core.answerQuestion(s, "为什么孔越小，光斑越大？");
  assert.match(airy.text, /20\.28 mm/);
  assert.match(airy.text, /1\.22 λL \/ D/);
  assert.equal(airy.highlight, "ring");
  assert.equal(airy.planId, "diameter");

  const wave = core.answerQuestion(s, "把绿光换成红光波长变长会怎样？");
  assert.match(wave.text, /成正比/);
  assert.equal(wave.planId, "wavelength");

  const doubleSlit = snapshot({ kind: "double" });
  const spacing = core.answerQuestion(doubleSlit, "双缝间距变小条纹会变疏还是变密？");
  assert.match(spacing.text, /17\.73 mm/);
  assert.equal(spacing.planId, "spacing");

  const gain = core.answerQuestion(s, "显示增益会改变测量的光强吗？");
  assert.match(gain.text, /线性相对光强/);

  const fallback = core.answerQuestion(s, "今天天气怎么样");
  assert.match(fallback.text, /本地物理规则/);
  assert.match(fallback.text, /20\.28 mm/);
});
test("Natural language control commands parse into validated comparison plans", () => {
  const s = snapshot();
  const cmd1 = core.answerQuestion(s, "把孔径调到 0.5 mm 看看");
  assert.ok(cmd1.customPlan);
  assert.equal(cmd1.customPlan.patch.diameter, 0.5);

  const cmd2 = core.answerQuestion(s, "把双缝间距减半对比一下");
  assert.ok(cmd2.customPlan);
  assert.equal(cmd2.customPlan.patch.kind, "double");
  assert.equal(cmd2.customPlan.patch.spacing, 0.15);

  const cmd3 = core.answerQuestion(s, "换成红光看看");
  assert.ok(cmd3.customPlan);
  assert.equal(cmd3.customPlan.patch.wavelength, 650);
});
test("Three-level stepped challenge evaluation and assessment summary", () => {
  assert.equal(core.challenges.length, 3);
  assert.equal(core.evaluatePrediction("smaller", 0).correct, true);
  assert.equal(core.evaluatePrediction("larger", 1).correct, true);
  assert.equal(core.evaluatePrediction("larger", 2).correct, true);
  assert.equal(core.evaluateReason("inverse", "larger", 1).correct, true);
  assert.equal(core.evaluateReason("direct", "larger", 2).correct, true);
  const summary = core.assessmentSummary([
    { done: true, predictionCorrect: true },
    { done: true, predictionCorrect: false },
    { done: true, predictionCorrect: true },
  ]);
  assert.equal(summary.completed, 3);
  assert.equal(summary.firstTry, 2);
  assert.match(summary.text, /双缝干涉周期/);
});
console.log(`Validated ${passed} assistant checks.`);
