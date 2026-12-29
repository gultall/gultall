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

export function generate(project, palette, inputs) {
    const controllers = new Map();
    function add(path, text) {
        if (inputs.has(path)) throw Error("reserved generated file " + path);
        inputs.set(path, text);
    }
    add("rad.generated.d.ts", runtimeTypes(project));
    for (const [path, design] of project.designs) {
        const module = path.slice(0, path.lastIndexOf("/") + 1) + design.module;
        function fail(message) { throw Error(path + ": " + message); }
        if (path.startsWith("controls/")) fail("UserControl hosting is not installed");
        const fields = [], initialize = [], events = [];
        const controls = new Map([[design.id, "this"]]);
        function construct(child) {
            const {type, name, id, bounds, anchors, tabIndex, properties} = child;
            const metadata = palette[type];
            if (!metadata || name === "constructor" || name === "__proto__")
                fail("invalid control " + name);
            if (Boolean(metadata.nonvisual) === Boolean(bounds))
                fail(name + (bounds ? " must be in components" : " requires bounds"));
            const target = "this." + name;
            fields.push(`    readonly ${name}: ui.${type};`);
            const args = bounds ? [controls.size, ...bounds] : [];
            initialize.push(`${target} = new ui.${type}(${args.join(", ")});`);
            controls.set(id, target);
            for (const [key, value] of Object.entries(properties)) {
                if (!Object.hasOwn(metadata.properties, key))
                    fail("unknown property " + name + "." + key);
                initialize.push(`${target}[${quote(key)}] = ${quote(value)};`);
            }
            if (!bounds) return target;
            initialize.push(`${target}.anchors = ${quote(anchors)};`,
                            `${target}.tabIndex = ${tabIndex};`);
            if (child.children?.length) {
                if (!metadata.container) fail(name + " cannot contain children");
                initialize.push(`${target}.children = [${child.children.map(construct).join(", ")}];`);
            }
            return target;
        }
        for (const item of design.components ?? []) construct(item);
        const roots = design.children.map(construct);
        for (const {source, event, handler} of design.bindings) {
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
        super(${quote(project.manifest.name)}, ${design.size.join(", ")});
        ${initialize.join("\n        ")}
        this.controls = [${roots.join(", ")}];
        ${events.join("\n        ")}
    }
}
`);
    }
    return controllers;
}
