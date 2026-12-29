import type {Appearance} from "./palette.js";
import {Canvas,type Measure,type Rect} from "./graphics.js";

export class Panel extends Canvas {
    children:Canvas[]=[];
    padding=0;
    override tabStop=false;
    get header():number { return 0; }
    accepts(_child:Canvas):boolean { return true; }
    get mode():"free"|"flow"|"grid"|"split" { return "free"; }
    columns=2;
    horizontal=false;
    position=80;
}
export class FlowPanel extends Panel {
    override get mode() { return "flow" as const; }
}
export class GridPanel extends Panel {
    override get mode() { return "grid" as const; }
}
export interface Placement {
    control:Canvas;
    bounds:Rect;
    clip:Rect;
    enabled:boolean;
}
export function intersect(a:Rect,b:Rect):Rect {
    const x=Math.max(a.x,b.x),y=Math.max(a.y,b.y);
    return {x,y,width:Math.max(0,Math.min(a.x+a.width,b.x+b.width)-x),
                height:Math.max(0,Math.min(a.y+a.height,b.y+b.height)-y)};
}

export function controlsIn(roots:Canvas[],owner?:Appearance):Canvas[] {
    const all:Canvas[]=[], ids=new Set<number>();
    function visit(children:Canvas[],parent?:Appearance) {
        for (const c of children) {
            if (!Number.isInteger(c.id) || c.id<=0 || c.id>0xffffffff || ids.has(c.id))
                throw new Error("invalid or duplicate control ID "+c.id);
            c.inherit(parent);
            ids.add(c.id);
            all.push(c);
            if (c instanceof Panel) visit(c.children,c);
        }
    }
    visit(roots,owner);
    return all;
}

function clamp(value:number,min:number,max:number):number {
    return Math.max(min,Math.min(value,max || Infinity));
}
function check(c:Canvas) {
    const sizes=[c.width,c.height,c.minWidth,c.minHeight,c.maxWidth,c.maxHeight,c.margin];
    if (c instanceof Panel) sizes.push(c.padding,c.header);
    if (sizes.some(n=>!Number.isInteger(n)||n<0||n>0x7fffffff) ||
        !Number.isInteger(c.x)||!Number.isInteger(c.y)||
        !Number.isInteger(c.fontSize)||c.fontSize<8||c.fontSize>64||
        (c.maxWidth && c.minWidth>c.maxWidth)||(c.maxHeight && c.minHeight>c.maxHeight))
        throw new RangeError("invalid geometry for "+c.id);
}

// The saved x/y and width/height are never overwritten. bounds is the
// arranged rectangle in form coordinates and clip includes all ancestors.
export function layout(roots:Canvas[],designWidth:number,designHeight:number,
                       width:number,height:number,measure:Measure,owner?:Appearance):Placement[] {
    return arrangeControls(roots,designWidth,designHeight,width,height,c=>c.preferredSize((s,n)=>measure(s,n,c)),owner);
}

export function arrangeControls(roots:Canvas[],designWidth:number,designHeight:number,
                                width:number,height:number,preferred:(c:Canvas)=>[number,number],owner?:Appearance):Placement[] {
    const all=controlsIn(roots,owner);
    const sizes=new Map<Canvas,[number,number]>();
    // Use identical row breaks for preferred height and final placement.
    function flow(children:Canvas[],limit:number,place?:(c:Canvas,x:number,y:number,w:number,h:number)=>void) {
        let x=0,y=0,row=0,width=0;
        for (const child of children) {
            const [cw,ch]=sizes.get(child)!;
            const w=cw+2*child.margin,h=ch+2*child.margin;
            if (x && x+w>limit) { x=0; y+=row; row=0; }
            place?.(child,x,y,w,h);
            x+=w;
            width=Math.max(width,x);
            row=Math.max(row,h);
        }
        return [width,y+row];
    }
    for (const c of all.reverse()) {
        check(c);
        let [w,h]=c.autoSize && !(c instanceof Panel) ? preferred(c) : [c.width,c.height];
        if (c instanceof Panel && c.autoSize) {
            let right=0,bottom=0;
            const visible=c.children.filter(child=>child.visible && c.accepts(child));
            if (c.mode==="flow") {
                const limit=c.maxWidth?c.maxWidth-2*c.padding:Infinity;
                [right,bottom]=flow(visible,limit);
            } else {
                const grid=c.mode==="grid";
                for (const child of visible) {
                    const [cw,ch]=sizes.get(child)!;
                    right=Math.max(right,(grid?0:child.x)+cw+2*child.margin);
                    bottom=Math.max(bottom,(grid?0:child.y)+ch+2*child.margin);
                }
                if (grid) {
                    right*=c.columns;
                    bottom*=Math.ceil(visible.length/c.columns);
                }
            }
            w=right+2*c.padding;
            h=bottom+2*c.padding+c.header;
        }
        sizes.set(c,[clamp(w,c.minWidth,c.maxWidth),clamp(h,c.minHeight,c.maxHeight)]);
    }
    const result:Placement[]=[];
    function arrange(children:Canvas[],area:Rect,clip:Rect,dx:number,dy:number,
                     enabled:boolean,parent?:Panel) {
        const siblings=children.filter(c=>!parent || parent.accepts(c));
        const visible=siblings.filter(c=>c.visible);
        const mode=parent?.mode ?? "free";
        const slots=new Map<Canvas,Rect>();
        let left=area.x,top=area.y,right=left+area.width,bottom=top+area.height;
        function place(c:Canvas,x:number,y:number,w:number,h:number) {
            const m=c.margin;
            slots.set(c,{x:x+m,y:y+m,width:clamp(w-2*m,c.minWidth,c.maxWidth),
                                     height:clamp(h-2*m,c.minHeight,c.maxHeight)});
        }
        if (mode==="flow") {
            flow(visible,area.width,(c,x,y,w,h)=>place(c,left+x,top+y,w,h));
        } else for (const [i,c] of visible.entries()) {
            const [w,h]=sizes.get(c)!,cw=w+2*c.margin,ch=h+2*c.margin;
            if (mode==="grid") {
                const cols=parent!.columns, rows=Math.ceil(visible.length/cols);
                if (!Number.isSafeInteger(cols)||cols<1) throw new RangeError("invalid columns");
                const x=(n:number)=>left+Math.floor(n*area.width/cols);
                const y=(n:number)=>top+Math.floor(n*area.height/rows);
                const col=i%cols,r=Math.floor(i/cols);
                place(c,x(col),y(r),x(col+1)-x(col),y(r+1)-y(r));
            } else if (mode==="split") {
                if (i>1) throw new RangeError("splitter has two panes");
                const horizontal=parent!.horizontal;
                const end=horizontal?area.height:area.width;
                const p=Math.max(0,Math.min(parent!.position,end-6));
                const start=i?p+6:0,length=i?end-start:p;
                if (horizontal) place(c,left,top+start,area.width,length);
                else place(c,left+start,top,length,area.height);
            } else {
                switch(c.align) {
                    case "top": place(c,left,top,right-left,ch); top+=ch; break;
                    case "bottom": bottom-=ch; place(c,left,bottom,right-left,ch); break;
                    case "left": place(c,left,top,cw,bottom-top); left+=cw; break;
                    case "right": right-=cw; place(c,right,top,cw,bottom-top); break;
                    case "client": break;
                    case "none": {
                        const a=c.anchors;
                        const dw=a.includes("right")?dx:0,dh=a.includes("bottom")?dy:0;
                        const mx=a.includes("left")?0:dw,my=a.includes("top")?0:dh;
                        // Legacy move and stretch bits act independently. Explicit
                        // edge anchors can still move a control past the origin.
                        const moveX=(c.flags&4) && !a.includes("left");
                        const moveY=(c.flags&8) && !a.includes("top");
                        const x=moveX?Math.max(0,c.x+mx):c.x+mx;
                        const y=moveY?Math.max(0,c.y+my):c.y+my;
                        place(c,area.x+x,area.y+y,cw+dw-(moveX && c.flags&1?0:mx),
                              ch+dh-(moveY && c.flags&2?0:my));
                        break;
                    }
                    default: throw new RangeError("invalid alignment");
                }
            }
        }
        for (const c of visible) {
            if (!slots.has(c)) place(c,left,top,right-left,bottom-top);
            const b=c.bounds=slots.get(c)!;
            const own=intersect(b,clip),active=enabled&&c.enabled;
            c.siblings=siblings;
            result.push({control:c,bounds:b,clip:own,enabled:active});
            if (c instanceof Panel) {
                const p=c.padding;
                const inner={x:b.x+p,y:b.y+p+c.header,width:Math.max(0,b.width-2*p),
                             height:Math.max(0,b.height-2*p-c.header)};
                arrange(c.children,inner,intersect(own,inner),b.width-c.width,b.height-c.height,active,c);
            }
        }
    }
    const area={x:0,y:0,width,height};
    arrange(roots,area,area,width-designWidth,height-designHeight,true);
    return result;
}
