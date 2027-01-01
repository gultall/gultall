import {buildingProject,marked,run,running,stop,toggle} from "./run.js";
import {SourceEditor,scalar} from "./syntax.js";
import {menuEditor} from "./commands.js";
import {manageResources,chooseProperty} from "./resources.js";
import type {Carets} from "./history.js";
import {Trust,promptTrust} from "./trust.js";
import {Preview} from "./preview.js";
import {remember} from "./chooser.js";
import {Application, Button, Canvas, TextBox, Form, MessageBox, type KeyEvent} from "./ui.js";
import {Preferences} from "./services.js";
import {Output} from "./output.js";
import type {Command, Workspace, Shell, Diagnostic} from "./contract.js";
import type {Component, Design} from "./project.js";
import {inspector as createInspector} from "./inspector.js";
import {lookup} from "./stock.js";
import {designer} from "./designer.js";
import {codeEditor} from "./code.js";
import {chrome} from "./chrome.js";
import {navigation} from "./navigation.js";
import {panes} from "./panes.js";
import {id, json, modulePath, newProject, Session} from "./session.js";

declare const scriptArgs:string[];
type View="code"|"design";
interface Document {
    path:string;
    name:string;
    form:boolean;
    source:string;
    view:View;
    selected?:string;
    scroll:[number,number];
}

// The IDE has a fixed identity, independent of every opened project.
Preferences.useDevelopment("af290757-300e-4f03-8bfb-ec1f1ee9cbb8",true);
const owner=new Form("App Studio",780,510);
owner.nativeMenu=false;
owner.initialBounds=[5,4,780,510];
let current:Studio|undefined;
let prompting=false;
let message="Ready";
const output=new Output(14,0,0,1,1);

function active():Studio {
    if (!current) throw Error("Create or open a project first");
    return current;
}
function status(text:string) {
    message=text.split("\n")[0];
    output.record(message);
    update();
}
function update() {
    if (output.stale(current?.revision??-1)) {
        output.report([], -1);
        editor.diagnostics([]);
    }
    const target=running(),site=target?.paused;
    promptLabel.visible=immediate.visible=!!site && panels.shown("output");
    // Reuse the editable tab until it diverges from the launched source.
    frozen.visible=caption.visible=!!site && !!target?.snapshot.has(site.path) &&
        current?.files.get(site.path)!==target.snapshot.get(site.path);
    if (site && target && frozen.visible && site!==shown) {
        const source=target.snapshot.get(site.path)!;
        frozen.text=source;
        frozen.execution=site.line;
        frozen.select(scalar(source,site.offset),scalar(source,site.offset));
        shown=site;
    }
    if (!frozen.visible && shown) {shown=undefined;frozen.text="";}
    if (!site && immediate.text) immediate.text="";
    const name=current?.session.project.manifest.name;
    bar.update(name?(current?.trust.trusted?"":"Restricted • ")+name+(current?.session.dirty?" *":"")+(site?" • Paused":target?" • Running":"")+"   •   "+message:message);
    nav.update();
    if (owner.visible) strip.invalidate();
}

function ask(text:string,buttons:"ok"|"discardCancel"|"saveDiscardCancel") {
    if (prompting) return "cancel";
    prompting=true;
    try {
        const lines=text.split("\n").flatMap(line=>line.match(/.{1,45}/gu)??[""]);
        return MessageBox.show(owner,lines.slice(0,8).join("\n"),{title:"App Studio",buttons});
    } finally { prompting=false; }
}
function reportError(text:string) {
    // Rollback failed after all edits were checkpointed. Stop accepting
    // edits before showing the dialog, including when Run caught the error.
    if (current?.session.mustReopen) {
        current.close();
        text="Project closed after an incomplete save.\nReopen to recover your edits.\n"+text;
    }
    status(text);
    ask(text,"ok");
}
function attempt(action:()=>void) {
    if (prompting) return;
    try { action(); }
    catch (e) { reportError(String(e)); }
}

class Studio implements Workspace {
    readonly id=id;
    readonly owner=owner;
    readonly form=owner;
    readonly toolbox=owner;
    readonly tabs:Document[]=[];
    tab?:Document;
    private disposed=false;
    private removed?:string;
    historyTarget():string {
        return this.removed??this.path;
    }
    readonly preview=new Preview();
    constructor(readonly session:Session,readonly trust:Trust) {}
    authorize() {
        try {this.trust.require();}
        catch (e) {this.preview.reset(); design.refresh(); throw e;}
    }
    decide() {
        const choice=promptTrust(owner,this.trust.location);
        if (choice==="cancel") return;
        this.preview.reset();
        design.refresh();
        stop();
        this.trust.decide(choice);
        status(this.trust.trusted?"Project trusted":"Restricted");
    }
    get revision() { return this.disposed?-1:this.session.revision; }
    get root() { return this.session.root; }
    get projectName() { return this.session.project.manifest.name; }
    get files() { return this.session.files; }
    get path() { return this.tab?.path??""; }
    get design():Design {
        const d=this.session.project.designs.get(this.path);
        if (!d) throw Error("Select a form");
        return d;
    }
    status(text:string) { if (this===current) status(text); }
    trace(text:string) {
        if (this!==current) return;
        if (!panels.shown("output")) panels.toggle("output");
        for (const line of text.trimEnd().split("\n").slice(-100)) output.record(line);
        message=text.split("\n")[0];
        update();
    }
    report(items:Diagnostic[]) {
        if (this!==current) return;
        output.report(items,this.revision);
        editor.diagnostics(items);
        if (items.length) {
            if (!panels.shown("output")) panels.toggle("output");
            message=items[0].label;
            output.focus();
        }
        update();
    }
    showError(text:string) {
        if (this===current) reportError(text);
    }
    entries() {
        const forms=this.session.forms.map(path=>({path,name:this.session.project.designs.get(path)!.name,form:true}));
        const paired=new Set(forms.map(f=>modulePath(f.path,this.session.project.designs.get(f.path)!)));
        return [...forms,...this.session.modules.filter(path=>!paired.has(path)).map(path=>({path,name:path,form:false}))];
    }
    resources() {
        manageResources(this,this.session,editor,()=>this.reconcile());
    }
    commands(item:Component) {
        attempt(()=>{
            if (["MenuBar","ToolBar","PopupMenu"].includes(item.type)) return commands.open(this,item);
            chooseProperty(this,item);
            design.select(item);
            design.refresh();
        });
    }
    selectedControl() { return this.tab?.selected; }
    inspect(control?:Component) {
        if (this.tab) this.tab.selected=control?.id;
        inspector.sync();
    }
    private modified(path:string,carets?:Carets) {
        this.removed=undefined;
        this.session.changed(path,carets);
        message="Modified";
        update();
    }
    changed() {
        this.files.set(this.path,json(this.design));
        this.modified(this.path);
    }
    sourceChanged(path:string,text:string,before:number,after:number) {
        if (this!==current || !this.files.has(path)) return;
        if (this.files.get(path)===text) return;
        this.files.set(path,text);
        this.modified(path,{path,before,after});
    }
    // Run always calls this variant, including when there is no active tab.
    save() {
        this.session.save();
        status("Saved "+this.root);
    }
    edit(path:string,position?:number) { this.open(path,"code",position); }

    open(path:string,view?:View,position?:number,length?:number) {
        this.removed=undefined;
        const entry=this.entries().find(e=>e.path===path ||
            (e.form && modulePath(e.path,this.session.project.designs.get(e.path)!)===path));
        if (!entry) throw Error("Missing document "+path);
        let doc=this.tabs.find(d=>d.path===entry.path);
        if (!doc) {
            const source=entry.form?modulePath(entry.path,this.session.project.designs.get(entry.path)!):entry.path;
            doc={...entry,source,view:entry.form?"design":"code",scroll:[0,0]};
            this.tabs.push(doc);
        }
        this.activate(doc,view,position,length);
    }
    private activate(doc?:Document,view?:View,position?:number,length?:number) {
        if (this.tab?.view==="design") this.tab.scroll=design.scroll();
        this.preview.reset();
        this.tab=doc;
        if (doc && view) doc.view=doc.form?view:"code";
        commands.hide();
        design.surface.visible=doc?.view==="design";
        for (const tool of design.tools) tool.enabled=design.surface.visible;
        if (doc?.view==="code") {
            editor.open(doc.source,position,length);
            editor.focus();
        } else {
            editor.hide();
            if (doc) {
                design.restore(...doc.scroll);
                design.select(lookup(this.design,doc.selected));
                design.surface.focus();
            }
        }
        if (!design.surface.visible) inspector.sync();
        message=doc?.source??"Ready";
        update();
    }
    cycle(direction:number) {
        const n=this.tabs.length;
        if (n) this.activate(this.tabs[(this.tabs.indexOf(this.tab!)+direction+n)%n]);
    }
    // Transactions, removal and discard may replace every Design object.
    // Re-resolve the active selection by stable id and prune removed tabs.
    private reconcile() {
        for (let i=this.tabs.length-1;i>=0;i--)
            if (!this.files.has(this.tabs[i].path)) this.tabs.splice(i,1);
        this.activate(this.tab && this.tabs.includes(this.tab)?this.tab:this.tabs.at(-1));
    }
    history(redo:boolean) {
        const target=this.historyTarget();
        if (redo?this.session.redo(target):this.session.undo(target)) {
            this.reconcile();
            const caret=this.session.historyCaret;
            if (caret) editor.restoreCaret(caret.path,caret.position);
            if (this.removed && this.files.has(target)) this.open(target);
            else if (!this.files.has(target)) this.removed=target;
        }
    }
    add(form:boolean) {
        const path=this.session.add(form);
        this.open(path);
        if (form) status("Import ./forms/"+this.design.module.replace(/\.ts$/,".js")+" in "+this.session.project.manifest.entry+" before Run.");
    }
    remove() {
        const path=nav.selectedPath();
        if (!path) return;
        const {tab,revision}=this;
        const removed=this.session.removal(path);
        if (ask("Remove on save?\n"+removed.join("\n"),"discardCancel")!=="discard") return;
        if (this!==current || tab!==this.tab || path!==nav.selectedPath() || revision!==this.revision)
            return status("Remove canceled. Project or selection changed.");
        this.session.remove(path);
        this.removed=path;
        this.reconcile();
    }
    private confirm(path?:string):boolean {
        if (!(path?this.session.isDirty(path):this.session.dirty)) return true;
        const revision=this.revision;
        const choice=ask("Save changes to "+(path?this.tab!.name:"the project")+"?","saveDiscardCancel");
        if (this!==current || revision!==this.revision || (path && path!==this.path)) {
            status("Close canceled. Project changed.");
            return false;
        }
        if (choice==="save") this.session.save(path);
        else if (choice==="discard") this.session.discard(path);
        else return false;
        return true;
    }
    closeTab() {
        if (!this.tab || !this.confirm(this.path)) return;
        this.tabs.splice(this.tabs.indexOf(this.tab),1);
        this.reconcile();
    }
    close():boolean {
        if (!this.session.mustReopen) {
            if (!this.confirm()) return false;
            this.session.snapshot();
        }
        stop(true);
        this.disposed=true;
        editor.reset();
        editor.hide();
        commands.hide();
        design.surface.visible=false;
        for (const tool of design.tools) tool.enabled=false;
        current=undefined;
        inspector.sync();
        output.reset();
        editor.diagnostics([]);
        status("Ready");
        return true;
    }
}

function load(root:string,create:boolean):boolean {
    if (current && !current.close()) return false;
    const created=create?newProject(root):undefined;
    const session=Session.open(root,summary=>{
        const choice=ask("Recovery. Save restores unsaved edits.\nDiscard removes recovery. Cancel keeps it.\n"+summary,"saveDiscardCancel");
        return choice==="save"?"restore":choice==="discard"?"discard":"cancel";
    });
    const trust=new Trust(session);
    if (!trust.open(created,()=>promptTrust(owner,trust.location))) return false;
    current=new Studio(session,trust);
    current.open(session.forms[0]??session.modules[0]);
    editor.warm(session.project.manifest.entry);
    try { remember(session.root); }
    catch { status("Project opened. Could not update recent projects."); }
    return true;
}
function enabled(action:Command):boolean {
    switch(action) {
    case "new": case "open": case "project": case "toolbox": case "properties": case "output": return true;
    case "addForm": return current?.session.project.manifest.type==="graphical";
    case "plain": return !!current && !running();
    case "stop": return !!running() || buildingProject();
    case "pause": return !!running()?.debug && !running()?.paused;
    case "over": case "into": case "out": case "immediate": return !!running()?.paused;
    case "breakpoint": return current?.tab?.view==="code";
    case "preview": return current?.tab?.view==="design" && !!current.selectedControl();
    case "trust": case "saveAll": case "run": case "addUnit": case "close": return !!current;
    case "undo": return !!current && current.session.canUndo(current.historyTarget());
    case "redo": return !!current && current.session.canRedo(current.historyTarget());
    case "remove": return !!current && !!nav.selectedPath();
    case "design": return !!current?.tab?.form;
    default: return !!current?.tab;
    }
}
function execute(action:Command) {
    if (!enabled(action)) return;
    attempt(()=>{
        switch(action) {
        case "new": case "open": nav.choose(action==="new"); break;
        case "save": active().session.save(active().path); status("Saved "+active().path); break;
        case "saveAll": active().save(); break;
        case "run": design.run(); break;
        case "plain": run(active(),false); break;
        case "stop": stop();break;
        case "pause": case "over": case "into": case "out": running()?.command(action);break;
        case "breakpoint": toggle(active(),active().tab!.source,editor.line());break;
        case "immediate":
            if (!panels.shown("output")) panels.toggle("output");
            update();
            immediate.focus();
            break;
        case "trust": active().decide(); break;
        case "preview": active().preview.request(active(),design.refresh); break;
        case "close": active().close(); break;
        case "closeTab": active().closeTab(); break;
        case "undo": case "redo": active().history(action==="redo"); break;
        case "addForm": case "addUnit": active().add(action==="addForm"); break;
        case "resources": active().resources(); break;
        case "remove": active().remove(); break;
        case "code": case "design": active().open(active().path,action); break;
        default: panels.toggle(action); update();
        }
    });
}

const shell:Shell={owner,execute,enabled,load,attempt,status,
    checked:action=>{
        switch (action) {
        case "code": case "design": return current?.tab?.view===action;
        case "toolbox": case "project": case "properties": case "output": return panels.shown(action);
        default: return false;
        }
    },
    open:(path,view)=>attempt(()=>active().open(path,view)),
    entries:()=>current?.entries()??[],selected:()=>current?.path??"",workspace:()=>current};
const design=designer(active);
const commands=menuEditor(design);
design.surface.visible=false;
const editor=codeEditor(()=>current);
editor.hide();
const panels=panes(shell);
const nav=navigation(shell,design.tools);
const bar=chrome(shell);
const strip=new Canvas(10,0,0,1,1);
strip.accessibleName="Documents";
let visibleTabs:{left:number;right:number;doc:Document}[]=[];
strip.onPaint=({graphics:g,width:w,focused})=>{
    g.fillRect(0,0,w,28,focused?0x395371:0x222f42);
    visibleTabs=[];
    if (!current?.tab) return;
    const {tabs,tab}=current,n=tabs.length;
    const count=Math.max(1,Math.min(n,Math.floor(w/102)));
    const size=Math.min(178,Math.floor(w/count)),start=Math.max(0,tabs.indexOf(tab)-count+1);
    for (let i=0;i<count;i++) {
        const doc=tabs[i+start],x=i*size;
        const cell=g.viewport(x,0,size,28);
        cell.fillRect(0,0,size-1,27,doc===tab?0x235393:0x33465b);
        if (doc===tab) cell.fillRect(0,25,size-1,2,0x86c6ff);
        const target=running();
        const next=target && target.snapshot.get(doc.source)!==current.files.get(doc.source);
        const dirty=next?"Next run • ":current.session.isDirty(doc.path)?"* ":"";
        cell.clip(0,0,Math.max(0,size-22),28).text(7,19,dirty+doc.name,0xffffff,14);
        cell.text(Math.max(0,size-19),19,"×",0xe2edf7);
        visibleTabs.push({left:x,right:x+size,doc});
    }
};
strip.onPointerDown=e=>{
    if (e.code!==272) return;
    const hit=visibleTabs.find(t=>e.x>=t.left && e.x<t.right);
    if (!hit || !current?.tabs.includes(hit.doc)) return;
    shell.open(hit.doc.path);
    if (e.x>=hit.right-23) execute("closeTab");
};
strip.onWheel=e=>attempt(()=>current?.cycle(e.code>0?-1:1));
strip.onKeyDown=e=>{if ([105,106].includes(e.code)) attempt(()=>current?.cycle(e.code===105?-1:1));};
const views=(["code","design"] as const).map((view,i)=>{
    const b=new Button(11+i,0,0,1,1,i?"Design":"Code");
    b.onClick=()=>execute(view);
    return b;
});
const inspector=createInspector(shell,design,editor);
output.accessibleName="Output";
output.describe=text=>{message=text;update();};
output.jump=item=>attempt(()=>{
    const path=item.path,ws=current;
    if (!ws || output.stale(ws.revision)) return;
    if (path && ws.session.modules.includes(path)) {
        ws.open(path,"code",item.offset,item.length);
    } else if (path && ws.session.forms.includes(path)) {
        ws.open(path,"design");
        design.select(lookup(ws.design,item.component));
    }
    message=item.label;
    update();
});

const promptLabel=new Canvas(18,0,0,1,1);
promptLabel.tabStop=false;
promptLabel.onPaint=({graphics:g,width})=>g.text(4,18,width<90?">":"Immediate",0x96caff,14);
const immediate=new TextBox(15,0,0,1,1);
immediate.accessibleName="Immediate";
immediate.hint="Enter a JavaScript expression in the paused scope";
const frozen=new SourceEditor(16,0,0,1,1);
frozen.readOnly=true;
frozen.accessibleName="Running source";
const caption=new Canvas(17,0,0,1,1);
caption.tabStop=false;
let shown:import("./run.js").Location|undefined;
frozen.breakpoint=line=>!!shown && marked(shown.path,line);
frozen.toggleBreakpoint=line=>attempt(()=>{
    if (shown) toggle(active(),shown.path,line,true);
});
caption.onPaint=({graphics:g,width,height})=>{
    g.fillRect(0,0,width,height,0x865411);
    if (shown) g.text(5,16,"Running • "+shown.path+":"+(shown.line+1)+" • Read only",0xffffff,14);
};
promptLabel.visible=immediate.visible=frozen.visible=caption.visible=false;
owner.controls=[...panels.controls,promptLabel,immediate,frozen,caption,strip,...views,...inspector.controls,output,design.surface,design.pageMenu,
                ...editor.controls,...commands.controls,...nav.controls,...bar.controls];
owner.onLayout=(w,h)=>{
    const {center,project,toolbox,properties,output:area}=panels.layout(w,h,bar.height);
    const {x,y,width,height}=center;
    bar.layout(w,h);
    nav.layout(toolbox,project);
    strip.setBounds(x,y,width,28);
    const split=frozen.visible?Math.min(136,Math.max(0,Math.floor((height-54)*.45))):0;
    const content=Math.max(0,height-54-split);
    caption.setBounds(x,y+height-split,width,22);
    frozen.setBounds(x,y+height-split+22,width,Math.max(0,split-22));
    design.surface.setBounds(x,y+28,width,content);
    commands.layout(x,y+28,width,content);
    if (current?.tab?.view==="code") editor.layout(x,y+28,width,content);
    const viewWidth=Math.min(80,Math.floor(width/2));
    views.forEach((b,i)=>{
        b.visible=!!current?.tab?.form;
        b.setBounds(x+i*viewWidth,y+28+content,Math.max(0,viewWidth-2),25);
    });
    inspector.layout(properties);
    const prompt=immediate.visible?26:0;
    output.setBounds(area.x,area.y,area.width,Math.max(0,area.height-prompt));
    const label=area.width<180?Math.min(area.width,16):90;
    promptLabel.setBounds(area.x,area.y+area.height-prompt,label,prompt);
    immediate.setBounds(area.x+label,area.y+area.height-prompt,area.width-label,prompt);
};
owner.onKeyDown=(e:KeyEvent)=>{
    if (commands.key(e)) return true;
    const code=e.code;
    let action:Command|undefined;
    if (owner.activeControl===immediate && immediate.visible && (code===28 || code===96)) {
        if (!e.repeat && immediate.text.trim()) attempt(()=>{
            running()?.command("eval",immediate.text);
            immediate.select(0,Array.from(immediate.text).length);
        });
        return true;
    }
    if (running()?.paused && code===68 && !e.ctrl && !e.shift) {
        if (!e.repeat) execute("over");
        return true;
    }
    if (running()?.paused && code===34 && e.ctrl) {
        execute("immediate");
        return true;
    }
    if (code===66 && output.items.length) {
        if (e.ctrl) ask(output.selected.label,"ok");
        else output.step(e.shift?-1:1);
        return true;
    }
    if (code===88 && current?.tab?.form) action=current.tab.view==="code"?"design":"code";
    else if (e.ctrl && code===15) {
        attempt(()=>current?.cycle(e.shift?-1:1));
        return true;
    } else if (e.ctrl) {
        if (code===44 && e.shift) action="redo";
    }
    if (action) { if (!e.repeat) execute(action); return true; }
    return bar.shortcuts(e) || (current?.tab?.view==="code" && editor.shortcuts(e));
};
owner.onClosing=e=>{
    e.cancel=true;
    attempt(()=>{
        if (current && !current.close()) return;
        panels.save();
        e.cancel=false;
    });
};
owner.show();
function checkpoint() {
    if (!owner.visible) return;
    if (!prompting) {
        panels.save();
        try { current?.session.snapshot(); }
        catch (e) {status("Recovery: "+String(e));}
    }
    Application.timer(owner.peer,10000,checkpoint);
}
checkpoint();
status("Ready");
if (scriptArgs[1]) attempt(()=>load(scriptArgs[1],false));
else attempt(()=>nav.startup());
