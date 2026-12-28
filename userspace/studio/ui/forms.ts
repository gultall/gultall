import {windowSettings, type Geometry} from "./services.js";
import type {Canvas, CanvasEvent} from "./graphics.js";

interface Host {
    peer(receiver:object):number;
    dispose(id:number):boolean;
    timer(id:number, delay:number, callback:()=>void):number;
    exit(status:number):void;
    processEvents():boolean;
    _wait():boolean;
}
type WindowEvent = CanvasEvent | {type:"close"; choice:number};
// A null event means the native pump has already retired this window.
type Listener = (id:number, event:WindowEvent|null)=>void;
declare const NativeWindow:{
    open(title:string,width:number,height:number,owner:number,controls:Canvas[],callback:Listener):number;
    message(title:string,icon:number,buttons:number,owner:number,lines:string[],callback:Listener,choice:number):number;
    placement(handle:number):Geometry;
    placement(handle:number,...bounds:Geometry):void;
    close(handle:number):void;
    invalidate(handle:number):void;
    focus(handle:number,id:number):void;
    capturePointer(handle:number,id:number,enabled:boolean):void;
    updateDisplay():void;
};
const host = (globalThis as unknown as {Application:Host}).Application;
const terminate = host.exit;
const process = host.processEvents;
const shutdown = Symbol();
const live = new Set<Form>();
let exiting = false;
let painting = false;

function interactive():void {
    if (painting) throw new Error("cannot pump or change windows during paint");
}

export interface ClosingEvent {
    type:"closing";
    form:Form;
    source:Form;
    cancel:boolean;
}

export class Application {
    run(initial:Form):void { initial.show(); }

    static timer = host.timer;

    static updateDisplay():void {
        interactive();
        NativeWindow.updateDisplay();
    }

    static processEvents():void {
        interactive();
        process();
    }

    static exit(status=0):boolean {
        interactive();
        if (!Number.isInteger(status) || status < 0 || status > 255)
            throw new RangeError("expected exit status 0..255");
        if (exiting || !Form[shutdown]()) return false;
        exiting = true;
        terminate(status);
        return true;
    }
}

// Keep callers of the pre-existing application host on the same exit path.
Object.assign(host, {exit:Application.exit, processEvents:Application.processEvents,
                     updateDisplay:Application.updateDisplay});

const choices = ["ok","cancel","yes","no","discard","save","custom"] as const;
type Choice = typeof choices[number];
export interface MessageOptions {
    title?:string;
    icon?:"information"|"warning"|"error"|"question";
    buttons?:"ok"|"okCancel"|"yesNo"|"discardCancel"|"saveDiscardCancel"|"customCancel";
    customCaption?:string;
    defaultChoice?:Choice;
}

export class Form {
    geometryKey?:string;
    private placement?:ReturnType<typeof windowSettings>;
    private handle = 0;
    private receiver = 0;
    private parent?:Form;
    private child?:Form;
    private result = "cancel";
    private resolve?:(result:string)=>void;
    private closing = false;
    private opened = false;
    private bound = new Map<number,Canvas>();
    private pending = new Map<Canvas,Set<string>>();
    onClosing?:(event:ClosingEvent)=>void;

    constructor(public title:string, public width=400, public height=300,
                public controls:Canvas[]=[]) {}

    get peer():number {
        if (!this.handle) throw new ReferenceError("form is not open");
        return this.receiver;
    }

    get visible():boolean { return this.handle !== 0; }

    dispatch(source:Canvas, event:{type:string}, handler?:Function):void|Promise<void> {
        if (!handler || !this.handle || this.bound.get(source.id) !== source) return;
        const type = event.type;
        if (this.child && type !== "paint" && type !== "pointerCancel") return;
        let busy = this.pending.get(source);
        if (!busy) this.pending.set(source, busy = new Set());
        if (busy.has(type)) return;
        busy.add(type);
        let asynchronous = false;
        try {
            const result = handler.call(this, Object.assign(event, {form:this, source}));
            if (result && typeof result.then === "function") {
                asynchronous = true;
                return Promise.resolve(result).then(()=>{}).finally(()=>busy.delete(type));
            }
        } finally {
            if (!asynchronous) busy.delete(type);
        }
    }

    private readonly receive:Listener = (id,event)=>{
        if (!this.handle) return;
        if (event === null) {
            this.abort(true);
            return;
        }
        if (event.type === "close") {
            if (!this.child) this.close(choices[event.choice]);
            return;
        }
        if (this.child && event.type !== "paint" && event.type !== "pointerCancel") return;
        painting = event.type === "paint";
        try {
            this.bound.get(id)?.dispatch(event);
        } finally {
            painting = false;
        }
    };

    protected create(owner:number):number {
        return NativeWindow.open(this.title,this.width,this.height,owner,
                                 [...this.bound.values()],this.receive);
    }

    protected get listener():Listener { return this.receive; }

    private open(parent?:Form):void {
        interactive();
        if (this.opened || exiting) throw new Error("form already used or application exiting");
        if (parent) {
            // The desktop requires a published owner before granting an owned connection.
            Application.updateDisplay();
            if (!parent.visible || parent.child) throw new Error("ineligible owner");
        }
        this.opened = true;
        this.receiver = host.peer(this);
        try {
            for (const control of this.controls) {
                const id = control.id;
                if (this.bound.has(id)) throw new Error("duplicate control ID");
                control.attach({
                    form:this,
                    focus:()=>NativeWindow.focus(this.handle,id),
                    capturePointer:enabled=>NativeWindow.capturePointer(this.handle,id,enabled),
                    invalidate:()=>NativeWindow.invalidate(this.handle),
                });
                this.bound.set(id,control);
            }
            if (!parent && this.geometryKey !== undefined)
                this.placement = windowSettings(this.geometryKey);
            this.handle = this.create(parent?.handle ?? 0);
            if (this.placement?.bounds)
                NativeWindow.placement(this.handle,...this.placement.bounds);
            this.parent = parent;
            if (parent) parent.child = this;
            live.add(this);
        } catch (error) {
            if (this.handle) NativeWindow.close(this.handle);
            this.handle = 0;
            this.detach();
            throw error;
        }
    }

    show():void { this.open(); }

    showModal(owner:Form):string {
        this.open(owner);
        try {
            while (this.handle && host._wait()) {}
            return this.result;
        } finally {
            if (this.handle) this.abort(false);
        }
    }

    async showModalAsync(owner:Form):Promise<string> {
        this.open(owner);
        return new Promise(resolve=>{this.resolve = resolve;});
    }

    private detach():void {
        host.dispose(this.receiver);
        for (const control of this.bound.values()) control.attach(null);
        this.bound.clear();
    }

    private finish(result:string, retired=false):void {
        if (!retired) NativeWindow.close(this.handle);
        this.handle = 0;
        live.delete(this);
        if (this.parent) this.parent.child = undefined;
        this.parent = undefined;
        this.detach();
        this.result = result;
        this.resolve?.(result);
        this.resolve = undefined;
    }

    // A failed pump cannot be vetoed. Unwind owned dialogs first, even
    // when an onClosing handler is itself running a nested turn.
    private abort(retired:boolean):void {
        this.child?.abort(false);
        this.finish("cancel",retired);
        if (!live.size) Application.exit();
    }

    private static closeGroup(group:Form[], result:string, shutdown:boolean):boolean {
        interactive();
        if (group.some(f=>f.closing)) return false;
        for (const form of group) form.closing = true;
        try {
            // A closing handler may ask a synchronous modal question. Recheck
            // the tree before committing any part of the close transaction.
            for (const form of group) {
                // An earlier handler may have pumped and retired this form.
                if (!form.handle) return false;
                const event:ClosingEvent = {type:"closing",form,source:form,cancel:false};
                const answer:unknown = form.onClosing?.(event);
                if (answer instanceof Promise) throw new TypeError("closing must be synchronous");
                if (event.cancel) return false;
            }
            if (shutdown && group.length !== live.size) return false;
            if (group.some(f=>!f.handle || (f.child && !group.includes(f.child)))) return false;
            for (const form of group)
                form.placement?.save(NativeWindow.placement(form.handle));
            const root = group[0];
            for (const form of group.reverse())
                form.finish(form === root ? result : "cancel");
            if (!shutdown && !live.size) Application.exit();
            return true;
        } finally {
            for (const form of group) form.closing = false;
        }
    }

    close(result="cancel"):boolean {
        if (!this.handle) return false;
        if (typeof result !== "string") throw new TypeError("expected a string result");
        const group:Form[] = [];
        for (let f:Form|undefined=this; f; f=f.child) group.push(f);
        return Form.closeGroup(group,result,false);
    }

    static [shutdown]():boolean { return this.closeGroup([...live],"cancel",true); }
}

class StockMessage extends Form {
    constructor(private text:string, private options:MessageOptions) {
        super(options.title ?? "Message");
    }
    protected override create(owner:number):number {
        const o = this.options;
        const icon = ["information","warning","error","question"].indexOf(o.icon ?? "information");
        const buttons = ["ok","okCancel","yesNo","discardCancel","saveDiscardCancel","","customCancel"]
            .indexOf(o.buttons ?? "ok");
        const lines = this.text.split("\n");
        if (buttons === 6) lines.unshift(o.customCaption ?? "");
        const choice = choices.indexOf(o.defaultChoice ?? (buttons === 0 ? "ok" :
            buttons === 2 ? "no" : "cancel"));
        return NativeWindow.message(this.title,icon,buttons,owner,lines,this.listener,choice);
    }
}

export class MessageBox {
    static show(owner:Form, text:string, options:MessageOptions={}):Choice {
        return new StockMessage(text,options).showModal(owner) as Choice;
    }
    static showAsync(owner:Form, text:string, options:MessageOptions={}):Promise<Choice> {
        return new StockMessage(text,options).showModalAsync(owner) as Promise<Choice>;
    }
}
