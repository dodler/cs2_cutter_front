import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";
import os from "node:os";
import test from "node:test";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const EXT_DIR = path.join(ROOT, "extension");
const INDEX_HTML = path.join(ROOT, "web", "index.html");

test("manifest.json валиден и все упомянутые файлы существуют", () => {
  const manifest = JSON.parse(fs.readFileSync(path.join(EXT_DIR, "manifest.json"), "utf8"));
  assert.equal(manifest.manifest_version, 3);
  assert.ok(manifest.browser_specific_settings?.gecko?.id);

  const files = [
    ...Object.values(manifest.icons || {}),
    manifest.action?.default_popup,
    manifest.background?.service_worker,
    ...(manifest.background?.scripts || []),
    ...(manifest.content_scripts || []).flatMap((cs) => [...(cs.js || []), ...(cs.css || [])]),
  ].filter(Boolean);

  for (const rel of new Set(files)) {
    assert.ok(fs.existsSync(path.join(EXT_DIR, rel)), `Отсутствует файл расширения: ${rel}`);
  }
});

test("все JS-файлы расширения проходят синтаксическую проверку node --check", () => {
  const jsFiles = [
    path.join(EXT_DIR, "background.js"),
    path.join(EXT_DIR, "popup.js"),
    path.join(EXT_DIR, "content", "common.js"),
    path.join(EXT_DIR, "content", "faceit.js"),
    path.join(EXT_DIR, "content", "leetify.js"),
  ];
  for (const file of jsFiles) {
    execFileSync(process.execPath, ["--check", file], { stdio: "pipe" });
  }
});

test("регулярки расширения распознают ссылки FACEIT и Leetify", () => {
  const faceitSrc = fs.readFileSync(path.join(EXT_DIR, "content", "faceit.js"), "utf8");
  const leetifySrc = fs.readFileSync(path.join(EXT_DIR, "content", "leetify.js"), "utf8");

  const roomRe = new RegExp(faceitSrc.match(/const ROOM_RE = \/(.+)\/i;/)[1], "i");
  const matchRe = new RegExp(leetifySrc.match(/const MATCH_RE = \/(.+)\/i;/)[1], "i");

  const fm = "https://www.faceit.com/en/cs2/room/1-d58da5f0-7505-40e6-8fd0-0ba1c5eb3f60".match(roomRe);
  assert.equal(fm?.[1], "1-d58da5f0-7505-40e6-8fd0-0ba1c5eb3f60");

  const lm = "https://leetify.com/app/match-details/2043ae90-c071-49bb-9085-affa2d4e4b0b/your-match".match(matchRe);
  assert.equal(lm?.[1], "2043ae90-c071-49bb-9085-affa2d4e4b0b");
});

test("web/index.html: валидный JS и неактивные задачи скрываются по умолчанию", () => {
  const html = fs.readFileSync(INDEX_HTML, "utf8");
  const scripts = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].map((m) => m[1]);
  assert.ok(scripts.length >= 1, "В web/index.html не найден <script>");

  for (const code of scripts) {
    const tmp = path.join(os.tmpdir(), `cs2_ui_check_${process.pid}_${Math.random().toString(16).slice(2)}.js`);
    try {
      fs.writeFileSync(tmp, code, "utf8");
      execFileSync(process.execPath, ["--check", tmp], { stdio: "pipe" });
    } finally {
      fs.rmSync(tmp, { force: true });
    }
  }

  // Проверяем логику разделения активных и завершённых задач.
  assert.match(html, /showInactiveJobs:\s*false/);
  assert.match(html, /function isActiveJob\(j\)\s*\{\s*return j\.status === "pending" \|\| j\.status === "processing";\s*\}/);
  assert.match(html, /data-act="toggle-inactive"/);
});
