const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { buildSync } = require('esbuild');
const root = path.resolve(__dirname, '..');
const read = file => fs.readFileSync(path.join(root, file), 'utf8');
function load(file, mocks = {}) {
  const bundled = buildSync({ entryPoints: [path.join(root,file)], platform:'node', packages:'external',
    bundle:true, write:false, format:'cjs' }).outputFiles[0].text;
  const module = {exports:{}};
  new Function('module','exports','require',bundled)(module,module.exports,id=>mocks[id]||require(id));
  return module.exports;
}
const tmp = fs.mkdtempSync(path.join(os.tmpdir(),'recordme-regression-'));
const api = load('electron/ffmpeg.ts');
const {planEdits} = load('shared/audioPlan.ts');
const {buildExportTimelineTimestamps, mapTimelineToSourceMs} = load('src/engine/Compositor.ts');
const {RecordingFiles,probeMedia} = load('electron/recordingFiles.ts');
const ff = (...args) => execFileSync(require('ffmpeg-static'),['-v','error', ...args],{timeout:20000});
const file = name => path.join(tmp,name);
const tone = (hz,duration) => {
  const name = file(hz+'.wav');
  ff('-f','lavfi','-i','sine=frequency='+hz+':duration='+duration+':sample_rate=48000',name);
  return name;
};
const base = {media:{durationMs:5000},clips:[],trimRegions:[],speedRegions:[]};
const audioSettings = {systemVolume:1,micVolume:1,systemMuted:false,micMuted:false,noiseReduction:true,voiceNormalize:true};
async function render(test,project,screenPath,micPath,extra={}) {
  const outputPath=file(test+'.mp4');
  const {sessionId}=await api.startFrameExportSession({width:64,height:64,fps:30,quality:'standard',format:'mp4',outputPath});
  const times = buildExportTimelineTimestamps(project,30);
  for (let i=0;i<times.length;i++) await api.writeExportFrame(sessionId,Buffer.alloc(64*64*4,i%256));
  await api.finishExportSession(sessionId,{screenPath,micPath,audioSettings,spans:planEdits(project),...extra});
  const result=await probeMedia(outputPath);
  assert.ok(Math.abs(result.durationMs-times.length*1000/30)<34, test+' duration '+result.durationMs);
  assert.ok(result.audio,test+' has audio');
  console.log('PASS',test,times.length,'frames',result.durationMs,'ms');
  return outputPath;
}
async function verify() {
  const mic=tone(440,1), system=tone(880,5);
  await render('short-mic',base,system,mic);
  await render('slow',{...base,speedRegions:[{startMs:0,endMs:5000,rate:0.5}]},system);
  const sequence=file('sequence.wav');
  ff('-i',mic,'-i',system,'-filter_complex','[0:a][1:a]concat=n=2:v=0:a=1',sequence);
  const reverse={...base,clips:[{id:'b',sourceStartMs:1000,sourceEndMs:5000},{id:'a',sourceStartMs:0,sourceEndMs:1000,muted:true}]};
  assert.equal(mapTimelineToSourceMs(reverse,4000).sourceMs,0);
  const out=await render('reorder',reverse,sequence);
  const samples = t=>ff('-ss',t,'-i',out,'-t','0.5','-ac','1','-ar','48000','-f','s16le','-');
  const raw=samples('0.25');
  let crossings=0;
  for(let i=2;i<raw.length;i+=2) if(raw.readInt16LE(i-2)<0&&raw.readInt16LE(i)>=0) crossings++;
  assert.ok(Math.abs(crossings*2-880)<10,'expected reordered tone');
  assert.ok(samples('4.2').every(n=>n===0),'last clip mute');
  await render('edits',{...reverse,trimRegions:[{startMs:600,endMs:1800}],speedRegions:[{startMs:500,endMs:2500,rate:2}]},sequence,mic,
    {audioSettings:{...audioSettings,musicPath:system,musicVolume:0.1,autoDuckMusic:true}});
  await assert.rejects(render('missing',base,null,file('missing.wav')),/Microphone file missing/);
  for (const fps of [30,60]) assert.equal(buildExportTimelineTimestamps({...base,media:{durationMs:7200000}},fps).length,7200*fps);
  const files=new RecordingFiles({folderPath:tmp,title:'test',id:'test'});
  await Promise.all([files.append('mic',Buffer.from('1')),files.append('mic',Buffer.from('2'))]);
  await files.seal();
  assert.equal(fs.readFileSync(files.file('mic'),'utf8'),'12');
  assert.throws(()=>files.append('mic',Buffer.alloc(1)),/closed/);
  assert.ok(fs.existsSync(files.marker));
  files.finish();
  assert.ok(!fs.existsSync(files.marker));
  const hud=read('src/windows/HudWindow.tsx'), main=read('electron/main.ts');
  assert.ok(hud.indexOf('await loopback(desktopSourceId)')<hud.indexOf('await window.recodme.runCountdown'));
  assert.ok(hud.indexOf('if (missing.length) throw')<hud.indexOf('await window.recodme.nativeRecStart'));
  assert.match(hud,/recordStream.addTrack\(systemTrack.current\)/);
  assert.match(hud,/!\(await window.recodme.nativeRecPause\(\)\)/);
  assert.match(hud,/!\(await window.recodme.nativeRecResume\(\)\)/);
  assert.match(hud,/track.onended/);
  assert.match(hud,/verified.displayId !== targetSource.displayId/);
  assert.match(hud,/current.scaleFactor !== activeDisp.scaleFactor/);
  assert.match(hud,/Screen recording stopped producing video/);
  assert.match(hud,/getTracks\(\).some\(t=>t.readyState === 'ended'\)/);
  assert.match(hud,/setRecovery\(folder.current\)/);
  assert.doesNotMatch(hud,/fresh\[0\]|screenChunksRef/);
  assert.doesNotMatch(main.slice(main.indexOf('function toggleRecordingHud'),main.indexOf('let waitingForHud')),/stop-from-tray/);
  assert.match(main,/if \(native && screenInfo.audio\)/);
  assert.match(main,/if \(!merged\) warnings.push/);
  assert.match(main,/if \(busy\(\)\) \{\s*event.preventDefault/);
  assert.match(read('electron/nativeRecorder.ts'),/ok: false, error: 'Timed out waiting/);
  assert.match(main,/snipWindow.show\(\);\s*if \(activeFrozenCapture\) snipWindow.setBounds/);
  assert.match(main,/restoreSnipOrigin\(\)/);
  assert.match(main,/teleprompterWindow.hide\(\)/);
  assert.match(main,/const meta = await probeMedia\(srcPath\)/);
  assert.match(main,/if \(busy\(\)\) \{\s*showControls\(\)/);
  assert.match(hud,/await window.recodme.confirmFrames/);
  assert.match(hud,/action === 'hide'\) setChecking\(false\)/);
  assert.match(read('src/components/InputTest.tsx'),/URL.revokeObjectURL/);
  assert.match(read('src/components/TrackMeter.tsx'),/Quiet 8s/);
  assert.doesNotMatch(read('electron/screenshots.ts'),/sources\.find\(\(s\) => s.id === opts.sourceId\) : undefined\) \|\|/);
  console.log('PASS recording lifecycle and durable writes');
  await verifyPrivacyAndSaves();
  await verifyFinalization();
}

async function verifyPrivacyAndSaves(){
  const hook = new (require('events').EventEmitter)();
  hook.start = hook.stop = () => {};
  const {TelemetryRecorder}=load('electron/telemetry.ts',{
    electron:{screen:{getCursorScreenPoint:()=>({x:300,y:300})}},
    'uiohook-napi':{uIOhook:hook},
  });
  const telemetry = new TelemetryRecorder();
  telemetry.start({x:0,y:0,width:100,height:100});
  hook.emit('keydown',{keycode:33});
  hook.emit('keydown',{keycode:2});
  hook.emit('keydown',{keycode:30,ctrlKey:true});
  assert.deepEqual(telemetry.stop().keys.map(k=>k.combo),['Ctrl + A']);
  const calls=[];
  global.window={recodme:{flushEdit:(kind,p)=>{calls.push(kind);return p.id!=='unwritable';}}};
  const video=load('src/store/editorStore.ts').useEditorStore;
  const shot=load('src/store/screenshotStore.ts').useScreenshotStore;
  video.getState().setProject({id:'video'});
  shot.getState().setShot({id:'still',annotations:[]});
  video.getState().mutateProject(p=>({...p,name:'edit'}));
  shot.getState().mutateShot(p=>({...p,name:'edit'}));
  video.getState().setProject(null);
  shot.getState().setShot(null);
  assert.deepEqual(calls,['project','shot']);
  video.getState().setProject({id:'unwritable'});
  video.getState().mutateProject(p=>({...p,name:'edit'}));
  video.getState().setProject(null);
  assert.equal(video.getState().saveStatus,'unsaved');
  assert.equal(video.getState().project.name,'edit');
  video.getState().setProject(null,true);
  assert.equal(calls.length,3);
  delete global.window;
  global.fetch=async()=>({arrayBuffer:async()=>null});
  global.AudioContext=class {
    async decodeAudioData(){return {sampleRate:48000,duration:5,numberOfChannels:2,getChannelData:i=>new Float32Array(240000).fill(i?0.5:0)}}
    async close(){}
  };
  assert.equal(load('src/engine/AudioAI.ts').generateSmartPacingSpeeds({typingBursts:[{startMs:50,endMs:3000}]},4000)[0].endMs,3250);
  assert.deepEqual((await load('src/engine/AudioAI.ts').analyzeAudioForSilences('mock')).trimRegions,[]);
  const shared=load('src/engine/AudioAI.ts').sharedSilences;
  const cuts=shared([[{startMs:100,endMs:2000}],[{startMs:600,endMs:1500}]],
    [{sourceStartMs:1000,sourceEndMs:2000},{sourceStartMs:0,sourceEndMs:1000}]);
  assert.deepEqual(cuts.map(c=>[c.startMs,c.endMs]),[[0,500],[1600,2000]]);
  const preview=read('src/components/editor/MediaPreviewThumb.tsx');
  assert.match(preview,/renderScreenshotFrame\(/);
  assert.match(preview,/onCopyImage\(mediaUrl\)/);
  assert.match(preview,/src=\{window.recodme.getMediaUrl\(item.data.micFile\)/);
  const editor=read('src/windows/EditorWindow.tsx');
  assert.match(editor,/activeSaveStatus === 'unsaved'/);
  assert.match(editor,/onRecordingAction/);
  assert.match(editor,/copyScreenshotDataUrl\(dataUrl\)/);
  assert.match(read('src/components/editor/InspectorSidebar.tsx'),/entire selected source audio/);
  assert.match(read('src/windows/ShotToastWindow.tsx'),/ocrCopied && lineCount/);
  assert.match(read('src/components/editor/PreviewStage.tsx'),/needVideoSeek = Boolean\(next\)/);
  assert.match(read('src/engine/Exporter.ts'),/signal.cancel = /);
  console.log('PASS privacy, rapid navigation, failed save, stereo analysis and preview guards');
}

async function verifyFinalization() {
  // Exercise production IPC with fake desktop inputs and isolated storage. Never start Electron.
  const handlers={};
  const ipcMain={on(){},handle:(key,fn)=>{handlers[key]=fn;}};
  const electron={ipcMain,app:{isPackaged:true,getPath:()=>tmp,commandLine:{appendSwitch(){}},getAppPath:()=>tmp},
    protocol:{registerSchemesAsPrivileged(){}},safeStorage:{isEncryptionAvailable:()=>true,
      encryptString:value=>Buffer.from(value),decryptString:value=>value.toString()}};
  process.env.GROQ_API_KEY='environment-test-value';
  const settings=load('electron/settings.ts',{electron});
  const prefs=settings.loadAppSettings();
  settings.saveAppSettings(prefs);
  assert.equal(JSON.parse(fs.readFileSync(file('recordme-settings.json'))).groqApiKey,'');
  settings.saveAppSettings({...prefs,groqApiKey:'saved-test-value'});
  assert.equal(settings.loadAppSettings().groqApiKey,'saved-test-value');
  process.env.GROQ_API_KEY = 'saved-test-value';
  settings.saveAppSettings(settings.loadAppSettings());
  process.env.GROQ_API_KEY = 'environment-test-value';
  assert.equal(settings.loadAppSettings().groqApiKey,'saved-test-value');
  assert.ok(!fs.readFileSync(file('recordme-settings.json'),'utf8').includes('saved-test-value'));
  const code=read('electron/main.ts').split('const gotSingleLock =')[0]+'\nregisterIpc();';
  const js=buildSync({stdin:{contents:code,resolveDir:path.join(root,'electron'),loader:'ts'},bundle:true,
    platform:'node',packages:'external',format:'cjs',write:false}).outputFiles[0].text;
  const cp=require('node:child_process');
  const spawn=(bin,args,options)=>{
    assert.ok(args.includes('gdigrab'));
    return cp.spawn(require('ffmpeg-static'),['-y','-hide_banner','-re','-f','lavfi','-i',
      'color=c=blue:s=128x72:r=30:d=8','-c:v','libx264','-tune','zerolatency',args.at(-1)],options);
  };
  new Function('require','__dirname',js)(id=> id==='electron'?electron:id==='node:child_process'?{...cp,spawn}:require(id),tmp);
  const call=(key,...args)=>handlers[key]({},...args);
  const toneFile=file('system.webm');
  ff('-f','lavfi','-i','sine=frequency=440:duration=2','-c:a','libopus',toneFile);
  const payload={width:128,height:72,durationMs:1000,audioOffsetMs:40,requested:{system:true,mic:true,webcam:false},
    telemetry:{keys:[],clicks:[],cursor:[],durationMs:1000},warnings:[]};
  for (const corrupt of [false,true]) {
    const dir=call('recording:begin');
    assert.ok(dir.startsWith(tmp));
    assert.throws(()=>call('recording:begin'),/already open/);
    assert.ok((await call('native-rec:start',{mode:'screen'})).ok);
    assert.ok(await call('recording:frames'));
    if (!corrupt) {
      assert.ok(await call('native-rec:pause'));
      assert.ok(await call('native-rec:resume'));
      assert.ok(await call('recording:frames'));
    }
    await call('recording:seal-video');
    await call('recording:write','system',corrupt?Buffer.alloc(300):fs.readFileSync(toneFile));
    await call('recording:write','mic',fs.readFileSync(toneFile));
    const log=console.error;
    if(corrupt)console.error=()=>{};
    let saved;
    try {saved=await call('native-rec:stop-to-project',payload);} finally {console.error=log;}
    assert.equal(saved.media.hasSystemAudio,!corrupt);
    assert.ok(saved.media.micFile);
    assert.equal(fs.existsSync(path.join(dir,'system.webm')),corrupt);
    assert.equal(saved.media.captureWarnings.some(w=>w.includes('merge failed')),corrupt);
    assert.ok(fs.existsSync(path.join(dir,'project.json')));
  }
  const fallback=file('fallback.webm');
  ff('-f','lavfi','-i','color=c=red:s=96x64:r=30:d=2','-i',toneFile,'-c:v','libvpx','-c:a','copy',fallback);
  call('recording:begin');
  await call('recording:write','screen',fs.readFileSync(fallback));
  const result=await call('project:create-from-recording',{...payload,requested:{...payload.requested,mic:false}});
  assert.equal(result.media.width,96);
  assert.ok(result.media.hasSystemAudio);
  assert.deepEqual(call('recording:unfinished'),[]);
  const interrupted=call('recording:begin');
  await call('recording:write','mic',fs.readFileSync(toneFile));
  await call('recording:abandon');
  assert.deepEqual(call('recording:unfinished'),[interrupted]);
  console.log('PASS synthetic native capture, pause, resume, audio mux, protected settings and failed mux recovery');
}
verify().catch(err=>{console.error(err);process.exitCode=1}).finally(()=>fs.rmSync(tmp,{recursive:true,force:true}));
