import { diagnose,isPreset,restrictedIp,type OwnerDevice } from './diagnostics.js';
import { isAbsolute,join } from 'node:path';
import { homedir } from 'node:os';
import Schema from '@deepseek-ai/schemastery';
import {DISCOVERY_PATH,discoveryHandler} from './discovery.js';

export const Config=Schema.object({
  host:Schema.string().default('').pattern(/^(?:|(?:[0-9]{1,3}\.){3}[0-9]{1,3})$/).volatile(),
  port:Schema.number().min(1).max(65535).step(1).default(5555).volatile(),
  keyFile:Schema.string().max(4096).default('').volatile(),
  approvedTarget:Schema.string().max(4500).default('').volatile(),
  // Only an explicit developer overlay can opt in to legacy env configuration.
  useLegacyEnv:Schema.boolean().default(false),
});
type Config=ReturnType<typeof Config>;

export const name='agent-adb-toolkit';
export const inject=['tools'];
type DiscoveryContext={connection:{fetch:{register(route:{
  path:string;methods:readonly ['POST'];requestBody:'buffered';fetch(request:Request):Promise<Response>;
}):unknown}}};
type RegistryContext={tools:{register(tool:unknown):unknown};inject?(keys:string[],apply:(ctx:DiscoveryContext)=>void):unknown};
export function apply(ctx:RegistryContext,config:Config){
  // The exact Fetch route uses DSH's owner-only, authenticated HTTP carrier.
  const search=discoveryHandler();
  ctx.inject?.(['connection'],web=>{
    web.connection.fetch.register({path:DISCOVERY_PATH,methods:['POST'],requestBody:'buffered',fetch:search});
  });
  // Host setup is inert: do not read a key or contact an endpoint here.
  function selectedDevice(): string|OwnerDevice|undefined {
    if(config.useLegacyEnv){
      const path=process.env.AGENT_ADB_CONFIG;
      return path && isAbsolute(path) ? path : undefined;
    }
    const host=config.host.get();
    const port=config.port.get(), keyFile=config.keyFile.get();
    if(!restrictedIp(host)||config.approvedTarget.get()!==JSON.stringify([host,port,keyFile])) return undefined;
    return {authorized:true,host,port,keyFile:keyFile||join(homedir(),'.android','adbkey')};
  }
  ctx.tools.register({
    name:'adb_android_version',
    description:'Return Android SDK level or release of the single owner-configured device. Read-only.',
    parameters:{type:'object',properties:{preset:{type:'string',enum:['android-sdk','android-release']}},required:['preset'],additionalProperties:false},
    output:{
      schema:{type:'object',properties:{preset:{type:'string'},value:{type:'string'}},required:['preset','value'],additionalProperties:false},
      render:(_args:unknown,value:{preset:string,value:string})=>[{type:'text',text:JSON.stringify(value)}],
    },
    timeoutMs:18000,
    async execute(args:unknown,exec:{signal:AbortSignal}){
      if(!args||typeof args!=='object'||Array.isArray(args)||Object.keys(args).length!==1||
        !Object.hasOwn(args,'preset')||!isPreset((args as {preset:unknown}).preset)) throw new Error('Unsupported diagnostic input');
      const device=selectedDevice();
      if(!device) throw new Error('ADWB is not authorized. Open Plugins → dsh-adwb → Configure.');
      try { return await diagnose(device,(args as {preset:unknown}).preset,exec.signal); }
      catch { exec.signal.throwIfAborted(); throw new Error('ADB diagnostic failed; check owner configuration and the trusted local link'); }
    },
  });
}
