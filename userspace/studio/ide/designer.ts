import {Application, Button, Canvas, Label, TextBox, type PointerEvent} from "./ui.js";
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

export function designer(ws:Workspace):Designer {
    const surface=new Canvas(1,0,0,ws.form.width,ws.form.height-24,3);
    let selected:Control|undefined, gesture:Gesture|undefined;
    let preview:Bounds|undefined, drop:Bounds|undefined, armed:Tool|undefined;
    let last:{id:string; x:number; y:number}|undefined;
    const width=()=>Math.min(ws.design.size[0],surface.bounds.width);
    const height=()=>Math.min(ws.design.size[1]-24,surface.bounds.height);
    const refresh=()=>{ if (ws.form.visible) surface.invalidate(); };
    function select(control?:Control) {
        selected=control;
        ws.inspect(control);
        refresh();
    }
    function cancel() {
        gesture=preview=drop=armed=last=undefined;
        refresh();
    }
    function place(type:Tool,x:number,y:number,commit:boolean) {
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

    function tool(type:Tool,id:number,y:number):Canvas {
        const item=new Button(id,10,y,148,36,type,1);
        let offset:[number,number]|undefined;
        item.onPointerDown=e=>{
            if (e.code!==272 || !ws.form.visible) return;
            cancel();
            const [tx,ty]=ws.toolbox.placement(),[fx,fy]=ws.form.placement();
            offset=[tx+item.bounds.x-fx,ty+item.bounds.y-fy];
            ws.status("Drag "+type+" to the form");
        };
        item.onPointerMove=e=>{
            if (offset) place(type,e.x+offset[0],e.y+offset[1],false);
        };
        item.onPointerUp=e=>{
            if (!offset) return;
            const [dx,dy]=offset;
            offset=undefined;
            if (!ws.form.visible) return;
            if (e.inside) {
                armed=type;
                ws.status("Click the form to add "+type);
                drop=undefined;
                refresh();
            } else place(type,e.x+dx,e.y+dy,true);
        };
        item.onPointerCancel=()=>{offset=undefined;cancel();};
        item.onClick=()=>{armed=type;ws.status("Click the form to add "+type);};
        return item;
    }
    const tools=[tool("TextBox",1,12),tool("Button",2,56),
        new Label(3,10,110,148,22,"Drag onto form"),
        new Label(4,10,136,148,22,"Resize at corner"),
        new Label(5,10,162,148,22,"Double-click to"),
        new Label(6,10,182,148,22,"edit button code")];

    surface.onPaint=({graphics:g,form})=>{
        const w=width(),h=height();
        if (w<=0 || h<=0) return;
        const page=g.clip(0,0,w,h);
        page.fillRect(0,0,w,h,0x192332);
        for (let y=8;y<h;y+=16)
            for (let x=8;x<w;x+=16) page.fillRect(x,y,1,1,0x495c75);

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
        const {x,y}=e;
        if (armed) {
            place(armed,x,y,true);
            return;
        }
        const control=[...ws.design.children].reverse().find(c=>{
            const [l,t,w,h]=c.bounds;
            return x>=l && y>=t && x<l+w && y<t+h;
        });
        select(control);
        if (!control) { last=undefined; return; }
        const [l,t,w,h]=control.bounds;
        gesture={control,x,y,before:control.bounds,resize:x>=l+w-10 && y>=t+h-10};
    };
    function move(e:PointerEvent) {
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
    surface.onKeyDown=e=>{if (e.code===1) cancel();};
    return {surface,tools,select,run:()=>run(ws),refresh};
}
