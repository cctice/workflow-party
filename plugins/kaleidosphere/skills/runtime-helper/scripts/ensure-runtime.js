#!/usr/bin/env node

const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

function option(args, name) {
  const index = args.indexOf(name);
  if (index === -1) return undefined;
  const value = args[index + 1];
  if (!value || value.startsWith('--')) throw new Error(`${name} requires a value`);
  return value;
}

function command(command, args) {
  const result = spawnSync(command, args, { encoding: 'utf8' });
  if (result.error) return { ok: false, output: '', error: result.error.message };
  if (result.status !== 0) return { ok: false, output: '', error: (result.stderr || result.stdout || '').trim() };
  return { ok: true, output: result.stdout.trim() };
}

function currentKsVersion() {
  const result = command('ks', ['--version']);
  return result.ok ? result.output : null;
}

function runtimeTarball(pluginRoot) {
  const resourcesRoot = path.join(pluginRoot, 'resources');
  if (!fs.existsSync(resourcesRoot)) throw new Error(`plugin resources directory does not exist: ${resourcesRoot}`);
  const matches = fs.readdirSync(resourcesRoot)
    .map((name) => ({ name, match: name.match(/^kaleidosphere-(\d+\.\d+\.\d+)\.tgz$/) }))
    .filter((item) => item.match);
  if (matches.length !== 1) {
    throw new Error(`expected exactly one KaleidoSphere runtime tarball in ${resourcesRoot}`);
  }
  return {
    path: path.join(resourcesRoot, matches[0].name),
    version: matches[0].match[1]
  };
}

/** tarball 形态识别：package/package.json 在场 = npm CLI 包；只有 package/plugin.json = 插件归档
 *  （宿主技能发现用，npm 装不了——公仓 issue #1：对插件归档假装 npm install 只会得到 ENOENT） */
function tarballForm(tgzPath) {
  const list = command('tar', ['-tzf', tgzPath]);
  if (!list.ok) throw new Error(`failed to read tarball ${tgzPath}: ${list.error}`);
  const entries = list.output.split('\n').map((line) => line.trim()).filter(Boolean);
  if (entries.some((entry) => entry === 'package/package.json' || entry.endsWith('/package/package.json'))) return 'npm-cli';
  if (entries.some((entry) => entry === 'package/plugin.json' || entry.endsWith('/package/plugin.json'))) return 'plugin-archive';
  return 'unknown';
}

function main() {
  const args = process.argv.slice(2);
  const pluginRoot = path.resolve(option(args, '--plugin-root') || path.join(__dirname, '..', '..', '..'));
  const tarball = runtimeTarball(pluginRoot);
  const beforeVersion = currentKsVersion();

  if (beforeVersion === tarball.version) {
    return {
      ok: true,
      updated: false,
      expectedVersion: tarball.version,
      beforeVersion,
      afterVersion: beforeVersion,
      tarball: tarball.path
    };
  }

  const form = tarballForm(tarball.path);
  if (form !== 'npm-cli') {
    throw new Error([
      `bundled tarball is a plugin archive (host skill discovery), not an npm runtime package: ${tarball.path}`,
      'npm cannot install it (no package/package.json inside) and the npm registry has no kaleidosphere package.',
      'Install the ks CLI runtime from the KaleidoSphere source repo instead:',
      '  git clone https://github.com/cctice/kaleidosphere',
      '  npm install --global ./kaleidosphere',
      `Then re-run this checker; ks --version must report ${tarball.version}.`
    ].join('\n'));
  }

  const npm = process.platform === 'win32' ? 'npm.cmd' : 'npm';
  const install = command(npm, ['install', '--global', tarball.path]);
  if (!install.ok) throw new Error(`failed to install bundled KS runtime: ${install.error}`);

  const afterVersion = currentKsVersion();
  if (afterVersion !== tarball.version) {
    throw new Error(`KS runtime version mismatch after installation: expected ${tarball.version}, received ${afterVersion || 'unavailable'}`);
  }
  return {
    ok: true,
    updated: true,
    expectedVersion: tarball.version,
    beforeVersion,
    afterVersion,
    tarball: tarball.path
  };
}

try {
  process.stdout.write(`${JSON.stringify(main())}\n`);
} catch (error) {
  process.stderr.write(`ks runtime: ${error.message}\n`);
  process.exitCode = 1;
}
