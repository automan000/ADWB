#!/usr/bin/env node
import { diagnose, pullSample, isPreset } from './diagnostics.js';
const help = 'Usage: agent-adb --config <local-config.json> <android-sdk|android-release|pull-hosts>';
const [flag, path, cmd, ...rest] = process.argv.slice(2);
const c = new AbortController();
process.once('SIGINT', () => c.abort());
try {
    if (flag === '--help' && !path) {
        console.log(help);
    }
    else {
        if (flag !== '--config' || !path || rest.length || !(isPreset(cmd) || cmd === 'pull-hosts'))
            throw new Error(help);
        if (cmd === 'pull-hosts')
            process.stdout.write(await pullSample(path, c.signal));
        else
            console.log(JSON.stringify(await diagnose(path, cmd, c.signal)));
    }
}
catch (e) {
    const msg = e instanceof Error ? e.message : 'Operation failed';
    process.stderr.write('agent-adb: ' + msg.replace(/[\u0000-\u001f\u007f-\u009f]/g, ' ').slice(0, 300) + '\n');
    process.exitCode = 1;
}
