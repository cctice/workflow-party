// 徽章自动刷测试（维护心跳包·十三轮）：tests 徽章静态口径 → 一条命令+对账门。
//   ① 演练：双语注入漂移徽章后 sync --no-run 刷回真源值，--check 过
//   ② --check 红态：徽章≠计数非零退出并指路 sync
//   ③ 红不刷：必红测试在场时 sync 拒刷（不粉饰）
//   ④ 退役态（四十三轮）：双语均无徽章=合法（老板 12-18 摘除）--check 如实绿跳过 README 对账；
//      单边摘=锁步破宁红勿默
//   ⑤ site 静态面同源（十四轮）：真仓同步态 + 漂移演练（退役态下站点面照样对账/重建）
// 注：真仓 README 已无 tests 徽章（退役态），注入式用例自建徽章在场态压原对账口径。
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync, spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const SYNC = path.join(root, "scripts", "sync-badges.mjs");

// 退役态真仓 README 无徽章可 replace——演练用注入式在 license 徽章后补 tests 徽章
const injectBadge = (source, n) =>
  source.replace(
    /(badge\/license-MIT-3B82F6\)\])/,
    `$1 [![tests](https://img.shields.io/badge/tests-${n}%20passing-brightgreen)](https://github.com/cctice/workflow-party)`,
  );
const declaredCount = (dir) => {
  let declared = 0;
  for (const file of fs.readdirSync(path.join(dir, "test")).filter((f) => f.endsWith(".test.mjs"))) {
    declared += (fs.readFileSync(path.join(dir, "test", file), "utf8").match(/^test\(/gm) || []).length;
  }
  return declared;
};

test("演练：双语注入漂移徽章 999，sync --no-run 刷回真源（双语同值）后 --check 对账过", () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "wfp-badge-"));
  fs.mkdirSync(path.join(tmp, "test"), { recursive: true });
  fs.cpSync(path.join(root, "test"), path.join(tmp, "test"), { recursive: true });
  for (const f of ["README.md", "README_CN.md"]) {
    fs.writeFileSync(path.join(tmp, f), injectBadge(fs.readFileSync(path.join(root, f), "utf8"), 999));
  }
  const out = execFileSync(process.execPath, [SYNC, "--root", tmp, "--no-run"], { encoding: "utf8" });
  assert.match(out, /999 → \d+ passing/);
  const badge = (f) => fs.readFileSync(path.join(tmp, f), "utf8").match(/badge\/tests-(\d+)%20passing-/)[1];
  assert.equal(badge("README.md"), badge("README_CN.md"), "双语同刷同值");
  assert.equal(badge("README.md"), String(declaredCount(tmp)), "刷回真源静态声明计数");
  const check = execFileSync(process.execPath, [SYNC, "--check", "--root", tmp], { encoding: "utf8" });
  assert.match(check, /徽章 \d+ passing 与用例计数一致/);
  fs.rmSync(tmp, { recursive: true, force: true });
});

test("--check 红态：徽章≠计数非零退出并指路", () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "wfp-badge-"));
  fs.mkdirSync(path.join(tmp, "test"), { recursive: true });
  fs.cpSync(path.join(root, "test"), path.join(tmp, "test"), { recursive: true });
  for (const f of ["README.md", "README_CN.md"]) {
    fs.writeFileSync(path.join(tmp, f), injectBadge(fs.readFileSync(path.join(root, f), "utf8"), 999));
  }
  const r = spawnSync(process.execPath, [SYNC, "--check", "--root", tmp], { encoding: "utf8" });
  assert.notEqual(r.status, 0, "红态非零退出");
  assert.match(r.stderr, /999.*≠.*\d+.*sync:badges/);
  fs.rmSync(tmp, { recursive: true, force: true });
});

test("红不刷：必红测试在场，sync 拒刷徽章（不粉饰）", () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "wfp-badge-"));
  fs.mkdirSync(path.join(tmp, "test"), { recursive: true });
  fs.cpSync(path.join(root, "test"), path.join(tmp, "test"), { recursive: true });
  fs.writeFileSync(path.join(tmp, "test", "zz-red.test.mjs"), 'import { test } from "node:test";\ntest("必红", () => { throw new Error("boom"); });\n');
  for (const f of ["README.md", "README_CN.md"]) {
    fs.writeFileSync(path.join(tmp, f), injectBadge(fs.readFileSync(path.join(root, f), "utf8"), 999));
  }
  const r = spawnSync(process.execPath, [SYNC, "--root", tmp], { encoding: "utf8" });
  assert.notEqual(r.status, 0, "红态非零退出");
  assert.match(r.stderr, /测试未全绿.*徽章不刷/);
  assert.match(fs.readFileSync(path.join(tmp, "README.md"), "utf8"), /tests-999%20passing-/, "徽章原样未动");
  fs.rmSync(tmp, { recursive: true, force: true });
});

test("四十三轮退役态：双语均无徽章 --check 如实绿跳过 README 对账；单边摘=锁步破宁红勿默", () => {
  // 真仓态重演：徽章均无 → 绿 + 跳过 README 对账
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "wfp-badge-"));
  fs.mkdirSync(path.join(tmp, "test"), { recursive: true });
  fs.cpSync(path.join(root, "test"), path.join(tmp, "test"), { recursive: true });
  for (const f of ["README.md", "README_CN.md"]) fs.copyFileSync(path.join(root, f), path.join(tmp, f));
  const green = spawnSync(process.execPath, [SYNC, "--check", "--root", tmp], { encoding: "utf8" });
  assert.equal(green.status, 0, "退役态 --check 绿（徽章均无从对账即如实放行）");
  assert.match(green.stdout, /已摘除.*README 对账跳过/);
  // sync 路径同态：无事可刷不瞎写
  const noop = execFileSync(process.execPath, [SYNC, "--root", tmp, "--no-run"], { encoding: "utf8" });
  assert.match(noop, /无事可刷/);
  assert.equal(fs.readFileSync(path.join(tmp, "README.md"), "utf8").match(/badge\/tests-/), null, "退役态 README 原样不动");
  fs.rmSync(tmp, { recursive: true, force: true });
  // 单边摘除：一边注入一边不注 → 锁步破 exit 2 宁红勿默
  const half = fs.mkdtempSync(path.join(os.tmpdir(), "wfp-badge-half-"));
  fs.mkdirSync(path.join(half, "test"), { recursive: true });
  fs.cpSync(path.join(root, "test"), path.join(half, "test"), { recursive: true });
  for (const f of ["README.md", "README_CN.md"]) fs.copyFileSync(path.join(root, f), path.join(half, f));
  fs.writeFileSync(path.join(half, "README.md"), injectBadge(fs.readFileSync(path.join(root, "README.md"), "utf8"), 999));
  const r = spawnSync(process.execPath, [SYNC, "--check", "--root", half], { encoding: "utf8" });
  assert.equal(r.status, 2, "单边徽章=锁步破 exit 2");
  assert.match(r.stderr, /双语状态不一致/);
  fs.rmSync(half, { recursive: true, force: true });
});

// ── site 静态面同源（十四轮）：site/api/market.json 的 tests 数与徽章同一真相源 ──
// 痛点（十三轮留题）：site 静态面若内嵌 tests 数，就是徽章数据的第二真相源——
// sync-badges 刷了 README 不刷站点即漂。现在 declaredTests 收口 market.mjs 单一
// 真源，sync 刷徽章顺带重建站点，--check 对账两面一起看。
test("真仓同步态：site api tests == 用例计数（与徽章同源）", () => {
  const api = JSON.parse(fs.readFileSync(path.join(root, "site", "api", "market.json"), "utf8"));
  assert.equal(api.tests, declaredCount(root), "site api tests 与静态声明计数一致（漂了跑 npm run sync:badges）");
});

test("演练：site api tests 漂移，sync --no-run 重建站点修回；--check 红态点名 site（退役态下站点面照样管）", () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "wfp-badge-site-"));
  fs.mkdirSync(path.join(tmp, "test"), { recursive: true });
  fs.cpSync(path.join(root, "test"), path.join(tmp, "test"), { recursive: true });
  for (const f of ["README.md", "README_CN.md"]) fs.copyFileSync(path.join(root, f), path.join(tmp, f));
  fs.mkdirSync(path.join(tmp, "site", "api"), { recursive: true });
  fs.mkdirSync(path.join(tmp, "stats"), { recursive: true });
  fs.mkdirSync(path.join(tmp, ".claude-plugin"), { recursive: true }); // buildSite 依赖（catalog+downloads 真源）
  fs.copyFileSync(path.join(root, "stats", "downloads.json"), path.join(tmp, "stats", "downloads.json"));
  fs.copyFileSync(path.join(root, ".claude-plugin", "marketplace.json"), path.join(tmp, ".claude-plugin", "marketplace.json"));
  const api = JSON.parse(fs.readFileSync(path.join(root, "site", "api", "market.json"), "utf8"));
  api.tests = 999; // 人肉手改站点的典型漂移
  fs.writeFileSync(path.join(tmp, "site", "api", "market.json"), JSON.stringify(api, null, 2) + "\n");
  const red = spawnSync(process.execPath, [SYNC, "--check", "--root", tmp], { encoding: "utf8" });
  assert.notEqual(red.status, 0, "site 漂移 --check 红（徽章退役态也不放行）");
  assert.match(red.stderr, /site api tests（999）≠ 用例计数/, "红态点名 site 面");
  execFileSync(process.execPath, [SYNC, "--root", tmp, "--no-run"], { encoding: "utf8" });
  const fixed = JSON.parse(fs.readFileSync(path.join(tmp, "site", "api", "market.json"), "utf8"));
  assert.equal(fixed.tests, declaredCount(tmp), "sync 重建站点后同源一致");
  const green = execFileSync(process.execPath, [SYNC, "--check", "--root", tmp], { encoding: "utf8" });
  assert.match(green, /site api 同源一致/);
  fs.rmSync(tmp, { recursive: true, force: true });
});
