// Run against the bootstrapped toolkit. Model the native host's checked
// per-file writes and inject a conflicting update partway through a save.
const {Session,newProject}=await import(scriptArgs[1]+"/session.js");
let disk, next=0;
const privateData=new Map();
globalThis.Rad={
    location:path=>path,identity:()=>"1:1",
    record:(dir,name)=>(dir===root?disk.get(name):privateData.get(dir+"/"+name))??null,
    home:"/home/user",
    randomIdBytes() {
        const b=new Uint8Array(16);
        b[0]=++next;
        return b.buffer;
    },
    create(root,files) { disk=new Map(files); },
    directory() { return true; },
    scan(root,read) {
        for (const [path,text] of disk) if (!path.startsWith(".")) read(path,text);
    },
    save(dir,path,before,after) {
        if (dir!==root) { privateData.set(dir+"/"+path,after); return; }
        if ((disk.get(path)??null)!==before) throw Error("conflict");
        if (after===null) disk.delete(path);
        else disk.set(path,after);
    },
};
function check(value) { if (!value) throw Error("workspace assertion failed"); }
function fails(action,match) {
    try { action(); }
    catch (e) { if (String(e).includes(match)) return; throw e; }
    throw Error("expected "+match);
}
const root="/home/user/Hello";
newProject(root);
const original=disk.get("main.ts")+"\n// User change 🐝\n";
disk.set("main.ts",original);
let project=new Session(root);
fails(()=>project.remove("main.ts"),"entry point");
fails(()=>project.remove("forms/Form1.form.json"),"at least one form");
const second=project.add(true),unit=project.add(false);
check(project.dirty && project.forms.length===2 && project.files.has("forms/Form2.ts"));
fails(()=>project.remove("forms/Form2.ts"),"with its form");
project.files.set(unit,"export const value=1;\n");
disk.set(unit,"external");
fails(()=>project.save(),"conflict");
check(disk.get(unit)==="external" && !disk.has(second) && !disk.has("forms/Form2.ts"));
check(project.dirty && project.files.get(unit).includes("value=1"));
disk.delete(unit);
project.save();
check(!project.dirty && disk.get("main.ts")===original);
project=new Session(root);
check(project.forms.length===2 && project.modules.includes(unit));
project.remove(second);
project.remove(unit);
project.save();
check(!disk.has(second) && !disk.has("forms/Form2.ts") && !disk.has(unit));
check(disk.get("main.ts")===original);

let owner,handle=0;
const requests=[];
globalThis.Application={peer(form){owner=form;return ++handle;},dispose(){},timer(){},
    request(peer,line){requests.push(JSON.parse(line.slice(1)));},
    loadPreferences:()=>"{}",savePreferences(){}};
globalThis.NativeWindow={
    open:()=>handle,close(){},placement:()=>[0,0,780,510],updateDisplay(){},invalidate(){},focus(){},
};
const {settings,arrange}=await import(scriptArgs[1]+"/panes.js");
const layout=settings({left:-4,split:"50",right:12000,project:"bad"});
check(layout.left===104 && layout.right===174 && layout.project===true);
const big=arrange(layout,1280,720,56);
check(big.project.width===174 && big.properties.height>0 && big.center.width>=960);
for (const w of [280,480,780,1000]) {
    for (const h of [110,320,510,860]) {
        const {center,project,toolbox}=arrange({...layout,output:true},w,h,56);
        check(center.width>=0 && center.height>=0 && toolbox.width<=center.x);
        check(center.x+center.width<=project.x && project.x+project.width===w);
    }
}
check(JSON.stringify(big)===JSON.stringify(arrange(layout,1280,720,56)));

// Drive the real shell and session through an in-memory form host. A project
// argument bypasses the chooser, so this also runs before desktop startup.
const sdk=scriptArgs[1];
const {MessageBox}=await import(sdk+"/ui.js");
const {Trust}=await import(sdk+"/trust.js");
new Trust(project).decide("trust");
scriptArgs[1]=root;
let choice="cancel",questions=0;
MessageBox.show=()=>{questions++;return choice;};
await import(sdk+"/studio.js");
function key(code,ctrl=false,shift=false) {
    check(owner.onKeyDown({type:"keyDown",code,ctrl,shift,repeat:false}));
}
const surface=owner.controls.find(c=>c.id===40);
check(handle===1 && surface.visible);
check(requests.length===1 && requests[0].op==="warm" && requests[0].path==="main.ts");
key(88);
check(!surface.visible);
{
    const editor=owner.controls.find(c=>c.id===300);
    const original=editor.text;
    editor.select(0,0);
    editor.replaceSelection("🐝 event.tex");
    const before=editor.selectionCaret;
    editor.select(before-3,before);
    editor.replaceSelection("text");
    editor.select(0,0);
    key(44,true);
    check(editor.selectionCaret===before && editor.selectionAnchor===before);
    key(21,true);
    check(editor.selectionCaret===before+1);
    key(44,true);
    editor.replaceSelection("t");
    check(editor.text==="🐝 event.text"+original);
    key(44,true);
    key(44,true);
    check(editor.text===original);
}
key(88);
check(surface.visible);
const tool=owner.controls.find(c=>c.id===41);
tool.onClick({type:"click"});
surface.onPointerDown({code:272,x:40,y:60});
surface.onPointerUp({code:272,x:40,y:60});
key(17,true);
check(questions===1 && surface.visible); // cancel dirty tab close
choice="save";
key(17,true);
check(questions===2 && !surface.visible);
check(JSON.parse(disk.get("forms/Form1.form.json")).children.length===1);
check(disk.get("main.ts")===original);
// Select Form1 without opening it. Form2 stays active even on cancellation.
const control=id=>owner.controls.find(c=>c.id===id);
const commands=control(100).groups.find(g=>g.text==="Project").items;
const remove=commands.find(a=>a.text==="Remove");
check(!remove.enabled);
commands.find(a=>a.text==="Add Form").execute();
key(31,true,true);
const list=control(200);
list.setBounds(0,0,160,130);
list.topIndex=0;
check(list.selectedIndex===1);
list.onPointerDown({code:272,x:6,y:6});
check(list.selectedIndex===0);
let prompts=[];
MessageBox.show=(_,text)=>{prompts.push(text);return "cancel";};
check(remove.execute());
control(204).onClick();
check(prompts.length===2 && prompts.every(text=>text==="Remove on save?\nforms/Form1.form.json\nforms/Form1.ts"));
key(31,true,true);
for (const form of ["Form1","Form2"]) for (const suffix of [".form.json",".ts"])
    check(disk.has("forms/"+form+suffix));
MessageBox.show=()=>"discard";
check(remove.execute());
key(31,true,true);
for (const suffix of [".form.json",".ts"])
    check(!disk.has("forms/Form1"+suffix) && disk.has("forms/Form2"+suffix));
// Exercise the same menu commands and hit targets as the desktop. When both
// right bodies collapse, each header must remain independent of the other.
const view=control(100).groups.find(g=>g.text==="View").items.slice(2);
const panes=view.map((_,i)=>control(i+2));
function frame(width,height) {
    owner.route({type:"paint",width,height,draw:()=>8});
    for (const [i,b] of panes.entries()) {
        check(b.visible && b.tabStop && b.width>0 && b.height>0);
        check(b.x>=0 && b.y>=57 && b.x+b.width<=width && b.y+b.height<=height-22);
        const body=[control(43),list,control(13),control(14)][i];
        check(view[i].checked===(body.visible && body.width>0 && body.height>0));
        check(b.accessibleName===(view[i].checked?"Collapse ":"Restore ")+view[i].text);
    }
}
function press(b) {
    for (const type of ["pointerDown","pointerUp"])
        owner.route({type,x:b.x+9,y:b.y+9,code:272});
    check(owner.activeControl===b);
}
for (const [w,h] of [[461,343],[480,320],[340,240],[280,200],[780,510],[1120,640]]) {
    frame(w,h);
    const initial=panes.map(b=>[b.x,b.y,b.width,b.height]);
    const docWidth=control(10).width;
    for (const [i,b] of panes.entries()) {
        const before=view[i].checked;
        press(b);
        frame(w,h);
        check(view[i].checked!==before);
        owner.route({type:"keyDown",code:28});
        frame(w,h);
        check(view[i].checked===before && owner.activeControl===b);
    }
    for (const action of view) if (action.checked) check(action.execute());
    frame(w,h);
    check(control(10).width>docWidth && !tool.visible && !list.visible);
    check(panes[1].y+panes[1].height===panes[2].y);
    frame(480,320);
    frame(w,h);
    for (const [i,b] of panes.entries()) {
        press(b);
        frame(w,h);
        check(view[i].checked);
        if (i<3) {
            owner.route({type:"keyDown",code:15});
            check(owner.activeControl===panes[i+1]);
        }
    }
    check(view[3].execute());
    frame(w,h);
    check(JSON.stringify(initial)===JSON.stringify(panes.map(b=>[b.x,b.y,b.width,b.height])));
}
print("workspace passed");
