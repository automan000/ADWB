import { diagnose, isPreset } from './diagnostics.js';
import { isAbsolute } from 'node:path';
export const name = 'agent-adb-toolkit';
export const inject = ['tools'];
export function apply(ctx) {
    const config = process.env.AGENT_ADB_CONFIG;
    if (!config || !isAbsolute(config))
        return; // No tool is exposed without operator opt-in.
    ctx.tools.register({
        name: 'adb_android_version',
        description: 'Return Android SDK level or release of the single owner-configured device. Read-only.',
        parameters: { type: 'object', properties: { preset: { type: 'string', enum: ['android-sdk', 'android-release'] } }, required: ['preset'], additionalProperties: false },
        output: {
            schema: { type: 'object', properties: { preset: { type: 'string' }, value: { type: 'string' } }, required: ['preset', 'value'], additionalProperties: false },
            render: (_args, value) => [{ type: 'text', text: JSON.stringify(value) }],
        },
        timeoutMs: 18000,
        async execute(args, exec) {
            if (!args || typeof args !== 'object' || Array.isArray(args) || Object.keys(args).length !== 1 ||
                !Object.hasOwn(args, 'preset') || !isPreset(args.preset))
                throw new Error('Unsupported diagnostic input');
            try {
                return await diagnose(config, args.preset, exec.signal);
            }
            catch {
                exec.signal.throwIfAborted();
                throw new Error('ADB diagnostic failed; check owner configuration and the trusted local link');
            }
        },
    });
}
