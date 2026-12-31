// The only executable input to the compiler is the SDK beside this module.
// Project sources and declarations are snapshots, never imports on this host.
import {instrument} from "./instrument.mjs";
import * as std from "std";

const sdk = import.meta.url.replace(/^file:\/\//, "").replace(/[^/]*$/, "");

function load(path) {
    const text = std.loadFile(path);
    if (text == null) throw Error("cannot read " + path);
    return text;
}

const ts = std.evalScript(load(sdk + "typescript.js") + "\nts;");
if (ts.version !== "6.0.3") throw Error("unexpected TypeScript version " + ts.version);

const options = {
    strict: true, target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.NodeNext,
    moduleResolution: ts.ModuleResolutionKind.NodeNext,
    paths: {
        "gultall/ui": ["/sdk/gultall/ui.d.ts"],
        "gultall/graphics": ["/sdk/gultall/graphics.d.ts"],
        "gultall/services": ["/sdk/gultall/services.d.ts"],
    },
    noEmitOnError: true, sourceMap: true, inlineSources: true,
    rootDir: "/project", types: [], newLine: ts.NewLineKind.LineFeed,
    noUncheckedSideEffectImports: true,
};

function projectPath(name) {
    if (typeof name !== "string" || !name.endsWith(".ts") || /[\\:\0]/.test(name) ||
        name.split("/").some(part => !part || part === "." || part === ".."))
        throw Error("invalid TypeScript input " + name);
    return "/project/" + name;
}

function location(d) {
    const result = {code: d.code, message: ts.flattenDiagnosticMessageText(d.messageText, "\n")};
    if (d.category === ts.DiagnosticCategory.Warning) result.warning = true;
    if (d.file) {
        result.path = d.file.fileName.replace(/^\/project\//, "");
        if (d.start != null) {
            const {line, character} = d.file.getLineAndCharacterOfPosition(d.start);
            Object.assign(result, {line, column: character, offset: d.start, length: d.length});
        }
    }
    return result;
}

// Assignments to event slots live in virtual form modules. Point a bad
// signature at the controller method that supplies the right-hand side.
function handlerLocation(program, diagnostic) {
    if (diagnostic.code !== 2322)
        return diagnostic;
    let node = ts.getTokenAtPosition(diagnostic.file, diagnostic.start);
    while (node && !ts.isBinaryExpression(node)) node = node.parent;
    if (!node || !ts.isPropertyAccessExpression(node.right)) return diagnostic;
    const method = program.getTypeChecker().getSymbolAtLocation(node.right.name)?.valueDeclaration;
    if (!method || !ts.isMethodDeclaration(method)) return diagnostic;
    return {...diagnostic, file:method.getSourceFile(), start:method.name.getStart(),
            length:method.name.getWidth()};
}

function checkStaticImports(file, diagnostics) {
    function visit(node) {
        if (ts.isCallExpression(node) && node.expression.kind === ts.SyntaxKind.ImportKeyword) {
            diagnostics.push(location({file, start:node.expression.getStart(file),
                length:node.expression.getWidth(file), messageText:"dynamic imports are not supported in packages"}));
        }
        ts.forEachChild(node, visit);
    }
    visit(file);
}

export function openProject(paths, declaration = false) {
    const sources = new Map();
    for (const name of paths) {
        projectPath(name);
        if (sources.has(name)) throw Error("duplicate input " + name);
        sources.set(name, load(name));
    }
    return openSnapshot(sources, declaration);
}

// Rad holds the saved contents (including virtual form modules) in memory.
export function openSnapshot(inputs, declaration = false, {appPackage = false, controllers = new Map(), debugSources} = {}) {
    // The caller enumerates the graph. Never let module resolution open arbitrary files.
    const files = new Map();
    for (const [name, text] of inputs) {
        const path = projectPath(name);
        if (files.has(path)) throw Error("duplicate input " + name);
        files.set(path, {text, version: 0});
    }
    if (!files.size) throw Error("expected at least one input");
    let revision = 0;
    const libraries = new Map();
    function readFile(path) {
        // Require explicit ESM import extensions without consulting any npm metadata.
        if (path === "/project/package.json" || path === "/sdk/gultall/package.json") return '{"type":"module"}';
        if (files.has(path)) return files.get(path).text;
        if (/^\/sdk\/gultall\/[a-z]+\.d\.ts$/.test(path)) {
            if (!libraries.has(path))
                libraries.set(path, std.loadFile(sdk + "../" + path.slice(5)) ?? undefined);
            return libraries.get(path);
        }
        if (!/^\/sdk\/lib\.[a-z0-9.]+\.d\.ts$/.test(path)) return undefined;
        if (!libraries.has(path))
            libraries.set(path, std.loadFile(sdk + path.slice(5)) ?? undefined);
        return libraries.get(path);
    }
    const service = ts.createLanguageService({
        getCompilationSettings: () => ({...options, declaration}),
        // Every graph change goes through request(edit). SDK libraries
        // are immutable for the lifetime of this language service. Avoid
        // rescanning the entire project for each query on the same edit.
        getProjectVersion: () => String(revision),
        getScriptFileNames: () => [...files.keys()],
        getScriptVersion: path => String(files.get(path)?.version ?? 0),
        getScriptSnapshot(path) {
            const text = readFile(path);
            return text === undefined ? undefined : ts.ScriptSnapshot.fromString(text);
        },
        getCurrentDirectory: () => "/project",
        getDefaultLibFileName: () => "/sdk/lib.es2022.d.ts",
        fileExists: path => readFile(path) !== undefined,
        readFile,
    });

    function request({op, revision: expected, path, text, offset}) {
        if (expected !== revision) throw Error("stale revision");
        if (op === "edit" || op === "complete") {
            const key = projectPath(path);
            const file = files.get(key);
            if (!file) throw Error("unknown input " + path);
            if (op === "edit") {
                if (typeof text !== "string") throw Error("expected source text");
                files.set(key, {text, version: ++revision});
                return {revision};
            }
            if (!Number.isSafeInteger(offset) || offset < 0 || offset > file.text.length)
                throw Error("invalid completion offset");
            const result = service.getCompletionsAtPosition(key, offset, {});
            return {revision, entries: result?.entries.map(e => e.name) ?? []};
        }
        if (op === "handlers") {
            const key = projectPath(path);
            if (!files.has(key)) throw Error("unknown input " + path);
            const program = service.getProgram();
            const checker = program.getTypeChecker();
            const owner = checker.getSymbolAtLocation(program.getSourceFile(key));
            let symbol = owner && checker.getExportsOfModule(owner).find(s => s.name === "default");
            if (symbol?.flags & ts.SymbolFlags.Alias) {
                // Resolving the alias alone loses whether emit erases the export.
                if (checker.getTypeOnlyAliasDeclaration(symbol)) return {revision, handlers: null};
                symbol = checker.getAliasedSymbol(symbol);
            }
            if (!(symbol?.flags & ts.SymbolFlags.Class)) return {revision, handlers: null};
            const methods = checker.getDeclaredTypeOfSymbol(symbol).getProperties().filter(member =>
                member.declarations?.some(d => ts.isMethodDeclaration(d) && d.body &&
                    !ts.isPrivateIdentifier(d.name) && !(ts.getCombinedModifierFlags(d) &
                        (ts.ModifierFlags.Private | ts.ModifierFlags.Protected))));
            return {revision, handlers: methods.map(m => m.name)};
        }
        const debug = op === "debug";
        if (!debug && op !== "check" && op !== "emit") throw Error("unknown operation");
        const program = service.getProgram();
        const diagnostics = ts.getPreEmitDiagnostics(program).map(d => {
            // Only the generator knows which .generated.ts paths are virtual.
            const controller = controllers.get(d.file?.fileName.replace(/^\/project\//, ""));
            if (!controller) return location(d);
            const mapped = handlerLocation(program, d);
            const item = location(mapped);
            if (mapped === d) item.controller = controller;
            return item;
        });
        if (appPackage) {
            for (const path of files.keys()) checkStaticImports(program.getSourceFile(path), diagnostics);
        }
        const outputs = [];
        const probes = [];
        if ((debug || op === "emit") && !diagnostics.length) {
            const result = program.emit(undefined, (name, text) => {
                if (!name.startsWith("/project/")) throw Error("unexpected output " + name);
                outputs.push({path: name.slice(9), text});
            }, undefined, false, debug ? {
                before: [instrument(ts, sdk + "debugger.mjs", probes, debugSources)],
            } : undefined);
            if (result.emitSkipped) throw Error("emit failed");
        }
        return {revision, diagnostics, outputs, ...(debug && {probes})};
    }
    return {request, inspect: visit => visit(ts, service), dispose: () => service.dispose()};
}

// Inspect the emitted graph after the compiler has erased type imports.
export function staticImports(path, text) {
    const source = ts.createSourceFile(path, text, ts.ScriptTarget.ES2022);
    return source.statements.filter(s => ts.isImportDeclaration(s) || ts.isExportDeclaration(s))
        .filter(s => s.moduleSpecifier).map(s => s.moduleSpecifier.text);
}
