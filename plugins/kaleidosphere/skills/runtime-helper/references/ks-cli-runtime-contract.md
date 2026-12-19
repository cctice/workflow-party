# Runtime Tarball Contract

`runtime-helper` 只能从当前激活 KaleidoSphere plugin 的 `resources/` 目录读取
`kaleidosphere-<version>.tgz`。所有版本比对、`ks --version` 调用、安装和复检都必须由随包
检查器完成：

```bash
node <plugin-root>/skills/runtime-helper/scripts/ensure-runtime.js --json
```

随附 tarball 是插件归档（`package/plugin.json` + skills，供宿主技能发现），不是 npm 运行时包：
`package/` 内没有 `package.json` 与 `cli/ks.js`，npm 无法安装它，npm registry 也没有
kaleidosphere 包。检查器在 `ks --version` 与 tarball 版本一致时直接判定 runtime 就绪；不一致
或命令不可用时如实失败并给出从 KaleidoSphere 源仓安装 CLI 的指引（`git clone
https://github.com/cctice/kaleidosphere` 后 `npm install --global ./kaleidosphere`），要求复检
结果与文件名中的版本完全一致。不得直接读写 `~/.ks` 或 `$KS_HOME`，也不得从未知 URL、其他
项目目录或开发工作树安装包。
