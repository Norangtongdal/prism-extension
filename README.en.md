[한국어](README.md)

# Prism Extension

A Chrome side-panel extension that briefs the current YouTube video from its captions and carries the work into Prism's three-stage reflection. No build, dependencies, Prism account, or API key required.

## Install and prepare

1. In desktop Chrome, open `chrome://extensions`, enable Developer mode, and select **Load unpacked** to choose this `prism-extension` directory.
2. Open a regular YouTube video at `https://www.youtube.com/watch?v=…`. Use the **Prism** toolbar button on that tab to open the panel and grant access to the current page. If the button is hidden, find Prism in the browser's Extensions menu. Use the button again after switching tabs if Prism cannot see the video.
3. In **기기 내 AI 준비** (on-device AI setup), check the writing model and the Korean↔English translators. Select **모델 준비** (prepare model) for each model you need. Each download starts only after a click; wait for **사용할 수 있어요** (available). Chrome manages the model files, and they may need internet access and free disk space. The extension does not upload captions or answers.
4. Korean captions use both translators, because Prism requests an English input/output session from the Prompt API. English captions do not need input translation, but the briefing is still translated into Korean. Reflection also uses both translators. If the models are not available, you can still answer, edit, and save locally.

See Chrome's [built-in AI requirements](https://developer.chrome.com/docs/ai/get-started), [Prompt API](https://developer.chrome.com/docs/ai/prompt-api), and [Translator API](https://developer.chrome.com/docs/ai/translator-api).

## Get a briefing and write a reflection

1. In the YouTube video description, expand the description and select **스크립트 표시** (Show transcript). Leave the transcript open and clear any transcript search. Back in Prism, select the language shown on the transcript and click **자막 가져오기** (import captions). Prism reads the regular visible transcript, not the live captions over the player. If the panel is missing, incomplete, or unsupported, use **자막 직접 붙여넣기** (paste captions directly), check the video identifier, and paste the relevant lines. Pasted captions are labeled as a user-selected range with line references rather than timestamps.
2. Inspect **30초 상황 정리** (30-second situation summary) and expand **자막 근거** (caption evidence) to compare each claim with its original caption. The briefing represents what the video says, not independently verified facts. If an input is too large or any range cannot be processed, Prism withholds the whole briefing. Paste a smaller range to retry.
3. Choose **내 생각 정리** (organize my thoughts). Pick or enter an issue, answer the second question with one keyword or free text, then answer the third with up to three keywords or free text. **잘 모르겠어요** (I'm not sure) replaces other keywords and can include one clue. **건너뛰기** (skip) opens an empty local editor without creating a record.
4. Select **정리 보기** (view the draft). Edit the draft directly. **다듬기** (refine) starts a fresh rewrite using your current edit and answers. If AI fails or you edit while it works, your text stays. **이 정리로 댓글 초안 쓰기** (draft a comment from this reflection) opens a separate local editor, not a comment submitted to YouTube.
5. **비공개로 기록하기** (save privately) stores only the raw answers, edited draft, video ID/title, and save time in extension-local storage. Open **비공개 생각 기록** (private thought records) to view, edit, or delete a record or clear all records. Captions, translations, generated briefings, and unsaved text do not persist. Changing tab or video clears the in-memory work, so save first if you want to keep it.

## Verification

```sh
node --test tests/*.test.mjs
```

The tests use caption DOM fixtures, model doubles, and in-memory storage. They cover the permission contract, caption states and timestamps, all-range briefing input, citation and shape checks, model failure, answer branching, stale work, and record operations.

With existing Chromium 159, the unpacked extension registered its toolbar panel behavior. The extension page passed the manual three-stage workflow, fallback draft, failed refinement preserving edits, and local save/reopen/edit/delete. Both system color schemes were exercised.

Separately, the collector read 174 timestamped rows from a real YouTube transcript in headed Chromium, after the transcript was opened through the YouTube UI. That check did not exercise the toolbar's `activeTab` grant.

The installed Google Chrome reported `158.0.8127.88`. The unpacked panel was verified in Chromium, not in Google Chrome.

In the Chromium extension page and in a secure YouTube tab in installed Chrome, the Prompt API reported `unavailable` and both Korean translator directions reported `downloadable`. No models were downloaded. Live Korean generation and refinement, and activeTab-mediated same-tab navigation, remain to be verified on a device with the models ready.

## Panel styling

Panel styling uses local ParadoxBox assets at `06c6b4c`. It uses system font fallbacks and does not load external assets.

## License

The source code in this repository is licensed under the [Apache License 2.0](LICENSE). The copyright notice is `Copyright 2026 NorangTongDal`; the contributor list and attribution notice are in [NOTICE](NOTICE). CSS and design-token files count as source code.

The license covers source code only. Prism and NorangTongDal characters, logos and design assets are not covered, including assets added to this repository later or distributed by other Prism repositories. They are Copyright 2026 NorangTongDal, all rights reserved: not licensed under the Apache License 2.0, with no right to copy, modify or redistribute them.

Third-party software and content remain under their own licenses.

Section 6 of the Apache License 2.0 grants no rights to trade names, trademarks, service marks or product names. Having this repository does not give you the right to present "Prism" or "NorangTongDal" names or logos as your own.
