export const MAX_SOURCE = 100_000;

export function watchId(value) {
  try {
    const url = new URL(value);
    const ids = url.searchParams.getAll("v");
    return url.origin === "https://www.youtube.com" && !url.username && !url.password &&
      url.pathname === "/watch" && ids.length === 1 && /^[\w-]{11}$/.test(ids[0]) ? ids[0] : null;
  } catch {
    return null;
  }
}

// Serialized by executeScript: keep this independent of extension scope.
export function readTranscript(expectedId) {
  const visible = element => element?.checkVisibility({ visibilityProperty: true, opacityProperty: true });
  const watch = document.querySelector("ytd-watch-flexy");
  if (window.top !== window || location.origin !== "https://www.youtube.com" ||
      location.pathname !== "/watch" || new URL(location.href).searchParams.getAll("v").join(",") !== expectedId ||
      watch?.getAttribute("video-id") !== expectedId) return { state: "late" };

  const panel = target => [...watch.querySelectorAll(`ytd-engagement-panel-section-list-renderer[target-id="${target}"]`)].find(visible);
  const modern = panel("PAmodern_transcript_view");
  const root = modern || panel("engagement-panel-searchable-transcript");
  const title = watch.querySelector("ytd-watch-metadata h1")?.innerText.trim().slice(0, 250) || "";
  if (!root) return { state: "absent" };
  if (root.querySelector('[aria-busy="true"]') || [...root.querySelectorAll("tp-yt-paper-spinner[active], yt-spinner")].some(visible)) {
    return { state: "late" };
  }
  const list = root.querySelector(modern ? "yt-section-list-renderer" : "ytd-transcript-segment-list-renderer");
  if (!visible(list)) {
    return { state: [...root.querySelectorAll("ytd-message-renderer")].some(visible) ? "empty" : "late" };
  }
  const rows = [...list.querySelectorAll(modern ? "transcript-segment-view-model" : "ytd-transcript-segment-renderer")];
  if (rows.length > 5_000) return { state: "large" };
  const filtering = [...root.querySelectorAll('input, textarea, [role="searchbox"]')]
    .some(filter => visible(filter) && String(filter.value ?? filter.innerText ?? "").trim());
  if (filtering || rows.some(row => !visible(row)) ||
      [list, ...list.querySelectorAll("ytd-continuation-item-renderer, [aria-rowcount], [aria-setsize]")].some(node =>
        node.localName === "ytd-continuation-item-renderer" ||
        [node.getAttribute("aria-rowcount"), node.getAttribute("aria-setsize")].some(value => value && +value > rows.length))) {
    return { state: "partial" };
  }
  if (!rows.length) return { state: "empty" };
  const cues = [];
  let size = 0;
  for (const row of rows) {
    const time = row.querySelector(modern ? ".ytwTranscriptSegmentViewModelTimestamp" : ".segment-timestamp");
    const text = row.querySelector(modern ? ".ytAttributedStringHost" : ".segment-text");
    if (!visible(time) || !visible(text)) return { state: "partial" };
    size += text.innerText.length;
    if (size > 100_000) return { state: "large" };
    cues.push({ time: time.innerText.trim(), text: text.innerText.trim() });
  }
  return { state: "rows", videoId: expectedId, title, cues };
}

export function transcriptCues(result) {
  if (result?.state !== "rows") return result ?? { state: "absent" };
  if (!result.cues.length) return { state: "empty" };
  let previous = -1;
  const cues = [];
  for (const { time, text } of result.cues) {
    if (!text || !/^(?:\d+:)?\d{1,3}:[0-5]\d$/.test(time)) return { state: "partial" };
    const seconds = time.split(":").reduce((sum, part) => sum * 60 + Number(part), 0);
    if (seconds < previous) return { state: "partial" };
    previous = seconds;
    cues.push({ id: `c${cues.length + 1}`, time, text });
  }
  return { ...result, state: "ready", cues };
}

export function pasteCues(text) {
  if (text.length > MAX_SOURCE) throw new Error("자막이 너무 길어요. 분석할 범위만 남겨 주세요.");
  return text.split(/\r?\n/).map(line => line.trim()).filter(Boolean)
    .map((line, index) => ({ id: `c${index + 1}`, time: null, text: line }));
}
