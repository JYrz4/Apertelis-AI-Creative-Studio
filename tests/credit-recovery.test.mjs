import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { DatabaseSync } from 'node:sqlite';
import { setTimeout as delay } from 'node:timers/promises';
import { localApp } from './support/local-app.mjs';

const delta = 'data: {"choices":[{"delta":{"content":"partial"}}]}\n\n';
const done = 'data: [DONE]\n\n';
async function fixture(t, respond, preload) {
  const app = localApp();
  const server = createServer(async (req, res) => {
    let body = '';
    for await (const chunk of req) body += chunk;
    await respond(JSON.parse(body), res);
  });
  server.listen(0,'127.0.0.1');
  await once(server,'listening');
  const opts = { LUMORA_CHAT_MODE:'live', LUMORA_CHAT_PROVIDER:'openai-compatible',
    LOCAL_CHAT_URL:'http://127.0.0.1:'+server.address().port+'/v1', LOCAL_CHAT_MODEL:'fixture' };
  const sibling = localApp(app.storagePath.match(/(test-[a-f0-9]{12})\.sqlite$/)[1]);
  t.after(async () => {
    await sibling.stop();
    await app.dispose();
    server.closeAllConnections();
    await new Promise(resolve => server.close(resolve));
  });
  app.migrate();
  await app.start(opts, preload);
  const c=app.client();
  assert.equal((await c.request('/api/me')).status,200);
  return { app, sibling, c, opts };
}
const chat=(c,message,stream=true)=>c.request('/api/chat',{method:'POST',json:{message,stream}});
async function state(c) {
  const credits = await c.request('/api/credits');
  assert.equal(credits.status,200);
  const conversations = await c.request('/api/conversations?summary=1');
  assert.equal(conversations.status,200);
  return [(await credits.json()).tokensRemaining,(await conversations.json()).conversations.length];
}
async function drain(r){return (await r).text();}
function count(app) {
  const db=new DatabaseSync(app.storagePath,{readOnly:true});
  try {return Number(db.prepare('SELECT count(*) AS n FROM credit_reservations').get().n);} finally {db.close();}
}
function sql(app, statement) {
  const db=new DatabaseSync(app.storagePath);
  try {db.exec(statement);} finally {db.close();}
}
for(const [label,stream,sendDelta] of [['before first fragment',true,false],['after first fragment',true,true],['non-stream',false,false]]) {
  test('live crash recovery '+label, {timeout: 25_000}, async t=>{
    let reached;const upstream=new Promise(r=>reached=r);
    const {app,sibling,c,opts}=await fixture(t,async(body,res)=>{
      if(body.messages.at(-1).content==='peer success'){res.writeHead(200,{'content-type':'application/json'});res.end(JSON.stringify({choices:[{message:{content:'ok'}}]}));return;}
      if(sendDelta){res.writeHead(200,{'content-type':'text/event-stream'});res.write(delta);}
      reached();
    });
    let sawDelta;
    const clientDelta=new Promise(r=>sawDelta=r);
    const inFlight=chat(c,'crash',stream).then(async r=>{
      if(!sendDelta)return r.text();
      const reader=r.body.getReader(), decoder=new TextDecoder();
      let raw='';
      while(true){
        const {value,done}=await reader.read();
        if(done)break;
        raw+=decoder.decode(value,{stream:true});
        if(raw.includes('event: delta'))sawDelta();
      }
      return raw;
    }).catch(()=>null);
    await upstream;
    if(sendDelta)await Promise.race([clientDelta,new Promise((_,reject)=>{const timer=setTimeout(()=>reject(new Error('client delta missing')),3000);timer.unref();})]);
    assert.deepEqual(await state(c),[90,0]);assert.equal(count(app),1);
    // A second independent process opens the same store. It must not refund
    // the still-running first process, even for the same principal.
    await sibling.start(opts);
    const peer=sibling.client();
    for(const [k,v] of c.cookies)peer.cookies.set(k,v);
    assert.deepEqual(await state(peer),[90,0]);assert.equal(count(app),1);
    const other=sibling.client();await other.request('/api/me');
    assert.deepEqual(await state(other),[100,0]);
    const peerReply=await chat(peer,'peer success',false);
    assert.equal(peerReply.status,200);assert.deepEqual(await state(peer),[80,1]);assert.equal(count(app),1);
    await app.stop('SIGKILL');await inFlight;
    assert.deepEqual(await state(peer),[90,1]);assert.equal(count(app),0);
    await sibling.stop();await app.start(opts);assert.deepEqual(await state(c),[90,1]);
    assert.equal(count(app),0);
  });
}
test('failure after COMMIT but before SSE done keeps saved turn and charge', {timeout: 25_000}, async t=>{
  const {app,c,opts}=await fixture(t,async(body,res)=>{
    res.writeHead(200,{'content-type':'text/event-stream'});res.end(delta+done);
  },'./tests/support/credit-postcommit-crash.mjs');
  await chat(c,'crash after commit').then(r=>r.text()).catch(()=>null);
  await app.stop();await app.start(opts);
  assert.deepEqual(await state(c),[90,1]);assert.equal(count(app),0);
  await app.stop();await app.start(opts);assert.deepEqual(await state(c),[90,1]);
});
test('expired reservation is fenced from late persistence; no double refund', {timeout: 25_000}, async t=>{
  let reached,release;const upstream=new Promise(r=>reached=r), finish=new Promise(r=>release=r);
  const {app,c}=await fixture(t,async(body,res)=>{
    res.writeHead(200,{'content-type':'text/event-stream'});res.write(delta);reached();await finish;res.end(done);
  });
  const result=drain(chat(c,'late response'));
  await upstream;assert.deepEqual(await state(c),[90,0]);
  sql(app,'UPDATE credit_reservations SET lease_until=0');
  assert.deepEqual(await state(c),[100,0]);release();
  const raw=await result;assert.match(raw,/event: error/);assert.doesNotMatch(raw,/event: done/);
  assert.deepEqual(await state(c),[100,0]);assert.equal(count(app),0);
});
test('abandoned reservation from old period does not mint current-period credits', {timeout: 25_000}, async t=>{
  let reached;const upstream=new Promise(r=>reached=r);
  const {app,c,opts}=await fixture(t,async(body,res)=>{reached();});
  const result=chat(c,'old period',false).then(r=>r.text()).catch(()=>null);
  await upstream;assert.deepEqual(await state(c),[90,0]);
  sql(app,'UPDATE credit_reservations SET period=period-1; UPDATE credits SET balance=80');
  await app.stop('SIGKILL');await result;await app.start(opts);
  assert.deepEqual(await state(c),[80,0]);assert.equal(count(app),0);
});


test('regeneration crash refunds exactly once and preserves original turn', {timeout: 25_000}, async t=>{
  let reached;const upstream=new Promise(r=>reached=r);
  let requests=0;
  const {app,c,opts}=await fixture(t,async(body,res)=>{
    if(requests++===0){res.writeHead(200,{'content-type':'application/json'});res.end(JSON.stringify({choices:[{message:{content:'original'}}]}));}
    else reached();
  });
  const first=await chat(c,'initial',false);
  assert.equal(first.status,200);const data=await first.json();
  assert.deepEqual(await state(c),[90,1]);
  const pending=c.request('/api/chat/regenerate',{method:'POST',json:{conversationId:data.conversationId,messageId:data.assistantMessageId}}).then(r=>r.text()).catch(()=>null);
  await upstream;assert.deepEqual(await state(c),[80,1]);assert.equal(count(app),1);
  await app.stop('SIGKILL');await pending;await app.start(opts);
  assert.deepEqual(await state(c),[90,1]);assert.equal(count(app),0);
  const db=new DatabaseSync(app.storagePath,{readOnly:true});
  try {assert.equal(db.prepare('SELECT content FROM messages WHERE id=?').get(data.assistantMessageId).content,'original');}
  finally {db.close();}
});

test('a live owner renews its lease and a second process cannot reclaim it', {timeout: 30_000}, async t=>{
  let reached,release;const upstream=new Promise(r=>reached=r), finish=new Promise(r=>release=r);
  const {app,sibling,c,opts}=await fixture(t,async(body,res)=>{
    res.writeHead(200,{'content-type':'text/event-stream'});res.write(delta);reached();await finish;res.end(done);
  });
  const result=fetch(app.origin+'/api/chat',{method:'POST',headers:{origin:app.origin,'content-type':'application/json',cookie:Array.from(c.cookies.values()).join('; ')},
    body:JSON.stringify({message:'lease renewal',stream:true}),signal:AbortSignal.timeout(25_000)}).then(r=>r.text());
  await upstream;
  function lease(){
    const db=new DatabaseSync(app.storagePath,{readOnly:true});
    try{return Number(db.prepare('SELECT lease_until FROM credit_reservations').get()?.lease_until);}
    finally{db.close();}
  }
  const original=lease();assert.ok(original>Date.now());
  await sibling.start(opts);
  const peer=sibling.client();for(const [k,v] of c.cookies)peer.cookies.set(k,v);
  const deadline=Date.now()+19_000;
  while(lease()<=original && Date.now()<deadline)await delay(250);
  assert.ok(lease()>original,'active operation must renew the durable lease');
  assert.deepEqual(await state(peer),[90,0]);release();
  assert.match(await result,/event: done/);assert.deepEqual(await state(peer),[90,1]);assert.equal(count(app),0);
});
