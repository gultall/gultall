// Only the application thread enters QuickJS. A peer owns each completion
// until delivery, even when the worker finishes before schedule() returns.
type Operation = "readText"|"writeText"|"loadPreferences"|"savePreferences";
type Done = (error:number, data:string)=>void;
interface IO {
    (peer:null, name:string, done:null, value?:string):string;
    (peer:number, name:string, done:Done, value?:string):number;
}
interface Identity {
    readonly projectId:string;
    readonly development?:boolean;
    readonly sharePreferences?:boolean;
}
const runtime = globalThis as unknown as {
    Application:Record<Operation,IO> & {peer(receiver:object):number; dispose(peer:number):void};
    Package?:Identity;
};
const host = runtime.Application;
function perform(operation:Operation, name:string, value?:string):Promise<string> {
    return new Promise((resolve,reject)=>{
        const peer = host.peer({});
        try {
            host[operation](peer,name,(error,data)=>{
                host.dispose(peer);
                if (error) reject(new Error(name + ": I/O error " + error));
                else resolve(data);
            },value);
        } catch (error) {
            host.dispose(peer);
            reject(error);
        }
    });
}

export class File {
    static readText(path:string):string {
        return host.readText(null,path,null);
    }
    static writeText(path:string,value:string):void {
        host.writeText(null,path,null,value);
    }
    static readTextAsync(path:string):Promise<string> {
        return perform("readText",path);
    }
    static async writeTextAsync(path:string,value:string):Promise<void> {
        await perform("writeText",path,value);
    }
}

function object(value:unknown):value is Record<string,unknown> {
    return typeof value === "object" && value !== null && !Array.isArray(value);
}

function encode(value:object):string {
    if (!object(value)) throw new TypeError("expected preferences object");
    return JSON.stringify(value,(_,item)=>{
        if (item === undefined || typeof item === "function" || typeof item === "symbol" ||
            (typeof item === "number" && !Number.isFinite(item)))
            throw new TypeError("expected JSON preferences");
        return item;
    });
}

function merge(base:unknown, saved:unknown):unknown {
    if (!object(base) || !object(saved)) return saved;
    for (const [key,value] of Object.entries(saved)) {
        const next = Object.hasOwn(base,key) ? merge(base[key],value) : value;
        Object.defineProperty(base,key,{value:next,enumerable:true,writable:true,configurable:true});
    }
    return base;
}

function decode<T extends object>(defaults:T, text:string):T {
    const saved = JSON.parse(text);
    const copy = JSON.parse(encode(defaults));
    if (!Object.hasOwn(saved,"preferences")) return copy;
    if (!object(saved.preferences)) throw new TypeError("invalid saved preferences");
    return merge(copy,saved.preferences) as T;
}

let development:Identity|undefined;

function filename(reset=false):string {
    const app = runtime.Package ?? development;
    if (!app || typeof app.projectId !== "string" ||
        !/^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i.test(app.projectId))
        throw new Error("missing or invalid project UUID");
    if (reset && !app.development) throw new Error("reset requires a development run");
    const isolated = app.development && (reset || !app.sharePreferences);
    return "studio-" + (isolated ? "dev-" : "") + app.projectId.toLowerCase() + ".jsonc";
}

export class Preferences {
    // Source launches only. Executables always use the runner's manifest.
    static useDevelopment(projectId:string,sharePreferences=false):void {
        if (runtime.Package) throw new Error("package identity is fixed");
        development = {projectId,development:true,sharePreferences};
    }
    static resetDevelopment():void {
        host.savePreferences(null,filename(true),null,"");
    }
    static load<T extends object>(defaults:T):T {
        return decode(defaults,host.loadPreferences(null,filename(),null));
    }
    static save(value:object):void {
        host.savePreferences(null,filename(),null,encode(value));
    }
    static async loadAsync<T extends object>(defaults:T):Promise<T> {
        return decode(defaults,await perform("loadPreferences",filename()));
    }
    static async saveAsync(value:object):Promise<void> {
        await perform("savePreferences",filename(),encode(value));
    }
}

export type Geometry = [number,number,number,number];
export function windowSettings(key:string) {
    if (!/^[a-z0-9_-]+$/i.test(key)) throw new TypeError("invalid window key");
    const name = filename();
    const saved = JSON.parse(host.loadPreferences(null,name,null)).geometry?.[key];
    const bounds:Geometry|undefined = Array.isArray(saved) && saved.length === 4 &&
        saved.every(n=>Number.isInteger(n) && n >= 0 && n <= 0x7fffffff) &&
        saved[2] && saved[3] ? saved as Geometry : undefined;
    return {
        bounds,
        save(rect:Geometry):void {
            host.savePreferences(null,name+"#"+key,null,encode({[key]:rect}));
        },
    };
}
