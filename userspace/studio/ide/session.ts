import {canonical, freshId, newManifest, manifests, projectInput, parseProject, projectActions, type Design, type Project} from "./project.js";
import {palette} from "./palette.js";
import {apply, changes, History, type Carets, type Files} from "./history.js";
import {Recovery, scan, type Choice} from "./recovery.js";

declare const Rad:{
    home:string;
    regularFile(path:string):boolean;
    randomIdBytes():ArrayBuffer;
    create(root:string,files:[string,string][]):void;
};

export function defaultPath():string { return Rad.home+"/Hello"; }
export function id():string { return freshId(new Uint8Array(Rad.randomIdBytes())); }
export function json(data:unknown):string { return JSON.stringify(data,null,2)+"\n"; }

function read(files:Map<string,string>):Project {
    const result=parseProject(files,type=>type==="Form"?["closing"]:type==="UserControl"?[]:
        Object.hasOwn(palette,type)?palette[type].events:undefined,undefined,true);
    if (!result.ok) {
        const d=result.error;
        throw Error(d.path+":"+d.line+":"+d.column+" "+d.message);
    }
    return result.value;
}

function addDesign(files:Map<string,string>,name:string):string {
    const path="forms/"+name+".form.json";
    const design:Design={format:1,id:id(),name,module:name+".ts",size:[400,264],children:[],bindings:[]};
    files.set(path,json(design));
    files.set("forms/"+design.module,`import {MessageBox} from "gultall/ui";
import {${name}Form} from "./${name}.generated.js";

export default class ${name} extends ${name}Form {
}
`);
    return path;
}

export function newProject(root:string):Files {
    const name=root.split("/").at(-1)!;
    if (!canonical(name) || !name.trim() || root.includes("\0")) throw Error("Enter a new folder path");
    const files=new Map([
        [newManifest(name),json({format:1,id:id(),name,version:"1.0.0",type:"graphical",
                              entry:"main.ts",runtimeApi:1,dependencies:{}})],
        [".folder.jsonc",json({actions:projectActions})],
        ["main.ts",`import {Application} from "gultall/ui";
import Form1 from "./forms/Form1.js";

new Application().run(new Form1());
`],
    ]);
    addDesign(files,"Form1");
    read(files);
    Rad.create(root,[...files]);
    return files;
}

export function modulePath(path:string,design:Design):string {
    return path.slice(0,path.lastIndexOf("/")+1)+design.module;
}

// Save against the same inputs that the user opened. Never regenerate an
// entry point, copy a binary asset through text, or overwrite unrelated edits.
export class Session {
    readonly files:Files;
    readonly saved:Files;
    project:Project;
    revision=0;
    private recorded:Files;
    private readonly history=new History();
    private readonly recovery:Recovery;
    private captured=-1;
    private paired=new Map<string,string>();

    static open(root:string,choose:Choice):Session {
        const input=projectInput(root,Rad);
        return new Session(input.root,choose,input.leaf);
    }

    constructor(readonly root:string,choose:Choice=()=>"cancel",leaf?:string) {
        if (!root.trim() || /[\x00-\x1f]/.test(root)) throw Error("Enter a project folder path");
        const disk=scan(root);
        const paths=manifests(disk);
        if (paths.length!==1 || (leaf && paths[0]!==leaf))
            throw Error("Expected exactly one .studio or project.json manifest in "+root);
        this.recovery=new Recovery(root,disk.get(paths[0])!);
        const {saved,files}=this.recovery.open(disk,choose);
        this.files=files;
        this.saved=saved;
        this.project=read(this.files);
        this.index();
        this.recorded=new Map(files);
        if (!this.forms.length && this.project.manifest.type!=="console") throw Error("Open a graphical project with a form");
    }

    private index():void {
        // Keep removed pairs addressable for Undo and per-document Discard.
        for (const [path,d] of this.project.designs)
            this.paired.set(modulePath(path,d),path);
    }

    private doc(path:string):string { return this.paired.get(path)??path; }

    isDirty(path:string):boolean {
        return changes(this.saved,this.files).some(([key])=>this.doc(key)===this.doc(path));
    }

    // One call per gesture. Handler generation and rename can touch both
    // representations (and other modules) before publishing the transaction.
    changed(path:string,carets?:Carets):void {
        const edits=changes(this.recorded,this.files);
        if (!edits.length) return;
        const docs=new Set(edits.map(([key])=>this.doc(key)));
        if (path) docs.add(this.doc(path));
        this.history.push(docs,edits,carets);
        this.advance();
    }

    private advance():void {
        this.recorded=new Map(this.files);
        this.revision++;
    }

    canUndo(path:string):boolean { return this.history.can(this.doc(path),false); }
    canRedo(path:string):boolean { return this.history.can(this.doc(path),true); }
    historyCaret?:{path:string;position:number};
    undo(path:string):boolean { return this.move(path,false); }
    redo(path:string):boolean { return this.move(path,true); }

    private move(path:string,redo:boolean):boolean {
        this.changed("");
        return this.history.move(this.doc(path),redo,(list,carets)=>{
            this.accept(apply(this.files,list,redo));
            this.historyCaret=carets && {path:carets.path,position:redo?carets.after:carets.before};
            this.advance();
        });
    }

    snapshot():void {
        this.changed("");
        if (this.captured===this.revision) return;
        this.recovery.snapshot(this.saved,this.files);
        this.captured=this.revision;
    }

    get forms():string[] {
        return [...this.project.designs.keys()].filter(p=>p.startsWith("forms/")).sort();
    }

    get modules():string[] {
        const entry=this.project.manifest.entry;
        return [entry,...[...this.project.modules].filter(p=>p!==entry).sort()];
    }

    get mustReopen():boolean { return this.recovery.mustReopen; }

    get dirty():boolean {
        return this.saved.size!==this.files.size ||
            [...this.files].some(([path,text])=>this.saved.get(path)!==text);
    }

    add(form:boolean):string {
        this.changed("");
        const files=new Map(this.files);
        for (let i=1;;i++) {
            const name=(form?"Form":"Module")+i;
            if (form && ([...this.project.designs.values()].some(d=>d.name===name) ||
                files.has("forms/"+name+".ts") || files.has("forms/"+name+".form.json"))) continue;
            const path=form?addDesign(files,name):name+".ts";
            if (!form) {
                if (files.has(path)) continue;
                files.set(path,"export {};\n");
            }
            this.accept(files);
            this.changed(path);
            return path;
        }
    }

    removal(path:string):string[] {
        const design=this.project.designs.get(path);
        const paths=design?[path,modulePath(path,design)]:[path];
        if (paths.includes(this.project.manifest.entry)) throw Error("Keep the application entry point");
        if (design && this.forms.length<2) throw Error("Keep at least one form");
        if (!design && [...this.project.designs].some(([key,d])=>modulePath(key,d)===path))
            throw Error("Remove this module with its form");
        return paths;
    }

    remove(path:string):void {
        this.changed("");
        const files=new Map(this.files);
        for (const p of this.removal(path)) files.delete(p);
        this.accept(files);
        this.changed(path);
    }

    resourceEdit(files:Files,path:string):void {
        this.changed("");
        this.accept(files);
        this.changed(path);
    }

    private accept(files:Map<string,string>):void {
        this.project=read(files);
        this.index();
        this.files.clear();
        for (const [path,text] of files) this.files.set(path,text);
    }

    onSaved?:()=>void;
    save(path?:string):void {
        this.changed("");
        const writes=changes(this.saved,this.files)
            .filter(([key])=>path===undefined || this.doc(key)===this.doc(path));
        read(apply(this.saved,writes,true));
        this.recovery.save(this.saved,this.files,writes,path===undefined);
        this.onSaved?.();
        this.captured=this.revision;
    }

    discard(path?:string):void {
        const writes=changes(this.saved,this.files)
            .filter(([key])=>path===undefined || this.doc(key)===this.doc(path));
        const next=apply(this.files,writes,false);
        read(next);
        this.recovery.snapshot(this.saved,next);
        this.accept(next);
        this.history.forget(path===undefined?undefined:this.doc(path));
        this.advance();
        this.captured=this.revision;
    }
}
