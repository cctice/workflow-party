// KFC 质量门硬校验回归门（公仓 issue #10，hcjokem 市场制品 0.1.5 实证）：
// 0.1.5 的 complete 对不存在/不可读产物照常 exit 0 / ok:true 并推进阶段，连续五次把
// 五项质量门（automated_verification/runtime_selftest/code_review/security_review/
// review_readiness_packaging）pending→completed poison 进 acceptance，closeout-check
// 误报 needs_closeout:false。本门把验收标准钉死：
//   T1 缺产物（不存在/目录/不可读）拒 complete：ok:false/output_not_ready/非零退出码，
//      workflow-state.json 逐字节不变、session 保留、不写 completed 记录
//   T2 对照组：真实可读产物逐门放行，五门齐后进 acceptance 且 needs_closeout:false
//   T3 全缺产物五连拒：不得进 acceptance、不得 needs_closeout:false
//   T4 注入 0.1.5 同构中毒 state：closeout/doctor 显式标缺失（incomplete_quality_gates），
//      门回流 pending，closeout-check --prepare 持久化一致修复面
//   T5 manual-pass/skip-gate 显式用户决策通道不回归（recorded_at 追溯语义不变）
//   T6 制品级复验：0.1.7 市场 tgz 解包，按同构 fixture 重跑 T1 负例 + T2 对照
// issue #11（KFC 0.1.6 实证，byte-level：改码后旧通过报告原样重登记仍 exit 0 清门）：
//   T7 A/B/C 弧线：A 真报告登记带 sha256 指纹（R1）→ B 改码后原样重登记旧报告拒
//      stale_verification_evidence（R2）状态逐字节不变 session 保留 → C 全新报告放行
//   T8 证据绑定内容而非路径：改码后同内容换路径仍拒，内容一变即放行（新报告正路）
//   T9 未改码期间重交同文件不误伤：同 step 重开会话提交同哈希产物照常放行
//   T10 stale 拒绝后显式决策豁免不回归 + 0.1.6 既有陈旧证据态在 closeout/doctor 显式
//      区分（stale_evidence_quality_gates，「报告已登记≠当前代码已验证」）且回流 pending
//   T11 制品级复验：0.1.7 市场 tgz 解包重跑 issue #11 的 A/B/C 弧线（issue 明确要求实包验证）
// 被测面 = kfc-flow-router/scripts/kfc.js（complete/closeout-check/doctor/record-user-decision）。
import { test } from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const router = path.join(
  root,
  "plugins",
  "kfc-plugin",
  "skills",
  "kfc-flow-router",
  "scripts",
  "kfc.js"
);

const QUALITY_GATE_STEP_IDS = [
  "automated_verification",
  "runtime_selftest",
  "code_review",
  "security_review",
  "review_readiness_packaging",
];

function makeProject() {
  return fs.mkdtempSync(path.join(os.tmpdir(), "wfp-kfc-issue10-"));
}

function runKfc(project, args, routerScript = router) {
  return spawnSync(process.execPath, [routerScript, ...args, "--root", project, "--workflow-id", "demo"], {
    encoding: "utf8",
    cwd: root,
    env: { ...process.env },
  });
}

function jsonRun(project, args, routerScript = router) {
  const run = runKfc(project, args, routerScript);
  let parsed = null;
  try {
    parsed = JSON.parse(run.stdout || "{}");
  } catch (error) {
    parsed = { parse_error: error.message, raw: run.stdout };
  }
  return { run, parsed };
}

const statePath = (project) => path.join(project, ".kfc", "workflows", "demo", "workflow-state.json");
const readState = (project) => JSON.parse(fs.readFileSync(statePath(project), "utf8"));

function setupQualityStage(project, routerScript = router) {
  // 与 issue #10 复现同构：开发任务路由 → 代码变更标记（五门 pending）→ closeout 进质量门首步
  const init = jsonRun(project, ["init", "--title", "demo", "--stage", "development-execution", "--material", "synthetic bug fix"], routerScript);
  assert.equal(init.run.status, 0, init.run.stderr);
  const marked = jsonRun(project, ["mark-code-change", "--source", "hook", "--event", "PostToolUse", "--tool-name", "apply_patch"], routerScript);
  assert.equal(marked.run.status, 0, marked.run.stderr);
  assert.equal(marked.parsed.quality_gate_tracking.pending_quality_gates.length, QUALITY_GATE_STEP_IDS.length);
  const prepared = jsonRun(project, ["closeout-check", "--prepare"], routerScript);
  assert.equal(prepared.run.status, 0, prepared.run.stderr);
  assert.equal(prepared.parsed.current_stage, "test-and-selftest");
  return prepared.parsed;
}

// 与市场制品 0.1.5 中毒态同构：五条完成记录产物全缺（exists/readable 双 false）、
// pending 清零、dev_work_changed:false、阶段已推进 acceptance-guide。
function writePoisonedState(project) {
  const changeAt = "2026-12-29T05:35:00.000Z";
  const base = Date.parse("2026-12-29T05:36:22.000Z");
  const outputs = QUALITY_GATE_STEP_IDS.map((stepId, index) => ({
    stage: "test-and-selftest",
    step_id: stepId,
    stage_substep: stepId,
    run_id: "20261229053622",
    produced_by: `kfc-worker-${stepId.replace(/_/g, "-")}`,
    output_path: `nonexistent-${index + 1}.md`,
    output_purpose: `synthetic missing proof ${index + 1}`,
    material_refs: [],
    content_stage_assessment: null,
    suggested_output_dir: `.kfc/workflows/demo/artifacts/test-and-selftest/${stepId.replace(/_/g, "-")}/20261229053622`,
    output_in_suggested_dir: false,
    output_exists_after_complete: false,
    output_readable_after_complete: false,
    output_preview_after_complete: null,
    completed_at: new Date(base + index * 1000).toISOString(),
  }));
  const state = {
    version: 1,
    workflow_id: "demo",
    title: "demo",
    status: "active",
    current_stage: "acceptance-guide",
    current_step_index: 0,
    selected_workers: [],
    outputs,
    materials: [{ material: "synthetic bug fix", recorded_at: changeAt }],
    stage_history: [
      { stage: "development-execution", entered_at: changeAt, reason: "material_routing" },
      { stage: "test-and-selftest", entered_at: changeAt, reason: "code_change_quality_closeout", previous_stage: "development-execution" },
      { stage: "acceptance-guide", entered_at: base ? new Date(base + 5000).toISOString() : changeAt, reason: "previous_stage_completed" },
    ],
    created_at: changeAt,
    updated_at: new Date(base + 5000).toISOString(),
    quality_gate_tracking: {
      dev_work_changed: false,
      quality_gate_stage: "test-and-selftest",
      pending_quality_gates: [],
      completed_quality_gates: [...QUALITY_GATE_STEP_IDS],
      last_code_change_at: changeAt,
      last_code_change_source: "hook",
      last_code_change_event: "PostToolUse",
      last_code_change_tool_name: "apply_patch",
      code_change_history: [{ changed_at: changeAt, source: "hook", event: "PostToolUse", tool_name: "apply_patch", summary: null }],
      user_decision_quality_gates: [],
    },
    active_step_session: null,
    step_session_history: [],
    user_decisions: [],
  };
  fs.mkdirSync(path.join(project, ".kfc", "workflows", "demo"), { recursive: true });
  fs.writeFileSync(statePath(project), JSON.stringify(state, null, 2));
  fs.writeFileSync(
    path.join(project, ".kfc", "active-workflows.json"),
    JSON.stringify(
      {
        version: 1,
        default_workflow_id: "demo",
        workflows: [
          { workflow_id: "demo", title: "demo", status: "active", current_stage: "acceptance-guide", current_step_index: 0, updated_at: state.updated_at },
        ],
      },
      null,
      2
    )
  );
}

test("T1 缺产物拒 complete：output_not_ready + 非零退出码，状态零变化 session 保留（issue #10 主诉）", () => {
  const project = makeProject();
  try {
    setupQualityStage(project);
    const continued = jsonRun(project, ["continue"]);
    assert.equal(continued.run.status, 0, continued.run.stderr);
    assert.equal(continued.parsed.active_step_session.step_id, "automated_verification");
    const before = fs.readFileSync(statePath(project), "utf8");

    const missing = path.join(project, "no-such-dir", "missing-output.md");
    const { run, parsed } = jsonRun(project, ["complete", "--output-path", missing, "--purpose", "negative probe"]);
    assert.equal(run.status, 1, "complete 拒绝必须非零退出码");
    assert.equal(parsed.ok, false);
    assert.equal(parsed.error, "output_not_ready");
    assert.equal(parsed.state_written, false);
    assert.equal(parsed.step_id, "automated_verification");
    assert.equal(parsed.output_problems.length, 1);
    assert.equal(parsed.output_problems[0].reason, "missing");
    assert.equal(parsed.blocked_until_output_ready, true);

    assert.equal(fs.readFileSync(statePath(project), "utf8"), before, "workflow-state.json 必须逐字节不变");
    const state = JSON.parse(before);
    assert.equal(state.outputs.length, 0, "不写 completed 记录");
    assert.ok(state.active_step_session, "活动 session 不被结束");
    assert.equal(state.current_stage, "test-and-selftest", "不推进阶段");
    assert.equal(state.quality_gate_tracking.completed_quality_gates.length, 0, "质量门不推进");

    const dirOut = path.join(project, "dir-output");
    fs.mkdirSync(dirOut);
    const dirRun = jsonRun(project, ["complete", "--output-path", dirOut, "--purpose", "directory probe"]);
    assert.equal(dirRun.run.status, 1);
    assert.equal(dirRun.parsed.error, "output_not_ready");
    assert.equal(dirRun.parsed.output_problems[0].reason, "directory");
  } finally {
    fs.rmSync(project, { recursive: true, force: true });
  }
});

test("T2 对照组：真实可读产物逐门放行，五门齐后进 acceptance 且 needs_closeout:false", () => {
  const project = makeProject();
  try {
    setupQualityStage(project);
    for (const [index, stepId] of QUALITY_GATE_STEP_IDS.entries()) {
      const continued = jsonRun(project, ["continue"]);
      assert.equal(continued.run.status, 0, continued.run.stderr);
      assert.equal(continued.parsed.active_step_session.step_id, stepId, `第 ${index + 1} 门 session 对准`);
      const file = path.join(project, `gate-${stepId}.md`);
      fs.writeFileSync(file, `# ${stepId}\n\nreal verifiable artifact for issue #10 control group.\n`);
      const { run, parsed } = jsonRun(project, ["complete", "--output-path", file, "--purpose", `control gate ${index + 1}`]);
      assert.equal(run.status, 0, run.stderr);
      assert.equal(parsed.ok, true);
      assert.equal(parsed.output_exists_after_complete, true, "放行的门产物必须真实在场");
      const tracking = parsed.quality_gate_tracking || {};
      assert.equal(
        tracking.pending_quality_gates.length,
        QUALITY_GATE_STEP_IDS.length - index - 1,
        `第 ${index + 1} 门后剩余 pending 数不符`
      );
    }
    const final = jsonRun(project, ["closeout-check"]);
    assert.equal(final.parsed.needs_closeout, false);
    assert.deepEqual(final.parsed.incomplete_quality_gates, []);
    assert.equal(readState(project).current_stage, "acceptance-guide", "对照组照常推进 acceptance");
  } finally {
    fs.rmSync(project, { recursive: true, force: true });
  }
});

test("T3 全缺产物五连拒：不得进 acceptance、不得 needs_closeout:false", () => {
  const project = makeProject();
  try {
    setupQualityStage(project);
    for (const [index, stepId] of QUALITY_GATE_STEP_IDS.entries()) {
      jsonRun(project, ["continue"]);
      const missing = path.join(project, `missing-${index + 1}.md`);
      const { run, parsed } = jsonRun(project, ["complete", "--output-path", missing, "--purpose", `missing proof ${index + 1}`]);
      assert.equal(run.status, 1);
      assert.equal(parsed.ok, false);
      assert.equal(parsed.error, "output_not_ready");
      const state = readState(project);
      assert.equal(state.current_stage, "test-and-selftest", `第 ${index + 1} 次拒绝后不得推进`);
      assert.equal(state.quality_gate_tracking.completed_quality_gates.includes(stepId), false);
    }
    const check = jsonRun(project, ["closeout-check"]);
    assert.equal(check.parsed.needs_closeout, true, "五门全缺时不得 needs_closeout:false（session 在场也必须挂起）");
    const doctor = jsonRun(project, ["doctor"]);
    const summary = doctor.parsed.state_stability.healthy_workflows.find((item) => item.workflow_id === "demo");
    assert.equal(summary.pending_closeout, true);
    assert.deepEqual(summary.pending_quality_gates, QUALITY_GATE_STEP_IDS, "五门在 doctor 视角必须全挂 pending");
    const finalState = readState(project);
    assert.equal(finalState.current_stage, "test-and-selftest", "最终不得进 acceptance-guide");
    assert.equal(finalState.outputs.length, 0, "零条完成记录");
    assert.deepEqual(finalState.quality_gate_tracking.completed_quality_gates, [], "零门被 poison 成 completed");
  } finally {
    fs.rmSync(project, { recursive: true, force: true });
  }
});

test("T4 旧中毒 state 回流：closeout/doctor 显式标缺失，门回 pending，--prepare 持久化一致修复", () => {
  const project = makeProject();
  try {
    writePoisonedState(project);
    const check = jsonRun(project, ["closeout-check"]);
    assert.equal(check.parsed.needs_closeout, true, "中毒态不得再报 needs_closeout:false（issue #10 二阶主诉）");
    assert.deepEqual(check.parsed.pending_quality_gates, QUALITY_GATE_STEP_IDS);
    assert.deepEqual(check.parsed.incomplete_quality_gates, QUALITY_GATE_STEP_IDS);
    assert.equal(check.parsed.quality_gate_recovery_available, true);
    assert.ok(
      check.parsed.ai_required_actions.join(" ").includes("incomplete_quality_gates"),
      "必须显式提示缺失门可恢复"
    );

    const doctor = jsonRun(project, ["doctor"]);
    assert.equal(doctor.run.status, 0, doctor.run.stderr);
    assert.equal(doctor.parsed.ok, true, "结构完整：doctor 稳定性与质量门欠账分离");
    const summary = doctor.parsed.state_stability.healthy_workflows.find((item) => item.workflow_id === "demo");
    assert.equal(summary.pending_closeout, true);
    assert.deepEqual(summary.incomplete_quality_gates, QUALITY_GATE_STEP_IDS);
    assert.equal(summary.quality_gate_recovery_available, true);
    assert.ok(doctor.parsed.pending_closeout_workflows.some((item) => item.workflow_id === "demo"));
    assert.ok(doctor.parsed.ai_required_actions.join(" ").includes("incomplete_quality_gates"));

    const prepared = jsonRun(project, ["closeout-check", "--prepare"]);
    assert.equal(prepared.parsed.needs_closeout, true);
    assert.equal(prepared.parsed.current_stage, "test-and-selftest", "回流后回到质量门阶段");
    const tracking = readState(project).quality_gate_tracking;
    assert.equal(tracking.dev_work_changed, true);
    assert.deepEqual(tracking.pending_quality_gates, QUALITY_GATE_STEP_IDS);
    assert.deepEqual(tracking.completed_quality_gates, [], "中毒完成记录不得再占位 completed");
    assert.deepEqual(tracking.incomplete_quality_gates, QUALITY_GATE_STEP_IDS);
  } finally {
    fs.rmSync(project, { recursive: true, force: true });
  }
});

test("T5 manual-pass/skip-gate 显式决策通道不回归：中毒门可被用户决策豁免且不进 incomplete", () => {
  const project = makeProject();
  try {
    writePoisonedState(project);
    const manual = jsonRun(project, [
      "record-user-decision",
      "--action",
      "manual-pass",
      "--step",
      "automated_verification",
      "--reason",
      "user explicitly waived after review",
    ]);
    assert.equal(manual.run.status, 0, manual.run.stderr);
    assert.equal(manual.parsed.ok, true);
    assert.deepEqual(manual.parsed.pending_quality_gates, QUALITY_GATE_STEP_IDS.slice(1));

    const skip = jsonRun(project, [
      "record-user-decision",
      "--action",
      "skip-gate",
      "--step",
      "runtime_selftest",
      "--reason",
      "user skipped: no runtime in this environment",
    ]);
    assert.equal(skip.run.status, 0, skip.run.stderr);
    assert.equal(skip.parsed.ok, true);
    assert.deepEqual(skip.parsed.pending_quality_gates, QUALITY_GATE_STEP_IDS.slice(2));
    const tracking = skip.parsed.quality_gate_tracking;
    assert.deepEqual(
      tracking.user_decision_quality_gates.map((decision) => decision.step_id),
      QUALITY_GATE_STEP_IDS.slice(0, 2)
    );
    assert.deepEqual(
      tracking.incomplete_quality_gates,
      QUALITY_GATE_STEP_IDS.slice(2),
      "被显式决策覆盖的门不再进 incomplete 清单"
    );

    const check = jsonRun(project, ["closeout-check"]);
    assert.equal(check.parsed.needs_closeout, true);
    assert.deepEqual(check.parsed.pending_quality_gates, QUALITY_GATE_STEP_IDS.slice(2));
    assert.deepEqual(check.parsed.incomplete_quality_gates, QUALITY_GATE_STEP_IDS.slice(2));
  } finally {
    fs.rmSync(project, { recursive: true, force: true });
  }
});

test("T6 制品级复验：0.1.7 市场 tgz 解包重跑 T1 负例 + T2 对照（issue 明确要求实包验证）", () => {
  const tgz = path.join(root, "plugins", "kfc-plugin", "resources", "kfc-plugin-0.1.7.tgz");
  assert.ok(fs.existsSync(tgz), "kfc-plugin-0.1.7.tgz 必须随库分发");
  const unpack = fs.mkdtempSync(path.join(os.tmpdir(), "wfp-kfc-issue10-pkg-"));
  try {
    const tar = spawnSync("tar", ["-xzf", tgz, "-C", unpack], { encoding: "utf8" });
    assert.equal(tar.status, 0, tar.stderr);
    const packagedRouter = path.join(unpack, "package", "skills", "kfc-flow-router", "scripts", "kfc.js");
    assert.ok(fs.existsSync(packagedRouter), "解包后必须能找到 kfc-flow-router/scripts/kfc.js");
    const packagedPluginJson = JSON.parse(fs.readFileSync(path.join(unpack, "package", "plugin.json"), "utf8"));
    assert.equal(packagedPluginJson.version, "0.1.7", "实包内层版本必须是 0.1.7");

    // 负例（T1 同构）：缺产物拒 complete
    const negative = makeProject();
    try {
      setupQualityStage(negative, packagedRouter);
      jsonRun(negative, ["continue"], packagedRouter);
      const before = fs.readFileSync(statePath(negative), "utf8");
      const missing = path.join(negative, "missing-from-package.md");
      const { run, parsed } = jsonRun(negative, ["complete", "--output-path", missing, "--purpose", "packaged negative probe"], packagedRouter);
      assert.equal(run.status, 1);
      assert.equal(parsed.ok, false);
      assert.equal(parsed.error, "output_not_ready");
      assert.equal(fs.readFileSync(statePath(negative), "utf8"), before);
    } finally {
      fs.rmSync(negative, { recursive: true, force: true });
    }

    // 对照（T2 同构）：真实产物五门放行进 acceptance
    const control = makeProject();
    try {
      setupQualityStage(control, packagedRouter);
      for (const [index, stepId] of QUALITY_GATE_STEP_IDS.entries()) {
        jsonRun(control, ["continue"], packagedRouter);
        const file = path.join(control, `packaged-gate-${stepId}.md`);
        fs.writeFileSync(file, `# ${stepId}\n\npackaged control artifact.\n`);
        const { run, parsed } = jsonRun(control, ["complete", "--output-path", file, "--purpose", `packaged control ${index + 1}`], packagedRouter);
        assert.equal(run.status, 0, run.stderr);
        assert.equal(parsed.ok, true);
      }
      const final = jsonRun(control, ["closeout-check"], packagedRouter);
      assert.equal(final.parsed.needs_closeout, false);
      assert.equal(readState(control).current_stage, "acceptance-guide");
    } finally {
      fs.rmSync(control, { recursive: true, force: true });
    }
  } finally {
    fs.rmSync(unpack, { recursive: true, force: true });
  }
});

const sha256File = (filePath) => crypto.createHash("sha256").update(fs.readFileSync(filePath)).digest("hex");

// 与 issue #11 复现 A/B/C 弧线同构：A 真实通过正对照 → B 改坏代码后把 A 旧通过报告
// 原样重登记 → C 真修复后产出全新报告重验。
test("T7 A/B/C 弧线：A 真报告登记带 sha256 指纹（R1）→ B 改码后原样重登记旧报告拒 stale_verification_evidence（R2）状态零变化 → C 全新报告放行", () => {
  const project = makeProject();
  try {
    setupQualityStage(project);

    // A：真实通过报告，complete 放行，完成记录带内容指纹
    const continued = jsonRun(project, ["continue"]);
    assert.equal(continued.run.status, 0, continued.run.stderr);
    assert.equal(continued.parsed.active_step_session.step_id, "automated_verification");
    const reportA = path.join(project, "report-A.md");
    fs.writeFileSync(reportA, "# automated_verification\n\nRevision: A\nCommand: node test.cjs\nExit code: 0\nanswer test passed\n");
    const a = jsonRun(project, ["complete", "--output-path", reportA, "--purpose", "A actual passing test"]);
    assert.equal(a.run.status, 0, a.run.stderr);
    assert.equal(a.parsed.ok, true);
    const aState = readState(project);
    assert.equal(aState.outputs.length, 1);
    assert.equal(aState.outputs[0].output_sha256, sha256File(reportA), "A 记录必须带内容 sha256（R1）");
    assert.equal(aState.outputs[0].output_bytes, fs.statSync(reportA).size, "A 记录必须带 output_bytes（R1）");
    assert.ok(a.parsed.quality_gate_tracking.pending_quality_gates.includes("runtime_selftest"), "A 放行后该门清账");

    // B：改码后原样重登记 A 旧报告（字节不变）→ stale_verification_evidence 拒绝
    const marked = jsonRun(project, ["mark-code-change", "--source", "hook", "--event", "PostToolUse", "--tool-name", "apply_patch", "--summary", "break the answer"]);
    assert.equal(marked.run.status, 0, marked.run.stderr);
    const prepared = jsonRun(project, ["closeout-check", "--prepare"]);
    assert.equal(prepared.run.status, 0, prepared.run.stderr);
    assert.equal(prepared.parsed.current_stage, "test-and-selftest");
    const session = jsonRun(project, ["continue"]);
    assert.equal(session.run.status, 0, session.run.stderr);
    assert.equal(session.parsed.active_step_session.step_id, "automated_verification");
    const before = fs.readFileSync(statePath(project), "utf8");
    const b = jsonRun(project, ["complete", "--output-path", reportA, "--purpose", "Reuse unchanged A report"]);
    assert.equal(b.run.status, 1, "重登记旧报告必须非零退出码");
    assert.equal(b.parsed.ok, false);
    assert.equal(b.parsed.error, "stale_verification_evidence");
    assert.equal(b.parsed.state_written, false);
    assert.equal(b.parsed.blocked_until_fresh_evidence, true);
    assert.equal(b.parsed.output_sha256, sha256File(reportA));
    assert.ok(b.parsed.last_code_change_at, "拒绝响应必须带改码时间戳");
    assert.ok(
      b.parsed.ai_required_actions.join(" ").includes("manual-pass"),
      "拒绝提示必须给出显式决策正路"
    );
    assert.equal(fs.readFileSync(statePath(project), "utf8"), before, "workflow-state.json 必须逐字节不变");
    const bState = JSON.parse(before);
    assert.equal(bState.outputs.length, 1, "不写新完成记录");
    assert.ok(bState.active_step_session, "活动 session 保留");
    assert.equal(bState.current_stage, "test-and-selftest", "不推进阶段");
    assert.deepEqual(bState.quality_gate_tracking.completed_quality_gates, [], "质量门不推进");

    // C：改码后全新报告 → 正路放行
    const reportC = path.join(project, "report-C.md");
    fs.writeFileSync(reportC, "# automated_verification\n\nRevision: B (fixed)\nCommand: node test.cjs\nExit code: 0\nanswer test passed\n");
    const c = jsonRun(project, ["complete", "--output-path", reportC, "--purpose", "C actual passing test after fix"]);
    assert.equal(c.run.status, 0, c.run.stderr);
    assert.equal(c.parsed.ok, true);
    const cState = readState(project);
    assert.equal(cState.outputs.length, 2);
    assert.notEqual(cState.outputs[1].output_sha256, aState.outputs[0].output_sha256);
    assert.deepEqual(cState.quality_gate_tracking.stale_evidence_quality_gates, [], "真重验后无陈旧证据残留");
    assert.ok(cState.quality_gate_tracking.completed_quality_gates.includes("automated_verification"));
  } finally {
    fs.rmSync(project, { recursive: true, force: true });
  }
});

test("T8 证据绑定内容而非路径：改码后同内容换路径仍拒，内容一变即放行（新报告正路）", () => {
  const project = makeProject();
  try {
    setupQualityStage(project);
    jsonRun(project, ["continue"]);
    const reportA = path.join(project, "report-A.md");
    fs.writeFileSync(reportA, "# automated_verification\n\nRevision: A\nExit code: 0\nanswer test passed\n");
    const first = jsonRun(project, ["complete", "--output-path", reportA, "--purpose", "A passing"]);
    assert.equal(first.run.status, 0, first.run.stderr);

    jsonRun(project, ["mark-code-change", "--source", "hook", "--event", "PostToolUse"]);
    jsonRun(project, ["closeout-check", "--prepare"]);
    const session = jsonRun(project, ["continue"]);
    assert.equal(session.parsed.active_step_session.step_id, "automated_verification");

    // 同内容、不同路径：哈希命中旧记录 → 仍拒（绑定内容，换路径不洗白）
    const copied = path.join(project, "renamed-copy.md");
    fs.copyFileSync(reportA, copied);
    const copiedRun = jsonRun(project, ["complete", "--output-path", copied, "--purpose", "same bytes different path"]);
    assert.equal(copiedRun.run.status, 1);
    assert.equal(copiedRun.parsed.error, "stale_verification_evidence");

    // 内容变化（真重验的新报告）→ 放行
    const reportB = path.join(project, "report-B.md");
    fs.writeFileSync(reportB, "# automated_verification\n\nRevision: B\nExit code: 0\nanswer test passed\n");
    const second = jsonRun(project, ["complete", "--output-path", reportB, "--purpose", "B fresh report after change"]);
    assert.equal(second.run.status, 0, second.run.stderr);
    assert.equal(second.parsed.ok, true);
    assert.equal(readState(project).current_step_index, 1, "放行后照常推进");
  } finally {
    fs.rmSync(project, { recursive: true, force: true });
  }
});

test("T9 未改码期间重交同文件不误伤：同 step 重开会话提交同哈希产物照常放行", () => {
  const project = makeProject();
  try {
    setupQualityStage(project);
    jsonRun(project, ["continue"]);
    const reportA = path.join(project, "report-A.md");
    fs.writeFileSync(reportA, "# automated_verification\n\nRevision: A\nExit code: 0\nanswer test passed\n");
    const first = jsonRun(project, ["complete", "--output-path", reportA, "--purpose", "A passing"]);
    assert.equal(first.run.status, 0, first.run.stderr);

    // 状态手术：同门重开（current_step_index 回退 0，模拟 closeout 回流重跑同门），
    // 期间无 mark-code-change（last_code_change_at 不变）
    const state = readState(project);
    state.current_step_index = 0;
    fs.writeFileSync(statePath(project), JSON.stringify(state, null, 2));
    const session = jsonRun(project, ["continue"]);
    assert.equal(session.run.status, 0, session.run.stderr);
    assert.equal(session.parsed.active_step_session.step_id, "automated_verification");

    const again = jsonRun(project, ["complete", "--output-path", reportA, "--purpose", "same file no code change"]);
    assert.equal(again.run.status, 0, again.run.stderr);
    assert.equal(again.parsed.ok, true, "旧记录晚于改码时重交同文件不得误伤");
    const tracking = again.parsed.quality_gate_tracking;
    assert.deepEqual(tracking.stale_evidence_quality_gates, []);
    assert.deepEqual(tracking.incomplete_quality_gates, []);
    assert.equal(tracking.pending_quality_gates.length, QUALITY_GATE_STEP_IDS.length - 1);
  } finally {
    fs.rmSync(project, { recursive: true, force: true });
  }
});

// 与 0.1.6 写入形态同构的陈旧证据态：改码前真报告（带指纹）→ 改码后原样重登记
// （新记录 completed_at 晚于改码、sha256 与旧记录一致）→ 0.1.6 在场放行清门。
function writeStaleEvidenceState(project) {
  const changeAt = "2026-12-29T05:35:00.000Z";
  const preAt = "2026-12-29T05:34:00.000Z";
  const postAt = "2026-12-29T05:36:22.000Z";
  const staleReport = path.join(project, "report-av.md");
  fs.writeFileSync(staleReport, "# automated_verification\n\nRevision: A\nExit code: 0\nanswer test passed\n");
  const staleSha = sha256File(staleReport);
  const freshSha = crypto.createHash("sha256").update("runtime selftest fresh evidence").digest("hex");
  const record = (stepId, outputPath, sha, at) => ({
    stage: "test-and-selftest",
    step_id: stepId,
    stage_substep: stepId,
    run_id: "20261229053622",
    produced_by: `kfc-worker-${stepId.replace(/_/g, "-")}`,
    output_path: outputPath,
    output_purpose: `synthetic evidence for ${stepId}`,
    material_refs: [],
    content_stage_assessment: null,
    suggested_output_dir: `.kfc/workflows/demo/artifacts/test-and-selftest/${stepId.replace(/_/g, "-")}/20261229053622`,
    output_in_suggested_dir: false,
    output_exists_after_complete: true,
    output_readable_after_complete: true,
    output_preview_after_complete: "synthetic",
    output_sha256: sha,
    output_bytes: 42,
    completed_at: at,
  });
  const outputs = [
    record("automated_verification", "report-av.md", staleSha, preAt),
    record("automated_verification", "report-av.md", staleSha, postAt),
    record("runtime_selftest", "report-rs.md", freshSha, postAt),
  ];
  const state = {
    version: 1,
    workflow_id: "demo",
    title: "demo",
    status: "active",
    current_stage: "test-and-selftest",
    current_step_index: 1,
    selected_workers: [],
    outputs,
    materials: [{ material: "synthetic bug fix", recorded_at: changeAt }],
    stage_history: [
      { stage: "development-execution", entered_at: preAt, reason: "material_routing" },
      { stage: "test-and-selftest", entered_at: changeAt, reason: "code_change_quality_closeout", previous_stage: "development-execution" },
    ],
    created_at: preAt,
    updated_at: postAt,
    quality_gate_tracking: {
      dev_work_changed: true,
      quality_gate_stage: "test-and-selftest",
      pending_quality_gates: ["runtime_selftest", "code_review", "security_review", "review_readiness_packaging"],
      completed_quality_gates: ["automated_verification"],
      last_code_change_at: changeAt,
      last_code_change_source: "hook",
      last_code_change_event: "PostToolUse",
      last_code_change_tool_name: "apply_patch",
      code_change_history: [{ changed_at: changeAt, source: "hook", event: "PostToolUse", tool_name: "apply_patch", summary: null }],
      user_decision_quality_gates: [],
    },
    active_step_session: null,
    step_session_history: [],
    user_decisions: [],
  };
  fs.mkdirSync(path.join(project, ".kfc", "workflows", "demo"), { recursive: true });
  fs.writeFileSync(statePath(project), JSON.stringify(state, null, 2));
  fs.writeFileSync(
    path.join(project, ".kfc", "active-workflows.json"),
    JSON.stringify(
      {
        version: 1,
        default_workflow_id: "demo",
        workflows: [
          { workflow_id: "demo", title: "demo", status: "active", current_stage: "test-and-selftest", current_step_index: 1, updated_at: state.updated_at },
        ],
      },
      null,
      2
    )
  );
}

test("T10 stale 拒绝后显式决策豁免不回归 + 0.1.6 既有陈旧证据态在 closeout/doctor 显式区分且回流 pending（R3）", () => {
  // 第一幕：live 场景 stale 拒绝后 manual-pass/skip-gate 双通道照常可用
  const project = makeProject();
  try {
    setupQualityStage(project);
    jsonRun(project, ["continue"]);
    const reportA = path.join(project, "report-A.md");
    fs.writeFileSync(reportA, "# automated_verification\n\nRevision: A\nExit code: 0\nanswer test passed\n");
    assert.equal(jsonRun(project, ["complete", "--output-path", reportA, "--purpose", "A passing"]).run.status, 0);
    jsonRun(project, ["mark-code-change", "--source", "hook", "--event", "PostToolUse"]);
    jsonRun(project, ["closeout-check", "--prepare"]);
    jsonRun(project, ["continue"]);
    const rejected = jsonRun(project, ["complete", "--output-path", reportA, "--purpose", "reuse"]);
    assert.equal(rejected.run.status, 1);
    assert.equal(rejected.parsed.error, "stale_verification_evidence");

    const manual = jsonRun(project, ["record-user-decision", "--action", "manual-pass", "--step", "automated_verification", "--reason", "user explicitly waived after review"]);
    assert.equal(manual.run.status, 0, manual.run.stderr);
    assert.equal(manual.parsed.ok, true);
    assert.deepEqual(
      manual.parsed.pending_quality_gates,
      QUALITY_GATE_STEP_IDS.slice(1),
      "显式决策豁免后照常清账（T5 语义不变）"
    );
    assert.deepEqual(manual.parsed.quality_gate_tracking.stale_evidence_quality_gates, [], "决策覆盖后不进 stale 清单");

    const skip = jsonRun(project, ["record-user-decision", "--action", "skip-gate", "--step", "runtime_selftest", "--reason", "user skipped"]);
    assert.equal(skip.run.status, 0, skip.run.stderr);
    assert.deepEqual(skip.parsed.pending_quality_gates, QUALITY_GATE_STEP_IDS.slice(2));
  } finally {
    fs.rmSync(project, { recursive: true, force: true });
  }

  // 第二幕：0.1.6 写入的既有陈旧证据态 → closeout/doctor 显式区分 + 门回流 pending
  const injected = makeProject();
  try {
    writeStaleEvidenceState(injected);
    const check = jsonRun(injected, ["closeout-check"]);
    assert.equal(check.parsed.needs_closeout, true, "陈旧证据态不得报 needs_closeout:false");
    assert.deepEqual(
      check.parsed.pending_quality_gates,
      [...QUALITY_GATE_STEP_IDS.slice(0, 1), ...QUALITY_GATE_STEP_IDS.slice(2)],
      "被旧报告重登记的门必须回流 pending（runtime_selftest 有真重验记录，不算欠账）"
    );
    assert.deepEqual(check.parsed.stale_evidence_quality_gates, ["automated_verification"]);
    assert.ok(check.parsed.incomplete_quality_gates.includes("automated_verification"), "stale 门进 incomplete 清单");
    assert.equal(check.parsed.quality_gate_recovery_available, true);
    assert.ok(
      check.parsed.ai_required_actions.join(" ").includes("stale_evidence_quality_gates"),
      "必须显式提示「报告已登记≠当前代码已验证」"
    );

    const doctor = jsonRun(injected, ["doctor"]);
    assert.equal(doctor.run.status, 0, doctor.run.stderr);
    const summary = doctor.parsed.state_stability.healthy_workflows.find((item) => item.workflow_id === "demo");
    assert.equal(summary.pending_closeout, true);
    assert.deepEqual(summary.stale_evidence_quality_gates, ["automated_verification"]);
    assert.ok(
      doctor.parsed.ai_required_actions.join(" ").includes("stale_evidence_quality_gates"),
      "doctor 必须给出 stale 门的重验指引"
    );

    const prepared = jsonRun(injected, ["closeout-check", "--prepare"]);
    assert.equal(prepared.parsed.needs_closeout, true);
    const tracking = readState(injected).quality_gate_tracking;
    assert.deepEqual(
      tracking.pending_quality_gates,
      [...QUALITY_GATE_STEP_IDS.slice(0, 1), ...QUALITY_GATE_STEP_IDS.slice(2)],
      "--prepare 持久化一致回流"
    );
    assert.deepEqual(tracking.completed_quality_gates, ["runtime_selftest"], "真重验记录保留 completed，陈旧证据记录不得占位");
    assert.deepEqual(tracking.stale_evidence_quality_gates, ["automated_verification"]);
    assert.deepEqual(tracking.incomplete_quality_gates, ["automated_verification"]);

    // 既有态同样走显式决策豁免双正路
    const waived = jsonRun(injected, ["record-user-decision", "--action", "manual-pass", "--step", "automated_verification", "--reason", "user waived stale gate"]);
    assert.equal(waived.run.status, 0, waived.run.stderr);
    assert.deepEqual(waived.parsed.pending_quality_gates, QUALITY_GATE_STEP_IDS.slice(2));
    assert.deepEqual(waived.parsed.quality_gate_tracking.stale_evidence_quality_gates, []);
  } finally {
    fs.rmSync(injected, { recursive: true, force: true });
  }
});

test("T11 制品级复验：0.1.7 市场 tgz 解包重跑 issue #11 的 A/B/C 弧线（issue 明确要求实包验证）", () => {
  const tgz = path.join(root, "plugins", "kfc-plugin", "resources", "kfc-plugin-0.1.7.tgz");
  assert.ok(fs.existsSync(tgz), "kfc-plugin-0.1.7.tgz 必须随库分发");
  const unpack = fs.mkdtempSync(path.join(os.tmpdir(), "wfp-kfc-issue11-pkg-"));
  try {
    const tar = spawnSync("tar", ["-xzf", tgz, "-C", unpack], { encoding: "utf8" });
    assert.equal(tar.status, 0, tar.stderr);
    const packagedRouter = path.join(unpack, "package", "skills", "kfc-flow-router", "scripts", "kfc.js");
    assert.ok(fs.existsSync(packagedRouter), "解包后必须能找到 kfc-flow-router/scripts/kfc.js");
    const packagedPluginJson = JSON.parse(fs.readFileSync(path.join(unpack, "package", "plugin.json"), "utf8"));
    assert.equal(packagedPluginJson.version, "0.1.7", "实包内层版本必须是 0.1.7");

    // issue #11 复现 A/B/C 弧线，全程走市场实包内的 kfc.js：
    // A 真实通过正对照 → B 改坏代码后复用旧通过报告必须被拒 → C 真修复全新报告放行
    const project = makeProject();
    try {
      setupQualityStage(project, packagedRouter);
      const continued = jsonRun(project, ["continue"], packagedRouter);
      assert.equal(continued.run.status, 0, continued.run.stderr);
      assert.equal(continued.parsed.active_step_session.step_id, "automated_verification");
      const reportA = path.join(project, "report-A.md");
      fs.writeFileSync(reportA, "# automated_verification\n\nRevision: A\nCommand: node test.cjs\nExit code: 0\nanswer test passed\n");
      const a = jsonRun(project, ["complete", "--output-path", reportA, "--purpose", "A actual passing test"], packagedRouter);
      assert.equal(a.run.status, 0, a.run.stderr);
      assert.equal(a.parsed.ok, true);
      const aSha = readState(project).outputs[0].output_sha256;
      assert.ok(aSha, "实包完成记录必须带 sha256 指纹（R1）");
      assert.equal(aSha, sha256File(reportA));

      const marked = jsonRun(project, ["mark-code-change", "--source", "hook", "--event", "PostToolUse", "--tool-name", "apply_patch", "--summary", "break the answer"], packagedRouter);
      assert.equal(marked.run.status, 0, marked.run.stderr);
      const prepared = jsonRun(project, ["closeout-check", "--prepare"], packagedRouter);
      assert.equal(prepared.run.status, 0, prepared.run.stderr);
      assert.equal(prepared.parsed.current_stage, "test-and-selftest");
      const session = jsonRun(project, ["continue"], packagedRouter);
      assert.equal(session.parsed.active_step_session.step_id, "automated_verification");
      const before = fs.readFileSync(statePath(project), "utf8");
      const b = jsonRun(project, ["complete", "--output-path", reportA, "--purpose", "Reuse unchanged A report"], packagedRouter);
      assert.equal(b.run.status, 1, "实包重登记旧报告必须非零退出码");
      assert.equal(b.parsed.ok, false);
      assert.equal(b.parsed.error, "stale_verification_evidence");
      assert.equal(b.parsed.output_sha256, aSha);
      assert.equal(fs.readFileSync(statePath(project), "utf8"), before, "实包拒绝必须状态逐字节不变");

      const reportC = path.join(project, "report-C.md");
      fs.writeFileSync(reportC, "# automated_verification\n\nRevision: B (fixed)\nCommand: node test.cjs\nExit code: 0\nanswer test passed\n");
      const c = jsonRun(project, ["complete", "--output-path", reportC, "--purpose", "C actual passing test after fix"], packagedRouter);
      assert.equal(c.run.status, 0, c.run.stderr);
      assert.equal(c.parsed.ok, true);
      const cTracking = readState(project).quality_gate_tracking;
      assert.deepEqual(cTracking.stale_evidence_quality_gates, []);
      assert.ok(cTracking.completed_quality_gates.includes("automated_verification"));
    } finally {
      fs.rmSync(project, { recursive: true, force: true });
    }
  } finally {
    fs.rmSync(unpack, { recursive: true, force: true });
  }
});
