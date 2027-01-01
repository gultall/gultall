import {Appearance} from "./palette.js";
import type {Timer} from "./extras.js";
import {windowSettings, type Geometry} from "./services.js";
import {Canvas,Graphics,type CanvasEvent,type KeyEvent,type PointerEvent,type Rect} from "./graphics.js";
import {controlsIn,arrangeControls,Panel} from "./layout.js";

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
    open(title:string,width:number,height:number,owner:number,controls:Canvas[],callback:Listener,tool?:boolean,noMenu?:boolean):number;
    message(title:string,icon:number,buttons:number,owner:number,lines:string[],callback:Listener,choice:number):number;
    openFile(handle:number,title:string,initial:string):string|undefined;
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

// Command menus take temporary keyboard and pointer priority without moving
// focus away from the document that owns clipboard and editing commands.
export interface CommandPopup extends Canvas {
    paintMenu(g:Graphics,width:number,height:number):void;
    menuKey(key:KeyEvent):void;
    menuPointer(event:PointerEvent):boolean;
}

class FormAppearance extends Appearance {
    constructor(private readonly redraw:()=>void) {super();}
    protected override appearanceChanged() {this.redraw();}
}

export class Form {
    // Project fields can use names such as background, bold and fontSize.
    readonly appearance:Appearance=new FormAppearance(()=>{
        if (this.handle && !painting) NativeWindow.invalidate(this.handle);
    });
    // Set before show() when the application supplies its own menu.
    nativeMenu=true;
    private menuHeight=24;
    // Geometry only. Runs before input hit testing and painting.
    onLayout?:(width:number,height:number)=>void;
    geometryKey?:string;
    initialBounds?:Geometry;
    onKeyDown?:(event:KeyEvent)=>boolean;
    private group?:{handle:number; tool:boolean};
    private savedPlacement?:ReturnType<typeof windowSettings>;
    private handle = 0;
    private receiver = 0;
    private parent?:Form;
    private child?:Form;
    private result = "cancel";
    private resolve?:(result:string)=>void;
    private closing = false;
    private opened = false;
    readonly #timers = new Set<Timer>();

    static registerTimer(owner:Form,timer:Timer):void {
        if (owner.opened) throw new Error("register timers before showing the form");
        owner.#timers.add(timer);
    }
    private bound = new Map<number,Canvas>();
    private pending = new Map<Canvas,Set<string>>();
    onClosing?:(event:ClosingEvent)=>void;

    constructor(public title:string, public width=400, public height=300,
                public controls:Canvas[]=[]) {}

    get peer():number {
        if (!this.handle) throw new ReferenceError("form is not open");
        return this.receiver;
    }

    openFile(title:string, initial:string):string|undefined {
        if (!this.handle || this.child || painting) throw new Error("form cannot open a dialog");
        Application.updateDisplay();
        return NativeWindow.openFile(this.handle,title,initial);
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
        // Layout and focus changes can also request invalidation. The
        // current paint covers them and native windows are borrowed until it returns.
        const previous=painting;
        painting = previous || event.type === "paint";
        try {
            this.route(event);
        } finally {
            painting = previous;
        }
    };

    private measured=new Map<Canvas,[number,number]>();
    private clientWidth=0;
    private clientHeight=0;
    private eligible=new Set<Canvas>();
    private focused?:Canvas;
    private capture?:Canvas;

    private menu?:CommandPopup;
    private tip?:{text:string;x:number;y:number};
    private hovered?:Canvas;
    private hover?:{text:string;x:number;y:number};
    private hoverPending=false;

    showMenu(menu:CommandPopup):void {
        interactive();
        if (this.child || !this.handle || this.bound.get(menu.id)!==menu)
            throw Error("menu must belong to the active form");
        this.focused?.dismissPopup();
        this.menu=menu;
        this.hover=undefined;
        this.tip=undefined;
        NativeWindow.invalidate(this.handle);
    }

    hideMenu():void {
        if (!this.menu) return;
        this.menu=undefined;
        NativeWindow.invalidate(this.handle);
    }

    private hint(text:string,x:number,y:number):void {
        if ((this.hover?.text??"")===text) return;
        this.hover=text?{text,x,y}:undefined;
        if (this.tip) {
            this.tip=undefined;
            NativeWindow.invalidate(this.handle);
        }
        if (!text || this.hoverPending) return;
        // One pending timer per form even during rapid pointer travel.
        this.hoverPending=true;
        host.timer(this.receiver,500,()=>{
            this.hoverPending=false;
            if (!this.hover || !this.handle || this.menu || this.child) return;
            this.tip=this.hover;
            NativeWindow.invalidate(this.handle);
        });
    }

    get activeControl():Canvas|undefined { return this.focused; }

    private select(c?:Canvas):void {
        if (this.focused===c) return;
        this.focused?.dismissPopup();
        this.focused=c;
        NativeWindow.invalidate(this.handle);
    }

    private route(event:CanvasEvent):void {
        const g=event.type==="paint"?new Graphics(event.draw,0,0,event.width,event.height):undefined;
        if (g) {
            this.clientWidth=event.width;
            this.clientHeight=event.height;
            this.measured.clear();
        }
        // Input can arrive before an invalidated frame is painted. Reevaluate
        // the tree and clips with the last native measurements in that gap.
        this.onLayout?.(this.clientWidth,this.clientHeight);
        const placements=arrangeControls(this.controls,this.width,this.height-this.menuHeight,
            this.clientWidth,this.clientHeight,c=>{
                if (g) this.measured.set(c,c.preferredSize((s,n)=>g.styled(c).measureText(s,n)));
                return this.measured.get(c)??[c.width,c.height];
            },this.appearance);
        const eligible=this.eligible=new Set(placements.filter(p=>p.enabled && p.clip.width && p.clip.height)
                                         .map(p=>p.control));
        const stops:Canvas[]=[];
        const order=(controls:Canvas[])=>{
            for (const c of [...controls].sort((a,b)=>a.tabIndex-b.tabIndex)) {
                if (eligible.has(c) && c.tabStop) stops.push(c);
                if (c instanceof Panel) order(c.children);
            }
        };
        order(this.controls);
        if (!this.focused || !eligible.has(this.focused)) {
            this.focused?.dismissPopup();
            this.focused=stops[0];
        }
        if (this.capture && !eligible.has(this.capture)) {
            const c=this.capture;
            this.capture=undefined;
            c.dispatch({type:"pointerCancel",width:c.bounds.width,height:c.bounds.height,
                        x:0,y:0,code:0,ctrl:false,shift:false,focused:false});
            if (!this.handle || event.type==="pointerUp" || event.type==="pointerCancel") return;
        }
        if (event.type==="paint" && g) {
            const {height,draw}=event;
            if (this.appearance.fill!==undefined) g.fillRect(0,0,event.width,height,this.appearance.fill);
            for (const {control:c,bounds:b,clip,enabled} of placements) {
                if (!clip.width || !clip.height) continue;
                // Keep drawing local, even for controls clipped on the leading edge.
                c.dispatch({type:"paint",enabled,width:b.width,height:b.height,focused:this.focused===c,
                    draw:(op,color,x,y,w,h,cx,cy,cw,ch,data)=>{
                        const l=Math.max(b.x+cx,clip.x),t=Math.max(b.y+cy,clip.y);
                        return draw(op,color,b.x+x,b.y+y,op===1?w+b.x:w,op===1?h+b.y:h,
                            l,t,Math.max(0,Math.min(b.x+cx+cw,clip.x+clip.width)-l),
                            Math.max(0,Math.min(b.y+cy+ch,clip.y+clip.height)-t),data);
                    }});
            }
            const popup=this.focused?.popup(height);
            if (popup) this.focused!.paintPopup(g.styled(this.focused!),popup);
            if (this.menu) this.menu.paintMenu(g,event.width,height);
            else if (this.tip && !popup) {
                const {x,y,text}=this.tip;
                const w=Math.min(event.width,Math.ceil(g.measureText(text,14))+16);
                const view=g.viewport(Math.max(0,Math.min(x,event.width-w)),
                    Math.max(0,Math.min(y+18,height-24)),w,24);
                view.fillRect(0,0,w,24,0xffedba);
                view.text(8,17,text,0x1a2636,14);
            }
            return;
        }
        if (event.type==="keyDown" || event.type==="keyUp") {
            this.hint("",0,0);
            if (this.menu) {
                if (event.type==="keyDown") this.menu.menuKey(event);
                return;
            }
            if (event.type==="keyDown" && event.shift && event.code===68 && this.focused?.contextMenu) {
                const {x,y,height}=this.focused.bounds;
                this.focused.contextMenu.open(this,x,y+height);
                return;
            }
            if (event.type==="keyDown" && this.onKeyDown?.(event)) return;
            if (event.code===15 && !event.ctrl) {
                if (event.type==="keyDown" && stops.length) {
                    const n=stops.length,i=this.focused?stops.indexOf(this.focused):-1;
                    this.select(stops[(i+n+(event.shift?-1:1))%n]);
                }
                return;
            }
            if (this.focused) this.focused.dispatch({...event,width:this.focused.bounds.width,
                                                       height:this.focused.bounds.height,focused:true});
            return;
        }
        if (!("x" in event)) return;
        if (event.type!=="pointerMove") this.hint("",0,0);
        if (this.menu) {
            if (event.type==="pointerUp" || event.type==="pointerCancel") this.capture=undefined;
            if (this.menu.menuPointer(event)) return;
        }
        const hit=(r:Rect)=>event.x>=r.x && event.x<r.x+r.width &&
                           event.y>=r.y && event.y<r.y+r.height;
        if ((event.type==="pointerDown" || event.type==="wheel") && this.focused) {
            const popup=this.focused.popup(event.height);
            if (popup && hit(popup)) {
                if (event.type==="wheel")
                    this.focused.dispatch({...event,x:event.x-popup.x,y:event.y-popup.y,
                                           width:popup.width,height:popup.height,focused:true});
                else this.focused.choosePopup(event.y-popup.y);
                return;
            }
            if (event.type==="pointerDown" && popup && !hit(this.focused.bounds)) this.focused.dismissPopup();
        }
        const placement=this.capture?placements.find(p=>p.control===this.capture):
            placements.reverse().find(p=>p.enabled && hit(p.clip));
        if (event.type==="pointerUp" || event.type==="pointerCancel") this.capture=undefined;
        if (event.type==="pointerMove" && !this.capture) {
            const c=placement?.control;
            if (c!==this.hovered) {
                const old=this.hovered;
                if (old) old.hovered=false;
                this.hovered=c;
                if (c) c.hovered=true;
                if (old?.styled || c?.styled) NativeWindow.invalidate(this.handle);
            }
            this.hint(c?.hintAt(event.x-c.bounds.x,event.y-c.bounds.y)??"",event.x,event.y);
        }
        if (!placement) return;
        const target=placement.control;
        if (event.type==="pointerDown") {
            this.capture=target;
            if (target.tabStop) this.select(target);
            if (event.code===273 && target.contextMenu) {
                this.capture=undefined;
                target.contextMenu.open(this,event.x,event.y);
                return;
            }
        }
        const b=target.bounds;
        target.dispatch({...event,x:event.x-b.x,y:event.y-b.y,width:b.width,height:b.height,
                         inside:hit(placement.clip),focused:target===this.focused});
    }

    protected create(owner:number):number {
        this.menuHeight=this.nativeMenu?24:0;
        const surface=new Canvas(1,0,0,this.width,this.height-this.menuHeight,1|2|16);
        if (!this.nativeMenu)
            return NativeWindow.open(this.title,this.width,this.height,this.group?.handle??owner,
                                     [surface],this.receive,this.group?.tool,true);
        if (this.group)
            return NativeWindow.open(this.title,this.width,this.height,this.group.handle,
                                     [surface],this.receive,this.group.tool);
        return NativeWindow.open(this.title,this.width,this.height,owner,
                                 [surface],this.receive);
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
            for (const control of controlsIn(this.controls,this.appearance)) {
                const id = control.id;
                if (this.bound.has(id)) throw new Error("duplicate control ID");
                control.attach({
                    form:this,
                    eligible:()=>this.eligible.has(control),
                    focus:()=>{
                        NativeWindow.focus(this.handle,1);
                        this.select(control);
                    },
                    capturePointer:enabled=>{
                        NativeWindow.capturePointer(this.handle,1,enabled);
                        this.capture=enabled?control:undefined;
                    },
                    invalidate:()=>{
                        if (!painting) NativeWindow.invalidate(this.handle);
                    },
                });
                this.bound.set(id,control);
            }
            if (!parent && this.geometryKey !== undefined)
                this.savedPlacement = windowSettings(this.geometryKey);
            this.handle = this.create(parent?.handle ?? 0);
            const bounds=this.savedPlacement?.bounds ?? this.initialBounds;
            if (!parent && bounds) NativeWindow.placement(this.handle,...bounds);
            // Timers need a live peer, including for modal and grouped forms.
            // Start before linking into the window tree so failure rolls back.
            for (const timer of this.#timers) if (timer.enabled) timer.start(this);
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

    // Grouping shares desktop activation without modal routing or ownership.
    showGrouped(document:Form,tool=false):void {
        interactive();
        if (!document.visible || document===this) throw new Error("expected live document");
        Application.updateDisplay();
        this.group={handle:document.handle,tool};
        this.open();
    }

    placement():Geometry {
        interactive();
        return NativeWindow.placement(this.handle);
    }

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
        for (const timer of this.#timers) timer.dispose();
        this.#timers.clear();
        this.menu=this.tip=undefined;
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
                form.savedPlacement?.save(NativeWindow.placement(form.handle));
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
