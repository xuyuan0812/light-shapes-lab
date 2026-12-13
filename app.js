(() => {
  "use strict";

  const $ = (id) => document.getElementById(id);
  const defaults = {
    kind: "circle",
    width: 0.08,
    spacing: 0.3,
    count: 4,
    height: 0.48,
    diameter: 0.32,
    rotation: 0,
    wavelength: 532,
    distance: 10,
    fieldWidth: 200,
    gain: 3,
    sliceY: 0,
  };
  const names = {
    single: "单缝衍射",
    double: "双缝干涉",
    grating: "多缝光栅",
    circle: "圆孔衍射",
    custom: "自由光阑",
  };
  const parameters = { ...defaults };
  const parameterNames = Object.keys(defaults).filter((key) => $(key));
  let customMask = Optics.generateMask(defaults);
  let customRevision = 0;
  let result = null;
  let computedParameters = { ...parameters };
  let comparison = null;
  let marks = [];
  let probe = { x: 0, y: 0 };
  let erase = false;
  let drawing = false;
  let previousPoint = null;
  let undoStack = [];
  let requestSequence = 0;
  let activeRequest = 0;
  let queuedRequest = null;
  let drawingTimer;
  let toastTimer;
  let worker;
  let assistantHighlight = null;
  let completedRevision = 0;
  let assistantLocked = false;
  const keyboardPen = { x: 128, y: 128 };
  const apertureCanvas = $("apertureCanvas");
  const screenCanvas = $("screenCanvas");
  const profileCanvas = $("profileCanvas");
  const fieldImage = document.createElement("canvas");
  fieldImage.width = 512;
  fieldImage.height = 512;

  const workerProgram = `
    const Optics = (${createOptics.toString()})();
    let cachedSpectrum = null;
    let cachedRevision = -1;
    self.onmessage = ({ data }) => {
      try {
        const started = performance.now();
        if (data.parameters.kind === 'custom' && data.revision !== cachedRevision) {
          cachedSpectrum = Optics.fftAperture(data.mask);
          cachedRevision = data.revision;
        }
        const result = Optics.renderField(data.parameters, data.mask, 513, cachedSpectrum);
        const response = { id: data.id, parameters: data.parameters, field: result.field,
          profile: result.profile, metrics: result.metrics, size: result.size,
          milliseconds: performance.now() - started };
        self.postMessage(response, [response.field.buffer, response.profile.buffer]);
      } catch (error) {
        self.postMessage({ id: data.id, error: error.message });
      }
    };
  `;

  function toast(message) {
    $("toast").textContent = message;
    $("toast").hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => {
      $("toast").hidden = true;
    }, 3200);
  }

  function createWorker() {
    try {
      const url = URL.createObjectURL(
        new Blob([workerProgram], { type: "text/javascript" }),
      );
      worker = new Worker(url);
      URL.revokeObjectURL(url);
      worker.onmessage = ({ data }) => {
        activeRequest = 0;
        if (data.id === requestSequence) receiveCalculation(data);
        if (queuedRequest) dispatchCalculation();
      };
      worker.onerror = () => {
        worker.terminate();
        worker = null;
        activeRequest = 0;
        toast("已切换到兼容计算模式");
        scheduleCalculation(false);
      };
    } catch (error) {
      worker = null;
    }
  }

  function dispatchCalculation() {
    const request = queuedRequest;
    queuedRequest = null;
    activeRequest = request.id;
    if (worker) {
      worker.postMessage(request);
      return;
    }
    setTimeout(() => {
      try {
        const started = performance.now();
        const calculated = Optics.renderField(
          request.parameters,
          request.mask,
          513,
        );
        receiveCalculation({
          ...calculated,
          parameters: request.parameters,
          id: request.id,
          milliseconds: performance.now() - started,
        });
      } catch (error) {
        receiveCalculation({ id: request.id, error: error.message });
      }
      activeRequest = 0;
      if (queuedRequest) dispatchCalculation();
    }, 0);
  }

  function scheduleCalculation(clearMeasurements = true) {
    assistantHighlight = null;
    $("clearHighlightButton").hidden = true;
    if (clearMeasurements) {
      marks = [];
      updateMeasurements();
    }
    requestSequence++;
    queuedRequest = {
      id: requestSequence,
      parameters: { ...parameters },
      mask: customMask.slice(),
      revision: customRevision,
    };
    $("calculationStatus").textContent = "正在计算光强分布…";
    $("markButton").disabled = true;
    $("compareButton").disabled = true;
    $("exportButton").disabled = true;
    document.dispatchEvent(new CustomEvent("lightlab:busy"));
    if (!activeRequest) dispatchCalculation();
  }

  function receiveCalculation(data) {
    if (data.id !== requestSequence) return;
    if (data.error) {
      $("calculationStatus").textContent = `计算失败 · ${data.error}`;
      toast("计算未完成，请重置实验后重试");
      document.dispatchEvent(
        new CustomEvent("lightlab:error", { detail: data.error }),
      );
      return;
    }
    result = data;
    computedParameters = data.parameters;
    completedRevision = customRevision;
    $("calculationStatus").textContent =
      `${parameters.kind === "custom" ? "1024² FFT" : "解析计算"} · ${data.milliseconds.toFixed(0)} ms · 仿真数据`;
    $("markButton").disabled = data.metrics.area === 0;
    $("compareButton").disabled = false;
    $("exportButton").disabled = false;
    updateReadings();
    colorizeField();
    drawScreen();
    drawProfile();
    updateProbe();
    document.dispatchEvent(new CustomEvent("lightlab:change"));
  }

  function updateForm() {
    const multiple =
      parameters.kind === "double" || parameters.kind === "grating";
    const count = parameters.kind === "grating" ? parameters.count : 2;
    const minSpacing = Math.round((parameters.width + 0.01) / 0.005) * 0.005;
    const maxSpacing =
      Math.floor(
        Math.min(0.5, (0.88 - parameters.width) / (count - 1)) / 0.005,
      ) * 0.005;
    $("spacing").min = minSpacing.toFixed(3);
    $("spacing").max = maxSpacing.toFixed(3);
    if (multiple)
      parameters.spacing = Math.max(
        minSpacing,
        Math.min(maxSpacing, parameters.spacing),
      );
    document.querySelectorAll("[data-kind]").forEach((button) => {
      button.setAttribute(
        "aria-pressed",
        String(button.dataset.kind === parameters.kind),
      );
    });
    document.querySelectorAll("[data-for]").forEach((element) => {
      const group = element.dataset.for;
      const visible =
        group === "slit"
          ? ["single", "double", "grating"].includes(parameters.kind)
          : group === "multiple"
            ? multiple
            : group === parameters.kind;
      element.hidden = !visible;
    });
    $("drawTools").hidden = parameters.kind !== "custom";
    $("experimentTitle").textContent = names[parameters.kind];
    if ($("experimentMenuLabel")) {
      $("experimentMenuLabel").textContent = names[parameters.kind];
    }
    const expHeader = $("apertureStage")?.parentElement;
    if (expHeader) {
      expHeader.classList.toggle("custom-expanded", parameters.kind === "custom");
    }
    const primaryControl = $("primaryControl");
    const moreDrawer = $("moreParamsDrawer");
    const primaryHint = $("primaryHint");
    if (primaryControl && moreDrawer) {
      const primaryKey =
        parameters.kind === "circle"
          ? "diameter"
          : parameters.kind === "single"
            ? "width"
            : parameters.kind === "double" || parameters.kind === "grating"
              ? "spacing"
              : null;
      const hints = {
        circle: "拖动改变孔径，观察中央亮斑大小变化",
        single: "拖动改变缝宽，观察中央亮纹宽窄变化",
        double: "拖动改变缝间距，观察干涉条纹疏密变化",
        grating: "拖动改变缝间距，观察主极大间距变化",
      };
      ["diameter", "width", "spacing", "count", "height", "rotation"].forEach(
        (key) => {
          const wrap = $(key)?.closest(".parameter");
          if (!wrap) return;
          if (key === primaryKey) {
            primaryControl.insertBefore(wrap, primaryHint);
          } else {
            moreDrawer.appendChild(wrap);
          }
        },
      );
      primaryControl.hidden = parameters.kind === "custom";
      if (primaryHint && hints[parameters.kind]) {
        primaryHint.textContent = hints[parameters.kind];
      }
      const moreSummary = $("moreParamsSummary");
      if (moreSummary) {
        if (parameters.kind === "double") {
          moreSummary.textContent = `a=${parameters.width.toFixed(2)} · 旋转 ${parameters.rotation}°`;
        } else if (parameters.kind === "grating") {
          moreSummary.textContent = `N=${parameters.count} · 旋转 ${parameters.rotation}°`;
        } else {
          moreSummary.textContent = `旋转 ${parameters.rotation}°`;
        }
      }
    }
    if ($("sourceSummaryText")) {
      $("sourceSummaryText").textContent =
        `${parameters.wavelength} nm · ${parameters.distance.toFixed(1)} m`;
    }
    if ($("sourceWaveDot")) {
      const [r, g, b] = wavelengthColor(parameters.wavelength);
      $("sourceWaveDot").style.setProperty(
        "--dot",
        `rgb(${Math.round(r)}, ${Math.round(g)}, ${Math.round(b)})`,
      );
    }
    document.querySelectorAll("[data-wave]").forEach((button) => {
      button.classList.toggle(
        "active-wave",
        Number(button.dataset.wave) === parameters.wavelength,
      );
    });
    for (const name of parameterNames) {
      $(name).value = parameters[name];
      let label = String(parameters[name]);
      if (["width", "spacing"].includes(name))
        label = `${parameters[name].toFixed(3)} mm`;
      if (["height", "diameter"].includes(name))
        label = `${parameters[name].toFixed(2)} mm`;
      if (name === "rotation") label = `${parameters[name]}°`;
      if (name === "wavelength") label = `${parameters[name]} nm`;
      if (name === "distance") label = `${parameters[name].toFixed(1)} m`;
      if (name === "fieldWidth") label = `${parameters[name]} mm`;
      if (name === "gain") label = parameters[name].toFixed(1);
      $(`${name}Value`).textContent = label;
    }
    $("undoButton").disabled = undoStack.length === 0;
    drawAperture();
  }

  function updateReadings() {
    const p = computedParameters;
    const scale = p.wavelength * p.distance * 1e-3;
    let label = "水平第一暗纹距离";
    let value = scale / p.width;
    let formula = "x₁ = λL / a";
    if (p.kind === "circle") {
      label = "第一暗环半径";
      value = (1.219669891 * scale) / p.diameter;
      formula = "r₁ ≈ 1.22 λL / D";
    } else if (p.kind === "double" || p.kind === "grating") {
      label = p.kind === "double" ? "干涉因子条纹间距" : "相邻主极大间距";
      value = scale / p.spacing;
      formula = "Δx = λL / d";
    }
    if (p.kind === "custom") {
      label = "光阑采样精度";
      value = 5;
      formula = "256² 光阑 · 1024² 零填充";
    } else if (p.rotation !== 0 && p.kind !== "circle") {
      formula += " · 沿旋转后的局部横轴";
    }
    $("theoryLabel").textContent = label;
    $("theoryValue").textContent =
      p.kind === "custom" ? "5 μm" : `${value.toFixed(2)} mm`;
    $("theoryFormula").textContent = formula;
    $("areaValue").textContent = `${result.metrics.area.toFixed(4)} mm²`;
    $("fresnelValue").textContent = result.metrics.fresnelNumber.toFixed(4);
    $("modelStatus").textContent =
      result.metrics.fresnelNumber <= 0.1
        ? "满足远场教学提示阈值"
        : "远场近似偏差可能增大";
    const warningText =
      result.metrics.area === 0
        ? "光阑完全遮光，可用画笔添加透光区域"
        : result.metrics.fresnelNumber > 0.1
          ? "建议增大屏距或缩小光阑，使 Nꜰ ≤ 0.1"
          : "";
    $("modelWarning").textContent = warningText;
    $("modelWarning").hidden = !warningText;
    $("screenScale").textContent = `${p.fieldWidth} × ${p.fieldWidth} mm`;
    updateComparisonDiff();
  }

  function apertureViewSpan() {
    if (parameters.kind !== "custom") return Optics.APERTURE_SPAN_MM;
    const angle = (parameters.rotation * Math.PI) / 180;
    return (
      Optics.APERTURE_SPAN_MM *
      (Math.abs(Math.cos(angle)) + Math.abs(Math.sin(angle)))
    );
  }

  function drawAperture() {
    const context = apertureCanvas.getContext("2d");
    const size = apertureCanvas.width;
    const span = apertureViewSpan();
    context.fillStyle = "#071015";
    context.fillRect(0, 0, size, size);
    context.strokeStyle = "#1b2e37";
    context.lineWidth = 1;
    for (let index = 1; index < 8; index++) {
      const coordinate = (index * size) / 8;
      context.beginPath();
      context.moveTo(coordinate, 0);
      context.lineTo(coordinate, size);
      context.stroke();
      context.beginPath();
      context.moveTo(0, coordinate);
      context.lineTo(size, coordinate);
      context.stroke();
    }
    const mask =
      parameters.kind === "custom"
        ? customMask
        : Optics.generateMask(parameters);
    const raster = document.createElement("canvas");
    raster.width = Optics.MASK_SIZE;
    raster.height = Optics.MASK_SIZE;
    const rasterContext = raster.getContext("2d");
    const pixels = rasterContext.createImageData(raster.width, raster.height);
    for (let index = 0; index < mask.length; index++) {
      pixels.data[index * 4] = 224;
      pixels.data[index * 4 + 1] = 255;
      pixels.data[index * 4 + 2] = 242;
      pixels.data[index * 4 + 3] = Math.round(mask[index] * 255);
    }
    rasterContext.putImageData(pixels, 0, 0);
    context.save();
    context.translate(size / 2, size / 2);
    if (parameters.kind === "custom")
      context.rotate((-parameters.rotation * Math.PI) / 180);
    const displaySize = (size * Optics.APERTURE_SPAN_MM) / span;
    context.imageSmoothingEnabled = false;
    context.drawImage(
      raster,
      -displaySize / 2,
      -displaySize / 2,
      displaySize,
      displaySize,
    );
    context.restore();
    if (
      parameters.kind === "custom" &&
      document.activeElement === apertureCanvas
    ) {
      const localX =
        (keyboardPen.x / Optics.MASK_SIZE - 0.5) * Optics.APERTURE_SPAN_MM;
      const localY =
        (0.5 - keyboardPen.y / Optics.MASK_SIZE) * Optics.APERTURE_SPAN_MM;
      const angle = (parameters.rotation * Math.PI) / 180;
      const x = localX * Math.cos(angle) - localY * Math.sin(angle);
      const y = localX * Math.sin(angle) + localY * Math.cos(angle);
      context.strokeStyle = "#f3c787";
      context.lineWidth = 2;
      context.beginPath();
      context.arc(
        (x / span + 0.5) * size,
        (0.5 - y / span) * size,
        ((Number($("brush").value) / span) * size) / 2,
        0,
        Math.PI * 2,
      );
      context.stroke();
    }
    document.querySelector(".aperture-scale").textContent =
      `${span.toFixed(2)} × ${span.toFixed(2)} mm`;
  }

  function wavelengthColor(wavelength) {
    let red = 0,
      green = 0,
      blue = 0;
    if (wavelength < 440) {
      red = (440 - wavelength) / 60;
      blue = 1;
    } else if (wavelength < 490) {
      green = (wavelength - 440) / 50;
      blue = 1;
    } else if (wavelength < 510) {
      green = 1;
      blue = (510 - wavelength) / 20;
    } else if (wavelength < 580) {
      red = (wavelength - 510) / 70;
      green = 1;
    } else if (wavelength < 645) {
      red = 1;
      green = (645 - wavelength) / 65;
    } else red = 1;
    return [red, green, blue].map((channel) =>
      Math.round(255 * Math.pow(channel, 0.8)),
    );
  }

  function colorize(field, size, canvas, wavelength, gain) {
    canvas.width = size;
    canvas.height = size;
    const context = canvas.getContext("2d");
    const pixels = context.createImageData(size, size);
    const color = wavelengthColor(wavelength);
    const multiplier = Math.pow(10, gain) - 1;
    for (let index = 0; index < field.length; index++) {
      const intensity = Math.max(0, Math.min(1, field[index]));
      const level =
        multiplier > 0
          ? Math.log1p(intensity * multiplier) / Math.log1p(multiplier)
          : intensity;
      const highlight = Math.pow(level, 9) * 0.55;
      pixels.data[index * 4] =
        3 + (color[0] * level + (255 - color[0]) * highlight) * 0.98;
      pixels.data[index * 4 + 1] =
        8 + (color[1] * level + (255 - color[1]) * highlight) * 0.96;
      pixels.data[index * 4 + 2] =
        11 + (color[2] * level + (255 - color[2]) * highlight) * 0.95;
      pixels.data[index * 4 + 3] = 255;
    }
    context.putImageData(pixels, 0, 0);
  }

  function colorizeField() {
    if (result)
      colorize(
        result.field,
        result.size,
        fieldImage,
        computedParameters.wavelength,
        parameters.gain,
      );
  }

  function screenPlot() {
    const scale = screenCanvas.width / Math.max(1, screenCanvas.clientWidth);
    return {
      left: 44 * scale,
      top: 38 * scale,
      size: screenCanvas.width - 82 * scale,
      scale,
    };
  }

  function drawScreen() {
    if (!result) return;
    const context = screenCanvas.getContext("2d");
    const plot = screenPlot();
    const width = computedParameters.fieldWidth;
    context.fillStyle = "#03090c";
    context.fillRect(0, 0, screenCanvas.width, screenCanvas.height);
    context.imageSmoothingEnabled = true;
    context.drawImage(fieldImage, plot.left, plot.top, plot.size, plot.size);
    context.font = `${11 * plot.scale}px "Segoe UI", sans-serif`;
    if ($("gridToggle").checked) {
      for (let index = 0; index <= 4; index++) {
        const offset = (index / 4) * plot.size;
        context.strokeStyle = index === 2 ? "#95b8c035" : "#91a6af1a";
        context.lineWidth = 1;
        context.beginPath();
        context.moveTo(plot.left + offset, plot.top);
        context.lineTo(plot.left + offset, plot.top + plot.size);
        context.stroke();
        context.beginPath();
        context.moveTo(plot.left, plot.top + offset);
        context.lineTo(plot.left + plot.size, plot.top + offset);
        context.stroke();
        context.fillStyle = "#a2b9c2";
        context.textAlign = "center";
        context.fillText(
          ((index / 4 - 0.5) * width).toFixed(0),
          plot.left + offset,
          plot.top + plot.size + 20 * plot.scale,
        );
        context.textAlign = "right";
        context.fillText(
          ((0.5 - index / 4) * width).toFixed(0),
          plot.left - 8 * plot.scale,
          plot.top + offset + 4 * plot.scale,
        );
      }
      const y = plot.top + (0.5 - probe.y / width) * plot.size;
      context.strokeStyle = "#d1e7ee88";
      context.setLineDash([5, 6]);
      context.beginPath();
      context.moveTo(plot.left, y);
      context.lineTo(plot.left + plot.size, y);
      context.stroke();
      context.setLineDash([]);
      context.fillStyle = "#b2c4cd";
      context.textAlign = "right";
      context.fillText(
        "x / mm",
        plot.left + plot.size,
        plot.top + plot.size + 37 * plot.scale,
      );
      context.save();
      context.translate(11 * plot.scale, plot.top + plot.size / 2);
      context.rotate(-Math.PI / 2);
      context.textAlign = "center";
      context.fillText("y / mm", 0, 0);
      context.restore();
    }
    const x = plot.left + (probe.x / width + 0.5) * plot.size;
    const y = plot.top + (0.5 - probe.y / width) * plot.size;
    context.strokeStyle = "#e0f4fa";
    context.lineWidth = 1.4;
    context.beginPath();
    context.arc(x, y, 4 * plot.scale, 0, Math.PI * 2);
    context.stroke();
    marks.forEach((mark, index) => {
      const markX = plot.left + (mark.x / width + 0.5) * plot.size;
      const markY = plot.top + (0.5 - mark.y / width) * plot.size;
      if (
        markX < plot.left ||
        markX > plot.left + plot.size ||
        markY < plot.top ||
        markY > plot.top + plot.size
      )
        return;
      context.fillStyle = "#f3c787";
      context.beginPath();
      context.arc(markX, markY, 2.5 * plot.scale, 0, Math.PI * 2);
      context.fill();
      context.textAlign = "left";
      context.fillText(
        String(index + 1),
        markX + 8 * plot.scale,
        markY - 8 * plot.scale,
      );
    });
    if (assistantHighlight) {
      const { type, value, label } = assistantHighlight;
      const centerX = plot.left + plot.size / 2,
        centerY = plot.top + plot.size / 2;
      const pixels = (value / width) * plot.size;
      context.save();
      context.beginPath();
      context.rect(plot.left, plot.top, plot.size, plot.size);
      context.clip();
      context.translate(centerX, centerY);
      context.rotate((-computedParameters.rotation * Math.PI) / 180);
      context.strokeStyle = "#f3c787";
      context.lineWidth = 1.5 * plot.scale;
      context.setLineDash([5 * plot.scale, 4 * plot.scale]);
      if (type === "ring") {
        context.beginPath();
        context.arc(0, 0, pixels, 0, Math.PI * 2);
        context.stroke();
      } else {
        [-1, 1].forEach((sign) => {
          context.beginPath();
          context.moveTo(sign * pixels, -plot.size);
          context.lineTo(sign * pixels, plot.size);
          context.stroke();
        });
      }
      context.restore();
      context.fillStyle = "#f3c787";
      context.font = `${11 * plot.scale}px "Microsoft YaHei", sans-serif`;
      context.textAlign = "left";
      context.fillText(
        label,
        plot.left + 8 * plot.scale,
        plot.top + 19 * plot.scale,
      );
    }
  }

  function sampledIntensity(x, y) {
    if (!result) return 0;
    const p = computedParameters;
    if (p.kind !== "custom") return Optics.analyticIntensity(p, x, y);
    const size = result.size;
    const u = Math.max(
      0,
      Math.min(size - 1, (x / p.fieldWidth + 0.5) * size - 0.5),
    );
    const v = Math.max(
      0,
      Math.min(size - 1, (0.5 - y / p.fieldWidth) * size - 0.5),
    );
    const x0 = Math.floor(u),
      y0 = Math.floor(v);
    const x1 = Math.min(x0 + 1, size - 1),
      y1 = Math.min(y0 + 1, size - 1);
    const tx = u - x0,
      ty = v - y0;
    const field = result.field;
    return (
      (field[y0 * size + x0] * (1 - tx) + field[y0 * size + x1] * tx) *
        (1 - ty) +
      (field[y1 * size + x0] * (1 - tx) + field[y1 * size + x1] * tx) * ty
    );
  }

  function currentProfile() {
    return Array.from({ length: 513 }, (_, index) =>
      sampledIntensity(
        (index / 512 - 0.5) * computedParameters.fieldWidth,
        probe.y,
      ),
    );
  }

  function chartPlot() {
    const ratio = window.devicePixelRatio || 1;
    return {
      left: 44 * ratio,
      top: 24 * ratio,
      width: profileCanvas.width - 82 * ratio,
      height: profileCanvas.height - 54 * ratio,
    };
  }

  function drawProfile() {
    if (!result) return;
    const ratio = window.devicePixelRatio || 1;
    profileCanvas.width = Math.round(profileCanvas.clientWidth * ratio);
    profileCanvas.height = Math.round(profileCanvas.clientHeight * ratio);
    const context = profileCanvas.getContext("2d");
    const plot = chartPlot();
    const width = computedParameters.fieldWidth;
    context.clearRect(0, 0, profileCanvas.width, profileCanvas.height);
    context.font = `${12 * ratio}px "Segoe UI", sans-serif`;
    for (let index = 0; index <= 4; index++) {
      const y = plot.top + (index / 4) * plot.height;
      context.strokeStyle = "#2c424d";
      context.lineWidth = 1;
      context.beginPath();
      context.moveTo(plot.left, y);
      context.lineTo(plot.left + plot.width, y);
      context.stroke();
      context.fillStyle = "#a3b6bf";
      context.textAlign = "right";
      context.fillText(
        (1 - index / 4).toFixed(2),
        plot.left - 9 * ratio,
        y + 4 * ratio,
      );
      const x = plot.left + (index / 4) * plot.width;
      context.textAlign = "center";
      context.fillText(
        ((index / 4 - 0.5) * width).toFixed(0),
        x,
        plot.top + plot.height + 22 * ratio,
      );
    }
    context.fillStyle = "#a3b6bf";
    context.textAlign = "left";
    context.fillText("I / I(0)", plot.left, 16 * ratio);
    context.textAlign = "right";
    context.fillText("x / mm", plot.left + plot.width, 16 * ratio);
    function line(values, fieldWidth, color, dashed) {
      context.save();
      context.beginPath();
      context.rect(plot.left, plot.top, plot.width, plot.height);
      context.clip();
      context.strokeStyle = color;
      context.lineWidth = 1.6 * ratio;
      context.setLineDash(dashed ? [6 * ratio, 5 * ratio] : []);
      context.beginPath();
      values.forEach((value, index) => {
        const coordinate = (index / (values.length - 1) - 0.5) * fieldWidth;
        const x = plot.left + (coordinate / width + 0.5) * plot.width;
        const y = plot.top + (1 - Math.min(1, value)) * plot.height;
        if (index === 0) context.moveTo(x, y);
        else context.lineTo(x, y);
      });
      context.stroke();
      context.restore();
    }
    if (comparison)
      line(
        comparison.profile,
        comparison.parameters.fieldWidth,
        "#f3c787",
        true,
      );
    line(currentProfile(), width, "#91edc7", false);
    const probeX = plot.left + (probe.x / width + 0.5) * plot.width;
    const probeY =
      plot.top + (1 - sampledIntensity(probe.x, probe.y)) * plot.height;
    context.strokeStyle = "#93aaa877";
    context.setLineDash([3 * ratio, 4 * ratio]);
    context.beginPath();
    context.moveTo(probeX, plot.top);
    context.lineTo(probeX, plot.top + plot.height);
    context.stroke();
    context.setLineDash([]);
    context.fillStyle = "#e3fff0";
    context.beginPath();
    context.arc(probeX, probeY, 3 * ratio, 0, Math.PI * 2);
    context.fill();
    $("sliceLabel").textContent = `水平截面 y = ${probe.y.toFixed(2)} mm`;
  }

  function updateProbe() {
    $("probeX").textContent = `${probe.x.toFixed(2)} mm`;
    $("probeY").textContent = `${probe.y.toFixed(2)} mm`;
    $("probeI").textContent = sampledIntensity(probe.x, probe.y).toFixed(4);
  }

  function moveProbe(x, y) {
    if (!result) return;
    const halfWidth = computedParameters.fieldWidth / 2;
    probe = {
      x: Math.max(-halfWidth, Math.min(halfWidth, x)),
      y: Math.max(-halfWidth, Math.min(halfWidth, y)),
    };
    parameters.sliceY = probe.y;
    updateProbe();
    drawScreen();
    drawProfile();
  }

  function updateMeasurements() {
    $("measurementRows").replaceChildren();
    marks.forEach((mark, index) => {
      const row = document.createElement("tr");
      [
        String(index + 1),
        mark.x.toFixed(3),
        mark.y.toFixed(3),
        mark.intensity.toFixed(5),
      ].forEach((value) => {
        const cell = document.createElement("td");
        cell.textContent = value;
        row.appendChild(cell);
      });
      $("measurementRows").appendChild(row);
    });
    let summary = "记录两个位置，测量它们的水平间距。";
    if (marks.length === 1) summary = "已记录一个位置，继续选择第二个位置。";
    if (marks.length >= 2) {
      const a = marks[marks.length - 2],
        b = marks[marks.length - 1];
      summary = `最近两点 Δx = ${Math.abs(b.x - a.x).toFixed(3)} mm，Δy = ${Math.abs(b.y - a.y).toFixed(3)} mm`;
    }
    $("measurementSummary").textContent = summary;
    if ($("measureButtonLabel")) {
      $("measureButtonLabel").textContent = marks.length
        ? `测量记录 · ${marks.length}`
        : "测量";
    }
    document.dispatchEvent(new CustomEvent("lightlab:measure"));
  }

  function localCanvasPosition(event, canvas) {
    const bounds = canvas.getBoundingClientRect();
    return {
      x: ((event.clientX - bounds.left) / bounds.width) * canvas.width,
      y: ((event.clientY - bounds.top) / bounds.height) * canvas.height,
    };
  }

  function maskPosition(event) {
    const point = localCanvasPosition(event, apertureCanvas);
    const span = apertureViewSpan();
    const x = (point.x / apertureCanvas.width - 0.5) * span;
    const y = (0.5 - point.y / apertureCanvas.height) * span;
    const angle = (parameters.rotation * Math.PI) / 180;
    return {
      x:
        ((x * Math.cos(angle) + y * Math.sin(angle)) / Optics.APERTURE_SPAN_MM +
          0.5) *
        Optics.MASK_SIZE,
      y:
        (0.5 -
          (-x * Math.sin(angle) + y * Math.cos(angle)) /
            Optics.APERTURE_SPAN_MM) *
        Optics.MASK_SIZE,
    };
  }

  function saveUndo() {
    undoStack.push(customMask.slice());
    if (undoStack.length > 20) undoStack.shift();
    $("undoButton").disabled = false;
  }

  function paintPoint(point) {
    const radius =
      ((Number($("brush").value) / Optics.APERTURE_SPAN_MM) *
        Optics.MASK_SIZE) /
      2;
    for (
      let row = Math.max(0, Math.floor(point.y - radius));
      row <= Math.min(255, Math.ceil(point.y + radius));
      row++
    ) {
      for (
        let column = Math.max(0, Math.floor(point.x - radius));
        column <= Math.min(255, Math.ceil(point.x + radius));
        column++
      ) {
        if (Math.hypot(column + 0.5 - point.x, row + 0.5 - point.y) <= radius) {
          customMask[row * 256 + column] = erase ? 0 : 1;
        }
      }
    }
  }

  function paintStroke(point) {
    if (previousPoint) {
      const steps = Math.max(
        1,
        Math.ceil(
          Math.hypot(point.x - previousPoint.x, point.y - previousPoint.y) / 2,
        ),
      );
      for (let step = 1; step <= steps; step++) {
        paintPoint({
          x: previousPoint.x + ((point.x - previousPoint.x) * step) / steps,
          y: previousPoint.y + ((point.y - previousPoint.y) * step) / steps,
        });
      }
    } else paintPoint(point);
    previousPoint = point;
    customRevision++;
    drawAperture();
    clearTimeout(drawingTimer);
    drawingTimer = setTimeout(() => scheduleCalculation(), 120);
  }

  document.querySelectorAll("[data-kind]").forEach((button) =>
    button.addEventListener("click", () => {
      const nextKind = button.dataset.kind;
      if (nextKind === parameters.kind) return;
      if (nextKind === "custom") {
        customMask = Optics.generateMask(parameters);
        parameters.rotation = 0;
        customRevision++;
        undoStack = [];
        toast("已把当前光阑转为画布，可以直接编辑");
      }
      parameters.kind = nextKind;
      probe = { x: 0, y: 0 };
      parameters.sliceY = 0;
      updateForm();
      scheduleCalculation();
    }),
  );

  parameterNames.forEach((name) =>
    $(name).addEventListener("input", () => {
      parameters[name] = Number($(name).value);
      if (name === "gain") {
        $("gainValue").textContent = parameters.gain.toFixed(1);
        colorizeField();
        drawScreen();
        return;
      }
      if (name === "fieldWidth") {
        probe.x = Math.max(
          -parameters.fieldWidth / 2,
          Math.min(parameters.fieldWidth / 2, probe.x),
        );
        probe.y = Math.max(
          -parameters.fieldWidth / 2,
          Math.min(parameters.fieldWidth / 2, probe.y),
        );
      }
      updateForm();
      scheduleCalculation(name !== "fieldWidth");
    }),
  );
  document.querySelectorAll("[data-wave]").forEach((button) =>
    button.addEventListener("click", () => {
      parameters.wavelength = Number(button.dataset.wave);
      updateForm();
      scheduleCalculation();
    }),
  );
  $("brush").addEventListener("input", () => {
    $("brushValue").textContent = `${Number($("brush").value).toFixed(2)} mm`;
  });
  $("drawButton").addEventListener("click", () => {
    erase = false;
    $("drawButton").setAttribute("aria-pressed", "true");
    $("eraseButton").setAttribute("aria-pressed", "false");
  });
  $("eraseButton").addEventListener("click", () => {
    erase = true;
    $("drawButton").setAttribute("aria-pressed", "false");
    $("eraseButton").setAttribute("aria-pressed", "true");
  });
  $("undoButton").addEventListener("click", () => {
    if (!undoStack.length) return;
    customMask = undoStack.pop();
    customRevision++;
    updateForm();
    scheduleCalculation();
  });
  $("clearButton").addEventListener("click", () => {
    saveUndo();
    customMask.fill(0);
    customRevision++;
    drawAperture();
    scheduleCalculation();
  });
  apertureCanvas.addEventListener("pointerdown", (event) => {
    if (parameters.kind !== "custom") return;
    event.preventDefault();
    apertureCanvas.focus();
    apertureCanvas.setPointerCapture(event.pointerId);
    saveUndo();
    drawing = true;
    previousPoint = null;
    paintStroke(maskPosition(event));
  });
  apertureCanvas.addEventListener("pointermove", (event) => {
    if (drawing) paintStroke(maskPosition(event));
  });
  function finishStroke() {
    if (!drawing) return;
    drawing = false;
    previousPoint = null;
    clearTimeout(drawingTimer);
    scheduleCalculation();
  }
  apertureCanvas.addEventListener("pointerup", finishStroke);
  apertureCanvas.addEventListener("pointercancel", finishStroke);
  apertureCanvas.addEventListener("lostpointercapture", finishStroke);
  apertureCanvas.addEventListener("focus", drawAperture);
  apertureCanvas.addEventListener("blur", drawAperture);
  apertureCanvas.addEventListener("keydown", (event) => {
    if (parameters.kind !== "custom") return;
    const step = event.shiftKey ? 10 : 2;
    if (event.key === "ArrowLeft") keyboardPen.x -= step;
    else if (event.key === "ArrowRight") keyboardPen.x += step;
    else if (event.key === "ArrowUp") keyboardPen.y -= step;
    else if (event.key === "ArrowDown") keyboardPen.y += step;
    else if (event.key === " ") {
      saveUndo();
      paintPoint(keyboardPen);
      customRevision++;
      scheduleCalculation();
    } else return;
    event.preventDefault();
    keyboardPen.x = Math.max(0, Math.min(255, keyboardPen.x));
    keyboardPen.y = Math.max(0, Math.min(255, keyboardPen.y));
    drawAperture();
  });
  screenCanvas.addEventListener("pointerdown", (event) => {
    if (!result) return;
    const point = localCanvasPosition(event, screenCanvas);
    const plot = screenPlot();
    moveProbe(
      ((point.x - plot.left) / plot.size - 0.5) * computedParameters.fieldWidth,
      (0.5 - (point.y - plot.top) / plot.size) * computedParameters.fieldWidth,
    );
  });
  profileCanvas.addEventListener("pointerdown", (event) => {
    if (!result) return;
    const point = localCanvasPosition(event, profileCanvas);
    const plot = chartPlot();
    moveProbe(
      ((point.x - plot.left) / plot.width - 0.5) *
        computedParameters.fieldWidth,
      probe.y,
    );
  });
  [screenCanvas, profileCanvas].forEach((canvas) =>
    canvas.addEventListener("keydown", (event) => {
      const step = event.shiftKey ? 1 : 0.1;
      let x = probe.x,
        y = probe.y;
      if (event.key === "ArrowLeft") x -= step;
      else if (event.key === "ArrowRight") x += step;
      else if (event.key === "ArrowUp") y += step;
      else if (event.key === "ArrowDown") y -= step;
      else return;
      event.preventDefault();
      moveProbe(x, y);
    }),
  );
  $("centerSliceButton").addEventListener("click", () => moveProbe(0, 0));
  $("gridToggle").addEventListener("change", drawScreen);
  $("markButton").addEventListener("click", () => {
    if (!result) return;
    marks.push({ ...probe, intensity: sampledIntensity(probe.x, probe.y) });
    if (marks.length > 12) marks.shift();
    updateMeasurements();
    drawScreen();
  });
  $("clearMarksButton").addEventListener("click", () => {
    marks = [];
    updateMeasurements();
    drawScreen();
  });
  function syncStageSide() {
    const side = $("stageSide");
    if (!side) return;
    const showMeasure = $("measurePanel") && !$("measurePanel").hidden;
    const showCompare = $("comparisonPreview") && !$("comparisonPreview").hidden;
    side.hidden = !showMeasure && !showCompare;
  }

  function theoryMetric(p) {
    const scale = p.wavelength * p.distance * 1e-3;
    if (p.kind === "circle") {
      return {
        label: "第一暗环半径",
        value: (1.219669891 * scale) / p.diameter,
        unit: "mm",
      };
    }
    if (p.kind === "double" || p.kind === "grating") {
      return {
        label: p.kind === "double" ? "干涉因子条纹间距" : "相邻主极大间距",
        value: scale / p.spacing,
        unit: "mm",
      };
    }
    if (p.kind === "single") {
      return {
        label: "水平第一暗纹距离",
        value: scale / p.width,
        unit: "mm",
      };
    }
    return null;
  }

  function updateComparisonDiff() {
    const node = $("comparisonDiffSummary");
    if (!node) return;
    if (!comparison || !computedParameters) {
      node.textContent = "";
      return;
    }
    const before = comparison.parameters;
    const after = computedParameters;
    const changes = [];
    if (before.kind !== after.kind) {
      changes.push(`光阑 ${names[before.kind]} → ${names[after.kind]}`);
    }
    if (before.diameter !== after.diameter && after.kind === "circle") {
      changes.push(`孔径 ${before.diameter.toFixed(2)} → ${after.diameter.toFixed(2)} mm`);
    }
    if (before.spacing !== after.spacing && (after.kind === "double" || after.kind === "grating")) {
      changes.push(`缝间距 ${before.spacing.toFixed(3)} → ${after.spacing.toFixed(3)} mm`);
    }
    if (before.width !== after.width && ["single", "double", "grating"].includes(after.kind)) {
      changes.push(`缝宽 ${before.width.toFixed(3)} → ${after.width.toFixed(3)} mm`);
    }
    if (before.wavelength !== after.wavelength) {
      changes.push(`波长 ${before.wavelength} → ${after.wavelength} nm`);
    }
    if (before.distance !== after.distance) {
      changes.push(`屏距 ${before.distance.toFixed(1)} → ${after.distance.toFixed(1)} m`);
    }
    if (before.rotation !== after.rotation) {
      changes.push(`旋转 ${before.rotation}° → ${after.rotation}°`);
    }
    const tBefore = theoryMetric(before);
    const tAfter = theoryMetric(after);
    let outcome = "";
    if (tBefore && tAfter && before.kind === after.kind) {
      outcome = `${tAfter.label} ${tBefore.value.toFixed(2)} → ${tAfter.value.toFixed(2)} ${tAfter.unit}`;
    }
    if (!changes.length) {
      node.textContent = "已保存当前基准。修改一个参数，即可在此查看前后变化。";
      return;
    }
    node.textContent = outcome
      ? `${changes.join("，")}；${outcome}`
      : `已改变：${changes.join("，")}`;
  }

  function saveComparison() {
    if (!result) return;
    comparison = {
      parameters: { ...computedParameters },
      sliceY: probe.y,
      profile: currentProfile(),
      field: result.field.slice(),
    };
    $("compareLegend").hidden = false;
    $("removeCompareButton").hidden = false;
    $("comparisonPreview").hidden = false;
    syncStageSide();
    updateComparisonDiff();
    const p = comparison.parameters;
    const apertureDescription =
      p.kind === "custom"
        ? "自定义透光区域"
        : p.kind === "circle"
          ? `D = ${p.diameter.toFixed(2)} mm`
          : `${p.kind === "single" ? "" : `N = ${p.kind === "double" ? 2 : p.count}，d = ${p.spacing.toFixed(3)} mm，`}a = ${p.width.toFixed(3)} mm，h = ${p.height.toFixed(2)} mm`;
    $("comparisonDescription").textContent =
      `${names[p.kind]} · λ = ${p.wavelength} nm · L = ${p.distance} m · ` +
      `${apertureDescription} · ` +
      `旋转 ${p.rotation}° · 截面 y = ${probe.y.toFixed(2)} mm`;
    colorize(
      comparison.field,
      result.size,
      $("comparisonCanvas"),
      p.wavelength,
      parameters.gain,
    );
    drawProfile();
    toast("对照已保存，可以修改一个参数观察变化");
  }
  $("compareButton").addEventListener("click", saveComparison);
  $("removeCompareButton").addEventListener("click", () => {
    comparison = null;
    $("compareLegend").hidden = true;
    $("removeCompareButton").hidden = true;
    $("comparisonPreview").hidden = true;
    syncStageSide();
    drawProfile();
  });
  $("resetButton").addEventListener("click", () => {
    Object.assign(parameters, defaults);
    probe = { x: 0, y: 0 };
    customMask = Optics.generateMask(defaults);
    customRevision++;
    undoStack = [];
    comparison = null;
    $("compareLegend").hidden = true;
    $("removeCompareButton").hidden = true;
    $("comparisonPreview").hidden = true;
    syncStageSide();
    $("gridToggle").checked = true;
    updateForm();
    scheduleCalculation();
  });
  $("helpButton").addEventListener("click", () => $("helpDialog").showModal());
  $("closeHelpButton").addEventListener("click", () => $("helpDialog").close());
  $("helpDialog").addEventListener("click", (event) => {
    if (event.target === $("helpDialog")) {
      const bounds = $("helpDialog").getBoundingClientRect();
      if (
        event.clientX < bounds.left ||
        event.clientX > bounds.right ||
        event.clientY < bounds.top ||
        event.clientY > bounds.bottom
      )
        $("helpDialog").close();
    }
  });
  $("fullscreenButton").addEventListener("click", async () => {
    try {
      if (document.fullscreenElement) await document.exitFullscreen();
      else await $("screenWrap").requestFullscreen();
    } catch (error) {
      toast("当前浏览器未允许全屏，可使用浏览器缩放观察");
    }
  });
  $("exitFullscreenButton").addEventListener("click", async () => {
    if (document.fullscreenElement) await document.exitFullscreen();
  });
  document.addEventListener("fullscreenchange", drawScreen);
  $("exportButton").addEventListener("click", () => {
    if (!result) return;
    const data = {
      format: "light-shapes-experiment-v1",
      dataType: "simulation",
      model:
        "Uniform coherent illumination; scalar paraxial Fraunhofer diffraction",
      normalization: "I / I(0), current aperture on-axis intensity",
      createdAt: new Date().toISOString(),
      parameters: computedParameters,
      metrics: result.metrics,
      measurementMarks: marks,
      sliceYmm: probe.y,
      profile: currentProfile().map((intensity, index) => ({
        xMm: (index / 512 - 0.5) * computedParameters.fieldWidth,
        intensity,
      })),
      customMask:
        parameters.kind === "custom"
          ? { size: 256, spanMm: 1.28, values: Array.from(customMask) }
          : null,
      comparison: comparison
        ? {
            parameters: comparison.parameters,
            sliceYmm: comparison.sliceY,
            profile: comparison.profile,
          }
        : null,
    };
    const url = URL.createObjectURL(
      new Blob([JSON.stringify(data, null, 2)], { type: "application/json" }),
    );
    const link = document.createElement("a");
    link.href = url;
    link.download = `光的形状-${parameters.kind}-${Date.now()}.json`;
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    toast("已导出参数、测量记录和线性光强数据");
  });
  // The assistant only sees copied experiment data. Parameter-changing actions
  // remain inside this controller and complete after the physical calculation.
  function getSnapshot() {
    if (!result || result.id !== requestSequence) return null;
    return JSON.parse(
      JSON.stringify({
        version: 1,
        calculationId: result.id,
        capturedAt: new Date().toISOString(),
        parameters: { ...computedParameters, gain: parameters.gain },
        metrics: result.metrics,
        customRevision:
          computedParameters.kind === "custom" ? completedRevision : 0,
        probe: { ...probe, intensity: sampledIntensity(probe.x, probe.y) },
        marks,
        profile: currentProfile().filter((_, index) => index % 8 === 0),
        sliceY: probe.y,
        comparison: comparison
          ? { parameters: comparison.parameters, sliceY: comparison.sliceY }
          : null,
      }),
    );
  }
  function applyParameters(patch) {
    const allowed = [
      "kind",
      "diameter",
      "spacing",
      "width",
      "height",
      "count",
      "rotation",
      "wavelength",
      "distance",
      "fieldWidth",
    ];
    for (const [key, value] of Object.entries(patch)) {
      if (!allowed.includes(key)) throw new Error("不允许修改此参数");
      if (key === "kind") {
        if (!["circle", "single", "double", "grating"].includes(value))
          throw new Error("不支持此光阑类型");
      } else if (
        !Number.isFinite(value) ||
        value < Number($(key).min) ||
        value > Number($(key).max)
      )
        throw new Error("参数超出可调范围");
    }
    return new Promise((resolve, reject) => {
      const cleanup = () => {
        document.removeEventListener("lightlab:change", done);
        document.removeEventListener("lightlab:error", failed);
      };
      const done = () => {
        cleanup();
        resolve(getSnapshot());
      };
      const failed = (event) => {
        cleanup();
        reject(new Error(event.detail));
      };
      document.addEventListener("lightlab:change", done);
      document.addEventListener("lightlab:error", failed);
      Object.assign(parameters, patch);
      updateForm();
      scheduleCalculation();
    });
  }
  window.LightLab = Object.freeze({
    getSnapshot,
    async runComparison(patch, baseline) {
      if (assistantLocked || !getSnapshot())
        throw new Error("实验正在计算，请稍后重试。");
      assistantLocked = true;
      const controls = document.querySelector(".controls");
      const observation = document.querySelector(".observation");
      controls.inert = true;
      observation.inert = true;
      try {
        if (baseline) await applyParameters(baseline);
        moveProbe(0, 0);
        const before = getSnapshot();
        saveComparison();
        const after = await applyParameters(patch);
        return { before, after };
      } finally {
        assistantLocked = false;
        controls.inert = false;
        observation.inert = false;
      }
    },
    highlight(type, snapshot) {
      const current = getSnapshot();
      if (
        !current ||
        AssistantCore.signature(snapshot) !== AssistantCore.signature(current)
      )
        throw new Error("实验参数已变化，请重新提问后标注。");
      const f = AssistantCore.feature(current.parameters);
      if (!f || f.highlight !== type) throw new Error("当前图案不支持该标注。");
      if (f.value > current.parameters.fieldWidth / 2)
        throw new Error("标注超出当前视野，请增大观察视野后重新提问。");
      assistantHighlight = {
        type,
        value: f.value,
        label: `${f.label} ${f.value.toFixed(2)} mm`,
      };
      $("clearHighlightButton").hidden = false;
      drawScreen();
    },
  });
  $("clearHighlightButton").addEventListener("click", () => {
    assistantHighlight = null;
    $("clearHighlightButton").hidden = true;
    drawScreen();
  });
  const motionButton = $("motionToggle");
  if (motionButton) {
    const prefersReduced =
      window.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches ?? false;
    const setMotion = (reduced) => {
      document.documentElement.classList.toggle("reduce-motion", reduced);
      motionButton.setAttribute("aria-pressed", String(reduced));
    };
    setMotion(prefersReduced);
    motionButton.addEventListener("click", () => {
      const next = !document.documentElement.classList.contains("reduce-motion");
      setMotion(next);
      toast(next ? "已开启减弱动效" : "已恢复标准动效");
    });
  }
  function bindToggle(buttonId, panelId, onToggle) {
    const button = $(buttonId);
    const panel = $(panelId);
    if (!button || !panel) return;
    button.addEventListener("click", () => {
      const open = panel.hidden;
      panel.hidden = !open;
      button.setAttribute("aria-expanded", String(open));
      onToggle?.(open);
    });
  }
  bindToggle("experimentMenuButton", "experimentMenu");
  bindToggle("sourceToggle", "sourceDrawer");
  bindToggle("moreParamsToggle", "moreParamsDrawer");
  bindToggle("displayToggle", "displayDrawer");
  bindToggle("measureToggle", "measurePanel", () => syncStageSide());
  $("closeSourceDrawer")?.addEventListener("click", () => {
    $("sourceDrawer").hidden = true;
    $("sourceToggle").setAttribute("aria-expanded", "false");
  });
  $("closeDisplayDrawer")?.addEventListener("click", () => {
    $("displayDrawer").hidden = true;
    $("displayToggle").setAttribute("aria-expanded", "false");
  });
  $("closeMeasurePanel")?.addEventListener("click", () => {
    $("measurePanel").hidden = true;
    $("measureToggle").setAttribute("aria-expanded", "false");
    syncStageSide();
  });
  $("quickCustomButton")?.addEventListener("click", () => {
    document.querySelector('[data-kind="custom"]')?.click();
  });
  document.querySelectorAll("[data-kind]").forEach((button) => {
    button.addEventListener("click", () => {
      if ($("experimentMenu")) {
        $("experimentMenu").hidden = true;
        $("experimentMenuButton")?.setAttribute("aria-expanded", "false");
      }
    });
  });
  document.addEventListener("click", (event) => {
    const menu = $("experimentMenu");
    if (
      menu &&
      !menu.hidden &&
      !menu.contains(event.target) &&
      !$("experimentMenuButton")?.contains(event.target)
    ) {
      menu.hidden = true;
      $("experimentMenuButton")?.setAttribute("aria-expanded", "false");
    }
    const display = $("displayDrawer");
    if (
      display &&
      !display.hidden &&
      !display.contains(event.target) &&
      !$("displayToggle")?.contains(event.target)
    ) {
      display.hidden = true;
      $("displayToggle")?.setAttribute("aria-expanded", "false");
    }
  });
  document.addEventListener("keydown", (event) => {
    if (event.key !== "Escape") return;
    if ($("experimentMenu") && !$("experimentMenu").hidden) {
      $("experimentMenu").hidden = true;
      $("experimentMenuButton")?.setAttribute("aria-expanded", "false");
      $("experimentMenuButton")?.focus();
    }
    if ($("displayDrawer") && !$("displayDrawer").hidden) {
      $("displayDrawer").hidden = true;
      $("displayToggle")?.setAttribute("aria-expanded", "false");
      $("displayToggle")?.focus();
    }
  });
  const resizeObserver = new ResizeObserver(() => {
    if (result) {
      drawScreen();
      drawProfile();
    }
  });
  resizeObserver.observe(profileCanvas);
  resizeObserver.observe(screenCanvas);
  createWorker();
  updateForm();
  updateMeasurements();
  scheduleCalculation();
})();
