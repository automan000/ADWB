// Standard Harness headless profile + local scripted LLM + RSA-authenticated loopback adbd.
import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {once} from 'node:events';
import {spawn} from 'node:child_process';
import {generateKeyPairSync} from 'node:crypto';
import {mkdtemp,writeFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {resolve,join} from 'node:path';
import {mockAdbd} from '../test/mock-adbd.mjs';

const dsh=process.argv[2];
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
      sawResult=JSON.stringify(result.content).includes('34');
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
    '- insert:','    - id: agent-adb-toolkit','      name: '+JSON.stringify(resolve('dist/dsh-plugin.js')),
    '- id: llm-pi-ai','  config:','    providers:','      fixture:',
    '        apiKeyEnv: ADB_FIXTURE_API_KEY','        api: openai-completions',
    '        baseURL: http://127.0.0.1:'+http.address().port+'/v1',
    '        models:','          - id: fixture-model','- id: agent-default-model',
    '  config:','    provider: fixture','    model: fixture-model','',
  ].join('\n'));
  // Intentionally do not inherit model-service credentials or proxy settings.
  const env={PATH:process.env.PATH,HOME:dir,DSH_HOME:join(dir,'dsh'),AGENT_ADB_CONFIG:device,ADB_FIXTURE_API_KEY:'synthetic-local-only'};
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
}finally{
  await mock.close();
  http.closeAllConnections();
  await new Promise(resolve=>http.close(resolve));
  await rm(dir,{recursive:true,force:true});
}
