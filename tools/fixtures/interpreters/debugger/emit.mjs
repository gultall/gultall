import * as std from "std";
import {openProject} from "/usr/share/typescript/compiler.mjs";

const path = "session.ts";
const original = std.loadFile(path);
const project = openProject([path]);
const debug = project.request({op: "debug", revision: 0});
const release = project.request({op: "emit", revision: 0});
project.request({op: "edit", revision: 0, path, text: "\n" + original});
project.dispose();

function get(build, path) {
    if (build.diagnostics.length) throw Error(JSON.stringify(build.diagnostics));
    return build.outputs.find(o => o.path === path).text;
}
const script = get(debug, "session.js");
const probe = debug.probes.find(p => p.path === path && p.line === 10);
if (original.slice(probe.offset, probe.offset + probe.length) !== "count = this.double(count);" ||
    JSON.parse(get(debug, "session.js.map")).sourcesContent[0] !== original ||
    /debugger\.mjs|\.point\(|eval\(/.test(get(release, "session.js")))
    throw Error("invalid source snapshot or instrumented release");
const file = std.open("session.js", "w");
if (!file) throw Error("cannot open build output");
file.puts(script);
const failed = file.error();
if (file.close() < 0 || failed) throw Error("write failed");
