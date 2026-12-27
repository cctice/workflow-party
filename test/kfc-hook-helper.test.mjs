// kfc-hook-helper Codex 迁移回归门（公仓 issue #5，hcjokem 三组 fixture 实证）：
// 0.1.1 的 installCodex 迁移旧版顶层 UserPromptSubmit 混合数组（KFC+非 KFC 条目）时
// 只迁 marker 条目、却按「数组含 marker」整体删旧数组——非 KFC 条目被静默丢弃
// （exit 0 / ok:true / migrated:true），hooks off 也不恢复。Linux（用户市场制品
// SHA256 69d62404…）与 macOS（本仓源码）双侧复现。本门把三组 fixture 的验收标准钉死：
//   case1 混合数组 → 无损迁移（非 KFC 条目进嵌套数组继续在场）
//   case2 纯非 KFC 数组 → 原样保留（不动别人家的配置）
//   case3 纯 KFC 数组 → 照常迁入嵌套（原行为不回归）
//   外加：off 保留非 KFC 条目、备份含完整原始配置、重复 on 幂等。
// 被测面 = helper 本体 install/remove --agent codex（kfc.js hooks on/off 的最终委托点）。
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const helper = path.join(
  root,
  "plugins",
  "kfc-plugin",
  "skills",
  "kfc-hook-helper",
  "scripts",
  "kfc-hook-helper.js"
);

// 与 issue #5 报告的 fixture 同构：marker 靠命令里的 kfc-hook-helper.js 识别
const KFC_ENTRY = { hooks: [{ type: "command", command: "node /tmp/kfc-hook-helper.js" }] };
const NON_KFC_ENTRY = { hooks: [{ type: "command", command: "non-kfc-test-entry" }] };

/** 临时 HOME：~/.codex/hooks.json 预置旧版顶层混合形态 + 无关嵌套条目 + 无关键 */
function makeHome(legacyArray) {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "wfp-hooks-issue5-"));
  fs.mkdirSync(path.join(home, ".codex"), { recursive: true });
  fs.writeFileSync(
    path.join(home, ".codex", "hooks.json"),
    JSON.stringify(
      {
        UserPromptSubmit: legacyArray,
        hooks: {
          UserPromptSubmit: [{ hooks: [{ type: "command", command: "unrelated-nested-entry" }] }],
        },
        otherSetting: true,
      },
      null,
      2
    ) + "\n"
  );
  return home;
}

function runHelper(home, args) {
  return spawnSync(process.execPath, [helper, ...args], {
    encoding: "utf8",
    cwd: root,
    env: { ...process.env, HOME: home },
  });
}

const hooksJson = (home) => path.join(home, ".codex", "hooks.json");
const readConfig = (home) => JSON.parse(fs.readFileSync(hooksJson(home), "utf8"));
const backupNames = (home) =>
  fs.readdirSync(path.join(home, ".codex")).filter((f) => f.startsWith("hooks.json.bak-"));
const markerCount = (config) => JSON.stringify(config).split("kfc-hook-helper").length - 1;

test("case1 混合数组无损迁移：非 KFC 条目进嵌套数组，顶层退役，四事件齐装（issue #5 主诉）", () => {
  const home = makeHome([NON_KFC_ENTRY, KFC_ENTRY]);
  const original = fs.readFileSync(hooksJson(home), "utf8");
  const run = runHelper(home, ["install", "--agent", "codex"]);
  assert.equal(run.status, 0, run.stderr);
  const result = JSON.parse(run.stdout);
  assert.equal(result.ok, true);
  assert.equal(result.result.ok, true);
  assert.equal(result.result.migrated, true, "迁移必须如实上报");

  const config = readConfig(home);
  assert.equal(config.UserPromptSubmit, undefined, "旧版顶层数组退役");
  const nested = config.hooks.UserPromptSubmit;
  assert.ok(
    nested.some((entry) => JSON.stringify(entry).includes("non-kfc-test-entry")),
    "非 KFC 条目必须无损迁入嵌套数组（0.1.1 在此静默丢弃）"
  );
  assert.ok(
    nested.some((entry) => JSON.stringify(entry).includes("kfc-hook-helper")),
    "KFC 旧条目迁入嵌套"
  );
  assert.ok(
    nested.some((entry) => JSON.stringify(entry).includes("unrelated-nested-entry")),
    "既有嵌套条目不动"
  );
  for (const event of ["UserPromptSubmit", "PreToolUse", "PostToolUse", "Stop"]) {
    assert.ok(
      Array.isArray(config.hooks[event]) && config.hooks[event].some((e) => JSON.stringify(e).includes("kfc-hook-helper")),
      `${event} 必须装上 KFC hook`
    );
  }
  assert.equal(config.otherSetting, true, "无关键不动");

  assert.ok(backupNames(home).length === 1, "首次安装必须留备份");
  const backup = JSON.parse(fs.readFileSync(path.join(home, ".codex", backupNames(home)[0]), "utf8"));
  assert.equal(
    JSON.stringify(backup), JSON.stringify(JSON.parse(original)),
    "备份必须含完整原始配置（用户唯一自救锚点）"
  );
  fs.rmSync(home, { recursive: true, force: true });
});

test("case2 纯非 KFC 数组原样保留：不是 KFC 的东西不迁不删（对照组）", () => {
  const home = makeHome([NON_KFC_ENTRY]);
  const run = runHelper(home, ["install", "--agent", "codex"]);
  assert.equal(run.status, 0, run.stderr);
  const result = JSON.parse(run.stdout);
  assert.equal(result.result.ok, true);
  assert.equal(result.result.migrated, false, "无可迁条目不得虚报 migrated");

  const config = readConfig(home);
  assert.deepEqual(config.UserPromptSubmit, [NON_KFC_ENTRY], "顶层纯非 KFC 数组必须原样保留");
  assert.equal(config.otherSetting, true);
  assert.ok(backupNames(home).length === 1);
  fs.rmSync(home, { recursive: true, force: true });
});

test("case3 纯 KFC 数组照常迁入嵌套（对照组：原行为不回归）", () => {
  const home = makeHome([KFC_ENTRY]);
  const run = runHelper(home, ["install", "--agent", "codex"]);
  assert.equal(run.status, 0, run.stderr);
  const result = JSON.parse(run.stdout);
  assert.equal(result.result.ok, true);
  assert.equal(result.result.migrated, true);

  const config = readConfig(home);
  assert.equal(config.UserPromptSubmit, undefined);
  assert.ok(
    config.hooks.UserPromptSubmit.some((entry) => JSON.stringify(entry).includes("kfc-hook-helper")),
    "KFC 旧条目迁入嵌套"
  );
  assert.ok(
    !JSON.stringify(config).includes("non-kfc-test-entry"),
    "纯 KFC fixture 不该长出非 KFC 条目"
  );
  fs.rmSync(home, { recursive: true, force: true });
});

test("hooks off 只摘 KFC：迁移进来的非 KFC 条目保留在场（对称性）", () => {
  const home = makeHome([NON_KFC_ENTRY, KFC_ENTRY]);
  assert.equal(runHelper(home, ["install", "--agent", "codex"]).status, 0);
  const off = runHelper(home, ["remove", "--agent", "codex"]);
  assert.equal(off.status, 0, off.stderr);
  const offResult = JSON.parse(off.stdout);
  assert.equal(offResult.result.ok, true);
  assert.equal(offResult.result.removed, true);

  const config = readConfig(home);
  assert.ok(
    config.hooks.UserPromptSubmit.some((entry) => JSON.stringify(entry).includes("non-kfc-test-entry")),
    "hooks off 必须保留非 KFC 条目（0.1.1 迁移丢条目导致 off 无可保）"
  );
  assert.ok(
    config.hooks.UserPromptSubmit.some((entry) => JSON.stringify(entry).includes("unrelated-nested-entry")),
    "既有嵌套条目保留"
  );
  assert.equal(markerCount(config), 0, "KFC hook 全部摘除");
  assert.equal(config.otherSetting, true);
  fs.rmSync(home, { recursive: true, force: true });
});

test("重复 install 幂等：非 KFC 条目不翻倍、KFC hook 不重复", () => {
  const home = makeHome([NON_KFC_ENTRY, KFC_ENTRY]);
  assert.equal(runHelper(home, ["install", "--agent", "codex"]).status, 0);
  const first = readConfig(home);
  const firstMarkers = markerCount(first);

  const second = runHelper(home, ["install", "--agent", "codex"]);
  assert.equal(second.status, 0, second.stderr);
  const secondResult = JSON.parse(second.stdout);
  assert.equal(secondResult.result.ok, true);
  assert.equal(secondResult.result.migrated, false, "二次安装无可再迁");
  assert.deepEqual(secondResult.result.installed_events, [], "二次安装零新装");

  const secondConfig = readConfig(home);
  assert.deepEqual(secondConfig, first, "重复 on 后配置语义不变（幂等）");
  assert.equal(markerCount(secondConfig), firstMarkers, "KFC hook 不重复");
  const nonKfcCount = JSON.stringify(secondConfig.hooks.UserPromptSubmit).split("non-kfc-test-entry").length - 1;
  assert.equal(nonKfcCount, 1, "非 KFC 条目不翻倍");
  fs.rmSync(home, { recursive: true, force: true });
});

// ---- issue #6（hcjokem 实际市场制品复现）：KFC 0.1.1→0.1.2 更换解包路径后，
// 旧版写入 hooks.json 的四条 KFC 命令不重绑、check 把失效目标误报 ready。
// 根因 = install/check 只看 marker，不校验命令里的 helper 绝对路径。
// 验收钉死：
//   A. install 对旧 marker 条目原地重绑到当前 helper（旧目录保留/移除两种场景），
//      每事件恰一条有效当前命令、第三方条目不动、重复 on 幂等；
//   B. check 只有「marker 存在且命令目标文件存在」才 ready，死路径如实报 stale。
// 被测面 = helper 本体 install/check --agent codex（kfc.js hooks on/check 的最终委托点）。

// 现代嵌套形态 fixture：四事件各带一条指向旧解包位置的 KFC 命令 + 无关嵌套条目。
// oldHelperExists=true 模拟「旧目录保留」，false 模拟「旧目录被移除」（命令成死路径）。
function makeHomeWithStaleKfcCommands(oldHelperExists) {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "wfp-hooks-issue6-"));
  const oldHelper = path.join(home, "retired-unpack", "package", "skills", "kfc-hook-helper", "scripts", "kfc-hook-helper.js");
  if (oldHelperExists) {
    fs.mkdirSync(path.dirname(oldHelper), { recursive: true });
    fs.writeFileSync(oldHelper, "#!/usr/bin/env node\n");
  }
  const staleCommand = `node "${oldHelper}" emit --agent codex --event "EVENT"`;
  fs.mkdirSync(path.join(home, ".codex"), { recursive: true });
  const config = {
    hooks: Object.fromEntries(
      ["UserPromptSubmit", "PreToolUse", "PostToolUse", "Stop"].map((event) => [
        event,
        [
          { hooks: [{ type: "command", command: "unrelated-inert-fixture" }] },
          {
            matcher: event === "PreToolUse" || event === "PostToolUse" ? "Bash|Edit" : "",
            hooks: [{ type: "command", command: staleCommand.replace("EVENT", event) }],
          },
        ],
      ])
    ),
    otherSetting: true,
  };
  fs.writeFileSync(path.join(home, ".codex", "hooks.json"), `${JSON.stringify(config, null, 2)}\n`);
  return { home, oldHelper };
}

test("issue#6-A install 原地重绑旧路径：每事件恰一条当前命令，第三方条目不动，重复 on 幂等", () => {
  const { home, oldHelper } = makeHomeWithStaleKfcCommands(true);
  const first = runHelper(home, ["install", "--agent", "codex"]);
  assert.equal(first.status, 0, first.stderr);
  const firstResult = JSON.parse(first.stdout);
  assert.equal(firstResult.result.ok, true);
  assert.deepEqual(firstResult.result.rebound_events, ["UserPromptSubmit", "PreToolUse", "PostToolUse", "Stop"], "四事件必须重绑并如实上报");
  assert.deepEqual(firstResult.result.installed_events, [], "重绑是原地改写，不得新增重复条目");

  const config = readConfig(home);
  assert.ok(!JSON.stringify(config).includes("retired-unpack"), "旧解包路径必须从配置中消失");
  for (const event of ["UserPromptSubmit", "PreToolUse", "PostToolUse", "Stop"]) {
    const commands = config.hooks[event]
      .flatMap((entry) => entry.hooks || [])
      .filter((item) => JSON.stringify(item).includes("kfc-hook-helper"))
      .map((item) => item.command);
    assert.equal(commands.length, 1, `${event} 恰一条 KFC 命令（不重复）`);
    assert.ok(commands[0].includes(helper), `${event} 命令必须指向当前 helper 真实路径`);
    assert.ok(
      JSON.stringify(config.hooks[event]).includes("unrelated-inert-fixture"),
      `${event} 的非 KFC 条目保留（旧目录保留场景也要动别人家）`
    );
  }
  assert.equal(config.otherSetting, true, "无关键不动");
  assert.ok(fs.existsSync(oldHelper), "fixture 自证：旧 helper 文件确实还在");

  const second = runHelper(home, ["install", "--agent", "codex"]);
  assert.equal(second.status, 0, second.stderr);
  const secondResult = JSON.parse(second.stdout);
  assert.equal(secondResult.result.ok, true);
  assert.deepEqual(secondResult.result.rebound_events, [], "二次 on 零重绑（幂等）");
  assert.deepEqual(secondResult.result.installed_events, [], "二次 on 零新装");
  assert.deepEqual(readConfig(home), config, "重复 on 后配置语义不变");
  fs.rmSync(home, { recursive: true, force: true });
});

test("issue#6-B check 不再把死路径误报 ready：install 重绑后如实转 ready", () => {
  const { home } = makeHomeWithStaleKfcCommands(false);

  const before = runHelper(home, ["check"]);
  assert.equal(before.status, 0, before.stderr);
  const beforeResult = JSON.parse(before.stdout);
  assert.equal(beforeResult.ok, true);
  const codexBefore = beforeResult.agents.find((agent) => agent.agent === "codex");
  assert.equal(codexBefore.has_kfc_hook, false, "marker 在场但命令目标不存在，不得报 ready（0.1.2 误报点）");
  assert.deepEqual(codexBefore.hook_events, { UserPromptSubmit: false, PreToolUse: false, PostToolUse: false, Stop: false });
  assert.deepEqual(codexBefore.stale_hook_events, ["UserPromptSubmit", "PreToolUse", "PostToolUse", "Stop"], "死路径事件如实列为 stale");
  assert.ok(
    beforeResult.missing_hooks.some((agent) => agent.agent === "codex"),
    "stale 的 codex 必须进 missing_hooks（驱动 hook_guidance 转 install_available）"
  );

  const on = runHelper(home, ["install", "--agent", "codex"]);
  assert.equal(on.status, 0, on.stderr);
  assert.deepEqual(JSON.parse(on.stdout).result.rebound_events, ["UserPromptSubmit", "PreToolUse", "PostToolUse", "Stop"]);

  const after = runHelper(home, ["check"]);
  assert.equal(after.status, 0, after.stderr);
  const afterResult = JSON.parse(after.stdout);
  const codexAfter = afterResult.agents.find((agent) => agent.agent === "codex");
  assert.equal(codexAfter.has_kfc_hook, true, "重绑到真实存在的当前 helper 后 ready");
  assert.deepEqual(codexAfter.stale_hook_events, []);
  assert.deepEqual(afterResult.missing_hooks, [], "重绑后无 missing");
  assert.ok(!JSON.stringify(readConfig(home)).includes("retired-unpack"), "配置内不再有死路径");
  fs.rmSync(home, { recursive: true, force: true });
});
