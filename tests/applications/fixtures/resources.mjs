// Run with the SDK bootstrap QuickJS, staged share directory, and an empty
// scratch directory. Exercise real form commands, session, worker and package.
import * as std from "std";

function check(ok,message) {if (!ok) throw Error(message);}
const share=scriptArgs[1],temp=scriptArgs[2],sdk=share+"/gultall/";
const disk=new Map(),records=new Map(),root="/home/user/Assets";
const old="assets/logo.bmp",next="assets/badge.bmp";
let n=0;
globalThis.Rad={
    home:"/home/user",location:p=>p,directory:()=>true,
    randomIdBytes:()=>new Uint8Array(16).fill(++n).buffer,
    record:(dir,name)=>(dir===root?disk:records).get(name)??null,
    create:(_,files)=>{for (const [p,s] of files) disk.set(p,s);},
    scan:(_,read)=>disk.forEach((v,p)=>read(p,v)),
    save(dir,path,before,after) {
        const target=dir===root?disk:records;
        const key=v=>v instanceof ArrayBuffer?new Uint8Array(v).toHex():v;
        check(key(target.get(path)??null)===key(before),"stale "+path);
        if (after===null) target.delete(path); else target.set(path,after);
    },
};
globalThis.Application={peer:()=>1,dispose(){},timer(){},exit(){}};
const logo=Uint8Array.fromHex("424d3a000000000000003600000028000000010000000100000001001800"+
    "0000000004000000000000000000000000000000000000000000ff00");
let receive;
globalThis.NativeWindow={
    open(...args){receive=args[5];return 1;},focus(){},invalidate(){},close(){},
    decodeImage(bytes){
        check(new Uint8Array(bytes).toHex()===logo.toHex(),"wrong image data");
        return {width:1,height:1,pixels:Uint8Array.of(255,0,0,255).buffer};
    },
};
const ui=await import(sdk+"ui.js");
const {menuEditor}=await import(sdk+"commands.js");
const {create,lookup,remove,arrange}=await import(sdk+"stock.js");
const {Session,newProject,id,json}=await import(sdk+"session.js");
const {encodeAsset,decodeAsset,compilerFiles,assetPath}=await import(sdk+"assets.js");
const {renameResources}=await import(sdk+"resources.js");
const {compile}=await import(share+"/rad/pipeline.mjs");
newProject(root);
let session=new Session(root),selected;
const file=session.forms[0],source="forms/Form1.ts";
const ws={
    owner:{},id,path:file,
    get design(){return session.project.designs.get(file);},
    get files(){return session.files;},
    changed(){this.files.set(file,json(this.design));session.changed(file);},
    status(){},
};
const designer={select(c){selected=c;},surface:{focus(){}},refresh(){}};
const overlay=menuEditor(designer);
const [body,text]=overlay.controls;
for (const c of overlay.controls) {c.focus=()=>ws.owner.activeControl=c;c.invalidate=()=>{};}
const button={...create(ws,"Button"),bounds:[10,12,120,30],anchors:["left","top"],tabIndex:0};
ws.design.children.push(button);
const image={...create(ws,"Image"),bounds:[12,48,80,80],anchors:["left","top"],tabIndex:1};
ws.design.children.push(image);
const menu=create(ws,"MenuBar"),toolbar=create(ws,"ToolBar"),popup=create(ws,"PopupMenu");
ws.design.components=[menu,toolbar,popup];
overlay.layout(0,0,400,320);
overlay.open(ws,menu);
check(text.text==="Type Here","initial insertion point");
for (const label of ["File","Save","Close"]) {
    text.text=label;
    check(overlay.key({code:28}),"Enter");
}
const group=menu.properties.items[0];
check(group.text==="File" && group.items.length===2,"group and commands");
const [save,close]=group.items.map(key=>lookup(ws.design,key));
body.onPointerDown({x:4,y:28,code:272});
body.onPointerUp({x:4,y:54,code:272});
check(group.items[0]===close.id && selected===save,"drag item");
body.focus();
overlay.key({code:103,ctrl:true});
check(group.items[0]===save.id,"keyboard move");
Object.assign(save.properties,{shortcut:"Ctrl+S",hint:"Write changes",icon:"save"});
toolbar.properties.items=popup.properties.items=[save.id];
button.action=save.id;
image.properties.resource=old;
ws.design.bindings.push({id:id(),source:save.id,event:"execute",handler:"save"});
ws.files.set(source,`import {Form1Form} from "./Form1.generated.js";
import {Resources} from "../Resources.generated.js";
import type {ExecuteEvent} from "gultall/ui";
export default class Form1 extends Form1Form {
    count=0;
    save(event:ExecuteEvent):void {
        if (event.form!==this || event.source!==this.action1) throw Error("owner");
        this.count++;
    }
    logo=Resources.images.logo;
    raw=Package.resource("assets/logo.bmp");
    example="assets/logo.bmp"; // Resources.images.logo
}
`);
ws.files.set(assetPath(ws.files,"logo.bmp"),encodeAsset(logo.buffer));
ws.changed();
session.snapshot();
session=Session.open(root,()=>"restore");
session.save();
session=new Session(root);
check(disk.get(old) instanceof ArrayBuffer,"save binary");
const placements=arrange(ws.design,400,240,()=>12,undefined,undefined,ws.files);
check(placements[0].control.text==="Save" && placements[1].control.picture.width===1,"inert preview");
const files=new Map(ws.files);
function write(name,data) {
    const out=std.open(temp+"/"+name,"w");
    out.puts(data);
    out.close();
}
write("rename.json",JSON.stringify({op:"renameAsset",id:1,version:1,files:compilerFiles(files),before:old,after:next})+"\n");
function quote(s) {return "'"+s.replaceAll("'","'\\''")+"'";}
const request=std.popen(quote(scriptArgs[3])+" "+quote(share+"/typescript/studio.mjs")+" <"+quote(temp+"/rename.json"),"r");
const reply=JSON.parse(request.getline());
request.close();
check(!reply.error && reply.replacements?.length===2,"semantic references "+JSON.stringify(reply));
for (const {path,start,length,text} of reply.replacements) {
    const before=files.get(path);
    files.set(path,before.slice(0,start)+text+before.slice(start+length));
}
check(files.get(source).includes('example="assets/logo.bmp"; // Resources.images.logo'),"unrelated text");
renameResources(files,old,next);
session.resourceEdit(files,file);
check(session.undo(file) && ws.files.has(old) && session.redo(file) && ws.files.has(next),"undo rename");
session.save();
session=new Session(root);
check(!disk.has(old) && lookup(ws.design,image.id).properties.resource===next,"renamed");
check(String(lookup(ws.design,button.id).bounds)==="10,12,120,30","preserve existing control");
const host={encode:s=>Uint8Array.from(s,c=>c.charCodeAt(0)).buffer};
let chunks;
try { ({chunks}=await compile(host,ws.files,new Map([[next,decodeAsset(ws.files.get(next))]]))); }
catch(e) {throw Error(JSON.stringify(e.diagnostics??String(e)));}
const decode=b=>String.fromCharCode(...new Uint8Array(b));
const index=JSON.parse(decode(chunks[1]));
const chunk=path=>chunks[2+index.files.findIndex(f=>f.path===path)];
for (const path of ["Resources.generated.js","forms/Form1.generated.js","forms/Form1.js"]) {
    write(path.split("/").pop(),decode(chunk(path)).replaceAll('"gultall/ui"',JSON.stringify(sdk+"ui.js"))
        .replace("../Resources.generated.js","./Resources.generated.js"));
}
const without=new Map(ws.files);
without.delete(next);
session.resourceEdit(without,file);
session.save();
check(!disk.has(next),"delete");
let missing;
try {await compile(host,ws.files,new Map());} catch (e) {missing=e.diagnostics?.[0];}
check(missing?.path===file && missing.component===image.id,"missing resource location");
remove(ws.design,lookup(ws.design,save.id));
check(!lookup(ws.design,button.id).action && !lookup(ws.design,popup.id).properties.items.length,"unlink");
disk.clear();
globalThis.Package={resource:path=>new Uint8Array(chunk(path))};
const Form=(await import(temp+"/Form1.js")).default;
const form=new Form();
check(form.image1.picture.width===1 && form.logo.toHex()===logo.toHex(),"package-only rendering");
check(form.button1.contextMenu===form.popupMenu1,"context menu");
const e={type:"keyDown",code:31,ctrl:true};
check(form.onKeyDown(e) && form.count===1,"shortcut once");
form.onKeyDown({...e,repeat:true});
check(form.count===1,"ignore repeat");
form.action1.text="Save again";
form.button1.onClick();
check(form.button1.text==="Save again" && form.count===2,"shared action");
form.action1.enabled=false;
form.onKeyDown(e);
check(!form.button1.enabled && form.count===2,"shared state");
form.action1.enabled=true;
form.show();
const send=(type,props)=>receive(1,{type,width:form.width,height:form.height,focused:true,...props});
send("paint",{draw:()=>0});
form.button1.focus();
send("keyDown",{code:68,shift:true});
send("keyDown",{code:28});
check(form.count===3,"Shift+F10 opens the generated popup");
const {x,y}=form.button1.bounds;
send("pointerDown",{x:x+4,y:y+4,code:273});
send("pointerUp",{x:x+4,y:y+4,code:273});
send("keyDown",{code:28});
check(form.count===4,"right-click opens the generated popup");
form.close();
print("Resources PASS");
