// Use the installed SDK, real designer gestures, project history and compiler.
// Keep the host boundary limited to storage, double-click timing and drawing.
const root="/home/user/Palette", disk=new Map(), privateData=new Map();
let count=0;
globalThis.Rad={
    home:"/home/user",location:path=>path,directory:()=>true,
    record:(dir,name)=>(dir===root?disk:privateData).get(name)??null,
    randomIdBytes:()=>new Uint8Array(16).fill(++count).buffer,
    create:(_,files)=>{for (const [path,text] of files) disk.set(path,text);},
    scan:(_,read)=>disk.forEach((text,path)=>read(path,text)),
    save(dir,path,before,after){
        const target=dir===root?disk:privateData;
        if ((target.get(path)??null)!==before) throw Error("conflict "+path);
        if (after===null) target.delete(path); else target.set(path,after);
    },
};
globalThis.Application={timer(_,delay){if (delay!==650) throw Error("Started a project timer");}};
function check(x,label) {if (!x) throw Error(label);}
const sdk=scriptArgs[1], path=sdk+"/gultall/";
const {Graphics,palette}=await import(path+"ui.js");
const {Session,newProject,id,json}=await import(path+"session.js");
const {designer}=await import(path+"designer.js");
const {arrange,lookup,sources}=await import(path+"stock.js");
const {compile}=await import(sdk+"/rad/pipeline.mjs");
newProject(root);
let session=new Session(root),selected,source,caret;
const file=session.forms[0];
const ws={
    id,path:file,form:{peer:1},projectName:session.project.manifest.name,
    get design(){return session.project.designs.get(file);},
    get files(){return session.files;},
    changed(){this.files.set(file,json(this.design));session.changed(file);},
    inspect(c){selected=c;},status(){},
    edit(path,position){source=path;caret=position;},
};
const {surface,tools,select}=designer(()=>ws);
surface.invalidate=()=>{};
const find=name=>tools.find(c=>c.accessibleName===name);
const signatures=new Set();
const area={x:0,y:0,width:104,height:314};
const layout=()=>{
    tools.layout(area);
    for(const item of tools) item.bounds={x:item.x,y:item.y,width:item.width,height:item.height};
};
for(const t of tools) t.enabled=true;
layout();
check(find("TextBox").visible,"first group");
find("Standard").onClick();layout();
check(!find("TextBox").visible,"collapse category");
find("Standard").onClick();layout();
const seen=new Set();
for (let i=0;i<40;i++) {
    for (const t of tools) if (t.visible && Object.hasOwn(palette,t.accessibleName)) {
        check(t.hint.includes(t.accessibleName),t.accessibleName+" tooltip");
        if (seen.has(t.accessibleName)) continue;
        const trace=[];
        t.onPaint({...t.bounds,graphics:new Graphics((...args)=>trace.push(args),0,0,34,34)});
        signatures.add(JSON.stringify(trace));
        seen.add(t.accessibleName);
    }
    find("Scroll toolbox down").onClick();layout();
}
check(seen.size===Object.keys(palette).length,"missing palette entries");
check(seen.size===signatures.size,"duplicate symbols");

const width=1700,height=1300;
surface.bounds={x:130,y:5,width,height};
ws.design.size=[1650,1230];ws.changed();
function drop(name,x,y) {
    const t=find(name);
    t.onPointerDown({code:272});
    t.onPointerUp({x:x+12+surface.bounds.x-t.bounds.x,y:y+36+surface.bounds.y-t.bounds.y,inside:false});
    check(selected?.type===name,name+" drop");
}
function point(x,y) {return {code:272,x:x+12,y:y+36};}
function move(x,y,dx,dy) {
    surface.onPointerDown(point(x,y));
    surface.onPointerMove(point(x+dx,y+dy));
    surface.onPointerUp(point(x+dx,y+dy));
}
let visual=0;
for (const [name,info] of Object.entries(palette)) {
    const x=4+(visual%6)*270,y=4+Math.floor(visual/6)*180;
    drop(name,x,y);
    const id=selected.id;
    if (!info.nonvisual) {
        visual++;
        move(x+4,y+4,5,5);
        const [left,top,w,h]=selected.bounds;
        check(left===x+5 && top===y+5,name+" move");
        move(left+w-4,top+h-4,3,4);
        check(selected.bounds[2]===w+3 && selected.bounds[3]===h+4,name+" resize");
    }
    surface.onKeyDown({code:111});
    check(!lookup(ws.design,id),name+" delete");
    check(session.undo(file),name+" undo");
    select(lookup(ws.design,id));
    check(selected?.type===name,name+" restored");
}
const panel=ws.design.children.find(c=>c.type==="GroupBox");
const [px,py]=panel.bounds;
drop("Button",px+17,py+39);
const nested=selected.id;
check(panel.children[0]===selected && String(selected.bounds)==="11,10,112,32","relative bounds");
move(px+20,py+42,4,3);
check(selected.id===nested && String(selected.bounds)==="15,13,112,32","nested movement");
const placed=arrange(ws.design,1650,1206,()=>12);
check(placed.length===visual+1,"layout");
for (const item of placed) check(item.control.constructor.name===item.model.type,"stock "+item.model.type);
surface.onPaint({form:ws.form,width,height,graphics:new Graphics(()=>12,0,0,width,height)});
select(panel);
surface.onKeyDown({code:111});
check(!lookup(ws.design,nested),"delete subtree");
check(session.undo(file) && lookup(ws.design,nested),"undo subtree");

const timer=ws.design.components[0];
select(timer);
surface.onKeyDown({code:106,ctrl:true});
check(ws.design.components[1]===timer,"reorder tray");
for (let i=0;i<4;i++) {
    const e={code:272,x:24+Math.floor((width-48)/Math.floor((width-48)/120))+16,y:height-15};
    surface.onPointerDown(e);surface.onPointerUp(e);
}
check(ws.design.bindings.length===1 && ws.design.bindings[0].source===timer.id,"one timer binding");
check(caret>0 && ws.files.get(source).includes("TickEvent"),"tick navigation");
const code=ws.files.get(source);
surface.onKeyDown({code:111});
check(!ws.design.bindings.length && ws.files.get(source)===code,"remove binding without deleting code");
check(session.undo(file),"restore timer");
const identities=sources(ws.design).map(c=>c.id);
session.save();
session=new Session(root);
check(String(sources(ws.design).map(c=>c.id))===String(identities),"reopen identities");
check(ws.design.bindings[0].source===timer.id && lookup(ws.design,nested),"reopen nested control and binding");
await compile({encode:s=>Uint8Array.from(s,c=>c.charCodeAt(0)).buffer},ws.files,new Map());
print("Toolbox PASS",seen.size,"components");
