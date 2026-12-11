# ADWB

[English](README.md) · 简体中文

**无需原生 `adb` 二进制文件，直接调试 Android。**

ADWB 是 **Android Debugging Without the Binary** 的缩写。项目面向移动端 **DeepSeek Harness**，首个目标是鸿蒙 DSHM：在设备所有者授权下，直接用手机做只读 Android 诊断，不需要电脑中转。

**当前状态：** 独立 CLI 和官方 DeepSeek Harness 插件已在 Linux 上通过模拟设备测试；鸿蒙 DSHM 导入和真机兼容性尚未验证。

项目提供独立 TypeScript CLI 和 DeepSeek Harness 插件。编译后的工具运行在 Node.js 上，复用 Tango ADB 处理协议封包、认证、Shell 和 SYNC 文件读取，不依赖原生 ADB、Android SDK、WASM，也不需要启动外部子进程。

## 安装到官方 DeepSeek Harness（PC）

在官方 DSH Web 的侧栏打开 **插件 → 安装第三方插件**，粘贴：

```text
github:automan000/ADWB
```

也可以用官方命令行安装（Linux 测试环境：DSH `0.2.2-rc.5` 或 `0.2.3-alpha.3`，`PATH` 上有 pnpm `11.25.0`）：

```sh
dsh plugin --profile web add github:automan000/ADWB --ignore-scripts
```

GitHub 安装包已经包含编译好的 JavaScript 和 DSH 插件清单，不需要在 npm 发布，也不需要安装时编译。在安装地址后加 `#<commit-sha>` 可固定 ADWB 源码，但不会锁定所有传递依赖。

**第一次连接：** 如果安装器显示「立即启用」，先启用插件。然后打开 **插件 → dsh-adwb → ADWB 插件行的「配置」**，填设备的私有 IPv4 地址，勾选只读授权并保存。端口默认填好 `5555`。如果设备已认可 DSH Host 的 `~/.android/adbkey`，密钥路径可以留空；否则填已获认可的本机密钥绝对路径。不要粘贴私钥内容。**不需要手写 JSON，也不需要设置环境变量。** 保存不会连接设备；后续发起只读诊断时才会连接。换目标须重新确认；取消勾选授权并保存可阻止后续调用。

**查找局域网设备：** 在 ADWB 配置页点「查找局域网设备」。DSH Host 会短时查找同一局域网通过 mDNS 广播的 ADB 服务。点选传统 ADB 候选项会填入 IP 和端口，仍需你核实设备并确认授权。TLS 无线调试只作提示，不可选。搜索不会验证设备身份、扫描端口或连接 ADB。车机不广播或网络屏蔽组播时，可手动填写地址。

这是 PC 版插件。鸿蒙 DSHM 上的导入、配置界面和密钥访问尚未验证。

卸载：

```sh
dsh plugin --profile web remove dsh-adwb
```

## 无需真机：构建和测试

在仓库根目录运行：

```sh
npm ci
npm test
npm run test:jitless
node dist/cli.js --help
```

模拟服务仅监听本机回环地址，使用临时 RSA 密钥。以下命令运行官方 Harness 集成测试，不需要真实模型账号：

```sh
npm install --prefix /tmp/agent-adb-harness @deepseek-ai/dsh@0.2.2-rc.5
node scripts/dsh-smoke.mjs /tmp/agent-adb-harness/node_modules/.bin/dsh
node scripts/dsh-smoke.mjs /tmp/agent-adb-harness/node_modules/.bin/dsh web
```

带 `web` 参数的测试会启动 Linux 上的官方 `dsh web`，读取 Web UI 的 HTML，再通过会话 API 发送请求。实际 Harness Agent 调用插件，从通过认证的本机 Mock adbd 读到 SDK 版本 `34`。模型由本地测试替身模拟。测试不覆盖浏览器渲染、真实模型自主选择工具、鸿蒙 DSHM 或车机。

## 独立 CLI 的设备所有者配置

把 JSON 配置和设备已授权的 RSA 私钥放在 Agent 不可写的工作区之外。私钥只应由所有者访问，不要贴到提示词、日志或 Issue 中。请将示例里的地址和路径替换为已核实的值。`authorized: true` 是本地明确授权开关，不是设备所有权证明。

```json
{"authorized":true,"host":"192.168.1.20","port":5555,"keyFile":"/private/owner/adb-approved.pem","timeoutMs":5000}
```

只接受直接填写的私有 IPv4 或回环地址。使用未加密的 RSA-2048 PEM 或 PKCS#8 DER 私钥。CLI 只接受以下三种操作：

```sh
node dist/cli.js --config /private/owner/device.local.json android-sdk
node dist/cli.js --config /private/owner/device.local.json android-release
node dist/cli.js --config /private/owner/device.local.json pull-hosts > hosts-copy.txt
```

最后一项只读取 `/system/etc/hosts`，最多 64 KiB，内容写到本地标准输出。它用于验证 SYNC 文件读取，不向 Agent 暴露；部分设备可能没有这个文件。工具不提供写入、交互式 Shell、重启、侧载、端口转发、配对或车辆控制接口。

## DeepSeek Harness 插件：开发用 overlay

未安装插件包时，可以先在本地构建，再由所有者维护以下 overlay。请把路径改成实际构建产物的绝对路径。

```yaml
- insert:
    - id: agent-adb-toolkit
      name: '/path/to/agent-adb-toolkit/dist/dsh-plugin.js'
      config:
        useLegacyEnv: true
```

仅在使用这个开发用 overlay 时，把 `AGENT_ADB_CONFIG` 设为配置 JSON 的绝对路径。PC Web UI 使用 `dsh web --patch /path/to/overlay.yml`，无界面测试使用 `dsh headless --patch /path/to/overlay.yml`。插件工具 `adb_android_version` 只接受 `android-sdk` 和 `android-release`；未授权设备时，调用会在打开连接前被拒绝。不要把开发用 overlay 和已安装的插件包同时启用。请使用只读的 Harness 配置，并保护配置和密钥不被其他 Agent 工具访问。这里的限制只约束 ADWB，不约束 Harness 自带的 Shell、文件或模型服务插件。

## 安全与兼容性

仅支持设备上已经启用的传统 TCP ADB，且须使用设备已经批准的 RSA 密钥。不支持 Android 11 及以上的无线配对 / TLS；跳过 RSA 认证的连接会被拒绝。传统 ADB 不加密，也不会向客户端验证设备身份。请在可信、隔离的本地网络中使用，独立核实目标地址，切勿将 ADB 暴露到互联网。ADWB 不会开启设备的 ADB。车机验证只应在车辆停稳后进行。返回值虽有格式限制，Harness 仍可能将它们发送给所配置的模型服务；在手机上运行不等于在手机上推理。

参见[项目进度](PROGRESS.md)和[第三方许可声明](THIRD_PARTY_NOTICES.md)。

要使用构建好的插件包复现原生安装测试：

```sh
npm pack --ignore-scripts
node scripts/dsh-smoke.mjs /tmp/agent-adb-harness/node_modules/.bin/dsh web "$(pwd)/dsh-adwb-0.1.0.tgz"
```

## 致谢

- [Tango ADB（ya-webadb）](https://github.com/yume-chan/ya-webadb)：Simon Chan 和贡献者提供了 ADWB 使用的 ADB 协议实现。仓库保留其[原始 MIT 许可声明](licenses/Tango-ADB-MIT.txt)。
- [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness)：DeepSeek AI 和贡献者提供了插件与 Agent 运行环境。参见[官方 Web UI 快速上手](https://deepseek-harness.github.io/deepseek-harness/en/guide/quickstart)。
- [DSHM](https://github.com/sol5766/dshm)：sol5766 和贡献者将 DeepSeek Harness 带到鸿蒙。DSHM 是 ADWB 的首个移动端目标；ADWB 独立开发，尚未验证 DSHM 兼容性。
