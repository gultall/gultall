import {Application, SystemIcons, Button, Canvas, Label, TextBox, type PointerEvent} from "./ui.js";
import type {Workspace, Designer} from "./contract.js";
import type {Control} from "./project.js";
import {clickHandler} from "./handler.js";
import {run} from "./run.js";

type Tool="TextBox"|"Button";
type Bounds=Control["bounds"];
type Gesture={control:Control; resize:boolean; x:number; y:number; before:Bounds};
const clamp=(n:number,lo:number,hi:number)=>Math.max(lo,Math.min(n,hi));

function create(ws:Workspace,type:Tool,bounds:Bounds):Control {
    const {children,components,bindings}=ws.design;
    const names=new Set(bindings.map(b=>b.handler));
    function visit(items:Control[]) {
        for (const child of items) {
            names.add(child.name);
            if (child.children) visit(child.children);
        }
    }
    visit(children);
    for (const c of components??[]) names.add(c.name);
    const base=type[0].toLowerCase()+type.slice(1);
    let n=1;
    while (names.has(base+n)) n++;
    return {id:ws.id(),type,name:base+n,bounds,anchors:["left","top"],
            tabIndex:children.length,properties:{text:type==="Button"?"Button "+n:""}};
}

export function designer(active:()=>Workspace):Designer {
    const surface=new Canvas(40,0,0,460,320);
    let selected:Control|undefined, gesture:Gesture|undefined;
    let preview:Bounds|undefined, drop:Bounds|undefined, armed:Tool|undefined;
    let last:{id:string; x:number; y:number}|undefined;
    let sx=0,sy=0;
    let sizing:{x:number;y:number;w:number;h:number}|undefined;
    let extent:[number,number]|undefined;
    const width=()=>extent?.[0]??active().design.size[0];
    const height=()=>(extent?.[1]??active().design.size[1])-24;
    const refresh=()=>surface.invalidate();
    function restore(x:number,y:number) {
        cancel();
        sx=x;
        sy=y;
    }
    function constrain() {
        sx=clamp(sx,0,width()+36-surface.bounds.width);
        sy=clamp(sy,0,height()+60-surface.bounds.height);
    }
    function select(control?:Control) {
        selected=control;
        active().inspect(control);
        refresh();
    }
    function cancel() {
        sizing=extent=gesture=preview=drop=armed=last=undefined;
        refresh();
    }
    function place(type:Tool,x:number,y:number,commit:boolean) {
        const ws=active();
        x+=sx-12;
        y+=sy-36;
        const w=width(), h=height();
        drop=undefined;
        if (x>=0 && y>=0 && x<w && y<h && w>=40 && h>=24) {
            const cw=Math.min(w,type==="TextBox"?200:112),ch=Math.min(h,32);
            drop=[Math.min(x,w-cw),Math.min(y,h-ch),cw,ch];
            if (commit) {
                const bounds=drop;
                cancel();
                try {
                    const child=create(ws,type,bounds);
                    ws.design.children.push(child);
                    ws.changed();
                    select(child);
                    ws.status(child.name+" added");
                } catch (e) {
                    ws.status(String(e));
                }
            }
        }
        refresh();
    }

    function symbol(type:Tool|undefined,id:number,y:number) {
        const item=new Button(id,6,y,96,32,type??"Pointer");
        const icon=type==="TextBox"?SystemIcons.textBox:type==="Button"?SystemIcons.button:SystemIcons.pointer;
        item.accessibleName=item.text;
        item.hint=type?type+" · Drag to form or press Enter to insert":"Pointer · Select and move controls";
        item.enabled=false;
        item.onPaint=({graphics:g,focused,width,height})=>{
            const selected=item.enabled && armed===type;
            g.fillRect(0,0,width,height,focused?0xffffff:selected?0x88ccff:0x41536b);
            g.fillRect(2,2,width-4,height-4,selected?0x285482:0x25364b);
            g.icon(Math.floor((width-14)/2),Math.floor((height-14)/2),icon,item.enabled);
        };
        return item;
    }
    function tool(type:Tool,id:number,y:number):Canvas {
        const item=symbol(type,id,y);
        item.onKeyDown=e=>{
            if (!e.repeat && surface.visible && [28,57,96].includes(e.code))
                place(type,28,52,true);
        };
        let pressed=false;
        item.onPointerDown=e=>{
            if (e.code!==272 || !surface.visible) return;
            cancel();
            pressed=true;
            active().status("Drag "+type+" to the form");
        };
        function drag(e:PointerEvent,commit:boolean) {
            if (pressed && surface.visible) place(type,e.x+item.bounds.x-surface.bounds.x,
                                                      e.y+item.bounds.y-surface.bounds.y,commit);
        }
        item.onPointerMove=e=>drag(e,false);
        item.onPointerUp=e=>{
            if (pressed && surface.visible && e.inside) item.onClick?.({...e,type:"click"});
            else drag(e,true);
            pressed=false;
        };
        item.onPointerCancel=()=>{pressed=false;cancel();};
        item.onClick=()=>{
            if (!surface.visible) return;
            cancel();
            armed=type;
            active().status("Click the form to add "+type);
        };
        return item;
    }
    const pointer=symbol(undefined,43,82);
    pointer.onClick=cancel;
    const tools=[tool("TextBox",41,6),tool("Button",42,44),pointer];
    surface.onPaint=({graphics:g,form,width:vw,height:vh})=>{
        const ws=active();
        constrain();
        const w=width(),h=height();
        g.fillRect(0,0,vw,vh,0x101722);
        if (w<=0 || h<=0) return;
        const frame=g.viewport(9-sx,9-sy,w+6,h+30);
        frame.fillRect(0,0,w+6,h+30,0x607994);
        frame.fillRect(1,1,w+4,25,0x274c79);
        frame.text(9,18,ws.design.name,0xffffff);
        frame.text(Math.max(0,w-24),18,"×",0xffffff);
        const page=g.viewport(12-sx,36-sy,w,h);
        page.fillRect(0,0,w,h,0x192332);
        for (let y=8+16*Math.floor(sy/16);y<Math.min(h,sy+vh);y+=16)
            for (let x=8+16*Math.floor(sx/16);x<Math.min(w,sx+vw);x+=16)
                page.fillRect(x,y,1,1,0x495c75);
        g.fillRect(w+8-sx,h+32-sy,10,10,0x91d5ff);
        if (w+36>vw) g.fillRect(Math.floor(sx*vw/(w+36)),vh-4,Math.max(6,Math.floor(vw*vw/(w+36))),4,0x779bbb);
        if (h+60>vh) g.fillRect(vw-4,Math.floor(sy*vh/(h+60)),4,Math.max(6,Math.floor(vh*vh/(h+60))),0x779bbb);

        // Invoke only the stock painter with a local, clipped frame. No
        // project modules, event bindings or arbitrary properties run here.
        for (const c of ws.design.children) {
            const [x,y,cw,ch]=c===selected && preview ? preview : c.bounds;
            if (x>=w || y>=h || x+cw<=0 || y+ch<=0 || cw>0x7fffffff || ch>0x7fffffff) continue;
            const view=page.viewport(x,y,cw,ch);
            const control=c.type==="TextBox" ? new TextBox(1,0,0,cw,ch) :
                c.type==="Button" ? new Button(1,0,0,cw,ch) : new Label(1,0,0,cw,ch);
            control.text=typeof c.properties.text==="string" && c.properties.text || c.name;
            control.onPaint?.({type:"paint",graphics:view,form,source:control,
                               width:cw,height:ch,focused:c===selected});
            if (c===selected) view.fillRect(cw-10,ch-10,10,10,0x91d5ff);
        }
        if (drop) {
            const [x,y,cw,ch]=drop;
            page.fillRect(x,y,cw,ch,0x90cdff);
            page.fillRect(x+2,y+2,cw-4,ch-4,0x245680);
        }
    };

    surface.onPointerDown=e=>{
        if (e.code!==272) return;
        const x=e.x+sx-12,y=e.y+sy-36;
        if (x>=width()-4 && x<width()+6 && y>=height()-4 && y<height()+6) {
            cancel();
            select();
            sizing={x:e.x,y:e.y,w:width(),h:height()+24};
            return;
        }
        if (x<0 || y<0 || x>=width() || y>=height()) {select(); return;}
        if (armed) {
            place(armed,e.x,e.y,true);
            return;
        }
        const control=[...active().design.children].reverse().find(c=>{
            const [l,t,w,h]=c.bounds;
            return x>=l && y>=t && x<l+w && y<t+h;
        });
        select(control);
        if (!control) { last=undefined; return; }
        const [l,t,w,h]=control.bounds;
        gesture={control,x:e.x,y:e.y,before:control.bounds,resize:x>=l+w-10 && y>=t+h-10};
    };
    function move(e:PointerEvent) {
        if (sizing) {
            const w=clamp(sizing.w+e.x-sizing.x,100,4096);
            extent=[w,clamp(sizing.h+e.y-sizing.y,80,Math.min(4096,Math.floor(4194304/w)))];
            refresh();
            return;
        }
        if (!gesture) return;
        const dx=e.x-gesture.x,dy=e.y-gesture.y;
        if (!preview && Math.abs(dx)+Math.abs(dy)<3) return;
        const [x,y,w,h]=gesture.before;
        preview=gesture.resize ?
            [x,y,clamp(w+dx,40,width()-x),clamp(h+dy,24,height()-y)] :
            [clamp(x+dx,0,width()-w),clamp(y+dy,0,height()-h),w,h];
        refresh();
    }
    surface.onPointerMove=move;
    surface.onPointerCancel=cancel;
    surface.onPointerUp=e=>{
        const ws=active();
        if (sizing) {
            move(e);
            ws.design.size=extent!;
            cancel();
            ws.changed();
            select();
            return;
        }
        if (!gesture) return;
        move(e);
        const {control,resize}=gesture;
        gesture=undefined;
        if (preview) {
            control.bounds=preview;
            cancel();
            ws.changed();
            select(control);
        } else if (control.type==="Button" && !resize) {
            if (last?.id===control.id &&
                Math.abs(e.x-last.x)+Math.abs(e.y-last.y)<=6) {
                last=undefined;
                try { clickHandler(ws,control); } catch (error) { ws.status(String(error)); }
            } else {
                // Gultall wall time has whole-second granularity. Application
                // timers use the monotonic clock and expire with the form.
                const click=last={id:control.id,x:e.x,y:e.y};
                Application.timer(ws.form.peer,650,()=>{ if (last===click) last=undefined; });
            }
        } else last=undefined;
    };
    function scrollBy(x:number,y:number) {
        if (gesture || sizing) return;
        sx+=x; sy+=y;
        constrain();
        refresh();
    }
    surface.onWheel=e=>scrollBy(e.shift?-32*e.code:0,e.shift?0:-32*e.code);
    surface.onKeyDown=e=>{
        if (e.code===1) cancel();
        if (e.code===105 || e.code===106) scrollBy(e.code===105?-32:32,0);
        if (e.code===103 || e.code===108) scrollBy(0,e.code===103?-32:32);
    };
    return {surface,tools,select,run:()=>run(active()),refresh,restore,scroll:()=>[sx,sy]};
}
