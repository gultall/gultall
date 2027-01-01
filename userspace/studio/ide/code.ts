import {marked,running,toggle} from "./run.js";
import {compilerFiles} from "./assets.js";
import {Button,ComboBox,TextBox,MessageBox,palette,type Canvas,type KeyEvent} from "./ui.js";
import type {Workspace,CodeEditor,Diagnostic,EventChoice} from "./contract.js";
import type {Component,Design} from "./project.js";
import {eventHandler,eventSource} from "./handler.js";
import {SourceEditor,scalar} from "./syntax.js";
import {completion,type Suggestion} from "./completion.js";

interface Result {label:string;path?:string;offset?:number;start?:number;end?:number}
interface Reply {
    id:number;version:number;error?:string;items?:Result[];
    replacements?:{path:string;start:number;length:number;text:string}[];
    methods?:EventChoice[];
    bindings?:{id:string;handler:string}[];
}
declare const Application:{request(peer:number,line:string,done:(error:number,data:string)=>void):number};

import {sources} from "./stock.js";

function combo(id:number,name:string) {
    const box=new ComboBox(id,0,0,1,1);
    box.accessibleName=name;
    return box;
}

type State=[number,number,number,number];
type Mode="none"|"find"|"replace"|"rename"|"results";
const commands=["Code","Members","Check","Complete","Signature","Definition","Find","Replace","Rename control","Toggle auto-list"];

export function codeEditor(host:()=>Workspace|undefined):CodeEditor {
    const editor=new SourceEditor(300,0,0,1,1);
    const objects=combo(301,"Object"),events=combo(302,"Event and bound handler");
    const bind=new Button(303,0,0,1,1,"+");
    bind.accessibleName="Create or open handler";
    const command=combo(304,"Code commands");
    command.items=commands;
    command.selectedIndex=0;
    const results=combo(305,"Compiler results");
    const field=new TextBox(306,0,0,1,1),replacement=new TextBox(307,0,0,1,1);
    replacement.accessibleName="Replace with";
    const apply=new Button(308,0,0,1,1),next=new Button(309,0,0,1,1,"Next");
    const close=new Button(310,0,0,1,1,"×");
    const controls:Canvas[]=[objects,events,bind,command,editor,field,replacement,results,next,apply,close];
    const states=new Map<string,State>();
    let path="",lineBreak="\n",mode:Mode="none",serial=0,waiting=false;
    let listed:(Component|Design)[]=[],eventNames:string[]=[];
    let selectResult:((index:number)=>void)|undefined;
    // The analysis pipe is sequential. While occupied, retain only the newest
    // request. Its snapshot must be captured before further typing.
    let pending:(()=>void)|undefined;
    function send(request:string,reply:(error:number,data:string)=>void,failed?:(error:unknown)=>void) {
        const ws=host()!;
        function start() {
            waiting=true;
            try {
                Application.request(ws.owner.peer,"\x1e"+request+"\n",(error,data)=>{
                    const next=pending;
                    pending=undefined;
                    waiting=false;
                    next?.();
                    reply(error,data);
                });
            } catch (e) {
                waiting=false;
                if (failed) failed(e); else ws.status(String(e));
            }
        }
        if (waiting) pending=start;
        else start();
    }
    function warm(file:string) {
        const ws=host();
        // The initial view can already be asking for compatible handlers.
        // Any such request also prepares the compiler for this project.
        if (!ws || waiting || typeof Application.request!=="function") return;
        try {
            const request={op:"warm",path:file,id:0,version:ws.revision,offset:0,files:compilerFiles(ws.files)};
            send(JSON.stringify(request),()=>{},()=>{});
        } catch {
            // Even if a large snapshot cannot be prepared, let the project
            // open. Explicit requests report their own errors.
        }
    }
    function suggest(op:string,point:number,receive:(items:Suggestion[])=>void,current:()=>boolean) {
        const ws=host()!,version=ws.revision,id=++serial;
        const request=JSON.stringify({op,path,id,version,offset:point,files:compilerFiles(ws.files)});
        let retried=false;
        function fail(error:unknown) {
            if (!current()) return;
            receive([]);
            ws.status(String(error));
        }
        function transport(error:unknown) {
            if (!current()) return;
            // A lost pipe restarts on the next request. Replay the captured
            // snapshot once, even if more letters of the prefix arrived.
            if (retried) return fail(error);
            retried=true;
            send(request,reply,fail);
        }
        function reply(error:number,data:string) {
            if (!current()) return;
            if (error) return transport(Error("Language service unavailable ("+error+")"));
            try {
                const r=JSON.parse(data);
                if (r.id!==id || r.version!==version || r.error) throw Error(r.error??"Unexpected reply");
                receive(r.items??[]);
            } catch (e) {fail(e);}
        }
        send(request,reply,transport);
    }
    editor.breakpoint=line=>{
        const target=running();
        return (!target || target.snapshot.get(path)===host()?.files.get(path)) && marked(path,line);
    };
    editor.toggleBreakpoint=line=>{
        const ws=host();
        if (!ws || !path) return;
        try {toggle(ws,path,line);}
        catch (e) {ws.status(String(e));}
    };
    const hints=completion(editor,host,()=>path,suggest);
    function remember() {
        if (path) states.set(path,[editor.selectionAnchor,editor.selectionCaret,editor.topLine,editor.leftOffset]);
    }
    function hide() {
        remember();
        hints.dismiss();
        pending=undefined;
        path="";
        serial++;
        mode="none";
        selectResult=undefined;
        for (const c of controls) {c.dismissPopup();c.visible=false;}
    }
    function shelf(value:Mode) {
        mode=value;
        results.visible=value==="results";
        field.visible=value==="find" || value==="rename" || value==="replace";
        replacement.visible=value==="replace";
        next.visible=value==="replace";
        apply.visible=close.visible=value!=="none";
        apply.text=value==="rename"?"Rename":value==="replace"?"Replace":value==="find"?"Find":"Go";
        field.accessibleName=value==="rename"?"Control name":"Find";
        if (value!=="results") selectResult=undefined;
        if (path) editor.invalidate();
    }
    function object() { return listed[objects.selectedIndex]; }
    function listEvents() {
        const ws=host(),selected=object();
        if (!ws || !selected) return;
        const source=eventSource(ws.design,selected);
        eventNames=!source?[]:"type" in source?palette[source.type]?.events??[]:["closing"];
        events.items=source?eventNames.map(name=>{
            const bound=ws.design.bindings.find(b=>b.source===source.id && b.event===name);
            const label=source===selected?name:source.name+"."+name;
            return label+(bound?" → "+bound.handler:" (unbound)");
        }):[];
        events.selectedIndex=eventNames.length?0:-1;
        bind.enabled=events.enabled=eventNames.length>0;
        events.invalidate();
    }
    let problems:Diagnostic[]=[];
    function diagnostics(items:Diagnostic[]) {
        problems=items;
        const source=host()?.files.get(path);
        editor.marks=[];
        if (source===undefined) return;
        // Walk the file once even if many diagnostics overlap near EOF.
        const spans=items.flatMap(m=>{
            if (m.path!==path || m.offset===undefined || m.offset>source.length) return [];
            return [{label:m.label,warning:m.warning,start:m.offset,
                     end:Math.min(source.length,m.offset+(m.length??0))}];
        });
        const offsets=new Map<number,number>();
        let from=0,pos=0;
        for (const to of spans.flatMap(s=>[s.start,s.end]).sort((a,b)=>a-b)) {
            while (from<to) {
                if (source[from]==="\r" && source[from+1]==="\n") from+=2;
                else from+=source.codePointAt(from)!>0xffff?2:1;
                pos++;
            }
            offsets.set(to,pos);
        }
        editor.marks=spans.map(m=>({...m,start:offsets.get(m.start)!,end:offsets.get(m.end)!}));
    }
    function open(file:string,position?:number,length=0) {
        hide();
        const ws=host()!,text=ws.files.get(file);
        if (text===undefined) throw Error("Missing source "+file);
        path=file;
        lineBreak=text.match(/\r\n?|\n/)?.[0]??"\n";
        editor.text=text;
        diagnostics(problems);
        editor.visible=command.visible=true;
        const pos=position===undefined?undefined:scalar(text,position);
        if (pos!==undefined) editor.select(scalar(text,position!+length),pos);
        else editor.restoreSelection(...(states.get(path)??[0,0,0,0]));
        listed=ws.path.endsWith(".form.json")?sources(ws.design):[];
        objects.visible=events.visible=bind.visible=!!listed.length;
        objects.items=listed.map(o=>o.name);
        const id=ws.selectedControl?.();
        objects.selectedIndex=Math.max(0,listed.findIndex(o=>o.id===id));
        listEvents();
    }
    function focus() { editor.focus(); }
    function restoreCaret(file:string,position:number) {
        if (path===file) editor.select(position,position);
        else states.set(file,[position,position,0,0]);
    }
    function editEvent(create:boolean) {
        const ws=host(),item=object(),name=eventNames[events.selectedIndex];
        if (ws && item && name) eventHandler(ws,item,name,create);
    }
    objects.onChange=()=>{
        const o=object();
        host()?.inspect(o && "type" in o?o:undefined);
        listEvents();
        if (mode==="rename") shelf("none");
    };
    events.onChange=()=>editEvent(false);
    bind.onClick=()=>editEvent(true);

    function raw():string {return editor.text.replaceAll("\n",lineBreak);}
    function offset():number {
        return Array.from(editor.text).slice(0,editor.selectionCaret).join("").replaceAll("\n",lineBreak).length;
    }
    editor.onChange=()=>{
        serial++;
        if (mode==="results") shelf("none");
        host()?.sourceChanged(path,raw(),editor.beforeEdit,editor.selectionCaret);
        hints.changed();
    };
    function show(items:Result[],choose:(i:number)=>void) {
        results.items=items.map(i=>i.label);
        results.selectedIndex=0;
        results.topIndex=0;
        selectResult=choose;
        shelf("results");
        results.focus();
        host()?.status(items[0].label);
    }
    results.onChange=()=>host()?.status(results.items[results.selectedIndex]);
    function query(op:string,extra:object={},done?:(reply:Reply)=>void,file=path) {
        const ws=host();
        if (!ws || !file) return;
        hints.dismiss();
        const id=++serial,version=ws.revision,point=file===path?offset():0;
        const request=JSON.stringify({op,path:file,id,version,offset:point,files:compilerFiles(ws.files),...extra});
        ws.status("TypeScript • "+op+"…");
        try {
            send(request,(error,data)=>{
                if (id!==serial || ws!==host() || version!==ws.revision) return;
                try {
                    if (error) throw Error("Language service unavailable ("+error+"). Retry.");
                    const r:Reply=JSON.parse(data);
                    if (id!==r.id || version!==r.version) throw Error("Unexpected reply");
                    if (r.error) throw Error(r.error);
                    if (done) return done(r);
                    const items=r.items??[];
                    if (op==="check") {
                        shelf("none");
                        ws.report(items);
                        if (!items.length) ws.status("No errors");
                        return;
                    }
                    if (!items.length) return ws.status("No results");
                    const go=(i:number)=>{
                        if (id!==serial || ws.revision!==version) return;
                        const item=items[i];
                        if (item.path && ws.files.has(item.path)) {
                            ws.edit(item.path,item.offset);
                            ws.status(item.label);
                        } else ws.status(item.label);
                    };
                    if (op==="definition" && items.length===1) go(0);
                    else show(items,go);
                } catch (e) {ws.status(String(e));}
            });
        } catch (e) {waiting=false;ws.status(String(e));}
    }
    function rename() {
        const ws=host(),target=object(),name=field.text;
        if (!ws || !target || !("type" in target)) return;
        renameControl(target,name);
    }
    function controller(ws:Workspace) {
        return ws.path.slice(0,ws.path.lastIndexOf("/")+1)+ws.design.module;
    }
    function inspectHandlers(item:Component|Design,receive:(choices:EventChoice[])=>void) {
        const ws=host();
        if (!ws) return;
        query("handlers",{kind:"type" in item?item.type:"Form"},r=>receive(r.methods??[]),controller(ws));
    }
    function renameControl(target:Component,name:string) {
        const ws=host();
        if (!ws || target.name===name) return;
        if (name==="appearance") {
            ws.status("The form already has an appearance property. Choose another name.");
            return;
        }
        const bindings=ws.design.bindings.filter(b=>b.source===target.id && b.handler.startsWith(target.name+"_"));
        const answer=bindings.length?MessageBox.show(ws.owner,"Rename matching handlers too?",{
            title:"Rename "+target.name,buttons:"yesNo"}):"no";
        if (answer!=="yes" && answer!=="no") return;
        query("rename",{form:ws.path,control:target.id,name,handlers:answer==="yes"},r=>{
            const changes=new Map<string,string>();
            for (const {path,start,length,text} of r.replacements!) {
                const old=changes.get(path)??ws.files.get(path)!;
                changes.set(path,old.slice(0,start)+text+old.slice(start+length));
            }
            for (const [file,text] of changes) ws.files.set(file,text);
            for (const update of r.bindings!) ws.design.bindings.find(b=>b.id===update.id)!.handler=update.handler;
            target.name=name;
            ws.changed();
            if (path) ws.edit(path);
            else ws.inspect(target);
            ws.status("Renamed control to "+name);
        },controller(ws));
    }
    function find(replace=false) {
        if (!field.text) return;
        if (replace && editor.selectedText===field.text) editor.replaceSelection(replacement.text);
        const from=Array.from(editor.text).slice(0,editor.selectionEnd).join("").length;
        let at=editor.text.indexOf(field.text,from);
        if (at<0) at=editor.text.indexOf(field.text);
        if (at<0) return host()?.status("No matches");
        editor.select(scalar(editor.text,at),scalar(editor.text,at+field.text.length));
        focus();
    }
    function perform() {
        if (mode==="results") selectResult?.(results.selectedIndex);
        else if (mode==="rename") rename();
        else find(mode==="replace");
    }
    apply.onClick=perform;
    next.onClick=()=>find();
    close.onClick=()=>{shelf("none");focus();};
    function execute(action:string) {
        if (action==="Toggle auto-list") {hints.toggle();focus();return;}
        if (action==="Complete" || action==="Signature") {
            focus();
            hints.begin(action==="Complete"?"complete":"signature",true);
            return;
        }
        if (action==="Rename control") {
            const item=object();
            if (!item || !("type" in item)) return host()?.status("Select a control first");
            field.text=item.name;
            shelf("rename");
        } else if (action==="Find" || action==="Replace") {
            field.text=editor.selectedText;
            shelf(action==="Find"?"find":"replace");
        } else {
            if (action!=="Code") query(action.toLowerCase());
            return;
        }
        field.select(0,Array.from(field.text).length);
        field.focus();
    }
    command.onChange=()=>{
        const action=commands[command.selectedIndex];
        command.selectedIndex=0;
        execute(action);
    };
    function shortcuts(e:KeyEvent):boolean {
        const active=host()?.owner.activeControl;
        if (active===editor && hints.key(e)) return true;
        if (e.code===1 && mode!=="none") {shelf("none");focus();return true;}
        if (e.code===28 && (active===results || active===field || active===replacement)) {
            perform();return true;
        }
        if (e.code===60) {execute("Rename control");return true;}
        if (e.ctrl) {
            const action=({57:e.shift?"Signature":"Complete",33:"Find",35:"Replace",
                           34:"Definition",50:"Members",65:"Check"} as Record<number,string>)[e.code];
            if (action) {execute(action);return true;}
        }
        if (active!==editor) return false;
        if (e.code===15 && !e.shift) {editor.replaceSelection("    ");return true;}
        if (e.code===28 || e.code===96) {
            const before=Array.from(editor.text).slice(0,editor.selectionStart).join("").split(/[\n\u2028\u2029]/).at(-1)!;
            const indent=/^[ \t]*/.exec(before)![0]+(before.trimEnd().endsWith("{")?"    ":"");
            editor.replaceSelection("\n"+indent);
            return true;
        }
        return false;
    }
    function layout(x:number,y:number,w:number,h:number) {
        const target=running(),site=target?.paused;
        editor.execution=site?.path===path && target?.snapshot.get(path)===host()?.files.get(path)?site.line:-1;
        const a=Math.floor(w*.35),b=Math.floor(w*.4);
        const c=Math.max(0,w-a-b-30);
        objects.setBounds(x,y,a,24);
        events.setBounds(x+a,y,b,24);
        bind.setBounds(x+a+b,y,Math.min(30,w-a-b),24);
        command.setBounds(x+w-c,y,c,24);
        const bottom=mode==="none"?0:27;
        editor.setBounds(x,y+26,w,Math.max(0,h-26-bottom));
        const top=y+h-bottom;
        const usable=Math.max(0,w-109);
        const size=mode==="replace"?Math.max(0,Math.floor((usable-54)/2)):usable;
        field.setBounds(x,top,size,24);
        replacement.setBounds(x+size,top,size,24);
        next.setBounds(x+size*2,top,54,24);
        results.setBounds(x,top,usable,24);
        apply.setBounds(x+usable,top,81,24);
        close.setBounds(x+usable+81,top,28,24);
    }
    function renameAsset(before:string,after:string,done:(files:Map<string,string>)=>void) {
        const ws=host()!,id=++serial,version=ws.revision;
        ws.status("Finding resource references…");
        send(JSON.stringify({op:"renameAsset",before,after,id,version,files:compilerFiles(ws.files)}),
            (error,data)=>{
                if (ws!==host()) return;
                try {
                    if (error) throw Error("Language service unavailable. Retry rename.");
                    const reply:Reply=JSON.parse(data);
                    if (reply.id!==id || reply.version!==version || version!==ws.revision)
                        throw Error("Project changed. Retry rename.");
                    if (reply.error) throw Error(reply.error);
                    const files=new Map(ws.files);
                    for (const {path,start,length,text} of reply.replacements!) {
                        const source=files.get(path)!;
                        files.set(path,source.slice(0,start)+text+source.slice(start+length));
                    }
                    done(files);
                } catch (e) {ws.showError(String(e));}
            });
    }
    function line() {
        return Array.from(editor.text).slice(0,editor.selectionCaret).join("").split(/\n|\u2028|\u2029/).length-1;
    }
    return {line,controls,layout,warm,open,hide,focus,inspectHandlers,renameControl,restoreCaret,diagnostics,shortcuts,renameAsset,reset(){hide();hints.clear();states.clear();editor.text="";}};
}
