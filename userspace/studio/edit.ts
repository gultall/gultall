import {openProject, serialize, type Control, type Project, type Result, type Symbols} from "./project.js";

export interface Placement {
    path: string;
    control: string;
    parent: string;
    index: number; // Final sibling index after removal.
    copy?: () => string; // Allocate a new persistent ID on each call.
}

function* walk(children: Control[]): Generator<{item: Control, siblings: Control[]}> {
    for (const item of children) {
        yield {item, siblings: children};
        if (item.children) yield* walk(item.children);
    }
}

// Work on a private draft. No change is observable if insertion, allocation
// or the final graph check fails.
export function place(files: ReadonlyMap<string, string>, symbols: Symbols,
                      edit: Placement): Result<Project> {
    const result = openProject(files, symbols);
    if (!result.ok) return result;
    const {path, control, parent, index, copy} = edit;
    const design = result.value.designs.get(path);
    const fail = (message: string): Result<Project> =>
        ({ok: false, error: {path, line: 0, column: 0, offset: 0, message}});
    if (!design) return fail("unknown design");
    const nodes = [...walk(design.children)];
    const found = nodes.find(n => n.item.id === control);
    if (!found) return fail("unknown control");
    let item = found.item;
    if (copy) {
        item = JSON.parse(JSON.stringify(item));
        const names = new Set([...nodes.map(n => n.item.name),
            ...(design.components ?? []).map(n => n.name),
            ...design.bindings.map(b => b.handler)]);
        const remap = new Map<string, string>();
        for (const {item: child} of walk([item])) {
            const id = copy();
            remap.set(child.id, id);
            child.id = id;
            const base = child.name;
            let suffix = 2;
            while (names.has(child.name)) child.name = base + suffix++;
            names.add(child.name);
        }
        for (const binding of design.bindings.slice()) {
            const source = remap.get(binding.source);
            if (source !== undefined) design.bindings.push({...binding, source, id: copy()});
        }
    } else {
        found.siblings.splice(found.siblings.indexOf(item), 1);
    }
    // Searching after removal also excludes moves into a descendant.
    const destination = parent === design.id ? design :
        [...walk(design.children)].find(n => n.item.id === parent)?.item;
    if (!destination) return fail("unknown or cyclic parent");
    const children = destination.children ??= [];
    if (!Number.isSafeInteger(index) || index < 0 || index > children.length)
        return fail("invalid insertion index");
    children.splice(index, 0, item);
    return openProject(new Map([...files, ...serialize(result.value)]), symbols);
}
