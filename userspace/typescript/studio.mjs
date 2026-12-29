// One compiler service per IDE worker. Inputs are data, including files that
// look like modules. Only fixed, installed SDK paths are imported here.
import * as std from "std";
import {studioDiagnostics} from "./diagnostics.mjs";
import {openSnapshot} from "./compiler.mjs";
import {parseProject} from "../rad/project.js";
import {generate, registry} from "../rad/generate.mjs";
import {palette,resourceName} from "../gultall/palette.js";

// The QuickJS build has no ICU. The language service sorts completion names
// with Intl.Collator. Supply deterministic ordinal ordering only in this
// worker, leaving user programs and compiler input declarations unchanged.
globalThis.Intl ??= {Collator:class {
    compare=(a,b)=>a===b?0:a<b?-1:1;
}};

let compiler, previous = new Map(), revision, structure;
function update(inputs) {
    for (const [path,text] of inputs) {
        if (previous.get(path) === text) continue;
        revision = compiler.request({op:"edit",path,text,revision}).revision;
        previous.set(path,text);
    }
}

function load(files) {
    // A TypeScript edit cannot change generated declarations. Rebuild
    // structure whenever a path, design, asset or manifest changes.
    if (compiler && structure && files.size===structure.files.size &&
        [...files].every(([path,text])=>structure.files.has(path) &&
            (structure.project.modules.has(path) || structure.files.get(path)===text))) {
        update([...structure.project.modules].map(path=>[path,files.get(path)]));
        return structure.project;
    }
    const result = parseProject(files, registry(palette));
    if (!result.ok) throw Error(result.error.path + ": " + result.error.message);
    const project = result.value;
    const inputs = new Map([...project.modules].map(path => [path,files.get(path)]));
    const controllers = generate(project, palette, inputs);
    // Resolve the exact same Slot type as the build. The inspector sees
    // only method names and offsets, never compiler objects or project code.
    const slots=[];
    for (const [kind,info] of [["Form",{events:["closing"]}],...Object.entries(palette)]) {
        for (const event of info.events) {
            const slot="on"+event[0].toUpperCase()+event.slice(1);
            slots.push(kind+"_"+event+": Slot<ui."+kind+'["'+slot+'"]>');
        }
    }
    for (const virtual of controllers.keys())
        inputs.set(virtual,inputs.get(virtual)+"\ntype StudioSlots={"+slots.join(";")+"};\n");
    if (!compiler || controllers.size !== structure.controllers.size ||
        [...controllers.keys()].some(p=>!structure.controllers.has(p)) ||
        inputs.size !== previous.size || [...inputs.keys()].some(p=>!previous.has(p))) {
        compiler?.dispose();
        compiler = undefined;
        compiler = openSnapshot(inputs, false, {appPackage:true, controllers});
        revision = 0;
    } else {
        update(inputs);
    }
    previous = inputs;
    structure = {project,files,controllers};
    return project;
}

function rename(ts, service, project, files, query) {
    const {form, control, name, handlers} = query;
    const design = project.designs.get(form);
    const items = [...(design.components ?? [])];
    function walk(node) {
        for (const child of node.children ?? []) {items.push(child); walk(child);}
    }
    walk(design);
    const target = items.find(c=>c.id===control);
    if (!target || !/^[$_\p{ID_Start}][$\p{ID_Continue}]*$/u.test(name) ||
        ["constructor","__proto__"].includes(name)) throw Error("Invalid control name");
    const module = "/project/" + query.path;
    const program = service.getProgram();
    const checker = program.getTypeChecker();
    const owner = checker.getSymbolAtLocation(program.getSourceFile(module));
    let cls = owner && checker.getExportsOfModule(owner).find(s=>s.name==="default");
    if (cls?.flags & ts.SymbolFlags.Alias) cls = checker.getAliasedSymbol(cls);
    if (!(cls?.flags & ts.SymbolFlags.Class)) throw Error("Expected a default form class");
    const type = checker.getDeclaredTypeOfSymbol(cls);
    const replacements = [], bindings = [], renamed = new Map();
    function symbol(before, after, member) {
        const old = type.getProperty(before);
        const decl = old?.valueDeclaration;
        const expected = member ? module : module.replace(/\.ts$/, ".generated.ts");
        if (!decl?.name || decl.getSourceFile().fileName!==expected ||
            !(member ? ts.isMethodDeclaration(decl) : ts.isPropertyDeclaration(decl)))
            throw Error("Cannot identify " + before);
        if (type.getProperty(after) || [...renamed.values()].includes(after))
            throw Error("Name already used: " + after);
        // Expand shorthand bindings such as {send} to {submit: send} so
        // the local and its references retain their original names.
        const locations = service.findRenameLocations(expected,decl.name.getStart(),false,false,
            {providePrefixAndSuffixTextForRename:true});
        if (!locations?.length) throw Error("Could not rename " + before);
        renamed.set(before,after);
        for (const {fileName,textSpan:{start,length},prefixText="",suffixText=""} of locations) {
            const path = fileName.replace(/^\/project\//,"");
            if (!project.modules.has(path)) continue; // regenerated on the next request
            if (files.get(path).slice(start,start+length)!==before)
                throw Error("Unsupported name spelling in " + path);
            replacements.push({path,start,length,text:prefixText+after+suffixText});
        }
    }
    symbol(target.name,name,false);
    if (handlers) for (const binding of design.bindings) {
        if (binding.source!==control || !binding.handler.startsWith(target.name+"_")) continue;
        if (!renamed.has(binding.handler))
            symbol(binding.handler,name+binding.handler.slice(target.name.length),true);
    }
    // Shared methods keep every binding to the same symbol.
    for (const b of design.bindings) if (renamed.has(b.handler))
        bindings.push({id:b.id,handler:renamed.get(b.handler)});
    replacements.sort((a,b)=>b.start-a.start);
    return {replacements,bindings};
}

// The handoff contains scalar data only. The language service owns symbols,
// ASTs and type display formatting for this project generation.
function complete(ts,service,file,offset) {
    const program=service.getProgram(), checker=program.getTypeChecker();
    const source=program.getSourceFile(file);
    const entries=service.getCompletionsAtPosition(file,offset,{includeSymbol:true})?.entries??[];
    const left=ts.findPrecedingToken(offset,source);
    const parent=left?.parent;
    const access=parent && ts.isPropertyAccessExpression(parent)?parent:undefined;
    const receiver=access && checker.getNonNullableType(checker.getTypeAtLocation(access.expression));
    const items=[];
    const recommended=new Set(["form","source","type","text","name","checked","enabled","visible",
        "focus","show","close","length","value","selectedIndex"]);
    function kind(entry,decl) {
        if (entry.kind==="method" || entry.kind.includes("function")) return "method";
        if (entry.kind==="property" || entry.kind==="getter" || entry.kind==="setter") {
            if (/^on[A-Z]/.test(entry.name)) return "event";
            return decl && ts.isPropertyDeclaration(decl) && !decl.type?.getText().includes("=>") ? "field":"property";
        }
        if (["interface","type","class","enum","module","type parameter"].includes(entry.kind)) return "type";
        if (["const","enum member","string"].includes(entry.kind)) return "constant";
        return entry.kind==="keyword"?"keyword":"field";
    }
    for (const entry of entries) {
        const symbol=entry.symbol??receiver?.getProperty(entry.name);
        const decl=symbol?.valueDeclaration;
        const category=kind(entry,decl);
        const common=entry.isRecommended || entry.kind==="string" || entry.kind==="enum member" ||
            recommended.has(entry.name) || decl?.getSourceFile().fileName.startsWith("/project/");
        let detail=entry.kind;
        if (receiver && symbol) {
            // Avoid running a second completion query per row.
            detail=checker.typeToString(checker.getTypeOfSymbolAtLocation(symbol,access)).slice(0,160);
        }
        items.push({label:entry.name,kind:category,detail,recommended:!!common});
    }
    // At a missing RHS, TypeScript may list the containing enum only. Offer
    // expressions that can actually be inserted, including literal unions.
    const literals=new Set();
    if (left?.kind===ts.SyntaxKind.EqualsToken && parent) {
        const target=ts.isVariableDeclaration(parent)?parent.name:
            ts.isBinaryExpression(parent)?parent.left:undefined;
        const type=target && checker.getTypeAtLocation(target);
        for (const value of type?.types??(type?[type]:[])) {
            if (value.flags & (ts.TypeFlags.BooleanLiteral|ts.TypeFlags.StringLiteral|
                ts.TypeFlags.NumberLiteral|ts.TypeFlags.EnumLiteral))
                literals.add(checker.typeToString(value, parent));
        }
        for (const label of literals) {
            const existing=items.find(item=>item.label===label);
            if (existing) existing.recommended=true;
            else items.unshift({label,kind:"constant",detail:"literal",recommended:true});
        }
    }
    // Contextual values outrank in-scope declarations (including the variable
    // currently being initialized). All remains available for other choices.
    const rank=item=>literals.has(item.label)?2:item.recommended?1:0;
    return {items:items.sort((a,b)=>rank(b)-rank(a))};
}

// Ask TypeScript for references to this particular generated getter. Local
// objects with the same spelling, comments and string examples stay intact.
function renameAsset(ts,service,project,files,{before,after}) {
    const {group,key}=resourceName(before), next=resourceName(after);
    const module="/project/Resources.generated.ts", program=service.getProgram();
    const replacements=[], checker=program.getTypeChecker();
    const generated=program.getSourceFile(module);
    const symbol=checker.getSymbolAtLocation(generated);
    const resources=checker.getExportsOfModule(symbol).find(s=>s.name==="Resources");
    const section=checker.getTypeOfSymbol(resources).getProperty(group);
    const getter=section && checker.getTypeOfSymbol(section).getProperty(key)?.valueDeclaration;
    if (!getter || !ts.isGetAccessor(getter)) throw Error("Ambiguous resource name "+key);
    if (key!==next.key) {
        const locations=service.findRenameLocations(module,getter.name.getStart(),false,false,
            {providePrefixAndSuffixTextForRename:true});
        if (!locations?.length) throw Error("Could not rename resource "+key);
        for (const {fileName,textSpan:{start,length},prefixText="",suffixText=""} of locations) {
            const path=fileName.replace(/^\/project\//,"");
            if (!project.modules.has(path)) continue;
            if (files.get(path).slice(start,start+length)!==key)
                throw Error("Unsupported name spelling in "+path);
            replacements.push({path,start,length,text:prefixText+next.key+suffixText});
        }
    }
    for (const path of project.modules) {
        const source=program.getSourceFile("/project/"+path);
        function walk(node) {
            if (ts.isCallExpression(node) && node.arguments.length===1 &&
                ts.isStringLiteralLike(node.arguments[0]) && node.arguments[0].text===before &&
                checker.getResolvedSignature(node)?.declaration?.getSourceFile().fileName===
                    "/project/rad.generated.d.ts") {
                const arg=node.arguments[0];
                replacements.push({path,start:arg.getStart(),length:arg.getWidth(),text:JSON.stringify(after)});
            }
            ts.forEachChild(node,walk);
        }
        walk(source);
    }
    return {replacements:replacements.sort((a,b)=>b.start-a.start)};
}

function query(q) {
    const files = new Map(q.files);
    let project;
    try {project=load(files);}
    catch (e) {
        if (q.op==="check" && e.diagnostics) return {items:studioDiagnostics(e.diagnostics)};
        throw e;
    }
    if (q.op==="renameAsset") return compiler.inspect((ts,service)=>renameAsset(ts,service,project,files,q));
    const {path,offset,op} = q;
    const source = files.get(path);
    if (!project.modules.has(path) || !Number.isInteger(offset) || offset<0 || offset>source.length)
        throw Error("Invalid editor location");
    if (op==="check") {
        const {diagnostics} = compiler.request({op,revision});
        return {items:studioDiagnostics(diagnostics)};
    }
    return compiler.inspect((ts, service)=>{
        const file = "/project/"+path;
        if (op==="rename") return rename(ts,service,project,files,q);
        if (op==="handlers") {
            const program=service.getProgram(),checker=program.getTypeChecker();
            const source=program.getSourceFile(file);
            const module=checker.getSymbolAtLocation(source);
            let cls=module && checker.getExportsOfModule(module).find(s=>s.name==="default");
            if (cls?.flags & ts.SymbolFlags.Alias) cls=checker.getAliasedSymbol(cls);
            if (!(cls?.flags & ts.SymbolFlags.Class)) throw Error("Expected a default form class");
            const base=program.getSourceFile(file.replace(/\.ts$/, ".generated.ts"));
            const alias=base.statements.find(s=>ts.isTypeAliasDeclaration(s) && s.name.text==="StudioSlots");
            const slots=checker.getTypeAtLocation(alias);
            const events=q.kind==="Form"?["closing"]:palette[q.kind]?.events??[];
            const methods=[];
            for (const symbol of checker.getDeclaredTypeOfSymbol(cls).getProperties()) {
                const decl=symbol.valueDeclaration;
                if (!decl || decl.getSourceFile()!==source || !ts.isMethodDeclaration(decl) ||
                    !ts.isIdentifier(decl.name) ||
                    (ts.getCombinedModifierFlags(decl)&(ts.ModifierFlags.Private|ts.ModifierFlags.Protected))) continue;
                const type=checker.getTypeOfSymbolAtLocation(symbol,decl);
                const matches=events.filter(event=>{
                    const target=slots.getProperty(q.kind+"_"+event);
                    return target && checker.isTypeAssignableTo(type,checker.getTypeOfSymbolAtLocation(target,alias));
                });
                methods.push({name:symbol.name,offset:decl.name.getStart(),events:matches});
            }
            return {methods};
        }
        if (op==="warm") {service.getProgram();return {};}
        if (op==="complete") return complete(ts,service,file,offset);
        if (op==="signature") {
            const info=service.getSignatureHelpItems(file,offset,{});
            const display=ts.displayPartsToString;
            if (!info) return {items:[]};
            const s=info.items[info.selectedItemIndex];
            const index=s.isVariadic?Math.min(info.argumentIndex,s.parameters.length-1):info.argumentIndex;
            const parameter=s.parameters[index];
            const detail=parameter?"Argument "+(index+1)+"  "+display(parameter.displayParts):"";
            return {items:[{kind:"method",detail,label:display(s.prefixDisplayParts)+s.parameters.map(p=>display(p.displayParts))
                .join(display(s.separatorDisplayParts))+display(s.suffixDisplayParts)}]};
        }
        if (op==="definition") {
            return {items:(service.getDefinitionAtPosition(file,offset)??[]).map(d=>{
                const name=d.fileName.replace(/^\/project\//,"");
                if (structure.controllers.has(name))
                    return {label:d.name+" (generated form member)",path:structure.controllers.get(name),offset:0};
                return {label:d.name+" in "+name,path:name,offset:d.textSpan.start};
            })};
        }
        if (op==="members") {
            const items=[];
            const src=service.getProgram().getSourceFile(file);
            function visit(node) {
                if ((ts.isFunctionDeclaration(node)||ts.isMethodDeclaration(node)||
                     ts.isGetAccessor(node)||ts.isSetAccessor(node)||
                     ((ts.isVariableDeclaration(node)||ts.isPropertyDeclaration(node))&&node.initializer&&
                      (ts.isArrowFunction(node.initializer)||ts.isFunctionExpression(node.initializer)))) && node.name) {
                    items.push({label:node.name.getText(src),path,offset:node.name.getStart(src)});
                }
                ts.forEachChild(node,visit);
            }
            visit(src);
            return {items};
        }
        throw Error("Unknown editor command");
    });
}

for (;;) {
    const line=std.in.getline();
    if (line===null) break;
    let id,version,reply;
    try {
        const request=JSON.parse(line);
        ({id,version}=request);
        reply=query(request);
    } catch (err) { reply={error:String(err)}; }
    std.out.puts(JSON.stringify({id,version,...reply})+"\n");
    std.out.flush();
}
