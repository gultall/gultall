import * as std from "std";
import {openProject as compiler} from "./compiler.mjs";
import {openProject, serialize, freshId} from "./project.js";
import {place} from "./edit.js";

function assert(ok, detail) {
    if (!ok) throw Error(JSON.stringify(detail));
}
function unwrap(result) {
    assert(result.ok, result.error);
    return result.value;
}
function save(files) {
    for (const [path, text] of files) {
        const file = std.open(path, "w");
        if (!file) throw Error(path);
        file.puts(text);
        const failed = file.error();
        assert(file.close() === 0 && !failed, path);
    }
}
const manifest = {format: 1, id: freshId(new Uint8Array(16).fill(9)), name: "Notes",
    type: "graphical", version: "1.0.0", runtimeApi: 1, dependencies: {}, entry: "main.ts"};
const button = {id: "b1", type: "Button", name: "clearButton", bounds: [12, 12, 80, 24],
    anchors: ["left", "top"], tabIndex: 0, properties: {text: "Clear ☃"}, action: "a1"};
const panel = {...button, id: "p1", type: "Panel", name: "panel", action: undefined, tabIndex: 1};
const design = {format: 1, id: "f1", module: "Document.ts", name: "Document", size: [480, 320],
    children: [button, panel],
    components: [{id: "a1", type: "Action", name: "clear", properties: {enabled: true}}],
    bindings: [{id: "e1", source: "b1", event: "click", handler: "clearButton_click"},
               {id: "e2", source: "a1", event: "execute", handler: "clearButton_click"}]};
const blank = {format: 1, id: "f2", module: "Find.ts", name: "Find", size: [300, 200],
    children: [], bindings: []};
const path = "forms/Document.form.json";
const main = "// keep this edit\nthrow Error('source evaluated');\n";
const sources = new Map([
    ["main.ts", main],
    ["forms/Types.ts", "class C {hi(){}} export type {C as default};"],
    ["forms/Alias.ts", "class C {hi(){}} export {C as default};"],
    ["forms/Document.ts", "export default class Document {clearButton_click(){} private hidden(){} static bad(){}}"],
    ["forms/Find.ts", "export default class Find {}"],
    ["controls/Local.ts", "export default class Local {}"],
]);
save(sources);
const service = compiler([...sources.keys()]);
const members = new Map();
for (const path of sources.keys()) {
    const reply = service.request({op: "handlers", path, revision: 0});
    members.set(path, reply.handlers ?? undefined);
}
service.dispose();
assert(members.get("forms/Alias.ts")?.includes("hi"), "value alias");
const symbols = {
    handlers: name => members.get(name),
    events: type => ({Button: ["click"], Panel: [], UserControl: []})[type],
};
const files = new Map([...sources, ["project.json", JSON.stringify(manifest)],
    [path, JSON.stringify(design)], ["forms/Find.form.json", JSON.stringify(blank)]]);
const named = new Map(files);
named.set("My Notes.studio", named.get("project.json"));
assert(!openProject(named, symbols).ok, "ambiguous legacy project");
named.delete("project.json");
named.set("assets/sample.studio", "");
const saved = serialize(unwrap(openProject(named, symbols)));
assert(saved.has("My Notes.studio") && !saved.has("project.json"), "keep manifest name");
named.set("Other.studio", "{}");
assert(!openProject(named, symbols).ok, "ambiguous named project");
save(files);
const read = () => new Map([...files.keys()].map(p => [p, std.loadFile(p)]));
function edit(control, parent, index, copy) {
    const writes = serialize(unwrap(place(read(), symbols, {path, control, parent, index, copy})));
    assert(writes.size === 3 && !writes.has("main.ts"), "ownership");
    save(writes);
    const project = unwrap(openProject(read(), symbols));
    assert(project.designs.size === 2 && project.manifest.id === manifest.id, "round trip");
    return project.designs.get(path);
}
assert(edit("b1", "f1", 1).children[1].id === "b1", "reorder");
assert(edit("b1", "p1", 0).children[0].children[0].id === "b1", "reparent");
assert(!place(read(), symbols, {path, control: "p1", parent: "b1", index: 0}).ok, "cycle");
assert(!place(read(), symbols, {path, control: "p1", parent: "f1", index: 0, copy: () => "b1"}).ok,
    "ID collision");
let next = 0;
const copied = edit("p1", "f1", 1, () => "new" + ++next);
const clone = copied.children[1].children[0];
assert(copied.children[1].id === "new1" && clone.id === "new2" && clone.name === "clearButton2" &&
    clone.action === "a1" && clone.properties.text === "Clear ☃" && copied.bindings[0].source === "b1" &&
    copied.bindings[2].id === "new3" && copied.bindings[2].source === clone.id &&
    copied.bindings[2].handler === "clearButton_click" && std.loadFile("main.ts") === main, copied);

function rejects(file, value, marker) {
    const text = typeof value === "string" ? value : JSON.stringify(value, null, 2);
    const result = openProject(new Map(files).set(file, text), symbols);
    assert(!result.ok && result.error.path === file && result.error.message.includes(marker), result);
    const {offset, line, column} = result.error;
    assert(text.split("\n").slice(0, line).reduce((n, s) => n + s.length + 1, column) === offset, result);
    return text.slice(offset);
}
for (const patch of [{source: "missing"}, {event: "missing"}, {handler: "gone"},
                     {handler: "hidden"}, {handler: "bad"}]) {
    const suffix = rejects(path, {...design, bindings: [{...design.bindings[0], ...patch}]},
        "event" in patch ? "unknown" : "missing");
    assert(suffix.startsWith(JSON.stringify(Object.values(patch)[0])), suffix);
}
rejects(path, {...design, children: [{...button, action: "missing"}]}, "missing action");
rejects(path, {...design, children: [button, {...panel, name: button.name}]}, "duplicate");
rejects(path, {...design, id: "e2"}, "duplicate");
rejects(path, {...design, module: "../Document.ts"}, "module");
rejects(path, {...design, module: "Types.ts"}, "default class");
const unknown = rejects(path, {...design, "a/b~": 42}, "unexpected");
assert(unknown.startsWith("42"), unknown);
const nested = new Map(files);
nested.delete(path);
nested.set("forms/nested/Document.form.json", JSON.stringify(design));
const missing = openProject(nested, symbols);
assert(!missing.ok && missing.error.message.includes("missing module"), missing);
nested.set("forms/nested/Document.ts", sources.get("forms/Document.ts"));
members.set("forms/nested/Document.ts", members.get("forms/Document.ts"));
unwrap(openProject(nested, symbols));
rejects(path, {...design, format: 2}, "unsupported");
rejects(path, '{"format":1,"format":2}', "duplicate");
rejects(path, '{"format":1,}', "JSON");
rejects("project.json", {...manifest, dependencies: {lib: "somewhere"}}, "unexpected");
rejects("project.json", {...manifest, entry: "/main.ts"}, "module");
rejects("project.json", {...manifest, runtimeApi: 2}, "unsupported");
rejects("controls/Local.control.json", {...blank, id: "c1", module: "Local.ts", name: "Local",
    children: [{...panel, id: "p2", type: "Local"}]}, "cycle");
rejects("controls/Local.control.json", {...blank, id: "c1", module: "Local.ts", name: "Local",
    components: [{id: "s", name: "self", type: "Local", properties: {}}]}, "cycle");
unwrap(openProject(new Map([["main.ts", main],
    ["project.json", JSON.stringify({...manifest, type: "console"})]]), symbols));
print("Studio PASS");
