// Run with the bootstrapped QuickJS and the SDK share directory as scriptArgs[1].
// Simulate only the native input and process edges. The project, stock controls,
// TypeScript checker and rad packager come from the normal image build.
function check(result,message) {
    if (!result) throw Error(message);
}
let source,position,complete,tick;
let ids=0,started=0,request=0;
const memory=new Map();
globalThis.Rad={
    home:"/home/user", location:root=>root,record:()=>null,directory:()=>false,
    randomIdBytes:()=>new Uint8Array(16).fill(++ids).buffer,
    create:(_,files)=>{for (const [path,text] of files) memory.set(path,text);},
    scan:(_,read)=>memory.forEach((text,path)=>read(path,text)),
};
globalThis.Application={timer(_peer,_delay,callback){tick=callback;},request:(_,root,done)=>{request++; complete=done;}};
globalThis.StudioRun={start:()=>++started,poll:()=>0,console:()=>null,stop(){}};
const sdk=scriptArgs[1];
const {designer}=await import(sdk+"/gultall/designer.js");
const {newProject,Session,id}=await import(sdk+"/gultall/session.js");
const {compile}=await import(sdk+"/rad/pipeline.mjs");
const {Graphics}=await import(sdk+"/gultall/ui.js");
const root="/home/user/Test Project";
newProject(root);
const session=new Session(root);
const path=session.forms[0],design=session.project.designs.get(path);
const {files}=session;
const ws={
    root,path,design,files,id,revision:0,projectName:session.project.manifest.name,
    owner:{peer:1},form:{visible:false,width:400,height:240,placement:()=>[200,120]},
    toolbox:{placement:()=>[10,100]},
    changed(){this.revision++; files.set(path,JSON.stringify(design));},
    authorize(){},save(){},inspect(){},status(){},edit(file,offset){source=file;position=offset;},
};
const {surface,tools,run}=designer(()=>ws);
surface.invalidate=()=>{};
ws.form.visible=true;
function pointer(target,x,y) {
    return {x:target===surface?x+12:x,y:target===surface?y+36:y,code:272,inside:false,source:target};
}
function drag(tool,x,y) {
    tool.onPointerDown(pointer(tool,20,15));
    tool.onPointerUp(pointer(tool,x+12-tool.x,y+36-tool.y));
}
drag(tools[0],-10,0);
check(!design.children.length,"outside drop");
drag(tools[0],20,16);
drag(tools[1],20,64);
const [box,button]=design.children;
check(box.name==="textBox1" && button.name==="button1","generated names");
surface.onPointerDown(pointer(surface,55,74));
surface.onPointerMove(pointer(surface,60,78));
surface.onPointerCancel();
check(button.bounds[0]===20,"cancel move");
surface.onPointerDown(pointer(surface,55,74));
surface.onPointerUp(pointer(surface,60,78));
surface.onPointerDown(pointer(surface,134,96));
surface.onPointerUp(pointer(surface,160,102));
check(String(button.bounds)==="25,68,138,38","move and resize");
let painted=false;
surface.onPaint({form:ws.form,width:400,height:216,graphics:new Graphics((op,color,x,y,w,h,l,t,cw,ch,text)=>{
    if (op===5 && text===box.name && x>=20 && y>=16 && l>=20 && t>=16) painted=true;
    return 12;
},0,0,400,216)});
check(painted,"stock drawing in translated viewport");
const reopened=designer(()=>ws);
let inspected,handle=false;
ws.inspect=control=>{inspected=control;};
reopened.surface.invalidate=()=>{};
reopened.select(box);
reopened.surface.onPaint({form:ws.form,width:400,height:216,graphics:new Graphics((op,color,x,y,w,h)=>{
    if (op===0 && color===0x91d5ff && x===222 && y===74 && w===10 && h===10) handle=true;
    return 12;
},0,0,400,216)});
check(inspected===box && handle,"restored selection in inspector and design surface");
surface.onPointerDown(pointer(surface,400,240));
surface.onPointerUp(pointer(surface,480,320));
check(String(design.size)==="480,344","resize form");
surface.onWheel({code:-1,shift:true});
surface.onWheel({code:-1,shift:false});
drag(tools[0],28,128);
check(String(design.children[2].bounds)==="60,160,200,32","scroll-relative toolbox drop");
surface.onWheel({code:1,shift:true});
surface.onWheel({code:1,shift:false});
function doubleClick() {
    for (let i=0;i<2;i++) {
        surface.onPointerDown(pointer(surface,70,85));
        surface.onPointerUp(pointer(surface,70,85));
    }
}
doubleClick();
check(design.bindings.length===1 && source.endsWith(".ts") && position>0,"create handler");
const text=files.get(source);
const empty=position;
position=0;
doubleClick();
check(position===empty && files.get(source)===text,"reopen empty handler");
const call="MessageBox.show(this, this.textBox1.text);";
files.set(source,text.slice(0,position)+call+text.slice(position));
const expected=position;
position=0;
doubleClick();
check(design.bindings.length===1 && expected===position,"reopen existing handler");
check(files.get("main.ts")===memory.get("main.ts"),"preserve entry module");
const host={encode:s=>Uint8Array.from(s,c=>c.charCodeAt(0)).buffer};
await compile(host,files,new Map());
const {studioDiagnostics}=await import(sdk+"/typescript/diagnostics.mjs");
files.set("helper.generated.ts",'export const x:number = "no";');
files.set("helper.ts","export const other=3;");
let problem;
try { await compile(host,files,new Map()); } catch (e) { [problem]=studioDiagnostics(e.diagnostics); }
check(problem?.path==="helper.generated.ts" && problem.offset===13 && problem.length===1,
      "preserve real .generated.ts source during build");
files.delete("helper.generated.ts");
files.delete("helper.ts");
files.set(source,text.slice(0,position)+"this.textBox1.text = 42;"+text.slice(position));
let diagnostic;
try { await compile(host,files,new Map()); } catch (e) { diagnostic=e.diagnostics[0]; }
check(diagnostic?.code===2322 && diagnostic.path===source,"source diagnostic");
let reason,reported;
ws.report=items=>{reported=items;};
ws.showError=message=>{reason=message;};
run();
run();
check(request===1,"parallel Run suppression");
complete(0,"-"+source+":6:10: TS2322");
check(!started && reason.includes(source),"no stale launch");
run();
const message=source+":6:10: TS2322";
complete(0,"-"+JSON.stringify(message+"\nsecond error")+"\n");
check(!started && reason===message,"show first diagnostic without QuickJS quoting");
run();
const diagnostics=await import(sdk+"/typescript/diagnostics.mjs");
const items=diagnostics.studioDiagnostics([diagnostic]);
complete(0,"-"+JSON.stringify(JSON.stringify({items}))+"\n");
check(!started && reported[0].offset===diagnostic.offset &&
    reported[0].length===diagnostic.length && reported[0].path===source,"structured F5 error");
const result=()=>"+"+JSON.stringify({snapshot:[...files],lines:[]});
run();
ws.revision++;
complete(0,result());
check(!started,"discard stale build completion");
files.set(source,text.slice(0,position)+call+text.slice(position));
run();
complete(0,result());
check(started===1 && !reported.length,"launch repaired project and clear errors");
const debug=await import(sdk+"/gultall/run.js");
const sent=[];
let reply;
StudioRun.send=line=>sent.push(JSON.parse(line).op);
StudioRun.poll=()=>{const value=reply;reply=null;return value;};
ws.save=()=>{throw Error("save failed");};
run();
check(started===1 && reason.includes("save failed"),"save failure blocks launch");
ws.save=()=>{};
run();
complete(0,"+"+JSON.stringify({snapshot:[],lines:[]}));
check(started===1,"refuse a different build snapshot");
run();
reply=JSON.stringify({event:"stopped",reason:"entry",stop:1});
complete(0,"+"+JSON.stringify({snapshot:[...files],lines:[[source,[0]]]}));
check(sent.shift()==="continue","entry handshake");
for (let i=0;i<32;i++) {
    try {debug.toggle(ws,source,0);}
    catch (e) {check(String(e).includes("queue full"),"reject excess edits");}
    debug.running().command("pause");
}
check(sent.length<=8 && sent.filter(op=>op==="pause").length===1,"idle runner stays within one probe drain");
reply=JSON.stringify({event:"break",path:source,line:0});
tick();
debug.toggle(ws,source,0);
debug.stop(true);
const {SourceEditor}=await import(sdk+"/gultall/syntax.js");
const view=new SourceEditor(999,0,0,500,50);
view.text="a\u2028b\u2029c\nd";
check(view.rowsForSource().map(row=>row.start).join()==="0,2,4,6","TypeScript line separators");
view.onKeyDown({code:108});
check(view.selectionCaret===2,"Down follows the next displayed line");
view.onKeyDown({code:102});
check(view.selectionCaret===2,"Home respects Unicode line separators");
view.invalidate=()=>{};
view.onWheel({code:-1});
check(view.topLine===1,"wheel uses displayed row count");
print("Designer PASS");
