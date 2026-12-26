import { test } from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { createServer } from 'node:http';
import { DatabaseSync } from 'node:sqlite';
import { crc32, deflateSync } from 'node:zlib';
import { setTimeout as delay } from 'node:timers/promises';
import sharp from 'sharp';
import { localApp } from './support/local-app.mjs';

const signature = Buffer.from('89504e470d0a1a0a','hex');
const canary = 'SYNTHETIC-PROMPT-CANARY-NOT-PRIVATE';
function chunk(type,data=Buffer.alloc(0)) {
  const h=Buffer.alloc(8);h.writeUInt32BE(data.length);h.write(type,4);
  const c=Buffer.alloc(4);c.writeUInt32BE(crc32(Buffer.concat([Buffer.from(type),data])));
  return Buffer.concat([h,data,c]);
}
function syntheticPNG(mode='valid', width=1024, height=1024) {
  const h=Buffer.alloc(13);h.writeUInt32BE(width,0);h.writeUInt32BE(height,4);h[8]=8;h[9]=6;
  const row=Buffer.alloc(1+width*4);for(let x=0;x<width;x++){const i=1+x*4;row[i]=20;row[i+1]=80;row[i+2]=150;row[i+3]=x%256;}
  const raw=Buffer.concat(Array.from({length:height},()=>row)); const complete=deflateSync(raw);
  const data=mode==='invalid'?Buffer.from('not a zlib stream'):mode==='truncated'?complete.subarray(0,complete.length-6):complete;
  return Buffer.concat([signature,chunk('IHDR',h),chunk('tEXt',Buffer.from('prompt\0'+canary)),chunk('IDAT',data),chunk('IEND')]);
}
const valid=syntheticPNG(), bad=syntheticPNG('invalid'), late=syntheticPNG('truncated');
const oversizedHeader=Buffer.alloc(13);oversizedHeader.writeUInt32BE(6000,0);oversizedHeader.writeUInt32BE(6000,4);oversizedHeader[8]=8;oversizedHeader[9]=6;
const excessive=Buffer.concat([signature,chunk('IHDR',oversizedHeader),chunk('IDAT',deflateSync(Buffer.from([0,1,2,3,4]))),chunk('IEND')]);
const acTL=Buffer.alloc(8);acTL.writeUInt32BE(2,0);const unexpectedAnimation=Buffer.concat([valid.subarray(0,33),chunk('acTL',acTL),valid.subarray(33)]);
const params={prompt:'Synthetic blue landscape',workflow:'fast',style_preset:'general',width:1024,height:1024};

async function providerFixture() {
  let view=bad, submitted=0;
  const server=createServer(async(req,res)=>{
    const path=new URL(req.url,'http://127.0.0.1').pathname;
    for await(const part of req) { void part; /* consume only synthetic inputs */ }
    const send=(json,status=200)=>res.writeHead(status,{'content-type':'application/json'}).end(JSON.stringify(json));
    if(path==='/system_stats')return send({system:{comfyui_version:'synthetic-fixture'}});
    if(path==='/prompt')return send({prompt_id:`synthetic-png-${++submitted}`});
    if(path.startsWith('/history/')){const id=path.split('/').pop();return send({[id]:{status:{status_str:'success',completed:true},outputs:{'7':{images:[{filename:'fixture.png',subfolder:'',type:'output'}]}}}});}
    if(path==='/view')return res.writeHead(200,{'content-type':'image/png'}).end(view);
    if(path==='/queue')return send({queue_running:[],queue_pending:[]});
    return send({},404);
  }).listen(0,'127.0.0.1');await once(server,'listening');
  return {url:`http://127.0.0.1:${server.address().port}`,setView(bytes){view=bytes;},count(){return submitted;},async close(){server.closeAllConnections();await new Promise(r=>server.close(r));}};
}
async function isolatedLive(work) {
  const app=localApp(), provider=await providerFixture();const client=app.client();
  try {app.migrate();await app.start({LUMORA_CHAT_MODE:'mock',LUMORA_IMAGE_MODE:'live',COMFYUI_URL:provider.url});assert.equal((await client.request('/api/me')).status,200);await work(app,client,provider);}
  finally {try {await app.dispose();}finally{await provider.close();}}
}
const balance=async(client)=>(await (await client.request('/api/credits')).json()).tokensRemaining;
const gallery=async(client)=>(await (await client.request('/api/gallery')).json()).images;

test('live synchronous malformed IDAT and late truncated deflate fail with refund; valid alpha + original metadata survive',async()=>{
  // Reproduce header-only false positive before exercising the real HTTP gate.
  for(const image of [bad,late]) {const metadata=await sharp(image).metadata();assert.equal(metadata.width,1024);await assert.rejects(sharp(image,{failOn:'warning'}).raw().toBuffer());}
  await isolatedLive(async(app,client,provider)=>{
    for(const image of [bad,late,Buffer.from('synthetic non-image')]) {
      provider.setView(image);const response=await client.request('/api/imagine',{method:'POST',json:params});
      assert.equal(response.status,502);assert.equal(await balance(client),100);assert.equal((await gallery(client)).length,0);
    }
    const another=app.client();assert.equal((await another.request('/api/me')).status,200);
    for(const image of [excessive,unexpectedAnimation]){provider.setView(image);const response=await another.request('/api/imagine',{method:'POST',json:params});assert.equal(response.status,502);assert.equal(await balance(another),100);assert.equal((await gallery(another)).length,0);}
    provider.setView(valid);const ok=await client.request('/api/imagine',{method:'POST',json:params});assert.equal(ok.status,200);assert.equal(await balance(client),75);
    const images=await gallery(client);assert.equal(images.length,1);
    const share=await client.request(images[0].url);assert.equal(share.status,200);const safe=Buffer.from(await share.arrayBuffer());assert.equal(safe.includes(canary),false);
    assert.deepEqual(await sharp(safe).raw().toBuffer(),await sharp(valid).raw().toBuffer());
    const original=await client.request(images[0].url+'?original=1');assert.equal(original.status,200);assert.deepEqual(Buffer.from(await original.arrayBuffer()),valid);
    const db=new DatabaseSync(app.storagePath,{readOnly:true});try{assert.deepEqual(Buffer.from(db.prepare('SELECT png FROM images').get().png),valid);}finally{db.close();}
    assert.equal(provider.count(),6);
  });
});

test('durable live queue refunds invalid PNG once, keeps gallery empty and idempotent retry does not resubmit',async()=>isolatedLive(async(app,client,provider)=>{
  provider.setView(bad);const headers={'idempotency-key':'synthetic-corrupt-png-key'};
  const accepted=await client.request('/api/image-jobs',{method:'POST',headers,json:params});assert.equal(accepted.status,202);const {id}=await accepted.json();let terminal;
  for(let i=0;i<60;i++){
    const result=await client.request('/api/image-jobs');assert.equal(result.status,200);terminal=(await result.json()).jobs.find(j=>j.id===id);
    if(['failed','completed'].includes(terminal?.status))break;await delay(100);
  }
  assert.equal(terminal?.status,'failed');assert.equal(await balance(client),100);assert.equal((await gallery(client)).length,0);
  const retry=await client.request('/api/image-jobs',{method:'POST',headers,json:params});assert.equal(retry.status,202);assert.equal((await retry.json()).id,id);
  await delay(250);assert.equal(await balance(client),100);assert.equal((await gallery(client)).length,0);assert.equal(provider.count(),1);
  const db=new DatabaseSync(app.storagePath,{readOnly:true});try{const row=db.prepare('SELECT state, credit_held, image_id FROM image_jobs WHERE id=?').get(id);assert.equal(row.state,'failed');assert.equal(row.credit_held,0);assert.equal(row.image_id,null);}finally{db.close();}
}));

test('offline mock still produces valid PNG and commits exactly one local charge',async()=>{
  const app=localApp(),client=app.client();try{app.migrate();await app.start();assert.equal((await client.request('/api/me')).status,200);const result=await client.request('/api/imagine',{method:'POST',json:params});assert.equal(result.status,200);assert.equal(await balance(client),75);const images=await gallery(client);assert.equal(images.length,1);const response=await client.request(images[0].url);assert.equal(response.status,200);assert.ok((await sharp(Buffer.from(await response.arrayBuffer())).stats()).channels.length>0);}finally{await app.dispose();}
});
