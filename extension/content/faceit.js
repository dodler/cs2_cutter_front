// Контент-скрипт для страниц матчей FACEIT (faceit.com/*/cs2/room/1-*).
// Работает от имени сессии пользователя в браузере, поэтому не требует
// одобренного серверного Downloads API токена FACEIT.
(() => {
  if (window.__cs2cFaceitLoaded) return;
  window.__cs2cFaceitLoaded = true;
  const ROOM_RE = /^https?:\/\/(?:www\.)?faceit\.com\/(?:[a-z]{2}(?:-[a-z]{2})?\/)?cs2\/room\/(1-[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})/i;
  const W = window.CS2CutterWidget;

  let currentMatchId = null;

  function findFaceitToken() {
    // FACEIT периодически хранит access token в cookie `t` или в localStorage.
    try {
      const m = document.cookie.match(/(?:^|;\s*)t=([^;]+)/);
      if (m && m[1] && m[1].startsWith("eyJ")) return decodeURIComponent(m[1]);
    } catch {}
    try {
      for (let i = 0; i < localStorage.length; i++) {
        const k = localStorage.key(i);
        const v = localStorage.getItem(k) || "";
        if (v.startsWith("eyJ") && v.split(".").length === 3 && v.length > 80) {
          return v;
        }
      }
    } catch {}
    return "";
  }

  async function fetchMatchMeta(matchId) {
    const res = await fetch(`https://api.faceit.com/match/v2/match/${matchId}`, {
      headers: { Accept: "application/json" },
    });
    if (!res.ok) throw new Error(`FACEIT API вернул ${res.status}`);
    const data = await res.json();
    const p = data.payload || {};
    const demoUrls = (p.demoURLs || []).filter((u) => typeof u === "string" && u);
    let mapName = null;
    try {
      mapName = p.voting.map.pick[0] || null;
    } catch {}
    let playedAt = null;
    if (p.finishedAt) {
      const ts = Date.parse(p.finishedAt);
      if (!Number.isNaN(ts)) playedAt = Math.floor(ts / 1000);
    }
    return { demoUrl: demoUrls[0] || "", mapName, playedAt };
  }

  async function signFaceitDemoUrl(resourceUrl) {
    const token = findFaceitToken();
    const headers = {
      "Content-Type": "application/json",
      Accept: "application/json",
    };
    if (token) headers.Authorization = `Bearer ${token}`;

    // Пробуем оба эндпоинта: прокси на www.faceit.com (ходит с куками) и прямой api.faceit.com.
    const endpoints = [
      "https://www.faceit.com/api/download/v2/demos/download",
      "https://api.faceit.com/download/v2/demos/download",
    ];
    for (const ep of endpoints) {
      try {
        const res = await fetch(ep, {
          method: "POST",
          credentials: "include",
          headers,
          body: JSON.stringify({ resource_url: resourceUrl }),
        });
        if (!res.ok) continue;
        const json = await res.json();
        const url = (json && json.payload && json.payload.download_url) || "";
        if (url) return url;
      } catch {}
    }
    return "";
  }

  function findWatchDemoButton() {
    const buttons = Array.from(document.querySelectorAll("button, a"));
    return buttons.find((el) => {
      const txt = (el.textContent || "").trim().toLowerCase();
      return (
        txt === "watch demo" ||
        txt === "download demo" ||
        txt === "смотреть демо" ||
        txt === "скачать демо"
      );
    }) || null;
  }

  async function runImport() {
    if (!currentMatchId) {
      const m = location.href.match(ROOM_RE);
      if (m) currentMatchId = m[1].toLowerCase();
    }
    if (!currentMatchId) {
      return { ok: false, error: "Это не страница матча CS2 на FACEIT" };
    }
    const canonicalUrl = `https://www.faceit.com/en/cs2/room/${currentMatchId}`;

    W.setState("busy", "Ищу демку FACEIT…", "Читаю данные матча…");
    let meta;
    try {
      meta = await fetchMatchMeta(currentMatchId);
    } catch (e) {
      const err = `Не удалось прочитать матч FACEIT: ${e.message}`;
      W.setState("err", "CS2 Cutter: Повторить", err);
      return { ok: false, error: err };
    }

    if (!meta.demoUrl) {
      const err = "FACEIT ещё не выложил демку этого матча.";
      W.setState("err", "CS2 Cutter: Повторить", err);
      return { ok: false, error: err };
    }

    W.setState("busy", "Получаю ссылку…", "Запрашиваю подписанную ссылку FACEIT…");
    const signedUrl = await signFaceitDemoUrl(meta.demoUrl);

    if (signedUrl) {
      W.setState("busy", "Отправляю в CS2 Cutter…", "Сервер скачивает демку (обычно 10–40 сек)…");
      const resp = await W.sendMessage({
        type: "IMPORT_DEMO",
        payload: {
          url: signedUrl,
          source_url: canonicalUrl,
          map_name: meta.mapName,
          played_at: meta.playedAt,
          filename: `${currentMatchId}.dem.zst`,
        },
      });
      if (resp.ok) {
        const label = (resp.demo && (resp.demo.map || resp.demo.filename)) || "Демка";
        W.setState("ok", "CS2 Cutter: Готово", `${label} добавлена в библиотеку.`, resp.uiBase || "");
      } else {
        W.setState("err", "CS2 Cutter: Повторить", resp.error || "Ошибка импорта");
      }
      return resp;
    }

    // Фолбэк: если прямой fetch вернул 401/403, вооружаем перехватчик загрузок
    // и жмём родную кнопку FACEIT «Watch Demo» (или просим пользователя нажать её).
    await W.sendMessage({
      type: "ARM_DOWNLOAD_CAPTURE",
      payload: {
        source_url: canonicalUrl,
        map_name: meta.mapName,
        played_at: meta.playedAt,
      },
    });

    const nativeBtn = findWatchDemoButton();
    if (nativeBtn) {
      W.setState("busy", "Перехватываю ссылку…", "Нажимаю «Watch Demo» и перехватываю ссылку…");
      nativeBtn.click();
      return {
        ok: true,
        capturing: true,
        message: "Нажал «Watch Demo» на странице — перехватываю подписанную ссылку…",
      };
    } else {
      const msg = "Нажмите «Watch Demo» на странице FACEIT в течение 45 сек — расширение перехватит ссылку и отправит её в CS2 Cutter.";
      W.setState("idle", "CS2 Cutter: Жду «Watch Demo»", msg);
      return { ok: true, capturing: true, message: msg };
    }
  }

  function onSendClick() {
    runImport();
  }

  const api = typeof browser !== "undefined" ? browser : chrome;
  api.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
    if (!msg || msg.type !== "TRIGGER_IMPORT") return;
    runImport().then(sendResponse).catch((e) => {
      sendResponse({ ok: false, error: e.message || String(e) });
    });
    return true;
  });

  W.watchUrl((url) => {
    const m = url.match(ROOM_RE);
    if (m) {
      const nextId = m[1].toLowerCase();
      if (nextId !== currentMatchId) {
        currentMatchId = nextId;
        W.mount("CS2 Cutter: Отправить демку", onSendClick);
        W.setState("idle", "CS2 Cutter: Отправить демку", "");
      }
    } else {
      currentMatchId = null;
      W.unmount();
    }
  });
})();
