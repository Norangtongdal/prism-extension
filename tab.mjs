import { watchId } from "./captions.mjs";

export async function activeDocument(tabs, windowId) {
  const [tab] = await tabs.query({ active: true, windowId });
  return { tab: tab?.id, url: tab?.url, id: watchId(tab?.url), title: tab?.title?.replace(/ - YouTube$/, "").slice(0, 250) || "" };
}

export function sameDocument(a, b) {
  return a.tab === b.tab && a.id === b.id && a.url === b.url;
}

export function invalidates(current, tabId, change) {
  return current.tab === tabId && (change.status === "loading" ||
    (Object.hasOwn(change, "url") && change.url !== current.url));
}
