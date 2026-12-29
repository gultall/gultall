import {Button,Canvas,SystemIcons,TextBox,type KeyEvent,type PointerEvent} from "./ui.js";
import {doubleClick} from "./chooser.js";
import type {Workspace,Designer} from "./contract.js";
import type {Component} from "./project.js";
import {eventHandler} from "./handler.js";
import {create,lookup} from "./stock.js";
import {chooseItem,actionChoices} from "./resources.js";

type Group={text:string;items:string[]};
const row=25,empty="Type Here";

// Edit above the live design surface, keeping the tray and inspector
// reachable. No menu views or handlers from the project are constructed.
export function menuEditor(designer:Designer) {
    const surface=new Canvas(701,0,0,1,1);
    const field=new TextBox(702,0,0,1,1);
    const bind=new Button(703,0,0,1,1,"Bind…"),done=new Button(704,0,0,1,1,"Done");
    const controls=[surface,field,bind,done];
    surface.accessibleName="Menu items";
    field.accessibleName="Command caption";
    bind.hint="Use an existing Action";
    let ws:Workspace,target:Component;
    let groups:Group[]=[],column=0,index=-1,left=0,top=0;
    let origin:{index:number;column:number}|undefined;
    let click:(key?:string)=>void;
    const menu=()=>target.type==="MenuBar";
    const items=()=>groups[column]?.items??[];
    const action=()=>lookup(ws.design,items()[index]);
    const current=()=>surface.visible && lookup(ws.design,target.id)===target;
    function hide() {
        controls.forEach(c=>c.visible=false);
        origin=undefined;
    }
    hide();

    function layout(x:number,y:number,width:number,height:number) {
        const w=Math.max(0,Math.min(430,width-24)),h=Math.max(0,Math.min(270,height-76));
        const bw=Math.min(70,Math.floor(w/3));
        const cx=x+12,cy=y+36;
        surface.setBounds(cx,cy,w,Math.max(0,h-30));
        field.setBounds(cx,cy+h-28,w-2*bw,28);
        bind.setBounds(cx+w-2*bw,cy+h-28,bw,28);
        done.setBounds(cx+w-bw,cy+h-28,bw,28);
    }
    const rows=()=>Math.max(1,Math.floor(surface.height/row)-1);
    const columns=()=>Math.max(1,Math.floor(surface.width/108));
    const cell=()=>Math.max(1,Math.floor(surface.width/columns()));
    function select(col:number,i:number,edit=false) {
        if (!current()) return hide();
        column=Math.min(Math.max(0,col),menu()?groups.length:0);
        index=groups[column]?Math.min(items().length,Math.max(menu()?-1:0,i)):-1;
        left=Math.max(0,Math.min(left,column),column-columns()+1);
        top=Math.max(0,Math.min(top,index),index-rows()+1);
        const item=action();
        const label=index<0?groups[column]?.text:item?.properties.text;
        field.text=typeof label==="string"?label:empty;
        field.select(0,Array.from(field.text).length);
        bind.enabled=index>=0 && actionChoices(ws.design).length>0;
        designer.select(item??target);
        surface.invalidate();
        if (edit) field.focus();
    }
    function changed() {
        target.properties.items=menu()?groups:groups[0].items;
        ws.changed();
    }
    function commit() {
        const text=field.text.trim();
        if (!current() || !text || text===empty) return;
        if (index<0) {
            if (groups[column]) groups[column].text=text;
            else groups.push({text,items:[]});
        } else {
            let a=action();
            if (!a) {
                a=create(ws,"Action");
                (ws.design.components??=[]).push(a);
                items()[index]=a.id;
            }
            a.properties.text=text;
        }
        changed();
        select(column,index+1,true);
    }
    function handler() {
        if (!current()) return;
        const a=action();
        if (!a) return select(column,index,true);
        hide();
        try {eventHandler(ws,a,"execute",true);}
        catch (e) {ws.showError(String(e));}
    }
    function move(col:number,i:number) {
        if (!current()) return;
        if (index<0 && i<0 && groups[column] && col>=0 && col<groups.length) {
            groups.splice(col,0,groups.splice(column,1)[0]);
        } else if (index>=0 && col===column && items()[index] && i>=0 && i<items().length) {
            items().splice(i,0,items().splice(index,1)[0]);
        } else return;
        changed();
        select(col,i);
    }

    function open(host:Workspace,item:Component) {
        ws=host;
        target=item;
        const entries=item.properties.items??[];
        if (!Array.isArray(entries) || (menu() && !entries.every(g=>typeof g?.text==="string" && Array.isArray(g.items))))
            throw Error("Invalid menu items");
        groups=menu()?entries:[{text:target.name,items:entries}];
        click=doubleClick(ws.owner,handler);
        left=top=0;
        controls.forEach(c=>c.visible=true);
        select(0,menu()?-1:0,!entries.length);
        if (entries.length) surface.focus();
        ws.status("Enter edits • Ctrl+arrows or drag to reorder • Del unlinks • Esc closes");
    }
    function close() {
        hide();
        designer.surface.focus();
        designer.refresh();
    }
    done.onClick=close;
    bind.onClick=()=>{
        if (!current()) return hide();
        const id=chooseItem(ws.owner,"Bind Action",actionChoices(ws.design),action()?.id);
        if (!id) return;
        items()[index]=id;
        changed();
        select(column,index);
        surface.focus();
    };

    function key(e:KeyEvent):boolean {
        if (!surface.visible || !controls.includes(ws.owner.activeControl!)) return false;
        if (!current()) { hide(); return false; }
        if (e.code===1) close();
        else if (e.code===28 || e.code===96) {
            if (ws.owner.activeControl===field) commit();
            else if (ws.owner.activeControl===surface) handler();
            else return false;
        } else if (ws.owner.activeControl!==surface) return false;
        else if (e.code===111) {
            if (index<0) groups.splice(column,1);
            else items().splice(index,1);
            changed();
            select(column,index);
        } else if (e.code===60) select(column,index,true);
        else if ([103,105,106,108].includes(e.code)) {
            const d=e.code===103 || e.code===105?-1:1;
            const horizontal=e.code===105 || e.code===106;
            const col=horizontal?column+d:column,i=horizontal?-1:index+d;
            if (e.ctrl) move(col,i);
            else select(col,i);
        } else return false;
        return true;
    }
    function hit({x,y}:PointerEvent) {
        return y<row?{column:left+Math.floor(x/cell()),index:-1}:
            {column,index:top+Math.floor(y/row)-1};
    }
    surface.onPointerDown=e=>{
        if (e.code!==272 || !current()) return;
        const h=hit(e);
        if (h.column>groups.length || h.index>items().length) return;
        select(h.column,h.index);
        origin={column,index};
    };
    surface.onPointerCancel=()=>{origin=undefined;};
    surface.onPointerUp=e=>{
        if (!origin || !current()) return;
        const h=hit(e),start=origin;
        origin=undefined;
        if (e.inside===false || e.code!==272) return;
        if (h.column!==start.column || h.index!==start.index) move(h.column,h.index);
        else if (index<0 || !action()) select(column,index,true);
        else click(column+"/"+index);
    };
    surface.onWheel=e=>{select(column,index+(e.code>0?-1:1));};
    surface.onPaint=({graphics:g,width:w,height:h})=>{
        g.fillRect(0,0,w,h,0x182333);
        if (!current()) return;
        for (let i=left;i<Math.min(groups.length+(menu()?1:0),left+columns());i++) {
            const view=g.viewport((i-left)*cell(),0,cell(),row);
            view.fillRect(0,0,cell(),row,i===column?0x22549b:0x334760);
            view.text(7,17,groups[i]?.text??empty,groups[i]?0xffffff:0xbed7f6,14);
        }
        if (!groups[column]) return;
        const ids=items();
        for (let i=top;i<Math.min(ids.length+1,top+rows());i++) {
            const item=lookup(ws.design,ids[i]);
            const view=g.viewport(0,(i-top+1)*row,w,row);
            if (i===index) view.fillRect(0,0,w,row,0x22549b);
            const icon=SystemIcons[item?.properties.icon as keyof typeof SystemIcons];
            if (typeof icon==="number") view.icon(6,5,icon);
            view.text(26,17,String(item?.properties.text??(i===ids.length?empty:"Missing Action")),
                      item?0xffffff:0xb0cded,14);
            if (item?.properties.shortcut) view.text(w-100,17,String(item.properties.shortcut),0xbed7f6,13);
        }
    };
    return {open,controls,hide,key,layout};
}
