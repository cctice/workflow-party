# Workflow Party（工作流市场）

[![CI](https://github.com/cctice/workflow-party/actions/workflows/ci.yml/badge.svg?branch=master)](https://github.com/cctice/workflow-party/actions/workflows/ci.yml)
[![version](https://img.shields.io/badge/version-0.1.3-22d3EE)](https://github.com/cctice/workflow-party) [![license](https://img.shields.io/badge/license-MIT-3B82F6)](https://github.com/cctice/workflow-party/blob/master/LICENSE) [![tests](https://img.shields.io/badge/tests-139%20passing-brightgreen)](https://github.com/cctice/workflow-party) [![plugins](https://img.shields.io/badge/plugins-3_listed-8B5CF6)](https://github.com/cctice/workflow-party/blob/master/.claude-plugin/marketplace.json)

cctice 维护的个人 Agent 工作流市场。本仓只保存市场索引与已验证的发布产物；
插件源码住在各自的仓库里。市场负责发现与入口，不收留插件源码的第二份家。

## 市场定位

- 发现：下面每个条目都是通向真实插件发布的现成入口。
- 入口：每个条目都指向插件真正居住与发布的位置。
- 上架指引：上架一个插件，在两份市场清单
  （`.claude-plugin/marketplace.json` 与 `.agents/plugins/marketplace.json`）
  各加一条条目，并保持 `npm test` 全绿。

## 姊妹仓关系

`kaleidosphere` 是产品仓，是插件发布的真源；`workflow-party`（本仓）是它的
市场姊妹仓：条目指回产品仓，每次发布镜像一份已验证产物到本仓。

```text
kaleidosphere（产品仓，0.4.2）              workflow-party（本仓，市场）
├─ plugins/afk/ ──── 上架条目指向 ────────▶ afk 0.1.0（bundled-in-kaleidosphere）
└─ 发布产物 .tgz ──── 每次发布镜像一份 ──▶ plugins/kaleidosphere/resources/
        ▲                                              │
        └──── 版本治理：市场清单随产品仓对齐（0.4.2）
```

## 上架条目

| 条目 | 版本 | 来源 | 备注 |
| --- | --- | --- | --- |
| kaleidosphere | 0.4.2 | `./plugins/kaleidosphere` | 已验证产物 `plugins/kaleidosphere/resources/kaleidosphere-0.4.2.tgz` |
| kfc-plugin | 0.1.1 | `./plugins/kfc-plugin` | 已验证产物 `plugins/kfc-plugin/resources/kfc-plugin-0.1.1.tgz` |
| afk | 0.1.0 | `cctice/kaleidosphere` → `plugins/afk/` | bundled-in-kaleidosphere；仅作发现入口 |

`afk` 作为万花镜内置的工作流引擎随其分发。市场为它建立发现条目，指向
`https://github.com/cctice/kaleidosphere/tree/master/plugins/afk/`；
本仓不镜像它的源码。

## MCP Server

`workflow-party` 内置零依赖、严格只读的 stdio **MCP** 服务（`mcp/server.mjs`，
可通过 `npm run mcp` 或 `wfp-mcp` 启动），供 Claude Desktop / Cursor / ZCode
等客户端直接检索插件与核验信任链（全程只读零落盘副作用）：

- `wfp_market_list` — 按 `category` / `bundled` / `sort` / `limit` 列出市场插件
- `wfp_market_search` — 多词 AND 相关度检索（直接复用 `scripts/market.mjs` 评分真源）
- `wfp_market_inspect` — 查看单插件完整元数据、安装指引与 provenance 核验结果
- `wfp_market_doctor` — 只读运行市场 5 项数据健康体检
- `wfp_market_verify` — 只读运行三方产物信任链对账（直接复用 `scripts/verify-artifacts.mjs`）
- `wfp_market_report` — 只读输出下载榜单、份额、周趋势与台账健康汇总

客户端接入配置与协议说明见 [`mcp/README.md`](mcp/README.md)。

## 清单测试

`npm test` 校验市场清单：条目格式、版本字段、双清单一致性，以及已验证
发布产物的存在性。
