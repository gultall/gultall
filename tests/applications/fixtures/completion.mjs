// Route through the same form listener as the native guest. Hold worker replies
// to exercise typing, focus and tab changes while semantic requests are pending.
let receive;
const requests=[],timers=[];
globalThis.Application={peer:()=>1,dispose(){},timer(peer,delay,callback){timers.push(callback);},exit(){},
    request(peer,data,respond) {
        const request=JSON.parse(data.slice(1));
        requests.push({...request,fail(){respond(5,"");},reply(items){
            respond(0,JSON.stringify({id:request.id,version:request.version,items}));
        }});
    }};
globalThis.NativeWindow={
    open(...args){receive=args[5];return 1;},focus(){},invalidate(){},close(){},
};
const {Form}=await import(scriptArgs[1]+"/gultall/ui.js");
const {codeEditor}=await import(scriptArgs[1]+"/gultall/code.js");
const owner=new Form("Completion",420,250);
const path="main.ts";
const ws={revision:0,path,owner,files:new Map(),
    sourceChanged(path,text){this.files.set(path,text);this.revision++;},
    status(){}};
const ui=codeEditor(()=>ws);
owner.controls=ui.controls;
owner.nativeMenu=false;
owner.onKeyDown=ui.shortcuts;
owner.onLayout=()=>ui.layout(0,0,420,250);
owner.show();
const event=(type,props)=>receive(1,{type,width:420,height:250,focused:true,...props});
const key=(code,ctrl=false,shift=false)=>event("keyDown",{code,ctrl,shift});
const type=s=>{for (const ch of s) event("keyDown",{code:52,character:ch.charCodeAt(0)});};
const text=()=>ws.files.get(path);
let labels=[];
function paint() {
    labels=[];
    event("paint",{draw(op,rgb,x,y,w,h,cx,cy,cw,ch,text){
        if (op===5) labels.push([text,x,y]);
        return op===6?text.length*7:op===9?9:0;
    }});
    return labels.map(l=>l[0]);
}
function check(value) {if(!value) throw Error("completion assertion, "+JSON.stringify({labels,text:text(),requests}));}
function open(text) {
    ws.files.set(path,text);
    ui.open(path,text.length);
    ui.focus();
    paint();
}
const entries=[{label:"form",kind:"property",recommended:true},{label:"source",kind:"property"},
    {label:"type",kind:"property"}];
ws.files.set(path,"initial");
ui.warm(path);
open("🐝\r\nevent");
const warm=requests.shift();check(warm.op==="warm");
type(".s");
check(!requests.length);
warm.reply([]);
const first=requests.shift();
check(first.op==="complete" && first.offset==="🐝\r\nevent.".length);
first.reply(entries);
check(paint().includes("source") && !paint().includes("form"));
key(14);
check(paint().includes("form") && !paint().includes("source"));
key(57,true);
check(paint().includes("source"));
key(108);key(15);
check(text()==="🐝\r\nevent.source");
type("?.");key(1);requests.shift().reply(entries);
check(!paint().includes("form"));
type("a.");key(105);requests.shift().reply(entries);
check(!paint().includes("form"));
open("before");
type(".");
open("after");
requests.shift().reply(entries);
check(!paint().includes("form"));
for(const input of ["// note","/* note","'hello",'"hello',"`hello","let n=12"]) {
    open(input);type(".");check(!requests.length);
}
for (const input of ['let s = "hello', 'let n = /* note', 'let s = // note', 'let s = `hello']) {
    open(input);type(". (");check(!requests.length);
}
open("event");
type(".");requests.shift().reply(entries);
key(1);key(14);type(".");
check(!requests.length && paint().includes("form"));
const [,x,y]=labels.find(l=>l[0]==="form");
event("pointerDown",{x,y,code:272});
event("pointerUp",{x,y,code:272});
check(text()==="event.form" && owner.activeControl.id===300);
type(".");type("source.");type("type.");
requests.shift().reply(entries);
check(!paint().includes("form") && requests.length===1);
const latest=requests.shift();
check(latest.offset===text().length);
latest.reply(entries);
type("f");key(28);
check(text()==="event.form.source.type.form");
const menu=ui.controls.find(c=>c.id===304);
menu.selectedIndex=menu.items.indexOf("Toggle auto-list");
menu.onChange();
type(".");
check(!requests.length);
key(57,true);requests.shift().reply(entries);
check(paint().includes("source"));
key(109);key(28);
check(text().endsWith(".type"));
menu.selectedIndex=menu.items.indexOf("Toggle auto-list");
menu.onChange();
open("helper");
type("(a");
const call=requests.shift();
check(call.op==="signature");
call.reply([{kind:"method",label:"helper(n: number)",detail:"Argument 1  n: number"}]);
check(paint().includes("helper(n: number)"));
type(")");check(!paint().includes("helper(n: number)"));
open("event.fm");key(105);key(57,true);requests.shift().reply(entries);
key(28);check(text()==="event.form");

// A failed transport must not strand the list until the user retypes the dot.
// Continue filtering while the worker reconnects and ignore obsolete replies.
open("const value = event");
type(".");
const attempt=requests.shift();
for (const callback of timers.splice(0)) callback();
check(paint().includes("Loading suggestions…"));
type("so");
attempt.fail();
const retry=requests.shift();
check(retry?.op==="complete" && retry.offset===attempt.offset);
retry.reply(entries);
check(paint().includes("source") && !paint().includes("Loading suggestions…"));
key(15);
check(text()==="const value = event.source");
open("other");
type(".");
key(1);
requests.shift().fail();
check(!requests.length);
open("retry");
type(".");
requests.shift().fail();
requests.shift().fail();
for (const callback of timers.splice(0)) callback();
check(!requests.length && !paint().includes("Loading suggestions…"));

// If the inspector is already using the service, do not enqueue a speculative
// warm-up ahead of the first period, or let its old reply change editor focus.
ws.design={module:"main.ts"};
let notified=false;
ui.inspectHandlers({type:"Button"},()=>notified=true);
const handlers=requests.shift();
check(handlers.op==="handlers");
ui.warm(path);
open("inNewHandler");
type(".f");
check(!requests.length);
handlers.reply([]);
const member=requests.shift();
check(member.op==="complete" && !notified);
member.reply(entries);
check(paint().includes("form"));

// A malformed snapshot cannot prevent opening the project or report an
// unrelated error in the inspector.
const files=ws.files;
ws.files={[Symbol.iterator](){throw Error("snapshot unavailable");}};
ui.warm(path);
ws.files=files;
check(!requests.length);
ui.inspectHandlers({type:"Button"},()=>notified=true);
ui.warm(path);
requests.shift().reply([]);
check(notified && !requests.length);
