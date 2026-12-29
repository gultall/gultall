import {decodeImage,type Bitmap} from "./extras.js";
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

// Never run a user-supplied decoder. Bound the preview cache across tabs.
const cache=new Map<string,{input:string;image?:Bitmap}>();
export function preview(files:Map<string,string>,path:string):Bitmap|undefined {
    const input=files.get(path);
    if (input===undefined || !path.startsWith("assets/")) return;
    const previous=cache.get(path);
    if (previous && previous.input===input) return previous.image;
    if (cache.size>=4) cache.clear();
    let image:Bitmap|undefined;
    try {image=decodeImage(new Uint8Array(decodeAsset(input)));} catch { /* no preview */ }
    cache.set(path,{input,image});
    return image;
}
