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
print("workspace passed");
