// content.js — v3.0
// YouTube renames its CSS classes regularly (e.g. .yt-lockup-metadata-view-model__title
// became .ytLockupMetadataViewModelTitle), so this script relies on custom element
// names and on the video links themselves, never on generated class names.
const browserAPI = (typeof browser !== "undefined") ? browser : chrome;

const BTN_CLASS = "yt-dlp-download-btn";
const LABEL = "⬇ Download";

// Video cards: current layout (yt-lockup-view-model) + legacy renderers + Shorts
const CARD_SELECTOR = [
  "yt-lockup-view-model",
  "ytd-video-renderer",
  "ytd-compact-video-renderer",
  "ytd-grid-video-renderer",
  "ytd-rich-grid-media",
  "ytd-playlist-video-renderer",
  "ytd-reel-item-renderer",
  "ytm-shorts-lockup-view-model",
  "ytm-shorts-lockup-view-model-v2"
].join(",");

const LINK_SELECTOR = "a[href*='/watch?v='], a[href^='/shorts/'], a[href*='youtube.com/shorts/']";
const ID_RE = /(?:[?&]v=|\/shorts\/)([\w-]{11})/;

function idFromHref(href) {
  const m = ID_RE.exec(href || "");
  return m ? m[1] : null;
}

// Resolved at click time: YouTube recycles card elements, so an ID read at
// injection time can be stale by the time the user clicks.
function getCardVideoId(card) {
  for (const a of card.querySelectorAll(LINK_SELECTOR)) {
    const id = idFromHref(a.getAttribute("href") || a.href);
    if (id) return id;
  }
  return null;
}

function getWatchVideoId() {
  return new URLSearchParams(location.search).get("v");
}

function flash(btn, state, text) {
  btn.dataset.state = state;
  btn.textContent = text;
  clearTimeout(btn._timer);
  if (state !== "busy") {
    btn._timer = setTimeout(() => {
      delete btn.dataset.state;
      btn.textContent = LABEL;
    }, 3000);
  }
}

function createButton(resolveId) {
  const btn = document.createElement("button");
  btn.type = "button";
  btn.className = BTN_CLASS;
  btn.textContent = LABEL;
  btn.title = "Download with yt-dlp";

  btn.addEventListener("click", async (e) => {
    e.preventDefault();
    e.stopPropagation();
    const videoId = resolveId();
    if (!videoId) return flash(btn, "error", "No video ID");

    flash(btn, "busy", "…");
    let ok = false;
    try {
      const res = await browserAPI.runtime.sendMessage({ action: "download", videoId });
      ok = !!(res && res.ok);
    } catch (err) {
      console.warn("[YT-DLP] sendMessage failed:", err);
    }
    flash(btn, ok ? "queued" : "error", ok ? "Queued" : "Server offline");
  });
  return btn;
}

function injectIntoCards() {
  document.querySelectorAll(CARD_SELECTOR).forEach((card) => {
    if (card.querySelector("." + BTN_CLASS)) return;
    if (card.querySelector(CARD_SELECTOR)) return;   // only innermost cards
    if (!getCardVideoId(card)) return;               // playlists, channels, ads...

    const btn = createButton(() => getCardVideoId(card));
    btn.classList.add("yt-dlp-download-btn--card");

    const heading = card.querySelector("h3");
    (heading || card).appendChild(btn);
  });
}

function injectWatchButton() {
  if (location.pathname !== "/watch") {
    document.querySelectorAll(".yt-dlp-download-btn--watch").forEach((b) => b.remove());
    return;
  }
  const title = document.querySelector(
    "ytd-watch-metadata #title h1, #above-the-fold #title h1, ytd-watch-metadata h1"
  );
  if (!title || !title.parentElement) return;
  if (title.parentElement.querySelector(".yt-dlp-download-btn--watch")) return;

  const btn = createButton(getWatchVideoId);
  btn.classList.add("yt-dlp-download-btn--watch");
  title.insertAdjacentElement("afterend", btn);
}

function scan() {
  injectIntoCards();
  injectWatchButton();
}

// YouTube mutates the DOM constantly: coalesce bursts into one scan per frame.
let scheduled = false;
function scheduleScan() {
  if (scheduled) return;
  scheduled = true;
  requestAnimationFrame(() => {
    scheduled = false;
    scan();
  });
}

new MutationObserver(scheduleScan).observe(document.documentElement, { childList: true, subtree: true });
document.addEventListener("yt-navigate-finish", scheduleScan);
scan();
