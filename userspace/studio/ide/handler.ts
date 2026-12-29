import type {Workspace} from "./contract.js";
import type {Control,Component,Design} from "./project.js";
import {sources,visual} from "./stock.js";
import {scan} from "./syntax.js";

// A linked button delegates its only event to the shared Action. A missing
// Action must never fall back to creating a second, conflicting click binding.
export function eventSource(design:Design,item:Component|Design) {
    if ("type" in item && item.type==="Button" && visual(item) && item.action)
        return design.components?.find(c=>c.type==="Action" && c.id===item.action);
    return item;
}

export function clickHandler(ws:Workspace,button:Control):void {
    eventHandler(ws,button,"click",true);
}

// Navigate bound members by stable source ID. Use a masked, length-preserving
// source for the fast starter-class path, so comments and quoted examples
// can never be chosen as the insertion point.
export function eventHandler(ws:Workspace,source:Component|Design,event:string,create:boolean):void {
    const {design,files}=ws;
    const target=eventSource(design,source);
    if (!target) return ws.status("Select an existing Action in Properties");
    if (target!==source) {
        source=target;
        event="execute";
    }
    const path=ws.path.slice(0,ws.path.lastIndexOf("/")+1)+design.module;
    const text=files.get(path);
    if (text===undefined) throw Error("Cannot find "+path);
    const binding=design.bindings.find(b=>b.source===source.id && b.event===event);
    if (!binding && !create) return;
    const {masked}=scan(text);
    const header=/^[ \t]*export\s+default\s+class\s+([$_\p{ID_Start}][$\p{ID_Continue}]*)\s+extends\s+([$_\p{ID_Start}][$\p{ID_Continue}]*)\s*\{/gmu;
    const matches=[...masked.matchAll(header)];
    if (matches.length!==1 || matches[0][2]!==design.name+"Form") {
        ws.edit(path);
        ws.status("Expected an exported default class extending "+design.name+"Form");
        return;
    }
    const index=matches[0].index!+matches[0][0].length;
    if (binding) {
        const name=binding.handler.replaceAll("$","\\$");
        const method=new RegExp("^[ \\t]*(?:(?:public|async|override)\\s+)*"+name+
            "\\s*\\((?:[^()]|\\([^()]*\\))*\\)\\s*(?::[^{};]*)?\\{","ymu");
        let depth=1;
        for (let i=index;i<masked.length && depth;i++) {
            if (depth===1 && (i===index || masked[i-1]==="\n")) {
                method.lastIndex=i;
                const m=method.exec(masked);
                if (m && m.index===i) {
                    const after=i+m[0].length;
                    const indent=/^[ \t]*(?:\r?\n[ \t]*)?/.exec(text.slice(after))![0];
                    ws.edit(path,after+indent.length);
                    return;
                }
            }
            if (masked[i]==="{") depth++;
            if (masked[i]==="}") depth--;
        }
        ws.edit(path,0);
        ws.status("Check the existing binding to "+binding.handler);
        return;
    }
    const base=source.name+"_"+event;
    let name=base;
    for (let i=2;masked.includes(name) || design.bindings.some(b=>b.handler===name) ||
         sources(design).some(c=>c.name===name);i++) name=base+i;
    const nl=text.includes("\r\n")?"\r\n":"\n";
    const kind=event==="execute"?"ExecuteEvent":event==="tick"?"TickEvent":event==="closing"?"ClosingEvent":event==="paint"?"Bound<import(\"gultall/ui\").PaintEvent>":
        event.startsWith("pointer")||event==="wheel"?"Bound<import(\"gultall/ui\").PointerEvent>":
        event.startsWith("key")?"Bound<import(\"gultall/ui\").KeyEvent>":'Bound<{type:"'+event+'"}>';
    const before=text.slice(0,index)+nl+"    "+name+'(event: import("gultall/ui").'+kind+
        " & {form:"+matches[0][1]+"}): void {"+nl+"        ";
    const next=before+nl+"    }"+text.slice(index);
    const id=ws.id();
    files.set(path,next);
    design.bindings.push({id,source:source.id,event,handler:name});
    ws.changed();
    ws.edit(path,before.length);
}
