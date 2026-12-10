import assert from 'node:assert/strict';
import {EventEmitter} from 'node:events';
import {test} from 'node:test';
import {Answers,discover,discoveryHandler} from '../dist/discovery.js';

const type='_adb._tcp.local';
const tls='_adb-tls-connect._tcp.local';
const record=(name,type,data,ttl=60)=>({name,type,data,ttl});
const fixture={
  answers:[record(type,'PTR','Test unit.'+type),record(tls,'PTR','A TLS fixture.'+tls),
    record(type,'PTR','No address.'+type),record(type,'PTR','Retired.'+type,0)],
  additionals:[
    record('Test unit.'+type,'SRV',{target:'Bench.local',port:5533}),
    record('Bench.local','A','192.168.55.10'),record('Bench.local','A','192.168.55.10'),
    record('Bench.local','A','8.8.8.8'),record('Bench.local','A','127.0.0.1'),
    record('A TLS fixture.'+tls,'SRV',{target:'Other.local',port:32500}),record('Other.local','A','10.7.0.12'),
    record('Unadvertised.'+type,'SRV',{target:'Third.local',port:5555}),record('Third.local','A','10.7.0.7'),
    record('Retired.'+type,'SRV',{target:'Third.local',port:5555}),
  ],
};
const expected=[
  {name:'Test unit',host:'192.168.55.10',port:5533,mode:'legacy'},
  {name:'A TLS fixture',host:'10.7.0.12',port:32500,mode:'tls'},
];

test('assemble only advertised local candidates without assuming time or answer order',()=>{
  const answers=new Answers();
  answers.ingest({additionals:fixture.additionals});
  assert.deepEqual(answers.candidates(),[]);
  answers.ingest({answers:fixture.answers});
  assert.deepEqual(answers.candidates(),expected);
  assert.deepEqual(answers.followup(),[{name:'no address.'+type,type:'SRV'}]);
});

class FakeMulticast extends EventEmitter{
  questions=[];
  destroyed=false;
  query(questions,cb){
    this.questions.push(questions);
    if(this.questions.length===1)this.emit('response',fixture);
    cb();
  }
  destroy(){this.destroyed=true;}
}
test('search sends only ADB mDNS questions and closes without opening a TCP socket',async()=>{
  const socket=new FakeMulticast();
  assert.deepEqual(await discover(new AbortController().signal,()=>socket),expected);
  assert.deepEqual(socket.questions[0],[{name:type,type:'PTR'},{name:tls,type:'PTR'}]);
  assert(socket.questions.slice(1).every(xs=>xs.every(q=>q.name==='no address.'+type&&q.type==='SRV')));
  assert(socket.destroyed);
});
test('abort promptly closes an in-flight search',async()=>{
  const socket=new FakeMulticast();
  const controller=new AbortController();
  const search=discover(controller.signal,()=>socket);
  controller.abort(new Error('cancelled test'));
  await assert.rejects(search,/cancelled test/);
  assert(socket.destroyed);
});
test('owner-route handler requires empty explicit POST and rejects overlap',async()=>{
  let resolve,pings=0;
  const handle=discoveryHandler(async()=>{pings++;return await new Promise(r=>{resolve=r;});});
  const call=(method,headers={},body)=>handle(new Request('http://localhost/api/adwb/discover',{method,headers,body}));
  assert.equal((await call('GET')).status,400);
  assert.equal((await call('POST')).status,400);
  assert.equal((await call('POST',{'X-ADWB-Discover':'1'},'not empty')).status,400);
  assert.equal(pings,0);
  const pending=call('POST',{'X-ADWB-Discover':'1'});
  assert.equal((await call('POST',{'X-ADWB-Discover':'1'})).status,429);
  resolve(expected);
  const response=await pending;
  assert.equal(response.headers.get('cache-control'),'no-store');
  assert.deepEqual(await response.json(),{candidates:expected});
  assert.equal(pings,1);
});
