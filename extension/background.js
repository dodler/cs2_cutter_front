// Фоновый воркер расширения CS2 Cutter (Chrome MV3 + Firefox MV3).
// Все запросы к библиотеке идут отсюда, чтобы не упираться в CORS страниц
// FACEIT/Leetify, и здесь же живёт перехватчик подписанных ссылок из загрузок.

const api = typeof browser !== "undefined" ? browser : chrome;

const DEMO_URL_RE = /\.dem(?:\.bz2|\.zst)?(?:[?#]|$)/i;

// Одноразовый перехватчик загрузки: когда страница (например, FACEIT) не отдала
// подписанную ссылку через fetch напрямую, пользователь или скрипт жмёт «Watch Demo»,
// мы ловим финальный подписанный URL в downloads.onCreated, отменяем локальную
// закачку и отправляем URL сразу в cs2-library.
let armedCapture = null;

function normBase(url) {
  return String(url || "").trim().replace(/\/+$/, "");
}

async function getConfig() {
  const data = await api.storage.local.get(["libBase", "uiBase", "token"]);
  return {
    libBase: normBase(data.libBase),
    uiBase: normBase(data.uiBase),
    token: String(data.token || "").trim(),
  };
}

async function setConfig(patch) {
  const cur = await getConfig();
  const next = {
    libBase: patch.libBase !== undefined ? normBase(patch.libBase) : cur.libBase,
    uiBase: patch.uiBase !== undefined ? normBase(patch.uiBase) : cur.uiBase,
    token: patch.token !== undefined ? String(patch.token || "").trim() : cur.token,
  };
  await api.storage.local.set(next);
  return next;
}

async function readError(res) {
  try {
    const body = await res.json();
    if (body && typeof body.detail === "string") return body.detail;
  } catch {}
  return `HTTP ${res.status}`;
}

async function checkAuth(override) {
  const cfg = override ? { ...await getConfig(), ...override } : await getConfig();
  if (!cfg.libBase) return { ok: false, error: "Не указан адрес библиотеки CS2 Cutter" };
  if (!cfg.token) return { ok: false, error: "Нет токена — откройте CS2 Cutter и нажмите «Подключить»" };
  try {
    const res = await fetch(`${cfg.libBase}/api/auth/me`, {
      headers: { Authorization: `Bearer ${cfg.token}` },
    });
    if (!res.ok) return { ok: false, error: await readError(res) };
    const user = await res.json();
    return { ok: true, user };
  } catch (e) {
    return { ok: false, error: `Нет связи с ${cfg.libBase}: ${e.message || e}` };
  }
}

async function importDemo(payload) {
  const cfg = await getConfig();
  if (!cfg.libBase || !cfg.token) {
    return {
      ok: false,
      needAuth: true,
      error: "Сначала подключите CS2 Cutter в окне расширения",
    };
  }
  const body = { url: payload.url };
  if (payload.source_url) body.source_url = payload.source_url;
  if (payload.map_name) body.map_name = payload.map_name;
  if (payload.played_at != null) body.played_at = payload.played_at;
  if (payload.filename) body.filename = payload.filename;

  try {
    const res = await fetch(`${cfg.libBase}/api/demo-library/import`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${cfg.token}`,
      },
      body: JSON.stringify(body),
    });
    if (!res.ok) {
      return { ok: false, status: res.status, error: await readError(res) };
    }
    const demo = await res.json();
    return { ok: true, demo, uiBase: cfg.uiBase };
  } catch (e) {
    return { ok: false, error: `Ошибка сети: ${e.message || e}` };
  }
}

function armCapture(meta, tabId) {
  if (armedCapture && armedCapture.timer) clearTimeout(armedCapture.timer);
  const expiresAt = Date.now() + 45000;
  const timer = setTimeout(() => {
    if (armedCapture && armedCapture.expiresAt === expiresAt) {
      armedCapture = null;
    }
  }, 45000);
  armedCapture = {
    source_url: meta.source_url || "",
    map_name: meta.map_name || null,
    played_at: meta.played_at != null ? meta.played_at : null,
    tabId,
    expiresAt,
    timer,
  };
  return { ok: true };
}

function safeSendToTab(tabId, msg) {
  if (tabId == null) return;
  try {
    api.tabs.sendMessage(tabId, msg, () => {
      void api.runtime.lastError;
    });
  } catch {}
}

function safeBroadcast(msg) {
  try {
    api.runtime.sendMessage(msg, () => {
      void api.runtime.lastError;
    });
  } catch {}
}

function handleCapturedDownload(item) {
  if (!armedCapture || Date.now() > armedCapture.expiresAt) {
    armedCapture = null;
    return;
  }
  const url = item.finalUrl || item.url || "";
  const fname = item.filename || "";
  if (!url.startsWith("http://") && !url.startsWith("https://")) return;
  const looksDemo =
    DEMO_URL_RE.test(url) ||
    DEMO_URL_RE.test(fname) ||
    /faceit|backblaze|replay\d+\.valve\.net/i.test(url);
  if (!looksDemo) return;

  const capture = armedCapture;
  armedCapture = null;
  if (capture.timer) clearTimeout(capture.timer);

  // Отменяем локальную загрузку, чтобы файл не дублировался на диске пользователя.
  try {
    api.downloads.cancel(item.id, () => {
      void api.runtime.lastError;
      try {
        api.downloads.erase({ id: item.id }, () => {
          void api.runtime.lastError;
        });
      } catch {}
    });
  } catch {}

  const progressMsg = {
    type: "CAPTURE_PROGRESS",
    text: "Ссылка перехвачена, скачиваю в CS2 Cutter…",
  };
  safeSendToTab(capture.tabId, progressMsg);
  safeBroadcast(progressMsg);

  importDemo({
    url,
    source_url: capture.source_url,
    map_name: capture.map_name,
    played_at: capture.played_at,
    filename: fname ? fname.split(/[\\/]/).pop() : undefined,
  }).then((result) => {
    const doneMsg = { type: "CAPTURE_RESULT", result };
    safeSendToTab(capture.tabId, doneMsg);
    safeBroadcast(doneMsg);
  });
}

api.downloads.onCreated.addListener(handleCapturedDownload);
if (api.downloads.onDeterminingFilename) {
  api.downloads.onDeterminingFilename.addListener((item) => {
    handleCapturedDownload(item);
  });
}

async function getRecentDemos() {
  const items = await api.downloads.search({
    orderBy: ["-startTime"],
    limit: 30,
  });
  const out = [];
  for (const item of items) {
    const url = item.finalUrl || item.url || "";
    const fname = item.filename || "";
    if (!url.startsWith("http://") && !url.startsWith("https://")) continue;
    if (!DEMO_URL_RE.test(url) && !DEMO_URL_RE.test(fname)) continue;
    const base = (fname.split(/[\\/]/).pop() || url.split("?")[0].split("/").pop() || "match.dem.zst");
    out.push({
      id: item.id,
      url,
      filename: base,
      startTime: item.startTime,
    });
    if (out.length >= 5) break;
  }
  return out;
}

api.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (!msg || !msg.type) return;

  const handle = async () => {
    switch (msg.type) {
      case "GET_CONFIG":
        return await getConfig();
      case "SET_CONFIG":
        return await setConfig(msg.payload || {});
      case "CHECK_AUTH":
        return await checkAuth(msg.payload);
      case "IMPORT_DEMO":
        return await importDemo(msg.payload || {});
      case "ARM_DOWNLOAD_CAPTURE":
        return armCapture(msg.payload || {}, sender.tab ? sender.tab.id : null);
      case "GET_RECENT_DEMOS":
        return { ok: true, items: await getRecentDemos() };
      default:
        return { ok: false, error: "Unknown message type" };
    }
  };

  handle().then(sendResponse).catch((e) => {
    sendResponse({ ok: false, error: e.message || String(e) });
  });
  return true; // асинхронный ответ
});
