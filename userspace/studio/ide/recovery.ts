import {decodeAsset,encodeAsset} from "./assets.js";
import {canonical} from "./project.js";
import {apply, changes, type Files, type Change} from "./history.js";

declare const Rad:{
    home:string;
    location(root:string):string;
    record(root:string,name:string):string|null;
    directory(path:string,ensure:boolean):boolean;
    save(root:string,path:string,previous:string|ArrayBuffer|null,text:string|ArrayBuffer|null):void;
    scan(root:string,read:(path:string,value:string|ArrayBuffer)=>void,execute?:boolean):void;
};

export type Choice=(summary:string)=>"restore"|"discard"|"cancel";

export function scan(root:string,execute=false):Files {
    const result:Files=new Map();
    Rad.scan(root,(path,value)=>result.set(path,typeof value==="string"?value:encodeAsset(value)),execute);
    return result;
}

interface Generation {
    format:1;
    location:string;
    manifest:string;
    generation:number;
    edits:Change[];
    pending:string[];
}

const marker=".studio-saving";

function writable(path:string):boolean {
    return canonical(path) && !path.startsWith("build/") &&
        !path.split("/").some(p=>p.startsWith(".")) &&
        (path.startsWith("assets/") || path.endsWith(".ts") || /^forms\/.+\.form\.json$/.test(path) ||
         /^controls\/.+\.control\.json$/.test(path));
}

// A short lookup key only. Always compare the full canonical location and
// manifest as well. The ID from a copied project is not a storage key.
function key(location:string):string {
    let result=0;
    for (let i=0;i<location.length;i++) result=(31*result+location.charCodeAt(i))>>>0;
    return result.toString(16)+".json";
}

function decode(text:string,location:string,manifest:string):Generation {
    const g=JSON.parse(text) as Generation;
    if (g?.format!==1 || g.location!==location || g.manifest!==manifest ||
        !Number.isSafeInteger(g.generation) || !Array.isArray(g.edits) || !Array.isArray(g.pending))
        throw Error("Recovery does not match this project. Check the recovery file.");
    const paths=new Set<string>();
    for (const entry of g.edits) {
        if (!Array.isArray(entry) || entry.length!==3 || typeof entry[0]!=="string" ||
            !writable(entry[0]) || paths.has(entry[0]) ||
            !entry.slice(1).every(v=>v===null || typeof v==="string"))
            throw Error("Invalid recovery data");
        paths.add(entry[0]);
    }
    if (!g.pending.every(p=>paths.has(p))) throw Error("Invalid pending save");
    return g;
}

export function write(root:string,[path,before,after]:Change):void {
    if (!writable(path)) throw Error("Invalid source path: "+path);
    try {
        if (path.startsWith("forms/") && before===null) Rad.directory(root+"/forms",true);
        if (path.startsWith("assets/")) {
            if (before===null) Rad.directory(root+"/assets",true);
            Rad.save(root,path,before===null?null:decodeAsset(before),after===null?null:decodeAsset(after));
        } else Rad.save(root,path,before,after);
    } catch (e) {
        throw Error(path+": "+String(e));
    }
}

// Each checked replacement publishes a complete self-contained generation.
// Keep the prior serialized bytes for conflict detection between IDE sessions.
export class Recovery {
    private readonly directory=Rad.home+"/.app-studio-recovery";
    private readonly location:string;
    private readonly leaf:string;
    private serial=0;
    private previous:string|null=null;
    private blocked=false;

    constructor(private root:string,private manifest:string) {
        this.location=Rad.location(root);
        this.leaf=key(this.location);
    }

    get mustReopen():boolean { return this.blocked; }

    private token():string { return this.leaf+"."+this.serial; }

    private publish(edits:Change[],pending:string[]=[]):void {
        if (this.blocked) throw Error("Incomplete save. Reopen this project to recover.");
        if (!edits.length && !this.previous) return;
        const generation:Generation={format:1,location:this.location,manifest:this.manifest,
            generation:this.serial+1,edits,pending};
        const next=edits.length?JSON.stringify(generation):null;
        if (next) Rad.directory(this.directory,true);
        Rad.save(this.directory,this.leaf,this.previous,next);
        this.previous=next;
        this.serial++;
    }

    open(disk:Files,choose:Choice):{saved:Files;files:Files} {
        const active=Rad.record(this.root,marker);
        if (Rad.directory(this.directory,false)) this.previous=Rad.record(this.directory,this.leaf);
        if (!this.previous) {
            if (active!==null) throw Error("Incomplete save. Reopen as the original user.");
            return {saved:disk,files:new Map(disk)};
        }
        const g=decode(this.previous,this.location,this.manifest);
        this.serial=g.generation;
        if (active!==null && (active!==this.token() || !g.pending.length))
            throw Error("Save belongs to a different recovery generation");
        const pending=g.edits.filter(([p])=>g.pending.includes(p));
        const applied=pending.filter(([p,,after])=>(disk.get(p)??null)===after);
        // If the marker was retired but cleanup was interrupted, treat only
        // the completed Save set as committed. Unrelated dirty tabs survive.
        const committed=active===null && applied.length===pending.length;
        const edits=g.edits.filter(([p])=>!committed || !g.pending.includes(p));
        if (!edits.length) {
            this.publish([]);
            return {saved:disk,files:new Map(disk)};
        }
        const base=active===null?disk:apply(disk,applied,false);
        const conflicts=edits.filter(([p,before])=>(base.get(p)??null)!==before);
        const heading=active===null?"Unsaved changes":"Interrupted save. Undo partial writes.";
        const answer=choose([heading,conflicts.length?"External conflict: "+conflicts[0][0]:
            edits.length+" file(s)",...edits.slice(0,3).map(([p])=>p)].join("\n"));
        if (answer!=="restore" && answer!=="discard") throw Error("Recovery canceled");
        if (active!==null) {
            // Reverse only exact matches of writes from this save. Retain
            // marker and generation through any interruption of the rollback.
            for (const [p,before,after] of applied.reverse()) write(this.root,[p,after,before]);
            Rad.save(this.root,marker,active,null);
        }
        if (answer==="discard") {
            this.publish([]);
            return {saved:base,files:new Map(base)};
        }
        // Preserve the original base on conflict. A future Save cannot
        // accidentally compare against (and replace) the newer disk contents.
        return {saved:apply(base,edits,false),files:apply(base,edits,true)};
    }

    snapshot(saved:Files,files:Files):void {
        this.publish(changes(saved,files));
    }

    save(saved:Files,files:Files,writes:Change[],all:boolean):void {
        if (this.blocked || Rad.record(this.root,marker)!==null)
            throw Error("Incomplete save. Reopen this project to recover.");
        const disk=scan(this.root);
        for (const [path] of changes(saved,disk)) {
            if (all || writes.some(([p])=>p===path))
                throw Error(path+": external change conflict. Reopen before replacing this file.");
        }
        // Even a clean active document can have dirty siblings. The caller
        // marks this revision captured on every successful save.
        if (!writes.length) return this.snapshot(saved,files);
        this.publish(changes(saved,files),writes.map(([p])=>p));
        const token=this.token();
        Rad.save(this.root,marker,null,token);
        let done=0;
        try {
            for (const change of writes) {
                write(this.root,change);
                done++;
            }
            Rad.save(this.root,marker,token,null);
        } catch (e) {
            try {
                while (done) {
                    const [p,before,after]=writes[--done];
                    write(this.root,[p,after,before]);
                }
                Rad.save(this.root,marker,token,null);
            } catch (rollback) {
                this.blocked=true;
                throw Error(String(e)+"\nIncomplete save. Reopen to recover: "+String(rollback));
            }
            throw e;
        }
        for (const [path,,after] of writes) {
            if (after===null) saved.delete(path);
            else saved.set(path,after);
        }
        this.snapshot(saved,files);
    }
}
