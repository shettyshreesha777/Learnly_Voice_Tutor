const {test}=require('node:test'), assert=require('node:assert/strict'),fs=require('fs'),ts=require('typescript');
const m={exports:{}};
const js=ts.transpileModule(fs.readFileSync(require('path').join(__dirname,'../lib/voice/audio-drain.ts'),'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText;
new Function('module','exports',js)(m,m.exports);
const {AudioDrain}=m.exports;
const second=Buffer.alloc(32000).toString('base64');
test('completion does not mean scheduled audio has finished',()=>{
 let now=100;const drain=new AudioDrain(()=>now);
 drain.packet(second,'pending');drain.packet(second,'completed');
 now=1500;assert.equal(drain.ready(),false);
 now=2400;assert.equal(drain.ready(),true);
});
test('new packets extend the drain after a remote ending',()=>{
 let now=0;const drain=new AudioDrain(()=>now);
 drain.packet(second,'pending');
 now=900;drain.packet(second,'pending');
 now=1900;drain.packet(second,'completed');
 now=2500;assert.equal(drain.ready(),false);
 now=3400;assert.equal(drain.ready(),true);
});
test('incomplete streams require a longer grace period and report truncation',async()=>{
 let now=0;const drain=new AudioDrain(()=>now);
 drain.packet(second,'pending');now=3000;assert.equal(drain.ready(),false);
 now=6000;assert.equal(await drain.finish(new AbortController().signal),'incomplete');
});
test('intentional interruption discards the old playback estimate',async()=>{
 let now=0;const drain=new AudioDrain(()=>now);drain.packet(second.repeat(20),'pending');
 drain.interrupt();now=1100;assert.equal(await drain.finish(new AbortController().signal),'complete');
});
test('manual Stop cancels a pending drain promptly',async()=>{
 const drain=new AudioDrain();drain.packet(second,'pending');
 const c=new AbortController();const result=drain.finish(c.signal);c.abort();
 assert.equal(await result,'cancelled');
});