import {parseProject, openProject, projectInput, canonical} from "./project.js";
import {generate, registry} from "./generate.mjs";
import {starter} from "./templates.mjs";
import {originalLines} from "../typescript/source-map.mjs";
import {palette} from "../gultall/palette.js";

function checked(result) {
    if (result.ok) return result.value;
    throw Object.assign(Error(result.error.message), {diagnostics:[result.error]});
}

function filename(name) {
    if (!canonical(name) || !name.trim() || name.includes("/") || name.includes("\x7f"))
        throw Error("invalid executable name " + name);
    return name;
}

// Static imports only. Match the system loader's handling of leading ../
// and optional .js. Unused source files are checked but never evaluated.
function reachable(entry, outputs, imports) {
    const modules = new Set([entry]);
    for (const path of modules) {
        const text = outputs.get(path);
        if (text === undefined || path.startsWith("gultall/"))
            throw Error("missing or reserved module " + path);
        for (let name of imports(path, text)) {
            if (["std","gultall/ui","gultall/graphics","gultall/services"].includes(name)) continue;
            if (name.startsWith(".")) {
                const parts = path.split("/").slice(0,-1);
                while (name.startsWith("../")) {
                    if (!parts.length) throw Error(path + ": import escapes package");
                    parts.pop();
                    name = name.slice(3);
                }
                name = [...parts, name.replace(/^\.\//,"")].join("/");
            }
            modules.add(name.endsWith(".js") ? name : name + ".js");
        }
    }
    return modules;
}

function pack(host, project, inputs, assets, output, release, imports, custom) {
    const {id, name, version, type, runtimeApi, entry} = project.manifest;
    filename(name);
    const files = [], chunks = [];
    const index = {producer:"rad", custom, manifest:{id,name,version,type,runtimeApi},
                   entry:entry.replace(/\.ts$/, ".js"), files};
    let offset = 0;
    function append(path, kind, value, metadata = {}) {
        if (/[\x7f\ud800-\udfff]/u.test(path)) throw Error("invalid package path " + path);
        const chunk = typeof value === "string" ? host.encode(value) : value;
        const length = chunk.byteLength;
        files.push({path,kind,offset,length,...metadata});
        chunks.push(chunk);
        offset += length;
        if (offset > 64 * 1024 * 1024) throw Error("package exceeds 64 MiB");
    }
    const graph = reachable(index.entry, output, imports);
    for (const path of graph) {
        const source = path.slice(0,-3) + ".ts";
        const text = output.get(path);
        const map = JSON.parse(output.get(path + ".map"));
        const lines = originalLines(map, text.split(/\r\n?|\n|\u2028|\u2029/).length);
        append(path, "module", text, {source,lines});
        if (!release) append(source, "source", inputs.get(source));
    }
    for (const [path, design] of project.designs) {
        const owner = path.slice(0, path.lastIndexOf("/") + 1) + design.module;
        if (!graph.has(owner.replace(/\.ts$/, ".js")))
            throw Error(path + ": form is not imported from " + entry);
        append(path, "form", JSON.stringify(design));
    }
    for (const path of project.assets) append(path, "asset", assets.get(path));
    const table = host.encode(JSON.stringify(index));
    if (table.byteLength > 1024 * 1024) throw Error("package index exceeds 1 MiB");
    const header = new ArrayBuffer(16);
    new Uint8Array(header).set(new Uint8Array(host.encode("GULTAPP!")));
    const view = new DataView(header);
    view.setUint32(8, 1, true);
    view.setUint32(12, table.byteLength, true);
    return [header, table, ...chunks];
}

// Callers may present diagnostics structurally. All source text, handler
// discovery, generated members and emitted modules belong to one snapshot.
export async function compile(host, files, assets, release = false, custom = false, studio) {
    const events = registry(palette);
    const project = checked(parseProject(files, events));
    const inputs = new Map([...project.modules].map(path => [path,files.get(path)]));
    const controllers = generate(project, palette, inputs);
    const {openSnapshot, staticImports} = await import("../typescript/compiler.mjs");
    const compiler = openSnapshot(inputs, false, {appPackage:true, controllers, debugSources:new Set(project.modules)});
    try {
        const handlers = path => compiler.request({op:"handlers", revision:0, path}).handlers ?? undefined;
        checked(openProject(files, {events, handlers}));
        const {diagnostics, outputs} = compiler.request({op:"emit", revision:0});
        if (diagnostics.length) throw Object.assign(Error("compiler errors"), {diagnostics});
        const output = new Map(outputs.map(({path,text}) => [path,text]));
        const chunks = pack(host, project, inputs, assets, output, release, staticImports, custom);
        if (studio) {
            studio.chunks = chunks;
            studio.lines = [];
            if (studio.debug) {
                const result = compiler.request({op:"debug", revision:0});
                if (result.diagnostics.length) throw Object.assign(Error("debug emit failed"), result);
                const modules = new Map(result.outputs.map(({path,text}) => [path,text]));
                const imports = (path,text) => staticImports(path,text)
                    .filter(name => name !== "/usr/share/typescript/debugger.mjs");
                const graph = reachable(project.manifest.entry.replace(/\.ts$/, ".js"), modules, imports);
                const locations = new Map();
                for (const {path,line} of result.probes) {
                    if (!graph.has(path.replace(/\.ts$/, ".js"))) continue;
                    if (!locations.has(path)) locations.set(path,new Set());
                    locations.get(path).add(line);
                }
                studio.lines = Array.from(locations, ([path,lines]) => [path,[...lines]]);
                studio.chunks = pack(host, project, inputs, assets, modules, false, imports, false);
            }
        }
        return {manifest:project.manifest, chunks};
    } finally {
        compiler.dispose();
    }
}

export async function execute(host, {operation, root = ".", console, release, output, studio, args = []}) {
    if (operation === "new") {
        const name = filename(root.split("/").at(-1));
        return host.create(root, [...starter(name, console, host.randomIdBytes)]);
    }
    const input = projectInput(root, host);
    root = input.root;
    const files = new Map(), assets = new Map();
    host.scan(root, (path, value) => {
        if (typeof value !== "string") {
            assets.set(path, value);
            value = "";
        }
        files.set(path, value);
    });
    if (input.leaf && !files.has(input.leaf)) throw Error("Missing project file " + input.leaf);
    if (operation === "clean") {
        const {manifest} = checked(parseProject(files, registry(palette)));
        if (host.directory(root + "/build", false))
            host.publish(root + "/build/" + filename(manifest.name), manifest.id, null);
        return;
    }
    if (!["check","build","run"].includes(operation)) throw Error("unknown operation");
    const {manifest, chunks} = await compile(host, files, assets, release, output !== undefined, studio);
    if (operation === "check") return;
    const path = output ?? root + "/build/" + manifest.name;
    if (output === undefined) host.directory(root + "/build", true);
    host.publish(path, manifest.id, chunks, output !== undefined);
    if (operation === "run") return host.launch(path, args);
    if (studio) {
        const snapshot = Array.from(files, ([key,value]) => [key, assets.has(key)
            ? new Uint8Array(assets.get(key)).toBase64() : value]);
        host.session(JSON.stringify({snapshot, lines:studio.lines}), studio.chunks);
    }
    return path;
}
