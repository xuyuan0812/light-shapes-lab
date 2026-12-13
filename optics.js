(function (root) {
  "use strict";

  // This self-contained factory is shared by Node validation and the browser worker.
  function createOptics() {
    const MASK_SIZE = 256;
    const APERTURE_SPAN_MM = 1.28;
    const FFT_SIZE = 1024;
    const PI = Math.PI;

    function sinc(value) {
      return Math.abs(value) < 1e-9 ? 1 : Math.sin(value) / value;
    }

    // Rational approximation to J1, from the standard Numerical Recipes coefficients.
    function besselJ1(value) {
      const x = Math.abs(value);
      let answer;
      if (x < 8) {
        const y = x * x;
        const numerator =
          x *
          (72362614232 +
            y *
              (-7895059235 +
                y *
                  (242396853.1 +
                    y * (-2972611.439 + y * (15704.4826 + y * -30.16036606)))));
        const denominator =
          144725228442 +
          y *
            (2300535178 +
              y * (18583304.74 + y * (99447.43394 + y * (376.9991397 + y))));
        answer = numerator / denominator;
      } else {
        const z = 8 / x;
        const y = z * z;
        const phase = x - 2.356194491;
        const first =
          1 +
          y *
            (0.00183105 +
              y *
                (-0.00003516396496 +
                  y * (0.000002457520174 + y * -0.000000240337019)));
        const second =
          0.04687499995 +
          y *
            (-0.0002002690873 +
              y *
                (0.000008449199096 +
                  y * (-0.00000088228987 + y * 0.000000105787412)));
        answer =
          Math.sqrt(0.636619772 / x) *
          (Math.cos(phase) * first - z * Math.sin(phase) * second);
      }
      return value < 0 ? -answer : answer;
    }

    function slitCount(parameters) {
      if (parameters.kind === "double") return 2;
      if (parameters.kind === "grating") return parameters.count;
      return 1;
    }

    function rotatedCoordinates(x, y, angleDegrees) {
      const angle = (angleDegrees * PI) / 180;
      return [
        x * Math.cos(angle) + y * Math.sin(angle),
        -x * Math.sin(angle) + y * Math.cos(angle),
      ];
    }

    function apertureContains(parameters, x, y) {
      const point = rotatedCoordinates(x, y, parameters.rotation);
      if (parameters.kind === "circle") {
        return Math.hypot(point[0], point[1]) <= parameters.diameter / 2;
      }
      if (Math.abs(point[1]) > parameters.height / 2) return false;
      const count = slitCount(parameters);
      for (let index = 0; index < count; index++) {
        const center = (index - (count - 1) / 2) * parameters.spacing;
        if (Math.abs(point[0] - center) <= parameters.width / 2) return true;
      }
      return false;
    }

    function generateMask(parameters, size = MASK_SIZE, samples = 2) {
      const mask = new Float32Array(size * size);
      const step = APERTURE_SPAN_MM / size;
      for (let row = 0; row < size; row++) {
        for (let column = 0; column < size; column++) {
          let coverage = 0;
          for (let sy = 0; sy < samples; sy++) {
            for (let sx = 0; sx < samples; sx++) {
              const x = (column + (sx + 0.5) / samples - size / 2) * step;
              const y = (size / 2 - row - (sy + 0.5) / samples) * step;
              coverage += Number(apertureContains(parameters, x, y));
            }
          }
          mask[row * size + column] = coverage / (samples * samples);
        }
      }
      return mask;
    }

    function analyticIntensity(parameters, screenXmm, screenYmm) {
      const point = rotatedCoordinates(
        screenXmm,
        screenYmm,
        parameters.rotation,
      );
      // lambda [nm] * L [m] * 1e-3 gives lambda*L in mm^2.
      const scale = parameters.wavelength * parameters.distance * 1e-3;
      if (parameters.kind === "circle") {
        const argument =
          (PI * parameters.diameter * Math.hypot(point[0], point[1])) / scale;
        const amplitude =
          Math.abs(argument) < 1e-7 ? 1 : (2 * besselJ1(argument)) / argument;
        return amplitude * amplitude;
      }
      let amplitude =
        sinc((PI * parameters.width * point[0]) / scale) *
        sinc((PI * parameters.height * point[1]) / scale);
      const count = slitCount(parameters);
      const phase = (PI * parameters.spacing * point[0]) / scale;
      let interference = 0;
      for (let index = 0; index < count; index++) {
        interference += Math.cos(2 * (index - (count - 1) / 2) * phase);
      }
      amplitude *= interference / count;
      return amplitude * amplitude;
    }

    function fftLine(real, imaginary, start, stride, size) {
      for (let index = 1, reversed = 0; index < size; index++) {
        let bit = size >> 1;
        for (; reversed & bit; bit >>= 1) reversed ^= bit;
        reversed ^= bit;
        if (index < reversed) {
          const a = start + index * stride;
          const b = start + reversed * stride;
          [real[a], real[b]] = [real[b], real[a]];
          [imaginary[a], imaginary[b]] = [imaginary[b], imaginary[a]];
        }
      }
      for (let length = 2; length <= size; length *= 2) {
        const angle = (-2 * PI) / length;
        const stepReal = Math.cos(angle);
        const stepImaginary = Math.sin(angle);
        for (let block = 0; block < size; block += length) {
          let twiddleReal = 1;
          let twiddleImaginary = 0;
          for (let offset = 0; offset < length / 2; offset++) {
            const a = start + (block + offset) * stride;
            const b = a + (length / 2) * stride;
            const productReal =
              real[b] * twiddleReal - imaginary[b] * twiddleImaginary;
            const productImaginary =
              real[b] * twiddleImaginary + imaginary[b] * twiddleReal;
            real[b] = real[a] - productReal;
            imaginary[b] = imaginary[a] - productImaginary;
            real[a] += productReal;
            imaginary[a] += productImaginary;
            const nextReal =
              twiddleReal * stepReal - twiddleImaginary * stepImaginary;
            twiddleImaginary =
              twiddleReal * stepImaginary + twiddleImaginary * stepReal;
            twiddleReal = nextReal;
          }
        }
      }
    }

    function fftAperture(mask, maskSize = MASK_SIZE, fftSize = FFT_SIZE) {
      const real = new Float64Array(fftSize * fftSize);
      const imaginary = new Float64Array(real.length);
      const offset = (fftSize - maskSize) / 2;
      let sum = 0;
      let squaredSum = 0;
      for (let y = 0; y < maskSize; y++) {
        for (let x = 0; x < maskSize; x++) {
          const value = mask[y * maskSize + x];
          real[(y + offset) * fftSize + x + offset] = value;
          sum += value;
          squaredSum += value * value;
        }
      }
      for (let row = 0; row < fftSize; row++)
        fftLine(real, imaginary, row * fftSize, 1, fftSize);
      for (let column = 0; column < fftSize; column++)
        fftLine(real, imaginary, column, fftSize, fftSize);
      const intensity = new Float64Array(real.length);
      let spectralEnergy = 0;
      for (let index = 0; index < real.length; index++) {
        const raw =
          real[index] * real[index] + imaginary[index] * imaginary[index];
        spectralEnergy += raw;
        intensity[index] = sum ? raw / (sum * sum) : 0;
      }
      return {
        intensity,
        size: fftSize,
        maskSize,
        area: sum * Math.pow(APERTURE_SPAN_MM / maskSize, 2),
        inputEnergy: squaredSum,
        spectralEnergy: spectralEnergy / (fftSize * fftSize),
      };
    }

    function sampleSpectrum(spectrum, parameters, screenXmm, screenYmm) {
      const point = rotatedCoordinates(
        screenXmm,
        screenYmm,
        parameters.rotation,
      );
      const scale = parameters.wavelength * parameters.distance * 1e-3;
      const step = APERTURE_SPAN_MM / spectrum.maskSize;
      const fx = (point[0] / scale) * step;
      const fy = (-point[1] / scale) * step;
      if (Math.abs(fx) >= 0.5 || Math.abs(fy) >= 0.5) return 0;
      const size = spectrum.size;
      const x = (fx * size + size) % size;
      const y = (fy * size + size) % size;
      const x0 = Math.floor(x);
      const y0 = Math.floor(y);
      const x1 = (x0 + 1) % size;
      const y1 = (y0 + 1) % size;
      const tx = x - x0;
      const ty = y - y0;
      const values = spectrum.intensity;
      return (
        (values[y0 * size + x0] * (1 - tx) + values[y0 * size + x1] * tx) *
          (1 - ty) +
        (values[y1 * size + x0] * (1 - tx) + values[y1 * size + x1] * tx) * ty
      );
    }

    function apertureMetrics(parameters, customMask) {
      let area;
      let radius;
      if (parameters.kind === "custom") {
        let sum = 0;
        radius = 0;
        for (let index = 0; index < customMask.length; index++) {
          sum += customMask[index];
          if (customMask[index] > 0) {
            const x =
              (((index % MASK_SIZE) + 0.5 - MASK_SIZE / 2) * APERTURE_SPAN_MM) /
              MASK_SIZE;
            const y =
              ((Math.floor(index / MASK_SIZE) + 0.5 - MASK_SIZE / 2) *
                APERTURE_SPAN_MM) /
              MASK_SIZE;
            radius = Math.max(radius, Math.hypot(x, y));
          }
        }
        area = sum * Math.pow(APERTURE_SPAN_MM / MASK_SIZE, 2);
      } else if (parameters.kind === "circle") {
        area = PI * Math.pow(parameters.diameter / 2, 2);
        radius = parameters.diameter / 2;
      } else {
        const extent =
          (slitCount(parameters) - 1) * parameters.spacing + parameters.width;
        area = slitCount(parameters) * parameters.width * parameters.height;
        radius = Math.hypot(extent / 2, parameters.height / 2);
      }
      const fresnelNumber =
        (radius * radius) /
        (parameters.wavelength * parameters.distance * 1e-3);
      return { area, radius, fresnelNumber };
    }

    function renderField(parameters, customMask, size = 512, existingSpectrum) {
      const spectrum =
        parameters.kind === "custom"
          ? existingSpectrum || fftAperture(customMask)
          : null;
      const evaluate = spectrum
        ? (x, y) => sampleSpectrum(spectrum, parameters, x, y)
        : (x, y) => analyticIntensity(parameters, x, y);
      const field = new Float32Array(size * size);
      const profile = new Float64Array(size + 1);
      for (let row = 0; row < size; row++) {
        const y = (0.5 - (row + 0.5) / size) * parameters.fieldWidth;
        for (let column = 0; column < size; column++) {
          const x = ((column + 0.5) / size - 0.5) * parameters.fieldWidth;
          field[row * size + column] = evaluate(x, y);
        }
      }
      for (let index = 0; index <= size; index++) {
        const x = (index / size - 0.5) * parameters.fieldWidth;
        profile[index] = evaluate(x, parameters.sliceY || 0);
      }
      return {
        field,
        profile,
        size,
        metrics: apertureMetrics(parameters, customMask),
        spectrum,
      };
    }

    return {
      MASK_SIZE,
      APERTURE_SPAN_MM,
      FFT_SIZE,
      sinc,
      besselJ1,
      analyticIntensity,
      generateMask,
      fftAperture,
      sampleSpectrum,
      apertureMetrics,
      renderField,
    };
  }

  root.createOptics = createOptics;
  root.Optics = createOptics();
  if (typeof module !== "undefined" && module.exports)
    module.exports = root.Optics;
})(typeof globalThis !== "undefined" ? globalThis : this);
