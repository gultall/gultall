// Run against the bootstrapped toolkit. Model the native host's checked
// per-file writes and inject a conflicting update partway through a save.
const {Session,newProject}=await import(scriptArgs[1]+"/session.js");
let disk, next=0;
globalThis.Rad={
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
    save(root,path,before,after) {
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

// Deliver a sibling editor change during the nested confirmation pump.
const windows=new Map();
let handle=0;
globalThis.Application={peer(form){windows.set(form.title,form);return ++handle;},dispose(){}};
globalThis.NativeWindow={
    open:()=>handle,close(){},placement:()=>[0,0,400,264],updateDisplay(){},invalidate(){},
};
const {MessageBox}=await import(scriptArgs[1]+"/ui.js");
await import(scriptArgs[1]+"/studio.js");
const toolbar=windows.get("App Studio").controls;
const browser=windows.get("Project").controls;
browser[1].onClick(); // Add Form2
toolbar[8].onClick(); // Open Form2 source
const editor=windows.get("forms/Form2.ts").controls[0];
toolbar[7].onClick(); // Reselect Form2
let edits=0;
MessageBox.show=()=>{
    editor.text+="// change "+(++edits)+"\n";
    editor.onChange();
    return "discard";
};
browser[3].onClick();
check(windows.get("Form2").visible && toolbar[1].text.includes("canceled"));
toolbar[5].onClick(); // Close
check(windows.get("Form2").visible && toolbar[1].text.includes("canceled"));
toolbar[4].onClick(); // Save both newer edits
check(edits===2 && disk.get("forms/Form2.ts").endsWith("// change 1\n// change 2\n"));
print("workspace passed");
