// Recovery imports the byte codecs without opening a desktop session.
import {canonical} from "./project.js";
import {resourceName} from "./palette.js";

declare const Rad:{asset(directory:string,name:string):ArrayBuffer|null};

// QuickJS implements these ahead of the ES library used by the studio.
interface Binary extends Uint8Array { toBase64():string }
interface Bytes {fromBase64(encoded:string):Uint8Array<ArrayBuffer>}
export function encodeAsset(bytes:ArrayBuffer):string {
    return (new Uint8Array(bytes) as Binary).toBase64();
}
export function decodeAsset(text:string):ArrayBuffer {
    const bytes=(Uint8Array as unknown as Bytes).fromBase64(text);
    if (encodeAsset(bytes.buffer)!==text) throw Error("Invalid asset data");
    return bytes.buffer;
}

export function importAsset(path:string):string {
    const i=path.lastIndexOf("/");
    const data=Rad.asset(path.slice(0,i)||"/",path.slice(i+1));
    if (!data) throw Error("File no longer exists");
    return encodeAsset(data);
}

export function assetPath(files:Map<string,string>,name:string,old?:string):string {
    const path="assets/"+name;
    if (!name.trim() || name.includes("/") || name.startsWith(".") || !canonical(path))
        throw Error("Enter a filename without folders");
    const {group,key}=resourceName(path);
    if (old && resourceName(old).group!==group) throw Error("Keep the resource kind when renaming");
    for (const other of files.keys()) if (other.startsWith("assets/") && other!==old) {
        const next=resourceName(other);
        if (group===next.group && key===next.key) throw Error("Duplicate resource name "+key);
    }
    return path;
}

// The SDK only needs asset names to offer typed getters. Exclude the
// potentially large payloads from completion and diagnostics requests.
export function compilerFiles(files:Map<string,string>) {
    return Array.from(files,([path,value])=>[path,path.startsWith("assets/")?"":value]);
}
