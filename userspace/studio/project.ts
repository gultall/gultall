import {Source, Invalid, childPointer, type Diagnostic} from "./json.js";

export interface Manifest {
    format: 1;
    runtimeApi: 1;
    id: string;
    name: string;
    version: string;
    type: "graphical" | "console";
    entry: string;
    dependencies: Record<string, never>;
}

export interface Component {
    id: string;
    name: string;
    type: string;
    properties: Record<string, unknown>;
}

export interface Control extends Component {
    bounds: [number, number, number, number];
    anchors: ("left" | "top" | "right" | "bottom")[];
    tabIndex: number;
    children?: Control[];
    action?: string;
}

export interface Binding {
    id: string;
    source: string;
    event: string;
    handler: string;
}

export interface Design {
    format: 1;
    id: string;
    name: string;
    title?: string;
    appearance?: Record<string,unknown>;
    module: string;
    size: [number, number];
    children: Control[];
    components?: Component[];
    bindings: Binding[];
}

export interface Project {
    manifestPath: string;
    manifest: Manifest;
    designs: Map<string, Design>;
    modules: Set<string>;
    assets: Set<string>;
}

// Metadata belongs to the same revision as the supplied snapshots.
export interface Symbols {
    events(type: string): readonly string[] | undefined;
    handlers(module: string): readonly string[] | undefined;
}

export type Result<T> = {ok: true, value: T} | {ok: false, error: Diagnostic};

export function canonical(path: string): boolean {
    return !/[\\:\x00-\x1f]/.test(path) &&
        path.split("/").every(part => part && part !== "." && part !== "..");
}

const identifier = /^[$_\p{ID_Start}][$\p{ID_Continue}]*$/u;
const uuid = /^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i;

// The host supplies fresh random bytes on creation, never on open or save.
export function freshId(random: Uint8Array): string {
    if (random.length !== 16) throw Error("expected 16 random bytes");
    const bytes = random.slice();
    bytes[6] = (bytes[6] & 15) | 64;
    bytes[8] = (bytes[8] & 63) | 128;
    return Array.from(bytes, (b, i) => ([4, 6, 8, 10].includes(i) ? "-" : "") +
        b.toString(16).padStart(2, "0")).join("");
}

class Field {
    constructor(readonly src: Source, readonly raw: unknown, readonly pointer = "") {}
    fail(message: string): never { return this.src.fail(this.pointer, message); }
    object(keys?: string[]): Record<string, unknown> {
        if (!this.raw || typeof this.raw !== "object" || Array.isArray(this.raw))
            this.fail("expected object");
        const obj = this.raw as Record<string, unknown>;
        if (keys) for (const key of Object.keys(obj)) {
            if (!keys.includes(key)) this.at(key).fail("unexpected " + key);
        }
        return obj;
    }
    at(key: string): Field {
        return new Field(this.src, this.object()[key], childPointer(this.pointer, key));
    }
    string(pattern?: RegExp): string {
        if (typeof this.raw !== "string" || !this.raw.trim() || (pattern && !pattern.test(this.raw)))
            this.fail("invalid " + this.pointer.split("/").at(-1));
        return this.raw;
    }
    list(): Field[] {
        if (!Array.isArray(this.raw)) this.fail("expected array");
        return this.raw.map((v, i) => new Field(this.src, v, this.pointer + "/" + i));
    }
    geometry(length: number) {
        const items = this.list();
        if (items.length !== length) this.fail("wrong dimensions");
        items.forEach(({raw}, i) => {
            if (!Number.isSafeInteger(raw) || (i >= length - 2 && Number(raw) < 0))
                items[i].fail("invalid pixel value");
        });
    }
    unique(names: Set<string>, pattern?: RegExp): string {
        const key = this.string(pattern);
        if (names.has(key)) this.fail("duplicate " + key);
        names.add(key);
        return key;
    }
    version(key: string) {
        if (this.at(key).raw !== 1) this.at(key).fail("unsupported " + key);
    }
    module(base: string, modules: Set<string>): string {
        const relative = this.string();
        if (!canonical(relative) || !modules.has(base + relative) || relative.endsWith(".d.ts"))
            this.fail("invalid or missing module " + relative);
        return base + relative;
    }
}

function manifest(root: Field, modules: Set<string>): Manifest {
    root.version("format");
    root.version("runtimeApi");
    root.object(["format", "runtimeApi", "id", "name", "version", "type", "entry", "dependencies"]);
    root.at("id").string(uuid);
    root.at("name").string();
    root.at("version").string();
    root.at("type").string(/^(graphical|console)$/);
    root.at("entry").module("", modules);
    root.at("dependencies").object([]);
    return root.raw as Manifest;
}

// Match desktop::WINDOW_TITLE_MAX and is_title_char before native window creation.
export function validFormTitle(title: string): boolean {
    if (title.length > 36 || !title.trim() ||
        /[\p{Cc}\p{Cs}\u061c\u200e-\u200f\u2028-\u202e\u2066-\u2069]/u.test(title)) return false;
    return encodeURIComponent(title).replace(/%../g, "x").length <= 36;
}

type DesignSymbols = Pick<Symbols, "events"> & Partial<Pick<Symbols, "handlers">> & {preserveUnknown?:boolean};

function validateDesign(root: Field, modules: Set<string>, symbols: DesignSymbols, ids: Set<string>,
                        designNames: Set<string>, owners: Set<string>): Design {
    root.version("format");
    const keys = ["format", "id", "name", "module", "size", "children", "components", "bindings"];
    if (root.src.path.startsWith("forms/")) keys.push("title","appearance");
    if ("appearance" in root.object(keys)) root.at("appearance").object();
    if ("title" in root.object(keys) && !validFormTitle(root.at("title").string()))
        root.at("title").fail("expected a window title of at most 36 UTF-8 bytes");
    const owner = root.at("id").unique(ids);
    root.at("name").unique(designNames, identifier);
    const base = root.src.path.slice(0, root.src.path.lastIndexOf("/") + 1);
    const module = root.at("module").module(base, modules);
    if (owners.has(module)) root.at("module").fail("module already owns a design");
    owners.add(module);
    const handlers = symbols.handlers ? (symbols.handlers(module) ??
        root.at("module").fail("expected default class export")) : undefined;
    root.at("size").geometry(2);
    const names = new Set<string>();
    const types = new Map([[owner, base.startsWith("forms/") ? "Form" : "UserControl"]]);
    const actions: Field[] = [];
    function component(item: Field, visual: boolean) {
        const keys = ["id", "name", "type", "properties"];
        if (visual) keys.push("bounds", "anchors", "tabIndex", "children", "action");
        const type = item.at("type").string(identifier);
        const opaque = symbols.preserveUnknown && type!=="Action" && !symbols.events(type);
        const obj = item.object(opaque ? undefined : keys);
        const id = item.at("id").unique(ids);
        item.at("name").unique(names, identifier);
        types.set(id, type);
        if (type === "Action" ? visual : !opaque && !symbols.events(type))
            item.at("type").fail("invalid component type " + type);
        item.at("properties").object();
        if (!visual) return;
        item.at("bounds").geometry(4);
        const edges = new Set<string>();
        for (const edge of item.at("anchors").list()) edge.unique(edges, /^(left|top|bottom|right)$/);
        if (!Number.isSafeInteger(obj.tabIndex) || Number(obj.tabIndex) < 0)
            item.at("tabIndex").fail("invalid tab index");
        if ("action" in obj) actions.push(item.at("action"));
        if ("children" in obj) for (const child of item.at("children").list()) component(child, true);
    }
    for (const child of root.at("children").list()) component(child, true);
    if ("components" in root.object())
        for (const item of root.at("components").list()) component(item, false);
    for (const ref of actions)
        if (types.get(ref.string()) !== "Action") ref.fail("missing action");
    const bound = new Set<string>();
    for (const item of root.at("bindings").list()) {
        item.object(["id", "source", "event", "handler"]);
        item.at("id").unique(ids);
        const source = item.at("source").string();
        const type = types.get(source) ?? item.at("source").fail("missing event source");
        const event = item.at("event").string(identifier);
        const events = type === "Action" ? ["execute"] : symbols.events(type);
        if (!(symbols.preserveUnknown && !events) && !events?.includes(event)) item.at("event").fail("unknown event " + event);
        const key = source + ":" + event;
        if (bound.has(key)) item.at("event").fail("duplicate binding");
        bound.add(key);
        const handler = item.at("handler").string(identifier);
        if ((handlers && !handlers.includes(handler)) || names.has(handler))
            item.at("handler").fail("missing or conflicting handler " + handler);
    }
    return root.raw as Design;
}

export function newManifest(name: string): string {
    return (name.startsWith(".") ? "project" : name) + ".studio";
}

export function isManifest(path: string): boolean {
    return path === "project.json" || (!path.includes("/") && !path.startsWith(".") && /\.studio$/i.test(path));
}

// A project directory may itself have a .studio suffix. Only unwrap a file,
// then require that exact leaf in the checked snapshot of its parent.
export function projectInput(path: string, host: {regularFile(path: string): boolean}) {
    const slash = path.lastIndexOf("/");
    const leaf = path.slice(slash + 1);
    if (!isManifest(leaf) || !host.regularFile(path)) return {root: path};
    return {root: slash < 0 ? "." : path.slice(0, slash) || "/", leaf};
}

export function manifests(files: ReadonlyMap<string, string>): string[] {
    return [...files.keys()].filter(isManifest);
}

// Read a closed snapshot. Neither project code nor arbitrary filesystem
// lookups are needed during graph traversal.
export function openProject(files: ReadonlyMap<string, string>, symbols: Symbols): Result<Project> {
    return parseProject(files, symbols.events.bind(symbols), symbols.handlers.bind(symbols));
}

// Form modules must exist before the compiler can resolve the default class.
// Use this structural pass only for generation, then reopen with real symbols.
export function parseProject(files: ReadonlyMap<string, string>, events: Symbols["events"],
                             handlers?: Symbols["handlers"], preserveUnknown = false): Result<Project> {
    try {
        const modules = new Set<string>();
        const assets = new Set<string>();
        const roots = new Map<string, Field>();
        const controls = new Map<string, Field>();
        for (const [path, text] of files) {
            const source = new Source(path, text);
            if (!canonical(path)) source.fail("", "invalid project path");
            if (path.startsWith("assets/")) assets.add(path);
            else if (path.startsWith("build/")) continue;
            else if (path.endsWith(".ts")) modules.add(path);
            else if (/^(forms\/.+\.form|controls\/.+\.control)\.json$/.test(path)) {
                const root = new Field(source, source.parse());
                roots.set(path, root);
                if (path.startsWith("controls/")) {
                    const name = root.at("name").string(identifier);
                    if (events(name) || name === "Action") root.at("name").fail("reserved type");
                    controls.set(name, root);
                }
            }
        }
        const [manifestPath, extra] = manifests(files);
        const source = new Source(manifestPath ?? "project.studio", files.get(manifestPath) ?? "");
        if (!manifestPath) source.fail("", "missing manifest");
        if (extra) source.fail("", "multiple project manifests including " + extra);
        const config = manifest(new Field(source, source.parse()), modules);
        const designs = new Map<string, Design>();
        const ids = new Set([config.id]);
        const names = new Set<string>();
        const owners = new Set<string>();
        const metadata = {
            handlers, preserveUnknown,
            events: (type: string) => controls.has(type) && preserveUnknown ? undefined : events(controls.has(type) ? "UserControl" : type),
        };
        for (const [path, root] of roots)
            designs.set(path, validateDesign(root, modules, metadata, ids, names, owners));

        // Nested local control definitions must have a finite expansion.
        const done = new Set<Field>();
        const active = new Set<Field>();
        function* references(parent: Field): Generator<Field> {
            if ("components" in parent.object())
                for (const item of parent.at("components").list()) yield item.at("type");
            if (!("children" in parent.object())) return;
            for (const child of parent.at("children").list()) {
                yield child.at("type");
                yield* references(child);
            }
        }
        for (const root of controls.values()) {
            if (done.has(root)) continue;
            const stack = [{root, refs: references(root)}];
            active.add(root);
            while (stack.length) {
                const top = stack.at(-1)!;
                const ref = top.refs.next();
                if (ref.done) {
                    active.delete(top.root);
                    done.add(top.root);
                    stack.pop();
                    continue;
                }
                const target = controls.get(ref.value.string());
                if (!target || done.has(target)) continue;
                if (active.has(target)) ref.value.fail("control cycle");
                active.add(target);
                stack.push({root: target, refs: references(target)});
            }
        }
        return {ok: true, value: {manifestPath, manifest: config, designs, modules, assets}};
    } catch (error) {
        if (error instanceof Invalid) return {ok: false, error: error.diagnostic};
        throw error;
    }
}

// Only these files are designer-owned. Validate pending writes by reopening
// the overlaid snapshot before committing it through the caller's transaction.
export function serialize(project: Project): Map<string, string> {
    if (!canonical(project.manifestPath) || !isManifest(project.manifestPath))
        throw Error("invalid manifest output");
    const writes = new Map([[project.manifestPath, JSON.stringify(project.manifest, null, 2) + "\n"]]);
    for (const [path, design] of project.designs) {
        if (!canonical(path) || !/^(forms\/.+\.form|controls\/.+\.control)\.json$/.test(path))
            throw Error("invalid design output " + path);
        writes.set(path, JSON.stringify(design, null, 2) + "\n");
    }
    return writes;
}

const folder = {folder:true};
export const projectActions = [
    {name:"Open in App Studio", command:"/bin/rad", args:["open", folder], default:true},
    {name:"Run Project", command:"/bin/rad", args:["run", folder]},
    {name:"Build Project", command:"/bin/rad", args:["build", folder]},
];
