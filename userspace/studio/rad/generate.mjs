import {appearanceDefaults,validAppearance,parseShortcut,resourceName} from "../gultall/palette.js";
import {SystemIcons} from "../gultall/graphics.js";

// The compiler sees the same virtual modules as the editor. Never write a
// generated sibling over a developer's source.
const quote = JSON.stringify;
const js = path => path.replace(/\.ts$/, ".js");

export function runtimeTypes(project) {
    const resources = [...project.assets, ...project.designs.keys()].map(path => quote(path));
    return `declare const scriptArgs: string[];
declare function print(...args: unknown[]): void;
declare const Package: {
    readonly projectId: string;
    resource(path: ${resources.join(" | ") || "never"}): Uint8Array;
};
declare const Application: {exit(status?: number): void};
declare module "std" {
    interface Stream {
        getline(): string | null;
        readAsString(): string;
        puts(text: string): void;
        flush(): void;
    }
    const inStream: Stream;
    export {inStream as in};
    export const out: Stream, err: Stream;
}
`;
}

export function registry(palette) {
    return type => type === "Form" ? ["closing"] : type === "UserControl" ? [] :
        Object.hasOwn(palette, type) ? palette[type].events : undefined;
}

function resourceModule(project) {
    const groups=new Map();
    for (const path of [...project.assets].sort()) {
        const {group,key}=resourceName(path);
        if (!groups.has(group)) groups.set(group,new Map());
        const entries=groups.get(group);
        if (!entries.has(key)) entries.set(key,[]);
        entries.get(key).push(path);
    }
    const lines=["export const Resources = {"];
    for (const [group,entries] of groups) {
        lines.push("    "+group+": {");
        for (const [key,paths] of entries) for (const path of paths) {
            const name=paths.length===1?key:quote(path.slice(7));
            lines.push(`        get ${name}(): Uint8Array { return Package.resource(${quote(path)}); },`);
        }
        lines.push("    },");
    }
    return lines.join("\n")+"\n} as const;\n";
}

export function generate(project, palette, inputs) {
    const controllers = new Map();
    function add(path, text) {
        if (inputs.has(path)) throw Error("reserved generated file " + path);
        inputs.set(path, text);
    }
    add("rad.generated.d.ts", runtimeTypes(project));
    add("Resources.generated.ts",resourceModule(project));
    for (const [path, design] of project.designs) {
        const module = path.slice(0, path.lastIndexOf("/") + 1) + design.module;
        function fail(message) { throw Error(path + ": " + message); }
        if (path.startsWith("controls/")) fail("UserControl hosting is not installed");
        const fields = [], initialize = [], events = [];
        for (const [key,value] of Object.entries(design.appearance??{})) {
            if (!validAppearance(key,value)) fail("invalid form appearance "+key);
            initialize.push(`this.appearance[${quote(key)}] = ${quote(value)};`);
        }
        const controls = new Map([[design.id, "this"]]);
        const components = design.components ?? [];
        const actions = components.filter(c=>c.type==="Action");
        const bars = [], shortcuts = new Set(), buttons = new Set();
        let menu, popup, extraHeight=0;
        function action(id) {
            if (!actions.some(c=>c.id===id)) fail("missing Action " + id);
            return controls.get(id);
        }
        function list(items) {
            if (!Array.isArray(items)) fail("expected a list of Actions");
            return "["+items.map(action).join(", ")+"]";
        }
        function command(item) {
            const {type,properties:p,name,id}=item, target=controls.get(id);
            if (type==="Action") {
                const options={...palette.Action.properties,...p};
                if (options.shortcut) {
                    const key=parseShortcut(options.shortcut);
                    if (shortcuts.has(key.label)) fail("duplicate shortcut " + key.label);
                    shortcuts.add(key.label);
                    options.shortcut=key;
                } else delete options.shortcut;
                if (options.icon) {
                    if (!Object.hasOwn(SystemIcons,options.icon)) fail(name+": unknown icon");
                    options.icon=SystemIcons[options.icon];
                } else delete options.icon;
                if (!options.hint) delete options.hint;
                return "{..."+quote(options)+", execute:()=>{}}, this";
            }
            const items=p.items??[];
            if (type==="PopupMenu") {
                popup??=target;
                return (controls.size-1)+", "+list(items);
            }
            const height=type==="ToolBar"?30:24;
            let value;
            if (type==="MenuBar") {
                if (menu) fail("only one MenuBar can handle F10");
                menu=target;
                if (!Array.isArray(items)) fail(name+": expected menu groups");
                value="["+items.map(group=>{
                    if (typeof group?.text!=="string") fail(name+": expected a menu title");
                    return "{text:"+quote(group.text)+",items:"+list(group.items)+"}";
                }).join(", ")+"]";
            } else value=type==="ToolBar"?list(items):quote(p.text??"");
            extraHeight+=height;
            bars.push(target);
            initialize.push(`${target} = new ui.${type}(${controls.size-1},0,0,${design.size[0]},${height},${value});`,
                `${target}.align = "${type==="StatusBar"?"bottom":"top"}";`);
        }
        function construct(child) {
            const {type, name, id, bounds, anchors, tabIndex, properties} = child;
            const metadata = palette[type];
            if (!metadata || name === "constructor" || name === "__proto__")
                fail("invalid control " + name);
            if (Boolean(metadata.nonvisual) === Boolean(bounds))
                fail(name + (bounds ? " must be in components" : " requires bounds"));
            const target = "this." + name;
            fields.push(`    readonly ${name}: ui.${type};`);
            controls.set(id, target);
            const isCommand=metadata.group==="Commands";
            for (const [key,value] of Object.entries(properties)) {
                const expected=metadata.properties[key];
                if (!Object.hasOwn(metadata.properties,key))
                    fail("unknown property " + name + "." + key);
                if (Object.hasOwn(appearanceDefaults,key) && !validAppearance(key,value))
                    fail(name+": invalid "+key);
                if (isCommand && typeof value!==typeof expected) fail(name+": invalid "+key);
            }
            const args = isCommand?command(child):bounds?[controls.size-1,...bounds].join(", "):
                type==="Timer"?"this":"";
            if (args!==undefined) initialize.push(`${target} = new ui.${type}(${args});`);
            if (isCommand) return target;
            for (const [key, value] of Object.entries(properties)) {
                if (type==="Image" && key==="resource") {
                    if (value) {
                        if (!project.assets.has(value)) {
                            const message=name+": missing resource "+value;
                            throw Object.assign(Error(path+": "+message),
                                {diagnostics:[{path,line:0,column:0,message,component:id}]});
                        }
                        initialize.push(`${target}.resource = ${quote(value)};`);
                    }
                } else initialize.push(`${target}[${quote(key)}] = ${quote(value)};`);
            }
            if (child.action) {
                if (type!=="Button") fail(name+": only buttons can invoke an Action");
                buttons.add(id);
                initialize.push(`ui.bindAction(${target},${action(child.action)});`);
            }
            if (popup && bounds) initialize.push(`${target}.contextMenu = ${popup};`);
            if (!bounds) return target;
            initialize.push(`${target}.anchors = ${quote(anchors)};`,
                            `${target}.tabIndex = ${tabIndex};`);
            if (child.children?.length) {
                if (!metadata.container) fail(name + " cannot contain children");
                initialize.push(`${target}.children = [${child.children.map(construct).join(", ")}];`);
            }
            return target;
        }
        actions.forEach(construct);
        components.filter(c=>c.type!=="Action").forEach(construct);
        let roots = design.children.map(construct);
        if (bars.length) {
            initialize.push(`const body = new ui.Panel(${controls.size+1},0,0,${design.size[0]},${design.size[1]-24});`,
                'body.align = "client";',`body.children = [${roots.join(", ")}];`,
                "this.nativeMenu = false;");
            if (popup) initialize.push(`body.contextMenu = ${popup};`);
            roots=[...bars,"body"];
        }
        // Form.showMenu requires ownership even for zero-sized popup controls.
        for (const c of components) if (c.type==="PopupMenu") roots.push(controls.get(c.id));
        if (actions.length || menu) {
            const dispatch=`ui.dispatchShortcut(${list(actions.map(a=>a.id))}, e)`;
            initialize.push("this.onKeyDown = e => "+(menu?menu+".shortcuts(this,e) || ":"")+dispatch+";");
        }
        for (const {source, event, handler} of design.bindings) {
            if (buttons.has(source) && event==="click") fail("use the bound Action execute handler instead of click");
            const slot = "on" + event[0].toUpperCase() + event.slice(1);
            const field = controls.get(source)+"."+slot;
            // Dispatch always gives handlers the concrete form. Retain the
            // original event/source contract and verify the method signature.
            events.push(`(${field} as Slot<typeof ${field}>) = (this as ${design.name}Form as Controller).${handler};`);
        }
        const virtual = module.replace(/\.ts$/, ".generated.ts");
        controllers.set(virtual, module);
        add(virtual, `import * as ui from "gultall/ui";
import type Owner from ${quote("./" + js(module.split("/").at(-1)))};

type RequireForm<T extends ${design.name}Form> = T;
type Controller = RequireForm<Owner>;
type Slot<T> = T extends (e: infer E)=>void ? (e: E & {form:Controller})=>void : never;

export abstract class ${design.name}Form extends ui.Form {
${fields.join("\n")}
    constructor() {
        super(${quote(design.title??project.manifest.name)}, ${design.size[0]}, ${design.size[1]+extraHeight-(bars.length?24:0)});
        ${initialize.join("\n        ")}
        this.controls = [${roots.join(", ")}];
        ${events.join("\n        ")}
    }
}
`);
    }
    return controllers;
}
