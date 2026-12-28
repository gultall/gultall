import * as std from "std";

function assert(ok, detail) {
    if (!ok) throw Error(JSON.stringify(detail));
}

function write(path, text) {
    const file = std.open(path, "w");
    if (!file) throw Error(path);
    file.puts(text);
    const failed = file.error();
    assert(file.close() === 0 && !failed, path);
}

function sample() {
    std.out.puts("+");
    std.out.flush();
}

const paths = ["controls.d.ts", "notes.ts", "instances.ts"];
for (let i = 0; i < 64; i++) {
    const name = "model" + i + ".ts";
    paths.push(name);
    write(name, 'import {Notes} from "./notes.js";\n' +
        Array.from({length: 32}, (_, n) => "export const note" + n + " = new Notes();").join("\n"));
}
const sdk = scriptArgs[1] || "/usr/share/typescript";
sample();
const {openProject} = await import(sdk + "/compiler.mjs");
const {originalPosition} = await import(sdk + "/source-map.mjs");
const project = openProject(paths);
const notes = std.loadFile("notes.ts");
const bad = project.request({op: "emit", revision: 0});
sample();
const [error] = bad.diagnostics;
assert(!bad.outputs.length && bad.diagnostics.length === 1 &&
       error.code === 2322 && error.path === "notes.ts" && error.line === 3 &&
       error.column === notes.split("\n")[3].indexOf("form") &&
       error.offset === notes.indexOf("form.body"), bad.diagnostics);
const member = project.request({op: "complete", revision: 0, path: "notes.ts",
                                offset: notes.indexOf("body.text") + 5});
assert(member.entries.includes("text"), member);
sample();
const fixed = notes.replace("42", '""');
const {revision} = project.request({op: "edit", revision: 0, path: "notes.ts", text: fixed});
const checked = project.request({op: "check", revision});
sample();
assert(!checked.diagnostics.length && bad.revision !== revision, checked);
let stale = false;
try { project.request({op: "check", revision: 0}); }
catch (e) { stale = e.message === "stale revision"; }
assert(stale, "stale request accepted");
const emitted = project.request({op: "emit", revision});
assert(!emitted.diagnostics.length && emitted.outputs.length === 132, emitted.diagnostics);
const get = path => emitted.outputs.find(o => o.path === path).text;
const map = JSON.parse(get("notes.js.map"));
assert(map.sourcesContent[0] === fixed, map);
const js = get("notes.js").split("\n");
const row = js.findIndex(s => s.includes("form.body"));
const source = originalPosition(map, row, js[row].indexOf("form.body"));
assert(source.path === "notes.ts" && source.line === 3 && source.column === error.column, source);
for (const name of ["notes.js", "instances.js"]) write(name, get(name));
project.request({op: "edit", revision, path: "controls.d.ts",
                 text: "interface Controls { body: { text: number }; }"});
assert(project.request({op: "check", revision: revision + 1}).diagnostics.length > 0,
       "declaration edit did not invalidate dependent code");
project.dispose();
assert(std.loadFile("notes.ts") === notes, "disk input changed");
std.out.puts("!");
