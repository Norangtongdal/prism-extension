const prefix = "prism.record.";

export function recordStore(local) {
  const key = id => `${prefix}${id}`;
  return {
    async list() {
      const all = await local.get(null);
      return Object.entries(all).filter(([name]) => name.startsWith(prefix)).map(([, value]) => value)
        .sort((a, b) => b.createdAt - a.createdAt);
    },
    async save(source, answers, draft) {
      if (!answers || !draft.trim() || draft.length > 500) throw new Error("세 단계의 답과 초안을 확인해 주세요.");
      const record = {
        id: crypto.randomUUID(), createdAt: Date.now(),
        source: { id: source.id, title: source.title },
        answers: {
          step1: { kind: answers.step1.kind, value: answers.step1.value },
          ...Object.fromEntries([2, 3].map(stage => {
            const { keywords, clue, text } = answers[`step${stage}`];
            return [`step${stage}`, { keywords, clue, text }];
          })),
        },
        draft: draft.trim(),
      };
      await local.set({ [key(record.id)]: record });
      return record;
    },
    async edit(id, draft) {
      const record = (await local.get(key(id)))[key(id)];
      if (!record || !draft.trim() || draft.length > 500) throw new Error("저장된 기록 또는 수정할 글을 확인해 주세요.");
      await local.set({ [key(id)]: { ...record, draft: draft.trim() } });
    },
    async remove(id) {
      await local.remove(key(id));
    },
    async clear() {
      const all = await local.get(null);
      await local.remove(Object.keys(all).filter(name => name.startsWith(prefix)));
    },
  };
}
