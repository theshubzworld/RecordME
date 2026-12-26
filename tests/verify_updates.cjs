// No network or installer execution. Run the production main-process handlers with isolated storage.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createHash } = require('node:crypto');
const { buildSync } = require('esbuild');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'recordme-updates-'));
const events = {}, ipc = {}, opened = [], pushed = [];
const app = {
  isPackaged:true, getVersion:()=>'1.3.2', getPath:()=>tmp, getAppPath:()=>tmp,
  commandLine:{appendSwitch(){}}, on:(name,fn)=>events[name]=fn,
  quit() { this.quitRequested = true; }, exit(code) { this.exitCode = code; }
};
const editor = { webContents: { mainFrame:{},send:(name,data)=>pushed.push([name,data]) },isDestroyed:()=>false };
const source = { sender:editor.webContents, senderFrame:editor.webContents.mainFrame };
const bytes = Buffer.from('Fixture data, never executable.');
const base = 'https://github.com/theshubzworld/RecordME/releases/download/v1.4.0/';
const name = 'Recordme.Setup.1.4.0.exe';
const good = {
  state:'uploaded', name, size:bytes.length, browser_download_url:base+name,
  digest:'sha256:'+createHash('sha256').update(bytes).digest('hex'),
};
let release = { tag_name:'v1.4.0', assets:[good] }, body = bytes, downloads = 0, offline = false;
const net = { async fetch(url) {
  assert.match(url, /^https:\/\/api\.github\.com\//);
  if (offline) throw new Error('Offline');
  return Response.json(release);
}};
let redirect = 'https://release-assets.githubusercontent.com/fixture';
async function mockDownload(url, options) {
  assert.equal(options.redirect,'manual');
  if (url.href === good.browser_download_url) {
    downloads++;
    return Response.redirect(redirect,302);
  }
  assert.equal(url.href,'https://release-assets.githubusercontent.com/fixture');
  return new Response(new ReadableStream({start(c) {
    c.enqueue(body.subarray(0,3)); c.enqueue(body.subarray(3)); c.close();
  }}));
}
const electron = {
  app, net, protocol:{registerSchemesAsPrivileged(){}}, globalShortcut:{unregisterAll(){}},
  ipcMain:{on:(key,fn)=>ipc[key]=fn,handle:(key,fn)=>ipc[key]=fn},
  shell:{openPath:async file=>{opened.push(file);return '';}},
};
const root = path.resolve(__dirname,'..');
const main = fs.readFileSync(path.join(root,'electron/main.ts'),'utf8');
const contents = main.slice(0,main.indexOf('const gotSingleLock =')) +
  main.slice(main.indexOf("app.on('before-quit'")) +
  '\nregisterIpc(); editorWindow = mockEditor; Object.assign(fixture, {updates, setPhase:(p:RecordingPhase)=>phase=p, cleanUpdateCache});';
function harness() {
  const fixture = {};
  const built = buildSync({stdin:{contents,resolveDir:path.join(root,'electron'),loader:'ts'},bundle:true,
    define:{'process.platform':'"win32"'},platform:'node',packages:'external',format:'cjs',write:false}).outputFiles[0].text;
  new Function('require','__dirname','mockEditor','fixture','fetch',built)(id=>id==='electron'?electron:require(id),tmp,editor,fixture,mockDownload);
  return fixture;
}
async function verify() {
  const {updates,setPhase,cleanUpdateCache} = harness();
  const send = action => ipc['updates:action'](source,action);
  const stage = expected => assert.equal(updates.state.stage,expected,JSON.stringify(updates.state));
  const check = async data => {release=data;await send('check');};
  await ipc['updates:action']({...source,senderFrame:{}},'check');
  stage('idle');
  offline = true;await send('check');stage('error');offline = false;
  await check({tag_name:'v1.3.2'});stage('current');
  await check({tag_name:'v1.2.9'});stage('current');
  await check({tag_name:'v2.0.0-beta'});stage('error');
  for (const asset of [{...good,digest:null},{...good,browser_download_url:'https://example.com/a.exe'},
    {...good,name:'Recordme.Setup.1.5.0.exe',browser_download_url:base+'Recordme.Setup.1.5.0.exe'},
    {...good,state:'starter'},{...good,size:0}]) {
    await check({tag_name:'v1.4.0',assets:[asset]});stage('available');
    assert.ok(updates.state.result.manualReason);
    await send('download'); assert.equal(downloads,0);
  }
  await check({tag_name:'v1.4.0',assets:[good]});
  const expectedHost = redirect;
  redirect = 'https://example.com/other';
  await send('download');stage('available');
  assert.match(updates.state.message,/Unexpected installer download address/);
  redirect = expectedHost;
  const inFlight = send('download');await send('cancel');await inFlight;
  stage('available');assert.match(updates.state.message,/cancelled/);
  for (body of [bytes.subarray(1),Buffer.alloc(bytes.length),Buffer.alloc(bytes.length+1)]) {
    await send('download');stage('available');
    assert.deepEqual(fs.readdirSync(path.join(tmp,'updates')),[]);
  }
  body = bytes;
  const count = downloads;
  await Promise.all([send('download'), send('download'), send('check')]);stage('ready');
  assert.equal(downloads,count+1);
  assert.ok(pushed.some(([,state])=>state.received===3));
  for (const phase of ['preparing','countdown','starting','recording','paused','saving']) {
    setPhase(phase); await send('install');stage('ready');assert.ok(!app.quitRequested);
  }
  setPhase('idle');
  const race = send('install'); setPhase('recording'); await race;stage('ready');
  assert.ok(!app.quitRequested);setPhase('idle');
  fs.writeFileSync(updates.staged, Buffer.alloc(bytes.length));
  await send('install');stage('available');assert.ok(!app.quitRequested);
  await send('download');stage('ready');
  const staged = updates.staged;
  assert.deepEqual(fs.readFileSync(staged),bytes);
  await send('install');assert.ok(app.quitRequested);assert.equal(opened.length,0);
  let prevented = false;
  events['before-quit']({preventDefault(){assert.fail();}});
  events['will-quit']({preventDefault(){prevented=true;}});
  await new Promise(r=>setImmediate(r));
  assert.ok(prevented);assert.deepEqual(opened,[staged]);assert.equal(app.exitCode,0);
  cleanUpdateCache();assert.ok(!fs.existsSync(staged));
  console.log('PASS release checks, cancellation, integrity, recording guards and explicit Setup handoff');
}
verify().catch(err=>{console.error(err);process.exitCode=1;}).finally(()=>fs.rmSync(tmp,{recursive:true,force:true}));
