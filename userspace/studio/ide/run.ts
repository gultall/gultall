import {Application} from "./ui.js";
import type {Workspace} from "./contract.js";

declare const StudioRun:{
    start(path:string,debug:boolean):number;
    console():string|null;
    poll():string|number|null;
    send(line:string):void;
    stop():void;
};
const host = (globalThis as unknown as {Application:{
    request(peer:number,root:string,done:(error:number,output:string)=>void):number;
}}).Application;

export interface Location {path:string; line:number; offset:number; length:number}
type Point=Pick<Location,"path"|"line">;
type Event=Location & {event:string; reason:string; message?:string; stop:number; text:string; value:string};
const points=new Map<string,Point>();
const key=(p:Point)=>p.path+":"+p.line;
let building:Workspace|undefined;
let cancelled=false;
let session:Run|undefined;

export function buildingProject() {return !!building && !cancelled;}
export function running() {return session;}
export function stop(reset=false) {
    if (building) {
        cancelled=true;
        building.status("Launch cancelled");
    }
    if (reset) points.clear();
    session?.finish("Stopped");
}
export function marked(path:string,line:number) {
    return points.has(key({path,line}));
}
export function toggle(ws:Workspace,path:string,line:number,snapshot=false) {
    const point={path,line},id=key(point),clear=points.has(id);
    if (!snapshot && session?.debug && session.snapshot.get(path)!==ws.files.get(path))
        throw Error("Source changed. Set breakpoints after Stop or undo the edits.");
    if (session?.debug) {
        if (!session.ready) throw Error("Waiting for debugger startup");
        session.breakpoint(point,clear);
    }
    if (clear) points.delete(id);
    else points.set(id,point);
    ws.status((clear?"Cleared ":"Breakpoint ")+path+":"+(line+1));
}

class Run {
    paused?:Event;
    ready=false;
    private initial:Point[]=[];
    private entry=0;
    private evaluating=false;
    private pauseRequested=false;
    private outstanding=0;
    constructor(readonly ws:Workspace, readonly debug:boolean, readonly snapshot:Map<string,string>,
                private lines:Map<string,number[]>) {}
    finish(text:string) {
        if (this!==session) return;
        session=undefined;
        StudioRun.stop();
        this.ws.status(text);
    }
    private send(op:string,data:object={}) {
        StudioRun.send(JSON.stringify({op,...data}));
    }
    breakpoint(p:Point,clear=false) {
        if (!clear && !this.lines.get(p.path)?.includes(p.line))
            throw Error("Unmapped breakpoint "+p.path+":"+(p.line+1));
        // A form can idle indefinitely between probes. Keep all accepted
        // edits, Pause and a resume within one eight-command probe drain.
        if (this.outstanding>=6) throw Error("Breakpoint queue full. Wait for the next statement.");
        this.send(clear?"clear":"break",p);
        this.outstanding++;
    }
    // Wait for each acknowledgement so a large set cannot fill the
    // debugger's bounded queue before the first continue.
    private next() {
        const point=this.initial.shift();
        if (point) this.breakpoint(point);
        else {
            this.send("continue",{stop:this.entry});
            this.ready=true;
        }
    }
    command(op:string,expression?:string) {
        if (!this.debug || !this.ready || this.evaluating) throw Error("Debugger busy");
        const {ws,paused}=this;
        if (op==="pause") {
            if (!paused && !this.pauseRequested) {
                this.send(op);
                this.pauseRequested=true;
            }
            ws.status("Pause requested");
            return;
        }
        if (!paused) throw Error("Pause at a statement first");
        try {ws.authorize();}
        catch (e) {this.finish("Stopped");throw e;}
        this.send(op,{stop:paused.stop,expression});
        if (op==="eval") {
            this.evaluating=true;
            ws.status("> "+expression);
        } else {
            this.paused=undefined;
            ws.status("Running "+ws.projectName);
        }
    }
    private receive(e:Event) {
        const ws=this.ws;
        switch (e.event) {
        case "stopped":
            if (e.reason==="entry") {
                this.entry=e.stop;
                for (const p of points.values()) {
                    if (this.lines.get(p.path)?.includes(p.line)) this.initial.push(p);
                    else ws.trace?.("Unmapped breakpoint "+p.path+":"+(p.line+1));
                }
                this.next();
                return;
            }
            this.pauseRequested=false;
            this.paused=e;
            if (this.snapshot.has(e.path) && ws.files.get(e.path)===this.snapshot.get(e.path))
                ws.edit(e.path,e.offset);
            else if (ws.files.has(e.path)) ws.edit(e.path);
            ws.trace?.(e.reason+(e.path?" • "+e.path+":"+(e.line+1):"")+(e.message?" • "+e.message:""));
            return;
        case "break": case "clear": case "unmapped":
            if (this.outstanding) this.outstanding--;
            if (e.event==="unmapped") ws.trace?.("Unmapped breakpoint "+e.path+":"+(e.line+1));
            if (!this.ready) this.next();
            return;
        case "result": case "error":
            this.evaluating=false;
            ws.trace?.(e.event==="result"?"= "+e.value:"Error: "+e.message);
            return;
        case "output": ws.trace?.(e.text);return;
        case "truncated": ws.trace?.("Output truncated");return;
        }
    }
    poll() {
        if (this!==session) return;
        try {
            const text=StudioRun.console();
            if (text) this.ws.trace?.(text);
            const reply=StudioRun.poll();
            if (typeof reply==="number") return this.finish(this.ws.projectName+" exited with status "+reply);
            if (reply) {
                for (const line of reply.split("\n")) if (line) this.receive(JSON.parse(line));
            }
            Application.timer(this.ws.owner.peer,60,()=>this.poll());
        } catch (e) {this.finish(String(e));}
    }
}

export function run(ws:Workspace,debug=true):void {
    if (session) {
        if (session.paused && debug) session.command("continue");
        else ws.status("Stop the current application first");
        return;
    }
    if (building) {
        ws.status("Build in progress");
        return;
    }
    function failed(reason:string):void {
        // QuickJS prints the string thrown by rad as a quoted literal.
        // Keep plain native errors and truncated diagnostics readable too.
        if (reason.startsWith('"')) {
            try { reason=JSON.parse(reason); }
            catch { /* Keep the original diagnostic. */ }
        }
        if (reason.startsWith("{")) {
            try {
                const {items}=JSON.parse(reason);
                if (Array.isArray(items) && items.length) return ws.report(items);
            } catch { /* Plain build errors remain readable. */ }
        }
        ws.showError(reason.split("\n")[0] || "Build failed");
    }
    try {
        ws.authorize();
        ws.save();
        ws.authorize();
        ws.report([]);
        const {revision,root,owner}=ws;
        const {name}=JSON.parse(ws.files.get("project.json")!);
        const path=root+"/build/"+name;
        building=ws;
        cancelled=false;
        ws.status("Building "+name+"...");
        host.request(owner.peer,(debug?"\x1c":"")+root,(error,output)=>{
            building=undefined;
            if (cancelled) return;
            if (ws.revision!==revision || ws.root!==root) {
                ws.status("Project changed during build. Run again.");
                return;
            }
            if (error) return failed("Build failed ("+error+")");
            if (!output.startsWith("+")) return failed(output.slice(1));
            try {
                const data=JSON.parse(output.slice(1));
                const snapshot=new Map<string,string>(data.snapshot);
                if (snapshot.size!==ws.files.size || [...ws.files].some(([k,v])=>snapshot.get(k)!==v))
                    throw Error("Build inputs changed. Reopen the project.");
                ws.authorize();
                const next=new Run(ws,debug,snapshot,new Map(data.lines));
                StudioRun.start(path,debug);
                session=next;
                ws.status("Running "+name);
                next.poll();
            } catch (e) {
                session?.finish("Launch failed");
                failed(String(e));
            }
        });
    } catch (e) {
        building=undefined;
        failed(String(e));
    }
}
