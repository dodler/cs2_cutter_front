// Логика окна расширения CS2 Cutter.
(() => {
  const api = typeof browser !== "undefined" ? browser : chrome;
  const $ = (id) => document.getElementById(id);

  function sendMessage(msg) {
    return new Promise((resolve) => {
      api.runtime.sendMessage(msg, (resp) => {
        if (api.runtime.lastError) {
          resolve({ ok: false, error: api.runtime.lastError.message });
        } else {
          resolve(resp || { ok: false, error: "Пустой ответ" });
        }
      });
    });
  }

  function setStatus(id, text, kind = "") {
    const el = $(id);
    el.textContent = text;
    el.className = "status" + (kind ? ` ${kind}` : "");
  }

  async function refreshAuth() {
    const cfg = await sendMessage({ type: "GET_CONFIG" });
    $("lib-base").value = cfg.libBase || "";
    $("ui-base").value = cfg.uiBase || "";
    $("jwt-token").value = cfg.token || "";

    const badge = $("auth-badge");
    if (!cfg.libBase || !cfg.token) {
      badge.textContent = "Не подключено";
      badge.className = "badge";
      setStatus("auth-status", "Откройте вкладку CS2 Cutter (войдите через Steam) и нажмите кнопку выше.");
      return;
    }

    const res = await sendMessage({ type: "CHECK_AUTH" });
    if (res.ok) {
      const name = (res.user && (res.user.name || res.user.sub)) || "OK";
      badge.textContent = name;
      badge.className = "badge ok";
      setStatus("auth-status", `Подключено к ${cfg.libBase}`, "ok");
    } else {
      badge.textContent = "Ошибка входа";
      badge.className = "badge err";
      setStatus("auth-status", res.error || "Не удалось проверить токен", "err");
    }
  }

  // Ищем токен cs2_jwt_token во всех открытых вкладках (сначала в активной,
  // затем в остальных), чтобы подключаться можно было прямо со страницы FACEIT/Leetify.
  async function findCs2CutterInOpenTabs() {
    const allTabs = await api.tabs.query({});
    const httpTabs = (allTabs || [])
      .filter((t) => t && t.id && /^https?:\/\//.test(t.url || ""))
      .sort((a, b) => Number(Boolean(b.active)) - Number(Boolean(a.active)));

    for (const tab of httpTabs) {
      // Пропускаем заведомо чужие крупные сайты, чтобы не дёргать лишние вкладки.
      if (/^https?:\/\/(?:www\.)?(?:faceit\.com|leetify\.com|google\.|youtube\.com)/i.test(tab.url)) {
        continue;
      }
      try {
        const results = await api.scripting.executeScript({
          target: { tabId: tab.id },
          world: "MAIN",
          func: () => {
            const token = localStorage.getItem("cs2_jwt_token") || "";
            if (!token) return null;
            const libBase =
              localStorage.getItem("cs2_lib_base") ||
              window.CS2_LIBRARY_BASE ||
              window.CS2_LIB_BASE ||
              localStorage.getItem("cs2_api_base") ||
              window.CS2_API_BASE ||
              location.origin;
            return { token, libBase, uiBase: location.origin };
          },
        });
        const data = results && results[0] && results[0].result;
        if (data && data.token) return data;
      } catch {}
    }
    return null;
  }

  $("sync-tab").addEventListener("click", async () => {
    const btn = $("sync-tab");
    btn.disabled = true;
    setStatus("auth-status", "Ищу открытую вкладку CS2 Cutter…");
    try {
      const data = await findCs2CutterInOpenTabs();
      if (!data) {
        setStatus(
          "auth-status",
          "Не найдено открытой вкладки CS2 Cutter со входом. Откройте CS2 Cutter, войдите и нажмите ещё раз.",
          "err"
        );
        return;
      }
      await sendMessage({ type: "SET_CONFIG", payload: data });
      await refreshAuth();
    } catch (e) {
      setStatus("auth-status", `Не удалось прочитать вкладки: ${e.message || e}`, "err");
    } finally {
      btn.disabled = false;
    }
  });

  $("save-manual").addEventListener("click", async () => {
    const btn = $("save-manual");
    btn.disabled = true;
    try {
      await sendMessage({
        type: "SET_CONFIG",
        payload: {
          libBase: $("lib-base").value,
          uiBase: $("ui-base").value,
          token: $("jwt-token").value,
        },
      });
      await refreshAuth();
    } finally {
      btn.disabled = false;
    }
  });

  async function sendManualUrl() {
    const input = $("manual-url");
    const url = input.value.trim();
    if (!url) return input.focus();
    const btn = $("manual-send");
    btn.disabled = input.disabled = true;
    setStatus("manual-status", "Скачиваю в CS2 Cutter (до минуты)…");
    try {
      const res = await sendMessage({ type: "IMPORT_DEMO", payload: { url } });
      if (res.ok) {
        input.value = "";
        const label = (res.demo && (res.demo.map || res.demo.filename)) || "Демка";
        setStatus("manual-status", `Готово: ${label} в библиотеке.`, "ok");
      } else {
        setStatus("manual-status", res.error || "Ошибка импорта", "err");
      }
    } finally {
      btn.disabled = input.disabled = false;
    }
  }

  $("manual-send").addEventListener("click", sendManualUrl);
  $("manual-url").addEventListener("keydown", (e) => {
    if (e.key === "Enter") sendManualUrl();
  });

  async function loadRecent() {
    const box = $("recent-list");
    const res = await sendMessage({ type: "GET_RECENT_DEMOS" });
    const items = (res && res.items) || [];
    if (!items.length) {
      box.textContent = "Пока нет скачанных .dem / .dem.zst / .dem.bz2 в истории загрузок.";
      return;
    }
    box.textContent = "";
    for (const item of items) {
      const row = document.createElement("div");
      row.className = "recent-item";

      const name = document.createElement("div");
      name.className = "recent-name";
      name.textContent = item.filename;
      name.title = item.url;

      const btn = document.createElement("button");
      btn.className = "small ghost";
      btn.textContent = "Отправить";
      btn.addEventListener("click", async () => {
        btn.disabled = true;
        setStatus("recent-status", `Отправляю ${item.filename}…`);
        const r = await sendMessage({
          type: "IMPORT_DEMO",
          payload: { url: item.url, filename: item.filename },
        });
        if (r.ok) {
          setStatus("recent-status", `Готово: ${item.filename} в библиотеке.`, "ok");
        } else {
          setStatus("recent-status", r.error || "Ошибка импорта (ссылка могла устареть)", "err");
        }
        btn.disabled = false;
      });

      row.appendChild(name);
      row.appendChild(btn);
      box.appendChild(row);
    }
  }

  const FACEIT_ROOM_RE = /^https?:\/\/(?:www\.)?faceit\.com\/(?:[a-z]{2}(?:-[a-z]{2})?\/)?cs2\/room\/(1-[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})/i;
  const LEETIFY_MATCH_RE = /^https?:\/\/(?:www\.)?leetify\.com\/app\/match-details\/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})/i;

  function sendTabMessage(tabId, msg) {
    return new Promise((resolve) => {
      api.tabs.sendMessage(tabId, msg, (resp) => {
        if (api.runtime.lastError) {
          resolve({ __noReceiver: true, error: api.runtime.lastError.message });
        } else {
          resolve(resp || { ok: false, error: "Пустой ответ со страницы" });
        }
      });
    });
  }

  async function triggerContentImport(tabId, scriptFile) {
    let resp = await sendTabMessage(tabId, { type: "TRIGGER_IMPORT" });
    if (resp && resp.__noReceiver) {
      // Вкладка была открыта до установки/перезагрузки расширения — подгружаем
      // контент-скрипт на лету, чтобы не просить пользователя обновлять страницу.
      await api.scripting.insertCSS({ target: { tabId }, files: ["content/widget.css"] }).catch(() => {});
      await api.scripting.executeScript({
        target: { tabId },
        files: ["content/common.js", scriptFile],
      });
      resp = await sendTabMessage(tabId, { type: "TRIGGER_IMPORT" });
    }
    return resp;
  }

  async function scanCurrentTab() {
    const info = $("page-info");
    const actions = $("page-actions");
    actions.style.display = "none";
    actions.textContent = "";
    setStatus("page-status", "");

    let tab;
    try {
      const tabs = await api.tabs.query({ active: true, currentWindow: true });
      tab = tabs && tabs[0];
    } catch (e) {
      info.textContent = "Не удалось получить текущую вкладку.";
      return;
    }

    const url = (tab && tab.url) || "";
    if (!tab || !tab.id || !/^https?:\/\//.test(url)) {
      info.textContent = "Откройте страницу матча (FACEIT, Leetify, csstats.gg) и откройте расширение снова.";
      return;
    }

    // 1. Страница матча FACEIT
    const fm = url.match(FACEIT_ROOM_RE);
    if (fm) {
      const matchId = fm[1].toLowerCase();
      info.textContent = `Найден матч FACEIT (${matchId.slice(0, 14)}…)`;
      // Подтягиваем карту и наличие демки для наглядности (публичный эндпоинт).
      fetch(`https://api.faceit.com/match/v2/match/${matchId}`, { headers: { Accept: "application/json" } })
        .then((r) => (r.ok ? r.json() : null))
        .then((d) => {
          const p = d && d.payload;
          if (!p) return;
          let map = "";
          try { map = p.voting.map.pick[0] || ""; } catch {}
          const hasDemo = Array.isArray(p.demoURLs) && p.demoURLs.length > 0;
          info.textContent = `FACEIT${map ? ` • ${map}` : ""} • ${hasDemo ? "демка готова" : "демка ещё не выложена"}`;
        })
        .catch(() => {});

      const btn = document.createElement("button");
      btn.textContent = "Скачать демку с этой страницы";
      btn.addEventListener("click", async () => {
        btn.disabled = true;
        setStatus("page-status", "Получаю подписанную ссылку FACEIT и отправляю в CS2 Cutter…");
        try {
          const res = await triggerContentImport(tab.id, "content/faceit.js");
          if (res.ok && res.capturing) {
            setStatus("page-status", res.message || "Перехватываю ссылку…");
          } else if (res.ok) {
            const label = (res.demo && (res.demo.map || res.demo.filename)) || "Демка";
            setStatus("page-status", `Готово: ${label} добавлена в библиотеку.`, "ok");
          } else {
            setStatus("page-status", res.error || "Не удалось скачать демку", "err");
          }
        } catch (e) {
          setStatus("page-status", e.message || String(e), "err");
        } finally {
          btn.disabled = false;
        }
      });
      actions.appendChild(btn);
      actions.style.display = "";
      return;
    }

    // 2. Страница матча Leetify
    const lm = url.match(LEETIFY_MATCH_RE);
    if (lm) {
      const gameId = lm[1].toLowerCase();
      info.textContent = `Найден матч Leetify (${gameId.slice(0, 8)}…)`;
      fetch(`https://api.leetify.com/api/games/${gameId}`, { headers: { Accept: "application/json" } })
        .then((r) => (r.ok ? r.json() : null))
        .then((g) => {
          if (!g) return;
          const map = g.mapName ? ` • ${g.mapName}` : "";
          const src = g.dataSource ? ` (${g.dataSource})` : "";
          info.textContent = `Leetify${map}${src}`;
        })
        .catch(() => {});

      const btn = document.createElement("button");
      btn.textContent = "Скачать демку с этой страницы";
      btn.addEventListener("click", async () => {
        btn.disabled = true;
        setStatus("page-status", "Получаю ссылку Leetify и отправляю в CS2 Cutter…");
        try {
          const res = await triggerContentImport(tab.id, "content/leetify.js");
          if (res.ok && res.capturing) {
            setStatus("page-status", res.message || "Перехватываю ссылку…");
          } else if (res.ok) {
            const label = (res.demo && (res.demo.map || res.demo.filename)) || "Демка";
            setStatus("page-status", `Готово: ${label} добавлена в библиотеку.`, "ok");
          } else {
            setStatus("page-status", res.error || "Не удалось скачать демку", "err");
          }
        } catch (e) {
          setStatus("page-status", e.message || String(e), "err");
        } finally {
          btn.disabled = false;
        }
      });
      actions.appendChild(btn);
      actions.style.display = "";
      return;
    }

    // 3. Любая другая страница: сканируем DOM на прямые ссылки .dem/.dem.bz2/.dem.zst и коды CSGO-…
    try {
      const results = await api.scripting.executeScript({
        target: { tabId: tab.id },
        func: () => {
          const demoRe = /^https?:\/\/[^\s"'<>?#]+\.dem(?:\.bz2|\.zst)?(?:[?#][^\s"'<>]*)?$/i;
          const codeRe = /CSGO(?:-[ABCDEFGHJKLMNOPQRSTUVWXYZabcdefhijkmnopqrstuvwxyz23456789]{5}){5}/g;
          const found = new Set();
          for (const a of document.querySelectorAll("a[href]")) {
            if (demoRe.test(a.href)) found.add(a.href);
          }
          const text = (document.body && document.body.innerText) || "";
          const codes = Array.from(new Set(text.match(codeRe) || []));
          return {
            links: Array.from(found).slice(0, 5),
            codes: codes.slice(0, 3),
            isCs2Cutter: Boolean(localStorage.getItem("cs2_jwt_token")),
          };
        },
      });
      const data = results && results[0] && results[0].result;
      if (data && (data.links.length || data.codes.length)) {
        const items = [...data.links, ...data.codes];
        info.textContent = `На странице найдено: ${items.length}`;
        for (const item of items) {
          const row = document.createElement("div");
          row.className = "recent-item";
          const name = document.createElement("div");
          name.className = "recent-name";
          name.textContent = item.startsWith("CSGO-") ? item : (item.split("?")[0].split("/").pop() || item);
          name.title = item;
          const btn = document.createElement("button");
          btn.className = "small";
          btn.textContent = "Скачать";
          btn.addEventListener("click", async () => {
            btn.disabled = true;
            setStatus("page-status", "Скачиваю в CS2 Cutter (до минуты)…");
            const r = await sendMessage({ type: "IMPORT_DEMO", payload: { url: item } });
            if (r.ok) {
              const label = (r.demo && (r.demo.map || r.demo.filename)) || "Демка";
              setStatus("page-status", `Готово: ${label} в библиотеке.`, "ok");
            } else {
              setStatus("page-status", r.error || "Ошибка импорта", "err");
            }
            btn.disabled = false;
          });
          row.appendChild(name);
          row.appendChild(btn);
          actions.appendChild(row);
        }
        actions.style.display = "";
        return;
      }
      if (data && data.isCs2Cutter) {
        info.textContent = "Открыт интерфейс CS2 Cutter — можно подключить расширение кнопкой ниже.";
        return;
      }
    } catch {}

    info.textContent = "На этой странице не найдено матча FACEIT/Leetify или ссылок на демки.";
  }

  // Живые обновления, если перехват загрузки завершился пока открыто окно расширения.
  api.runtime.onMessage.addListener((msg) => {
    if (!msg) return;
    if (msg.type === "CAPTURE_PROGRESS") {
      setStatus("page-status", msg.text || "Скачиваю в CS2 Cutter…");
    } else if (msg.type === "CAPTURE_RESULT") {
      const r = msg.result || {};
      if (r.ok) {
        const label = (r.demo && (r.demo.map || r.demo.filename)) || "Демка";
        setStatus("page-status", `Готово: ${label} добавлена в библиотеку.`, "ok");
      } else {
        setStatus("page-status", r.error || "Ошибка импорта", "err");
      }
    }
  });

  window.addEventListener("error", (e) => {
    setStatus("page-status", `Ошибка расширения: ${e.message || e}`, "err");
  });
  window.addEventListener("unhandledrejection", (e) => {
    setStatus("page-status", `Ошибка расширения: ${(e.reason && e.reason.message) || e.reason}`, "err");
  });

  (async () => {
    const cfg = await sendMessage({ type: "GET_CONFIG" });
    if (!cfg.libBase || !cfg.token) {
      const auto = await findCs2CutterInOpenTabs().catch(() => null);
      if (auto && auto.token) {
        await sendMessage({ type: "SET_CONFIG", payload: auto });
      }
    }
    await refreshAuth();
  })();
  scanCurrentTab();
  loadRecent();
})();
