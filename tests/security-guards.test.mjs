import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { request } from 'node:http';
import { crc32 } from 'node:zlib';
import { DatabaseSync } from 'node:sqlite';
import sharp from 'sharp';
import { localApp } from './support/local-app.mjs';

let app, guest, origin, cookies;
before(async () => {
  app = localApp();
  app.migrate();
  await app.start();
  guest = app.client();
  const res = await guest.request('/api/me');
  assert.equal(res.status, 200);
  origin = new URL(res.url).origin;
  cookies = Array.from(guest.cookies.values()).join('; ');
});
after(async () => { await app?.dispose(); });

function raw(path, { method = 'GET', headers = {}, body, chunked = false, target = origin, session = cookies, details = false } = {}) {
  return new Promise((resolve, reject) => {
    const url = new URL(path, target);
    const req = request(url, {method, headers:{...(session ? { cookie: session } : {}),
      ...(method === 'GET' ? {} : {origin: target}),
      ...(body && !chunked ? {'content-length':body.length} : {}),
      ...(body && chunked ? {'transfer-encoding':'chunked'} : {}), ...headers}}, res => {
      res.resume();
      res.on('end', () => resolve(details ? {status:res.statusCode,headers:res.headers} : res.statusCode));
    });
    req.on('error', reject);
    req.setTimeout(8000, () => req.destroy(new Error('QA request timeout')));
    req.end(body);
  });
}

test('Host no confiable se rechaza incluso con Origin coherente, sesión existente y UI estática', async () => {
  const port = new URL(origin).port;
  const hostname = 'qa.invalid:' + port; // resolved nowhere: raw HTTP uses the loopback origin
  const trustedHeaders = {host:'127.0.0.1:' + port, origin};
  assert.equal(await raw('/api/me',{headers:trustedHeaders}),200);
  assert.equal(await raw('/api/me',{headers:{host:'localhost:' + port,origin:'http://localhost:' + port}}),200);
  for (const path of ['/api','/api/me','/api/credits','/']) {
    assert.equal(await raw(path,{headers:{host:hostname,origin:'http://' + hostname,'sec-fetch-site':'same-origin'}}),403);
  }
  assert.equal(await raw('/api/me',{headers:{host:hostname,'x-forwarded-host':trustedHeaders.host}}),403);
  assert.equal(await raw('/api/me',{headers:{...trustedHeaders,origin:'http://qa.invalid:' + port}}),403);
});

const boundary = 'qa-multipart-boundary';
const type = 'multipart/form-data; boundary=' + boundary;
function part(name, mime, filename, content) {
  return Buffer.concat([Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="${name}"${filename ? `; filename="${filename}"` : ''}\r\n${mime ? `Content-Type: ${mime}\r\n` : ''}\r\n`),content,Buffer.from('\r\n')]);
}
function upload(parts, chunked = false) {
  return raw('/api/attachments',{method:'POST',headers:{'content-type':type},body:Buffer.concat([...parts,Buffer.from(`--${boundary}--\r\n`)]),chunked});
}
function countAttachments() {
  const db = new DatabaseSync(app.storagePath,{readOnly:true});
  try {return db.prepare('SELECT COUNT(*) AS n FROM attachments').get().n;}
  finally {db.close();}
}

test('multipart limite total y archivo: Content-Length y chunked, límites exactos y campos adicionales', async () => {
  const initial = countAttachments();
  const txt = n => part('file','text/plain','qa.txt',Buffer.alloc(n,65));
  const padding = n => part('padding',null,null,Buffer.alloc(n,65));
  assert.equal(await upload([txt(12), padding(5*1024*1024)]).catch(error=>{throw new Error('Content-Length bound request failed', {cause:error});}),413);
  assert.equal(await upload([txt(12), padding(5*1024*1024)],true).catch(error=>{throw new Error('chunked bound request failed', {cause:error});}),413);
  assert.equal(await upload([txt(12), padding(12)]),400);
  assert.equal(await upload([txt(256*1024)]),201);
  assert.equal(await upload([txt(256*1024+1)]),400);
  // A small valid PNG with a permitted ancillary text chunk padded to exactly 4 MiB.
  // This checks the encoded file boundary without high-pixel or malformed images.
  const png = await sharp({create:{width:16,height:16,channels:3,background:'#345678'}}).png().toBuffer();
  const target = 4*1024*1024;
  const payload = Buffer.alloc(target - png.length - 12, 65);
  payload.write('QA\0');
  const header = Buffer.alloc(8); header.writeUInt32BE(payload.length); header.write('tEXt',4);
  const checksum = Buffer.alloc(4); checksum.writeUInt32BE(crc32(Buffer.concat([header.subarray(4),payload])));
  const exact = Buffer.concat([png.subarray(0,png.length-12),header,payload,checksum,png.subarray(png.length-12)]);
  assert.equal(exact.length,target);
  const img = bytes => part('file','image/png','qa.png',bytes);
  assert.equal(await upload([img(exact)]),201);
  assert.equal(await upload([img(Buffer.concat([exact,Buffer.from([0])]))]),413);
  assert.equal(countAttachments(),initial+2);
});


test('origen HTTPS explícito de proxy privado se prueba sin conexión externa ni confianza en forwarded headers', async () => {
  const isolated = localApp();
  const configuredOrigin = 'https://private.example.test:8443';
  const trustedHost = 'private.example.test:8443';
  try {
    isolated.migrate();
    await isolated.start({ LUMORA_TRUSTED_ORIGIN: configuredOrigin });
    const target = isolated.origin;
    const valid = await raw('/api/me',{target,session:'',details:true,headers:{host:trustedHost,origin:configuredOrigin}});
    assert.equal(valid.status,200);
    assert.match((valid.headers['set-cookie'] || []).join(' '), /; Secure(?:;|$)/i);
    assert.equal(await raw('/api/me',{target,session:'',headers:{host:'qa.invalid:8443',origin:configuredOrigin,'x-forwarded-host':trustedHost,'x-forwarded-proto':'https'}}),403);
    assert.equal(await raw('/api/me',{target,session:'',headers:{host:trustedHost,origin:'http://' + trustedHost}}),403);
  } finally { await isolated.dispose(); }
});
