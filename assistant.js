(() => {
  "use strict";
  const $ = (id) => document.getElementById(id);
  const Core = AssistantCore;
  let previous = null,
    latest = null,
    plan = null,
    controller = null;
  let provider = null,
    operationRunning = false,
    prediction = null;
  let challengeComplete = false;
  let currentLevel = 0;
  let voiceSpeak = false;
  const challengeRecords = Core.challenges.map(() => ({
    done: false,
    predictionCorrect: false,
  }));
  const history = [];
  const wide = matchMedia("(min-width: 1280px)");

  function openAssistant(open, focus = true) {
    $("assistantPanel").hidden = !open;
    document.body.classList.toggle("assistant-open", open);
    $("assistantToggle").setAttribute("aria-expanded", String(open));
    if (focus) (open ? $("closeAssistant") : $("assistantToggle")).focus();
    if (open && !wide.matches)
      $("assistantPanel").scrollIntoView({ block: "start", behavior: "auto" });
  }
  $("assistantToggle").addEventListener("click", () =>
    openAssistant($("assistantPanel").hidden),
  );
  $("closeAssistant").addEventListener("click", () => openAssistant(false));
  $("assistantPanel").addEventListener("keydown", (event) => {
    if (event.key === "Escape") {
      event.preventDefault();
      openAssistant(false);
    }
  });
  function selectTab(name) {
    document.querySelectorAll("[data-assistant-tab]").forEach((button) => {
      const active = button.dataset.assistantTab === name;
      button.setAttribute("aria-selected", String(active));
      button.tabIndex = active ? 0 : -1;
      $(button.getAttribute("aria-controls")).hidden = !active;
    });
  }
  const tabs = [...document.querySelectorAll("[data-assistant-tab]")];
  tabs.forEach((button, index) => {
    button.addEventListener("click", () =>
      selectTab(button.dataset.assistantTab),
    );
    button.addEventListener("keydown", (event) => {
      const offsets = {
        ArrowRight: 1,
        ArrowLeft: -1,
        Home: -index,
        End: tabs.length - 1 - index,
      };
      if (!(event.key in offsets)) return;
      event.preventDefault();
      const next =
        tabs[(index + offsets[event.key] + tabs.length) % tabs.length];
      selectTab(next.dataset.assistantTab);
      next.focus();
    });
  });
  function refresh() {
    const snapshot = LightLab.getSnapshot();
    if (snapshot) {
      if (latest && Core.signature(snapshot) !== Core.signature(latest))
        previous = latest;
      latest = snapshot;
      $("assistantContext").textContent = Core.describe(snapshot);
    } else $("assistantContext").textContent = "正在更新实验…";
    document
      .querySelectorAll("[data-question], #sendQuestion, #prepareComparison")
      .forEach((button) => {
        button.disabled = !snapshot || !!controller || operationRunning;
      });
    $("runComparison").disabled = !snapshot || !plan || operationRunning;
    $("runChallenge").disabled =
      !snapshot ||
      operationRunning ||
      challengeComplete ||
      !$("predictionChoices").querySelector("input:checked");
  }
  document.addEventListener("lightlab:change", refresh);
  document.addEventListener("lightlab:busy", refresh);
  document.addEventListener("lightlab:measure", refresh);
  function feedback(id, text, error = false) {
    const node = $(id);
    node.hidden = false;
    node.textContent = text;
    node.classList.toggle("feedback-error", error);
  }
  function freeze(value) {
    if (value && typeof value === "object" && !Object.isFrozen(value)) {
      Object.values(value).forEach(freeze);
      Object.freeze(value);
    }
    return value;
  }
  function speakReply(text) {
    if (!voiceSpeak || !("speechSynthesis" in window)) return;
    try {
      window.speechSynthesis.cancel();
      const utter = new SpeechSynthesisUtterance(
        String(text || "").replace(/\s+/g, " ").slice(0, 360),
      );
      utter.lang = "zh-CN";
      utter.rate = 1.05;
      window.speechSynthesis.speak(utter);
    } catch {
      // ignore speech synthesis restrictions
    }
  }
  function inferIntent(message) {
    if (/(调到|设为|改成|改为|换成|切换|变为|加倍|翻倍|减半|缩小一半|拉远|拉近|旋转\s*-?\d|看看|对比一下|试一下)/.test(message))
      return "unknown";
    if (/测量|测点|误差/.test(message)) return "measure";
    if (/变化|刚才|调参/.test(message)) return "change";
    return "unknown";
  }
  async function ask(message, intent = inferIntent(message)) {
    const snapshot = LightLab.getSnapshot();
    if (!snapshot || controller || operationRunning) return;
    freeze(snapshot);
    const prior = previous
      ? freeze(JSON.parse(JSON.stringify(previous)))
      : null;
    const requestController = new AbortController();
    controller = requestController;
    refresh();
    $("cancelAnswer").hidden = false;
    const conversation = $("assistantConversation");
    conversation.querySelector(".conversation-empty")?.remove();
    const card = document.createElement("article");
    card.className = "answer-card";
    const question = document.createElement("h4");
    question.textContent = message;
    const stamp = document.createElement("p");
    stamp.className = "answer-snapshot";
    stamp.textContent = `${provider ? provider.name : "预设反馈"} · ${Core.describe(snapshot)}`;
    const body = document.createElement("p");
    body.className = "answer-text";
    body.textContent = "正在生成反馈…";
    card.append(question, stamp, body);
    const details = document.createElement("details");
    details.className = "snapshot-details";
    const summary = document.createElement("summary");
    summary.textContent = "查看本次实验快照";
    const values = document.createElement("p");
    values.textContent =
      Object.keys(Core.labels)
        .map(
          (key) =>
            `${Core.labels[key]} ${snapshot.parameters[key]} ${Core.units[key]}`,
        )
        .join(" · ") +
      ` · 测点 ${snapshot.marks.length} 个（含其他光阑的备用参数）`;
    details.append(summary, values);
    card.append(details);
    conversation.prepend(card);
    while (conversation.children.length > 6)
      conversation.lastElementChild.remove();
    conversation.scrollTop = 0;
    const request = freeze({
      version: 1,
      message,
      intent,
      snapshot,
      previous: prior,
      history: history.slice(-8),
    });
    try {
      const operation = provider
        ? provider.respond(request, {
            signal: requestController.signal,
            onText(text) {
              if (
                !requestController.signal.aborted &&
                controller === requestController &&
                typeof text === "string"
              )
                body.textContent = text;
            },
          })
        : Promise.resolve(
            intent === "unknown"
              ? Core.answerQuestion(snapshot, message, prior)
              : Core.guidance(snapshot, intent, prior),
          );
      const aborted = new Promise((_, reject) =>
        requestController.signal.addEventListener(
          "abort",
          () => reject(new DOMException("Aborted", "AbortError")),
          { once: true },
        ),
      );
      const answer = await Promise.race([operation, aborted]);
      if (!answer || typeof answer.text !== "string" || !answer.text.trim())
        throw new Error("未收到有效回答");
      body.textContent = answer.text;
      speakReply(answer.text);
      history.push(
        { role: "user", text: message },
        { role: "assistant", text: answer.text },
      );
      if (history.length > 8) history.splice(0, history.length - 8);
      if (answer.customPlan) {
        const cp = answer.customPlan;
        const box = document.createElement("div");
        box.className = "inline-plan-box";
        const diff = document.createElement("div");
        diff.className = "inline-plan-diff";
        diff.textContent = cp.diffText;
        const runBtn = document.createElement("button");
        runBtn.type = "button";
        runBtn.className = "assistant-primary";
        runBtn.textContent = "确认执行并保存对照";
        const status = document.createElement("p");
        status.className = "hint";
        status.setAttribute("role", "status");
        runBtn.addEventListener("click", async () => {
          if (operationRunning) return;
          operationRunning = true;
          runBtn.disabled = true;
          status.textContent = "正在保存基准并计算新图案…";
          refresh();
          try {
            const outcome = await LightLab.runComparison(cp.patch);
            const resultText = Core.comparisonText(outcome.before, outcome.after);
            status.textContent = resultText;
            speakReply(resultText);
          } catch (error) {
            status.textContent = `未执行：${error.message}`;
            runBtn.disabled = false;
          } finally {
            operationRunning = false;
            refresh();
          }
        });
        box.append(diff, runBtn, status);
        card.append(box);
      }
      if (["ring", "minima", "period"].includes(answer.highlight)) {
        const show = document.createElement("button");
        show.className = "text-button";
        show.textContent = "在光屏上标注";
        const status = document.createElement("p");
        status.className = "hint";
        status.setAttribute("role", "status");
        show.addEventListener("click", () => {
          try {
            LightLab.highlight(answer.highlight, snapshot);
            status.textContent = "已标注理论位置；改变实验参数后自动清除。";
            if (!wide.matches)
              $("screenWrap").scrollIntoView({
                block: "center",
                behavior: "auto",
              });
          } catch (error) {
            status.textContent = error.message;
          }
        });
        card.append(show, status);
      }
      if (["diameter", "spacing", "wavelength"].includes(answer.planId)) {
        const propose = document.createElement("button");
        propose.textContent = "查看建议的对照操作";
        propose.className = "text-button";
        propose.addEventListener("click", () => {
          selectTab("compare");
          $("comparisonIntent").value = answer.planId;
          preparePlan(answer.planId, snapshot);
        });
        card.append(propose);
      }
    } catch (error) {
      body.textContent =
        error.name === "AbortError"
          ? "已停止生成。可重新提问。"
          : `回复未完成：${error.message}。可以重试。`;
    } finally {
      if (controller === requestController) {
        controller = null;
        $("cancelAnswer").hidden = true;
        refresh();
      }
      conversation.scrollTop = 0;
    }
  }
  document
    .querySelectorAll("[data-question]")
    .forEach((button) =>
      button.addEventListener("click", () =>
        ask(button.textContent, button.dataset.question),
      ),
    );
  $("assistantForm").addEventListener("submit", (event) => {
    event.preventDefault();
    const message = $("assistantInput").value.trim();
    if (message && !controller && LightLab.getSnapshot()) {
      ask(message);
      $("assistantInput").value = "";
    }
  });
  $("cancelAnswer").addEventListener("click", () => controller?.abort());
  function preparePlan(id, snapshot = LightLab.getSnapshot()) {
    $("comparisonFeedback").hidden = true;
    plan = null;
    $("operationCard").hidden = true;
    try {
      if (!snapshot) throw new Error("实验正在计算，请稍后重试。");
      plan = Core.makePlan(snapshot, id);
      $("operationTitle").textContent = plan.title;
      const diff = $("operationDiff");
      if (diff) {
        diff.replaceChildren();
        const label = document.createElement("span");
        label.className = "diff-label";
        label.textContent = `改变参数 · ${Core.labels[plan.key]}`;
        const values = document.createElement("span");
        values.className = "diff-values";
        values.textContent = `${plan.from} → ${plan.to} ${Core.units[plan.key]}`;
        diff.append(label, values);
        diff.hidden = false;
      }
      $("operationDetails").textContent =
        `基准：${Core.describe(plan.snapshot)}\n其余光学参数保持不变。`;
      $("operationCard").hidden = false;
    } catch (error) {
      feedback("comparisonFeedback", error.message, true);
    }
    refresh();
  }
  $("prepareComparison").addEventListener("click", () =>
    preparePlan($("comparisonIntent").value),
  );
  $("comparisonIntent").addEventListener("change", () => {
    plan = null;
    $("operationCard").hidden = true;
    $("comparisonFeedback").hidden = true;
    refresh();
  });
  $("runComparison").addEventListener("click", async () => {
    if (!plan || operationRunning) return;
    const current = LightLab.getSnapshot();
    if (!current || Core.signature(current) !== Core.signature(plan.snapshot)) {
      feedback(
        "comparisonFeedback",
        "实验已变化，请重新生成操作卡，确认新的基准参数。",
        true,
      );
      return;
    }
    operationRunning = true;
    refresh();
    feedback("comparisonFeedback", "正在保存基准并计算新图案…");
    try {
      const outcome = await LightLab.runComparison({ [plan.key]: plan.to });
      feedback(
        "comparisonFeedback",
        Core.comparisonText(outcome.before, outcome.after),
      );
      plan = null;
      $("operationCard").hidden = true;
    } catch (error) {
      feedback("comparisonFeedback", error.message, true);
    } finally {
      operationRunning = false;
      refresh();
    }
  });
  function step(name) {
    const order = ["Predict", "Experiment", "Reflect"];
    const currentIndex = order.indexOf(name);
    order.forEach((value, index) => {
      const node = $("step" + value);
      if (value === name) node.setAttribute("aria-current", "step");
      else node.removeAttribute("aria-current");
      if (index < currentIndex) node.dataset.done = "true";
      else delete node.dataset.done;
    });
  }
  function renderChallengeChoices(fieldsetId, inputName, items) {
    const fieldset = $(fieldsetId);
    const legend = fieldset.querySelector("legend");
    fieldset.replaceChildren(legend);
    items.forEach((item) => {
      const label = document.createElement("label");
      const input = document.createElement("input");
      input.type = "radio";
      input.name = inputName;
      input.value = item.value;
      const span = document.createElement("span");
      span.textContent = item.label;
      label.append(input, span);
      fieldset.append(label);
    });
  }
  function updateChallengeScore() {
    const doneCount = challengeRecords.filter((r) => r.done).length;
    if ($("challengeScore")) {
      $("challengeScore").textContent = `已通过 ${doneCount} / ${Core.challenges.length}`;
    }
    document.querySelectorAll("#challengeLevels [data-level]").forEach((btn) => {
      const idx = Number(btn.dataset.level);
      btn.setAttribute("aria-pressed", String(idx === currentLevel));
      if (challengeRecords[idx]?.done) btn.dataset.done = "true";
      else delete btn.dataset.done;
    });
    const summaryNode = $("assessmentSummary");
    if (summaryNode) {
      if (doneCount === Core.challenges.length) {
        const s = Core.assessmentSummary(challengeRecords);
        summaryNode.textContent = `实验评估报告：${s.text}`;
        summaryNode.hidden = false;
      } else {
        summaryNode.hidden = true;
      }
    }
  }
  function loadChallenge(index) {
    currentLevel = index;
    const item = Core.challenges[currentLevel];
    challengeComplete = false;
    prediction = null;
    $("challengeKicker").textContent = item.kicker;
    $("challengePrompt").textContent = item.prompt;
    $("challengeHint").textContent = item.presetHint;
    $("reasonLegend").textContent = item.reasonLegend;
    renderChallengeChoices("predictionChoices", "prediction", item.choices);
    renderChallengeChoices("reasonChoices", "reason", item.reasons);
    $("predictionChoices").disabled = false;
    $("reasonChoices").disabled = false;
    [
      "challengeResult",
      "reflectionForm",
      "reflectionFeedback",
      "restartChallenge",
      "nextChallenge",
    ].forEach((id) => {
      if ($(id)) $(id).hidden = true;
    });
    $("checkReason").disabled = true;
    $("stepReflect").textContent = "3 解释";
    step("Predict");
    updateChallengeScore();
    refresh();
  }
  document.querySelectorAll("#challengeLevels [data-level]").forEach((btn) => {
    btn.addEventListener("click", () => {
      if (operationRunning) return;
      loadChallenge(Number(btn.dataset.level));
    });
  });
  $("predictionChoices").addEventListener("change", refresh);
  $("runChallenge").addEventListener("click", async () => {
    if (operationRunning || challengeComplete) return;
    prediction = $("predictionChoices").querySelector("input:checked")?.value;
    if (!prediction) return;
    const item = Core.challenges[currentLevel];
    operationRunning = true;
    $("predictionChoices").disabled = true;
    step("Experiment");
    refresh();
    feedback("challengeResult", item.runningText);
    try {
      const outcome = await LightLab.runComparison(item.patch, item.baseline);
      const evaluation = Core.evaluatePrediction(prediction, currentLevel);
      const resultText =
        evaluation.text +
        "\n" +
        Core.comparisonText(outcome.before, outcome.after);
      feedback("challengeResult", resultText);
      speakReply(evaluation.text);
      challengeComplete = true;
      step("Reflect");
      $("reflectionForm").hidden = false;
      $("restartChallenge").hidden = false;
    } catch (error) {
      feedback("challengeResult", `实验未完成：${error.message}`, true);
      $("predictionChoices").disabled = false;
      step("Predict");
    } finally {
      operationRunning = false;
      refresh();
    }
  });
  $("reasonChoices").addEventListener("change", () => {
    $("checkReason").disabled = false;
  });
  $("reflectionForm").addEventListener("submit", (event) => {
    event.preventDefault();
    const answer = $("reasonChoices").querySelector("input:checked")?.value;
    if (!answer) return;
    const evalReason = Core.evaluateReason(answer, prediction, currentLevel);
    feedback("reflectionFeedback", evalReason.text, !evalReason.correct);
    speakReply(evalReason.text);
    if (evalReason.correct) {
      $("reasonChoices").disabled = true;
      $("checkReason").disabled = true;
      $("stepReflect").textContent = "3 已完成";
      challengeRecords[currentLevel] = {
        done: true,
        predictionCorrect:
          prediction === Core.challenges[currentLevel].correctPrediction,
      };
      updateChallengeScore();
      if ($("nextChallenge")) {
        $("nextChallenge").hidden = currentLevel >= Core.challenges.length - 1;
      }
    }
  });
  $("nextChallenge")?.addEventListener("click", () => {
    if (currentLevel < Core.challenges.length - 1) {
      loadChallenge(currentLevel + 1);
    }
  });
  $("restartChallenge").addEventListener("click", () => {
    loadChallenge(currentLevel);
  });
  // Native Web Speech API voice input & speech synthesis (no external service/key)
  const SpeechRec = window.SpeechRecognition || window.webkitSpeechRecognition;
  if (SpeechRec && $("voiceInputBtn")) {
    const voiceBtn = $("voiceInputBtn");
    const voiceLabel = $("voiceInputLabel");
    voiceBtn.hidden = false;
    let recognition = null;
    let listening = false;
    voiceBtn.addEventListener("click", () => {
      if (listening && recognition) {
        recognition.stop();
        return;
      }
      recognition = new SpeechRec();
      recognition.lang = "zh-CN";
      recognition.interimResults = false;
      recognition.maxAlternatives = 1;
      listening = true;
      voiceBtn.classList.add("listening");
      if (voiceLabel) voiceLabel.textContent = "正在聆听…";
      recognition.onresult = (event) => {
        const transcript = event.results?.[0]?.[0]?.transcript?.trim();
        if (transcript) {
          $("assistantInput").value = transcript;
          if (!controller && LightLab.getSnapshot()) {
            ask(transcript);
            $("assistantInput").value = "";
          }
        }
      };
      recognition.onerror = () => {
        if (voiceLabel) voiceLabel.textContent = "语音提问";
      };
      recognition.onend = () => {
        listening = false;
        voiceBtn.classList.remove("listening");
        if (voiceLabel) voiceLabel.textContent = "语音提问";
      };
      try {
        recognition.start();
      } catch {
        listening = false;
        voiceBtn.classList.remove("listening");
        if (voiceLabel) voiceLabel.textContent = "语音提问";
      }
    });
  }
  if ("speechSynthesis" in window && $("voiceSpeakToggle")) {
    const speakBtn = $("voiceSpeakToggle");
    speakBtn.hidden = false;
    speakBtn.addEventListener("click", () => {
      voiceSpeak = !voiceSpeak;
      speakBtn.setAttribute("aria-pressed", String(voiceSpeak));
      if (!voiceSpeak) window.speechSynthesis.cancel();
    });
  }
  // Injection point for a later local/server model adapter. No endpoint or key
  // is configured here; the physical controller never executes model text.
  window.LightLabAssistant = Object.freeze({
    version: 1,
    setProvider(adapter) {
      if (
        adapter !== null &&
        (typeof adapter?.name !== "string" ||
          typeof adapter?.respond !== "function")
      )
        throw new TypeError(
          "Provider requires name and respond(request, options)",
        );
      controller?.abort();
      provider = adapter;
      history.length = 0;
      $("assistantMode").textContent = provider
        ? `模型适配器 · ${provider.name}`
        : "本地物理问答引擎 · 预留大模型接口";
      $("assistantModeHint").textContent = provider
        ? "问答由已配置的适配器提供；实验操作仍需点击执行。"
        : "结合实时实验快照回答提问，支持对话调参与三关评估。";
    },
  });
  loadChallenge(0);
  openAssistant(wide.matches, false);
  refresh();
})();
