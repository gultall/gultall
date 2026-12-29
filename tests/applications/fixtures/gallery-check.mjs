// Run under the SDK bootstrap QuickJS with the staged share path as argv[1].
function check(ok,message) { if (!ok) throw Error(message); }
let id=0,handle=0,surfaces;
const tasks=new Map(),windows=new Map();
globalThis.Application={
    timer(peer,delay,fn) { tasks.set(++id,fn); return id; },
    cancel(task) { return tasks.delete(task); },
    peer() { return ++id; },
    dispose() {},
    exit() {},
};
globalThis.NativeWindow={
    open(title,width,height,owner,controls,receive) {
        surfaces=controls;
        windows.set(++handle,receive);
        return handle;
    },
    close(id) { windows.delete(id); },
    invalidate() {}, updateDisplay() {},
    directory:()=>["Pictures/","readme.txt"],
    home:()=>"/home/user",
    pathKind:path=>path.endsWith("Pictures")?2:1,
};
const sdk=scriptArgs[1];
const ui=await import(sdk+"/gultall/ui.js");
const {compile}=await import(sdk+"/rad/pipeline.mjs");
const {starter}=await import(sdk+"/rad/templates.mjs");
const random=()=>new Uint8Array(16).fill(++id).buffer;
const files=starter("Gallery",false,random);
const path="forms/Document.form.json",design=JSON.parse(files.get(path));
design.components=[];
const {freshId}=await import(sdk+"/rad/project.js");
for (const [type,meta] of Object.entries(ui.palette)) {
    if (meta.group==="Commands") {
        // Command descriptors are resolved by the form generator (IDs,
        // key labels, icon names), not assigned to windowless controls.
        design.components.push({id:freshId(new Uint8Array(random())),type,name:"test"+type,
                                properties:meta.properties});
        continue;
    }
    const control=meta.nonvisual ? new ui[type]() : new ui[type](1,0,0,100,50);
    for (const [key,value] of Object.entries(meta.properties))
        check(JSON.stringify(control[key])===JSON.stringify(value),type+"."+key);
    if (!["Input and feedback","Display and drawing","Nonvisual"].includes(meta.group)) continue;
    const item={id:freshId(new Uint8Array(random())),type,name:"test"+type,properties:meta.properties};
    if (meta.nonvisual) design.components.push(item);
    else design.children.push({...item,bounds:[0,0,100,50],anchors:[],tabIndex:id});
}
files.set(path,JSON.stringify(design));
await compile({encode:s=>Uint8Array.from(s,c=>c.charCodeAt(0)).buffer},files,new Map());

const combo=new ui.ComboBox(1,10,10,130,30);
combo.items=Array.from({length:12},(_,i)=>"Test "+i);
combo.selectedIndex=0;
const form=new ui.Form("Rows",240,300,[combo]);
form.show();
const receive=windows.get(handle);
let rows=0;
combo.onDrawRow=({graphics})=>graphics.fillRect(-10,-10,999,999,0x112233);
const paint=()=>receive(1,{type:"paint",width:240,height:276,
    draw(op,color,x,y,w,h,l,t,cw,ch) {
        if (color===0x112233) {
            check(l>=12 && cw<=122 && ch<=26 && t>=12,"row clip");
            rows++;
        }
        return 0;
    }});
paint();
combo.onKeyDown({code:57});
paint();
check(rows===10,"closed selection and eight popup rows");
combo.onWheel({code:-1});
check(combo.topIndex===1,"wheel");
combo.onKeyDown({code:107});
check(combo.selectedIndex===11 && combo.topIndex===4,"reveal");
combo.onKeyDown({code:1});
check(!combo.popup(276),"escape");
const timer=new ui.Timer();
timer.onTick=async()=>timer.dispose();
timer.start(form);
const callback=tasks.values().next().value;
tasks.clear();
await callback();
check(tasks.size===0,"don't rearm while disposed");

// Designer timers register before a peer exists. Opening a form (including a
// modal form) arms only enabled timers, after all handlers have been bound.
const owner=new ui.Form("Clock"),clock=new ui.Timer(owner),paused=new ui.Timer(owner);
paused.enabled=false;
let resume,ticks=0;
clock.onTick=async function(event) {
    check(this===owner && event.form===owner && event.source===clock,"tick receiver");
    ticks++;
    await new Promise(done=>resume=done);
};
check(clock.enabled && tasks.size===0,"no timer while constructing");
const closed=owner.showModalAsync(form);
check(tasks.size===1,"only enabled timer started");
clock.start(owner);
check(tasks.size===1,"old explicit start keeps one task");
const fire=()=>{
    const [task,fn]=tasks.entries().next().value;
    tasks.delete(task);
    return fn();
};
let pending=fire();
clock.stop();
clock.enabled=true;
check(ticks===1 && tasks.size===0,"never reenter a pending tick");
resume();
await pending;
check(tasks.size===1,"repeat after handler settles");
clock.enabled=false;
paused.enabled=true;
check(tasks.size===1 && !clock.enabled,"runtime disable and enable");
paused.stop();
clock.enabled=true;
pending=fire();
owner.close();
await closed;
resume();
await pending;
check(ticks===2 && !clock.enabled && tasks.size===0,"no rearm after form closes");
const other=new ui.Form("Second clock"),second=new ui.Timer(other);
other.show();
check(tasks.size===1,"independent new instance");
other.close();
check(tasks.size===0 && !second.enabled,"close cancels pending timer");

for (const Dialog of [ui.OpenDialog,ui.SaveDialog,ui.FolderDialog]) {
    const result=new Dialog().showAsync(form);
    windows.get(handle)(1,{type:"keyDown",code:1});
    check(await result===null && form.visible,"cancel owned dialog");
}
const grid=new ui.DataGrid(2,0,0,100,100);
grid.items=["abc\tdef"];
grid.onKeyDown({code:108});
grid.onKeyDown({code:106});
grid.onKeyDown({code:14});
check(grid.items[0]==="abc\tde","cell editing");
const date=new ui.DatePicker(3,0,0,140,32);
date.value="2024-02-29";
date.onKeyDown({code:103});
check(date.value==="2025-02-28","leap year");
for (const nativeMenu of [false,true]) {
    const blank=new ui.Form("Empty");
    blank.nativeMenu=nativeMenu;
    blank.show();
    check(surfaces.length===1,"empty forms can be painted");
    blank.appearance.background=0x123456;
    const fills=[];
    windows.get(handle)(1,{type:"paint",width:400,height:276,draw(op,color){
        if (!op) fills.push(color);
        return 0;
    }});
    check(fills[0]===0x123456,"runtime background on empty form");
    blank.close();
}
const caption=new ui.Label(1,0,0,80,30,"Hello");
const responsive=new ui.Form("Layout",400,300,[caption]);
responsive.onLayout=w=>{
    caption.fontSize=w<400?14:18;
    responsive.appearance.bold=true;
};
responsive.show();
const redraw=NativeWindow.invalidate;
NativeWindow.invalidate=()=>{throw Error("invalidation during paint");};
windows.get(handle)(1,{type:"paint",width:400,height:276,draw:()=>0});
NativeWindow.invalidate=redraw;
check(caption.fontSize===18 && caption.bold,"appearance from layout");
responsive.close();
for (const type of ["Button","TextBox","ListBox","ComboBox","TabControl","CheckBox"]) {
    const control=new ui[type](1,0,0,160,90);
    control.background=0x123456;
    control.text="Hello";
    control.items=["Hello"];
    control.selectedIndex=0;
    if (type==="Button") control.primary=true;
    function trace(enabled,focused) {
        const ops=[];
        const g=new ui.Graphics((...args)=>{ops.push(args);return 10;},0,0,160,90);
        control.onPaint({graphics:control.paintGraphics(g,160,90),width:160,height:90,focused,enabled});
        return JSON.stringify(ops);
    }
    check(trace(true,false)!==trace(false,false),type+" disabled");
    check(trace(true,false)!==trace(true,true),type+" focus");
}
form.close();
print("Gallery host checks passed");
