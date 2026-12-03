#!/usr/bin/env node
// workflow-party zero-dependency, strictly read-only MCP stdio server (JSON-RPC 2.0).
// Single Source of Truth: every discovery, inspection, health check, trust-chain
// verification, and reporting operation delegates directly to scripts/market.mjs
// and scripts/verify-artifacts.mjs without duplicating parsing/scoring logic or
// writing any files under stats/ or manifests.

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import {
  buildReport,
  doctorMarket,
  listPlugins,
  loadCatalog,
  normalizeCategory,
  searchPlugins,
} from "../scripts/market.mjs";
import { verifyAllDetailed } from "../scripts/verify-artifacts.mjs";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
export const REPO_ROOT = path.resolve(__dirname, "..");

const pkg = JSON.parse(fs.readFileSync(path.join(REPO_ROOT, "package.json"), "utf8"));
export const PACKAGE_VERSION = pkg.version;

export const DEFAULT_PROTOCOL_VERSION = "2024-11-05";
const SUPPORTED_PROTOCOL_VERSIONS = new Set([
  "2024-11-05",
  "2025-03-26",
  "2025-06-18",
]);

export const SERVER_INFO = {
  name: "workflow-party",
  version: PACKAGE_VERSION,
};

const READ_ONLY_ANNOTATIONS = {
  readOnlyHint: true,
  destructiveHint: false,
  idempotentHint: true,
  openWorldHint: false,
};

export const TOOLS = [
  {
    name: "wfp_market_list",
    description:
      "List plugins in the workflow-party marketplace with optional category, bundled status, sort order (downloads or name), and limit filters. Strictly read-only.",
    annotations: READ_ONLY_ANNOTATIONS,
    inputSchema: {
      type: "object",
      properties: {
        category: {
          type: "string",
          minLength: 1,
          description: 'Filter plugins by normalized category (e.g. "developer-tools" or "Developer Tools").',
        },
        bundled: {
          type: "boolean",
          description: "Filter by bundled-in-kaleidosphere status (true for bundled entries, false for standalone).",
        },
        sort: {
          type: "string",
          enum: ["downloads", "name"],
          description: 'Sort order: "downloads" (default, descending) or "name" (ascending).',
        },
        limit: {
          type: "integer",
          minimum: 1,
          description: "Maximum number of plugins to return; total and truncated accounting remain reported.",
        },
        root: {
          type: "string",
          minLength: 1,
          description: "Optional marketplace repository root override (defaults to the workflow-party repository root).",
        },
      },
      additionalProperties: false,
    },
  },
  {
    name: "wfp_market_search",
    description:
      "Search marketplace plugins using the multi-term AND relevance scoring model (name > category > description with IDF weighting) from market.mjs. Supports optional category, tag, and limit filters. Strictly read-only (never logs to stats/queries.jsonl).",
    annotations: READ_ONLY_ANNOTATIONS,
    inputSchema: {
      type: "object",
      required: ["query"],
      properties: {
        query: {
          type: "string",
          minLength: 1,
          description: "Whitespace-separated search terms matched with AND semantics.",
        },
        category: {
          type: "string",
          minLength: 1,
          description: "Filter matched plugins by normalized category.",
        },
        tag: {
          type: "string",
          minLength: 1,
          description: 'Filter matched plugins by tag (category, "bundled"/"standalone", or entry tags/keywords).',
        },
        limit: {
          type: "integer",
          minimum: 1,
          description: "Maximum number of matched plugins to return.",
        },
        root: {
          type: "string",
          minLength: 1,
          description: "Optional marketplace repository root override.",
        },
      },
      additionalProperties: false,
    },
  },
  {
    name: "wfp_market_inspect",
    description:
      "Inspect a single marketplace plugin by exact name: full metadata, version, bundled/standalone type, dual-manifest & source plugin.json details, install guidance, and provenance trust-chain status. Strictly read-only.",
    annotations: READ_ONLY_ANNOTATIONS,
    inputSchema: {
      type: "object",
      required: ["name"],
      properties: {
        name: {
          type: "string",
          minLength: 1,
          description: 'Exact plugin name from the marketplace catalog (e.g. "kaleidosphere", "kfc-plugin", "afk").',
        },
        root: {
          type: "string",
          minLength: 1,
          description: "Optional marketplace repository root override.",
        },
      },
      additionalProperties: false,
    },
  },
  {
    name: "wfp_market_doctor",
    description:
      "Run the 5-point read-only marketplace data health check (manifest structure, download key coverage, JSONL row parsability, event sequence/watermark, and counts-vs-events consistency).",
    annotations: READ_ONLY_ANNOTATIONS,
    inputSchema: {
      type: "object",
      properties: {
        root: {
          type: "string",
          minLength: 1,
          description: "Optional marketplace repository root override.",
        },
      },
      additionalProperties: false,
    },
  },
  {
    name: "wfp_market_verify",
    description:
      "Run read-only three-way artifact trust-chain reconciliation (tarball sha256 <-> dual marketplace manifests <-> provenance.json, plus bundled directory tree-hash verification when source repo is present).",
    annotations: READ_ONLY_ANNOTATIONS,
    inputSchema: {
      type: "object",
      properties: {
        root: {
          type: "string",
          minLength: 1,
          description: "Optional marketplace repository root override.",
        },
      },
      additionalProperties: false,
    },
  },
  {
    name: "wfp_market_report",
    description:
      "Build a read-only marketplace analytics report: total downloads, leaderboard with share and version spread, zero-download entries, search query heat, weekly trends, and ledger health.",
    annotations: READ_ONLY_ANNOTATIONS,
    inputSchema: {
      type: "object",
      properties: {
        topN: {
          type: "integer",
          minimum: 1,
          description: "Maximum number of top search queries to include in the heat section (default 5).",
        },
        root: {
          type: "string",
          minLength: 1,
          description: "Optional marketplace repository root override.",
        },
      },
      additionalProperties: false,
    },
  },
];

function assertAllowedKeys(args, allowedKeys) {
  for (const key of Object.keys(args)) {
    if (!allowedKeys.has(key)) {
      throw new Error(`unknown argument: ${key}`);
    }
  }
}

function assertOptionalNonEmptyString(value, fieldName) {
  if (value === undefined) return undefined;
  if (typeof value !== "string" || !value.trim()) {
    throw new Error(`${fieldName} must be a non-empty string`);
  }
  return value.trim();
}

function assertRequiredNonEmptyString(value, fieldName) {
  if (typeof value !== "string" || !value.trim()) {
    throw new Error(`${fieldName} must be a non-empty string`);
  }
  return value.trim();
}

function assertOptionalPositiveInteger(value, fieldName) {
  if (value === undefined) return undefined;
  if (typeof value !== "number" || !Number.isInteger(value) || value < 1) {
    throw new Error(`${fieldName} must be a positive integer`);
  }
  return value;
}

export function resolveToolRoot(rawRoot, fallbackRoot = REPO_ROOT) {
  if (rawRoot === undefined || rawRoot === null) {
    return fallbackRoot;
  }
  if (typeof rawRoot !== "string" || !rawRoot.trim()) {
    throw new Error("root must be a non-empty string");
  }
  const trimmed = rawRoot.trim();
  if (trimmed.includes("\0")) {
    throw new Error("root must not contain NUL bytes");
  }
  const segments = trimmed.split(/[\\/]+/);
  if (segments.includes("..")) {
    throw new Error("root must not contain path traversal segments (..)");
  }
  const resolved = path.resolve(trimmed);
  let stat;
  try {
    stat = fs.statSync(resolved);
  } catch {
    throw new Error(`root directory does not exist: ${resolved}`);
  }
  if (!stat.isDirectory()) {
    throw new Error(`root is not a directory: ${resolved}`);
  }
  return resolved;
}

function formatPluginEntry(entry) {
  const bundled = Boolean(entry["bundled-in-kaleidosphere"]);
  return {
    ...entry,
    bundled,
    type: bundled ? "bundled" : "standalone",
  };
}

function collectEntryTags(entry) {
  const tags = new Set();
  if (entry.category) tags.add(normalizeCategory(entry.category));
  tags.add(entry["bundled-in-kaleidosphere"] ? "bundled" : "standalone");
  if (Array.isArray(entry.tags)) {
    for (const t of entry.tags) {
      if (typeof t === "string" && t.trim()) tags.add(normalizeCategory(t));
    }
  }
  if (Array.isArray(entry.keywords)) {
    for (const kw of entry.keywords) {
      if (typeof kw === "string" && kw.trim()) tags.add(normalizeCategory(kw));
    }
  }
  return tags;
}

function readJsonOptional(filePath) {
  try {
    return JSON.parse(fs.readFileSync(filePath, "utf8"));
  } catch {
    return null;
  }
}

function normalizeVerifyResult(raw) {
  if (Array.isArray(raw)) {
    return { issues: raw, skipped: [] };
  }
  return {
    issues: Array.isArray(raw?.issues) ? raw.issues : [],
    skipped: Array.isArray(raw?.skipped) ? raw.skipped : [],
  };
}

function inspectPlugin(repoRoot, name) {
  const catalog = loadCatalog(repoRoot);
  const entry = catalog.entries.find((e) => e.name === name);
  if (!entry) {
    throw new Error(`plugin not found: ${name}`);
  }

  const plugin = formatPluginEntry(entry);
  const key = `${entry.name}@${entry.version}`;

  const agentsManifest = readJsonOptional(path.join(repoRoot, ".agents", "plugins", "marketplace.json"));
  const agentsEntry = agentsManifest?.plugins?.find((p) => p.name === name) ?? null;

  let sourceManifest = null;
  if (typeof entry.source === "string" && entry.source.startsWith("./")) {
    const sourceRel = entry.source.replace(/^\.\//, "");
    const candidate = path.resolve(repoRoot, sourceRel, "plugin.json");
    if (candidate.startsWith(repoRoot + path.sep)) {
      sourceManifest = readJsonOptional(candidate);
    }
  }

  const provenanceDoc = readJsonOptional(path.join(repoRoot, "provenance.json"));
  const provenanceRecord =
    (provenanceDoc?.artifacts || []).find((a) => `${a.plugin}@${a.version}` === key) ?? null;

  const { issues: allIssues, skipped: allSkipped } = normalizeVerifyResult(verifyAllDetailed(repoRoot));
  const pluginIssues = allIssues.filter((msg) => msg.startsWith(`${key}：`) || msg.startsWith("清单/台账读取失败"));
  const pluginSkipped = allSkipped.filter((msg) => msg.startsWith(`${key}：`));

  const install = plugin.bundled
    ? {
        mode: "bundled",
        bundledIn: provenanceRecord?.bundledIn ?? "kaleidosphere",
        bundledPath: provenanceRecord?.bundledPath ?? null,
        sourceUrl: typeof entry.source === "string" ? entry.source : null,
        hint: `Bundled inside ${provenanceRecord?.bundledIn ?? "kaleidosphere"}; install the host plugin to use ${entry.name}.`,
      }
    : {
        mode: "standalone",
        source: entry.source,
        artifact: provenanceRecord?.artifact ?? null,
        integrity: entry.integrity ?? null,
        verifyCommand: "npm run verify:artifacts",
        hint: provenanceRecord?.artifact
          ? `Verify ${provenanceRecord.artifact} with npm run verify:artifacts before installing.`
          : "Verify release artifact integrity before installing.",
      };

  return {
    plugin,
    agentsEntry,
    sourceManifest,
    install,
    provenance: {
      verified: Boolean(provenanceRecord) && pluginIssues.length === 0,
      record: provenanceRecord,
      issues: pluginIssues,
      skipped: pluginSkipped,
    },
  };
}

export function executeTool(name, rawArgs, defaultRoot = REPO_ROOT) {
  if (rawArgs !== undefined && rawArgs !== null && (typeof rawArgs !== "object" || Array.isArray(rawArgs))) {
    throw new Error("tool arguments must be a JSON object");
  }
  const args = rawArgs || {};

  switch (name) {
    case "wfp_market_list": {
      assertAllowedKeys(args, new Set(["category", "bundled", "sort", "limit", "root"]));
      const category = assertOptionalNonEmptyString(args.category, "category");
      if (args.bundled !== undefined && typeof args.bundled !== "boolean") {
        throw new Error("bundled must be a boolean");
      }
      const sort = args.sort === undefined ? "downloads" : args.sort;
      if (sort !== "downloads" && sort !== "name") {
        throw new Error('sort must be "downloads" or "name"');
      }
      const limit = assertOptionalPositiveInteger(args.limit, "limit");
      const repoRoot = resolveToolRoot(args.root, defaultRoot);

      const catalog = loadCatalog(repoRoot);
      let items = listPlugins(catalog, { category, sort }).map(formatPluginEntry);
      if (args.bundled !== undefined) {
        items = items.filter((p) => p.bundled === args.bundled);
      }
      const total = items.length;
      const plugins = limit !== undefined ? items.slice(0, limit) : items;
      return {
        count: plugins.length,
        total,
        truncated: plugins.length < total,
        plugins,
      };
    }

    case "wfp_market_search": {
      assertAllowedKeys(args, new Set(["query", "category", "tag", "limit", "root"]));
      const query = assertRequiredNonEmptyString(args.query, "query");
      const category = assertOptionalNonEmptyString(args.category, "category");
      const tag = assertOptionalNonEmptyString(args.tag, "tag");
      const limit = assertOptionalPositiveInteger(args.limit, "limit");
      const repoRoot = resolveToolRoot(args.root, defaultRoot);

      const catalog = loadCatalog(repoRoot);
      let matches = searchPlugins(catalog, query).map(formatPluginEntry);
      if (category) {
        const normCat = normalizeCategory(category);
        matches = matches.filter((p) => p.category === normCat);
      }
      if (tag) {
        const normTag = normalizeCategory(tag);
        matches = matches.filter((p) => collectEntryTags(p).has(normTag));
      }
      const totalMatched = matches.length;
      const plugins = limit !== undefined ? matches.slice(0, limit) : matches;
      return {
        query,
        count: plugins.length,
        totalMatched,
        truncated: plugins.length < totalMatched,
        plugins,
      };
    }

    case "wfp_market_inspect": {
      assertAllowedKeys(args, new Set(["name", "root"]));
      const pluginName = assertRequiredNonEmptyString(args.name, "name");
      const repoRoot = resolveToolRoot(args.root, defaultRoot);
      return inspectPlugin(repoRoot, pluginName);
    }

    case "wfp_market_doctor": {
      assertAllowedKeys(args, new Set(["root"]));
      const repoRoot = resolveToolRoot(args.root, defaultRoot);
      const report = doctorMarket(repoRoot);
      return {
        healthy: report.ok,
        summary: report.summary,
        checks: report.checks,
      };
    }

    case "wfp_market_verify": {
      assertAllowedKeys(args, new Set(["root"]));
      const repoRoot = resolveToolRoot(args.root, defaultRoot);
      const { issues, skipped } = normalizeVerifyResult(verifyAllDetailed(repoRoot));
      return {
        verified: issues.length === 0,
        issueCount: issues.length,
        skippedCount: skipped.length,
        issues,
        skipped,
      };
    }

    case "wfp_market_report": {
      assertAllowedKeys(args, new Set(["topN", "root"]));
      const topN = assertOptionalPositiveInteger(args.topN, "topN") ?? 5;
      const repoRoot = resolveToolRoot(args.root, defaultRoot);
      const catalog = loadCatalog(repoRoot);
      return buildReport(catalog, repoRoot, { topN });
    }

    default:
      throw new Error(`unknown tool: ${name}`);
  }
}

export function handleJsonRpcMessage(message, defaultRoot = REPO_ROOT) {
  if (!message || typeof message !== "object" || Array.isArray(message)) {
    return {
      jsonrpc: "2.0",
      id: null,
      error: { code: -32600, message: "Invalid Request" },
    };
  }

  const hasId = Object.prototype.hasOwnProperty.call(message, "id");
  const id = hasId ? message.id : undefined;

  if (message.jsonrpc !== "2.0" || typeof message.method !== "string") {
    if (!hasId) return null;
    return {
      jsonrpc: "2.0",
      id: id ?? null,
      error: { code: -32600, message: "Invalid Request" },
    };
  }

  // Notifications have no id and MUST NOT receive a response (JSON-RPC 2.0 + MCP).
  if (!hasId) {
    return null;
  }

  const method = message.method;
  const params = message.params;

  if (method === "initialize") {
    const requestedVersion =
      params && typeof params === "object" && typeof params.protocolVersion === "string"
        ? params.protocolVersion
        : null;
    const protocolVersion =
      requestedVersion && SUPPORTED_PROTOCOL_VERSIONS.has(requestedVersion)
        ? requestedVersion
        : DEFAULT_PROTOCOL_VERSION;
    return {
      jsonrpc: "2.0",
      id,
      result: {
        protocolVersion,
        capabilities: { tools: {} },
        serverInfo: SERVER_INFO,
      },
    };
  }

  if (method === "ping") {
    return {
      jsonrpc: "2.0",
      id,
      result: {},
    };
  }

  if (method === "tools/list") {
    return {
      jsonrpc: "2.0",
      id,
      result: { tools: TOOLS },
    };
  }

  if (method === "tools/call") {
    if (
      !params ||
      typeof params !== "object" ||
      Array.isArray(params) ||
      typeof params.name !== "string" ||
      !params.name
    ) {
      return {
        jsonrpc: "2.0",
        id,
        result: {
          content: [{ type: "text", text: JSON.stringify({ ok: false, error: "tools/call requires params.name" }, null, 2) }],
          isError: true,
        },
      };
    }
    try {
      const payload = executeTool(params.name, params.arguments, defaultRoot);
      return {
        jsonrpc: "2.0",
        id,
        result: {
          content: [{ type: "text", text: JSON.stringify({ ok: true, ...payload }, null, 2) }],
          isError: false,
        },
      };
    } catch (error) {
      return {
        jsonrpc: "2.0",
        id,
        result: {
          content: [
            {
              type: "text",
              text: JSON.stringify({ ok: false, error: error && error.message ? error.message : String(error) }, null, 2),
            },
          ],
          isError: true,
        },
      };
    }
  }

  return {
    jsonrpc: "2.0",
    id,
    error: { code: -32601, message: `Method not found: ${method}` },
  };
}

export function serializeFrame(payload, mode) {
  const json = JSON.stringify(payload);
  if (mode === "content-length") {
    return `Content-Length: ${Buffer.byteLength(json, "utf8")}\r\n\r\n${json}`;
  }
  return `${json}\n`;
}

// Parse one complete frame from the front of `buffer`.
// Supports both Content-Length framed messages (UTF-8 byte-accurate) and NDJSON lines.
export function extractNextFrame(buffer) {
  let offset = 0;
  while (offset < buffer.length && (buffer[offset] === 0x0d || buffer[offset] === 0x0a)) {
    offset += 1;
  }
  if (offset > 0) {
    buffer = buffer.subarray(offset);
  }
  if (buffer.length === 0) {
    return { frame: null, remaining: buffer };
  }

  const prefix = buffer.subarray(0, Math.min(buffer.length, 32)).toString("ascii");
  const lowerPrefix = prefix.toLowerCase();
  const isHeaderStart =
    /^(?:content-length|content-type)\s*:/i.test(prefix) ||
    (!prefix.includes("\n") &&
      ("content-length:".startsWith(lowerPrefix) || "content-type:".startsWith(lowerPrefix)));

  if (isHeaderStart) {
    let sepIndex = buffer.indexOf("\r\n\r\n");
    let sepLength = 4;
    if (sepIndex === -1) {
      sepIndex = buffer.indexOf("\n\n");
      sepLength = 2;
    }
    if (sepIndex === -1) {
      return { frame: null, remaining: buffer };
    }

    const headerText = buffer.subarray(0, sepIndex).toString("ascii");
    const match = headerText.match(/content-length\s*:\s*(\d+)/i);
    if (!match) {
      return {
        frame: { mode: "content-length", raw: null, headerError: "Invalid Content-Length header" },
        remaining: buffer.subarray(sepIndex + sepLength),
      };
    }
    const contentLength = Number(match[1]);
    if (!Number.isSafeInteger(contentLength) || contentLength < 0) {
      return {
        frame: { mode: "content-length", raw: null, headerError: "Invalid Content-Length value" },
        remaining: buffer.subarray(sepIndex + sepLength),
      };
    }

    const bodyStart = sepIndex + sepLength;
    if (buffer.length < bodyStart + contentLength) {
      return { frame: null, remaining: buffer };
    }

    const raw = buffer.subarray(bodyStart, bodyStart + contentLength).toString("utf8");
    return {
      frame: { mode: "content-length", raw },
      remaining: buffer.subarray(bodyStart + contentLength),
    };
  }

  const nlIndex = buffer.indexOf(0x0a);
  if (nlIndex === -1) {
    return { frame: null, remaining: buffer };
  }

  const raw = buffer.subarray(0, nlIndex).toString("utf8").replace(/\r$/, "");
  return {
    frame: { mode: "ndjson", raw },
    remaining: buffer.subarray(nlIndex + 1),
  };
}

export function parseServerCliArgs(argv) {
  let defaultRoot;
  for (let i = 0; i < argv.length; i += 1) {
    const token = argv[i];
    if (token === "--version" || token === "-v") {
      return { action: "version" };
    }
    if (token === "--help" || token === "-h") {
      return { action: "help" };
    }
    if (token === "--root") {
      const value = argv[i + 1];
      if (!value || value.startsWith("--")) {
        throw new Error("--root requires a directory path");
      }
      defaultRoot = value;
      i += 1;
    } else {
      throw new Error(`unknown option: ${token}`);
    }
  }
  return { action: "serve", defaultRoot };
}

export function startStdioServer({ input = process.stdin, output = process.stdout, defaultRoot = REPO_ROOT } = {}) {
  let buffer = Buffer.alloc(0);

  const writeResponse = (response, mode) => {
    if (!response) return;
    try {
      output.write(serializeFrame(response, mode));
    } catch {
      // Ignore broken pipe on shutdown
    }
  };

  const processFrame = (frame) => {
    if (frame.headerError) {
      writeResponse(
        { jsonrpc: "2.0", id: null, error: { code: -32700, message: `Parse error: ${frame.headerError}` } },
        frame.mode,
      );
      return;
    }
    const trimmed = (frame.raw || "").trim();
    if (!trimmed) return;

    let parsed;
    try {
      parsed = JSON.parse(trimmed);
    } catch {
      writeResponse(
        { jsonrpc: "2.0", id: null, error: { code: -32700, message: "Parse error" } },
        frame.mode,
      );
      return;
    }

    const response = handleJsonRpcMessage(parsed, defaultRoot);
    writeResponse(response, frame.mode);
  };

  const drain = () => {
    while (buffer.length > 0) {
      const { frame, remaining } = extractNextFrame(buffer);
      buffer = remaining;
      if (!frame) break;
      processFrame(frame);
    }
  };

  input.on("data", (chunk) => {
    const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk), "utf8");
    buffer = Buffer.concat([buffer, buf]);
    drain();
  });

  input.on("end", () => {
    drain();
    const trailing = buffer.toString("utf8").trim();
    if (trailing) {
      processFrame({ mode: "ndjson", raw: trailing });
      buffer = Buffer.alloc(0);
    }
  });

  input.on("error", () => {
    // Graceful shutdown on stream error
  });

  output.on("error", () => {
    // Ignore EPIPE when client closes stdout early
  });
}

function isMainModule() {
  if (!process.argv[1]) return false;
  try {
    return fs.realpathSync(__filename) === fs.realpathSync(path.resolve(process.argv[1]));
  } catch {
    return import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href;
  }
}

if (isMainModule()) {
  let cli;
  try {
    cli = parseServerCliArgs(process.argv.slice(2));
  } catch (error) {
    process.stderr.write(`wfp-mcp: ${error.message}\n`);
    process.exit(1);
  }

  if (cli.action === "version") {
    process.stdout.write(`${PACKAGE_VERSION}\n`);
    process.exit(0);
  }

  if (cli.action === "help") {
    process.stdout.write(
      "Usage: wfp-mcp [--root <path>] [--version] [--help]\n" +
      "Starts the zero-dependency, read-only workflow-party MCP stdio JSON-RPC 2.0 server.\n",
    );
    process.exit(0);
  }

  let resolvedDefaultRoot;
  try {
    const envRoot = process.env.WFP_ROOT;
    resolvedDefaultRoot = resolveToolRoot(cli.defaultRoot ?? envRoot, REPO_ROOT);
  } catch (error) {
    process.stderr.write(`wfp-mcp: ${error.message}\n`);
    process.exit(1);
  }

  startStdioServer({ defaultRoot: resolvedDefaultRoot });
}
