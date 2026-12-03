// test/wfp-mcp.test.mjs — Zero-dependency, strictly read-only MCP stdio server E2E tests
import { test } from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawn, spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import {
  buildReport,
  doctorMarket,
  listPlugins,
  loadCatalog,
  searchPlugins,
} from "../scripts/market.mjs";
import { verifyAllDetailed } from "../scripts/verify-artifacts.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const mcpPath = path.join(root, "mcp", "server.mjs");
const pkg = JSON.parse(fs.readFileSync(path.join(root, "package.json"), "utf8"));

function createNdjsonClient(args = [], env = process.env) {
  const child = spawn(process.execPath, [mcpPath, ...args], {
    env,
    stdio: ["pipe", "pipe", "pipe"],
  });
  let stdoutBuf = "";
  let stderrBuf = "";
  const queue = [];
  const waiters = [];

  child.stdout.on("data", (chunk) => {
    stdoutBuf += chunk.toString("utf8");
    let nl;
    while ((nl = stdoutBuf.indexOf("\n")) !== -1) {
      const line = stdoutBuf.slice(0, nl).trim();
      stdoutBuf = stdoutBuf.slice(nl + 1);
      if (!line) continue;
      const msg = JSON.parse(line);
      if (waiters.length > 0) {
        waiters.shift()(msg);
      } else {
        queue.push(msg);
      }
    }
  });

  child.stderr.on("data", (chunk) => {
    stderrBuf += chunk.toString("utf8");
  });

  const exitPromise = new Promise((resolve) => {
    child.on("close", (code, signal) => resolve({ code, signal, stderr: stderrBuf }));
  });

  const nextMessage = (timeoutMs = 5000) => {
    if (queue.length > 0) return Promise.resolve(queue.shift());
    return new Promise((resolve, reject) => {
      const timer = setTimeout(
        () => reject(new Error(`timed out waiting for MCP response; stderr=${stderrBuf}`)),
        timeoutMs,
      );
      waiters.push((msg) => {
        clearTimeout(timer);
        resolve(msg);
      });
    });
  };

  const sendRaw = (raw) => {
    child.stdin.write(raw);
  };

  const send = (obj) => {
    child.stdin.write(`${JSON.stringify(obj)}\n`);
  };

  const request = async (obj) => {
    send(obj);
    return nextMessage();
  };

  const close = async () => {
    child.stdin.end();
    return exitPromise;
  };

  return { child, send, sendRaw, request, nextMessage, close };
}

function encodeContentLength(objOrString) {
  const body = typeof objOrString === "string" ? objOrString : JSON.stringify(objOrString);
  const bytes = Buffer.byteLength(body, "utf8");
  return Buffer.from(`Content-Length: ${bytes}\r\n\r\n${body}`, "utf8");
}

function parseContentLengthMessages(rawBuffer) {
  const messages = [];
  let buf = rawBuffer;
  while (buf.length > 0) {
    const sep = buf.indexOf("\r\n\r\n");
    assert.notEqual(sep, -1, `missing header separator in: ${buf.toString("utf8")}`);
    const header = buf.subarray(0, sep).toString("ascii");
    const match = header.match(/^Content-Length:\s*(\d+)$/i);
    assert.ok(match, `invalid header: ${header}`);
    const length = Number(match[1]);
    const bodyStart = sep + 4;
    const bodyBuf = buf.subarray(bodyStart, bodyStart + length);
    assert.equal(bodyBuf.length, length, "Content-Length byte length must match payload");
    messages.push(JSON.parse(bodyBuf.toString("utf8")));
    buf = buf.subarray(bodyStart + length);
  }
  return messages;
}

function parseToolPayload(rpcResponse) {
  assert.equal(rpcResponse.jsonrpc, "2.0");
  assert.ok(rpcResponse.result, `expected result, got: ${JSON.stringify(rpcResponse)}`);
  assert.ok(Array.isArray(rpcResponse.result.content));
  assert.equal(rpcResponse.result.content[0].type, "text");
  return {
    isError: Boolean(rpcResponse.result.isError),
    data: JSON.parse(rpcResponse.result.content[0].text),
  };
}

function snapshotTree(baseDir, relTargets) {
  const snapshot = {};
  const walk = (absPath, relPath) => {
    if (!fs.existsSync(absPath)) return;
    const st = fs.statSync(absPath);
    if (st.isDirectory()) {
      for (const ent of fs.readdirSync(absPath).sort()) {
        walk(path.join(absPath, ent), relPath ? `${relPath}/${ent}` : ent);
      }
    } else if (st.isFile()) {
      snapshot[relPath] = crypto.createHash("sha256").update(fs.readFileSync(absPath)).digest("hex");
    }
  };
  for (const rel of relTargets) {
    walk(path.join(baseDir, rel), rel);
  }
  return snapshot;
}

function createTempMarketCopy(prefix = "wfp-mcp-test-") {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  for (const rel of [".claude-plugin", ".agents", "stats", "plugins"]) {
    fs.cpSync(path.join(root, rel), path.join(tmp, rel), { recursive: true });
  }
  fs.copyFileSync(path.join(root, "provenance.json"), path.join(tmp, "provenance.json"));
  return tmp;
}

test("MCP stdio handshake: initialize, silent notifications/initialized, ping, tools/list (6 read-only tools), EOF exit 0", async () => {
  const client = createNdjsonClient();
  try {
    const init = await client.request({
      jsonrpc: "2.0",
      id: 1,
      method: "initialize",
      params: {
        protocolVersion: "2025-03-26",
        capabilities: {},
        clientInfo: { name: "wfp-test-client", version: "1.0.0" },
      },
    });
    assert.equal(init.id, 1);
    assert.equal(init.result.protocolVersion, "2025-03-26");
    assert.deepEqual(init.result.capabilities, { tools: {} });
    assert.deepEqual(init.result.serverInfo, { name: "workflow-party", version: pkg.version });

    // notifications/initialized must be completely silent
    client.send({ jsonrpc: "2.0", method: "notifications/initialized" });

    // Immediate ping proves notification produced no output frame
    const pong = await client.request({ jsonrpc: "2.0", id: 2, method: "ping" });
    assert.equal(pong.id, 2);
    assert.deepEqual(pong.result, {});

    const listed = await client.request({ jsonrpc: "2.0", id: 3, method: "tools/list" });
    assert.equal(listed.id, 3);
    const tools = listed.result.tools;
    assert.equal(tools.length, 6);
    assert.deepEqual(
      tools.map((t) => t.name),
      [
        "wfp_market_list",
        "wfp_market_search",
        "wfp_market_inspect",
        "wfp_market_doctor",
        "wfp_market_verify",
        "wfp_market_report",
      ],
    );
    for (const tool of tools) {
      assert.equal(typeof tool.description, "string");
      assert.ok(tool.description.length > 10);
      assert.equal(tool.inputSchema.type, "object");
      assert.equal(tool.inputSchema.additionalProperties, false);
      assert.equal(tool.annotations?.readOnlyHint, true);
      assert.equal(tool.annotations?.destructiveHint, false);
    }
    const byName = Object.fromEntries(tools.map((t) => [t.name, t]));
    assert.deepEqual(byName.wfp_market_search.inputSchema.required, ["query"]);
    assert.deepEqual(byName.wfp_market_inspect.inputSchema.required, ["name"]);
  } finally {
    const exit = await client.close();
    assert.equal(exit.code, 0, `expected exit 0 on EOF, got ${exit.code}, stderr=${exit.stderr}`);
    assert.equal(exit.stderr, "");
  }
});

test("MCP wfp_market_list & wfp_market_search match market.mjs single source of truth with filters and limits", async () => {
  const catalog = loadCatalog(root);
  const expectedList = listPlugins(catalog);
  const expectedSearch = searchPlugins(catalog, "workflow");

  const client = createNdjsonClient();
  try {
    // 1. Default list parity
    const all = parseToolPayload(
      await client.request({
        jsonrpc: "2.0",
        id: 10,
        method: "tools/call",
        params: { name: "wfp_market_list", arguments: {} },
      }),
    );
    assert.equal(all.isError, false);
    assert.equal(all.data.ok, true);
    assert.equal(all.data.count, expectedList.length);
    assert.equal(all.data.total, expectedList.length);
    assert.equal(all.data.truncated, false);
    assert.deepEqual(
      all.data.plugins.map((p) => `${p.name}@${p.version}`),
      expectedList.map((p) => `${p.name}@${p.version}`),
    );

    // 2. Category normalization + bundled filter + limit truncation
    const bundledOnly = parseToolPayload(
      await client.request({
        jsonrpc: "2.0",
        id: 11,
        method: "tools/call",
        params: {
          name: "wfp_market_list",
          arguments: { category: "Developer Tools", bundled: true },
        },
      }),
    );
    assert.equal(bundledOnly.isError, false);
    assert.equal(bundledOnly.data.count, 1);
    assert.equal(bundledOnly.data.plugins[0].name, "afk");
    assert.equal(bundledOnly.data.plugins[0].bundled, true);

    const standaloneLimited = parseToolPayload(
      await client.request({
        jsonrpc: "2.0",
        id: 12,
        method: "tools/call",
        params: {
          name: "wfp_market_list",
          arguments: { bundled: false, sort: "name", limit: 1 },
        },
      }),
    );
    assert.equal(standaloneLimited.isError, false);
    assert.equal(standaloneLimited.data.total, 2);
    assert.equal(standaloneLimited.data.count, 1);
    assert.equal(standaloneLimited.data.truncated, true);
    assert.equal(standaloneLimited.data.plugins[0].name, "kaleidosphere");

    // 3. Search parity with market.mjs scoring & ranking
    const searched = parseToolPayload(
      await client.request({
        jsonrpc: "2.0",
        id: 13,
        method: "tools/call",
        params: { name: "wfp_market_search", arguments: { query: "workflow" } },
      }),
    );
    assert.equal(searched.isError, false);
    assert.equal(searched.data.totalMatched, expectedSearch.length);
    assert.deepEqual(
      searched.data.plugins.map((p) => ({ name: p.name, score: p.score, fields: p.fields })),
      expectedSearch.map((p) => ({ name: p.name, score: p.score, fields: p.fields })),
    );

    // 4. Search with tag & limit filters
    const searchedBundled = parseToolPayload(
      await client.request({
        jsonrpc: "2.0",
        id: 14,
        method: "tools/call",
        params: {
          name: "wfp_market_search",
          arguments: { query: "workflow", category: "Developer Tools", tag: "bundled", limit: 1 },
        },
      }),
    );
    assert.equal(searchedBundled.isError, false);
    assert.equal(searchedBundled.data.count, 1);
    assert.equal(searchedBundled.data.plugins[0].name, "afk");
  } finally {
    const exit = await client.close();
    assert.equal(exit.code, 0);
    assert.equal(exit.stderr, "");
  }
});

test("MCP wfp_market_inspect returns full metadata, install guidance, and provenance for standalone & bundled plugins", async () => {
  const client = createNdjsonClient();
  try {
    const ks = parseToolPayload(
      await client.request({
        jsonrpc: "2.0",
        id: 20,
        method: "tools/call",
        params: { name: "wfp_market_inspect", arguments: { name: "kaleidosphere" } },
      }),
    );
    assert.equal(ks.isError, false);
    assert.equal(ks.data.plugin.name, "kaleidosphere");
    assert.equal(ks.data.plugin.bundled, false);
    assert.equal(ks.data.plugin.type, "standalone");
    assert.equal(ks.data.install.mode, "standalone");
    assert.match(ks.data.install.artifact, /kaleidosphere-.*\.tgz$/);
    assert.equal(ks.data.sourceManifest?.name, "kaleidosphere");
    assert.equal(ks.data.agentsEntry?.name, "kaleidosphere");
    assert.equal(ks.data.provenance.verified, true);
    assert.deepEqual(ks.data.provenance.issues, []);

    const afk = parseToolPayload(
      await client.request({
        jsonrpc: "2.0",
        id: 21,
        method: "tools/call",
        params: { name: "wfp_market_inspect", arguments: { name: "afk" } },
      }),
    );
    assert.equal(afk.isError, false);
    assert.equal(afk.data.plugin.name, "afk");
    assert.equal(afk.data.plugin.bundled, true);
    assert.equal(afk.data.plugin.type, "bundled");
    assert.equal(afk.data.install.mode, "bundled");
    assert.match(afk.data.install.bundledIn, /^kaleidosphere@/);
    assert.equal(afk.data.provenance.record?.form, "bundled");
    assert.equal(afk.data.provenance.verified, true);

    const missing = parseToolPayload(
      await client.request({
        jsonrpc: "2.0",
        id: 22,
        method: "tools/call",
        params: { name: "wfp_market_inspect", arguments: { name: "nonexistent-plugin" } },
      }),
    );
    assert.equal(missing.isError, true);
    assert.equal(missing.data.ok, false);
    assert.match(missing.data.error, /plugin not found: nonexistent-plugin/);
  } finally {
    const exit = await client.close();
    assert.equal(exit.code, 0);
    assert.equal(exit.stderr, "");
  }
});

test("MCP wfp_market_doctor, wfp_market_verify, and wfp_market_report match CLI truth sources on clean and poisoned roots", async () => {
  const expectedDoctor = doctorMarket(root);
  const expectedVerify = verifyAllDetailed(root);
  const expectedReport = buildReport(loadCatalog(root), root, { topN: 5 });

  const poisonedRoot = createTempMarketCopy("wfp-mcp-poison-");
  const client = createNdjsonClient();
  try {
    // 1. Clean repo root parity
    const docRes = parseToolPayload(
      await client.request({
        jsonrpc: "2.0",
        id: 30,
        method: "tools/call",
        params: { name: "wfp_market_doctor", arguments: {} },
      }),
    );
    assert.equal(docRes.isError, false);
    assert.equal(docRes.data.healthy, expectedDoctor.ok);
    assert.deepEqual(docRes.data.summary, expectedDoctor.summary);
    assert.deepEqual(docRes.data.checks, expectedDoctor.checks);
    assert.equal(docRes.data.summary.checks, 5);
    assert.equal(docRes.data.summary.red, 0);

    const verifyRes = parseToolPayload(
      await client.request({
        jsonrpc: "2.0",
        id: 31,
        method: "tools/call",
        params: { name: "wfp_market_verify", arguments: {} },
      }),
    );
    assert.equal(verifyRes.isError, false);
    assert.equal(verifyRes.data.verified, expectedVerify.issues.length === 0);
    assert.deepEqual(verifyRes.data.issues, expectedVerify.issues);
    assert.deepEqual(verifyRes.data.skipped, expectedVerify.skipped);

    const reportRes = parseToolPayload(
      await client.request({
        jsonrpc: "2.0",
        id: 32,
        method: "tools/call",
        params: { name: "wfp_market_report", arguments: {} },
      }),
    );
    assert.equal(reportRes.isError, false);
    assert.equal(reportRes.data.total, expectedReport.total);
    assert.deepEqual(reportRes.data.zeroDownload, expectedReport.zeroDownload);
    assert.deepEqual(reportRes.data.leaderboard, expectedReport.leaderboard);
    assert.deepEqual(reportRes.data.heat, expectedReport.heat);
    assert.deepEqual(reportRes.data.ledgers, expectedReport.ledgers);

    // 2. Poisoned temp root: dead download key + broken JSONL row + tampered provenance sha256
    const statsPath = path.join(poisonedRoot, "stats", "downloads.json");
    const stats = JSON.parse(fs.readFileSync(statsPath, "utf8"));
    stats.counts["ghost-plugin@9.9.9"] = 42;
    fs.writeFileSync(statsPath, JSON.stringify(stats, null, 2) + "\n");
    fs.writeFileSync(path.join(poisonedRoot, "stats", "queries.jsonl"), '{"q":"workflow","at":"2026-12-01T00:00:00Z"}\n{broken\n');

    const provPath = path.join(poisonedRoot, "provenance.json");
    const prov = JSON.parse(fs.readFileSync(provPath, "utf8"));
    prov.artifacts[0].sha256 = "sha256:" + "0".repeat(64);
    fs.writeFileSync(provPath, JSON.stringify(prov, null, 2) + "\n");

    const poisonedDoctor = parseToolPayload(
      await client.request({
        jsonrpc: "2.0",
        id: 33,
        method: "tools/call",
        params: { name: "wfp_market_doctor", arguments: { root: poisonedRoot } },
      }),
    );
    assert.equal(poisonedDoctor.isError, false);
    assert.equal(poisonedDoctor.data.healthy, false);
    assert.ok(poisonedDoctor.data.summary.red >= 2, "must flag dead-key and bad-row");

    const poisonedVerify = parseToolPayload(
      await client.request({
        jsonrpc: "2.0",
        id: 34,
        method: "tools/call",
        params: { name: "wfp_market_verify", arguments: { root: poisonedRoot } },
      }),
    );
    assert.equal(poisonedVerify.isError, false);
    assert.equal(poisonedVerify.data.verified, false);
    assert.ok(poisonedVerify.data.issueCount >= 1, "must catch tampered provenance digest");

    const poisonedReport = parseToolPayload(
      await client.request({
        jsonrpc: "2.0",
        id: 35,
        method: "tools/call",
        params: { name: "wfp_market_report", arguments: { root: poisonedRoot, topN: 2 } },
      }),
    );
    assert.equal(poisonedReport.isError, false);
    assert.equal(poisonedReport.data.heat.length, 1);
    assert.equal(poisonedReport.data.heat[0].query, "workflow");
  } finally {
    const exit = await client.close();
    assert.equal(exit.code, 0);
    assert.equal(exit.stderr, "");
    fs.rmSync(poisonedRoot, { recursive: true, force: true });
  }
});

test("MCP Content-Length framing handles multi-byte UTF-8 (CJK + emoji) split across arbitrary byte chunks", async () => {
  const child = spawn(process.execPath, [mcpPath], {
    stdio: ["pipe", "pipe", "pipe"],
  });
  const outChunks = [];
  let stderr = "";
  child.stdout.on("data", (chunk) => outChunks.push(chunk));
  child.stderr.on("data", (chunk) => {
    stderr += chunk.toString("utf8");
  });

  const cjkEmojiQuery = "工作流 🔍 workflow 🚀";
  const payload = Buffer.concat([
    encodeContentLength({
      jsonrpc: "2.0",
      id: 1,
      method: "initialize",
      params: { protocolVersion: "2024-11-05" },
    }),
    encodeContentLength({ jsonrpc: "2.0", method: "notifications/initialized" }),
    encodeContentLength({
      jsonrpc: "2.0",
      id: 2,
      method: "tools/call",
      params: { name: "wfp_market_search", arguments: { query: cjkEmojiQuery } },
    }),
    encodeContentLength({
      jsonrpc: "2.0",
      id: 3,
      method: "tools/call",
      params: { name: "wfp_market_inspect", arguments: { name: "插件不存在-🧪" } },
    }),
  ]);

  // Write in 5-byte chunks to split right through Content-Length headers and 3/4-byte UTF-8 codepoints
  for (let offset = 0; offset < payload.length; offset += 5) {
    child.stdin.write(payload.subarray(offset, offset + 5));
  }
  child.stdin.end();

  const code = await new Promise((resolve) => child.on("close", resolve));
  assert.equal(code, 0, `expected exit 0, got ${code}, stderr=${stderr}`);
  assert.equal(stderr, "");

  const responses = parseContentLengthMessages(Buffer.concat(outChunks));
  assert.equal(responses.length, 3, "notification emits no frame; 3 requests emit 3 framed responses");
  assert.equal(responses[0].id, 1);
  assert.equal(responses[0].result.serverInfo.name, "workflow-party");

  const searchRes = parseToolPayload(responses[1]);
  assert.equal(searchRes.isError, false);
  assert.equal(searchRes.data.query, cjkEmojiQuery, "CJK + emoji query must round-trip intact");
  assert.equal(searchRes.data.count, 0);

  const inspectRes = parseToolPayload(responses[2]);
  assert.equal(inspectRes.isError, true);
  assert.match(inspectRes.data.error, /plugin not found: 插件不存在-🧪/);
});

test("MCP resilience & strict argument guards: bad JSON (-32700), unknown method (-32601), unknown tool/args/traversal (isError: true)", async () => {
  const client = createNdjsonClient();
  try {
    // Malformed JSON -> -32700
    client.sendRaw("{not valid json\n");
    const parseErr = await client.nextMessage();
    assert.equal(parseErr.error.code, -32700);

    // Invalid Request -> -32600
    const invalidReq = await client.request({ jsonrpc: "1.0", id: 99, method: "ping" });
    assert.equal(invalidReq.id, 99);
    assert.equal(invalidReq.error.code, -32600);

    // Unknown method -> -32601
    const unknownMethod = await client.request({ jsonrpc: "2.0", id: 100, method: "market/unknown" });
    assert.equal(unknownMethod.id, 100);
    assert.equal(unknownMethod.error.code, -32601);

    const badCalls = [
      { name: "wfp_unknown_tool", arguments: {}, pattern: /unknown tool/ },
      { name: "wfp_market_list", arguments: { unknownFlag: true }, pattern: /unknown argument: unknownFlag/ },
      { name: "wfp_market_list", arguments: { limit: 0 }, pattern: /positive integer/ },
      { name: "wfp_market_list", arguments: { limit: 1.5 }, pattern: /positive integer/ },
      { name: "wfp_market_list", arguments: { bundled: "true" }, pattern: /bundled must be a boolean/ },
      { name: "wfp_market_list", arguments: { sort: "stars" }, pattern: /sort must be/ },
      { name: "wfp_market_search", arguments: { query: "   " }, pattern: /query must be a non-empty string/ },
      { name: "wfp_market_search", arguments: { query: "afk", extra: 1 }, pattern: /unknown argument: extra/ },
      { name: "wfp_market_inspect", arguments: {}, pattern: /name must be a non-empty string/ },
      { name: "wfp_market_inspect", arguments: { name: "afk", fuzzy: true }, pattern: /unknown argument: fuzzy/ },
      { name: "wfp_market_doctor", arguments: { fix: true }, pattern: /unknown argument: fix/ },
      { name: "wfp_market_verify", arguments: { root: 123 }, pattern: /root must be a non-empty string/ },
      { name: "wfp_market_verify", arguments: { root: "../outside" }, pattern: /path traversal/ },
      { name: "wfp_market_verify", arguments: { root: "/tmp/definitely-missing-wfp-root-xyz" }, pattern: /does not exist/ },
      { name: "wfp_market_report", arguments: { topN: 0 }, pattern: /positive integer/ },
      { name: "wfp_market_report", arguments: { exportPath: "/tmp/nope.csv" }, pattern: /unknown argument: exportPath/ },
    ];

    let reqId = 200;
    for (const tc of badCalls) {
      const res = parseToolPayload(
        await client.request({
          jsonrpc: "2.0",
          id: reqId++,
          method: "tools/call",
          params: { name: tc.name, arguments: tc.arguments },
        }),
      );
      assert.equal(res.isError, true, `${tc.name} with ${JSON.stringify(tc.arguments)} must return isError: true`);
      assert.equal(res.data.ok, false);
      assert.match(res.data.error, tc.pattern);
    }

    // Server remains healthy after errors
    const alive = await client.request({ jsonrpc: "2.0", id: 999, method: "ping" });
    assert.equal(alive.id, 999);
    assert.deepEqual(alive.result, {});
  } finally {
    const exit = await client.close();
    assert.equal(exit.code, 0);
    assert.equal(exit.stderr, "");
  }
});

test("MCP strict read-only proof, zero-dependency invariants, and CLI flags (--version / --help / --root)", async () => {
  // 1. Zero npm dependencies + single-source-of-truth imports + executable bin
  assert.equal(pkg.dependencies, undefined, "package.json must stay zero-dependency");
  assert.equal(pkg.bin?.["wfp-mcp"], "./mcp/server.mjs");
  assert.equal(pkg.scripts?.mcp, "node mcp/server.mjs");
  const mode = fs.statSync(mcpPath).mode;
  assert.ok((mode & 0o111) !== 0, "mcp/server.mjs must be executable (chmod +x)");

  const mcpSource = fs.readFileSync(mcpPath, "utf8");
  const imports = [...mcpSource.matchAll(/from\s+["']([^"']+)["']/g)].map((m) => m[1]);
  assert.ok(imports.includes("../scripts/market.mjs"), "must reuse scripts/market.mjs");
  assert.ok(imports.includes("../scripts/verify-artifacts.mjs"), "must reuse scripts/verify-artifacts.mjs");
  for (const mod of imports) {
    assert.ok(
      mod.startsWith("node:") || mod === "../scripts/market.mjs" || mod === "../scripts/verify-artifacts.mjs",
      `unexpected external dependency in mcp/server.mjs: ${mod}`,
    );
  }

  // 2. CLI flags
  const ver = spawnSync(process.execPath, [mcpPath, "--version"], { encoding: "utf8" });
  assert.equal(ver.status, 0);
  assert.equal(ver.stdout.trim(), pkg.version);

  const help = spawnSync(process.execPath, [mcpPath, "--help"], { encoding: "utf8" });
  assert.equal(help.status, 0);
  assert.match(help.stdout, /Usage: wfp-mcp/);

  const badOpt = spawnSync(process.execPath, [mcpPath, "--nope"], { encoding: "utf8" });
  assert.equal(badOpt.status, 1);
  assert.match(badOpt.stderr, /unknown option/);

  // --root CLI override isolates default root cleanly
  const cliRoot = createTempMarketCopy("wfp-mcp-cli-root-");
  const cliStatsPath = path.join(cliRoot, "stats", "downloads.json");
  const cliStats = JSON.parse(fs.readFileSync(cliStatsPath, "utf8"));
  cliStats.counts["kfc-plugin@0.1.1"] = 77;
  fs.writeFileSync(cliStatsPath, JSON.stringify(cliStats, null, 2) + "\n");
  const rootedClient = createNdjsonClient(["--root", cliRoot]);
  try {
    const res = parseToolPayload(
      await rootedClient.request({
        jsonrpc: "2.0",
        id: 1,
        method: "tools/call",
        params: { name: "wfp_market_list", arguments: { limit: 1 } },
      }),
    );
    assert.equal(res.isError, false);
    assert.equal(res.data.plugins[0].name, "kfc-plugin");
    assert.equal(res.data.plugins[0].downloads, 77);
  } finally {
    const rootedExit = await rootedClient.close();
    assert.equal(rootedExit.code, 0);
    assert.equal(rootedExit.stderr, "");
    fs.rmSync(cliRoot, { recursive: true, force: true });
  }

  // 3. Strict read-only zero-side-effects proof across ALL 6 tools
  const watchedTargets = [".claude-plugin", ".agents", "stats", "provenance.json", "site"];
  const before = snapshotTree(root, watchedTargets);

  const client = createNdjsonClient();
  try {
    const calls = [
      { name: "wfp_market_list", arguments: {} },
      { name: "wfp_market_search", arguments: { query: "kaleidosphere workflow" } },
      { name: "wfp_market_inspect", arguments: { name: "kaleidosphere" } },
      { name: "wfp_market_inspect", arguments: { name: "afk" } },
      { name: "wfp_market_doctor", arguments: {} },
      { name: "wfp_market_verify", arguments: {} },
      { name: "wfp_market_report", arguments: {} },
    ];
    let id = 1;
    for (const c of calls) {
      const res = parseToolPayload(
        await client.request({
          jsonrpc: "2.0",
          id: id++,
          method: "tools/call",
          params: c,
        }),
      );
      assert.equal(res.isError, false, `${c.name} must succeed`);
    }
  } finally {
    const exit = await client.close();
    assert.equal(exit.code, 0);
    assert.equal(exit.stderr, "");
  }

  const after = snapshotTree(root, watchedTargets);
  assert.deepEqual(after, before, "MCP tools must be 100% read-only with zero disk mutations or side-effect files");
});
