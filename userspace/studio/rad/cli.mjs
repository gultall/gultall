import {studioDiagnostics} from "../typescript/diagnostics.mjs";
import {execute} from "./pipeline.mjs";

const usage = `rad new [--console] PROJECT
rad check [PROJECT]
rad build [PROJECT] [--release] [--output PATH]
rad run [PROJECT] [-- ARGS...]
rad clean [PROJECT]`;

function parse([operation, ...words]) {
    const options = {operation};
    if (!["check","build","run","clean","new"].includes(operation)) throw Error(usage);
    while (words.length) {
        const word = words.shift();
        if (word === "--" && operation === "run") {
            options.args = words;
            break;
        } else if (word === "--release" && operation === "build") options.release = true;
        else if (word === "--output" && operation === "build" && words[0] && !options.output)
            options.output = words.shift();
        else if (word === "--console" && operation === "new") options.console = true;
        else if (word && !word.startsWith("-") && !options.root) options.root = word;
        else throw Error(usage);
    }
    if (operation === "new" && !options.root) throw Error(usage);
    return options;
}

// The installed IDE asks for source spans without changing normal CLI output.
const studio = ["--studio-build","--studio-debug"].includes(scriptArgs[1]) && scriptArgs.length === 3;
try {
    if (scriptArgs[1] === "--help") print(usage);
    else {
        const options = studio ? {operation:"build",root:scriptArgs[2],studio:{debug:scriptArgs[1] === "--studio-debug"}} : parse(scriptArgs.slice(1));
        const result = await execute(Rad, options);
        if (!studio && options.operation === "build") print(result);
    }
} catch (error) {
    if (studio && error.diagnostics?.length)
        throw JSON.stringify({items:studioDiagnostics(error.diagnostics)});
    // Report expected input errors without the compiler host's JS stack.
    throw (error.diagnostics ?? [error]).map(d => {
        const where = d.path ? d.path + ":" + (d.line+1) + ":" + (d.column+1) : "rad";
        return where + ": " + (d.code ? "TS" + d.code + " " : "") + d.message;
    }).join("\n");
}
