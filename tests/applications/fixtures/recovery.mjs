// Bootstrap the installed Session against a checked in-memory host. Capture
// disk images mid-write to model an exit before catch/finally can run.
const {Session,newProject}=await import(scriptArgs[1]+"/session.js");
function check(value,what) { if (!value) throw Error("recovery: "+what); }
function fails(run,reason) {
    try { run(); }
    catch (e) { if (String(e).includes(reason)) return; throw e; }
    throw Error("expected "+reason);
}

const root="/home/user/Hello",design="forms/Form1.form.json",source="forms/Form1.ts";
let disk,privateFiles=new Map(),next=0,afterWrite,failPath,failRollback;
const target=dir=>dir===root?disk:privateFiles;
globalThis.Rad={
    home:"/home/user",
    location:r=>r,
    randomIdBytes:()=>new Uint8Array(16).fill(++next).buffer,
    create(_,entries) { disk=new Map(entries); },
    directory() { return true; },
    scan(_,read) {
        for (const [path,text] of disk) if (!path.startsWith(".")) read(path,text);
    },
    record:(dir,leaf)=>target(dir).get(leaf)??null,
    save(dir,path,before,after) {
        const files=target(dir);
        if (path===failPath || (path===failRollback && after===null)) throw Error("disk full");
        if ((files.get(path)??null)!==before) throw Error("external change");
        if (after===null) files.delete(path);
        else files.set(path,after);
        afterWrite?.(path);
    }
};

const recover=()=>Session.open(root,()=>"restore");
newProject(root);
let s=new Session(root);
const main=s.files.get("main.ts"),owner=s.files.get(source),original=s.files.get(design);
s.files.set("main.ts","first edit");
s.changed("main.ts");
s.snapshot();
s.files.set("main.ts","latest edit");
s.changed("main.ts");
s.save(design);
s.snapshot();
check(recover().files.get("main.ts")==="latest edit" && disk.get("main.ts")===main,"clean Save active");
check(s.undo("main.ts") && s.undo("main.ts") && !s.dirty,"undo to clean");
s.save();
check(!privateFiles.size && !new Session(root).dirty,"clean Save All retires stale recovery");
const second=s.add(true);
s.files.set("main.ts",main+"// independent change\n");
s.changed("main.ts");
const edit=JSON.parse(original);
edit.children.push({id:"btn",name:"button1",type:"Button",bounds:[4,5,90,32],
    anchors:["left","top"],tabIndex:0,properties:{text:"Test"}});
edit.bindings.push({id:"tap",source:"btn",event:"click",handler:"button1_click"});
s.files.set(design,JSON.stringify(edit));
s.files.set(source,owner.replace("Form {","Form {\n    button1_click(){}"));
s.changed(design);
check(s.isDirty(source) && s.canUndo(source),"shared document");
check(s.undo(source) && s.files.get(design)===original && s.files.get(source)===owner,"paired undo");
check(s.isDirty("main.ts") && s.isDirty(second),"independent histories");
check(s.redo(design) && s.files.get(source).includes("button1_click"),"paired redo");
s.save(source);
check(!s.isDirty(design) && s.dirty && disk.get("main.ts")===main && !disk.has(second),"Save active");
check(disk.get(source).includes("button1_click") && JSON.parse(disk.get(design)).bindings.length===1,"saved pair");
s.snapshot();
fails(()=>Session.open(root,()=>"cancel"),"canceled");
s=recover();
check(s.files.has(second) && s.dirty && s.files.get("main.ts").includes("independent"),"resume dirty documents");
s.discard("main.ts");
check(s.files.get("main.ts")===main && s.dirty,"discard active");
let interrupted;
afterWrite=path=>{
    if (path===second && disk.has(second)) interrupted=[new Map(disk),new Map(privateFiles)];
};
failPath="forms/Form2.ts";
fails(()=>s.save(),"disk full");
check(!s.mustReopen && !disk.has(second) && s.dirty && !disk.has(".studio-saving"),"rollback");
afterWrite=undefined;
failRollback=second;
fails(()=>s.save(),"Incomplete save");
check(s.mustReopen && disk.has(".studio-saving") && privateFiles.size,"close after rollback failure");
failPath=failRollback=undefined;
s=recover();
check(!s.mustReopen && s.files.has(second) && !disk.has(second) && s.dirty,"retry failed rollback on open");
s.save();
check(disk.has(second) && !privateFiles.size && !s.dirty,"retry");
[disk,privateFiles]=interrupted;
check(disk.has(second) && !disk.has("forms/Form2.ts") && disk.has(".studio-saving"),"cut during save");
s=recover();
check(s.dirty && !disk.has(second) && s.forms.length===2,"restore interrupted membership");
s.save();
check(disk.has(second) && !disk.has(".studio-saving"),"complete interrupted save");
s.remove(second);
s.snapshot();
s=recover();
check(s.forms.length===1 && disk.has(second),"removed form remains recoverable");
s.discard();
check(s.forms.length===2 && !privateFiles.size,"discard restored removal");

s.files.set("main.ts","mine");
s.changed("main.ts");
s.snapshot();
disk.set("main.ts","theirs");
s=Session.open(root,summary=>{
    check(summary.includes("conflict"),"inspect conflicts");
    return "restore";
});
check(s.files.get("main.ts")==="mine" && s.dirty,"dirty conflict");
fails(()=>s.save(),"main.ts");
check(disk.get("main.ts")==="theirs","newer disk file retained");
s=Session.open(root,()=>"discard");
check(s.files.get("main.ts")==="theirs" && !s.dirty && !privateFiles.size,"discard keeps disk");
s.files.set(source,"old");
s.changed(source);
s.files.set(source,"new");
s.files.set("main.ts","shared");
s.changed(source);
s.discard("main.ts");
check(!s.undo(source) && s.files.get(source)==="new","discard cannot cross a shared undo gap");
print("Recovery PASS");
