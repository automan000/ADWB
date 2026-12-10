import mdns from 'multicast-dns';
import { restrictedIp } from './diagnostics.js';
const LEGACY = '_adb._tcp.local';
const TLS = '_adb-tls-connect._tcp.local';
const SERVICES = [LEGACY, TLS];
const MAX_RECORDS = 256;
const MAX_RESULTS = 24;
const QUERY_MS = 2500;
export const DISCOVERY_PATH = '/api/adwb/discover';
function dnsName(v) {
    if (typeof v !== 'string' || v.length < 1 || v.length > 254 || /[\x00-\x1f\x7f]/u.test(v))
        return;
    return v.replace(/\.$/u, '').toLowerCase();
}
function privateLanHost(v) {
    return typeof v === 'string' && restrictedIp(v) && !v.startsWith('127.');
}
export class Answers {
    instances = new Map();
    services = new Map();
    addresses = new Map();
    received = 0;
    ingest(packet) {
        for (const section of [packet.answers, packet.additionals]) {
            if (!Array.isArray(section))
                continue;
            for (const r of section) {
                if (this.received >= MAX_RECORDS)
                    return;
                this.received++;
                if (!r || r.ttl === 0)
                    continue; // Do not surface goodbye advertisements.
                const name = dnsName(r.name);
                if (!name)
                    continue;
                if (r.type === 'PTR' && (name === LEGACY || name === TLS)) {
                    const instance = dnsName(r.data);
                    if (!instance?.endsWith('.' + name))
                        continue;
                    const length = instance.length - name.length - 1;
                    if (length < 1 || length > 63)
                        continue;
                    const label = r.data.slice(0, length).replace(/[\x00-\x1f\x7f\u202a-\u202e\u2066-\u2069]/gu, '');
                    this.instances.set(instance, { service: name, label });
                }
                else if (r.type === 'SRV' && (name.endsWith('.' + LEGACY) || name.endsWith('.' + TLS)) && r.data && typeof r.data === 'object') {
                    const details = r.data;
                    const hostname = dnsName(details.target);
                    const port = details.port;
                    if (!hostname?.endsWith('.local') || typeof port !== 'number' || !Number.isInteger(port) || port < 1 || port > 65535)
                        continue;
                    this.services.set(name, { hostname, port });
                }
                else if (r.type === 'A' && name.endsWith('.local') && privateLanHost(r.data)) {
                    const set = this.addresses.get(name) ?? new Set();
                    if (set.size < 4)
                        set.add(r.data);
                    this.addresses.set(name, set);
                }
            }
        }
    }
    followup() {
        const q = [];
        const seen = new Set();
        for (const name of this.instances.keys()) {
            const service = this.services.get(name);
            if (!service)
                q.push({ name, type: 'SRV' });
            else if (!this.addresses.has(service.hostname) && !seen.has(service.hostname)) {
                q.push({ name: service.hostname, type: 'A' });
                seen.add(service.hostname);
            }
            if (q.length >= 12)
                break;
        }
        return q;
    }
    candidates() {
        const out = new Map();
        for (const [name, instance] of this.instances) {
            const service = this.services.get(name);
            if (!service)
                continue;
            const mode = instance.service === LEGACY ? 'legacy' : 'tls';
            for (const host of this.addresses.get(service.hostname) ?? []) {
                const key = JSON.stringify([host, service.port, mode]);
                if (out.size < MAX_RESULTS && !out.has(key))
                    out.set(key, { name: instance.label || host, host, port: service.port, mode });
            }
        }
        return [...out.values()].sort((a, b) => +(a.mode === 'tls') - +(b.mode === 'tls') || a.name.localeCompare(b.name) || a.host.localeCompare(b.host) || a.port - b.port);
    }
}
/** Only mDNS traffic, after an explicit owner request. Never opens an ADB/TCP connection. */
export function discover(signal, open = () => mdns({ loopback: false, ttl: 1, reuseAddr: true })) {
    return new Promise((resolve, reject) => {
        signal.throwIfAborted();
        const socket = open();
        const answers = new Answers();
        const timers = [];
        let finished = false;
        const finish = (error) => {
            if (finished)
                return;
            finished = true;
            signal.removeEventListener('abort', abort);
            for (const timer of timers)
                clearTimeout(timer);
            try {
                socket.destroy();
            }
            catch { /* A socket that failed to bind may already be closed. */ }
            if (error)
                reject(error);
            else
                resolve(answers.candidates());
        };
        const abort = () => finish(signal.reason ?? new Error('Cancelled'));
        socket.on('error', finish);
        socket.on('response', response => { if (!finished)
            answers.ingest(response); });
        signal.addEventListener('abort', abort, { once: true });
        const query = (questions) => {
            if (finished || !questions.length)
                return;
            try {
                socket.query(questions, error => { if (error)
                    finish(error); });
            }
            catch (error) {
                finish(error);
            }
        };
        const initial = SERVICES.map(name => ({ name, type: 'PTR' }));
        timers.push(setTimeout(() => finish(), QUERY_MS));
        timers.push(setTimeout(() => query(answers.followup()), 700));
        timers.push(setTimeout(() => query(answers.followup()), 1450));
        query(initial);
    });
}
export function discoveryHandler(run = discover) {
    let running = false;
    let nextAllowed = 0;
    return async (request) => {
        const reply = (data, status = 200) => Response.json(data, { status, headers: { 'Cache-Control': 'no-store' } });
        if (request.method !== 'POST' || request.headers.get('x-adwb-discover') !== '1' || request.body !== null
            || new URL(request.url).search !== '')
            return reply({ error: 'invalid-request' }, 400);
        if (running || Date.now() < nextAllowed)
            return reply({ error: 'busy' }, 429);
        running = true;
        try {
            return reply({ candidates: await run(request.signal) });
        }
        catch {
            return reply({ error: 'discovery-unavailable' }, 503);
        }
        finally {
            running = false;
            nextAllowed = Date.now() + 1000;
        }
    };
}
