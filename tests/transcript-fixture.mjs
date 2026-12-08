const entry = (text = "", attrs = {}, children = {}, options = {}) => ({
  innerText: text,
  localName: options.name,
  value: options.value,
  checkVisibility: () => !options.hidden,
  getAttribute: name => attrs[name] ?? null,
  querySelector: selector => children[selector]?.[0] ?? null,
  querySelectorAll: selector => children[selector] ?? [],
});

export const videoId = "a9BCdeFGh_0";
export const videoURL = `https://www.youtube.com/watch?v=${videoId}`;

export function transcriptFixture(mode = "normal") {
  const modern = mode === "modern";
  const row = (time, text, hidden) => entry("", {}, {
    [modern ? ".ytwTranscriptSegmentViewModelTimestamp" : ".segment-timestamp"]: [entry(time)],
    [modern ? ".ytAttributedStringHost" : ".segment-text"]: [entry(text)],
  }, { hidden });
  const rows = mode === "empty" ? [] : [
    row("0:00", "오늘은 도서관 운영 시간에 대해 이야기합니다."),
    row("0:20", "평일에는 저녁 여덟 시까지 운영합니다.", mode === "hidden"),
    row("1:03", "주말 이용 시간은 아직 정하지 않았습니다."),
  ];
  const list = entry("", mode === "partial" ? { "aria-rowcount": "8" } : {}, {
    [modern ? "transcript-segment-view-model" : "ytd-transcript-segment-renderer"]: rows,
  });
  const root = entry("", {}, {
    [modern ? "yt-section-list-renderer" : "ytd-transcript-segment-list-renderer"]: [list],
    '[aria-busy="true"]': mode === "late" ? [entry()] : [],
    'input, textarea, [role="searchbox"]': mode === "filtered" ? [entry("", {}, {}, { value: "도서관" })] : [],
  }, { hidden: mode === "absent" });
  const page = entry("", { "video-id": mode === "mismatch" ? "_1BCdeFGh_0" : videoId }, {
    [`ytd-engagement-panel-section-list-renderer[target-id="${modern ? "PAmodern_transcript_view" : "engagement-panel-searchable-transcript"}"]`]: [root],
    "ytd-watch-metadata h1": [entry("도서관 운영 시간")],
  });
  const frame = {};
  frame.top = mode === "iframe" ? {} : frame;
  return {
    window: frame, location: new URL(videoURL),
    document: entry("", {}, { "ytd-watch-flexy": [page] }),
  };
}
