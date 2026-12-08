export const UNSURE = "잘 모르겠어요";
export const MANUAL = {
  1: { question: "어떤 쟁점부터 생각해 보고 싶나요?", options: ["문제의 원인", "당사자의 입장", "판단 기준", "앞으로의 대응"] },
  2: { question: "이 쟁점에서 가장 마음에 걸리는 점은 무엇인가요?", options: ["영향", "공정성", "실현 가능성"], clues: ["당사자 이야기", "비교 사례", "실제 영향"] },
  3: { question: "앞선 답을 돌아보면, 지금 어떤 판단을 내리고 싶나요?", options: ["보완", "신중함", "변화"], clues: ["판단이 바뀔 조건", "더 필요한 정보", "다음에 할 일"] },
};
const laterAnswer = (text = "") => ({ keywords: [], clue: null, text });
const frames = [
  "이 이슈는 한쪽으로 정리하기 어려운 문제라고 봐요.",
  "저는 이 부분에서 가장 먼저 사람이 떠올랐어요.",
  "제가 보기엔 기준부터 분명히 해야 하는 문제예요.",
  "지금 단계에서 중요한 건 서두르지 않는 거라고 생각해요.",
  "숫자보다 실제로 겪는 사람 이야기가 먼저라고 느꼈어요.",
];

export function commentDraft(draft, index = Math.floor(Math.random() * frames.length)) {
  return `${frames[index]} ${draft.trim()}`.trim();
}

export class Thought {
  stage = 1;
  first = null;
  custom = "";
  later = { 2: laterAnswer(), 3: laterAnswer() };
  prompts;
  draft = "";
  editVersion = 0;
  saving = false;

  constructor(initial = MANUAL[1]) {
    this.prompts = { 1: initial };
  }

  invalidateAfter(stage) {
    for (let i = stage + 1; i <= 3; i++) {
      this.later[i] = laterAnswer(this.later[i].text);
      delete this.prompts[i];
    }
    this.setDraft("");
  }

  setFirst(kind, value) {
    const next = { kind, value: value.slice(0, 80).trim() };
    if (kind === "custom") this.custom = value.slice(0, 80);
    if (this.first?.kind === kind && this.first.value === next.value) return;
    this.first = next;
    this.invalidateAfter(1);
  }

  keywords(value) {
    const answer = this.later[this.stage];
    if (!answer || !(value === UNSURE || this.prompts[this.stage]?.options.includes(value))) return;
    const previous = answer.keywords;
    if (previous.includes(value)) answer.keywords = previous.filter(keyword => keyword !== value);
    else if (this.stage === 2 || value === UNSURE || previous.includes(UNSURE)) answer.keywords = [value];
    else if (previous.length < 3) answer.keywords = [...previous, value];
    if (!answer.keywords.includes(UNSURE)) answer.clue = null;
    if (previous !== answer.keywords) this.invalidateAfter(this.stage);
  }

  clue(value) {
    const answer = this.later[this.stage];
    if (!answer?.keywords.includes(UNSURE) || !this.prompts[this.stage]?.clues.includes(value)) return;
    answer.clue = answer.clue === value ? null : value;
    this.invalidateAfter(this.stage);
  }

  setText(value) {
    const answer = this.later[this.stage];
    const next = value.slice(0, 500);
    if (answer && answer.text !== next) {
      answer.text = next;
      this.invalidateAfter(this.stage);
    }
  }

  valid(stage = this.stage) {
    if (stage === 1) return !!this.first?.value;
    const answer = this.later[stage];
    return !!(answer?.keywords.length || answer?.text.trim());
  }

  next() {
    if (!this.valid()) return false;
    this.stage++;
    return true;
  }

  back() {
    if (this.stage > 1) this.stage--;
  }

  skip() {
    if (this.stage !== 1) return false;
    Object.assign(this, new Thought(this.prompts[1]));
    return true;
  }

  get dirty() {
    return !!(this.draft.trim() || this.first?.value || this.valid(2) || this.valid(3));
  }

  answers() {
    return this.valid(1) && this.valid(2) && this.valid(3) ?
      structuredClone({ step1: this.first, step2: this.later[2], step3: this.later[3] }) : null;
  }

  lines(before = 4) {
    const lines = [this.first?.value ?? ""];
    for (let stage = 2; stage < before; stage++) {
      const { keywords, clue, text } = this.later[stage];
      lines.push([keywords.join(", "), clue, text.trim()].filter(Boolean).join(" · "));
    }
    return lines;
  }

  skeleton() {
    const [one, two, three] = this.lines();
    const heading = `내가 고른 쟁점: ${one}\n내 생각: ${two.slice(0, 103)}\n지금의 판단: ${three.slice(0, 103)}\n\n왜냐하면 `;
    return heading + [this.later[2].text.trim(), this.later[3].text.trim()].filter(Boolean).join(" ").slice(0, 500 - heading.length);
  }

  setDraft(value) {
    this.draft = value.slice(0, 500);
    this.editVersion++;
  }

  applyDraft(value, version) {
    if (this.stage !== 4 || this.editVersion !== version) return false;
    this.setDraft(value);
    return true;
  }
}

export class RequestSlot {
  #current;
  reset() {
    this.#current?.abort();
    this.#current = undefined;
  }
  start() {
    this.reset();
    const controller = new AbortController();
    this.#current = controller;
    return { signal: controller.signal, current: () => this.#current === controller };
  }
}
