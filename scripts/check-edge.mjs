import {createHash} from 'node:crypto';
import {spawn} from 'node:child_process';
import {mkdtempSync,readFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {resolve,join} from 'node:path';
import {setTimeout as delay} from 'node:timers/promises';
const dir=mkdtempSync(join(tmpdir(),'br-edge-'));
const ext=resolve('extension');
const edge=spawn('C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',['--headless=new','--no-first-run','--no-default-browser-check','--remote-debugging-port=0','--user-data-dir='+dir,'--load-extension='+ext,'about:blank'],{windowsHide:true,stdio:'ignore'});
let port;
for(let i=0;i<60&&!port;i++){await delay(200);try{port=readFileSync(join(dir,'DevToolsActivePort'),'utf8').split(/\r?\n/)[0]}catch{}}
if(!port){edge.kill();throw Error('Edge startup failed')}
const base='http://127.0.0.1:'+port;
async function call(url,method,params={}){
 const ws=new WebSocket(url);
 return new Promise((ok,fail)=>{
 ws.onopen=()=>ws.send(JSON.stringify({id:1,method,params}));
 ws.onmessage=e=>{const data=JSON.parse(e.data);if(data.id===1){ok(data.result);ws.close()}};
 ws.onerror=fail;
 });
}
const version=await (await fetch(base+'/json/version')).json();
try{
 console.log(version.Browser);
 await delay(2000);
 const tabs=await (await fetch(base+'/json/list')).json();
 const id=createHash('sha256').update(ext,'utf16le').digest('hex').slice(0,32).replace(/./g,x=>String.fromCharCode(97+parseInt(x,16)));
 const worker=tabs.find(t=>t.url==='chrome-extension://'+id+'/background.js');
 if(!worker)throw Error('Missing extension worker');
 const tab=tabs.find(t=>t.type==='page');
 await call(tab.webSocketDebuggerUrl,'Page.navigate',{url:worker.url.replace('background.js','popup.html')});
 await delay(1400);
 const result=await call(tab.webSocketDebuggerUrl,'Runtime.evaluate',{expression:'(async()=>[document.body.innerText,document.querySelector("#clearBtn").disabled,await chrome.runtime.sendMessage({type:"summary"})])()',awaitPromise:true,returnByValue:true});
 console.log(JSON.stringify(result));
 const [body, disabled, summary] = result.result.value || [];
 if (!summary?.ok || !disabled || !body.includes('待机')) throw Error('Popup failed');
 // Simulate two streams in the isolated popup only. Keep the real worker untouched.
 const simulation = await call(tab.webSocketDebuggerUrl, 'Runtime.evaluate', {
   expression: `(async () => {
     const stream = { title:'测试视频', segmentCount:2, readySegments:1,
       duration:300, prefetchSeconds:150, bufferedAheadSeconds:160,
       segments:[{st:'ready'},{st:'downloading'}] };
     chrome.runtime.sendMessage = (_, reply) => reply({ok:true,active:[
       {...stream,title:'其他视频'}, {...stream,current:true}
     ]});
     await new Promise(resolve=>setTimeout(resolve,1800));
     const read = id => document.getElementById(id).textContent;
     return [read('streamTitle'),read('ready'),read('stamp'),read('ahead')];
   })()`,
   awaitPromise:true, returnByValue:true
 });
 console.log(simulation.result.value);
 if (simulation.result.value?.join() !== '测试视频,50%,可播放,02:40') throw Error('Session selection failed');
}finally{await call(version.webSocketDebuggerUrl,'Browser.close').catch(()=>edge.kill());edge.unref()}

