// Контент-скрипт для страниц матчей Leetify (leetify.com/app/match-details/<uuid>).
// Берёт ссылку на GOTV-демку от имени уже залогиненного в браузере пользователя,
// поэтому работает даже без CS2_LEETIFY_TOKEN на сервере.
(() => {
  if (window.__cs2cLeetifyLoaded) return;
  window.__cs2cLeetifyLoaded = true;
  const MATCH_RE = /^https?:\/\/(?:www\.)?leetify\.com\/app\/match-details\/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})/i;
  const VALVE_RE = /^https?:\/\/replay\d+\.valve\.net\/730\/[0-9_]+\.dem(?:\.bz2)?$/i;
  const W = window.CS2CutterWidget;

  let currentGameId = null;

  function findLeetifyJwt() {
    // Leetify хранит JWT пользователя в localStorage (или cookie).
    const looksLikeJwt = (v) =>
      typeof v === "string" && v.startsWith("eyJ") && v.split(".").length === 3 && v.length > 80;

    try {
      for (const store of [localStorage, sessionStorage]) {
        for (let i = 0; i < store.length; i++) {
          const k = store.key(i);
          const raw = store.getItem(k) || "";
          if (looksLikeJwt(raw)) return raw;
          if (raw.startsWith("{") && raw.includes("eyJ")) {
            try {
              const obj = JSON.parse(raw);
              for (const val of Object.values(obj)) {
                if (looksLikeJwt(val)) return val;
              }
            } catch {}
          }
        }
      }
    } catch {}

    try {
      for (const part of document.cookie.split(";")) {
        const eq = part.indexOf("=");
        if (eq === -1) continue;
        const val = decodeURIComponent(part.slice(eq + 1).trim());
        if (looksLikeJwt(val)) return val;
      }
    } catch {}
    return "";
  }

  function findValveLinkOnPage() {
    const links = Array.from(document.querySelectorAll("a[href]"));
    const found = links.find((a) => VALVE_RE.test(a.href));
    return found ? found.href : "";
  }

  async function runImport() {
    if (!currentGameId) {
      const m = location.href.match(MATCH_RE);
      if (m) currentGameId = m[1].toLowerCase();
    }
    if (!currentGameId) {
      return { ok: false, error: "Это не страница матча Leetify" };
    }
    const canonicalUrl = `https://leetify.com/app/match-details/${currentGameId}`;

    W.setState("busy", "Ищу демку Leetify…", "Читаю данные матча…");
    let game = null;
    try {
      const res = await fetch(`https://api.leetify.com/api/games/${currentGameId}`, {
        headers: { Accept: "application/json" },
      });
      if (res.ok) game = await res.json();
    } catch {}

    if (game && String(game.dataSource || "").toLowerCase() === "faceit") {
      const err = "Leetify не отдаёт демки матчей FACEIT — откройте этот матч на faceit.com и отправьте оттуда.";
      W.setState("err", "CS2 Cutter: FACEIT матч", err);
      return { ok: false, error: err };
    }

    const mapName = (game && game.mapName) || null;
    let playedAt = null;
    if (game && game.finishedAt) {
      const ts = Date.parse(game.finishedAt);
      if (!Number.isNaN(ts)) playedAt = Math.floor(ts / 1000);
    }

    // 1. Сначала смотрим, нет ли уже готовой ссылки Valve на странице.
    let replayUrl = findValveLinkOnPage();

    // 2. Иначе запрашиваем /replay-url с токеном залогиненной сессии Leetify.
    if (!replayUrl) {
      const jwt = findLeetifyJwt();
      if (jwt) {
        try {
          const res = await fetch(`https://api.leetify.com/api/games/${currentGameId}/replay-url`, {
            headers: {
              Accept: "application/json",
              Authorization: `Bearer ${jwt}`,
            },
          });
          if (res.ok) {
            const data = await res.json();
            replayUrl = (data && data.replayUrl) || "";
          } else if (res.status === 404) {
            const err = "У Valve уже нет демки этого матча (хранятся ~30 дней).";
            W.setState("err", "CS2 Cutter: Нет демки", err);
            return { ok: false, error: err };
          }
        } catch {}
      }
    }

    if (!replayUrl) {
      // Фолбэк: перехватчик загрузки, если пользователь сам нажмёт «Download GOTV Replay».
      await W.sendMessage({
        type: "ARM_DOWNLOAD_CAPTURE",
        payload: {
          source_url: canonicalUrl,
          map_name: mapName,
          played_at: playedAt,
        },
      });
      const msg = "Не удалось получить ссылку автоматически. Войдите в Leetify или нажмите «Download GOTV Replay» в течение 45 сек — расширение перехватит ссылку.";
      W.setState("err", "CS2 Cutter: Войдите в Leetify", msg);
      return { ok: true, capturing: true, message: msg };
    }

    W.setState("busy", "Отправляю в CS2 Cutter…", "Сервер скачивает демку (обычно 10–40 сек)…");
    const resp = await W.sendMessage({
      type: "IMPORT_DEMO",
      payload: {
        url: replayUrl,
        source_url: canonicalUrl,
        map_name: mapName,
        played_at: playedAt,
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
    const m = url.match(MATCH_RE);
    if (m) {
      const nextId = m[1].toLowerCase();
      if (nextId !== currentGameId) {
        currentGameId = nextId;
        W.mount("CS2 Cutter: Отправить демку", onSendClick);
        W.setState("idle", "CS2 Cutter: Отправить демку", "");
      }
    } else {
      currentGameId = null;
      W.unmount();
    }
  });
})();
