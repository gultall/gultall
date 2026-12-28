// One editor session per process. The IDE owns both pipes and the project list.
import * as std from "std";
import {openProject} from "./compiler.mjs";

const project = openProject(scriptArgs.slice(1));
for (;;) {
    const line = std.in.getline();
    if (line === null) break;
    let id = null, reply;
    try {
        const request = JSON.parse(line);
        if (!Number.isSafeInteger(request.id)) throw Error("expected numeric id");
        id = request.id;
        reply = project.request(request);
    } catch (error) {
        reply = {error: String(error)};
    }
    std.out.puts(JSON.stringify({id, ...reply}) + "\n");
    std.out.flush();
    if (std.out.error()) throw Error("reply failed");
}
project.dispose();
if (std.in.error()) throw Error("request read failed");
