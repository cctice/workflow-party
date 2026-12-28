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
    env: { ...process.env, HOME: home, CODEX_HOME: "" },
  });
}

// issue #7 场景需要显式控制 CODEX_HOME（其余 env 与 runHelper 同口径）。
function runHelperWithEnv(home, args, env) {
  return spawnSync(process.execPath, [helper, ...args], {
    encoding: "utf8",
    cwd: root,
    env: { ...process.env, HOME: home, CODEX_HOME: "", ...env },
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

// ---- issue #7（hcjokem 实际市场制品复现，0.1.2/0.1.3 同源）：helper codexDir
// 固定 homedir()+.codex，CODEX_HOME 被无视——on/check/off 全落默认路径（自定义
// 目录 JSON 完全不变、KFC 命令 0 条）；仅设自定义目录时 agentInstalled 误判未装
// （install skipped reason:agent_not_installed）而 check 仍报 ready。
// Codex 官方语义：用户级 hook 文件 = $CODEX_HOME/hooks.json，未设置才回退默认。
// 验收钉死：
//   A. 设自定义 CODEX_HOME 时 on/check/off 一致用该目录，默认目录文件不受影响；
//   B. 仅自定义目录也正确识别；没有 KFC 配置不得报 ready（codex 进 missing_hooks）；
//   C. 未设 CODEX_HOME 默认路径行为不变（防回退）；
//   D. 与 #6 叠加：自定义目录内死路径 KFC 条目 on 原地重绑、check 死路径如实 stale；
//   E. 与 #5 叠加：自定义目录内旧版顶层数组无损迁移，默认目录不动。
// 被测面 = helper 本体 install/check/remove --agent codex（kfc.js hooks on/check/off 的最终委托点）。

const FOUR_EVENTS = ["UserPromptSubmit", "PreToolUse", "PostToolUse", "Stop"];

// 双目录 fixture：HOME/.codex 与自定义 CODEX_HOME 各放一份无关 fixture。
function makeTwoDirs() {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "wfp-hooks-issue7-"));
  const custom = fs.mkdtempSync(path.join(os.tmpdir(), "wfp-hooks-issue7-custom-"));
  const unrelated = {
    hooks: { UserPromptSubmit: [{ hooks: [{ type: "command", command: "unrelated-inert-fixture" }] }] },
    otherSetting: true,
  };
  fs.mkdirSync(path.join(home, ".codex"), { recursive: true });
  fs.writeFileSync(path.join(home, ".codex", "hooks.json"), `${JSON.stringify(unrelated, null, 2)}\n`);
  fs.writeFileSync(path.join(custom, "hooks.json"), `${JSON.stringify(unrelated, null, 2)}\n`);
  return { home, custom };
}

test("issue#7-A 设自定义 CODEX_HOME：on/check/off 一致落该目录，默认目录文件不受影响", () => {
  const { home, custom } = makeTwoDirs();
  const customHookPath = path.join(custom, "hooks.json");
  const defaultBefore = fs.readFileSync(hooksJson(home), "utf8");

  const on = runHelperWithEnv(home, ["install", "--agent", "codex"], { CODEX_HOME: custom });
  assert.equal(on.status, 0, on.stderr);
  const onResult = JSON.parse(on.stdout);
  assert.equal(onResult.result.ok, true, "自定义 CODEX_HOME 目录存在时不得再误判未装（0.1.2 主诉）");
  assert.equal(onResult.result.hook_path, customHookPath, "on 必须写 $CODEX_HOME/hooks.json");
  assert.deepEqual(onResult.result.installed_events, FOUR_EVENTS, "四事件装进自定义目录");

  const customConfig = JSON.parse(fs.readFileSync(customHookPath, "utf8"));
  for (const event of FOUR_EVENTS) {
    assert.ok(
      Array.isArray(customConfig.hooks[event]) && customConfig.hooks[event].some((e) => JSON.stringify(e).includes("kfc-hook-helper")),
      `${event} 必须装进自定义目录`
    );
  }
  assert.ok(
    JSON.stringify(customConfig.hooks.UserPromptSubmit).includes("unrelated-inert-fixture"),
    "既有非 KFC 条目保留（fixture 只在 UserPromptSubmit 预置无关条目）"
  );
  assert.equal(customConfig.otherSetting, true, "无关键不动");
  assert.equal(
    fs.readFileSync(hooksJson(home), "utf8"),
    defaultBefore,
    "默认 ~/.codex/hooks.json 必须逐字节不变（0.1.2 全写默认路径）"
  );

  const check = runHelperWithEnv(home, ["check"], { CODEX_HOME: custom });
  assert.equal(check.status, 0, check.stderr);
  const codex = JSON.parse(check.stdout).agents.find((agent) => agent.agent === "codex");
  assert.equal(codex.installed, true);
  assert.equal(codex.hook_path, customHookPath, "check 必须报自定义目录");
  assert.equal(codex.has_kfc_hook, true, "自定义目录装好后 ready");
  assert.deepEqual(JSON.parse(check.stdout).missing_hooks, [], "自定义目录 ready 后无 missing");

  const off = runHelperWithEnv(home, ["remove", "--agent", "codex"], { CODEX_HOME: custom });
  assert.equal(off.status, 0, off.stderr);
  const offResult = JSON.parse(off.stdout);
  assert.equal(offResult.result.ok, true);
  assert.equal(offResult.result.hook_path, customHookPath, "off 必须摘自定义目录");
  assert.equal(offResult.result.removed, true);
  const afterOff = JSON.parse(fs.readFileSync(customHookPath, "utf8"));
  assert.equal(markerCount(afterOff), 0, "自定义目录 KFC 全部摘除");
  assert.ok(
    afterOff.hooks.UserPromptSubmit.some((entry) => JSON.stringify(entry).includes("unrelated-inert-fixture")),
    "off 保留自定义目录非 KFC 条目"
  );
  assert.equal(afterOff.otherSetting, true);
  assert.equal(
    fs.readFileSync(hooksJson(home), "utf8"),
    defaultBefore,
    "off 后默认目录仍逐字节不变"
  );
  fs.rmSync(home, { recursive: true, force: true });
  fs.rmSync(custom, { recursive: true, force: true });
});

test("issue#7-B 仅自定义目录：无 KFC 配置不报 ready，on 不再误跳过", () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "wfp-hooks-issue7-b-"));
  const custom = fs.mkdtempSync(path.join(os.tmpdir(), "wfp-hooks-issue7-b-custom-"));
  // 只造自定义目录，默认 .codex 不存在（复刻 issue 独立对照场景）。
  fs.writeFileSync(
    path.join(custom, "hooks.json"),
    `${JSON.stringify({
      hooks: { UserPromptSubmit: [{ hooks: [{ type: "command", command: "unrelated-inert-fixture" }] }] },
      otherSetting: true,
    }, null, 2)}\n`
  );

  const before = runHelperWithEnv(home, ["check"], { CODEX_HOME: custom });
  assert.equal(before.status, 0, before.stderr);
  const beforeResult = JSON.parse(before.stdout);
  const codexBefore = beforeResult.agents.find((agent) => agent.agent === "codex");
  assert.equal(codexBefore.installed, true, "自定义 CODEX_HOME 存在即视为已安装（不再误判未装）");
  assert.equal(codexBefore.hook_path, path.join(custom, "hooks.json"));
  assert.equal(codexBefore.has_kfc_hook, false, "无 KFC 配置不得报 ready（0.1.2 误报点）");
  assert.ok(
    beforeResult.missing_hooks.some((agent) => agent.agent === "codex"),
    "codex 必须进 missing_hooks（驱动 hook_guidance 转 install_available）"
  );

  const on = runHelperWithEnv(home, ["install", "--agent", "codex"], { CODEX_HOME: custom });
  assert.equal(on.status, 0, on.stderr);
  const onResult = JSON.parse(on.stdout);
  assert.equal(onResult.result.ok, true, "on 不得再 skipped reason:agent_not_installed");
  assert.equal(onResult.result.skipped, undefined, "0.1.2 在此 skipped:true");
  assert.equal(onResult.result.hook_path, path.join(custom, "hooks.json"));
  assert.deepEqual(onResult.result.installed_events, FOUR_EVENTS);
  assert.ok(!fs.existsSync(hooksJson(home)), "默认路径不得被造出文件");

  const after = runHelperWithEnv(home, ["check"], { CODEX_HOME: custom });
  const codexAfter = JSON.parse(after.stdout).agents.find((agent) => agent.agent === "codex");
  assert.equal(codexAfter.has_kfc_hook, true, "装进自定义目录后如实 ready");
  fs.rmSync(home, { recursive: true, force: true });
  fs.rmSync(custom, { recursive: true, force: true });
});

test("issue#7-C 未设 CODEX_HOME：默认 ~/.codex 路径行为不变（防回退）", () => {
  const home = makeHome([NON_KFC_ENTRY, KFC_ENTRY]);
  const on = runHelper(home, ["install", "--agent", "codex"]); // runHelper 显式清空 CODEX_HOME
  assert.equal(on.status, 0, on.stderr);
  const onResult = JSON.parse(on.stdout);
  assert.equal(onResult.result.ok, true);
  assert.equal(onResult.result.hook_path, hooksJson(home), "未设 CODEX_HOME 必须仍落默认 ~/.codex");
  assert.equal(onResult.result.migrated, true, "#5 迁移语义在默认路径不回归");

  const check = runHelper(home, ["check"]);
  const codex = JSON.parse(check.stdout).agents.find((agent) => agent.agent === "codex");
  assert.equal(codex.hook_path, hooksJson(home), "check 同口径默认路径");
  assert.equal(codex.has_kfc_hook, true);
  fs.rmSync(home, { recursive: true, force: true });
});

// issue#7+#6 叠加：自定义 CODEX_HOME 内留下旧解包路径的死 KFC 命令。
test("issue#7-D 自定义目录 × #6 重绑：check 死路径如实 stale，on 原地重绑到当前 helper", () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "wfp-hooks-issue7-d-"));
  const custom = fs.mkdtempSync(path.join(os.tmpdir(), "wfp-hooks-issue7-d-custom-"));
  const retiredHelper = path.join(home, "retired-unpack", "skills", "kfc-hook-helper", "scripts", "kfc-hook-helper.js");
  const staleCommand = `node "${retiredHelper}" emit --agent codex --event "EVENT"`;
  fs.writeFileSync(
    path.join(custom, "hooks.json"),
    `${JSON.stringify({
      hooks: Object.fromEntries(FOUR_EVENTS.map((event) => [
        event,
        [
          { hooks: [{ type: "command", command: "unrelated-inert-fixture" }] },
          { hooks: [{ type: "command", command: staleCommand.replace("EVENT", event) }] },
        ],
      ])),
      otherSetting: true,
    }, null, 2)}\n`
  );

  const before = runHelperWithEnv(home, ["check"], { CODEX_HOME: custom });
  const codexBefore = JSON.parse(before.stdout).agents.find((agent) => agent.agent === "codex");
  assert.equal(codexBefore.has_kfc_hook, false, "自定义目录内死路径不得报 ready（#6 语义随目录生效）");
  assert.deepEqual(codexBefore.stale_hook_events, FOUR_EVENTS);

  const on = runHelperWithEnv(home, ["install", "--agent", "codex"], { CODEX_HOME: custom });
  assert.equal(on.status, 0, on.stderr);
  const onResult = JSON.parse(on.stdout);
  assert.deepEqual(onResult.result.rebound_events, FOUR_EVENTS, "四事件原地重绑");
  assert.deepEqual(onResult.result.installed_events, [], "重绑零新装（不重复）");
  assert.ok(!JSON.stringify(JSON.parse(fs.readFileSync(path.join(custom, "hooks.json"), "utf8"))).includes("retired-unpack"), "死路径消失");

  const after = runHelperWithEnv(home, ["check"], { CODEX_HOME: custom });
  const codexAfter = JSON.parse(after.stdout).agents.find((agent) => agent.agent === "codex");
  assert.equal(codexAfter.has_kfc_hook, true);
  assert.deepEqual(codexAfter.stale_hook_events, []);
  assert.deepEqual(JSON.parse(after.stdout).missing_hooks, []);
  fs.rmSync(home, { recursive: true, force: true });
  fs.rmSync(custom, { recursive: true, force: true });
});

// issue#7+#5 叠加：自定义 CODEX_HOME 内旧版顶层数组无损迁移，默认目录分毫不动。
test("issue#7-E 自定义目录 × #5 无损迁移：混合数组进自定义目录，默认目录不受影响", () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "wfp-hooks-issue7-e-"));
  const custom = fs.mkdtempSync(path.join(os.tmpdir(), "wfp-hooks-issue7-e-custom-"));
  fs.mkdirSync(path.join(home, ".codex"), { recursive: true });
  fs.writeFileSync(path.join(home, ".codex", "hooks.json"), `{"defaultOnly":true}\n`);
  const originalCustom = `${JSON.stringify({
    UserPromptSubmit: [NON_KFC_ENTRY, KFC_ENTRY],
    hooks: { UserPromptSubmit: [{ hooks: [{ type: "command", command: "unrelated-nested-entry" }] }] },
    otherSetting: true,
  }, null, 2)}\n`;
  fs.writeFileSync(path.join(custom, "hooks.json"), originalCustom);

  const on = runHelperWithEnv(home, ["install", "--agent", "codex"], { CODEX_HOME: custom });
  assert.equal(on.status, 0, on.stderr);
  const onResult = JSON.parse(on.stdout);
  assert.equal(onResult.result.ok, true);
  assert.equal(onResult.result.migrated, true, "#5 无损迁移语义在自定义目录同样生效");

  const customConfig = JSON.parse(fs.readFileSync(path.join(custom, "hooks.json"), "utf8"));
  assert.equal(customConfig.UserPromptSubmit, undefined, "顶层数组退役");
  const nested = customConfig.hooks.UserPromptSubmit;
  assert.ok(nested.some((entry) => JSON.stringify(entry).includes("non-kfc-test-entry")), "非 KFC 条目无损迁入");
  assert.ok(nested.some((entry) => JSON.stringify(entry).includes("kfc-hook-helper")), "KFC 旧条目迁入");
  assert.ok(nested.some((entry) => JSON.stringify(entry).includes("unrelated-nested-entry")), "既有嵌套条目不动");
  assert.equal(customConfig.otherSetting, true);
  for (const event of FOUR_EVENTS) {
    assert.ok(
      Array.isArray(customConfig.hooks[event]) && customConfig.hooks[event].some((e) => JSON.stringify(e).includes("kfc-hook-helper")),
      `${event} 迁移+安装后齐装`
    );
  }
  assert.equal(fs.readFileSync(path.join(home, ".codex", "hooks.json"), "utf8"), `{"defaultOnly":true}\n`, "默认目录分毫不动");

  const off = runHelperWithEnv(home, ["remove", "--agent", "codex"], { CODEX_HOME: custom });
  const offResult = JSON.parse(off.stdout);
  assert.equal(offResult.result.removed, true);
  const afterOff = JSON.parse(fs.readFileSync(path.join(custom, "hooks.json"), "utf8"));
  assert.equal(markerCount(afterOff), 0, "off 摘净 KFC");
  assert.ok(
    afterOff.hooks.UserPromptSubmit.some((entry) => JSON.stringify(entry).includes("non-kfc-test-entry")),
    "off 保留迁移进来的非 KFC 条目（#5 对称性随目录生效）"
  );
  fs.rmSync(home, { recursive: true, force: true });
  fs.rmSync(custom, { recursive: true, force: true });
});

// ---- issue #8（hcjokem 实际市场制品复现，0.1.1–0.1.4 同源）：removeMarkedHookItems
// 按整个 matcher group 过滤 containsMarker——组内混编（KFC 与第三方 handler 同组）
// 时整组被删，第三方 handler 静默消失（exit 0 / removed:true，仅事前备份可手工找回）。
// Codex 与 Claude Code 写入路径均可复现。验收钉死：
//   A. 混编组只摘 KFC handler，非 KFC handler 的内容/顺序/matcher/组级字段原样保留；
//   B. 纯 KFC 组照常整组移除、不产生空组；重复 off removed:false；
//   C. 重新 on 只加 KFC、不破坏非 KFC handler，再 off 仍保留（可反复开关）；
//   D. 与 #5/#7 叠加：legacy 混编数组迁入自定义 CODEX_HOME 后 off 同语义，默认目录不动；
//   E. claude-code 路径（removeClaude）同语义。
// 被测面 = helper 本体 install/remove --agent codex|claude-code（kfc.js hooks on/off 的最终委托点）。

const MIXED_GROUP_FIXTURE = (kfcCommand) => ({
  hooks: {
    UserPromptSubmit: [
      { hooks: [{ type: "command", command: "printf inert-separate-fixture" }] },
      {
        matcher: "Bash|Edit",
        hooks: [
          { type: "command", command: kfcCommand },
          { type: "command", command: "printf inert-non-kfc-fixture", timeout: 7 },
        ],
      },
    ],
  },
  otherSetting: true,
});

test("issue#8-A codex 混编组 off 只摘 KFC handler：非 KFC 内容/顺序/matcher/组级字段原样保留", () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "wfp-hooks-issue8-"));
  fs.mkdirSync(path.join(home, ".codex"), { recursive: true });
  const stale = `node "${path.join(home, "ghost", "kfc-hook-helper.js")}" emit --agent codex --event "UserPromptSubmit"`;
  fs.writeFileSync(hooksJson(home), `${JSON.stringify(MIXED_GROUP_FIXTURE(stale), null, 2)}\n`);
  const original = fs.readFileSync(hooksJson(home), "utf8");

  const off = runHelper(home, ["remove", "--agent", "codex"]);
  assert.equal(off.status, 0, off.stderr);
  const offResult = JSON.parse(off.stdout);
  assert.equal(offResult.result.ok, true);
  assert.equal(offResult.result.removed, true, "摘除 KFC handler 必须如实上报 removed");

  const config = readConfig(home);
  const events = config.hooks.UserPromptSubmit;
  assert.equal(events.length, 2, "混编组必须保留（0.1.4 整组误删点），不产生空组");
  const mixed = events.find((entry) => Array.isArray(entry.hooks) && entry.hooks.length > 0 && entry.matcher === "Bash|Edit");
  assert.ok(mixed, "混编组在场且 matcher 原样");
  assert.deepEqual(
    mixed.hooks,
    [{ type: "command", command: "printf inert-non-kfc-fixture", timeout: 7 }],
    "组内只摘 KFC handler，非 KFC handler 内容/顺序/字段逐字节保留"
  );
  assert.deepEqual(
    events.find((entry) => JSON.stringify(entry).includes("inert-separate-fixture")),
    { hooks: [{ type: "command", command: "printf inert-separate-fixture" }] },
    "独立非 KFC 组原样保留（issue 对照组）"
  );
  assert.equal(markerCount(config), 0, "KFC marker 全部摘净");
  assert.equal(config.otherSetting, true, "无关键不动");
  const backup = JSON.parse(fs.readFileSync(path.join(home, ".codex", backupNames(home)[0]), "utf8"));
  assert.equal(JSON.stringify(backup), JSON.stringify(JSON.parse(original)), "off 备份含完整原始配置");

  const secondOff = runHelper(home, ["remove", "--agent", "codex"]);
  const secondResult = JSON.parse(secondOff.stdout).result;
  assert.equal(secondResult.removed, false, "重复 off 幂等（无可再摘）");
  assert.equal(secondResult.reason, "kfc_hook_missing");

  // 重新 on 只加 KFC、不破坏非 KFC handler；再 off 仍保留（可反复开关）。
  const on = runHelper(home, ["install", "--agent", "codex"]);
  assert.equal(on.status, 0, on.stderr);
  const afterOn = readConfig(home);
  assert.equal(
    JSON.stringify(afterOn.hooks.UserPromptSubmit).split("inert-non-kfc-fixture").length - 1,
    1,
    "重新 on 不翻倍、不破坏非 KFC handler"
  );
  assert.ok(JSON.stringify(afterOn.hooks.UserPromptSubmit).includes("kfc-hook-helper"), "重新 on 补上 KFC hook");
  assert.equal(JSON.parse(runHelper(home, ["remove", "--agent", "codex"]).stdout).result.removed, true);
  assert.ok(
    JSON.stringify(readConfig(home)).includes("inert-non-kfc-fixture"),
    "再 off 后非 KFC handler 仍在场（可反复开关）"
  );
  fs.rmSync(home, { recursive: true, force: true });
});

test("issue#8-E claude-code 混编组 off 同语义：removeClaude 只摘 KFC handler", () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "wfp-hooks-issue8-claude-"));
  fs.mkdirSync(path.join(home, ".claude"), { recursive: true });
  const settingsPath = path.join(home, ".claude", "settings.json");
  const stale = `node "${path.join(home, "ghost", "kfc-hook-helper.js")}" emit --agent claude-code --event "UserPromptSubmit"`;
  fs.writeFileSync(settingsPath, `${JSON.stringify(MIXED_GROUP_FIXTURE(stale), null, 2)}\n`);

  const off = runHelper(home, ["remove", "--agent", "claude-code"]);
  assert.equal(off.status, 0, off.stderr);
  const offResult = JSON.parse(off.stdout);
  assert.equal(offResult.result.ok, true);
  assert.equal(offResult.result.hook_path, settingsPath);
  assert.equal(offResult.result.removed, true);

  const settings = JSON.parse(fs.readFileSync(settingsPath, "utf8"));
  assert.equal(settings.hooks.UserPromptSubmit.length, 2, "混编组保留（claude 同路径误删点）");
  const mixed = settings.hooks.UserPromptSubmit.find((entry) => entry.matcher === "Bash|Edit");
  assert.deepEqual(mixed.hooks, [{ type: "command", command: "printf inert-non-kfc-fixture", timeout: 7 }]);
  assert.equal(markerCount(settings), 0);
  assert.equal(settings.otherSetting, true, "无关键不动");

  const on = runHelper(home, ["install", "--agent", "claude-code"]);
  assert.equal(on.status, 0, on.stderr);
  const afterOn = JSON.parse(fs.readFileSync(settingsPath, "utf8"));
  assert.equal(
    JSON.stringify(afterOn.hooks.UserPromptSubmit).split("inert-non-kfc-fixture").length - 1,
    1,
    "claude 重新 on 不破坏非 KFC handler"
  );
  fs.rmSync(home, { recursive: true, force: true });
});

// issue#8+#5+#7 叠加：legacy 顶层数组里的混编组经无损迁移进自定义 CODEX_HOME，
// off 必须同样只摘组内 KFC handler。
test("issue#8-D 混编组 × #5 迁移 × #7 自定义目录：迁移保真、off 只摘 KFC、默认目录不动", () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "wfp-hooks-issue8-d-"));
  const custom = fs.mkdtempSync(path.join(os.tmpdir(), "wfp-hooks-issue8-d-custom-"));
  fs.mkdirSync(path.join(home, ".codex"), { recursive: true });
  fs.writeFileSync(path.join(home, ".codex", "hooks.json"), `{"defaultOnly":true}\n`);
  const stale = `node "${path.join(home, "ghost", "kfc-hook-helper.js")}" emit --agent codex --event "UserPromptSubmit"`;
  fs.writeFileSync(
    path.join(custom, "hooks.json"),
    `${JSON.stringify({
      UserPromptSubmit: [
        {
          matcher: "Bash|Edit",
          hooks: [
            { type: "command", command: stale },
            { type: "command", command: "printf inert-non-kfc-fixture" },
          ],
        },
        NON_KFC_ENTRY,
      ],
      otherSetting: true,
    }, null, 2)}\n`
  );

  const on = runHelperWithEnv(home, ["install", "--agent", "codex"], { CODEX_HOME: custom });
  assert.equal(on.status, 0, on.stderr);
  assert.equal(JSON.parse(on.stdout).result.migrated, true, "#5 无损迁移语义在场");

  const migrated = JSON.parse(fs.readFileSync(path.join(custom, "hooks.json"), "utf8"));
  const mixed = migrated.hooks.UserPromptSubmit.find((entry) => entry.matcher === "Bash|Edit");
  assert.ok(mixed.hooks.some((item) => item.command.includes("inert-non-kfc-fixture")), "混编组无损迁入");
  assert.ok(mixed.hooks.some((item) => item.command.includes(helper)), "组内 KFC handler 重绑到当前 helper");

  const off = runHelperWithEnv(home, ["remove", "--agent", "codex"], { CODEX_HOME: custom });
  assert.equal(JSON.parse(off.stdout).result.removed, true);
  const afterOff = JSON.parse(fs.readFileSync(path.join(custom, "hooks.json"), "utf8"));
  const kept = afterOff.hooks.UserPromptSubmit.find((entry) => entry.matcher === "Bash|Edit");
  assert.ok(kept, "off 后混编组仍在场");
  assert.deepEqual(kept.hooks, [{ type: "command", command: "printf inert-non-kfc-fixture" }], "组内只摘 KFC handler");
  assert.ok(
    afterOff.hooks.UserPromptSubmit.some((entry) => JSON.stringify(entry).includes("non-kfc-test-entry")),
    "#5 迁入的独立非 KFC 条目保留"
  );
  assert.equal(markerCount(afterOff), 0);
  assert.equal(fs.readFileSync(path.join(home, ".codex", "hooks.json"), "utf8"), `{"defaultOnly":true}\n`, "默认目录分毫不动");
  fs.rmSync(home, { recursive: true, force: true });
  fs.rmSync(custom, { recursive: true, force: true });
});

// ---- issue #9（hcjokem 实际市场制品复现）：hook 命令的前置解释器（安装时写入的
// node 绝对路径，如 node 升级/nvm 切换后）失效后，check 仍 ready、重新 on 不重绑
// ——liveness 只看 helper 文件存在，未看命令首 token。验收钉死：
//   A. 解释器失效（helper 在、node 不在）→ check 如实 stale 并定位四事件；
//      存活可执行文件在场或恢复执行位 → 如实 ready；
//   B. 重新 on 原地重绑到当前 node+helper，每事件恰一条有效命令，非 KFC 不动，重复 on 幂等；
//   C. 稳定入口（裸 node）按 PATH 可解析即 alive；PATH 上不存在的裸命令不 alive；
//      同事件混排死/活命令时任一存活即不 stale；
//   D. 与 #6/#7 叠加：解释器+helper 双死同样 stale→重绑→ready（自定义目录生效）；
//   E. claude-code 路径同语义。
// 被测面 = helper 本体 install/check --agent codex|claude-code（kfc.js hooks on/check 的最终委托点）。

function makeScriptFile(dir, name, mode) {
  const filePath = path.join(dir, name);
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  fs.writeFileSync(filePath, "#!/bin/sh\nexit 0\n");
  fs.chmodSync(filePath, mode);
  return filePath;
}

function makeHomeWithInterpreter(interpreterPath, dirPrefix) {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), dirPrefix));
  fs.mkdirSync(path.join(home, ".codex"), { recursive: true });
  const commandFor = (event) => `"${interpreterPath}" "${helper}" emit --agent codex --event "${event}"`;
  fs.writeFileSync(
    hooksJson(home),
    `${JSON.stringify({
      hooks: Object.fromEntries(FOUR_EVENTS.map((event) => [
        event,
        [
          { hooks: [{ type: "command", command: "unrelated-inert-fixture" }] },
          { hooks: [{ type: "command", command: commandFor(event) }] },
        ],
      ])),
      otherSetting: true,
    }, null, 2)}\n`
  );
  return home;
}

function codexAgent(checkStdout) {
  return JSON.parse(checkStdout).agents.find((agent) => agent.agent === "codex");
}

test("issue#9-A 解释器失效不得报 ready：死 node 路径如实 stale 定位四事件，执行位恢复即转 ready", () => {
  const liveInterpreter = makeScriptFile(os.tmpdir(), `wfp-issue9-live-${Date.now()}`, 0o755);
  const home = makeHomeWithInterpreter(liveInterpreter, "wfp-hooks-issue9-");

  const ready = runHelper(home, ["check"]);
  assert.equal(ready.status, 0, ready.stderr);
  assert.equal(codexAgent(ready.stdout).has_kfc_hook, true, "helper 在 + 解释器可执行 → ready（正对照）");
  assert.deepEqual(codexAgent(ready.stdout).stale_hook_events, []);

  fs.chmodSync(liveInterpreter, 0o644);
  const dead = runHelper(home, ["check"]);
  const codexDead = codexAgent(dead.stdout);
  assert.equal(codexDead.has_kfc_hook, false, "解释器失去执行位 → 不得 ready（0.1.4 误报点：只看 helper 文件）");
  assert.deepEqual(codexDead.hook_events, Object.fromEntries(FOUR_EVENTS.map((event) => [event, false])));
  assert.deepEqual(codexDead.stale_hook_events, FOUR_EVENTS, "受影响事件必须逐一定位");
  assert.ok(
    JSON.parse(dead.stdout).missing_hooks.some((agent) => agent.agent === "codex"),
    "stale codex 进 missing_hooks（驱动 hook_guidance 转 install_available）"
  );

  fs.chmodSync(liveInterpreter, 0o755);
  assert.equal(codexAgent(runHelper(home, ["check"]).stdout).has_kfc_hook, true, "执行位恢复 → 如实转 ready");
  fs.rmSync(home, { recursive: true, force: true });
  fs.rmSync(liveInterpreter, { force: true });
});

test("issue#9-B 死解释器重新 on 原地重绑：恰一条有效命令、非 KFC 不动、重复 on 幂等", () => {
  const ghostNode = path.join(os.tmpdir(), `wfp-issue9-ghost-node-${Date.now()}`);
  const home = makeHomeWithInterpreter(ghostNode, "wfp-hooks-issue9-b-");
  assert.ok(!fs.existsSync(ghostNode), "fixture 自证：解释器路径不存在（node 升级/nvm 切换后形态）");

  const before = runHelper(home, ["check"]);
  assert.equal(codexAgent(before.stdout).has_kfc_hook, false, "check 不再误报 ready");

  const on = runHelper(home, ["install", "--agent", "codex"]);
  assert.equal(on.status, 0, on.stderr);
  const onResult = JSON.parse(on.stdout).result;
  assert.deepEqual(onResult.rebound_events, FOUR_EVENTS, "四事件原地重绑并如实上报");
  assert.deepEqual(onResult.installed_events, [], "重绑零新装（不重复）");

  const config = readConfig(home);
  assert.ok(!JSON.stringify(config).includes(ghostNode), "死解释器路径从配置中消失");
  for (const event of FOUR_EVENTS) {
    const kfcCommands = config.hooks[event]
      .flatMap((entry) => entry.hooks || [])
      .filter((item) => JSON.stringify(item).includes("kfc-hook-helper"))
      .map((item) => item.command);
    assert.equal(kfcCommands.length, 1, `${event} 恰一条 KFC 命令`);
    assert.ok(kfcCommands[0].includes(process.execPath), `${event} 命令指向真实存在的解释器`);
    assert.ok(kfcCommands[0].includes(helper), `${event} 命令指向当前 helper`);
    assert.ok(
      JSON.stringify(config.hooks[event]).includes("unrelated-inert-fixture"),
      `${event} 的非 KFC 条目保留`
    );
  }
  assert.equal(config.otherSetting, true, "无关键不动");

  const check = runHelper(home, ["check"]);
  const codex = codexAgent(check.stdout);
  assert.equal(codex.has_kfc_hook, true, "重绑后如实 ready");
  assert.deepEqual(codex.stale_hook_events, []);
  assert.deepEqual(JSON.parse(check.stdout).missing_hooks, []);

  const second = runHelper(home, ["install", "--agent", "codex"]);
  const secondResult = JSON.parse(second.stdout).result;
  assert.deepEqual(secondResult.rebound_events, [], "重复 on 零重绑（幂等，同路径/活解释器不动）");
  assert.deepEqual(secondResult.installed_events, []);
  assert.deepEqual(readConfig(home), config, "重复 on 后配置语义不变");
  fs.rmSync(home, { recursive: true, force: true });
});

test("issue#9-C 稳定入口与混排健康度：裸 node 按 PATH 解析即 alive，PATH 缺失命令 stale，任一存活即不 stale", () => {
  // 裸 node（稳定入口）+ 真实 helper → alive。
  const bareHome = makeHomeWithInterpreter("node", "wfp-hooks-issue9-c1-");
  assert.equal(codexAgent(runHelper(bareHome, ["check"]).stdout).has_kfc_hook, true, "裸 node 经 PATH 可解析 → ready");
  fs.rmSync(bareHome, { recursive: true, force: true });

  // PATH 上不存在的裸命令 → 不 alive。
  const missingHome = makeHomeWithInterpreter("definitely-missing-interpreter-xyz", "wfp-hooks-issue9-c2-");
  const missingAgent = codexAgent(runHelper(missingHome, ["check"]).stdout);
  assert.equal(missingAgent.has_kfc_hook, false, "稳定入口目标不存在 → 不 ready");
  assert.deepEqual(missingAgent.stale_hook_events, FOUR_EVENTS);
  fs.rmSync(missingHome, { recursive: true, force: true });

  // 同事件混排：死解释器命令 + 活命令共存时任一存活即不 stale；on 时死命令仍被重绑。
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "wfp-hooks-issue9-c3-"));
  fs.mkdirSync(path.join(home, ".codex"), { recursive: true });
  fs.writeFileSync(
    hooksJson(home),
    `${JSON.stringify({
      hooks: {
        UserPromptSubmit: [
          { hooks: [{ type: "command", command: `"${path.join(home, "ghost-node")}" "${helper}" emit --agent codex --event "UserPromptSubmit"` }] },
          { hooks: [{ type: "command", command: `"${process.execPath}" "${helper}" emit --agent codex --event "UserPromptSubmit"` }] },
        ],
      },
      otherSetting: true,
    }, null, 2)}\n`
  );
  const agent = codexAgent(runHelper(home, ["check"]).stdout);
  assert.equal(agent.hook_events.UserPromptSubmit, true, "任一命令存活即不 stale（事件级）");
  assert.deepEqual(agent.stale_hook_events, [], "混排事件不得整体标 stale");

  const on = runHelper(home, ["install", "--agent", "codex"]);
  const rebound = JSON.parse(on.stdout).result.rebound_events;
  assert.deepEqual(rebound, ["UserPromptSubmit"], "死命令被重绑，活命令不动");
  const config = readConfig(home);
  assert.ok(!JSON.stringify(config).includes("ghost-node"), "重绑后死路径消失");
  const commands = config.hooks.UserPromptSubmit.flatMap((entry) => entry.hooks).map((item) => item.command);
  assert.equal(commands.length, 2, "重绑不新增不重复（仍是两条，各指当前解释器）");
  fs.rmSync(home, { recursive: true, force: true });
});

test("issue#9-D 死解释器 × #6 死 helper × #7 自定义目录：双死如实 stale、on 重绑、ready", () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "wfp-hooks-issue9-d-"));
  const custom = fs.mkdtempSync(path.join(os.tmpdir(), "wfp-hooks-issue9-d-custom-"));
  fs.mkdirSync(path.join(home, ".codex"), { recursive: true });
  fs.writeFileSync(path.join(home, ".codex", "hooks.json"), `{"defaultOnly":true}\n`);
  const ghostNode = path.join(home, "retired-node", "node");
  const retiredHelper = path.join(home, "retired-unpack", "kfc-hook-helper.js");
  fs.writeFileSync(
    path.join(custom, "hooks.json"),
    `${JSON.stringify({
      hooks: Object.fromEntries(FOUR_EVENTS.map((event) => [
        event,
        [
          { hooks: [{ type: "command", command: "unrelated-inert-fixture" }] },
          { hooks: [{ type: "command", command: `"${ghostNode}" "${retiredHelper}" emit --agent codex --event "${event}"` }] },
        ],
      ])),
      otherSetting: true,
    }, null, 2)}\n`
  );

  const before = runHelperWithEnv(home, ["check"], { CODEX_HOME: custom });
  const codexBefore = JSON.parse(before.stdout).agents.find((agent) => agent.agent === "codex");
  assert.equal(codexBefore.has_kfc_hook, false, "解释器+helper 双死不得 ready");
  assert.deepEqual(codexBefore.stale_hook_events, FOUR_EVENTS);

  const on = runHelperWithEnv(home, ["install", "--agent", "codex"], { CODEX_HOME: custom });
  const onResult = JSON.parse(on.stdout).result;
  assert.deepEqual(onResult.rebound_events, FOUR_EVENTS, "双死场景同样原地重绑");
  assert.deepEqual(onResult.installed_events, []);
  const customConfig = JSON.parse(fs.readFileSync(path.join(custom, "hooks.json"), "utf8"));
  assert.ok(!JSON.stringify(customConfig).includes("retired-node"), "死解释器消失");
  assert.ok(!JSON.stringify(customConfig).includes("retired-unpack"), "死 helper 消失");

  const after = runHelperWithEnv(home, ["check"], { CODEX_HOME: custom });
  const codexAfter = JSON.parse(after.stdout).agents.find((agent) => agent.agent === "codex");
  assert.equal(codexAfter.has_kfc_hook, true);
  assert.deepEqual(JSON.parse(after.stdout).missing_hooks, []);
  assert.equal(fs.readFileSync(path.join(home, ".codex", "hooks.json"), "utf8"), `{"defaultOnly":true}\n`, "默认目录分毫不动");
  fs.rmSync(home, { recursive: true, force: true });
  fs.rmSync(custom, { recursive: true, force: true });
});

test("issue#9-E claude-code 死解释器：check stale、on 重绑到当前解释器（同语义）", () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "wfp-hooks-issue9-e-"));
  fs.mkdirSync(path.join(home, ".claude"), { recursive: true });
  const settingsPath = path.join(home, ".claude", "settings.json");
  const ghostNode = path.join(home, "retired-node", "node");
  fs.writeFileSync(
    settingsPath,
    `${JSON.stringify({
      hooks: Object.fromEntries(FOUR_EVENTS.map((event) => [
        event,
        [{ hooks: [{ type: "command", command: `"${ghostNode}" "${helper}" emit --agent claude-code --event "${event}"` }] }],
      ])),
      otherSetting: true,
    }, null, 2)}\n`
  );

  const before = runHelper(home, ["check"]);
  const claudeBefore = JSON.parse(before.stdout).agents.find((agent) => agent.agent === "claude-code");
  assert.equal(claudeBefore.has_kfc_hook, false, "claude 同路径不得误报 ready");
  assert.deepEqual(claudeBefore.stale_hook_events, FOUR_EVENTS);

  const on = runHelper(home, ["install", "--agent", "claude-code"]);
  assert.deepEqual(JSON.parse(on.stdout).result.rebound_events, FOUR_EVENTS);
  const settings = JSON.parse(fs.readFileSync(settingsPath, "utf8"));
  assert.ok(!JSON.stringify(settings).includes("retired-node"), "死解释器消失");
  assert.equal(settings.otherSetting, true);

  const after = runHelper(home, ["check"]);
  const claudeAfter = JSON.parse(after.stdout).agents.find((agent) => agent.agent === "claude-code");
  assert.equal(claudeAfter.has_kfc_hook, true, "重绑后 ready");
  assert.deepEqual(claudeAfter.stale_hook_events, []);
  fs.rmSync(home, { recursive: true, force: true });
});
