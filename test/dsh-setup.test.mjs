import assert from 'node:assert/strict';
import {test} from 'node:test';
import {generateKeyPairSync} from 'node:crypto';
import {mkdtemp,mkdir,writeFile,rm} from 'node:fs/promises';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {apply,Config} from '../dist/dsh-plugin.js';
import {mockAdbd} from './mock-adbd.mjs';

test('native defaults ignore legacy env, authorization binds exact target, default key is local',async()=>{
  const dir=await mkdtemp(join(tmpdir(),'adwb-setup-'));
  const {publicKey,privateKey}=generateKeyPairSync('rsa',{modulusLength:2048});
  const server=await mockAdbd(publicKey,{shellV2:true});
  const previous={HOME:process.env.HOME,USERPROFILE:process.env.USERPROFILE,AGENT_ADB_CONFIG:process.env.AGENT_ADB_CONFIG};
  const keyFile=join(dir,'.android','adbkey');
  try{
    process.env.HOME=dir; process.env.USERPROFILE=dir;
    process.env.AGENT_ADB_CONFIG=join(dir,'legacy.json');
    await mkdir(join(dir,'.android'));
    await writeFile(keyFile,privateKey.export({format:'pem',type:'pkcs8'}),{mode:0o600});
    const run=conf=>{
      let tool;
      apply({tools:{register(value){tool=value;}}},Config(conf));
      return tool.execute({preset:'android-sdk'},{signal:AbortSignal.timeout(5000)});
    };
    const host='127.0.0.1',port=server.port;
    const approvedTarget=JSON.stringify([host,port,'']);
    for(const configuration of [{},{host,port},{host,port,approvedTarget:'wrong'},
      {host:'8.8.8.8',port,approvedTarget:JSON.stringify(['8.8.8.8',port,''])},
      {host,port,keyFile,approvedTarget}]){
      await assert.rejects(run(configuration),/not authorized/);
    }
    assert.deepEqual(server.traffic,[]);
    assert.deepEqual(await run({host,port,approvedTarget}),{preset:'android-sdk',value:'34'});
    assert.deepEqual(server.traffic,['auth:2','shell,v2,raw:getprop ro.build.version.sdk']);
  }finally{
    for(const [name,value] of Object.entries(previous)){
      if(value===undefined)delete process.env[name]; else process.env[name]=value;
    }
    await server.close();
    await rm(dir,{recursive:true,force:true});
  }
});
