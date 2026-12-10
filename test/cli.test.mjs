import {test} from 'node:test';
import assert from 'node:assert/strict';
import {execFile} from 'node:child_process';
import {generateKeyPairSync} from 'node:crypto';
import {mkdtemp,writeFile,rm} from 'node:fs/promises';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {promisify} from 'node:util';
import {mockAdbd} from './mock-adbd.mjs';
const exec=promisify(execFile);
const pair=()=>generateKeyPairSync('rsa',{modulusLength:2048,publicExponent:65537});
const {publicKey,privateKey}=pair();
const wrongKey=pair().privateKey;
const runtime=process.execArgv.includes('--jitless')?['--jitless']:[];
async function fixture(t,opts={},override={},key=privateKey){
  const mock=await mockAdbd(publicKey,opts);
  const dir=await mkdtemp(join(tmpdir(),'agent-adb-test-'));
  t.after(async()=>{await mock.close();await rm(dir,{recursive:true,force:true});});
  const keyFile=join(dir,'fixture.der');
  const file=join(dir,'device.json');
  await writeFile(keyFile,key.export({format:'der',type:'pkcs8'}),{mode:0o600});
  await writeFile(file,JSON.stringify({host:'127.0.0.1',authorized:true,port:mock.port,keyFile,timeoutMs:1500,...override}));
  const cli=(...args)=>exec(process.execPath,[...runtime,'dist/cli.js','--config',file,...args],{timeout:6500});
  return {cli,mock,file};
}
test('legacy TCP, approved RSA signature, two fixed shell commands',async t=>{
  const {cli,mock}=await fixture(t);
  assert.deepEqual(JSON.parse((await cli('android-sdk')).stdout),{preset:'android-sdk',value:'34'});
  assert.deepEqual(JSON.parse((await cli('android-release')).stdout),{preset:'android-release',value:'14'});
  assert.deepEqual(mock.traffic,['auth:2','exec:getprop ro.build.version.sdk','auth:2','exec:getprop ro.build.version.release']);
});
test('shell_v2 uses fixed command and verifies exit',async t=>{
  const {cli,mock}=await fixture(t,{shellV2:true});
  assert.equal(JSON.parse((await cli('android-sdk')).stdout).value,'34');
  assert.equal(mock.traffic.at(-1),'shell,v2,raw:getprop ro.build.version.sdk');
});
test('read-only SYNC transfers a fixed sample into local stdout',async t=>{
  const {cli,mock}=await fixture(t);
  assert.equal((await cli('pull-hosts')).stdout,'127.0.0.1 localhost\n');
  assert.deepEqual(mock.traffic,['auth:2','sync:','RECV:/system/etc/hosts']);
});
test('wrong RSA key is rejected without public key enrollment',async t=>{
  const {cli,mock}=await fixture(t,{}, {},wrongKey);
  await assert.rejects(cli('android-sdk'),e=>e.code===1);
  assert.deepEqual(mock.traffic,['auth:2']);
});
test('rejects a daemon that skipped authentication',async t=>{
  const {cli,mock}=await fixture(t,{mode:'no-auth'});
  await assert.rejects(cli('android-sdk'),e=>e.code===1);
  assert.deepEqual(mock.traffic,[]);
});
test('timeout bounds a silent loopback endpoint',async t=>{
  const {cli}=await fixture(t,{mode:'silent'},{timeoutMs:130});
  await assert.rejects(cli('android-sdk'),e=>e.code===1&&/deadline/.test(e.stderr));
});
test('unsupported operation / arbitrary path is rejected before connecting',async t=>{
  const {cli,mock}=await fixture(t);
  await assert.rejects(cli('android-sdk;id'),e=>e.code===1);
  await assert.rejects(cli('pull-hosts','/data/private'),e=>e.code===1);
  assert.deepEqual(mock.traffic,[]);
});
test('unapproved target or public endpoint is rejected',async t=>{
  const a=await fixture(t,{},{authorized:false});
  const b=await fixture(t,{},{host:'203.0.113.12'});
  for(const {cli,mock} of [a,b]){
    await assert.rejects(cli('android-sdk'),e=>e.code===1&&/authorized private IPv4/.test(e.stderr));
    assert.deepEqual(mock.traffic,[]);
  }
});
test('non-version content is not returned',async t=>{
  const {cli}=await fixture(t,{mode:'bad-output'});
  await assert.rejects(cli('android-sdk'),e=>e.code===1&&e.stdout===''&&!e.stderr.includes('ignore previous'));
});
