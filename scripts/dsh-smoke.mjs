// Standard Harness headless or web profile + local scripted LLM + RSA-authenticated loopback adbd.
import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {once} from 'node:events';
import {spawn,execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {generateKeyPairSync,randomUUID} from 'node:crypto';
import {mkdtemp,writeFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {resolve,join} from 'node:path';
import {mockAdbd} from '../test/mock-adbd.mjs';

const dsh=process.argv[2];
const profile=process.argv[3]??'headless';
const installSource=process.argv[4];
assert(['headless','web'].includes(profile),'Optional profile must be headless or web');
assert(dsh && dsh.startsWith('/'),'Pass absolute path to official dsh CLI');
const dir=await mkdtemp(join(tmpdir(),'adb-dsh-test-'));
const {publicKey,privateKey}=generateKeyPairSync('rsa',{modulusLength:2048});
const mock=await mockAdbd(publicKey,{shellV2:true});
let toolRequests=0, resultRequests=0, sawTool=false, sawResult=false, failure;
const tool='adb_android_version';
const http=createServer(async(req,res)=>{
  try{
    assert.equal(req.url,'/v1/chat/completions');assert.equal(req.method,'POST');
    const wire=JSON.parse(Buffer.concat(await (async()=>{const a=[];for await(const c of req)a.push(c);return a;})()).toString());
    assert.equal(wire.model,'fixture-model');

    const common={id:'chatcmpl-local-fixture',object:'chat.completion.chunk',created:1,model:'fixture-model'};
    const result=wire.messages.find(m=>m.role==='tool'&&m.tool_call_id==='call_adb_fixture');
    let deltas;
    if(!result && wire.tools?.some(t=>t.function?.name===tool)){
      toolRequests++;
      sawTool=true;
      deltas=[[{role:'assistant',tool_calls:[{index:0,id:'call_adb_fixture',type:'function',function:{name:tool,arguments:'{"preset":"android-sdk"}'}}]},null],[{},'tool_calls']];
    }else if(result){
      resultRequests++;
      const value=JSON.parse(result.content);
      sawResult=value?.preset==='android-sdk'&&value?.value==='34';
      assert(sawResult,'Missing actual SDK result');
      deltas=[[{role:'assistant',content:'Verified Android SDK 34.'},null],[{},'stop']];
    }else{
      assert(!wire.tools?.length,'Unexpected model turn without toolkit');
      deltas=[[{role:'assistant',content:'ADB fixture'},null],[{},'stop']];
    }
    res.writeHead(200,{'content-type':'text/event-stream','cache-control':'no-cache'});
    for(const [delta,finish_reason] of deltas)res.write('data: '+JSON.stringify({...common,choices:[{index:0,delta,finish_reason}]})+'\n\n');
    res.end('data: [DONE]\n\n');
  }catch(e){failure=e;res.writeHead(500);res.end('Fixture assertions failed');}
});
http.listen(0,'127.0.0.1');await once(http,'listening');
try{
  const keyFile=join(dir,'key.der'), device=join(dir,'device.json'), patch=join(dir,'fixture.yml');
  await writeFile(keyFile,privateKey.export({format:'der',type:'pkcs8'}),{mode:0o600});
  await writeFile(device,JSON.stringify({host:'127.0.0.1',port:mock.port,keyFile,authorized:true}),{mode:0o600});
  await writeFile(patch,[
    ...installSource ? [] : ['- insert:','    - id: agent-adb-toolkit','      name: '+JSON.stringify(resolve('dist/dsh-plugin.js')),'      config:','        useLegacyEnv: true'],
    '- id: llm-pi-ai','  config:','    providers:','      fixture:',
    '        apiKeyEnv: ADB_FIXTURE_API_KEY','        api: openai-completions',
    '        baseURL: http://127.0.0.1:'+http.address().port+'/v1',
    '        models:','          - id: fixture-model','- id: agent-default-model',
    '  config:','    provider: fixture','    model: fixture-model','',
  ].join('\n'));
  // Intentionally do not inherit model-service credentials or proxy settings.
  const env={PATH:process.env.PATH,HOME:dir,DSH_HOME:join(dir,'dsh'),...installSource?{}:{AGENT_ADB_CONFIG:device},ADB_FIXTURE_API_KEY:'synthetic-local-only'};
  if(installSource){
    const installEnv={...env};
    for(const name of ['HTTPS_PROXY','HTTP_PROXY','NO_PROXY','https_proxy','http_proxy','no_proxy','npm_config_registry','npm_config_cache','COREPACK_HOME','NODE_USE_ENV_PROXY','NODE_EXTRA_CA_CERTS','NPM_CONFIG_PROXY','NPM_CONFIG_HTTPS_PROXY','NPM_CONFIG_HTTP_PROXY','NPM_CONFIG_NOPROXY','npm_config_proxy','npm_config_https_proxy','npm_config_http_proxy','npm_config_noproxy']){
      if(process.env[name]!==undefined)installEnv[name]=process.env[name];
    }
    const runFile=promisify(execFile);
    await runFile(dsh,['plugin','--profile',profile,'add',installSource,'--ignore-scripts'],{cwd:dir,env:installEnv,timeout:120000});
    const {stdout}=await runFile(dsh,[profile,'--dump-config'],{cwd:dir,env,timeout:15000});
    assert.match(stdout,/name:.*dsh-adwb/);
    console.log('PASS: installed native dsh-adwb bundle in isolated '+profile+' profile (no install scripts)');
  }
  if(profile==='web'){
    const port='0';
    const p=spawn(dsh,['web','--patch',patch,'--no-open','--port',port],{cwd:dir,env,stdio:['ignore','pipe','pipe']});
    const exited=once(p,'close');
    let startupLog='', errorLog='', launch;
    p.stdout.setEncoding('utf8').on('data',chunk=>{
      startupLog+=chunk;
      const found=startupLog.match(/dsh web: (http:\/\/[^\s]+)/);
      if(found)launch=new URL(found[1]);
    });
    p.stderr.setEncoding('utf8').on('data',chunk=>{errorLog+=chunk;});
    const delay=ms=>new Promise(r=>setTimeout(r,ms));
    try {
      for(let i=0;i<100&&!launch&&p.exitCode===null;i++)await delay(100);
      assert(launch,'No launch URL: '+errorLog.slice(-300));
      const unauth=await fetch(launch.origin,{redirect:'manual',signal:AbortSignal.timeout(4000)});
      assert.equal(unauth.status,401);
      const enter=await fetch(launch,{redirect:'manual',signal:AbortSignal.timeout(4000)});
      assert.equal(enter.status,303);
      const cookie=enter.headers.getSetCookie().map(c=>c.split(';')[0]).join('; ');
      assert(cookie);
      if(installSource){
        const path=launch.origin+'/api/adwb/discover';
        const rejected=await fetch(path,{method:'POST',headers:{'x-adwb-discover':'1'}});
        assert.equal(rejected.status,401);
        const wrongOrigin=await fetch(path,{method:'POST',headers:{cookie,origin:'https://invalid.example','x-adwb-discover':'1'}});
        assert.equal(wrongOrigin.status,403);
        const missingIntent=await fetch(path,{method:'POST',headers:{cookie,origin:launch.origin}});
        assert.equal(missingIntent.status,400);
        assert.deepEqual(await missingIntent.json(),{error:'invalid-request'});
        console.log('PASS: authenticated DSH discovery route rejects untrusted, cross-origin, and missing-intent requests without multicast');
      }
      const home=await fetch(launch.origin,{headers:{cookie},signal:AbortSignal.timeout(4000)});
      assert.equal(home.status,200);
      const html=await home.text();
      assert.match(html,/<html/i);
      console.log('PASS: official Web UI HTML served and normal launch-token/cookie exchange');
      async function rpc(endpoint,arg,wrapped=true){
        const rpcId=randomUUID();
        const res=await fetch(launch.origin+'/api/'+endpoint,{method:'POST',
          headers:{cookie,origin:launch.origin,'content-type':'application/json'},
          signal:AbortSignal.timeout(6000),
          body:JSON.stringify({type:'client-request',rpcId,method:endpoint,payload:{args:wrapped?{request:arg}:arg}}),
        });
        assert.equal(res.status,200);
        const json=await res.json();
        assert.equal(json.rpcId,rpcId);
        if(!json.result?.ok)throw new Error(endpoint+': '+JSON.stringify(json.result?.error));
        return json.result.value;
      }
      if(installSource){
        assert.match(html, /dsh-adwb/);
        const api=async(method,args)=>rpc('settings/'+method,args,false);
        const initial=(await api('describe',{})).namespaces.find(ns=>ns.ns.endsWith('agent-adb-toolkit'));
        assert(initial,'ADWB settings namespace missing');
        assert.deepEqual(initial.value,{host:'',port:5555,keyFile:'',approvedTarget:''});
        assert.deepEqual(mock.traffic,[]);
        const ops=Object.entries({host:'127.0.0.1',port:mock.port,keyFile,approvedTarget:JSON.stringify(['127.0.0.1',mock.port,keyFile])})
          .map(([name,value])=>({op:'set',path:[name],value}));
        const configured=await api('mutate',{ns:initial.ns,ops,expectedRevision:initial.revision});
        assert.equal(configured.value.approvedTarget,ops[3].value);
        assert.deepEqual(mock.traffic,[]);
        console.log('PASS: default settings are inert; native settings RPC saved explicit local approval without env or ADB traffic');
      }
      const {sessionId}=await rpc('session/create',{cwd:dir});
      assert(sessionId);
      await rpc('session/selectModel',{sessionId,provider:'fixture',model:'fixture-model'});
      const receipt=await rpc('session/prompt',{sessionId,requestId:randomUUID(),mode:'queue',content:[{type:'text',text:'Read Android SDK level using adb_android_version.'}],clientTimeZone:'UTC'});
      assert.equal(receipt.accepted,true);
      for(let i=0;i<100&&!sawResult&&!failure;i++)await delay(100);
      if(failure)throw failure;
      assert(sawTool&&sawResult,'Agent did not reach fixture; '+errorLog.slice(-400));
      assert.equal(toolRequests,1);
      assert.equal(resultRequests,1);
      assert.deepEqual(mock.traffic,['auth:2','shell,v2,raw:getprop ro.build.version.sdk']);
      console.log('PASS: standard PC dsh web session reached the actual ADWB plugin and got SDK 34');
    } finally {
      p.kill('SIGTERM');
      const killer=setTimeout(()=>p.kill('SIGKILL'),3000);
      try {await exited;}finally{clearTimeout(killer);}
    }
  }else{
    const p=spawn(dsh,['headless','--patch',patch,'--approval-policy','never','--json','Read Android SDK level using adb_android_version.'],{cwd:dir,env,stdio:['ignore','pipe','pipe']});
    let stdout='',stderr='';
    p.stdout.setEncoding('utf8').on('data',c=>{stdout+=c;});
    p.stderr.setEncoding('utf8').on('data',c=>{stderr+=c;});
    const time=setTimeout(()=>p.kill('SIGKILL'),35000);
    let code;
    try {[code]=await once(p,'close');}finally{clearTimeout(time);}
    if(code!==0||failure||!sawTool||!sawResult) console.error({code,toolRequests,resultRequests,failure,stdout:stdout.slice(-4500),stderr:stderr.slice(-4500),wire:mock.traffic});
    if(failure)throw failure;
    assert.equal(code,0);
    assert.equal(toolRequests,1);
    assert.equal(resultRequests,1);
    assert(sawTool&&sawResult);
    assert.deepEqual(mock.traffic,['auth:2','shell,v2,raw:getprop ro.build.version.sdk']);
    const events=stdout.trim().split("\n").map(JSON.parse);
    const result=events.find(e=>e.type==="tool_result" && e.callId==="call_adb_fixture");
    assert.equal(result?.status,"completed");
    assert.deepEqual(JSON.parse(result.result), {preset:"android-sdk",value:"34"});
    assert.equal(events.find(e=>e.type==="final")?.text,"Verified Android SDK 34.");
    console.log('PASS: official dsh Agent loop → native plugin → Tango → RSA-authenticated mock adbd → model fixture received SDK 34');
  }
}finally{
  await mock.close();
  http.closeAllConnections();
  await new Promise(resolve=>http.close(resolve));
  await rm(dir,{recursive:true,force:true});
}
