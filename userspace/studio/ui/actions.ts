import type {Form,CommandPopup} from "./forms.js";
import {Canvas,SystemIcons as icons,type SystemIcon,type Graphics,type KeyEvent,
        type PointerEvent,type Rect} from "./graphics.js";
import {TextBox,type Button} from "./widgets.js";
import {Clipboard} from "./clipboard.js";

export interface Shortcut {
    code:number;
    label:string;
    ctrl?:boolean;
    shift?:boolean;
}
export interface ActionOptions {
    text:string;
    execute:()=>void;
    shortcut?:Shortcut;
    icon?:SystemIcon;
    enabled?:boolean;
    visible?:boolean;
    checked?:boolean;
    hint?:string;
    // Dynamic conditions are evaluated both when painting and invoking.
    available?:()=>boolean;
}

export interface ExecuteEvent {source:Action;form:Form;type:"execute"}

export class Action {
    onExecute?:(event:ExecuteEvent)=>void;
    private state:ActionOptions;
    private readonly views=new Set<()=>void>();
    private running=false;
    constructor(options:ActionOptions,private readonly owner?:Form) { this.state={...options}; }

    get text() {return this.state.text;}
    set text(value:string) {this.update({text:value});}
    get icon() {return this.state.icon;}
    set icon(value:SystemIcon|undefined) {this.update({icon:value});}
    get hint() {return this.state.hint??this.text;}
    set hint(value:string) {this.update({hint:value});}
    get shortcut() {return this.state.shortcut;}
    set shortcut(value:Shortcut|undefined) {this.update({shortcut:value});}
    get enabled() {return this.state.enabled!==false && (this.state.available?.()??true);}
    set enabled(value:boolean) {this.update({enabled:value});}
    get visible() {return this.state.visible!==false;}
    set visible(value:boolean) {this.update({visible:value});}
    get checked() {return !!this.state.checked;}
    set checked(value:boolean) {this.update({checked:value});}

    update(change:Partial<ActionOptions>):void {
        if (Object.keys(change).every(k=>this.state[k as keyof ActionOptions]===change[k as keyof ActionOptions]))
            return;
        Object.assign(this.state,change);
        for (const redraw of this.views) redraw();
    }

    subscribe(redraw:()=>void):()=>void {
        this.views.add(redraw);
        return ()=>{this.views.delete(redraw);};
    }

    execute():boolean {
        if (this.running || !this.visible || !this.enabled) return false;
        this.running=true;
        let suspended=false;
        try {
            const result:unknown=this.owner && this.onExecute?
                this.onExecute.call(this.owner,{source:this,form:this.owner,type:"execute"}):
                this.state.execute();
            if (result instanceof Promise) {
                suspended=true;
                result.finally(()=>{this.running=false;});
            }
        } finally {if (!suspended) this.running=false;}
        return true;
    }
}

export function bindAction(button:Button,action:Action) {
    const update=()=>{
        button.text=action.text;
        button.hint=action.hint;
        button.visible=action.visible;
        button.enabled=action.enabled;
        button.redraw();
    };
    action.subscribe(update);
    update();
    button.onClick=()=>{action.execute();};
}

// Route a shared command once, regardless of how many views are bound.
export function dispatchShortcut(actions:readonly Action[],e:KeyEvent):boolean {
    if (e.type!=="keyDown") return false;
    for (const a of actions) {
        const s=a.shortcut;
        if (a.visible && s && s.code===e.code && !!s.ctrl===!!e.ctrl && !!s.shift===!!e.shift) {
            if (!e.repeat) a.execute();
            return true;
        }
    }
    return false;
}

export function editingActions(form:Form,report:(error:unknown)=>void=e=>{throw e;}) {
    const target=()=>{
        const c=form.activeControl;
        return c instanceof TextBox && c.enabled && c.visible ? c : undefined;
    };
    function edit(text:string,code:number,label:string,icon:SystemIcon,
                  available:(c:TextBox)=>boolean,execute:(c:TextBox)=>void) {
        return new Action({text,icon,shortcut:{code,ctrl:true,label},
            available:()=>{const c=target(); return !!c && available(c);},
            execute:()=>{
                const c=target();
                if (!c) return;
                try {execute(c);} catch (e) {report(e);}
            }});
    }
    const selected=(c:TextBox)=>c.selectionStart!==c.selectionEnd;
    const copy=(c:TextBox)=>Clipboard.writeText(c.selectedText);
    return {
        cut:edit("Cut",45,"Ctrl+X",icons.cut,c=>!c.readOnly && selected(c),
                 c=>{copy(c);c.replaceSelection("");}),
        copy:edit("Copy",46,"Ctrl+C",icons.copy,selected,copy),
        paste:edit("Paste",47,"Ctrl+V",icons.paste,c=>!c.readOnly,
                   c=>{const text=Clipboard.readText();if (text) c.replaceSelection(text);}),
        selectAll:edit("Select All",30,"Ctrl+A",icons.generic,c=>!!c.text,
                       c=>c.select(0,Array.from(c.text).length)),
    };
}

const ink=0xf2f5f9,dim=0x8493a5,bar=0x263447,selected=0x22549b,edge=0x596980;
class ActionView extends Canvas {
    override tabStop=false;
    private detachActions:(()=>void)[]=[];
    constructor(id:number,x:number,y:number,width:number,height:number,
                protected readonly actions:readonly Action[],flags=0) {
        super(id,x,y,width,height,flags);
    }
    override attach(peer:Parameters<Canvas["attach"]>[0]):void {
        super.attach(peer);
        this.detachActions.forEach(f=>f());
        this.detachActions=peer?[...new Set(this.actions)].map(a=>a.subscribe(()=>this.refresh())):[];
    }
}

const row=24;
export class PopupMenu extends ActionView implements CommandPopup {
    private origin=[0,0];
    private area:Rect={x:0,y:0,width:0,height:0};
    private cursor=0;
    private first=0;
    private list:readonly Action[];
    private owner?:Form;
    constructor(id:number,items:readonly Action[]) {
        super(id,0,0,0,0,items);
        this.list=items;
    }
    private rows() {return this.list.filter(a=>a.visible);}

    open(form:Form,x:number,y:number,items=this.actions):void {
        form.showMenu(this);
        this.owner=form;
        this.origin=[x,y];
        this.list=items;
        this.cursor=Math.max(0,this.rows().findIndex(a=>a.enabled));
        this.first=0;
    }

    paintMenu(g:Graphics,width:number,height:number):void {
        const items=this.rows();
        const w=Math.min(232,width),h=Math.min(items.length*row+2,height);
        const x=Math.max(0,Math.min(this.origin[0],width-w));
        const y=Math.max(0,Math.min(this.origin[1],height-h));
        this.area={x,y,width:w,height:h};
        const count=Math.max(1,Math.floor((h-2)/row));
        this.cursor=Math.max(0,Math.min(items.length-1,this.cursor));
        this.first=Math.max(0,Math.min(this.first,this.cursor,items.length-count),
                            this.cursor-count+1);
        g.fillRect(x,y,w,h,edge);
        for (let i=this.first;i<Math.min(items.length,this.first+count);i++) {
            const a=items[i],v=g.viewport(x+1,y+1+(i-this.first)*row,Math.max(0,w-2),row);
            const enabled=a.enabled;
            v.fillRect(0,0,w,row,i===this.cursor?selected:bar);
            if (a.checked) v.text(5,17,"✓",enabled?ink:dim);
            else if (a.icon!==undefined) v.icon(6,5,a.icon,enabled);
            const shortcut=a.shortcut?.label??"";
            const labelX=Math.max(30,w-12-Math.ceil(v.measureText(shortcut,13)));
            v.clip(0,0,labelX-4,row).text(27,17,a.text,enabled?ink:dim,14);
            v.text(labelX,17,shortcut,enabled?0xc9dbed:dim,13);
        }
    }
    private step(delta:number) {
        const items=this.rows();
        for (let j=0;j<items.length;j++) {
            this.cursor=(this.cursor+delta+items.length)%items.length;
            if (items[this.cursor].enabled) break;
        }
        this.refresh();
    }
    protected closeMenu() {
        this.owner?.hideMenu();
        this.owner=undefined;
    }
    private choose(index:number) {
        const a=this.rows()[index];
        if (!a?.enabled) return;
        this.closeMenu();
        a.execute();
    }
    menuKey(e:KeyEvent):void {
        if (e.code===1 || e.code===15 || e.code===68) this.closeMenu();
        else if (e.code===103 || e.code===108) this.step(e.code===103?-1:1);
        else if (!e.repeat && [28,57,96].includes(e.code)) this.choose(this.cursor);
        else if (e.ctrl) {
            this.closeMenu();
            dispatchShortcut(this.actions,e);
        }
    }
    menuPointer(e:PointerEvent):boolean {
        const {x,y,width,height}=this.area;
        const hit=e.x>=x && e.x<x+width && e.y>=y && e.y<y+height;
        if (e.type==="pointerCancel") this.closeMenu();
        if (!hit) {
            if (e.type==="pointerDown") {
                this.closeMenu();
                return false;
            }
            return true;
        }
        const i=this.first+Math.floor((e.y-y-1)/row);
        if (e.type==="pointerMove" && this.cursor!==i && this.rows()[i]) {
            this.cursor=i;
            this.refresh();
        } else if (e.type==="pointerDown" && e.code===272) this.choose(i);
        else if (e.type==="wheel") this.step(e.code>0?-1:1);
        return true;
    }
}

export interface MenuGroup {text:string;items:readonly Action[]}
export class MenuBar extends PopupMenu {
    private group=0;
    private left:number[]=[];
    private form?:Form;
    constructor(id:number,x:number,y:number,width:number,height:number,
                readonly groups:readonly MenuGroup[]) {
        super(id,groups.flatMap(g=>g.items));
        this.setBounds(x,y,width,height);
        this.accessibleName="Menu";
        this.onPaint=({graphics:g,width:w,height:h})=>{
            g.fillRect(0,0,w,h,bar);
            let x=4;
            this.left=this.groups.map(m=>{
                const start=x;
                g.text(x+8,17,m.text,ink,14);
                x+=Math.ceil(g.measureText(m.text,14))+18;
                return start;
            });
            this.left.push(x);
        };
        this.onPointerDown=e=>{
            const i=this.groups.findIndex((_,i)=>e.x>=this.left[i] && e.x<this.left[i+1]);
            if (e.code===272 && i>=0) this.activate(e.form,i);
        };
    }
    activate(form:Form,i=0) {
        const item=this.groups[i];
        if (!item) return;
        this.form=form;
        this.group=i;
        const {x,y,height}=this.bounds;
        this.open(form,x+(this.left[i]??0),y+height,item.items);
    }
    override menuKey(e:KeyEvent) {
        if ((e.code===105 || e.code===106) && this.form) {
            const n=this.groups.length;
            this.activate(this.form,(this.group+n+(e.code===105?-1:1))%n);
        } else super.menuKey(e);
    }
    shortcuts(form:Form,e:KeyEvent):boolean {
        if (e.code===68 && !e.ctrl && !e.shift) {
            if (!e.repeat) this.activate(form);
            return true;
        }
        return dispatchShortcut(this.actions,e);
    }
}

export class ToolBar extends ActionView {
    private hits:{left:number;right:number;action:Action}[]=[];
    private pressed?:Action;
    private hit(x:number) {return this.hits.find(b=>x>=b.left && x<b.right)?.action;}
    override hintAt(x:number) {
        const a=this.hit(x);
        return a?a.hint+(a.shortcut?" ("+a.shortcut.label+")":""):"";
    }
    constructor(id:number,x:number,y:number,width:number,height:number,
                items:readonly Action[],flags=0) {
        super(id,x,y,width,height,items,flags);
        this.accessibleName="Toolbar";
        this.onPaint=({graphics:g,width:w,height:h})=>{
            g.fillRect(0,0,w,h,0x1e2a3b);
            this.hits=[];
            let x=4;
            for (const action of items) {
                if (!action.visible) continue;
                const size=action.icon!==undefined?30:Math.ceil(g.measureText(action.text,14))+16;
                const v=g.viewport(x,2,size-2,Math.max(0,h-4));
                if (action.checked || action===this.pressed)
                    v.fillRect(0,0,size-2,h,selected);
                if (action.icon!==undefined) v.icon(7,Math.floor((h-18)/2),action.icon,action.enabled);
                else v.text(7,18,action.text,action.enabled?ink:dim,14);
                this.hits.push({left:x,right:x+size,action});
                x+=size;
            }
        };
        this.onPointerDown=e=>{
            const action=this.hit(e.x);
            if (e.code===272 && action?.enabled) {
                this.pressed=action;
                this.invalidate();
            }
        };
        this.onPointerCancel=()=>{this.pressed=undefined;this.invalidate();};
        this.onPointerUp=e=>{
            const action=this.pressed;
            this.pressed=undefined;
            this.invalidate();
            if (action && e.inside!==false && e.code===272 && this.hit(e.x)===action) action.execute();
        };
    }
}

export class StatusBar extends Canvas {
    get text() {return this.value;}
    set text(text:string) {
        if (text!==this.value) {this.value=text;this.refresh();}
    }
    override tabStop=false;
    constructor(id:number,x:number,y:number,width:number,height:number,private value="",flags=0) {
        super(id,x,y,width,height,flags);
        this.accessibleName="Status";
        this.onPaint=({graphics:g,width:w,height:h})=>{
            g.fillRect(0,0,w,h,bar);
            g.text(8,16,this.text,ink,13);
        };
    }
}
