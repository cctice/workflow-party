// ensure-runtime 形态门测试（公仓 workflow-party issue #1）
//
// 随附 resources/kaleidosphere-<version>.tgz 是插件归档（package/plugin.json +
// skills，供宿主技能发现），package/ 内没有 package.json——检查器此前对它执行
// `npm install --global` 只会得到 ENOENT: Could not read package.json。形态门
// 之后：插件归档形态 + ks 版本不一致/缺失 → 如实失败并给出从 KS 源仓安装 CLI
// 的指引，不再假装 npm 能装。fixture PATH 隔离需给 GNU tar 留 gzip 解压依赖
// （公仓 issue #3，Linux 复验者报），见测试内守卫。
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const script = path.join(
  root, "plugins", "kaleidosphere", "skills", "runtime-helper", "scripts", "ensure-runtime.js"
);

test("bundled tarball 是插件归档时，helper 如实失败并给出 CLI 安装指引（不假装 npm 能装）", (t) => {
  const whichTar = spawnSync("which", ["tar"], { encoding: "utf8" });
  assert.equal(whichTar.status, 0, whichTar.stderr);
  const tarPath = whichTar.stdout.trim();

  // GNU tar（Linux）读 .tgz 需从 PATH exec gzip（公仓 issue #3）；macOS bsdtar 用内置
  // zlib 解压、不经 PATH 找 gzip。GNU 实现且环境没有 gzip 时形态门分支不可达 → 如实
  // skip，不把环境缺件报成回归。
  const tarVersion = spawnSync(tarPath, ["--version"], { encoding: "utf8" });
  assert.equal(tarVersion.status, 0, tarVersion.stderr);
  const isGnuTar = tarVersion.stdout.includes("GNU tar");
  const whichGzip = spawnSync("which", ["gzip"], { encoding: "utf8" });
  const gzipPath = whichGzip.status === 0 ? whichGzip.stdout.trim() : null;
  if (gzipPath === null && isGnuTar) {
    t.skip("GNU tar reads .tgz via a gzip from PATH; gzip absent in this environment");
    return;
  }

  // PATH 只留 tar(+gzip)：ks 必然缺席 → 检查器走"版本不一致"分支 → 形态门拦截；
  // gzip 补进 fixture 是给 GNU tar 留解压依赖（issue #3），bsdtar 不用它、无害
  const bin = fs.mkdtempSync(path.join(os.tmpdir(), "ensure-runtime-bin-"));
  fs.symlinkSync(tarPath, path.join(bin, "tar"));
  if (gzipPath !== null) fs.symlinkSync(gzipPath, path.join(bin, "gzip"));

  const run = spawnSync(process.execPath, [script], {
    encoding: "utf8",
    env: { ...process.env, PATH: bin },
  });

  assert.equal(run.status, 1, `expected exit 1, stdout: ${run.stdout}`);
  assert.match(run.stderr, /plugin archive/);
  assert.match(run.stderr, /not an npm runtime package/);
  assert.match(run.stderr, /github\.com\/cctice\/kaleidosphere/);
  assert.match(run.stderr, /npm install --global/);
  assert.equal(run.stdout, "", "失败路径不得产出 ok JSON");
});
