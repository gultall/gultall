import {Canvas,type Bound,type Graphics,type KeyEvent,type Measure,type Rect} from "./graphics.js";
import {Panel} from "./layout.js";

const ink=0xf2f5f9,edge=0x596980,focus=0x70baff,well=0x202936,selected=0x22549b;
type Change=(event:Bound<{type:"change"}>)=>void;
function box(g:Graphics,w:number,h:number,focused:boolean,color=well) {
    g.fillRect(0,0,w,h,focused?focus:edge);
    g.fillRect(2,2,Math.max(0,w-4),Math.max(0,h-4),color);
}
// Prefer a visible selection even when the background is the system accent.
function highlight(c:Canvas) {
    const bg=c.fill??well;
    if (bg!==selected && c.ink!==selected) return selected;
    return bg===focus || c.ink===focus?0x93693d:focus;
}
const centered=(h:number,size:number)=>Math.floor(h/2+size/3);

export class Label extends Canvas {
    override tabStop=false;
    constructor(id:number,x:number,y:number,width:number,height:number,public text="",flags=0) {
        super(id,x,y,width,height,flags);
        this.onPaint=({graphics:g,height:h,enabled})=>this.stateGraphics(g,enabled).text(0,centered(h,this.fontSize),this.text,this.ink,this.fontSize);
    }
    override preferredSize(measure:Measure):[number,number] {
        return [measure(this.text,this.fontSize),this.fontSize+8];
    }
}

export class Button extends Label {
    override tabStop=true;
    primary=false;
    redraw() {this.refresh();}
    private pressed=false;
    onClick?:(event:Bound<{type:"click"}>)=>void;
    constructor(id:number,x:number,y:number,width:number,height:number,text="",flags=0) {
        super(id,x,y,width,height,text,flags);
        this.onPaint=({graphics:g,width:w,height:h,focused,enabled=this.enabled})=>{
            if (this.styled) {
                const bg=this.fill??well;
                box(g,w,h,focused,this.pressed?highlight(this):bg);
                if (this.primary) g.line(2,2,w-3,2,focus);
                if (enabled && this.hovered) g.line(2,h-3,w-3,h-3,this.ink);
                if (!enabled) g.line(2,2,w-3,2,0x8995a5);
                const dx=this.pressed?1:0;
                g.text(Math.floor((w-g.measureText(this.text,this.fontSize))/2)+dx,
                    centered(h,this.fontSize)+dx,this.text,enabled?this.ink:0x8995a5,this.fontSize);
                return;
            }
            g.button(0,0,w,h,this.text,{primary:this.primary,focused,pressed:this.pressed,
                     disabled:!enabled,fontSize:this.fontSize});
        };
        this.onPointerDown=e=>{
            if (e.code===272) { this.pressed=true; this.invalidate(); }
        };
        this.onPointerCancel=()=>this.release(false);
        this.onPointerUp=e=>this.release(e.inside!==false && e.code===272 && e.x>=0 && e.x<e.width && e.y>=0 && e.y<e.height);
        this.onKeyDown=e=>{ if (!e.repeat && [28,57,96].includes(e.code)) this.click(); };
    }
    override preferredSize(measure:Measure):[number,number] {
        return [measure(this.text,this.fontSize)+24,this.fontSize+12];
    }
    private release(inside:boolean):void {
        if (!this.pressed) return;
        this.pressed=false;
        this.invalidate();
        if (inside) this.click();
    }
    protected click():void {
        this.peer.form.dispatch(this,{type:"click"},this.onClick);
    }
}

export class CheckBox extends Button {
    checked=false;
    onChange?:Change;
    override onPaint:Canvas["onPaint"]=({graphics:g,height:h,focused,enabled})=>{
        g=this.stateGraphics(g,enabled);
        const y=Math.floor(h/2)-7;
        const color=focused?focus:edge;
        if (this instanceof RadioButton) {
            for (let i=-7;i<=7;i++) {
                const r=Math.floor(Math.sqrt(49-i*i));
                g.fillRect(7-r,y+7+i,r*2+1,1,color);
            }
        } else g.fillRect(0,y,15,15,color);
        g.fillRect(3,y+3,9,9,this.checked?ink:well);
        g.text(22,centered(h,this.fontSize),this.text,focused?focus:this.ink,this.fontSize);
    };
    protected override click():void {
        this.checked=!this.checked;
        this.change(this.onChange);
    }
}
export class RadioButton extends CheckBox {
    group="";
    private members():RadioButton[] {
        return this.siblings.filter((c):c is RadioButton=>c instanceof RadioButton &&
                                      c.group===this.group && c.peer.eligible());
    }
    override onKeyDown=(e:KeyEvent)=>{
        if ([28,57,96].includes(e.code)) this.click();
        if (![103,105,106,108].includes(e.code)) return;
        const peers=this.members(),delta=e.code<106?-1:1;
        const next=peers[(peers.indexOf(this)+peers.length+delta)%peers.length];
        next.focus();
        next.click();
    };
    protected override click():void {
        if (this.checked) return;
        for (const c of this.siblings)
            if (c instanceof RadioButton && c.group===this.group) c.checked=false;
        super.click();
    }
}

export class GroupBox extends Panel {
    text="";
    override get header():number { return this.fontSize+8; }
    override onPaint:Canvas["onPaint"]=({graphics:g,width:w,height:h,enabled})=>{
        g=this.stateGraphics(g,enabled);
        box(g,w,h,false,this.fill);
        g.text(6,this.fontSize+2,this.text,this.ink,this.fontSize);
    };
}
export class Splitter extends Panel {
    override tabStop=true;
    override get mode() { return "split" as const; }
    private drag?:number;
    onChange?:Change;
    private move(n:number) {
        const length=this.horizontal?this.bounds.height:this.bounds.width;
        n=Math.max(0,Math.min(length-2*this.padding-6,n));
        if (this.position!==n) { this.position=n; this.change(this.onChange); }
    }
    override onPaint:Canvas["onPaint"]=({graphics:g,width:w,height:h,focused,enabled})=>{
        g=this.stateGraphics(g,enabled);
        const end=(this.horizontal?h:w)-2*this.padding;
        const p=this.padding+Math.max(0,Math.min(this.position,end-6));
        if (this.horizontal) g.fillRect(0,p,w,6,focused?focus:edge);
        else g.fillRect(p,0,6,h,focused?focus:edge);
    };
    override onPointerDown:Canvas["onPointerDown"]=e=>{
        if (e.code===272) this.drag=(this.horizontal?e.y:e.x)-this.padding-
            Math.max(0,Math.min(this.position,(this.horizontal?e.height:e.width)-2*this.padding-6));
    };
    override onPointerMove:Canvas["onPointerMove"]=e=>{
        if (this.drag!==undefined) this.move((this.horizontal?e.y:e.x)-this.padding-this.drag);
    };
    override onPointerUp=()=>{this.drag=undefined;};
    override onPointerCancel=this.onPointerUp;
    override onKeyDown=(e:KeyEvent)=>{
        if ([103,105,106,108].includes(e.code)) this.move(this.position+(e.code<106?-4:4));
    };
}

function navigate(code:number,index:number,count:number,page=1):number {
    if (!count) return -1;
    switch (code) {
        case 102:return 0;
        case 107:return count-1;
        case 103: case 105:return Math.max(0,index-1);
        case 106: case 108:return Math.min(count-1,index+1);
        case 104:return Math.max(0,index-page);
        case 109:return Math.min(count-1,index+page);
        default:return index;
    }
}
export class TabControl extends Panel {
    override tabStop=true;
    items:string[]=[];
    selectedIndex=0;
    onChange?:Change;
    override get header():number { return this.fontSize+10; }
    override accepts(child:Canvas):boolean { return child.page===this.selectedIndex; }
    private choose(i:number) {
        if (i>=0 && i<this.items.length && i!==this.selectedIndex) {
            this.selectedIndex=i;
            this.change(this.onChange);
        }
    }
    override onKeyDown=(e:KeyEvent)=>this.choose(navigate(e.code,this.selectedIndex,this.items.length));
    override onPointerDown:Canvas["onPointerDown"]=e=>{
        if (e.y<this.header) this.choose(Math.floor(e.x*this.items.length/e.width));
    };
    override onPaint:Canvas["onPaint"]=({graphics:g,width:w,focused,enabled})=>{
        g=this.stateGraphics(g,enabled);
        const x=(i:number)=>Math.floor(i*w/this.items.length);
        this.items.forEach((s,i)=>{
            const width=x(i+1)-x(i);
            g.fillRect(x(i),0,width,this.header,i===this.selectedIndex?highlight(this):this.fill??well);
            if (focused && i===this.selectedIndex) g.fillRect(x(i),0,width,2,focus);
            g.clip(x(i),0,width,this.header).text(x(i)+6,this.fontSize+4,s,this.ink,this.fontSize);
        });
    };
}

function firstRow(top:number,count:number,rows:number,reveal?:number):number {
    if (reveal!==undefined && reveal>=0)
        top=Math.min(reveal,Math.max(top,reveal-rows+1));
    return Math.max(0,Math.min(count-rows,top));
}
function thumb(g:Graphics,r:Rect,top:number,count:number,rows:number) {
    if (rows>=count) return;
    const h=Math.min(r.height,Math.max(6,Math.floor(r.height*rows/count)));
    g.fillRect(r.x+r.width-5,r.y+Math.floor((r.height-h)*top/(count-rows)),4,h,edge);
}
export interface DrawRow {
    graphics:Graphics;
    index:number;
    text:string;
    width:number;
    height:number;
    selected:boolean;
    collapsed:boolean;
}

export class ListBox extends Canvas {
    onDrawRow?:(row:DrawRow)=>void;
    protected drawRow(g:Graphics,r:Rect,index:number,collapsed:boolean):void {
        if (r.width<=0 || r.height<=0 || index<0 || index>=this.items.length) return;
        const graphics=g.viewport(r.x,r.y,r.width,r.height);
        const text=this.items[index];
        if (this.onDrawRow) this.onDrawRow({graphics,index,text,width:r.width,height:r.height,
                                          selected:index===this.selectedIndex,collapsed});
        else graphics.text(4,centered(r.height,this.fontSize),text,this.ink,this.fontSize);
    }
    items:string[]=[];
    selectedIndex=-1;
    topIndex=0;
    onChange?:Change;
    protected get row():number { return this.fontSize+7; }
    protected get rows():number { return Math.max(1,Math.floor(this.bounds.height/this.row)); }
    override preferredSize(measure:Measure):[number,number] {
        let width=0;
        for (const s of this.items) width=Math.max(width,measure(s,this.fontSize));
        return [width+28,this.row*Math.max(1,Math.min(this.items.length,8))];
    }
    protected select(index:number) {
        if (index>=0 && index<this.items.length && index!==this.selectedIndex) {
            this.selectedIndex=index;
            this.topIndex=firstRow(this.topIndex,this.items.length,this.rows,index);
            this.change(this.onChange);
        }
    }
    protected navigate(e:KeyEvent) {
        this.select(navigate(e.code,this.selectedIndex,this.items.length,this.rows));
    }
    override onKeyDown=(e:KeyEvent)=>this.navigate(e);
    override onWheel:Canvas["onWheel"]=e=>{
        this.topIndex=firstRow(this.topIndex-e.code,this.items.length,this.rows);
        this.invalidate();
    };
    override onPointerDown:Canvas["onPointerDown"]=e=>{
        if (e.code===272) this.select(this.topIndex+Math.floor(e.y/this.row));
    };
    protected drawList(g:Graphics,r:Rect) {
        this.topIndex=firstRow(this.topIndex,this.items.length,this.rows);
        for (let i=0;i<this.rows;i++) {
            const index=i+this.topIndex;
            if (index>=this.items.length) break;
            const y=r.y+i*this.row;
            if (index===this.selectedIndex) g.fillRect(r.x+2,y+2,Math.max(0,r.width-4),this.row-4,highlight(this));
            this.drawRow(g,{x:r.x+2,y,width:r.width-8,height:this.row},index,false);
        }
        thumb(g,r,this.topIndex,this.items.length,this.rows);
    }
    override onPaint:Canvas["onPaint"]=({graphics:g,width,height,focused,enabled})=>{
        g=this.stateGraphics(g,enabled);
        box(g,width,height,focused,this.fill);
        this.drawList(g,{x:0,y:0,width,height});
    };
}
export class ComboBox extends ListBox {
    private open=false;
    private count=1;
    protected override get rows():number { return this.count; }
    override preferredSize(measure:Measure):[number,number] {
        return [super.preferredSize(measure)[0],this.row];
    }
    private toggle() {
        this.open=!this.open;
        this.topIndex=Math.max(0,this.selectedIndex);
        this.invalidate();
    }
    override popup(height:number):Rect|undefined {
        if (!this.open || !this.items.length) return;
        const b=this.bounds,below=height-b.y-b.height;
        this.count=Math.min(8,this.items.length,Math.floor(Math.max(below,b.y)/this.row));
        if (!this.count) return;
        const h=this.count*this.row;
        return {x:b.x,y:below>=h?b.y+b.height:b.y-h,width:b.width,height:h};
    }
    override dismissPopup():void { if (this.open) this.toggle(); }
    override paintPopup(g:Graphics,r:Rect):void {
        g.fillRect(r.x,r.y,r.width,r.height,this.fill??well);
        this.drawList(g.clip(r.x,r.y,r.width,r.height),r);
    }
    override choosePopup(y:number):void {
        const index=this.topIndex+Math.floor(y/this.row);
        this.dismissPopup();
        this.select(index);
    }
    override onKeyDown=(e:KeyEvent)=>{
        if ([57,28,62,96].includes(e.code)) this.toggle();
        else if (e.code===1) this.dismissPopup();
        else this.select(navigate(e.code,this.selectedIndex,this.items.length,this.rows));
    };
    override onPointerDown=()=>this.toggle();
    override onPaint:Canvas["onPaint"]=({graphics:g,width:w,height:h,focused,enabled})=>{
        g=this.stateGraphics(g,enabled);
        box(g,w,h,focused,this.fill);
        this.drawRow(g,{x:2,y:2,width:w-20,height:h-4},this.selectedIndex,true);
        const mid=Math.floor(h/2);
        g.line(w-15,mid-2,w-11,mid+2,ink);
        g.line(w-11,mid+2,w-7,mid-2,ink);
    };
}

// Selection offsets count Unicode scalar values. Keep the anchor separate so
// extending across it in either direction is reversible.
export class TextBox extends Canvas {
    private value="";
    protected multiline=false;
    private anchor=0;
    private caret=0;
    private dragging=false;
    protected reveal=true;
    protected left=0;
    private advances:{start:number,widths:number[]}[]=[];
    topLine=0;
    readOnly=false;
    onChange?:Change;
    get text():string { return this.value; }
    set text(value:string) {
        this.value=this.multiline?value.replace(/\r\n?/g,"\n"):value.replace(/[\r\n]/g,"");
        this.anchor=this.caret=0;
        this.reveal=true;
        this.refresh();
    }
    get selectionAnchor():number { return this.anchor; }
    get selectionCaret():number { return this.caret; }
    get leftOffset():number { return this.left; }
    restoreSelection(anchor:number,caret:number,top:number,left:number):void {
        this.select(anchor,caret);
        this.topLine=top;
        this.left=left;
        this.reveal=false;
    }
    protected paintLine(g:Graphics,x:number,y:number,text:string,_line:number):void {
        g.text(x,y,text,this.ink,this.fontSize);
    }
    get selectionStart():number { return Math.min(this.anchor,this.caret); }
    get selectionEnd():number { return Math.max(this.anchor,this.caret); }
    get selectedText():string {
        return Array.from(this.value).slice(this.selectionStart,this.selectionEnd).join("");
    }
    select(start:number,end:number):void {
        const n=Array.from(this.value).length;
        this.anchor=Math.max(0,Math.min(n,start));
        this.caret=Math.max(0,Math.min(n,end));
        this.reveal=true;
        this.refresh();
    }
    replaceSelection(text:string):void {
        if (this.readOnly) return;
        const a=Array.from(this.value),start=this.selectionStart;
        const insert=this.multiline?text.replace(/\r\n?/g,"\n"):text.replace(/[\r\n]/g,"");
        const value=a.slice(0,start).join("")+insert+a.slice(this.selectionEnd).join("");
        const changed=value!==this.value;
        this.value=value;
        const end=start+Array.from(insert).length;
        this.select(end,end);
        if (changed) this.change(this.onChange);
    }
    // A specialized editor may map other single-scalar line separators
    // to LF for navigation without changing the user's text or offsets.
    protected get navigationText():string {return this.value;}
    protected get row():number { return this.fontSize+5; }
    protected get rows():number { return Math.max(1,Math.floor((this.bounds.height-4)/this.row)); }
    override preferredSize(measure:Measure):[number,number] {
        const lines=this.text.split("\n");
        let width=0;
        for (const s of lines) width=Math.max(width,measure(s,this.fontSize));
        return [width+14,this.row*lines.length+4];
    }
    override onKeyDown=(e:KeyEvent)=>{
        const text=this.navigationText,a=Array.from(text),n=a.length,i=this.caret;
        const start=a.slice(0,i).lastIndexOf("\n")+1;
        const next=a.indexOf("\n",i),end=next<0?n:next;
        const move=(to:number)=>this.select(e.shift?this.anchor:to,to);
        if (e.ctrl && e.code===30) return this.select(0,n);
        switch (e.code) {
            case 105:return move(!e.shift && this.anchor!==i?this.selectionStart:i-1);
            case 106:return move(!e.shift && this.anchor!==i?this.selectionEnd:i+1);
            case 102:return move(e.ctrl?0:start);
            case 107:return move(e.ctrl?n:end);
            case 103:case 108:case 104:case 109: {
                const lines=text.split("\n").map(s=>Array.from(s).length);
                const line=a.slice(0,i).filter(s=>s==="\n").length;
                const dest=navigate(e.code,line,lines.length,this.rows);
                return move(lines.slice(0,dest).reduce((sum,l)=>sum+l+1,0)+Math.min(lines[dest],i-start));
            }
            case 14:case 111:
                if (this.readOnly) return;
                if (this.anchor===i) this.select(i,i+(e.code===14?-1:1));
                return this.replaceSelection("");
            case 28:case 96:
                if (this.multiline) this.replaceSelection("\n");
                return;
        }
        if (!e.ctrl && e.character) this.replaceSelection(String.fromCharCode(e.character));
    };
    protected point(x:number,y:number,extend:boolean) {
        const lines=this.value.split("\n");
        const line=Math.max(0,Math.min(lines.length-1,this.topLine+Math.floor((y-2)/this.row)));
        const {start,widths}=this.advances[line]??{start:0,widths:[]};
        let i=0;
        while (i+1<widths.length && x-5+this.left>=(widths[i]+widths[i+1])/2) i++;
        const to=lines.slice(0,line).reduce((sum,s)=>sum+Array.from(s).length+1,0)+start+i;
        this.select(extend?this.anchor:to,to);
    }
    override onPointerDown:Canvas["onPointerDown"]=e=>{
        if (e.code===272) { this.dragging=true; this.point(e.x,e.y,e.shift); }
    };
    override onPointerMove:Canvas["onPointerMove"]=e=>{
        if (this.dragging) this.point(e.x,e.y,true);
    };
    override onPointerUp=()=>{this.dragging=false;};
    override onPointerCancel=this.onPointerUp;
    override onWheel:Canvas["onWheel"]=e=>{
        this.topLine=firstRow(this.topLine-e.code,this.navigationText.split("\n").length,this.rows);
        this.reveal=false;
        this.invalidate();
    };
    override onPaint:Canvas["onPaint"]=({graphics:g,width:w,height:h,focused,enabled})=>{
        g=this.stateGraphics(g,enabled);
        box(g,w,h,focused,this.fill);
        const lines=this.value.split("\n"),prefix=Array.from(this.value).slice(0,this.caret).join("").split("\n");
        const line=prefix.length-1;
        this.topLine=firstRow(this.topLine,lines.length,this.rows,this.reveal?line:undefined);
        const width=(s:string)=>g.measureText(s,this.fontSize);
        const pos=width(prefix[line]);
        this.left=Math.max(0,Math.min(pos,Math.max(this.left,pos-w+14)));
        this.reveal=false;
        this.advances=[];
        let start=0;
        const field=g.clip(3,2,Math.max(0,w-6),Math.max(0,h-4));
        for (let i=0;i<Math.min(lines.length,this.topLine+this.rows);i++) {
            const text=lines[i],chars=Array.from(text),n=chars.length;
            if (i>=this.topLine) {
                const x=5-this.left,y=2+(i-this.topLine)*this.row;
                const a=Math.max(0,this.selectionStart-start),b=Math.min(n,this.selectionEnd-start);
                if (a<b) {
                    const l=width(chars.slice(0,a).join("")),r=width(chars.slice(0,b).join(""));
                    field.fillRect(x+l,y,r-l,this.row,highlight(this));
                }
                this.paintLine(field,x,y+this.fontSize,text,i);
                if (focused && i===line) field.fillRect(x+pos,y,1,this.row,this.ink);
                // Match the caret's whole-prefix rounding. Skip the scrolled
                // prefix with a binary search before measuring visible stops.
                const prefixWidth=(end:number)=>width(chars.slice(0,end).join(""));
                let lo=0,hi=n;
                while (this.left && hi-lo>1) {
                    const mid=Math.floor((lo+hi)/2);
                    if (prefixWidth(mid)<this.left) lo=mid;
                    else hi=mid;
                }
                const widths=[lo?prefixWidth(lo):0];
                let prefix=chars.slice(0,lo).join("");
                for (let j=lo;j<n;j++) {
                    prefix+=chars[j];
                    widths.push(width(prefix));
                    if (widths[widths.length-1]+x>w) break;
                }
                this.advances[i]={start:lo,widths};
            }
            start+=n+1;
        }
        thumb(g,{x:0,y:0,width:w,height:h},this.topLine,lines.length,this.rows);
    };
}
export class Memo extends TextBox {
    protected override multiline=true;
}
