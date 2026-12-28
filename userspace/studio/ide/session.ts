import {canonical, freshId, parseProject, projectActions, type Design, type Project} from "./project.js";
import {palette} from "./palette.js";

declare const Rad:{
    home:string;
    randomIdBytes():ArrayBuffer;
    scan(root:string, read:(path:string,value:string|ArrayBuffer)=>void):void;
    create(root:string,files:[string,string][]):void;
    directory(path:string,ensure:boolean):boolean;
    save(root:string,path:string,previous:string|null,text:string|null):void;
};

export function defaultPath():string { return Rad.home+"/Hello"; }
export function id():string { return freshId(new Uint8Array(Rad.randomIdBytes())); }
export function json(data:unknown):string { return JSON.stringify(data,null,2)+"\n"; }

function read(files:Map<string,string>):Project {
    const result=parseProject(files,type=>type==="Form"?["closing"]:type==="UserControl"?[]:
        Object.hasOwn(palette,type)?palette[type].events:undefined);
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

export function newProject(root:string):void {
    const name=root.split("/").at(-1)!;
    if (!canonical(name) || !name.trim() || root.includes("\0")) throw Error("Enter a new folder path");
    const files=new Map([
        ["project.json",json({format:1,id:id(),name,version:"1.0.0",type:"graphical",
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
}

export function modulePath(path:string,design:Design):string {
    return path.slice(0,path.lastIndexOf("/")+1)+design.module;
}

// Save against the same inputs that the user opened. Never regenerate an
// entry point, copy a binary asset through text, or overwrite unrelated edits.
export class Session {
    readonly files=new Map<string,string>();
    readonly saved:Map<string,string>;
    project:Project;

    constructor(readonly root:string) {
        if (!root.trim() || root.includes("\0")) throw Error("Enter a project folder path");
        Rad.scan(root,(path,data)=>this.files.set(path,typeof data==="string"?data:""));
        this.saved=new Map(this.files);
        this.project=read(this.files);
        if (!this.forms.length) throw Error("Open a graphical project with a form");
    }

    get forms():string[] {
        return [...this.project.designs.keys()].filter(p=>p.startsWith("forms/")).sort();
    }

    get modules():string[] {
        const entry=this.project.manifest.entry;
        return [entry,...[...this.project.modules].filter(p=>p!==entry).sort()];
    }

    get dirty():boolean {
        return this.saved.size!==this.files.size ||
            [...this.files].some(([path,text])=>this.saved.get(path)!==text);
    }

    add(form:boolean):string {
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
        const files=new Map(this.files);
        for (const p of this.removal(path)) files.delete(p);
        this.accept(files);
    }

    private accept(files:Map<string,string>):void {
        this.project=read(files);
        this.files.clear();
        for (const [path,text] of files) this.files.set(path,text);
    }

    save():void {
        read(this.files);
        const writes:[string,string|null,string|null][]=[];
        for (const path of new Set([...this.files.keys(),...this.saved.keys()])) {
            const before=this.saved.get(path)??null,after=this.files.get(path)??null;
            if (before===after) continue;
            if (path.startsWith("assets/") || !canonical(path)) throw Error("Invalid source path");
            writes.push([path,before,after]);
        }
        // Per-file checked publication. Roll back completed changes in reverse
        // order on failure. Keep all editor buffers available for recovery.
        let done=0;
        try {
            for (const [path,before,after] of writes) {
                if (path.startsWith("forms/") && before===null) Rad.directory(this.root+"/forms",true);
                Rad.save(this.root,path,before,after);
                done++;
            }
        } catch (error) {
            const failures=[];
            while (done) {
                const [path,before,after]=writes[--done];
                try { Rad.save(this.root,path,after,before); }
                catch { failures.push(path); }
            }
            if (failures.length) throw Error(String(error)+"\nCheck on disk: "+failures.join(", "));
            throw error;
        }
        this.saved.clear();
        for (const [path,text] of this.files) this.saved.set(path,text);
    }
}
