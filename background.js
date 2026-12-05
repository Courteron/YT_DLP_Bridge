// background.js — v3.0
const browserAPI = (typeof browser !== "undefined") ? browser : chrome;

const WS_URL = "ws://127.0.0.1:8765";
const RECONNECT_DELAY = 3000;
const CONNECT_TIMEOUT = 4000;
const DEFAULT_SETTINGS = { format: "mp4", quality: "720p" };

let ws = null;
let reconnectTimer = null;
const ports = new Set();          // popups connected
let downloadsSnapshot = {};       // last list sent by the server

function isOpen() {
  return ws && ws.readyState === WebSocket.OPEN;
}

function connectWebSocket() {
  if (ws && (ws.readyState === WebSocket.OPEN || ws.readyState === WebSocket.CONNECTING)) return;

  const sock = new WebSocket(WS_URL);
  ws = sock;

  sock.onopen = () => {
    console.log("[YT-DLP] connected");
    broadcastToPopups({ event: "ws_status", status: "connected" });
  };

  sock.onmessage = (evt) => {
    let data = null;
    try { data = JSON.parse(evt.data); } catch (e) { return; }
    if (data.event === "downloads_list" && data.downloads) {
      downloadsSnapshot = data.downloads;
    }
    broadcastToPopups(data);
  };

  sock.onclose = () => {
    if (ws === sock) ws = null;
    broadcastToPopups({ event: "ws_status", status: "disconnected" });
    clearTimeout(reconnectTimer);
    reconnectTimer = setTimeout(connectWebSocket, RECONNECT_DELAY);
  };

  sock.onerror = () => {
    broadcastToPopups({ event: "ws_status", status: "error" });
    // onclose follows and schedules the reconnect
  };
}

// Wait (up to `timeout` ms) for the socket to be open. The background page can be
// put to sleep by the browser, so the first click after a pause must reconnect first.
function waitForOpen(timeout) {
  return new Promise((resolve) => {
    if (isOpen()) return resolve(true);
    connectWebSocket();
    const t0 = Date.now();
    const iv = setInterval(() => {
      if (isOpen()) { clearInterval(iv); resolve(true); }
      else if (Date.now() - t0 > timeout) { clearInterval(iv); resolve(false); }
    }, 100);
  });
}

async function sendToServer(payload) {
  if (!(await waitForOpen(CONNECT_TIMEOUT))) return false;
  try {
    ws.send(JSON.stringify(payload));
    return true;
  } catch (e) {
    console.error("[YT-DLP] send failed:", e);
    return false;
  }
}

async function getSettings() {
  try {
    const r = await browserAPI.storage.local.get("settings");
    return Object.assign({}, DEFAULT_SETTINGS, r.settings || {});
  } catch (e) {
    return Object.assign({}, DEFAULT_SETTINGS);
  }
}

// Popup passes its own format/quality; the YouTube page buttons use the saved ones.
async function requestDownload(videoId, overrides = {}) {
  const saved = await getSettings();
  return sendToServer({
    type: "download",
    videoId,
    format: overrides.format || saved.format,
    quality: overrides.quality || saved.quality
  });
}

function broadcastToPopups(message) {
  for (const port of ports) {
    try { port.postMessage(message); } catch (e) { /* port gone */ }
  }
}

// Messages from content script / popup
browserAPI.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (!msg || !msg.action) {
    sendResponse({ ok: false, error: "missing action" });
    return;
  }
  if (msg.action === "download") {
    if (!msg.videoId) {
      sendResponse({ ok: false, error: "missing videoId" });
      return;
    }
    requestDownload(msg.videoId, msg).then((ok) => sendResponse({ ok }));
    return true; // async response
  }
  if (msg.action === "getDownloads") {
    sendResponse({ ok: true, downloads: downloadsSnapshot });
    return;
  }
  sendResponse({ ok: false, error: "unknown action" });
});

// Long-lived port used by the popup
browserAPI.runtime.onConnect.addListener((port) => {
  if (!port) return;
  ports.add(port);
  connectWebSocket();

  port.postMessage({ event: "downloads_list", downloads: downloadsSnapshot });
  port.postMessage({ event: "ws_status", status: isOpen() ? "connected" : "disconnected" });

  port.onDisconnect.addListener(() => ports.delete(port));

  port.onMessage.addListener(async (msg) => {
    if (!msg) return;
    if (msg.action === "download" && msg.videoId) {
      const ok = await requestDownload(msg.videoId, msg);
      try { port.postMessage({ event: "download_request_sent", ok, videoId: msg.videoId }); } catch (e) {}
    }
    if (msg.action === "getDownloads") {
      port.postMessage({ event: "downloads_list", downloads: downloadsSnapshot });
    }
  });
});

connectWebSocket();
