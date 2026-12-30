/**
 * Apertelis rc.2 — reproducible offline workflow (synthetic data only).
 * Copy into tests/e2e/portfolio-case.mjs of the pinned checkout.
 * Run after npm ci --ignore-scripts --no-audit --no-fund and npm run build.
 * Set PORTFOLIO_EVIDENCE to a new directory outside the tracked repository.
 * This is HTTP testing of the actual production app; not a rendered UI test.
 */
import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { join, resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { localApp } from '../support/local-app.mjs';

const evidence = resolve(process.env.PORTFOLIO_EVIDENCE ?? '../apertelis-case-evidence');
mkdirSync(evidence, { recursive: true });
const app = localApp(), a = app.client(), b = app.client();
const criteria = [];
function pass(name, details) { criteria.push({name,result:'PASS',details}); console.log('PASS '+name); }
const title = 'Observatorio de montaña';
const prompt = 'Un observatorio minimalista sobre una montaña al anochecer';
const tag = 'portfolio-demo';
async function req(client,path,settings={},expected=200) {
  const res = await client.request(path,settings);
  assert.equal(res.status,expected,path);
  return res;
}
const json = async (client,path,settings={},expected=200) => (await req(client,path,settings,expected)).json();
function parseSSE(raw) {
  return raw.split('\n\n').map(block=>{
    const event=block.split('\n').find(line=>line.startsWith('event:'))?.slice(6).trim();
    const data=block.split('\n').filter(line=>line.startsWith('data:')).map(line=>line.slice(5).trim()).join('\n');
    return data?{event,data:JSON.parse(data)}:null;
  }).filter(Boolean);
}
try {
  app.migrate();
  await app.start();
  const home=await req(a,'/');
  assert.match(home.headers.get('content-type'),/text\/html/);
  assert.match(await home.text(),/Apertelis/);
  assert.equal(home.headers.get('x-content-type-options'),'nosniff');
  const profile=(await json(a,'/api/me')).user;
  assert.equal(profile.tokensRemaining,100);
  assert.equal(profile.chatSimulated,true); assert.equal(profile.imageSimulated,true);
  await json(b,'/api/me');
  pass('01 Entry point and clean mock session',{htmlStatus:home.status,startingLocalCredits:100,chatSimulated:true,imageSimulated:true});

  const stream=await req(a,'/api/chat',{method:'POST',json:{message:'Organiza en una lista una idea visual de un observatorio de montaña.',stream:true,mode:'general'}});
  assert.match(stream.headers.get('content-type'),/text\/event-stream/);
  const events=parseSSE(await stream.text());
  assert.equal(events[0].event,'meta');
  assert.ok(events.some(e=>e.event==='delta'));
  const done=events.find(e=>e.event==='done')?.data;
  assert.ok(done); assert.equal(done.simulated,true); assert.equal(done.tokensRemaining,90);
  assert.equal((await json(a,'/api/conversations?summary=1')).conversations.length,1);
  pass('02 SSE completion and persistent conversation',{meta:true,deltaCount:events.filter(e=>e.event==='delta').length,done:true,localCredits:90,conversations:1,simulated:true});

  const template=(await json(a,'/api/prompts',{method:'POST',json:{title,category:'imagine',prompt,tags:[tag]}},201)).prompt;
  assert.equal(template.prompt,prompt); assert.equal(template.category,'imagine');
  assert.equal((await json(a,'/api/prompts')).prompts.length,1);
  pass('03 Reusable Imagine template',{title,category:'imagine',tags:[tag]});

  const settings={method:'POST',headers:{'idempotency-key':'portfolio-observatory-key'},json:{prompt:template.prompt,style_preset:'general',workflow:'fast',operation:'txt2img',width:1024,height:1024,seed:42}};
  const first=await json(a,'/api/image-jobs',settings,202);
  const repeated=await json(a,'/api/image-jobs',settings,202);
  assert.equal(first.id,repeated.id);
  let jobs, job;
  for(let i=0;i<100;i++){
    jobs=await json(a,'/api/image-jobs');
    job=jobs.jobs.find(row=>row.id===first.id);
    if(job?.status==='completed') break;
    assert.notEqual(job?.status,'failed',job?.error);
    await delay(50);
  }
  assert.equal(job?.status,'completed'); assert.equal(jobs.jobs.length,1);
  assert.equal(jobs.tokensRemaining,65);
  assert.equal(job.result.simulated,true); assert.equal(job.result.width,1024); assert.equal(job.result.height,1024);
  assert.equal(job.result.seed,42);
  const gallery=await json(a,'/api/gallery');
  assert.equal(gallery.images.length,1); const img=gallery.images[0];
  assert.equal(img.metadata.parameters.prompt,prompt);
  assert.equal(img.metadata.result.simulated,true);
  const pngRes=await req(a,img.url);
  assert.match(pngRes.headers.get('content-type'),/image\/png/);
  const bytes=Buffer.from(await pngRes.arrayBuffer());
  assert.equal(bytes.subarray(0,8).toString('hex'),'89504e470d0a1a0a');
  assert.equal(bytes.readUInt32BE(16),1024); assert.equal(bytes.readUInt32BE(20),1024);
  const pngHash=createHash('sha256').update(bytes).digest('hex');
  writeFileSync(join(evidence,'mock-output.png'),bytes);
  pass('04 Synthetic queue and idempotent retry',{jobs:1,images:1,duplicateRequestSameJob:true,localCredits:65,simulated:true,width:1024,height:1024,seed:42,pngSha256:pngHash});

  await json(a,'/api/gallery',{method:'PATCH',json:{id:img.id,favorite:true,tags:[tag]}});
  const marked=(await json(a,'/api/gallery')).images[0];
  assert.equal(marked.favorite,true); assert.deepEqual(marked.tags,[tag]);
  assert.equal((await json(b,'/api/gallery')).images.length,0);
  assert.equal((await json(b,'/api/prompts')).prompts.length,0);
  assert.equal((await json(b,'/api/conversations?summary=1')).conversations.length,0);
  assert.equal((await req(b,img.url,{},404)).status,404);
  assert.equal((await req(b,'/api/gallery',{method:'PATCH',json:{id:img.id,favorite:false}},404)).status,404);
  pass('05 Owner-isolated gallery, template and conversation',{favorite:true,tags:[tag],secondGuestImages:0,secondGuestPrompts:0,secondGuestConversations:0,secondGuestImageStatus:404,secondGuestPatchStatus:404});

  await app.stop(); await app.start();
  const restored=(await json(a,'/api/gallery')).images;
  assert.equal(restored.length,1); assert.equal(restored[0].id,img.id);
  assert.equal(restored[0].favorite,true); assert.deepEqual(restored[0].tags,[tag]);
  assert.equal((await json(a,'/api/prompts')).prompts.length,1);
  assert.equal((await json(a,'/api/conversations?summary=1')).conversations.length,1);
  assert.equal((await json(a,'/api/me')).user.tokensRemaining,65);
  const restoredBytes=Buffer.from(await (await req(a,restored[0].url)).arrayBuffer());
  assert.equal(createHash('sha256').update(restoredBytes).digest('hex'),pngHash);
  pass('06 Restart persistence',{sameImage:true,samePngHash:true,templateCount:1,conversationCount:1,localCredits:65,favorite:true,tags:[tag]});

  const diag=await json(a,'/api/providers?diagnose=1');
  assert.equal(diag.chat.simulated,true); assert.equal(diag.image.simulated,true);
  const secrets=diag.environment.filter(e=>/API_KEY/.test(e.key));
  assert.ok(secrets.length>=4); assert.equal(secrets.every(e=>e.set===false && !('value' in e)),true);
  pass('07 Provider diagnostics',{chatSimulated:true,imageSimulated:true,apiKeyCount:secrets.length,apiKeyValuesReturned:0,configuredApiKeys:0});
  writeFileSync(join(evidence,'case-result.json'),JSON.stringify({
    release:'v1.0.0-rc.2',mode:'offline/mock',node:process.version,criteria,
    limits:'Synthetic chat and PNG; not real model/GPU inference. HTTP entry point and API tested; not rendered UI, not manual Windows acceptance. Explicit mock mode; no independently captured network trace.'
  },null,2)+'\n');
  console.log('CASE PASS: '+criteria.length+' criteria');
} finally { await app.dispose(); }
