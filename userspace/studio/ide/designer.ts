import {Action,Application,Button,Canvas,Form,Panel,PopupMenu,TabControl,palette,
        type Graphics,type PointerEvent} from "./ui.js";
import type {Workspace, Designer} from "./contract.js";
import type {Component, Control} from "./project.js";
import {eventHandler} from "./handler.js";
import {editRows} from "./collection.js";
import {run} from "./run.js";
import {formStyle,arrange,container,contains,create,remove,size,sources,visual,type Item} from "./stock.js";
import {parent as ownerOf,setBounds,setFormSize,siblings} from "./geometry.js";
import {glyph,toolbox} from "./toolstrip.js";

type Bounds=Control["bounds"];
type Gesture={page?:number;control:Control; resize:boolean; x:number; y:number; before:Bounds; w:number; h:number};
const clamp=(n:number,lo:number,hi:number)=>Math.max(lo,Math.min(n,hi));

export function designer(active:()=>Workspace):Designer {
    const surface=new Canvas(40,0,0,460,320);
    surface.accessibleName="Form design and component tray";
    let group:Component[]=[];
    let drawing:{x:number;y:number;type:string}|undefined;
    let grid=0;
    const snap=(n:number,bypass:boolean)=>!grid || bypass?n:Math.round(n/grid)*grid;
    let selected:Component|undefined, gesture:Gesture|undefined;
    let preview:Bounds|undefined, drop:Bounds|undefined, armed:string|undefined;
    let last:{id:string; x:number; y:number}|undefined;
    let sx=0,sy=0,first=0;
    let sizing:{x:number;y:number;w:number;h:number}|undefined;
    let extent:[number,number]|undefined;
    const width=()=>extent?.[0]??active().design.size[0];
    const height=()=>(extent?.[1]??active().design.size[1])-24;
    const refresh=()=>surface.invalidate();
    const components=()=>active().design.components??[];
    const trayHeight=()=>components().length?34:0;
    const pageHeight=()=>Math.max(0,surface.bounds.height-trayHeight());
    const slots=()=>Math.max(1,Math.floor((surface.bounds.width-48)/120));
    const slotWidth=()=>Math.max(1,Math.floor((surface.bounds.width-48)/slots()));
    function trayScroll(index:number) {
        first=clamp(index,0,components().length-slots());
    }
    function restore(x:number,y:number) {
        cancel();
        sx=x;
        sy=y;
        first=0;
    }
    function constrain() {
        sx=clamp(sx,0,width()+36-surface.bounds.width);
        sy=clamp(sy,0,height()+60-pageHeight());
    }
    const pages=new WeakMap<Control,number>();
    function collection(c:Control,command?:string) {
        const ws=active();
        try {
            const index=editRows(ws,c,pages.get(c)??Number(c.properties.selectedIndex??0),command);
            if (index===undefined) return;
            if (c.type==="TabControl") pages.set(c,index);
            select(c);
        } catch (error) {ws.showError(String(error));}
    }
    const pageMenu=new PopupMenu(705,["Rename","Add","Duplicate","Remove","Up","Down"].map(text=>
        new Action({text,execute(){
            if (selected?.type==="TabControl" && visual(selected)) collection(selected,text);
        }})));
    function menu(x=0,y=0) {
        const b=surface.bounds;
        pageMenu.open(active().form,b.x+x,b.y+y);
    }
    function select(control?:Component,keep=false) {
        if (control && visual(control)) {
            let child=control;
            for (let p=ownerOf(active().design,child);p; p=ownerOf(active().design,child)) {
                if (p.type==="TabControl") pages.set(p,Number(child.properties.page??0));
                child=p;
            }
        }
        if (!keep) group=control?[control]:[];
        selected=control;
        if (selected && !visual(selected)) {
            const i=components().indexOf(selected);
            trayScroll(clamp(first,i-slots()+1,i));
        }
        active().inspect(control);
        refresh();
    }
    function cancel() {
        drawing=sizing=extent=gesture=preview=drop=armed=last=undefined;
        refresh();
    }
    const measures=new Map<string,number>();
    function items(g?:Graphics):Item[] {
        try {
            if (g) measures.clear();
            return arrange(active().design,width(),height(),(s,n,style)=>{
                const key=(style?.mono?"m":"s")+n+":"+s;
                if (g) measures.set(key,(style?g.styled(style):g).measureText(s,n));
                return measures.get(key)??0;
            },selected,preview,active().files,pages);
        } catch {
            // Invalid geometry or property data must not tear down Studio.
            return [];
        }
    }
    function added(child:Component) {
        cancel();
        const ws=active();
        ws.changed();
        select(child);
        ws.status(child.name+" added");
        if (ws.form instanceof Form) surface.focus();
    }
    function place(type:string,x:number,y:number,commit:boolean,bypass=false) {
        const ws=active();
        drop=undefined;
        const info=palette[type];
        if (info.nonvisual) {
            if (commit && x>=0 && y>=0 && x<surface.bounds.width && y<surface.bounds.height) {
                const c=create(ws,type);
                (ws.design.components??=[]).push(c);
                added(c);
            }
            return;
        }
        if (x<0 || y<0 || x>=surface.bounds.width || y>=pageHeight()) return refresh();
        x+=sx-12; y+=sy-36;
        const parent=container(items(),x,y);
        const area=parent?.inner??{x:0,y:0,width:width(),height:height()};
        if (!contains(area,x,y) || area.width<40 || area.height<24) return refresh();
        if (parent?.model.type==="Splitter" && (parent.model.children?.length??0)>=2) {
            if (commit) ws.status("Splitter already contains two controls");
            return refresh();
        }
        let [w,h]=size(type);
        if (drawing) {
            const dx=x-(drawing.x+sx-12),dy=y-(drawing.y+sy-36);
            if (Math.abs(dx)+Math.abs(dy)>=5) {
                w=Math.max(40,snap(Math.abs(dx),bypass));
                h=Math.max(24,snap(Math.abs(dy),bypass));
                x-=Math.max(0,dx); y-=Math.max(0,dy);
            }
        }
        const cw=Math.min(area.width,w),ch=Math.min(area.height,h);
        const left=clamp(snap(x-area.x,bypass),0,area.width-cw),top=clamp(snap(y-area.y,bypass),0,area.height-ch);
        drop=[area.x+left,area.y+top,cw,ch];
        if (!commit) return refresh();
        const model=create(ws,type);
        const siblings=parent?(parent.model.children??=[]):ws.design.children;
        const c:Control={...model,bounds:[left,top,cw,ch],anchors:["left","top"],tabIndex:siblings.length};
        if (parent?.model.type==="TabControl") c.properties.page=(parent.control as TabControl).selectedIndex;
        siblings.push(c);
        added(c);
    }
    function tool(type:string,id:number) {
        const pointer=type==="Pointer";
        const item=new Button(id,0,0,34,34,type);
        item.accessibleName=type;
        item.hint=pointer?"Pointer · Select and move controls":type+" · Drag to form or press Enter to insert";
        item.enabled=false;
        item.onPaint=({graphics:g,focused,width,height})=>{
            const chosen=item.enabled && (armed??"Pointer")===type;
            g.fillRect(0,0,width,height,focused?0xffffff:chosen?0x88ccff:0x41536b);
            g.fillRect(2,2,width-4,height-4,chosen?0x285482:0x25364b);
            glyph(g.viewport(8,8,18,18),type,item.enabled);
        };
        if (pointer) {
            item.onClick=cancel;
            return item;
        }
        function insert() {
            const target=items().find(i=>i.model===selected)?.inner;
            place(type,target?target.x-sx+18:28,target?target.y-sy+42:52,true);
        }
        let recent:object|undefined;
        item.onKeyDown=e=>{
            if (!e.repeat && surface.visible && [28,57,96].includes(e.code)) {
                insert();
            }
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
                                                      e.y+item.bounds.y-surface.bounds.y,commit,e.shift);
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
            if (palette[type].nonvisual) return place(type,0,0,true);
            cancel();
            if (recent) {recent=undefined;insert();return;}
            const token=recent={};
            Application.timer(active().form.peer,500,()=>{if (recent===token) recent=undefined;});
            armed=type;
            active().status("Click the form to add "+type);
        };
        return item;
    }
    const tools=toolbox(tool,refresh);
    function drawTray(g:Graphics,w:number) {
        trayScroll(first);
        g.fillRect(0,0,w,34,0x243549);
        g.text(6,22,"<",0xffffff);
        g.text(w-18,22,">",0xffffff);
        components().slice(first,first+slots()).forEach((c,i)=>{
            const width=slotWidth()-2;
            const view=g.viewport(24+i*slotWidth(),3,Math.max(width,0),28);
            view.fillRect(0,0,width,28,selected===c?0x295e98:0x162131);
            glyph(view.viewport(4,5,18,18),c.type);
            view.text(25,19,c.name,0xffffff,13);
        });
    }
    surface.onPaint=({graphics,form,width:vw,height:total})=>{
        const ws=active();
        constrain();
        const w=width(),h=height();
        const vh=Math.max(0,total-trayHeight());
        if (trayHeight()) drawTray(graphics.viewport(0,vh,vw,34),vw);
        const g=graphics.viewport(0,0,vw,vh);
        g.fillRect(0,0,vw,vh,0x101722);
        if (w<=0 || h<=0) return;
        const frame=g.viewport(9-sx,9-sy,w+6,h+30);
        frame.fillRect(0,0,w+6,h+30,0x607994);
        frame.fillRect(1,1,w+4,25,0x274c79);
        frame.clip(1,1,Math.max(0,w-27),25).text(9,18,ws.design.title??ws.projectName,0xffffff);
        frame.text(Math.max(0,w-24),18,"×",0xffffff);
        const page=g.viewport(12-sx,36-sy,w,h);
        page.fillRect(0,0,w,h,formStyle(ws.design).fill??0x192332);
        const step=grid||16;
        for (let y=step*Math.floor(sy/step);y<Math.min(h,sy+vh);y+=step)
            for (let x=step*Math.floor(sx/step);x<Math.min(w,sx+vw);x+=step)
                page.fillRect(x,y,1,1,0x495c75);
        g.fillRect(w+8-sx,h+32-sy,10,10,0x91d5ff);
        if (w+36>vw) g.fillRect(Math.floor(sx*vw/(w+36)),vh-4,Math.max(6,Math.floor(vw*vw/(w+36))),4,0x779bbb);
        if (h+60>vh) g.fillRect(vw-4,Math.floor(sy*vh/(h+60)),4,Math.max(6,Math.floor(vh*vh/(h+60))),0x779bbb);

        const placements=items(g);
        if (!placements.length && ws.design.children.some(c=>c.properties.visible!==false))
            page.text(6,18,"Check control layout and properties",0xffb299);
        for (const {model:c,control,bounds:b,clip,enabled} of placements) {
            const {x,y,width:cw,height:ch}=b;
            if (!clip.width || !clip.height || x>=sx+vw || y>=sy+vh || x+cw<=sx || y+ch<=sy) continue;
            const view=page.clip(clip.x,clip.y,clip.width,clip.height).viewport(x,y,cw,ch);
            if (control instanceof Panel || !control.onPaint || c.type==="Image") {
                view.fillRect(0,0,cw,ch,0x54708d);
                view.fillRect(1,1,Math.max(0,cw-2),Math.max(0,ch-2),0x1b2a3c);
                glyph(view.viewport(4,4,18,18),c.type);
                view.text(26,18,c.name,0xb1c7df,13);
            }
            try {
                if (cw<=4096 && ch<=4096) {
                    const graphics=control.paintGraphics(view,cw,ch);
                    control.onPaint?.({type:"paint",graphics,form,source:control,
                                       width:cw,height:ch,enabled,focused:c===selected});
                }
            } catch {view.text(4,16,"Invalid "+c.type,0xffb299);}
            ws.preview?.paint(view,c,ws.revision);
            if (group.includes(c)) {
                view.fillRect(0,0,5,5,0x91d5ff);
                view.fillRect(cw-10,ch-10,10,10,0x91d5ff);
            }
        }
        if (drop) {
            const [x,y,cw,ch]=drop;
            page.fillRect(x,y,cw,ch,0x90cdff);
            page.fillRect(x+2,y+2,cw-4,ch-4,0x245680);
        }
    };
    function editDefault(control:Component) {
        const ws=active();
        if (palette[control.type]?.group==="Commands" && control.type!=="Action")
            return ws.commands?.(control);
        const event=palette[control.type]?.events?.[0];
        if (!event) { ws.status(control.name+" has no default event"); return; }
        try { eventHandler(ws,control,event,true); } catch (error) { ws.status(String(error)); }
    }
    function click(control:Component,e:PointerEvent,page?:number) {
        if (page!==undefined && visual(control)) {
            pages.set(control,page);
            refresh();
        }
        const id=page===undefined?control.id:control.id+":"+page;
        if (last?.id===id && Math.abs(e.x-last.x)+Math.abs(e.y-last.y)<=6) {
            last=undefined;
            if (page!==undefined && visual(control)) collection(control,"Rename");
            else editDefault(control);
        } else {
            const token=last={id,x:e.x,y:e.y};
            Application.timer(active().form.peer,650,()=>{if (last===token) last=undefined;});
        }
    }
    surface.onPointerDown=e=>{
        if (e.code===273) {
            const x=e.x+sx-12,y=e.y+sy-36;
            const hit=items().reverse().find(p=>contains(p.clip,x,y));
            if (hit?.control instanceof TabControl) {
                select(hit.model);
                if (y-hit.bounds.y<hit.control.header)
                    pages.set(hit.model,Math.floor((x-hit.bounds.x)*hit.control.items.length/hit.bounds.width));
                menu(e.x,e.y);
            }
            return;
        }
        if (e.code!==272) return;
        if (trayHeight() && e.y>=pageHeight()) {
            if (e.x<24 || e.x>=surface.bounds.width-24) {
                trayScroll(first+(e.x<24?-1:1)); refresh();
            } else {
                const c=components()[first+Math.floor((e.x-24)/slotWidth())];
                select(c);
                if (c) click(c,e);
            }
            return;
        }
        const x=e.x+sx-12,y=e.y+sy-36;
        if (x>=width()-4 && x<width()+6 && y>=height()-4 && y<height()+6) {
            cancel();
            select();
            sizing={x:e.x,y:e.y,w:width(),h:height()+24};
            return;
        }
        if (x<0 || y<0 || x>=width() || y>=height()) {select(); return;}
        if (armed) {
            drawing={x:e.x,y:e.y,type:armed};
            place(armed,e.x,e.y,false,e.shift);
            return;
        }
        const placements=items();
        const hit=placements.reverse().find(p=>contains(p.clip,x,y));
        if (hit && e.ctrl) {
            last=undefined;
            if (group.includes(hit.model)) group=group.filter(c=>c!==hit.model);
            else {
                if (group.some(c=>!visual(c) || siblings(active().design,c)!==siblings(active().design,hit.model))) group=[];
                group.push(hit.model);
            }
            select(group.at(-1),true);
            return;
        }
        select(hit?.model,!!hit && group.includes(hit.model));
        if (!hit) { last=undefined; return; }
        const {model:control,parent,bounds:b}=hit;
        const page=hit.control instanceof TabControl && y-b.y<hit.control.header && hit.control.items.length?
            Math.floor((x-b.x)*hit.control.items.length/b.width):undefined;
        const area=placements.find(item=>item.control===parent)?.inner;
        const resize=x>=b.x+b.width-10 && y>=b.y+b.height-10;
        // Automatic container layouts own position and (except FlowPanel)
        // extent. Keep selection and double-clicks available in all modes.
        if ((parent && parent.mode!=="free" && !(parent.mode==="flow" && resize)) ||
            hit.control.align!=="none") {
            click(control,e,page);
            return;
        }
        gesture={control,page,x:e.x,y:e.y,before:control.bounds,resize,
                 w:area?.width??width(),h:area?.height??height()};
    };
    function move(e:PointerEvent) {
        if (drawing) return place(drawing.type,e.x,e.y,false,e.shift);
        if (sizing) {
            const w=clamp(snap(sizing.w+e.x-sizing.x,e.shift),100,4096);
            extent=[w,clamp(snap(sizing.h+e.y-sizing.y,e.shift),80,Math.min(4096,Math.floor(4194304/w)))];
            refresh();
            return;
        }
        if (!gesture) return;
        const dx=e.x-gesture.x,dy=e.y-gesture.y;
        if (!preview && Math.abs(dx)+Math.abs(dy)<3) return;
        const [x,y,w,h]=gesture.before;
        preview=gesture.resize ?
            [x,y,clamp(snap(w+dx,e.shift),40,gesture.w-x),clamp(snap(h+dy,e.shift),24,gesture.h-y)] :
            [clamp(snap(x+dx,e.shift),0,gesture.w-w),clamp(snap(y+dy,e.shift),0,gesture.h-h),w,h];
        refresh();
    }
    surface.onPointerMove=move;
    surface.onPointerCancel=cancel;
    surface.onPointerUp=e=>{
        const ws=active();
        if (drawing) {
            place(drawing.type,e.x,e.y,true,e.shift);
            cancel();
            return;
        }
        if (sizing) {
            move(e);
            setFormSize(ws.design,...extent!);
            cancel();
            ws.changed();
            select();
            return;
        }
        if (!gesture) return;
        move(e);
        const {control,resize,page}=gesture;
        gesture=undefined;
        if (preview) {
            for (const c of group.filter(visual)) if (c!==control) {
                const [x,y,w,h]=c.bounds;
                if (resize) setBounds(c,[x,y,clamp(w+preview[2]-control.bounds[2],1,width()),clamp(h+preview[3]-control.bounds[3],1,height())]);
                else setBounds(c,[x+preview[0]-control.bounds[0],y+preview[1]-control.bounds[1],w,h]);
            }
            setBounds(control,preview);
            cancel();
            ws.changed();
            select(control,true);
        } else if (!resize) click(control,e,page);
        else last=undefined;
    };
    function scrollBy(x:number,y:number) {
        if (gesture || sizing) return;
        sx+=x; sy+=y;
        constrain();
        refresh();
    }
    surface.onWheel=e=>{
        if (trayHeight() && e.y>=pageHeight()) {trayScroll(first-e.code);refresh();}
        else scrollBy(e.shift?-32*e.code:0,e.shift?0:-32*e.code);
    };
    surface.onKeyDown=e=>{
        if (e.code===1) cancel();
        if (gesture || sizing) return;
        const ws=active();
        if (selected?.type==="TabControl" && visual(selected) && !e.repeat) {
            if (e.shift && e.code===68) return menu();
            if (e.code===60) return collection(selected,"Rename");
            if (e.ctrl && [105,106].includes(e.code)) {
                const labels=selected.properties.items;
                if (Array.isArray(labels) && labels.length) {
                    const i=pages.get(selected)??Number(selected.properties.selectedIndex??0);
                    pages.set(selected,clamp(i+(e.code===105?-1:1),0,labels.length-1));
                    refresh();
                }
                return;
            }
        }
        if (selected && e.code===111 && !e.repeat) {
            if (group.map(item=>remove(ws.design,item)).some(Boolean)) {
                cancel();
                select();
                ws.changed();
            }
        } else if (selected && [28,96].includes(e.code) && !e.repeat) {
            editDefault(selected);
        } else if (e.code===104 || e.code===109) {
            const entries=sources(ws.design).slice(1) as Component[];
            if (!entries.length) return;
            const n=entries.length,i=selected?entries.indexOf(selected):-1;
            select(entries[(n+i+(e.code===104?-1:1))%n]);
        } else if (selected && visual(selected) && [103,105,106,108].includes(e.code)) {
            const n=e.ctrl?(grid||8):1;
            const delta=e.code===103 || e.code===105?-n:n;
            const k=(e.shift?2:0)+(e.code===103 || e.code===108?1:0) as 0|1|2|3;
            for (const c of group.filter(visual)) {
                const b:Bounds=[...c.bounds];
                b[k]=clamp(b[k]+delta,k>=2?1:0,4096);
                setBounds(c,b);
            }
            ws.changed();
            select(selected,true);
        } else if (e.code===105 || e.code===106) {
            const d=e.code===105?-1:1;
            if (selected && !visual(selected)) {
                const list=components(),i=list.indexOf(selected),j=clamp(i+d,0,list.length-1);
                if (e.ctrl && j!==i) {
                    list.splice(i,1);
                    list.splice(j,0,selected);
                    ws.changed();
                }
                select(list[j]);
            } else scrollBy(d*32,0);
        } else if (e.code===103 || e.code===108) scrollBy(0,e.code===103?-32:32);
    };
    return {surface,pageMenu,tools,select,collection,selection:()=>group.slice(),
        get grid(){return grid;},set grid(n:number){grid=n;refresh();},run:()=>run(active()),refresh,restore,scroll:()=>[sx,sy]};
}
