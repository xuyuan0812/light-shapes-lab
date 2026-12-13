const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const optics = require("../optics.js");

const base = {
  kind: "single",
  width: 0.08,
  spacing: 0.3,
  count: 4,
  height: 0.48,
  diameter: 0.32,
  rotation: 0,
  wavelength: 532,
  distance: 10,
  fieldWidth: 200,
};
const checks = [];
function check(name, execute) {
  const details = execute();
  checks.push({ name, passed: true, ...details });
  console.log(`PASS ${name}${details ? ` ${JSON.stringify(details)}` : ""}`);
}
function close(actual, expected, tolerance = 1e-9) {
  assert.ok(
    Math.abs(actual - expected) < tolerance,
    `${actual} differs from ${expected} by ${Math.abs(actual - expected)}`,
  );
}

check("Single-slit first minimum and inverse-width scaling", () => {
  const firstMinimum = (base.wavelength * base.distance * 1e-3) / base.width;
  close(optics.analyticIntensity(base, firstMinimum, 0), 0);
  close(
    optics.analyticIntensity(
      { ...base, width: base.width * 2 },
      firstMinimum / 2,
      0,
    ),
    0,
  );
  close(optics.analyticIntensity(base, 0, 0), 1);
  return { firstMinimumMm: firstMinimum };
});
check("Double-slit destructive interference and fringe period", () => {
  const p = { ...base, kind: "double" };
  const period = (p.wavelength * p.distance * 1e-3) / p.spacing;
  close(optics.analyticIntensity(p, period / 2, 0), 0);
  close(
    optics.analyticIntensity(p, period, 0),
    optics.sinc((Math.PI * p.width) / p.spacing) ** 2,
  );
  return { periodMm: period };
});
check("Grating principal maximum and narrower principal peak", () => {
  const p = { ...base, kind: "grating", spacing: 0.2 };
  const period = (p.wavelength * p.distance * 1e-3) / p.spacing;
  close(
    optics.analyticIntensity(p, period, 0),
    optics.sinc((Math.PI * p.width) / p.spacing) ** 2,
  );
  close(optics.analyticIntensity(p, period / p.count, 0), 0);
});
check("Circular aperture Airy first zero and radial symmetry", () => {
  const p = { ...base, kind: "circle" };
  const firstZero =
    ((3.8317059702075125 / Math.PI) * p.wavelength * p.distance * 1e-3) /
    p.diameter;
  close(optics.analyticIntensity(p, firstZero, 0), 0, 1e-12);
  close(
    optics.analyticIntensity(p, 13, 17),
    optics.analyticIntensity(p, 17, 13),
  );
  return { firstDarkRingRadiusMm: firstZero };
});
check("Rotation and wavelength / distance similarity", () => {
  close(
    optics.analyticIntensity({ ...base, rotation: 90 }, 4, 17),
    optics.analyticIntensity(base, 17, -4),
  );
  close(
    optics.analyticIntensity({ ...base, wavelength: 638.4 }, 12, 6),
    optics.analyticIntensity(base, 10, 5),
  );
  close(
    optics.analyticIntensity({ ...base, distance: 20 }, 20, 10),
    optics.analyticIntensity(base, 10, 5),
  );
});

for (const kind of ["single", "double", "grating", "circle"]) {
  check(
    `${kind} numerical FFT agrees with independent analytic expression`,
    () => {
      const p = { ...base, kind, spacing: kind === "grating" ? 0.2 : 0.3 };
      const mask = optics.generateMask(p, 256, 4);
      const spectrum = optics.fftAperture(mask);
      let maximumAbsoluteError = 0;
      for (let x = -80; x <= 80; x += 1.25) {
        const expected = optics.analyticIntensity(p, x, 0);
        const actual = optics.sampleSpectrum(spectrum, p, x, 0);
        maximumAbsoluteError = Math.max(
          maximumAbsoluteError,
          Math.abs(actual - expected),
        );
      }
      assert.ok(
        maximumAbsoluteError < 0.012,
        `${kind} error ${maximumAbsoluteError}`,
      );
      const relativeEnergyError =
        Math.abs(spectrum.inputEnergy - spectrum.spectralEnergy) /
        spectrum.inputEnergy;
      assert.ok(relativeEnergyError < 1e-10);
      return {
        maximumAbsoluteError,
        parsevalRelativeError: relativeEnergyError,
      };
    },
  );
}

check("Sampling convergence for a non-grid-aligned slit", () => {
  const p = { ...base, width: 0.073 };
  function errorAtResolution(size) {
    const spectrum = optics.fftAperture(
      optics.generateMask(p, size, 4),
      size,
      size * 4,
    );
    let squaredError = 0;
    for (let x = 0; x <= 100; x += 2) {
      const difference =
        optics.sampleSpectrum(spectrum, p, x, 0) -
        optics.analyticIntensity(p, x, 0);
      squaredError += difference * difference;
    }
    return Math.sqrt(squaredError / 51);
  }
  const coarse = errorAtResolution(128),
    fine = errorAtResolution(256);
  assert.ok(fine < coarse);
  return { rmsError128: coarse, rmsError256: fine };
});

check("Custom aperture translation preserves far-field intensity", () => {
  const size = 64;
  const mask = new Float32Array(size * size);
  const moved = new Float32Array(mask.length);
  for (let y = 20; y < 34; y++) {
    for (let x = 24; x < 31; x++) {
      mask[y * size + x] = 1;
      moved[(y + 6) * size + x + 4] = 1;
    }
  }
  const first = optics.fftAperture(mask, size, 256);
  const second = optics.fftAperture(moved, size, 256);
  let maxError = 0;
  for (let index = 0; index < first.intensity.length; index++) {
    maxError = Math.max(
      maxError,
      Math.abs(first.intensity[index] - second.intensity[index]),
    );
  }
  assert.ok(maxError < 1e-12);
  return { maximumAbsoluteError: maxError };
});
check("Odd screen sampling includes the normalized central maximum", () => {
  const p = { ...base, kind: "custom" };
  const mask = optics.generateMask({ ...base, kind: "double" });
  const result = optics.renderField(p, mask, 513);
  close(result.field[256 * 513 + 256], 1, 1e-7);
  return { centralIntensity: result.field[256 * 513 + 256] };
});

check("Empty aperture returns finite zero intensity", () => {
  const p = { ...base, kind: "custom" };
  const result = optics.renderField(p, new Float32Array(256 * 256), 32);
  assert.ok(result.field.every((value) => value === 0));
  assert.equal(result.metrics.area, 0);
});
check("Custom field remains finite across wavelength and screen ranges", () => {
  const mask = optics.generateMask({ ...base, kind: "double" });
  const spectrum = optics.fftAperture(mask);
  for (const wavelength of [400, 700]) {
    for (const distance of [5, 30]) {
      const result = optics.renderField(
        { ...base, kind: "custom", wavelength, distance, fieldWidth: 480 },
        mask,
        64,
        spectrum,
      );
      assert.ok(
        result.field.every(
          (value) => Number.isFinite(value) && value >= 0 && value <= 1.00001,
        ),
      );
    }
  }
});

const report = {
  generatedAt: new Date().toISOString(),
  total: checks.length,
  passed: checks.length,
  scope: "Offline mathematical and numerical validation, simulation only",
  checks,
};
fs.mkdirSync(path.join(__dirname, "../docs"), { recursive: true });
fs.writeFileSync(
  path.join(__dirname, "../docs/physics-validation.json"),
  JSON.stringify(report, null, 2),
);
console.log(`Validated ${checks.length} physics checks.`);
