#!/usr/bin/env node
// 徽章自动刷（维护心跳包·十三轮）：tests 徽章从"静态口径人肉跟"变"一条命令+对账门"。
// 痛点（十二轮留题）：README/README_CN 双语 tests-XX%20passing 徽章是静态数字，
// 每次增删用例都要人记得刷——十轮已有 134→162 没人跟的前科（gatt 仓同病已治）。
// 口径：
//   - 权威计数 = test/*.test.mjs 顶层 test() 静态计数（十四轮收口为 market.mjs
//     declaredTests 单一真源：README 徽章 / site api tests / 对账门三面同源）；
//   - 默认真跑 node --test 全绿才刷（红着不粉饰，非零退出如实报）；--no-run 跳过（CI 递归防环/演练）；
//   - --check 只读对账：徽章≠计数即红，指路 npm run sync:badges；
//   - 双语同刷同值（README_CN 门继续看守）；
//   - （十四轮）site/api/market.json 的 tests 数一并对账/刷新——站点静态面
//     不再是徽章数据的第二真相源（漂了同一条命令修）。
//   - （四十三轮）徽章退役态：老板双语摘除静态 tests 徽章（d09c1e8/b1f87a6，12-18，
//     静态徽章会陈旧、CI 徽章已在位——摘除是明确意图，工具跟现实而非把徽章加回去）：
//     双语均无 = 合法态，README 对账跳过（site api tests 对账保留，十四轮口径不回退）；
//     单边有 = 双语锁步破，宁红勿默 exit 2；双语都有 = 原对账口径原样（谁添回徽章门继续看守谁）。
// 用法：node scripts/sync-badges.mjs [--check] [--no-run] [--root DIR]
import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { declaredTests } from "./market.mjs";
import { buildSite } from "./build-site.mjs";

const defaultRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const args = process.argv.slice(2);
const check = args.includes("--check");
const noRun = args.includes("--no-run");
const rootIdx = args.indexOf("--root");
const root = rootIdx >= 0 ? path.resolve(args[rootIdx + 1]) : defaultRoot;

const siteApiPath = path.join(root, "site", "api", "market.json");
const siteTests = () => {
  try {
    return JSON.parse(fs.readFileSync(siteApiPath, "utf8")).tests ?? null;
  } catch {
    return null; // 站点未生成：如实缺席，不逼建
  }
};

const badgeValue = (source) => source.match(/badge\/tests-(\d+)%20passing-/)?.[1];
const setBadge = (source, n) => source.replace(/(badge\/tests-)\d+(%20passing-)/, `$1${n}$2`);

const declared = declaredTests(root);
const files = ["README.md", "README_CN.md"].map((f) => path.join(root, f));
const currents = files.map((f) => badgeValue(fs.readFileSync(f, "utf8")));

// —— 徽章在位性三态（四十三轮）：均无=退役态放行；单边=锁步破宁红勿默；都有=原对账 ——
const badgeAbsent = currents.every((c) => c === undefined);
if (!badgeAbsent && currents.some((c) => c === undefined)) {
  console.error("[sync-badges] tests 徽章双语状态不一致（一边有一边无）——锁步对账无从做起，双语须同有同无");
  process.exit(2);
}

if (check) {
  const siteDrifted = siteTests() != null && siteTests() !== declared;
  if (badgeAbsent) {
    if (siteDrifted) {
      console.error(`[sync-badges] tests 徽章已摘除（双语均无），README 无从对账；site api tests（${siteTests()}）≠ 用例计数（${declared}）——跑 npm run sync:badges 刷新`);
      process.exit(1);
    }
    console.log(`[sync-badges] tests 徽章已摘除（双语均无），README 对账跳过${siteTests() != null ? `；site api tests ${declared} 与用例计数一致（site api 同源一致）` : ""}`);
    process.exit(0);
  }
  const drifted = currents.filter((c) => Number(c) !== declared);
  if (drifted.length > 0 || siteDrifted) {
    console.error(`[sync-badges] 徽章（${currents.join(", ")}）≠ 用例计数（${declared}）${siteDrifted ? `；site api tests（${siteTests()}）亦漂` : ""}——跑 npm run sync:badges 刷新`);
    process.exit(1);
  }
  console.log(`[sync-badges] tests 徽章 ${declared} passing 与用例计数一致${siteTests() != null ? "（site api 同源一致）" : ""}`);
  process.exit(0);
}

const siteBefore = siteTests();
const siteNeedsRefresh = siteBefore != null && siteBefore !== declared;
const badgesDrifted = !badgeAbsent && currents.some((c) => Number(c) !== declared);

if (!badgesDrifted && !siteNeedsRefresh) {
  console.log(badgeAbsent
    ? "[sync-badges] tests 徽章已摘除（双语均无）且 site api tests 一致——无事可刷"
    : `[sync-badges] tests 徽章已是 ${declared} passing，无需刷`);
  process.exit(0);
}

if (!noRun) {
  // 真跑门：全绿才刷——红着把徽章/站点刷绿等于粉饰
  const run = spawnSync(process.execPath, ["--test"], { cwd: root, encoding: "utf8", env: { ...process.env, WFP_SYNC_BADGES: "1" } });
  const pass = Number((run.stdout.match(/^# pass (\d+)$/m) || [])[1] ?? NaN);
  const fail = Number((run.stdout.match(/^# fail (\d+)$/m) || [])[1] ?? NaN);
  if (run.status !== 0 || !Number.isFinite(pass) || fail > 0) {
    console.error(`[sync-badges] 测试未全绿（pass=${pass} fail=${fail}），徽章不刷——先修红再谈徽章`);
    process.exit(1);
  }
  // 注：实跑 pass 含子测试，可大于静态声明计数（口径合法差异），徽章真源仍是静态声明计数。
}

if (!badgeAbsent && badgesDrifted) {
  for (const file of files) {
    const source = fs.readFileSync(file, "utf8");
    fs.writeFileSync(file, setBadge(source, declared));
  }
}
// site 静态面（十四轮）：site/api/market.json 已生成且 tests 漂了 → 同一条命令
// 重建站点（declaredTests 同源，site-gate 漂移门继续看守不过期）。未生成不逼建。
// 退役态（四十三轮）：徽章没了，站点面照样刷——计数漂移不因徽章退役失管。
if (siteNeedsRefresh) {
  buildSite(root, path.join(root, "site"));
  console.log(`[sync-badges] site api tests ${siteBefore} → ${declared}（站点已重建，同源）`);
}
console.log(badgeAbsent
  ? `[sync-badges] 徽章退役态：README 双语无徽章原样不动；site api tests 已对齐 ${declared}`
  : `[sync-badges] tests 徽章 ${currents.join("/")} → ${declared} passing（README.md + README_CN.md 双语同刷）`);
