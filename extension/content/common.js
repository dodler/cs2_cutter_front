// Общий виджет и SPA-наблюдатель для контент-скриптов FACEIT и Leetify.
(() => {
  if (window.CS2CutterWidget) return;
  const api = typeof browser !== "undefined" ? browser : chrome;

  let root = null;
  let btn = null;
  let labelEl = null;
  let noteEl = null;
  let clickHandler = null;
  let busy = false;

  function sendMessage(msg) {
    return new Promise((resolve) => {
      try {
        api.runtime.sendMessage(msg, (resp) => {
          if (api.runtime.lastError) {
            resolve({ ok: false, error: api.runtime.lastError.message });
          } else {
            resolve(resp || { ok: false, error: "Пустой ответ расширения" });
          }
        });
      } catch (e) {
        resolve({ ok: false, error: e.message || String(e) });
      }
    });
  }

  function mount(initialLabel, onClick) {
    clickHandler = onClick;
    if (root && document.body.contains(root)) {
      if (!busy) labelEl.textContent = initialLabel;
      return;
    }
    unmount();
    root = document.createElement("div");
    root.id = "cs2c-widget";

    noteEl = document.createElement("div");
    noteEl.className = "cs2c-note";
    noteEl.style.display = "none";

    btn = document.createElement("button");
    btn.type = "button";
    btn.className = "cs2c-btn";

    const dot = document.createElement("span");
    dot.className = "cs2c-dot";
    labelEl = document.createElement("span");
    labelEl.textContent = initialLabel;

    btn.appendChild(dot);
    btn.appendChild(labelEl);
    btn.addEventListener("click", () => {
      if (!busy && clickHandler) clickHandler();
    });

    root.appendChild(noteEl);
    root.appendChild(btn);
    document.body.appendChild(root);
  }

  function unmount() {
    busy = false;
    if (root && root.parentNode) root.parentNode.removeChild(root);
    root = btn = labelEl = noteEl = null;
  }

  function setState(kind, buttonText, noteText, linkUrl) {
    if (!btn || !labelEl || !noteEl) return;
    busy = kind === "busy";
    btn.disabled = busy;
    btn.classList.remove("cs2c-ok", "cs2c-err");
    if (kind === "ok") btn.classList.add("cs2c-ok");
    if (kind === "err") btn.classList.add("cs2c-err");
    if (buttonText) labelEl.textContent = buttonText;

    if (noteText) {
      noteEl.className = "cs2c-note" + (kind === "ok" ? " cs2c-ok" : kind === "err" ? " cs2c-err" : "");
      noteEl.textContent = noteText;
      if (linkUrl) {
        const a = document.createElement("a");
        a.href = linkUrl;
        a.target = "_blank";
        a.rel = "noopener";
        a.textContent = "Открыть CS2 Cutter";
        noteEl.appendChild(a);
      }
      noteEl.style.display = "";
    } else {
      noteEl.style.display = "none";
    }
  }

  // SPA-сайты (FACEIT, Leetify) меняют URL через history.pushState без перезагрузки.
  function watchUrl(onUrl) {
    let last = "";
    const check = () => {
      if (location.href !== last) {
        last = location.href;
        onUrl(last);
      }
    };
    check();
    window.addEventListener("popstate", check);
    const mo = new MutationObserver(check);
    if (document.body) {
      mo.observe(document.body, { childList: true, subtree: true });
    }
    setInterval(check, 1000);
  }

  // Обратная связь от перехватчика загрузок в background.js.
  api.runtime.onMessage.addListener((msg) => {
    if (!msg || !root) return;
    if (msg.type === "CAPTURE_PROGRESS") {
      setState("busy", "Скачиваю в CS2 Cutter…", msg.text || "");
    } else if (msg.type === "CAPTURE_RESULT") {
      const r = msg.result || {};
      if (r.ok) {
        const name = (r.demo && (r.demo.map || r.demo.filename)) || "Демка";
        setState("ok", "CS2 Cutter: Готово", `${name} добавлена в библиотеку.`, r.uiBase || "");
      } else {
        setState("err", "CS2 Cutter: Ошибка", r.error || "Не удалось импортировать демку");
      }
    }
  });

  window.CS2CutterWidget = {
    mount,
    unmount,
    setState,
    sendMessage,
    watchUrl,
  };
})();
