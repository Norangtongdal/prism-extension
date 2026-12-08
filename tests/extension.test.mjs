import assert from "node:assert/strict";
import { readFileSync, existsSync } from "node:fs";
import test from "node:test";
import vm from "node:vm";
import { AI_TASKS, availability, localAI, prepare, PromptBudgetError } from "../ai.mjs";
import { pasteCues, readTranscript, transcriptCues, watchId } from "../captions.mjs";
import { makeBriefing, nextQuestion, writeDraft } from "../generation.mjs";
import { recordStore } from "../records.mjs";
import { activeDocument, invalidates, sameDocument } from "../tab.mjs";
import { commentDraft, MANUAL, RequestSlot, Thought, UNSURE } from "../thought.mjs";
import { transcriptFixture, videoId, videoURL } from "./transcript-fixture.mjs";

const signal = () => new AbortController().signal;
const read = path => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");
const capture = (mode = "normal") => transcriptCues(vm.runInNewContext(
  `(${readTranscript.toString()})(${JSON.stringify(videoId)})`, { URL, ...transcriptFixture(mode) },
));

test("MV3 uses only the requested permissions and local entry points", () => {
  const manifest = JSON.parse(read("manifest.json"));
  assert.equal(manifest.manifest_version, 3);
  assert.deepEqual(manifest.permissions.sort(), ["activeTab", "scripting", "sidePanel", "storage"].sort());
  for (const key of ["host_permissions", "optional_host_permissions", "content_scripts", "web_accessible_resources"]) {
    assert.equal(Object.hasOwn(manifest, key), false);
  }
  assert.match(manifest.content_security_policy.extension_pages, /connect-src 'none'/);
  assert.match(read(manifest.background.service_worker), /openPanelOnActionClick: true/);
  for (const [, path] of read(manifest.side_panel.default_path).matchAll(/(?:href|src)="([^"]+)"/g)) {
    assert.equal(existsSync(new URL(`../${path}`, import.meta.url)), true, path);
  }
  assert.match(read("panel.mjs"), /frameIds: \[0\] \}, func: readTranscript/);
  assert.doesNotMatch(read("panel.mjs"), /innerHTML|fetch\(|storage\.sync/);
});

test("only the exact YouTube watch URL and top-frame matching video allow import", () => {
  assert.equal(watchId(videoURL), videoId);
  for (const url of [
    videoURL.replace("www.youtube.com", "m.youtube.com"),
    videoURL.replace("www.youtube.com", "www.youtube.com.example.org"),
    videoURL.replace("https:", "http:"), videoURL.replace("/watch", "/shorts"),
    `${videoURL}&v=${videoId}`, videoURL.replace("/watch", ":8080/watch"),
  ]) assert.equal(watchId(url), null, url);
  assert.equal(capture("mismatch").state, "late");
  assert.equal(capture("iframe").state, "late");
});

test("transcript keeps original Korean cues and timestamps; incomplete states fail closed", () => {
  const result = capture();
  assert.equal(result.state, "ready");
  assert.equal(result.cues[1].time, "0:20");
  assert.equal(result.cues[1].text, "평일에는 저녁 여덟 시까지 운영합니다.");
  assert.equal(capture("modern").cues[2].time, "1:03");
  for (const mode of ["absent", "empty", "late", "partial", "filtered", "hidden"]) {
    assert.equal(capture(mode).state, ["filtered", "hidden"].includes(mode) ? "partial" : mode);
  }
  assert.equal(transcriptCues({ state: "rows", cues: [{ time: "0:03", text: "ok" }, { time: "0:02", text: "back" }] }).state, "partial");
  assert.deepEqual(pasteCues("00:13 original\n\nsecond"), [
    { id: "c1", time: null, text: "00:13 original" }, { id: "c2", time: null, text: "second" },
  ]);
  assert.deepEqual(pasteCues(" \n "), []);
});

function fixtureAI({ final, breakChunk, split = false } = {}) {
  const seen = [];
  return {
    seen,
    async translate(_kind, text) { return text; },
    async json(prompt, schema) {
      const data = JSON.parse(prompt.split("\nDATA: ").at(-1));
      if (/Extract 1/.test(prompt)) {
        if (split && data.length > 8) throw new PromptBudgetError();
        seen.push(...data.map(cue => cue.id));
        if (breakChunk && data.some(cue => cue.id === breakChunk)) throw new Error("chunk failed");
        return { facts: [{ text: "Opening", ids: [data[0].id] }, { text: "End", ids: [data.at(-1).id] }], unknowns: [] };
      }
      const ids = [...new Set(data.flatMap(group => group.facts.flatMap(fact => fact.ids)))];
      if (!schema.properties.overview) {
        return { facts: [{ text: "Condensed", ids: [ids[0], ids[Math.floor(ids.length / 2)], ids.at(-1)] }], unknowns: [] };
      }
      return final?.(ids) ?? {
        overview: { text: "Overview", ids: [ids[0], ids[Math.floor(ids.length / 2)], ids.at(-1)] },
        facts: [{ text: "Claim", ids: [ids[0]] }], unknowns: ["No date"], question: "Which issue?",
        options: ["One", "Two", "Three", "Four"],
      };
    },
  };
}

test("long input visits every range once, with recursive token splitting and retained evidence IDs", async () => {
  const cues = pasteCues(Array.from({ length: 140 }, (_, i) => `${i} ${"library ".repeat(19)}`).join("\n"));
  const ai = fixtureAI({ split: true });
  const progress = [];
  const result = await makeBriefing(ai, cues, "ko", (done, all) => progress.push([done, all]));
  assert.deepEqual(ai.seen, cues.map(cue => cue.id));
  assert.deepEqual(progress.at(-1), [140, 140]);
  assert.equal(result.overview.ids[0], "c1");
  assert.equal(result.overview.ids.at(-1), "c140");
});

test("no partial briefing is returned on failed chunk, unknown citation, invalid shape, or oversized cue", async () => {
  const cues = pasteCues(Array.from({ length: 130 }, () => "library ".repeat(20)).join("\n"));
  await assert.rejects(makeBriefing(fixtureAI({ breakChunk: "c100" }), cues, "en"), /chunk failed/);
  const bad = ids => ({ overview: { text: "Overview", ids: ["invented"] }, facts: [{ text: "Claim", ids: [ids[0]] }],
    unknowns: [], question: "Question", options: ["A", "B", "C", "D"] });
  await assert.rejects(makeBriefing(fixtureAI({ final: bad }), cues.slice(0, 5), "en"), /근거/);
  await assert.rejects(makeBriefing(fixtureAI({ final: () => ({ facts: ["no"] }) }), cues.slice(0, 5), "en"), /형식/);
  await assert.rejects(makeBriefing(fixtureAI(), pasteCues("a".repeat(3_300)), "en"), /너무 길어요/);
});

test("model readiness is explicit and preparation alone creates a downloadable model", async () => {
  assert.equal(await availability("prompt", {}), "absent");
  for (const state of ["unavailable", "downloadable", "downloading", "available"]) {
    assert.equal(await availability("prompt", { LanguageModel: { availability: async () => state } }), state);
  }
  const calls = [];
  const platform = { LanguageModel: {
    availability: async options => { calls.push(options); return "downloadable"; },
    create: async ({ signal: _, monitor, ...options }) => {
      calls.push(options);
      monitor({ addEventListener: (_, fn) => fn({ loaded: 0.25 }) });
      return { destroy() { calls.push("destroy"); } };
    },
  } };
  await assert.rejects(localAI(signal(), platform).json("test", {}), /먼저 준비/);
  assert.equal(calls.length, 1);
  await prepare("prompt", percent => calls.push(percent), signal(), platform);
  assert.deepEqual(calls, [AI_TASKS.prompt[1], AI_TASKS.prompt[1], 25, "destroy"]);
  await assert.rejects(localAI(signal(), { Translator: { availability: async () => "available", create: async () => ({
    translate: async () => { throw new Error("translation failed"); },
    destroy() {},
  }) } }).translate("toEnglish", "테스트"), /기기 내 번역에 실패/);
});

test("Prompt budgets include schema and output reserve, sessions are disposed, and parsing fails explicitly", async () => {
  let destroyed = 0, measuredConstraint, constraint;
  const platform = { LanguageModel: {
    availability: async () => "available",
    create: async () => ({
      contextWindow: 1000,
      contextUsage: 0,
      measureContextUsage: async (value, { responseConstraint }) => {
        measuredConstraint = responseConstraint;
        return value.length + JSON.stringify(responseConstraint).length;
      },
      prompt: async (prompt, options) => {
        constraint = options.responseConstraint;
        if (prompt === "quota") throw new DOMException("browser quota", "QuotaExceededError");
        return "not JSON";
      },
      destroy: () => { destroyed++; },
    }),
  } };
  const ai = localAI(signal(), platform);
  const schema = { type: "object" };
  await assert.rejects(ai.json("x".repeat(200), schema), PromptBudgetError);
  assert.equal(measuredConstraint, schema);
  await assert.rejects(ai.json("short", schema), /형식/);
  assert.equal(constraint, schema);
  await assert.rejects(ai.json("quota", schema), PromptBudgetError);
  assert.equal(destroyed, 3);
});

test("follow-up and refine use answers and current edit, never caption data", async () => {
  const asks = [];
  const ai = { translate: async (_direction, text) => text, json: async prompt => {
    asks.push(prompt);
    if (prompt.includes("stage 3")) return { question: "판단은?", options: ["하나", "둘", "셋"], clues: ["가", "나", "다"] };
    return { draft: "내 생각입니다." };
  } };
  await nextQuestion(ai, 3, ["쟁점 A", "답변 B"]);
  await writeDraft(ai, ["쟁점 A", "답변 B", "답변 C"], "직접 고친 글");
  assert.match(asks[0], /\["쟁점 A","답변 B"\]/);
  assert.match(asks[1], /"answers":\["쟁점 A","답변 B","답변 C"\],"editedDraft":"직접 고친 글"/);
});

function answerThought() {
  const thought = new Thought();
  thought.setFirst("choice", MANUAL[1].options[0]);
  thought.next();
  thought.prompts[2] = MANUAL[2];
  thought.keywords(MANUAL[2].options[0]);
  thought.next();
  thought.prompts[3] = MANUAL[3];
  thought.setText("내 판단");
  return thought;
}

test("three steps, single and multi choice, exclusive unsure/clue, back and changed branch", () => {
  const thought = new Thought();
  assert.equal(thought.next(), false);
  thought.setFirst("custom", "a".repeat(100));
  assert.equal(thought.first.value.length, 80);
  assert.equal(thought.next(), true);
  thought.prompts[2] = MANUAL[2];
  thought.keywords(MANUAL[2].options[0]);
  thought.keywords(MANUAL[2].options[1]);
  assert.deepEqual(thought.later[2].keywords, [MANUAL[2].options[1]]);
  thought.keywords(UNSURE);
  thought.clue(MANUAL[2].clues[0]);
  thought.clue(MANUAL[2].clues[1]);
  assert.equal(thought.later[2].clue, MANUAL[2].clues[1]);
  thought.setText("두 번째 직접 입력");
  thought.next();
  thought.prompts[3] = MANUAL[3];
  for (const option of MANUAL[3].options) thought.keywords(option);
  assert.equal(thought.later[3].keywords.length, 3);
  thought.keywords(UNSURE);
  assert.deepEqual(thought.later[3].keywords, [UNSURE]);
  thought.setText("세 번째 직접 입력");
  thought.back();
  thought.back();
  assert.equal(thought.later[2].clue, MANUAL[2].clues[1]);
  assert.deepEqual(thought.later[3].keywords, [UNSURE]);
  thought.setFirst("choice", MANUAL[1].options[1]);
  assert.deepEqual(thought.later[2], { keywords: [], clue: null, text: "두 번째 직접 입력" });
  assert.deepEqual(thought.later[3], { keywords: [], clue: null, text: "세 번째 직접 입력" });
  assert.equal(thought.prompts[2], undefined);
  assert.equal(thought.skip(), true);
  assert.equal(thought.answers(), null);
  assert.equal(thought.draft, "");
  assert.ok(commentDraft("초안", 0).endsWith("초안"));
});

test("request and edit version protect drafts; tab activation and watch navigations invalidate", async () => {
  const thought = answerThought();
  thought.next();
  thought.setDraft(thought.skeleton());
  assert.match(thought.draft, /왜냐하면/);
  const start = thought.editVersion;
  thought.setDraft("수정");
  assert.equal(thought.applyDraft("늦은 AI", start), false);
  assert.equal(thought.draft, "수정");
  assert.equal(thought.applyDraft("최신 AI", thought.editVersion), true);
  const slot = new RequestSlot(), old = slot.start(), next = slot.start();
  assert.equal(old.signal.aborted, true);
  assert.equal(old.current(), false);
  assert.equal(next.current(), true);
  slot.reset();
  assert.equal(next.current(), false);
  const a = await activeDocument({ query: async () => [{ id: 7, url: videoURL }] }, 1);
  assert.equal(sameDocument(a, { ...a, tab: 8 }), false);
  assert.equal(sameDocument(a, { ...a, id: null }), false);
  assert.equal(invalidates(a, 7, { url: `${videoURL.replace(videoId, "a9BCdeFGh_1")}` }), true);
  assert.equal(invalidates(a, 7, { status: "loading" }), true);
  assert.equal(invalidates(a, 8, { status: "loading" }), false);
});

test("private records save only answers, edited draft and metadata; reopen, edit, delete and clear", async () => {
  const storage = {
    items: { unrelated: "keep" },
    async get(key) { return structuredClone(key === null ? this.items : { [key]: this.items[key] }); },
    async set(update) { Object.assign(this.items, structuredClone(update)); },
    async remove(keys) { for (const key of [keys].flat()) delete this.items[key]; },
  };
  const records = recordStore(storage);
  const thought = answerThought();
  thought.next();
  const source = { id: videoId, title: "제목", cues: ["caption secret"], url: videoURL };
  const saved = await records.save(source, thought.answers(), "직접 고친 글");
  assert.deepEqual(saved.source, { id: videoId, title: "제목" });
  assert.doesNotMatch(JSON.stringify(saved), /caption secret|youtube\.com/);
  const reopened = recordStore(storage);
  assert.deepEqual(await reopened.list(), [saved]);
  await reopened.edit(saved.id, "다시 고침");
  assert.equal((await records.list())[0].draft, "다시 고침");
  await records.remove(saved.id);
  assert.deepEqual(await reopened.list(), []);
  await records.save(source, thought.answers(), "한 번 더");
  await reopened.clear();
  assert.deepEqual(storage.items, { unrelated: "keep" });
});
