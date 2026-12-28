import type {Workspace} from "./contract.js";
import type {Control} from "./project.js";

// Keep this checkpoint's edits local to the conventional starter class.
// Existing bindings are authoritative, including after a rename or edits
// that temporarily break the source. Never repair one by adding a duplicate.
export function clickHandler(ws:Workspace,button:Control):void {
    const {design,files}=ws;
    const path=ws.path.slice(0,ws.path.lastIndexOf("/")+1)+design.module;
    const text=files.get(path);
    if (text===undefined) throw Error("Cannot find "+path);
    const binding=design.bindings.find(b=>b.source===button.id && b.event==="click");
    if (binding) {
        const name=binding.handler.replaceAll("$","\\$");
        // Consume just the first line of indentation. An empty handler also
        // has whitespace before its closing brace on the following line.
        const method=new RegExp("^[ \\t]*(?:(?:public|async|override)\\s+)*"+name+
            "\\s*\\((?:[^()]|\\([^()]*\\))*\\)\\s*(?::[^{};]*)?\\{[ \\t]*(?:\\r?\\n[ \\t]*)?","mu").exec(text);
        ws.edit(path,method ? method.index+method[0].length : 0);
        if (!method) ws.status("Check the existing binding to "+binding.handler);
        return;
    }

    // Insert at the opening brace so no trailing comment, second class,
    // nested block, or string in the class body can steal the new member.
    const header=/^[ \t]*export\s+default\s+class\s+([$_\p{ID_Start}][$\p{ID_Continue}]*)\s+extends\s+([$_\p{ID_Start}][$\p{ID_Continue}]*)\s*\{/gmu;
    const matches=[...text.matchAll(header)];
    if (matches.length!==1 || matches[0][2]!==design.name+"Form") {
        ws.edit(path);
        ws.status("Expected an exported default class extending "+design.name+"Form");
        return;
    }
    const index=matches[0].index!+matches[0][0].length;
    const base=button.name+"_click";
    let name=base;
    for (let i=2;text.includes(name) || design.bindings.some(b=>b.handler===name) ||
         design.children.some(c=>c.name===name);i++) name=base+i;
    const nl=text.includes("\r\n")?"\r\n":"\n";
    const before=text.slice(0,index)+nl+"    "+name+'(event: import("gultall/ui").Bound<{type:"click"}>): void {'+nl+"        ";
    const next=before+nl+"    }"+text.slice(index);
    const id=ws.id();
    files.set(path,next);
    design.bindings.push({id,source:button.id,event:"click",handler:name});
    ws.changed();
    ws.edit(path,before.length);
}
