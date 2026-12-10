import { createPrivateKey } from 'node:crypto';
import { open } from 'node:fs/promises';
import { constants } from 'node:fs';
import { isIPv4 } from 'node:net';
import { isAbsolute } from 'node:path';
import { onDevice } from './transport.js';
const presets = { 'android-sdk': 'ro.build.version.sdk', 'android-release': 'ro.build.version.release' };
export function isPreset(s) {
    return typeof s === 'string' && Object.hasOwn(presets, s);
}
export function restrictedIp(host) {
    if (!isIPv4(host))
        return false;
    const [a, b] = host.split('.').map(Number);
    return a === 127 || a === 10 || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168);
}
async function configAndKey(source) {
    async function readLocal(file, limit, secret = false) {
        const handle = await open(file, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
        try {
            const s = await handle.stat();
            if (!s.isFile() || s.size > limit)
                throw new Error('Invalid or oversized local file');
            if (secret && (s.mode & 0o077))
                throw new Error('Key file must have mode 0600 or stricter');
            const bytes = Buffer.alloc(limit + 1);
            let size = 0;
            while (size < bytes.length) {
                const { bytesRead } = await handle.read(bytes, size, bytes.length - size, null);
                if (!bytesRead)
                    break;
                size += bytesRead;
            }
            if (size > limit)
                throw new Error('Oversized local file');
            return bytes.subarray(0, size);
        }
        finally {
            await handle.close();
        }
    }
    const c = typeof source === 'string' ? JSON.parse((await readLocal(source, 8192)).toString('utf8')) : source;
    if (!c || Array.isArray(c) || c.authorized !== true || typeof c.host !== 'string' || !restrictedIp(c.host)
        || !Number.isInteger(c.port) || c.port < 1 || c.port > 65535 || typeof c.keyFile !== 'string'
        || !isAbsolute(c.keyFile))
        throw new Error('Expected an authorized private IPv4 endpoint, valid port and absolute keyFile');
    const ms = c.timeoutMs ?? 5000;
    if (!Number.isInteger(ms) || ms < 100 || ms > 15000)
        throw new Error('timeoutMs must be 100–15000');
    const raw = await readLocal(c.keyFile, 16384, true);
    try {
        const key = createPrivateKey(raw.toString('ascii').startsWith('-----BEGIN') ? raw : { key: raw, format: 'der', type: 'pkcs8' });
        if (key.asymmetricKeyType !== 'rsa' || key.asymmetricKeyDetails?.modulusLength !== 2048
            || key.asymmetricKeyDetails.publicExponent !== 65537n)
            throw new Error('Expected RSA-2048 key, exponent 65537');
        return { host: c.host, port: c.port, ms, key: new Uint8Array(key.export({ format: 'der', type: 'pkcs8' })) };
    }
    finally {
        raw.fill(0);
    }
}
async function collect(stream, limit) {
    const reader = stream.getReader();
    let size = 0;
    const chunks = [];
    try {
        while (true) {
            const { value, done } = await reader.read();
            if (done)
                return Buffer.concat(chunks, size);
            size += value.length;
            if (size > limit)
                throw new Error('ADB output exceeds permitted size');
            chunks.push(Buffer.from(value));
        }
    }
    finally {
        reader.releaseLock();
    }
}
export async function diagnose(path, preset, signal) {
    if (!isPreset(preset))
        throw new Error('Unsupported read-only diagnostic');
    const command = 'getprop ' + presets[preset];
    const c = await configAndKey(path);
    try {
        return await onDevice(c.host, c.port, c.key, c.ms, async (adb) => {
            const shell = adb.subprocess.shellProtocol;
            let stdout;
            if (shell?.isSupported) {
                const proc = await shell.spawn(command);
                const [raw, stderr, code] = await Promise.all([collect(proc.stdout, 256), collect(proc.stderr, 256), proc.exited]);
                if (code !== 0 || stderr.length)
                    throw new Error('ADB diagnostic command did not complete cleanly');
                stdout = raw;
            }
            else {
                const proc = await adb.subprocess.noneProtocol.spawn(command);
                [stdout] = await Promise.all([collect(proc.output, 256), proc.exited]);
            }
            const value = stdout.toString('utf8').trim();
            if (!(preset === 'android-sdk' ? /^[0-9]{1,4}$/ : /^[0-9]{1,4}(?:\.[0-9]{1,4}){0,3}$/).test(value))
                throw new Error('Unexpected Android version format');
            return { preset, value };
        }, signal);
    }
    finally {
        c.key.fill(0);
    }
}
// CLI only. One named, fixed system sample; no remote path or local output path from the Agent.
export async function pullSample(path, signal) {
    const c = await configAndKey(path);
    try {
        return await onDevice(c.host, c.port, c.key, c.ms, async (adb) => {
            const sync = await adb.sync();
            const value = await collect(sync.read('/system/etc/hosts'), 64 * 1024);
            await sync.dispose();
            return value;
        }, signal);
    }
    finally {
        c.key.fill(0);
    }
}
