/* Pure experiment guidance: deterministic demo rules, no model or network. */
(function (root) {
  "use strict";
  const names = {
    circle: "圆孔衍射",
    single: "单缝衍射",
    double: "双缝干涉",
    grating: "多缝光栅",
    custom: "自由光阑",
  };
  const labels = {
    diameter: "孔径",
    width: "缝宽",
    spacing: "缝间距",
    wavelength: "波长",
    distance: "屏距",
    rotation: "旋转角",
    count: "缝数",
    height: "缝高",
    fieldWidth: "观察视野",
  };
  const units = {
    diameter: "mm",
    width: "mm",
    spacing: "mm",
    wavelength: "nm",
    distance: "m",
    rotation: "°",
    count: "",
    height: "mm",
    fieldWidth: "mm",
  };
  const physicalKeys = [
    "kind",
    "diameter",
    "width",
    "spacing",
    "wavelength",
    "distance",
    "rotation",
    "count",
    "height",
    "fieldWidth",
  ];
  function signature(snapshot) {
    return JSON.stringify(
      physicalKeys
        .map((key) => snapshot.parameters[key])
        .concat(snapshot.customRevision),
    );
  }
  function feature(p) {
    const scale = p.wavelength * p.distance * 0.001;
    if (p.kind === "circle")
      return {
        label: "第一暗环半径",
        value: (1.219669891 * scale) / p.diameter,
        formula: "r₁ ≈ 1.22 λL / D",
        highlight: "ring",
      };
    if (p.kind === "single")
      return {
        label: "中央主极大半宽",
        value: scale / p.width,
        formula: "u₁ = λL / a",
        highlight: "minima",
      };
    if (["double", "grating"].includes(p.kind))
      return {
        label: "干涉因子周期",
        value: scale / p.spacing,
        formula: "Δu = λL / d",
        highlight: "period",
      };
    return null;
  }
  function describe(snapshot) {
    const p = snapshot.parameters;
    return (
      `${names[p.kind]} · ${p.wavelength} nm · ${p.distance} m` +
      (p.kind === "circle" ? ` · D ${p.diameter.toFixed(2)} mm` : "")
    );
  }
  function guidance(snapshot, intent, previous) {
    const p = snapshot.parameters,
      f = feature(p);
    let text;
    if (intent === "change") {
      if (!previous)
        return {
          text: "还没有可比较的参数变化。先调整一个光学参数，再点“分析刚才的变化”。",
        };
      const before = previous.parameters;
      const changes = physicalKeys.filter((key) => p[key] !== before[key]);
      text = changes
        .map((key) =>
          key === "kind"
            ? `实验：${names[before.kind]} → ${names[p.kind]}`
            : `${labels[key]}：${before[key]} → ${p[key]} ${units[key]}`,
        )
        .join("；");
      if (!changes.length)
        text = "光学参数相同，自由光阑的透光区域发生了变化。";
      const old = feature(before);
      if (f && old && p.kind === before.kind)
        text += `。${f.label}由 ${old.value.toFixed(2)} mm 变为 ${f.value.toFixed(2)} mm（${(f.value / old.value).toFixed(2)} 倍）。${f.formula}。`;
      else text += "。可以保存对照，在相同物理坐标下比较图案与截面。";
    } else if (intent === "measure") {
      const marks = snapshot.marks;
      if (marks.length < 2)
        return {
          text: `目前有 ${marks.length} 个测点。请在光屏或光强截面上选位置，点“记录此位置”，记录至少两点后再检查。`,
        };
      const a = marks[marks.length - 2],
        b = marks[marks.length - 1];
      const dx = b.x - a.x,
        dy = b.y - a.y;
      text = `最近两点的水平间距为 ${Math.abs(dx).toFixed(3)} mm，竖直间距为 ${Math.abs(dy).toFixed(3)} mm；相对光强分别为 ${a.intensity.toFixed(4)}、${b.intensity.toFixed(4)}。`;
      if (p.kind === "circle")
        text += ` 第一暗环的理论半径为 ${f.value.toFixed(2)} mm。测半径需选中心和第一暗环；测两侧暗环得到的是直径。两点间距为 ${Math.hypot(dx, dy).toFixed(3)} mm，不能仅凭间距自动判定点位正确。`;
      else if (f) {
        const angle = (p.rotation * Math.PI) / 180;
        const projected = Math.abs(dx * Math.cos(angle) + dy * Math.sin(angle));
        text += ` 沿光阑宽度对应方向的投影间距为 ${projected.toFixed(3)} mm，理论${f.label}为 ${f.value.toFixed(2)} mm。先确认测点对应的级次，再判断误差；任意两点不一定是相邻条纹。`;
      } else
        text += " 自由光阑没有统一的条纹间距公式，应结合图案和截面判断点位。";
    } else {
      const descriptions = {
        circle:
          "中央亮斑与同心环来自圆孔不同位置透射光的相干叠加。孔越小，衍射扩展越明显。",
        single:
          "中央主极大两侧出现明暗带；缝宽越小，沿对应方向的光斑越宽。有限缝高也会产生另一方向的衍射。",
        double:
          "两条缝的干涉形成细条纹，单缝衍射包络调节这些条纹的强弱。缝间距控制干涉因子的周期，缝宽控制包络宽度。",
        grating:
          "多条缝相干叠加形成尖锐主峰。增加缝数会使主峰变窄；主极大的位置还受单缝衍射包络与缺级影响。",
        custom:
          "图案来自自由光阑透射函数的二维傅里叶变换。细小结构往往带来更宽的角分布；需要结合具体形状分析。",
      };
      text = descriptions[p.kind];
      if (f)
        text += ` 当前${f.label}为 ${f.value.toFixed(2)} mm，${f.formula}。`;
      if (p.rotation && p.kind !== "circle")
        text += ` 当前旋转 ${p.rotation}°，公式中的 u 沿图案对应的旋转方向，并非固定水平 x。`;
      text += " 显示增益只改变画面亮度，测量使用线性 I / I(0)。";
    }
    if (snapshot.metrics.fresnelNumber > 0.1)
      text +=
        " 当前远场近似条件偏弱，应优先增大屏距或缩小光阑，再解释远场结果。";
    if (snapshot.metrics.area === 0)
      return { text: "光阑没有透光区域，光屏为零光强。请先绘制透光部分。" };
    return { text, highlight: f ? f.highlight : null };
  }
  const challenges = [
    {
      id: "circle-diameter",
      kicker: "任务 01 / 03 · 圆孔衍射",
      prompt: "保持波长和屏距不变，将孔径从 0.32 mm 增大到 0.64 mm，第一暗环半径如何变化？",
      presetHint: "独立预设：圆孔 · 532 nm · 10 m。运行时自动切换到此基准。",
      runningText: "正在建立 0.32 mm 圆孔基准，再将孔径加倍…",
      baseline: {
        kind: "circle",
        diameter: 0.32,
        wavelength: 532,
        distance: 10,
        rotation: 0,
        fieldWidth: 200,
      },
      patch: { diameter: 0.64 },
      choices: [
        { value: "smaller", label: "缩小为一半" },
        { value: "larger", label: "增大为两倍" },
        { value: "same", label: "保持不变" },
      ],
      correctPrediction: "smaller",
      rightText: "预测正确：第一暗环半径缩小为一半。",
      wrongText: "这次预测与实验结果不同：孔径增大后，第一暗环半径缩小为一半。",
      reasonLegend: "追问：哪个关系解释了刚才的现象？",
      reasons: [
        { value: "inverse", label: "r₁ 与 λL / D 成正比" },
        { value: "direct", label: "r₁ 与孔径 D 成正比" },
        { value: "gain", label: "显示增益改变了暗环位置" },
      ],
      correctReason: "inverse",
      reasonRight: "解释正确。r₁ ≈ 1.22 λL / D，孔径加倍，半径减半。",
      reasonWrong: "再想一想：波长和屏距保持不变，D 在分母上；增大 D 会让 r₁ 变小。显示增益只影响亮度。可以修改解释再提交。",
      topic: "孔径反比律",
    },
    {
      id: "double-spacing",
      kicker: "任务 02 / 03 · 双缝干涉",
      prompt: "保持波长、屏距和缝宽不变，将双缝间距 d 从 0.30 mm 减半到 0.15 mm，条纹间距如何变化？",
      presetHint: "独立预设：双缝 · a = 0.08 mm · 532 nm · 10 m。",
      runningText: "正在建立 d = 0.30 mm 双缝基准，再将缝间距减半…",
      baseline: {
        kind: "double",
        width: 0.08,
        spacing: 0.3,
        height: 0.48,
        wavelength: 532,
        distance: 10,
        rotation: 0,
        fieldWidth: 200,
      },
      patch: { spacing: 0.15 },
      choices: [
        { value: "larger", label: "增大为两倍（条纹变疏）" },
        { value: "smaller", label: "缩小为一半（条纹变密）" },
        { value: "same", label: "保持不变" },
      ],
      correctPrediction: "larger",
      rightText: "预测正确：缝间距减半后，干涉条纹间距增大为两倍（条纹明显变疏）。",
      wrongText: "与实验结果不同：双缝间距 d 减半后，条纹间距增大为两倍，条纹更稀疏。",
      reasonLegend: "追问：双缝干涉条纹周期与缝间距 d 的关系是？",
      reasons: [
        { value: "inverse", label: "Δu = λL / d，与缝间距 d 成反比" },
        { value: "direct", label: "Δu 与缝间距 d 成正比" },
        { value: "width", label: "仅由单缝缝宽 a 决定" },
      ],
      correctReason: "inverse",
      reasonRight: "解释正确。Δu = λL / d，d 减半使相邻亮纹间距加倍；缝宽 a 只控制外部衍射包络。",
      reasonWrong: "注意干涉周期公式 Δu = λL / d：d 在分母上，d 越小条纹越疏；a 决定的是包络宽度而非干涉周期。",
      topic: "双缝干涉周期",
    },
    {
      id: "wavelength-shift",
      kicker: "任务 03 / 03 · 波长缩放",
      prompt: "保持圆孔孔径 0.32 mm 和屏距 10 m 不变，将 532 nm 绿光换成 650 nm 红光，第一暗环半径如何变化？",
      presetHint: "独立预设：圆孔 D = 0.32 mm · 10 m · 532 → 650 nm。",
      runningText: "正在建立 532 nm 绿光基准，再切换为 650 nm 红光…",
      baseline: {
        kind: "circle",
        diameter: 0.32,
        wavelength: 532,
        distance: 10,
        rotation: 0,
        fieldWidth: 200,
      },
      patch: { wavelength: 650 },
      choices: [
        { value: "larger", label: "变大（约 1.22 倍）" },
        { value: "smaller", label: "变小" },
        { value: "same", label: "颜色改变但大小不变" },
      ],
      correctPrediction: "larger",
      rightText: "预测正确：红光波长更长，第一暗环半径按 650/532 ≈ 1.22 倍放大。",
      wrongText: "与实验结果不同：红光波长大于绿光，衍射角更大，第一暗环半径明显变大。",
      reasonLegend: "追问：为何红光衍射光斑比绿光更宽？",
      reasons: [
        { value: "direct", label: "r₁ ≈ 1.22 λL / D，与波长 λ 成正比" },
        { value: "inverse", label: "r₁ 与波长 λ 成反比" },
        { value: "color", label: "人眼对红光更敏感导致的视觉错觉" },
      ],
      correctReason: "direct",
      reasonRight: "解释正确。远场衍射尺度与波长 λ 成正比，红光（650 nm）衍射扩展大于绿光（532 nm）和蓝光（450 nm）。",
      reasonWrong: "观察公式 r₁ ≈ 1.22 λL / D：波长 λ 在分子上，λ 越大衍射图案越宽，并非视觉错觉。",
      topic: "波长正比缩放",
    },
  ];

  function clampStep(val, min, max, step) {
    const clamped = Math.max(min, Math.min(max, val));
    return Number((Math.round(clamped / step) * step).toFixed(4));
  }

  function parseNaturalPlan(snapshot, message) {
    const q = String(message || "").trim();
    const p = snapshot.parameters;
    if (/(为什么|为何|会怎样|会怎么|怎么变|如何变化|吗[？?]?$|[？?]$)/.test(q)) {
      return null;
    }
    if (!/(调到|设为|改成|改为|换成|切换|变为|加倍|翻倍|减半|缩小一半|拉远|拉近|旋转\s*-?\d|看看|对比一下|试一下)/.test(q)) {
      return null;
    }

    const patch = {};
    const diffs = [];

    // 1. 实验类型切换
    if (/(切|换|改).*双缝/.test(q) && p.kind !== "double") {
      patch.kind = "double";
      diffs.push(`实验：${names[p.kind]} → 双缝干涉`);
    } else if (/(切|换|改).*单缝/.test(q) && p.kind !== "single") {
      patch.kind = "single";
      diffs.push(`实验：${names[p.kind]} → 单缝衍射`);
    } else if (/(切|换|改).*光栅/.test(q) && p.kind !== "grating") {
      patch.kind = "grating";
      diffs.push(`实验：${names[p.kind]} → 多缝光栅`);
    } else if (/(切|换|改).*圆孔/.test(q) && p.kind !== "circle") {
      patch.kind = "circle";
      diffs.push(`实验：${names[p.kind]} → 圆孔衍射`);
    }
    const targetKind = patch.kind || p.kind;

    // 2. 孔径调节
    const dNum = q.match(/(?:孔径|直径|D)\s*(?:调到|设为|改为|改成|变为|=|为)?\s*(\d+(?:\.\d+)?)/i);
    if (dNum) {
      const to = clampStep(Number(dNum[1]), 0.08, 0.7, 0.01);
      if (targetKind !== "circle") {
        patch.kind = "circle";
        diffs.push(`实验：${names[p.kind]} → 圆孔衍射`);
      }
      patch.diameter = to;
      diffs.push(`孔径：${p.diameter.toFixed(2)} → ${to.toFixed(2)} mm`);
    } else if (/(孔径|直径).*(加倍|翻倍|增大.*两倍)/.test(q)) {
      const to = clampStep(p.diameter * 2, 0.08, 0.7, 0.01);
      if (targetKind !== "circle") {
        patch.kind = "circle";
        diffs.push(`实验：${names[p.kind]} → 圆孔衍射`);
      }
      patch.diameter = to;
      diffs.push(`孔径：${p.diameter.toFixed(2)} → ${to.toFixed(2)} mm`);
    } else if (/(孔径|直径).*(减半|缩小.*一半)/.test(q)) {
      const to = clampStep(p.diameter / 2, 0.08, 0.7, 0.01);
      if (targetKind !== "circle") {
        patch.kind = "circle";
        diffs.push(`实验：${names[p.kind]} → 圆孔衍射`);
      }
      patch.diameter = to;
      diffs.push(`孔径：${p.diameter.toFixed(2)} → ${to.toFixed(2)} mm`);
    }

    // 3. 缝间距调节
    const sNum = q.match(/(?:缝间距|间距|d)\s*(?:调到|设为|改为|改成|变为|=|为)?\s*(\d+(?:\.\d+)?)/i);
    if (sNum) {
      const to = clampStep(Number(sNum[1]), 0.12, 0.5, 0.005);
      if (!["double", "grating"].includes(patch.kind || p.kind)) {
        patch.kind = "double";
        diffs.push(`实验：${names[p.kind]} → 双缝干涉`);
      }
      patch.spacing = to;
      diffs.push(`缝间距：${p.spacing.toFixed(3)} → ${to.toFixed(3)} mm`);
    } else if (/(缝间距|间距).*(减半|缩小.*一半)/.test(q)) {
      const to = clampStep(p.spacing / 2, 0.12, 0.5, 0.005);
      if (!["double", "grating"].includes(patch.kind || p.kind)) {
        patch.kind = "double";
        diffs.push(`实验：${names[p.kind]} → 双缝干涉`);
      }
      patch.spacing = to;
      diffs.push(`缝间距：${p.spacing.toFixed(3)} → ${to.toFixed(3)} mm`);
    } else if (/(缝间距|间距).*(加倍|翻倍)/.test(q)) {
      const to = clampStep(p.spacing * 2, 0.12, 0.5, 0.005);
      if (!["double", "grating"].includes(patch.kind || p.kind)) {
        patch.kind = "double";
        diffs.push(`实验：${names[p.kind]} → 双缝干涉`);
      }
      patch.spacing = to;
      diffs.push(`缝间距：${p.spacing.toFixed(3)} → ${to.toFixed(3)} mm`);
    }

    // 4. 缝宽调节
    const wNum = q.match(/(?:缝宽|a)\s*(?:调到|设为|改为|改成|变为|=|为)?\s*(\d+(?:\.\d+)?)/i);
    if (wNum) {
      const to = clampStep(Number(wNum[1]), 0.02, 0.16, 0.005);
      if (!["single", "double", "grating"].includes(patch.kind || p.kind)) {
        patch.kind = "single";
        diffs.push(`实验：${names[p.kind]} → 单缝衍射`);
      }
      patch.width = to;
      diffs.push(`缝宽：${p.width.toFixed(3)} → ${to.toFixed(3)} mm`);
    }

    // 5. 波长 / 颜色切换
    const waveNum = q.match(/(?:波长|λ)\s*(?:调到|设为|改为|改成|变为|=|为)?\s*(\d{3})/i);
    if (waveNum) {
      const to = clampStep(Number(waveNum[1]), 400, 700, 1);
      patch.wavelength = to;
      diffs.push(`波长：${p.wavelength} → ${to} nm`);
    } else if (/(换成|改为|改成|切换.*|用)红光/.test(q) && p.wavelength !== 650) {
      patch.wavelength = 650;
      diffs.push(`波长：${p.wavelength} → 650 nm（红光）`);
    } else if (/(换成|改为|改成|切换.*|用)蓝光/.test(q) && p.wavelength !== 450) {
      patch.wavelength = 450;
      diffs.push(`波长：${p.wavelength} → 450 nm（蓝光）`);
    } else if (/(换成|改为|改成|切换.*|用)绿光/.test(q) && p.wavelength !== 532) {
      patch.wavelength = 532;
      diffs.push(`波长：${p.wavelength} → 532 nm（绿光）`);
    }

    // 6. 屏距调节
    const lNum = q.match(/(?:屏距|距离|L)\s*(?:拉远到|拉近到|调到|设为|改为|改成|变为|=|为)?\s*(\d+(?:\.\d+)?)/i);
    if (lNum) {
      const to = clampStep(Number(lNum[1]), 5, 30, 0.5);
      patch.distance = to;
      diffs.push(`屏距：${p.distance.toFixed(1)} → ${to.toFixed(1)} m`);
    } else if (/(屏距|距离).*(加倍|翻倍|拉远)/.test(q)) {
      const to = clampStep(p.distance * 2, 5, 30, 0.5);
      patch.distance = to;
      diffs.push(`屏距：${p.distance.toFixed(1)} → ${to.toFixed(1)} m`);
    }

    // 7. 旋转角度
    const rNum = q.match(/(?:旋转|转到|倾斜)\s*(-?\d+)\s*(?:度|°)?/);
    if (rNum) {
      const to = clampStep(Number(rNum[1]), -90, 90, 1);
      patch.rotation = to;
      diffs.push(`旋转角：${p.rotation}° → ${to}°`);
    }

    if (!Object.keys(patch).length) return null;
    return {
      title: "自然语言实验操作卡",
      patch,
      diffText: diffs.join(" · "),
      snapshot,
    };
  }

  function answerQuestion(snapshot, message, previous) {
    const p = snapshot.parameters;
    const f = feature(p);
    const q = String(message || "").trim();
    if (!q) return guidance(snapshot, "explain", previous);
    if (snapshot.metrics.area === 0) {
      return {
        text: "当前光阑没有透光区域，光屏光强为零。请先在自由绘制模式下画出白色透光区域，或切换到标准光阑后再继续提问。",
      };
    }

    // 0. 自然语言实验操控解析（先预览操作卡，由用户点击确认执行）
    const customPlan = parseNaturalPlan(snapshot, q);
    if (customPlan) {
      return {
        text: `已识别你的实验操作意图：${customPlan.diffText}。点击下方按钮即可保存当前实验为虚线基准，并自动执行新参数仿真对比。`,
        customPlan,
      };
    }

    const canPlan = (id) => {
      try {
        makePlan(snapshot, id);
        return id;
      } catch {
        return null;
      }
    };
    const farFieldNote =
      snapshot.metrics.fresnelNumber > 0.1
        ? ` 另外注意当前菲涅耳数 Nꜰ = ${snapshot.metrics.fresnelNumber.toFixed(4)} > 0.1，远场近似偏差可能增大，建议增大屏距或缩小光阑。`
        : "";

    // 1. 变化分析
    if (/(刚才|刚刚|变化|改了什么|改变了|前后对比|有什么不同)/.test(q)) {
      return guidance(snapshot, "change", previous);
    }

    // 2. 显示增益 / 亮度 / 线性光强（优先于“测量”，避免“增益影响测量吗”误路由）
    if (/(增益|亮度|太暗|看不清|旁瓣|归一化|线性|I\(0\))/i.test(q)) {
      return {
        text: `显示增益（当前 ${p.gain.toFixed(1)}）使用对数映射来拉亮微弱的次级旁瓣，方便肉眼和投影观察；它不会改变物理规律、暗纹位置，也不会影响探针的线性相对光强 I / I(0) 读数和导出数据。可在光屏右上角“显示设置”中调节。`,
      };
    }

    // 3. 测量与探针
    if (/(测量|测点|探针|检查.*测|怎么测|如何测|间距是多少)/.test(q)) {
      if (snapshot.marks.length >= 2) {
        return guidance(snapshot, "measure", previous);
      }
      const target = f
        ? `当前理论${f.label}为 ${f.value.toFixed(2)} mm（${f.formula}）。`
        : "自由光阑可直接在截面上读取峰谷位置。";
      return {
        text: `点击上方“测量”按钮展开探针面板，在光屏或截面曲线上点击想要的位置（方向键可微调），依次点击“记录此位置”记录至少两个点，即可自动计算 Δx、Δy 并让我帮你核对。${target}${farFieldNote}`,
        highlight: f ? f.highlight : null,
      };
    }

    // 3. 波长与颜色
    if (/(波长|颜色|红光|绿光|蓝光|紫光|单色|λ|lambda)/i.test(q)) {
      const ratio = (650 / 532).toFixed(2);
      const currentInfo = f
        ? `当前 λ = ${p.wavelength} nm，理论${f.label}为 ${f.value.toFixed(2)} mm（${f.formula}）。`
        : `当前波长 λ = ${p.wavelength} nm。`;
      return {
        text: `在夫琅禾费远场衍射中，图案的横向尺度与波长 λ 成正比。波长越长（如红光 650 nm 相对绿光 532 nm 约大 ${ratio} 倍），衍射角越大、条纹或光斑越宽；蓝紫光则更紧凑。${currentInfo}你可以点击左侧“${p.wavelength} nm · ${p.distance.toFixed(1)} m”摘要切换波长，或直接运行绿光换红光对照。${farFieldNote}`,
        highlight: f ? f.highlight : null,
        planId: canPlan("wavelength"),
      };
    }

    // 4. 屏距 L
    if (/(屏距|距离|拉远|拉近|离屏|观察屏.*远|\bL\b)/.test(q)) {
      const currentInfo = f
        ? `当前 L = ${p.distance.toFixed(1)} m，理论${f.label}为 ${f.value.toFixed(2)} mm（${f.formula}）。`
        : `当前屏距 L = ${p.distance.toFixed(1)} m。`;
      return {
        text: `衍射图案的线度与屏距 L 成正比：把观察屏拉远一倍，角分布不变，但屏上条纹间距或暗环半径会放大一倍；同时菲涅耳数 Nꜰ = r² / (λL) 减小，远场近似更准确。${currentInfo}${farFieldNote}`,
        highlight: f ? f.highlight : null,
      };
    }

    // 5. 孔径 / 缝宽与反比关系（含艾里斑）
    if (/(孔径|孔越|圆孔|小孔|艾里斑|airy|缝宽|缝越|窄|宽|反比|光斑.*大|光斑.*小)/i.test(q)) {
      if (p.kind === "circle") {
        return {
          text: `圆孔衍射的远场图案是光阑的二维傅里叶变换，空间尺度与角频谱成反比：孔径 D 越小，光波受限越强，衍射发散角越大，艾里斑中央亮斑和暗环就越大。公式为 r₁ ≈ 1.22 λL / D，当前 D = ${p.diameter.toFixed(2)} mm，第一暗环半径为 ${f.value.toFixed(2)} mm。拖动左侧“孔径 D”滑块，或点击下方按钮把孔径加倍做对照，就能直观看到半径减半。${farFieldNote}`,
          highlight: "ring",
          planId: canPlan("diameter"),
        };
      }
      if (p.kind === "single") {
        return {
          text: `单缝衍射中，中央主极大半宽 u₁ = λL / a 与缝宽 a 成反比：缝越窄，衍射扩展越明显，中央亮纹反而越宽。当前缝宽 a = ${p.width.toFixed(3)} mm，理论中央主极大半宽为 ${f.value.toFixed(2)} mm。${farFieldNote}`,
          highlight: "minima",
        };
      }
      if (p.kind === "double" || p.kind === "grating") {
        return {
          text: `在${names[p.kind]}中，缝宽 a = ${p.width.toFixed(3)} mm 控制的是外部“单缝衍射包络”的宽度（a 越小，包络越宽，能看到的干涉条纹越多）；而条纹本身的周期则由缝间距 d = ${p.spacing.toFixed(3)} mm 决定（Δu = λL / d = ${f.value.toFixed(2)} mm）。${farFieldNote}`,
          highlight: "period",
          planId: canPlan("spacing"),
        };
      }
      return {
        text: `衍射图案与光阑几何尺度成反比关系：在自由光阑中，你画出的透光细节越细小，远场频谱展宽就越明显。${farFieldNote}`,
      };
    }

    // 6. 缝间距 / 双缝 / 条纹疏密 / 缺级
    if (/(缝间距|间距|双缝|条纹|疏|密|缺级|包络)/.test(q)) {
      if (p.kind === "double" || p.kind === "grating") {
        const ratio = (p.spacing / p.width).toFixed(2);
        return {
          text: `${names[p.kind]}的干涉条纹周期满足 Δu = λL / d：缝间距 d 增大时条纹变密，d 减小时条纹变疏。当前 d = ${p.spacing.toFixed(3)} mm、a = ${p.width.toFixed(3)} mm（d / a ≈ ${ratio}），干涉因子周期为 ${f.value.toFixed(2)} mm；当干涉极大恰好落在单缝衍射暗纹位置时会出现“缺级”。${farFieldNote}`,
          highlight: "period",
          planId: canPlan("spacing"),
        };
      }
      return {
        text: `干涉条纹间距 Δu = λL / d 适用于双缝或多缝光栅。当前是${names[p.kind]}，你可以点击左上角实验下拉切换到“双缝干涉”或“多缝光栅”，拖动缝间距 d 观察条纹疏密变化。${farFieldNote}`,
        highlight: f ? f.highlight : null,
      };
    }

    // 7. 光栅 / 狭缝数 N
    if (/(光栅|缝数|狭缝数|主极大|次极大|锐利|变尖)/.test(q)) {
      const extra =
        p.kind === "grating"
          ? `当前为 ${p.count} 缝光栅（d = ${p.spacing.toFixed(3)} mm），相邻主极大间距 Δu = ${f.value.toFixed(2)} mm。`
          : `当前是${names[p.kind]}，切换到“多缝光栅”后可在“更多光阑参数”中调节狭缝数量 N（3~6）。`;
      return {
        text: `多缝光栅中，保持缝间距 d 不变而增加狭缝数 N 时，主极大的位置不变（仍为 Δu = λL / d），但主极大峰值宽度按 1 / N 变窄、更锐利，相邻主极大之间会出现 N - 2 个微弱的次极大。${extra}${farFieldNote}`,
        highlight: f ? f.highlight : null,
      };
    }

    // 8. 旋转角度
    if (/(旋转|角度|倾斜|转.*度|方向)/.test(q)) {
      return {
        text:
          p.kind === "circle"
            ? `圆孔具有旋转对称性，因此旋转光阑不会改变远场艾里斑图案。如果切换到单缝、双缝或光栅，旋转角度 θ 会使远场衍射图案同步旋转 θ。${farFieldNote}`
            : `二维傅里叶变换具有旋转不变性：光阑旋转 ${p.rotation}°，远场观察屏上的衍射图案也会同步旋转 ${p.rotation}°，且条纹垂直于狭缝长边方向。你可以在左侧“更多光阑参数”里拖动旋转角度观察。${farFieldNote}`,
        highlight: f ? f.highlight : null,
      };
    }

    // 10. 菲涅耳数 / 远场模型 / FFT / 仿真说明
    if (/(菲涅耳|远场|夫琅禾费|近似|阈值|FFT|傅里叶|仿真|原理|公式|模型)/i.test(q)) {
      const fText = f ? `当前关键公式为 ${f.formula}（${f.label} = ${f.value.toFixed(2)} mm）。` : "";
      return {
        text: `本实验采用标量、傍轴、夫琅禾费远场近似：光屏光强正比于光阑透射函数二维傅里叶变换的模平方。标准光阑用解析式直接计算，自由绘制用 256×256 光阑与 1024×1024 零填充 FFT 计算，全部数据均为本地仿真。当前菲涅耳数 Nꜰ = ${snapshot.metrics.fresnelNumber.toFixed(4)}（教学提示阈值为 Nꜰ ≤ 0.1）。${fText}`,
        highlight: f ? f.highlight : null,
      };
    }

    // 11. 自由绘制
    if (/(自由绘制|手绘|画笔|自定义|自己画)/.test(q)) {
      return {
        text: `点击左侧“自由绘制 →”或实验下拉里的“自由绘制光阑”，即可展开大画布并使用画笔、橡皮、撤销功能（也支持方向键移动、空格绘制）。白色区域表示透光，程序会用二维 FFT 实时计算该任意形状光阑的远场衍射图案。`,
      };
    }

    // 12. 问候 / 功能介绍 / 使用帮助
    if (/(你好|您好|hello|hi|帮我做什么|能做什么|有什么功能|怎么用|怎么操作|怎么玩|推荐.*实验)/i.test(q)) {
      const currentDesc = describe(snapshot);
      return {
        text: `你好！我是你的光学实验助教（当前实验：${currentDesc}），可以帮你做四件事：\n1. 物理答疑：直接问“为什么孔越小光斑越大”“红光和蓝光有什么区别”等问题；\n2. 一句话调参对照：直接输入或语音说“把孔径调到 0.5 mm”“双缝间距减半对比”“换成红光看看”；\n3. 光屏标注与测量核对：标出理论暗环/条纹周期，并核对你记录的测点间距；\n4. 预测挑战：切换到上方“预测挑战”完成三关阶梯测试并生成评估报告。`,
        highlight: f ? f.highlight : null,
      };
    }

    // 13. 解释当前图案
    if (/(解释|当前图案|这是什么|看到什么|帮我.*看)/.test(q)) {
      return guidance(snapshot, "explain", previous);
    }

    // 13. 兜底：结合当前实验快照诚实引导
    const summary = f
      ? `当前为${describe(snapshot)}，理论${f.label}为 ${f.value.toFixed(2)} mm（${f.formula}）。`
      : `当前为${describe(snapshot)}。`;
    return {
      text: `我目前运行在本地物理规则模式下（尚未接入云端大模型），暂时无法完整理解“${q}”的泛化语义。\n${summary}\n你可以直接用自然语言问我：\n· 为什么孔/缝越小，光斑或条纹越宽？\n· 改变波长、屏距、缝间距或旋转角度会怎样？\n· 显示增益、菲涅耳数或测量探针怎么看？`,
      highlight: f ? f.highlight : null,
    };
  }
  function makePlan(snapshot, id) {
    const p = snapshot.parameters;
    if (id === "diameter") {
      if (p.kind !== "circle")
        throw new Error("这条指令需要圆孔实验。请先在左侧选择“圆孔”。");
      if (p.diameter * 2 > 0.7 + 1e-9)
        throw new Error(
          "孔径加倍后超过 0.70 mm。请先把孔径调至 0.35 mm 或更小。",
        );
      return {
        id,
        key: "diameter",
        from: p.diameter,
        to: Number((p.diameter * 2).toFixed(3)),
        title: "圆孔直径加倍",
        snapshot,
      };
    }
    if (id === "spacing") {
      if (p.kind !== "double")
        throw new Error("这条指令需要双缝实验。请先在左侧选择“双缝”。");
      const to = p.spacing / 2;
      if (to < p.width + 0.01 - 1e-9)
        throw new Error("减半后两缝太近，请先减小缝宽或增大缝间距。");
      if (Math.abs(to / 0.005 - Math.round(to / 0.005)) > 1e-6)
        throw new Error(
          "减半结果不在 0.005 mm 的调节步长上。请将缝间距设为 0.30 mm 等可精确减半的数值。",
        );
      return {
        id,
        key: "spacing",
        from: p.spacing,
        to,
        title: "双缝间距减半",
        snapshot,
      };
    }
    if (id === "wavelength") {
      if (p.wavelength !== 532)
        throw new Error("先将波长设为 532 nm，建立绿光基准后再切换为红光。");
      return {
        id,
        key: "wavelength",
        from: 532,
        to: 650,
        title: "绿光换成红光",
        snapshot,
      };
    }
    throw new Error("未识别的实验指令。");
  }
  function comparisonText(before, after) {
    const a = feature(before.parameters),
      b = feature(after.parameters);
    if (!a || !b)
      return "对照已完成。原实验保存为虚线，当前实验为实线；请在相同坐标下比较光强分布。";
    return `${b.label}：${a.value.toFixed(2)} → ${b.value.toFixed(2)} mm（${(b.value / a.value).toFixed(2)} 倍）。下方截面中，虚线为改变前，实线为改变后。${b.formula}；读数来自远场模型。`;
  }
  function evaluatePrediction(value, challengeIndex = 0) {
    const item = challenges[challengeIndex] || challenges[0];
    const valid = item.choices.map((c) => c.value);
    if (!valid.includes(value)) throw new Error("请先选择预测。");
    const correct = value === item.correctPrediction;
    return {
      correct,
      text: correct ? item.rightText : item.wrongText,
    };
  }
  function evaluateReason(reasonValue, predictionValue, challengeIndex = 0) {
    const item = challenges[challengeIndex] || challenges[0];
    const correct = reasonValue === item.correctReason;
    const predRight = predictionValue === item.correctPrediction;
    return {
      correct,
      text: correct
        ? `${item.reasonRight}${predRight ? " 本关预测与原理解释均一次掌握。" : " 你已结合实验曲线修正了初始直觉。"}`
        : item.reasonWrong,
    };
  }
  function assessmentSummary(records) {
    const total = challenges.length;
    const completed = records.filter((r) => r && r.done).length;
    const firstTry = records.filter((r) => r && r.done && r.predictionCorrect).length;
    const missedTopics = challenges
      .filter((_, i) => records[i]?.done && !records[i]?.predictionCorrect)
      .map((c) => c.topic);
    const review =
      missedTopics.length === 0
        ? "三项核心物理规律（孔径反比、双缝周期、波长缩放）预测与推导全部准确，可进一步在自由绘制模式探索二维傅里叶变换！"
        : `你在「${missedTopics.join("、")}」上通过对照实验修正了直觉，建议结合截面虚实线再次巩固反比与正比关系。`;
    return {
      completed,
      total,
      firstTry,
      text: `已完成全部 ${completed}/${total} 关评估（初始预测正确 ${firstTry}/${total}）。${review}`,
    };
  }
  const api = {
    names,
    labels,
    units,
    challenges,
    signature,
    feature,
    describe,
    guidance,
    parseNaturalPlan,
    answerQuestion,
    makePlan,
    comparisonText,
    evaluatePrediction,
    evaluateReason,
    assessmentSummary,
  };
  root.AssistantCore = api;
  if (typeof module !== "undefined" && module.exports) module.exports = api;
})(globalThis);
