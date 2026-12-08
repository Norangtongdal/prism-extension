import { availability, AI_TASKS, localAI, prepare } from "./ai.mjs";
import { pasteCues, readTranscript, transcriptCues } from "./captions.mjs";
import { makeBriefing, nextQuestion, writeDraft } from "./generation.mjs";
import { recordStore } from "./records.mjs";
import { activeDocument, invalidates, sameDocument } from "./tab.mjs";
import { commentDraft, MANUAL, RequestSlot, Thought, UNSURE } from "./thought.mjs";

const $ = id => document.getElementById(id);
const store = recordStore(chrome.storage.local);
const captionWork = new RequestSlot();
const thoughtWork = new RequestSlot();
const modelWork = new RequestSlot();
let windowId, revision = 0, source = {}, input, briefing, thought, comment, thoughtNote = "";
let recordsVersion = 0;

function node(tag, text, attrs = {}) {
  const element = document.createElement(tag);
  if (text !== undefined) element.textContent = text;
  for (const [name, value] of Object.entries(attrs)) element.setAttribute(name, value);
  return element;
}

function button(label, action, kind = "secondary", pressed) {
  const element = node("button", label, { type: "button", class: `pb-btn pb-btn--${kind}` });
  if (pressed !== undefined) element.setAttribute("aria-pressed", String(pressed));
  element.onclick = action;
  return element;
}

function field(label, value, limit, change, multiline = true) {
  const wrapper = node("label");
  const control = node(multiline ? "textarea" : "input", undefined, { maxlength: limit });
  control.value = value;
  control.oninput = () => change(control.value);
  wrapper.append(node("span", label), control);
  return wrapper;
}

function actions(...children) {
  const row = node("div", undefined, { class: "actions" });
  row.append(...children);
  return row;
}

function confirmAction(message, label) {
  const dialog = $("confirm");
  $("confirm-message").textContent = message;
  $("confirm-action").textContent = label;
  dialog.returnValue = "cancel";
  dialog.showModal();
  return new Promise(resolve => dialog.addEventListener("close", () => resolve(dialog.returnValue === "yes"), { once: true }));
}

function textError(error) {
  // Browser exceptions may include raw prompt text; only display our own fixed messages.
  return error?.constructor === Error && /^[가-힣]/.test(error.message) ?
    error.message : "작업을 마치지 못했어요. 다시 시도해 주세요.";
}

async function confirmDocument(expected, version) {
  const current = await activeDocument(chrome.tabs, windowId);
  if (version !== revision) return false;
  if (sameDocument(expected, current)) return true;
  invalidate();
  useDocument(current);
  return false;
}

function clearCaption() {
  captionWork.reset();
  input = briefing = undefined;
  $("brief").replaceChildren();
  $("caption-note").textContent = "";
  $("retry").hidden = true;
}

function closeThought() {
  thoughtWork.reset();
  thought = comment = undefined;
  thoughtNote = "";
  renderThought();
}

function invalidate() {
  const hadThought = !!(thought?.dirty || comment?.trim());
  revision++;
  source = {};
  clearCaption();
  closeThought();
  $("paste").value = "";
  $("language").value = "";
  if (hadThought) $("caption-note").textContent = "탭이나 영상이 바뀌어 저장하지 않은 생각 정리를 닫았어요.";
  updateSource();
}

function updateSource() {
  $("source").textContent = source.id ?
    `${source.title || "현재 영상"} · ${source.id}` :
    "유튜브 영상 페이지에서 Prism 도구 모음 버튼을 눌러 주세요. 생각은 직접 정리할 수 있어요.";
  $("paste-label").textContent = source.id ? `이 영상에 사용할 자막 · ${source.id}` : "현재 영상의 자막";
  for (const id of ["paste", "import", "pasted", "language"]) $(id).disabled = !source.id;
}

function useDocument(next) {
  source = next;
  updateSource();
}

async function refreshDocument() {
  const version = revision;
  const current = await activeDocument(chrome.tabs, windowId);
  if (version !== revision) return;
  if (source.tab !== undefined && !sameDocument(source, current)) invalidate();
  useDocument(current);
}

const states = {
  absent: "이 Chrome에서 기능을 제공하지 않아요.",
  unavailable: "이 기기에서 사용할 수 없어요.",
  downloadable: "모델을 내려받을 수 있어요.",
  downloading: "모델을 내려받는 중이에요.",
  available: "사용할 수 있어요.",
};
const modelLabels = { prompt: "글쓰기 모델", toEnglish: "한국어 → 영어 번역", toKorean: "영어 → 한국어 번역" };

async function renderModels() {
  const statuses = await Promise.all(Object.keys(AI_TASKS).map(async key => [key, await availability(key)]));
  $("models").replaceChildren(...statuses.map(([key, status]) => {
    const row = node("div");
    row.append(node("p", `${modelLabels[key]}: ${states[status] || states.unavailable}`));
    const start = button(status === "downloading" ? "다운로드 확인" : "모델 준비", async () => {
      const work = modelWork.start();
      start.disabled = true;
      $("model-note").textContent = `${modelLabels[key]} 준비 중…`;
      try {
        await prepare(key, percent => {
          if (work.current()) $("model-note").textContent = `${modelLabels[key]} 다운로드 ${percent}%`;
        }, work.signal);
        if (work.current()) $("model-note").textContent = `${modelLabels[key]}을 사용할 수 있어요.`;
      } catch (error) {
        if (work.current()) $("model-note").textContent = textError(error);
      } finally {
        if (work.current()) await renderModels();
      }
    });
    if (["downloadable", "downloading"].includes(status)) row.append(start);
    return row;
  }), button("모델 상태 새로고침", renderModels, "ghost"));
}

const transcriptStatus = {
  absent: "열린 자막 스크립트 패널을 찾지 못했어요. 영상에서 자막 스크립트를 열거나 직접 붙여넣어 주세요.",
  empty: "자막 스크립트에 읽을 수 있는 줄이 없어요. 다른 자막을 선택하거나 직접 붙여넣어 주세요.",
  late: "영상이나 자막 스크립트가 아직 준비되지 않았어요. 로딩이 끝나면 다시 눌러 주세요.",
  partial: "자막 일부만 확인돼 브리핑을 만들지 않았어요. 전체 자막 또는 보고 싶은 범위를 직접 붙여넣어 주세요.",
  large: "자막이 너무 길어요. 분석할 범위만 남겨 붙여넣어 주세요.",
};

async function collect(mode) {
  const expected = source, version = revision;
  if (!expected.id) return;
  const language = $("language").value;
  if (!language) {
    $("caption-note").textContent = "자막 언어를 먼저 선택해 주세요.";
    $("language").focus();
    return;
  }
  clearCaption();
  const work = captionWork.start();
  $("caption-note").textContent = "자막 확인 중…";
  try {
    if (!(await confirmDocument(expected, version)) || !work.current()) return;
    if (mode === "paste") {
      const cues = pasteCues($("paste").value);
      if (!cues.length) throw new Error("현재 영상의 자막을 먼저 붙여넣어 주세요.");
      input = { cues, language, label: "직접 붙여넣은 자막 범위" };
    } else {
      let results;
      try {
        results = await chrome.scripting.executeScript({
          target: { tabId: expected.tab, frameIds: [0] }, func: readTranscript, args: [expected.id],
        });
      } catch {
        throw new Error("현재 탭에서 자막을 읽을 권한이 없어요. 도구 모음의 Prism 버튼을 누른 뒤 다시 시도해 주세요.");
      }
      if (!(await confirmDocument(expected, version)) || !work.current()) return;
      const result = transcriptCues(results.find(item => item.frameId === 0)?.result);
      if (result.state !== "ready") throw new Error(transcriptStatus[result.state] || transcriptStatus.absent);
      if (result.videoId !== expected.id) return;
      if (result.title) useDocument({ ...source, title: result.title });
      input = { cues: result.cues, language, label: "유튜브 자막 스크립트에서 읽은 범위" };
    }
    $("paste").value = "";
    await generateBriefing();
  } catch (error) {
    if (work.current()) $("caption-note").textContent = textError(error);
  }
}

async function generateBriefing() {
  if (!input) return;
  const expected = source, version = revision, captured = input;
  const work = captionWork.start();
  const ai = localAI(work.signal);
  $("retry").hidden = true;
  $("caption-note").textContent = "기기에서 자막을 읽는 중…";
  try {
    const result = await makeBriefing(ai, captured.cues, captured.language, (done, all) => {
      if (work.current()) $("caption-note").textContent = `자막 ${done}/${all}줄 분석 중…`;
    });
    if (work.current() && await confirmDocument(expected, version) && work.current()) {
      briefing = result;
      renderBriefing(captured, result);
      $("caption-note").textContent = `자막 ${captured.cues.length}줄을 분석했어요.`;
    }
  } catch (error) {
    if (work.current()) {
      $("caption-note").textContent = `${textError(error)} 브리핑 없이 생각을 정리할 수도 있어요.`;
      $("retry").hidden = false;
    }
  } finally {
    ai.close();
  }
}

function renderBriefing(captured, result) {
  const cues = new Map(captured.cues.map(cue => [cue.id, cue]));
  const evidence = fact => {
    const details = node("details");
    details.append(node("summary", "자막 근거"));
    for (const id of fact.ids) {
      const cue = cues.get(id);
      details.append(node("blockquote", `${cue.time ?? `붙여넣기 ${id.slice(1)}번째 줄`} · ${cue.text}`));
    }
    return details;
  };
  const facts = node("ul");
  for (const fact of result.facts) {
    const li = node("li", fact.text);
    li.append(evidence(fact));
    facts.append(li);
  }
  const unknowns = node("ul");
  for (const item of result.unknowns) unknowns.append(node("li", item));
  $("brief").replaceChildren(node("h3", "30초 상황 정리"), node("p", `출처: ${captured.label}`),
    node("p", result.overview.text), evidence(result.overview), node("h3", "영상에서 말하는 핵심 내용"), facts,
    node("h3", "자막으로 확인하기 어려운 점"), result.unknowns.length ? unknowns : node("p", "AI가 따로 짚은 항목은 없어요."),
    node("h3", "오늘의 질문"), node("p", result.question));
}

async function runThought(task, apply, pending, failure, onStale) {
  const active = thought, stage = active.stage, version = revision, expected = source;
  const work = thoughtWork.start();
  const ai = localAI(work.signal);
  const current = () => work.current() && thought === active && thought.stage === stage;
  thoughtNote = pending;
  setThoughtNote();
  try {
    const result = await task(ai);
    if (!current() || !(await confirmDocument(expected, version)) || !current()) return;
    thoughtNote = "";
    if (apply(result)) renderThought();
    else {
      thoughtNote = onStale || "";
      setThoughtNote();
    }
  } catch (error) {
    if (current()) {
      thoughtNote = `${failure} ${textError(error)}`;
      setThoughtNote();
    }
  } finally {
    ai.close();
  }
}

function setThoughtNote() {
  if ($("thought-note")) $("thought-note").textContent = thoughtNote;
}

function advance() {
  thoughtWork.reset();
  thoughtNote = "";
  if (!thought.next()) return;
  const active = thought, stage = thought.stage;
  if (stage < 4) {
    if (active.prompts[stage]) {
      renderThought();
      return;
    }
    // Keep a usable neutral branch ready; never replace its choices after the user makes one.
    active.prompts[stage] = MANUAL[stage];
    renderThought();
    const lines = active.lines(stage);
    const baseline = active.editVersion;
    void runThought(ai => nextQuestion(ai, stage, lines), value => {
      if (active.editVersion !== baseline) return false;
      active.prompts[stage] = value;
      return true;
    }, "앞선 답을 바탕으로 질문을 만드는 중…", "기본 질문으로 계속할 수 있어요.");
    return;
  }
  if (thought.draft) {
    renderThought();
    return;
  }
  thought.setDraft(thought.skeleton());
  renderThought();
  generateDraft(false);
}

function generateDraft(refine) {
  const active = thought, lines = active.lines(), version = active.editVersion;
  const edit = refine ? active.draft.trim() : undefined;
  void runThought(ai => writeDraft(ai, lines, edit), value => active.applyDraft(value, version),
    refine ? "수정한 글을 바탕으로 초안을 다시 쓰는 중…" : "세 답으로 초안을 쓰는 중…",
    "지금 글은 그대로 두었어요.", "직접 고친 글을 그대로 두었어요.");
}

function back() {
  thoughtWork.reset();
  thoughtNote = "";
  if (thought.stage < 4 && !thought.valid() && thought.prompts[thought.stage] === MANUAL[thought.stage]) {
    delete thought.prompts[thought.stage];
  }
  thought.back();
  renderThought();
}

async function leaveThought(message = "지금 나가면 저장하지 않은 내용이 사라져요.") {
  const active = thought, localComment = comment;
  if ((active?.dirty || localComment?.trim()) && !await confirmAction(message, "그만두기")) return false;
  if (active !== thought || localComment !== comment) return false;
  closeThought();
  return true;
}

function renderThought() {
  const root = $("thought");
  root.replaceChildren();
  root.hidden = !thought;
  if (!thought) return;
  const active = thought;
  const note = node("p", thoughtNote, { id: "thought-note", role: "status" });
  root.append(node("h2", comment !== undefined ? "로컬 댓글 초안" : "내 생각 정리"),
    node("p", comment !== undefined ? "이 편집기에만 있는 글이에요. 사이트에 게시하지 않아요." :
      active.stage === 4 ? "완료 · 초안을 직접 고칠 수 있어요." : `${active.stage}/3 · 답변은 나만 볼 수 있어요.`));
  const close = button("닫기", () => leaveThought(), "ghost");
  if (comment !== undefined) {
    root.append(field("로컬 초안", comment, 1000, value => { comment = value; }), actions(close), note);
    return;
  }
  if (active.stage === 4) {
    const refine = button("다듬기", () => generateDraft(true));
    const handoff = button("이 정리로 댓글 초안 쓰기", () => {
      thoughtWork.reset();
      thoughtNote = "";
      comment = commentDraft(active.draft);
      renderThought();
    }, "ghost");
    const save = button("비공개로 기록하기", async () => {
      const answers = active.answers();
      const snapshot = active.draft;
      const version = revision, expected = source;
      active.saving = true;
      sync();
      try {
        if (!(await confirmDocument(expected, version)) || thought !== active) return;
        await store.save(expected.id ? expected : { id: null, title: "직접 생각 정리" }, answers, snapshot);
        if (thought === active && active.stage === 4 && active.draft === snapshot) closeThought();
        $("record-note").textContent = "생각을 이 기기에 저장했어요.";
        await renderRecords();
      } catch (error) {
        if (thought === active) {
          thoughtNote = textError(error);
          setThoughtNote();
        }
      } finally {
        active.saving = false;
        if (thought === active && active.stage === 4) {
          const currentSave = $("save-thought");
          if (currentSave) currentSave.disabled = !active.draft.trim();
        }
      }
    }, "primary");
    save.id = "save-thought";
    function sync() {
      refine.disabled = handoff.disabled = !active.draft.trim();
      save.disabled = active.saving || !active.draft.trim();
    }
    sync();
    root.append(field("내 초안 · 최대 500자", active.draft, 500, value => { active.setDraft(value); sync(); }),
      actions(button("이전", back), refine, save, handoff, close), note);
    return;
  }
  const stage = active.stage, prompt = active.prompts[stage];
  if (stage > 1) root.append(node("p", active.lines(stage).join(" → ")));
  root.append(node("h3", prompt.question));
  const next = button(stage === 3 ? "정리 보기" : "다음", advance, "primary");
  const sync = () => { next.disabled = !active.valid(); };
  const pick = (label, callback, pressed) => button(label, event => {
    callback();
    renderThought();
    [...root.querySelectorAll("button")].find(candidate => candidate.textContent === event.currentTarget.textContent)?.focus();
  }, "secondary", pressed);
  if (stage === 1) {
    root.append(actions(...[...prompt.options, UNSURE].map(value => pick(value, () => active.setFirst("choice", value),
      active.first?.kind === "choice" && active.first.value === value)),
    button("직접 입력", () => {
      active.setFirst("custom", active.custom);
      renderThought();
      root.querySelector("input")?.focus();
    }, "secondary", active.first?.kind === "custom")));
    if (active.first?.kind === "custom") {
      root.append(field("내가 생각할 쟁점 · 최대 80자", active.custom, 80, value => { active.setFirst("custom", value); sync(); }, false));
    }
  } else {
    const answer = active.later[stage];
    root.append(node("p", stage === 2 ? "키워드 1개를 고르거나 직접 적어 주세요." : "키워드를 최대 3개 고르거나 직접 적어 주세요."),
      actions(...[...prompt.options, UNSURE].map(value => pick(value, () => active.keywords(value), answer.keywords.includes(value)))));
    if (answer.keywords.includes(UNSURE)) {
      root.append(node("p", "필요하면 생각할 단서를 하나 골라 보세요."),
        actions(...prompt.clues.map(value => pick(value, () => active.clue(value), answer.clue === value))));
    }
    root.append(field("내 생각 · 최대 500자", answer.text, 500, value => { active.setText(value); sync(); }));
  }
  sync();
  const skip = button("건너뛰기", async () => {
    const version = revision;
    if (active.dirty && !await confirmAction("고른 답을 저장하지 않고 빈 초안으로 이동할까요?", "건너뛰기")) return;
    if (thought !== active || version !== revision || !active.skip()) return;
    comment = "";
    renderThought();
  }, "ghost");
  root.append(actions(stage === 1 ? skip : button("이전", back), next, close), note);
}

async function renderRecords() {
  const version = ++recordsVersion;
  const root = $("records");
  try {
    const records = await store.list();
    if (version !== recordsVersion) return;
    root.replaceChildren();
    if (!records.length) {
      root.append(node("p", "아직 저장한 기록이 없어요."));
      return;
    }
    const run = async operation => {
      try {
        await operation();
        $("record-note").textContent = "기록을 변경했어요.";
        await renderRecords();
      } catch (error) {
        $("record-note").textContent = textError(error);
      }
    };
    for (const record of records) {
      const { step1, step2, step3 } = record.answers;
      const details = node("details");
      const info = node("ol");
      for (const item of [step1.value, ...[step2, step3].map(answer => [...answer.keywords, answer.clue, answer.text].filter(Boolean).join(" · "))]) {
        info.append(node("li", item));
      }
      let edit = record.draft;
      details.append(node("summary", `${record.source.title || record.source.id} · ${new Date(record.createdAt).toLocaleString("ko-KR")}`),
        info, field("저장한 초안", record.draft, 500, value => { edit = value; }),
        actions(button("수정 저장", () => run(() => store.edit(record.id, edit))), button("삭제", async () => {
          if (await confirmAction("이 생각 기록을 삭제할까요?", "삭제")) await run(() => store.remove(record.id));
        }, "ghost")));
      root.append(details);
    }
    root.append(button("모든 기록 삭제", async () => {
      if (await confirmAction("이 기기의 Prism 생각 기록을 전부 삭제할까요?", "모두 삭제")) await run(() => store.clear());
    }, "ghost"));
  } catch {
    if (version === recordsVersion) $("record-note").textContent = "저장한 기록을 읽지 못했어요. 패널을 다시 열어 주세요.";
  }
}

$("import").onclick = () => collect("dom");
$("pasted").onclick = () => collect("paste");
$("retry").onclick = generateBriefing;
$("think").onclick = async () => {
  if (thought && !await leaveThought("지금 쓴 글을 지우고 처음부터 정리할까요?")) return;
  thought = new Thought(briefing ? { question: briefing.question, options: briefing.options } : undefined);
  renderThought();
  const heading = $("thought").querySelector("h2");
  heading.tabIndex = -1;
  heading.focus();
};
window.addEventListener("pagehide", () => {
  thoughtWork.reset();
  modelWork.reset();
  captionWork.reset();
});

updateSource();
void renderModels();
void renderRecords();
windowId = (await chrome.windows.getCurrent()).id;
chrome.tabs.onActivated.addListener(info => {
  if (info.windowId !== windowId) return;
  invalidate();
  void refreshDocument();
});
chrome.tabs.onUpdated.addListener((tabId, change, tab) => {
  if (tab.windowId !== windowId || !tab.active) return;
  if (invalidates(source, tabId, change)) invalidate();
  if (change.status === "complete" || change.url !== undefined || change.title !== undefined || change.status === "loading") void refreshDocument();
});
chrome.tabs.onRemoved.addListener(tabId => {
  if (source.tab === tabId) invalidate();
});
await refreshDocument();
