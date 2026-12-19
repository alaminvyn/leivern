import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { startPreview } from '../preview.mjs';

const chrome = process.env.LEIVERN_CHROME || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const proof = process.env.LEIVERN_TEST_PROOF;
assert(proof, 'Set LEIVERN_TEST_PROOF to a private test proof');
const root = await mkdtemp(join(tmpdir(), 'leivern-browser-'));
const screenshots = new URL('../.leivern-private/stage-05-screenshots/', import.meta.url);
await mkdir(screenshots, { recursive:true, mode:0o700 });
const server = await startPreview(0);
const base = 'http://127.0.0.1:' + server.address().port;
const delay = ms => new Promise(resolve => setTimeout(resolve, ms));
async function waitFor(callback) {
  for (let i = 0; i < 150; i++) {
    try { const result = await callback(); if (result) return result; } catch {}
    await delay(100);
  }
  throw Error('Browser condition did not complete');
}
const browser = spawn(chrome, ['--headless=new','--remote-debugging-port=0','--no-first-run',
  '--no-default-browser-check','--disable-background-networking','--disable-sync',
  '--user-data-dir=' + root,'about:blank'], {stdio:'ignore'});
let ws;
try {
  const port = (await waitFor(() => readFile(join(root,'DevToolsActivePort'),'utf8'))).split('\n')[0];
  const target = await (await fetch('http://127.0.0.1:' + port + '/json/new?about:blank', {method:'PUT'})).json();
  ws = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((resolve, reject) => { ws.onopen = resolve; ws.onerror = reject; });
  let seq = 0;
  const pending = new Map();
  const exceptions = [];
  ws.onmessage = event => {
    const message = JSON.parse(event.data);
    if (message.method === 'Runtime.exceptionThrown') exceptions.push(message.params.exceptionDetails.text);
    const handle = pending.get(message.id);
    if (handle) {
      pending.delete(message.id);
      if (message.error) handle.reject(Error(message.error.message));
      else handle.resolve(message.result);
    }
  };
  const call = (method, params = {}) => new Promise((resolve, reject) => {
    const id = ++seq;
    pending.set(id, {resolve,reject});
    ws.send(JSON.stringify({id,method,params}));
  });
  async function evaluate(expression) {
    const result = await call('Runtime.evaluate',{expression,returnByValue:true});
    if (result.exceptionDetails) throw Error('Browser expression failed');
    return result.result.value;
  }
  const content = id => evaluate('document.getElementById(' + JSON.stringify(id) + ').textContent');
  async function dimensions(width, height, mobile = false) {
    await call('Emulation.setDeviceMetricsOverride',{width,height,deviceScaleFactor:1,mobile});
  }
  async function navigate(url) {
    const navigation = await call('Page.navigate',{url});
    if (navigation.errorText) throw Error('Navigation error: ' + navigation.errorText);
    await waitFor(() => evaluate('location.href === ' + JSON.stringify(url) + ' && document.readyState === "complete"'));
  }
  async function screenshot(file, transparent = false, full = false) {
    if (transparent) await call('Emulation.setDefaultBackgroundColorOverride',{color:{r:0,g:0,b:0,a:0}});
    const clip = full ? { x:0, y:0, width: await evaluate('document.documentElement.clientWidth'),
      height: await evaluate('document.documentElement.scrollHeight'), scale:1 } : undefined;
    const result = await call('Page.captureScreenshot',{format:'png',captureBeyondViewport:full,fromSurface:true,clip});
    const target = file.startsWith('../assets/') ? new URL(file, import.meta.url) : new URL(file, screenshots);
    await writeFile(target, Buffer.from(result.data,'base64'), {mode:0o600});
    if (transparent) await call('Emulation.setDefaultBackgroundColorOverride');
  }

  await call('Runtime.enable');
  await call('Page.enable');
  await dimensions(1440,1000);
  assert.equal((await fetch(base)).status, 200);
  await navigate(base + '/');
  await waitFor(() => evaluate('Boolean(window.ethers && document.getElementById("example"))'));
  assert.equal(await content('evidence-title'), 'Import a passport');
  assert(await evaluate('document.querySelector("#export").disabled'));
  await evaluate('document.querySelector("#lei").value="invalid"; document.querySelector("#lookup-form").requestSubmit()');
  await waitFor(async () => (await content('lookup-message')).includes('20-character'));
  await evaluate('document.querySelector("#example").click()');
  await waitFor(async () => !(await content('lookup-message')).includes('Looking up'));
  const live = await content('lookup-message');
  assert.equal(live, 'Record found in GLEIF.');
  assert((await content('record')).includes('unsigned'));
  await screenshot('desktop.png');

  const { root: doc } = await call('DOM.getDocument');
  const { nodeId } = await call('DOM.querySelector',{nodeId:doc.nodeId,selector:'#proof-file'});
  await call('DOM.setFileInputFiles',{nodeId,files:[proof]});
  await waitFor(async () => (await content('evidence-title')) === 'Signature verified');
  assert((await content('claims')).includes('Société Générale'));
  assert(await evaluate('!document.querySelector("#export").disabled'));
  await evaluate('document.querySelector("#policy-select").value="de"; document.querySelector("#policy-select").dispatchEvent(new Event("change"))');
  assert((await content('rules')).includes('Germany'));
  await screenshot('evidence.png',false,true);

  const downloadPath = join(root,'download');
  await mkdir(downloadPath);
  await call('Page.setDownloadBehavior',{behavior:'allow',downloadPath});
  await evaluate('document.querySelector("#export").click()');
  const exported = await waitFor(() => readFile(join(downloadPath,'leivern-529900W18LQJJN6SJ336.json'),'utf8'));
  assert.equal(JSON.parse(exported).schema,'leivern.passport.v1');
  const damaged = JSON.parse(exported);
  damaged.attestation.timestamp++;
  const damagedFile = join(root,'invalid.json');
  await writeFile(damagedFile, JSON.stringify(damaged));
  await call('DOM.setFileInputFiles',{nodeId,files:[damagedFile]});
  await waitFor(async () => (await content('evidence-title')) === 'Evidence could not be verified');
  assert(await evaluate('document.querySelector("#export").disabled && document.querySelector("#evidence").hidden'));
  await call('DOM.setFileInputFiles',{nodeId,files:[proof]});
  await waitFor(async () => (await content('evidence-title')) === 'Signature verified');

  await dimensions(390,844,true);
  await delay(180);
  assert(await evaluate('document.documentElement.scrollWidth === 390'));
  await screenshot('mobile.png',false,true);
  await dimensions(96,96);
  await navigate(base + '/assets/mark.svg');
  await screenshot('../assets/mark.png',true);
  await dimensions(392,96);
  await navigate(base + '/assets/wordmark.svg');
  await screenshot('../assets/wordmark.png',true);
  assert.deepEqual(exceptions, []);
  console.log('PASS: production build, live GLEIF fetch, genuine proof import, policy switch, export, tamper rejection, 390 px layout and brand PNG rendering.');
} finally {
  ws?.close();
  server.close();
  browser.kill();
  await delay(400);
  await rm(root,{recursive:true,force:true}).catch(() => {});
}
