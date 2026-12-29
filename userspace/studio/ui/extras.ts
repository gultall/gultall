import {Canvas,type Bound,type KeyEvent,type PointerEvent} from "./graphics.js";
import {Form} from "./forms.js";
import {ComboBox,ListBox,type DrawRow} from "./widgets.js";

const ink=0xf2f5f9,edge=0x596980,focus=0x70baff,well=0x202936,accent=0x22549b;
type Change=(event:Bound<{type:"change"}>)=>void;
const center=(height:number,size:number)=>Math.floor(height/2+size/3);
const clamp=(n:number,min:number,max:number)=>Math.max(min,Math.min(n,max));

export interface Bitmap { width:number; height:number; pixels:ArrayBuffer }

declare const Package:{resource(path:string):Uint8Array};
declare const NativeWindow:{decodeImage(bytes:ArrayBuffer):Bitmap};
export function decodeImage(bytes:Uint8Array):Bitmap {
    const data=bytes.byteOffset===0 && bytes.byteLength===bytes.buffer.byteLength &&
        bytes.buffer instanceof ArrayBuffer?bytes.buffer:bytes.slice().buffer;
    return NativeWindow.decodeImage(data);
}

// Take a copy at ingress: the caller may mutate or transfer their buffer
// between assignment and the next paint.
function snapshot({width,height,pixels}:Bitmap):Bitmap {
    if (![width,height].every(n=>Number.isInteger(n) && n>0 && n<=4096) ||
        !(pixels instanceof ArrayBuffer) || pixels.byteLength!==4*width*height)
        throw new RangeError("expected a complete RGBA bitmap");
    return {width,height,pixels:pixels.slice(0)};
}

export class ImageList {
    private readonly images:Bitmap[]=[];
    get count():number { return this.images.length; }
    add(value:Bitmap):number { return this.images.push(snapshot(value))-1; }
    get(index:number):Bitmap {
        if (!this.images[index]) throw new RangeError("invalid image index");
        return snapshot(this.images[index]);
    }
    draw(row:DrawRow,index:number):number {
        const item=this.images[index];
        if (!item) return 0;
        row.graphics.image(0,Math.floor((row.height-item.height)/2),
                           item.width,item.height,item.pixels);
        return item.width+4;
    }
    clear():void { this.images.length=0; }
}

export class Image extends Canvas {
    override tabStop=false;
    private bitmap?:Bitmap;
    private path="";
    get resource():string {return this.path;}
    set resource(value:string) {
        this.picture=value?decodeImage(Package.resource(value)):undefined;
        this.path=value;
    }
    set picture(value:Bitmap|undefined) {
        this.bitmap=value===undefined?undefined:snapshot(value);
        this.path="";
        this.refresh();
    }
    get picture():Bitmap|undefined { return this.bitmap && snapshot(this.bitmap); }
    override onPaint:Canvas["onPaint"]=({graphics:g,width,height})=>{
        const b=this.bitmap;
        if (b) g.image(Math.floor((width-b.width)/2),Math.floor((height-b.height)/2),
                       b.width,b.height,b.pixels);
    };
}

export class Shape extends Canvas {
    override tabStop=false;
    color=accent;
    kind:"rectangle"|"ellipse"|"line"="rectangle";
    override onPaint:Canvas["onPaint"]=({graphics:g,width:w,height:h})=>{
        if (this.kind==="line") g.line(0,0,w-1,h-1,this.color);
        else if (this.kind==="ellipse") {
            for (let i=0;i<h;i++) {
                const half=w/2*Math.sqrt(1-((2*i+1)/h-1)**2);
                const x=Math.floor(w/2-half);
                g.fillRect(x,i,w-2*x,1,this.color);
            }
        } else g.fillRect(0,0,w,h,this.color);
    };
}

// Rows are tab-delimited so the stock selection and scrolling work with
// designer-supplied string arrays as well as programmatically loaded data.
export class ListView extends ListBox {
    columns=1;
    images?:ImageList;
    imageIndices:number[]=[];
    protected active(_row:number,_column:number):boolean { return false; }
    protected get count():number { return clamp(Math.floor(this.columns),1,128); }
    override onDrawRow=(row:DrawRow)=>{
        const g=row.graphics, cells=row.text.split("\t");
        const pad=this.images?.draw(row,this.imageIndices[row.index]??row.index)??0;
        const x=(i:number)=>Math.floor(i*row.width/this.count);
        for (let i=0;i<this.count;i++) {
            const left=x(i)+(i===0?pad:0),width=Math.max(0,x(i+1)-left);
            if (this.active(row.index,i)) g.fillRect(left,1,width,row.height-2,edge);
            if (i) g.fillRect(left,0,1,row.height,edge);
            g.viewport(left,0,width,row.height).text(4,center(row.height,this.fontSize),
                                                      cells[i]??"",this.ink,this.fontSize);
        }
    };
}

export class DataGrid extends ListView {
    override columns=2;
    selectedColumn=0;
    readOnly=false;
    protected override active(row:number,column:number):boolean {
        return row===this.selectedIndex && column===this.selectedColumn;
    }
    private column(index:number) {
        this.selectedColumn=clamp(index,0,this.count-1);
        this.refresh();
    }
    override onPointerDown=(e:PointerEvent)=>{
        if (e.code!==272) return;
        this.column(Math.floor((e.x-2)*this.count/Math.max(1,e.width-8)));
        this.select(this.topIndex+Math.floor(e.y/this.row));
    };
    override onKeyDown=(e:KeyEvent)=>{
        if (e.code===105 || e.code===106) return this.column(this.selectedColumn+(e.code===105?-1:1));
        const text=this.items[this.selectedIndex];
        if (this.readOnly || text===undefined || e.ctrl ||
            !(e.code===14 || e.code===111 || (e.character && e.character>=32 && e.character!==127)))
            return this.navigate(e);
        const cells=text.split("\t"),i=this.selectedColumn;
        while (cells.length<=i) cells.push("");
        cells[i]=e.code===14?[...cells[i]].slice(0,-1).join(""):
            e.code===111?"":cells[i]+String.fromCodePoint(e.character!);
        this.items[this.selectedIndex]=cells.join("\t");
        this.change(this.onChange);
    };
}

export interface TreeNode { text:string; expanded?:boolean; children?:TreeNode[] }
export class TreeView extends ListBox {
    private roots:TreeNode[]=[];
    private visibleNodes:TreeNode[]=[];
    private depths:number[]=[];
    get nodes():TreeNode[] { return this.roots; }
    set nodes(nodes:TreeNode[]) {
        this.roots=nodes;
        this.selectedIndex=-1;
        this.topIndex=0;
        this.rebuild();
    }
    get selectedNode():TreeNode|undefined { return this.visibleNodes[this.selectedIndex]; }
    private rebuild() {
        this.visibleNodes=[];
        this.items=[];
        this.depths=[];
        const append=(nodes:TreeNode[],depth:number)=>{
            for (const node of nodes) {
                this.visibleNodes.push(node);
                this.depths.push(depth);
                this.items.push("  ".repeat(depth)+(node.children?.length?
                    node.expanded?"- ":"+ ":"  ")+node.text);
                if (node.expanded && node.children?.length) append(node.children,depth+1);
            }
        };
        append(this.roots,0);
        this.refresh();
    }
    private expand(value:boolean) {
        const node=this.selectedNode;
        if (!node?.children?.length) return;
        node.expanded=value;
        this.rebuild();
    }
    override onKeyDown=(e:KeyEvent)=>{
        if (e.code===105 || e.code===106) this.expand(e.code===106);
        else if (e.code===28 || e.code===57) this.expand(!this.selectedNode?.expanded);
        else this.navigate(e);
    };
    override onPointerDown=(e:PointerEvent)=>{
        if (e.code!==272) return;
        const index=this.topIndex+Math.floor(e.y/this.row);
        this.select(index);
        if (this.selectedIndex===index && e.x<(1+this.depths[index])*this.fontSize+8)
            this.expand(!this.selectedNode?.expanded);
    };
}

abstract class RangeControl extends Canvas {
    minimum=0;
    maximum=100;
    step=1;
    value=0;
    onChange?:Change;
    protected get fraction():number {
        return clamp((this.value-this.minimum)/(this.maximum-this.minimum||1),0,1);
    }
    protected setValue(n:number) {
        const next=clamp(n,this.minimum,this.maximum);
        if (Number.isFinite(next) && this.value!==next) {
            this.value=next;
            this.change(this.onChange);
        }
    }
    override onKeyDown=(e:KeyEvent)=>{
        if (e.code===102) this.setValue(this.minimum);
        if (e.code===107) this.setValue(this.maximum);
        if ([103,106,108,105].includes(e.code))
            this.setValue(this.value+([103,106].includes(e.code)?1:-1)*this.step);
    };
    override onWheel=(e:PointerEvent)=>this.setValue(this.value+e.code*this.step);
}

export class Slider extends RangeControl {
    vertical=false;
    protected thumb=10;
    private dragging=false;
    private seek(e:PointerEvent) {
        const size=this.vertical?e.height:e.width, pos=this.vertical?e.height-e.y:e.x;
        const t=clamp((pos-this.thumb/2)/Math.max(1,size-this.thumb),0,1);
        const step=Math.abs(this.step)||1;
        this.setValue(t===1?this.maximum:this.minimum+step*Math.round(t*(this.maximum-this.minimum)/step));
    }
    override onPointerDown=(e:PointerEvent)=>{
        if (e.code===272) {
            this.capturePointer();
            this.dragging=true;
            this.seek(e);
        }
    };
    override onPointerMove=(e:PointerEvent)=>{ if (this.dragging) this.seek(e); };
    override onPointerCancel=()=>{ this.dragging=false; };
    override onPointerUp=()=>{
        if (this.dragging) { this.dragging=false; this.capturePointer(false); }
    };
    override onPaint:Canvas["onPaint"]=({graphics:g,width:w,height:h,focused,enabled})=>{
        g=this.stateGraphics(g,enabled);
        const vertical=this.vertical,size=vertical?h:w,cross=vertical?w:h;
        const pos=Math.round((size-this.thumb)*(vertical?1-this.fraction:this.fraction));
        const track=this.thumb===10?4:cross;
        const start=Math.floor((cross-track)/2);
        if (vertical) {
            g.fillRect(start,0,track,h,edge);
            g.fillRect(0,pos,w,this.thumb,focused?focus:ink);
        } else {
            g.fillRect(0,start,w,track,edge);
            g.fillRect(pos,0,this.thumb,h,focused?focus:ink);
        }
    };
}

export class ScrollBar extends Slider {
    protected override thumb=24;
}

export class ProgressBar extends Canvas {
    override tabStop=false;
    value=0;
    maximum=100;
    override onPaint:Canvas["onPaint"]=({graphics:g,width,height,enabled})=>{
        g=this.stateGraphics(g,enabled);
        g.fillRect(0,0,width,height,this.fill??well);
        g.fillRect(0,0,Math.round(width*clamp(this.value/Math.max(1,this.maximum),0,1)),height,focus);
    };
}

export class SpinBox extends RangeControl {
    override onPointerDown=(e:PointerEvent)=>{
        if (e.code===272) this.setValue(this.value+(e.x<e.width/2?-1:1)*this.step);
    };
    override onPaint:Canvas["onPaint"]=({graphics:g,width,height,focused,enabled})=>{
        g=this.stateGraphics(g,enabled);
        const y=center(height,this.fontSize),text=String(this.value);
        g.fillRect(0,0,width,height,this.fill??well);
        g.text(5,y,"-",focused?focus:ink,this.fontSize);
        g.text(Math.floor((width-g.measureText(text,this.fontSize))/2),y,text,this.ink,this.fontSize);
        g.text(width-16,y,"+",focused?focus:ink,this.fontSize);
    };
}

abstract class CalendarField extends Canvas {
    protected abstract readonly date:boolean;
    protected abstract parts:number[];
    private active=0;
    onChange?:Change;

    private limit(parts:number[]) {
        if (!this.date) return [23,59,59];
        const [year,month]=parts;
        const leap=year%4===0 && (year%100!==0 || year%400===0);
        return [9999,12,[31,leap?29:28,31,30,31,30,31,31,30,31,30,31][month-1]];
    }
    private label(index:number) {
        return String(this.parts[index]).padStart(this.date && index===0?4:2,"0");
    }
    get value():string { return [0,1,2].map(i=>this.label(i)).join(this.date?"-":":"); }
    set value(text:string) {
        const parts=text.split(this.date?"-":":").map(Number);
        const limits=this.limit(parts);
        if (!(this.date?/^\d{4}-\d{2}-\d{2}$/:/^\d{2}:\d{2}:\d{2}$/).test(text) ||
            !parts.every((n,i)=>n>=(this.date?1:0) && n<=limits[i]))
            throw new RangeError("invalid date or time");
        this.parts=parts;
        this.refresh();
    }
    private step(delta:number) {
        const i=this.active,old=this.value;
        this.parts[i]=clamp(this.parts[i]+delta,this.date?1:0,this.limit(this.parts)[i]);
        this.parts[2]=Math.min(this.parts[2],this.limit(this.parts)[2]);
        if (old!==this.value) this.change(this.onChange);
    }
    override onKeyDown=(e:KeyEvent)=>{
        if (e.code===105 || e.code===106) {
            this.active=clamp(this.active+(e.code===105?-1:1),0,2);
            this.refresh();
        }
        if (e.code===103 || e.code===108) this.step(e.code===103?1:-1);
    };
    override onWheel=(e:PointerEvent)=>this.step(e.code);
    override onPointerDown=(e:PointerEvent)=>{
        if (e.code!==272) return;
        if (e.x>=e.width-22) return this.step(e.y<e.height/2?1:-1);
        this.active=clamp(Math.floor(e.x*3/Math.max(1,e.width-22)),0,2);
        this.refresh();
    };
    override onPaint:Canvas["onPaint"]=({graphics:g,width:w,height:h,focused,enabled})=>{
        g=this.stateGraphics(g,enabled);
        const y=center(h,this.fontSize),field=Math.floor((w-22)/3);
        g.fillRect(0,0,w,h,this.fill??well);
        for (let i=0;i<3;i++) {
            if (i===this.active && focused) g.fillRect(i*field,0,Math.max(0,field),h,accent);
            g.text(i*field+3,y,this.label(i),this.ink,this.fontSize);
            if (i) g.text(i*field-6,y,this.date?"-":":",this.ink,this.fontSize);
        }
        const mid=Math.floor(h/2);
        g.text(w-17,mid-1,"+",focus,12);
        g.text(w-17,mid+11,"-",focus,12);
    };
}
export class DatePicker extends CalendarField {
    protected readonly date=true;
    protected parts=[2000,1,1];
}
export class TimePicker extends CalendarField {
    protected readonly date=false;
    protected parts=[0,0,0];
}

const colors:Record<string,number>={
    Sky:0x70baff,Navy:0x22549b,Mint:0x63e8c3,Forest:0x156142,Gold:0xfbc243,
    Coral:0xf98272,Violet:0xa478ec,White:0xffffff,Silver:0xafb9ca,Black:0,
};
export class ColorPicker extends ComboBox {
    override items=Object.keys(colors);
    override selectedIndex=0;
    get color():number { return colors[this.items[this.selectedIndex]]; }
    override onDrawRow=({graphics:g,text,height:h}:DrawRow)=>{
        g.fillRect(4,3,20,Math.max(0,h-6),colors[text]);
        g.text(30,center(h,this.fontSize),text,this.ink,this.fontSize);
    };
}

// Graphics exposes a system face at selectable pixel sizes.
export class FontPicker extends ComboBox {
    private readonly sizes=[10,11,12,13,14,15,16,18,20,22,24,26];
    override items=this.sizes.map(size=>"System "+size);
    override selectedIndex=5;
    protected override get row():number { return 32; }
    get size():number { return this.sizes[this.selectedIndex]; }
    override onDrawRow=({graphics:g,text,index,height:h}:DrawRow)=>{
        const size=this.sizes[index];
        g.text(4,center(h,size),text,this.ink,size);
    };
}

const timers=(globalThis as unknown as {Application:{
    timer(peer:number,delay:number,callback:()=>void):number;
    cancel(id:number):boolean;
}}).Application;
export interface TickEvent {type:"tick"; form:Form; source:Timer}

export class Timer {
    interval=1000;
    onTick?:(e:TickEvent)=>void;
    private task?:number;
    private generation=0;
    private disposed=false;
    private active=true;
    private ticking=false;
    private readonly bound:boolean;
    private owner?:WeakRef<Form>;

    constructor(form?:Form) {
        this.bound=!!form;
        if (form) {
            Form.registerTimer(form,this);
            this.owner=new WeakRef(form);
        }
    }
    get enabled():boolean {return this.active;}
    set enabled(value:boolean) {
        if (this.active===value) return;
        if (!value) {this.stop();return;}
        if (this.disposed) throw new ReferenceError("timer disposed");
        const form=this.owner?.deref();
        if (form?.visible) this.start(form);
        else this.active=true;
    }
    start(form:Form):void {
        if (this.disposed) throw new ReferenceError("timer disposed");
        if (this.bound && this.owner?.deref()!==form) throw new Error("timer belongs to a different form");
        if (!form.visible) throw new ReferenceError("form is not open");
        this.stop();
        this.owner=new WeakRef(form);
        // A handler may pause and restart its own timer while awaiting work.
        // Only that handler's completion can arm the next tick in this case.
        if (!this.ticking) this.schedule(form);
        this.active=true;
    }
    private schedule(form:Form):void {
        if (!Number.isInteger(this.interval) || this.interval<1 || this.interval>0x7fffffff)
            throw new RangeError("expected positive millisecond interval");
        const token=this.generation;
        this.task=timers.timer(form.peer,this.interval,async ()=>{
            if (token!==this.generation || !form.visible) return;
            this.task=undefined;
            this.ticking=true;
            try {
                await this.onTick?.call(form,{type:"tick",form,source:this});
            } finally {
                this.ticking=false;
            }
            const next=this.owner?.deref();
            if (this.active && next?.visible) this.schedule(next);
        });
    }
    stop():void {
        this.active=false;
        this.generation++;
        if (this.task!==undefined) timers.cancel(this.task);
        this.task=undefined;
    }
    dispose():void {
        this.stop();
        this.disposed=true;
        this.owner=undefined;
        this.onTick=undefined;
    }
}
