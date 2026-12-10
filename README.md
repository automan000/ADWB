# ADWB

**Direct Android debugging without the native `adb` binary.**

ADWB stands for **Android Debugging Without the Binary**. It is designed for **DeepSeek Harness on mobile devices**, with HarmonyOS DSHM as the first target: run owner-approved, read-only Android diagnostics from a phone without a computer in the loop.

**Status:** The CLI and standard DeepSeek Harness plugin have passed Linux-based mock tests. Mobile DSHM integration and real-device compatibility are not yet verified.

The project ships an independent TypeScript CLI and a DeepSeek Harness plugin. The compiled Toolkit uses Node.js and Tango ADB for packet serialization, authentication, subprocess and SYNC. It needs no native ADB, Android SDK, WASM, or child processes.

## Build and verify without a device

    npm ci
    npm test
    npm run test:jitless

Then run node dist/cli.js --help. The mock server listens only on loopback and uses ephemeral RSA keys. To run the official Harness integration test without a live model account:

    npm install --prefix /tmp/agent-adb-harness @deepseek-ai/dsh@0.2.2-rc.5
    node scripts/dsh-smoke.mjs /tmp/agent-adb-harness/node_modules/.bin/dsh
    node scripts/dsh-smoke.mjs /tmp/agent-adb-harness/node_modules/.bin/dsh web

The optional web argument exercises the official PC Web profile on Linux: start the official dsh web command, fetch the Web UI HTML, and send a prompt through the Web session API. The actual Harness Agent loads the plugin and returns SDK 34 from an authenticated loopback Mock adbd. The model is a local fixture. This does not test browser rendering, real model tool choice, mobile DSHM, or a vehicle.

## Owner configuration

Keep the JSON and previously approved RSA private key outside the agent's writable workspace. The key must be accessible only to its owner and never pasted into prompts, logs or issues. Adjust sample values to the verified endpoint. The authorized flag is explicit local opt-in, not proof of ownership.

    {"authorized":true,"host":"192.168.1.20","port":5555,"keyFile":"/private/owner/adb-approved.pem","timeoutMs":5000}

Only literal private IPv4 or loopback endpoints are accepted. Use an unencrypted RSA-2048 PEM or PKCS#8 DER. The CLI accepts only:

    node dist/cli.js --config /private/owner/device.local.json android-sdk
    node dist/cli.js --config /private/owner/device.local.json android-release
    node dist/cli.js --config /private/owner/device.local.json pull-hosts > hosts-copy.txt

The last operation reads only /system/etc/hosts, up to 64 KiB, and writes local stdout. It is not exposed to the Agent. It is a SYNC smoke operation; the file may not exist on all devices. No write, interactive shell, reboot, sideload, forwarding, pairing or vehicle-control interface exists.

## DeepSeek Harness plugin

After building, put this in an owner-managed overlay (substitute the absolute build path):

    - insert:
        - id: agent-adb-toolkit
          name: '/path/to/agent-adb-toolkit/dist/dsh-plugin.js'

Set AGENT_ADB_CONFIG to the absolute owner-managed JSON path. Start dsh web --patch /path/to/overlay.yml for the PC Web UI, or dsh headless --patch /path/to/overlay.yml for unattended tests. The tool is adb_android_version and accepts only android-sdk or android-release. With no configured path it does not register. Use a read-only Harness profile and protect config and key from other agent tools. Restrictions here apply to this Toolkit, not to the host's independent shell, file, or provider plugins.

## Security and compatibility

Only traditional, already enabled TCP ADB with an already approved RSA key is supported. Android 11+ wireless pairing/TLS is not implemented, and a connection that skips RSA authentication is rejected. Traditional ADB does not authenticate the device to the client and is not encrypted. Use a trusted, isolated local link, verify the endpoint independently, and never expose ADB to the internet. The Toolkit never turns on ADB. For a vehicle, validate only while parked. Return values are format-limited, but Harness may send them to its configured model provider; phone-local execution does not imply local inference.

See [Progress](PROGRESS.md) for mobile validation milestones and [third-party notices](THIRD_PARTY_NOTICES.md) for dependency licenses.

## Acknowledgments

- [Tango ADB (ya-webadb)](https://github.com/yume-chan/ya-webadb), by Simon Chan and contributors, provides the ADB protocol implementation used by ADWB. The [original MIT notice](licenses/Tango-ADB-MIT.txt) is included.
- [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness), by DeepSeek AI and contributors, provides the plugin and agent runtime. See the [official Web UI quickstart](https://deepseek-harness.github.io/deepseek-harness/en/guide/quickstart).
- [DSHM](https://github.com/sol5766/dshm), by sol5766 and contributors, brings DeepSeek Harness to HarmonyOS and is ADWB’s first mobile target. ADWB is independent; DSHM compatibility is not yet verified.
