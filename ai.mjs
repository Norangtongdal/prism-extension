const english = { type: "text", languages: ["en"] };
const model = { expectedInputs: [english], expectedOutputs: [english] };
export const AI_TASKS = {
  prompt: ["LanguageModel", model],
  toEnglish: ["Translator", { sourceLanguage: "ko", targetLanguage: "en" }],
  toKorean: ["Translator", { sourceLanguage: "en", targetLanguage: "ko" }],
};

export async function availability(key, platform = globalThis) {
  const [name, options] = AI_TASKS[key];
  if (!platform[name]?.availability) return "absent";
  try {
    return await platform[name].availability(options);
  } catch {
    return "unavailable";
  }
}

function release(session, signal) {
  if (!signal?.aborted) session.destroy();
}

// Call directly from a click handler, not after an async availability check.
export async function prepare(key, report, signal, platform = globalThis) {
  const [name, options] = AI_TASKS[key];
  if (!platform[name]?.create) throw new Error("이 Chrome에서는 이 AI 기능을 쓸 수 없어요.");
  let session;
  try {
    session = await platform[name].create({
      ...options, signal,
      monitor: monitor => monitor.addEventListener("downloadprogress", event =>
        report(Math.round(event.loaded * 100))),
    });
  } catch {
    throw new Error("모델을 준비하지 못했어요. Chrome 상태를 확인하고 버튼을 다시 눌러 주세요.");
  } finally {
    if (session) release(session, signal);
  }
}

export class PromptBudgetError extends Error {}

export function localAI(signal, platform = globalThis) {
  const translators = new Map();
  async function ready(key) {
    signal.throwIfAborted();
    if (await availability(key, platform) !== "available") {
      throw new Error(key === "prompt" ? "기기 내 AI 모델을 먼저 준비해 주세요." : "한국어 번역 모델을 먼저 준비해 주세요.");
    }
    signal.throwIfAborted();
    const [name, options] = AI_TASKS[key];
    return platform[name].create({ ...options, signal });
  }
  return {
    async translate(key, text) {
      if (!text) return text;
      try {
        if (!translators.has(key)) translators.set(key, await ready(key));
        const translator = translators.get(key);
        if (typeof translator.measureInputUsage === "function" &&
            await translator.measureInputUsage(text, { signal }) > translator.inputQuota) {
          throw new PromptBudgetError("번역할 자막 한 줄이 너무 길어요. 줄을 나눠 다시 시도해 주세요.");
        }
        const output = await translator.translate(text, { signal });
        if (typeof output !== "string" || !output.trim()) throw new Error();
        return output.trim();
      } catch (error) {
        if (error instanceof PromptBudgetError) throw error;
        throw new Error("기기 내 번역에 실패했어요. 번역 모델을 확인하고 다시 시도해 주세요.");
      }
    },
    async json(prompt, responseConstraint, reserve = 750) {
      const session = await ready("prompt");
      try {
        // Measure the same prompt and constraint passed to generation; reserve output separately.
        const options = { responseConstraint, signal };
        const measured = await session.measureContextUsage(prompt, options);
        const remaining = session.contextWindow - session.contextUsage;
        if (!Number.isFinite(measured) || !Number.isFinite(remaining) || measured + reserve + 64 > remaining) {
          throw new PromptBudgetError("이 기기의 AI가 한 번에 처리할 수 있는 분량을 넘었어요.");
        }
        try {
          return JSON.parse(await session.prompt(prompt, options));
        } catch (error) {
          if (error?.name === "QuotaExceededError") {
            throw new PromptBudgetError("이 기기의 AI가 한 번에 처리할 수 있는 분량을 넘었어요.");
          }
          throw new Error("기기 내 AI가 읽을 수 있는 형식으로 답하지 못했어요. 다시 시도해 주세요.");
        }
      } finally {
        release(session, signal);
      }
    },
    close() {
      for (const translator of translators.values()) release(translator, signal);
      translators.clear();
    },
  };
}
