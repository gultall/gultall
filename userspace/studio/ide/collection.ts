import {dispatchShortcut,editingActions,Button,Form,ListBox,MessageBox,TextBox,ComboBox} from "./ui.js";
import type {Workspace} from "./contract.js";
import type {Control} from "./project.js";
import {sources} from "./stock.js";

// A row's identity survives edits to its caption, including duplicate captions.
// Keep original indices until OK so a cancelled edit needs no rollback.
type Row={text:string;original?:number;copy?:boolean};
export function applyRows(ws:Workspace,c:Control,rows:Row[],initial?:Row) {
    const p=c.properties;
    const index=initial?rows.indexOf(initial):-1;
    if (c.type==="TabControl") {
        if (!rows.length) throw Error("Keep at least one page");
        const names=new Set(sources(ws.design).map(x=>x.name));
        const bindings=ws.design.bindings.slice();
        for (const b of bindings) names.add(b.handler);
        const removed=new Set<string>();
        function discard(child:Control) {
            removed.add(child.id);
            child.children?.forEach(discard);
        }
        function duplicate(child:Control):Control {
            const id=ws.id();
            let n=1;
            while (names.has(child.name+n)) n++;
            names.add(child.name+n);
            for (const b of ws.design.bindings) if (b.source===child.id)
                bindings.push({...b,id:ws.id(),source:id});
            const copy:Control=JSON.parse(JSON.stringify({...child,children:undefined}));
            copy.id=id;
            copy.name+=n;
            if (child.children) copy.children=child.children.map(duplicate);
            return copy;
        }
        const children:Control[]=[],pages=new Map<Control,number>();
        for (const child of c.children??[]) {
            const old=child.properties.page??0;
            const next=rows.findIndex(r=>!r.copy && r.original===old);
            if (next<0) discard(child);
            else {children.push(child);pages.set(child,next);}
        }
        rows.forEach((r,i)=>{
            if (!r.copy) return;
            for (const child of c.children??[]) if ((child.properties.page??0)===r.original) {
                const copy=duplicate(child);
                copy.properties.page=i;
                // Keep the original traversal order independent of stacking.
                children.push(copy);
            }
        });
        for (const [child,page] of pages) if ((child.properties.page??0)!==page) child.properties.page=page;
        if (c.children && (children.length!==c.children.length || removed.size)) {
            children.slice().sort((a,b)=>a.tabIndex-b.tabIndex).forEach((child,i)=>child.tabIndex=i);
            c.children=children;
        }
        ws.design.bindings=bindings.filter(b=>!removed.has(b.source));
    }
    if (c.type==="ListView" || c.type==="DataGrid") {
        // The painter uses the original row number for implicit image slots.
        const images=Array.isArray(p.imageIndices)?p.imageIndices:[];
        if (images.length || rows.some((r,i)=>r.original!==undefined && r.original!==i))
            p.imageIndices=rows.map((r,i)=>r.original===undefined?i:images[r.original]??r.original);
    }
    p.items=rows.map(r=>r.text);
    p.selectedIndex=index<0 && c.type==="TabControl"?0:index;
}

export function editRows(ws:Workspace,c:Control,active:number,command?:string) {
    const tabs=c.type==="TabControl",p=c.properties;
    const labels=p.items??[];
    if (!Array.isArray(labels) || labels.some(x=>typeof x!=="string")) throw Error("Invalid list");
    if (tabs && c.children?.some(child=>{
        const page=child.properties.page??0;
        return typeof page!=="number" || !Number.isInteger(page) || page<0 || page>=Math.max(1,labels.length);
    })) throw Error("Check child pages before editing this list");
    const captions=tabs && !labels.length?["Page 1"]:labels;
    const rows:Row[]=captions.map((text,original)=>({text,original}));
    const initial=rows[Number(p.selectedIndex??(tabs?0:-1))];
    const original=rows.map(row=>row.text);
    const dialog=new Form(tabs?"Tab pages":"Edit items",440,370);
    dialog.nativeMenu=false;
    const list=new ListBox(1,10,10,420,180);
    const column=new ComboBox(3,310,200,120,30);
    const columns=c.type==="ListView" || c.type==="DataGrid"?
        Math.max(1,Math.min(128,Math.floor(Number(p.columns??(c.type==="DataGrid"?2:1))))):1;
    class CellEditor extends TextBox {
        override replaceSelection(text:string) {
            // A pasted tab must never replace or shift an adjacent column.
            super.replaceSelection(columns>1?text.replace(/\t/g," "):text);
        }
    }
    const field=new CellEditor(2,10,200,292,30);
    column.items=Array.from({length:columns},(_,i)=>"Column "+(i+1));
    column.selectedIndex=0;
    column.visible=columns>1;
    field.accessibleName=tabs?"Page caption":"Item text";
    list.accessibleName="Items";
    const buttons:Button[]=[];
    function button(text:string,x:number,y:number,action:()=>void) {
        const b=new Button(4+buttons.length,x,y,80,30,text);
        b.onClick=action;
        buttons.push(b);
        return b;
    }
    const add=button("Add",10,244,()=>change("Add"));
    const del=button("Remove",95,244,()=>change("Remove"));
    const copy=button("Duplicate",180,244,()=>change("Duplicate"));
    const up=button("Up",265,244,()=>change("Up"));
    const down=button("Down",350,244,()=>change("Down"));
    const ok=button("OK",265,294,()=>dialog.close("ok"));
    button("Cancel",350,294,()=>dialog.close());
    let i=0;
    function select(at:number) {
        i=Math.min(Math.max(0,at),rows.length-1);
        list.selectedIndex=i;
        list.topIndex=Math.max(0,Math.min(list.topIndex,i),i-6);
        list.items=rows.map(r=>(r===initial?"• ":"")+(r.text.replace(/\t/g,"  |  ")||"(empty)"));
        field.enabled=copy.enabled=i>=0;
        del.enabled=rows.length>(tabs?1:0);
        ok.enabled=!tabs || rows.length>0;
        up.enabled=i>0;
        down.enabled=i>=0 && i<rows.length-1;
        const text=rows[i]?.text??"";
        field.text=columns>1?text.split("\t")[column.selectedIndex]??"":text;
        field.select(0,Array.from(field.text).length);
        if (dialog.visible) list.invalidate();
    }
    field.onChange=()=>{
        const row=rows[i];
        if (!row) return;
        const cells=row.text.split("\t");
        cells[column.selectedIndex]=field.text;
        row.text=columns>1?cells.join("\t"):field.text;
        list.items[i]=(row===initial?"• ":"")+(row.text.replace(/\t/g,"  |  ")||"(empty)");
        list.invalidate();
    };
    column.onChange=()=>select(i);
    list.onChange=()=>select(list.selectedIndex);
    function change(action:string) {
        const r=rows[i];
        if (action==="Add") {
            rows.push({text:tabs?"Page "+(rows.length+1):""});
            select(rows.length-1);
        } else if (!r) return;
        else if (action==="Duplicate") {
            rows.splice(i+1,0,{...r,copy:true});
            select(i+1);
        } else if (action==="Remove") {
            if (!del.enabled) return;
            if (tabs && c.children?.some(child=>(child.properties.page??0)===r.original) &&
                MessageBox.show(dialog.visible?dialog:ws.owner,"Remove this page and its controls?",{buttons:"yesNo",icon:"warning"})!=="yes") return;
            rows.splice(i,1);
            select(i);
        } else if (action==="Up" || action==="Down") {
            const j=i+(action==="Up"?-1:1);
            if (!rows[j]) return;
            [rows[i],rows[j]]=[rows[j],rows[i]];
            select(j);
            return;
        }
        if (!dialog.visible) return;
        if (field.enabled) field.focus();
        else add.focus();
    }
    const edits=Object.values(editingActions(dialog,error=>ws.status(String(error))));
    dialog.onKeyDown=e=>{
        if (dialog.activeControl===field && dispatchShortcut(edits,e)) return true;
        if (e.code===1) dialog.close();
        else if (e.ctrl && [103,108].includes(e.code)) change(e.code===103?"Up":"Down");
        else if (e.code===110) change("Add");
        else if (e.code===111 && dialog.activeControl===list) change("Remove");
        else if (e.code===28 && dialog.activeControl===list && field.enabled) field.focus();
        else if (e.code===28 && dialog.activeControl===field && ok.enabled) dialog.close("ok");
        else return false;
        return true;
    };
    dialog.controls=[list,field,column,...buttons];
    select(active);
    if (command) {change(command);dialog.controls=[field,list,column,...buttons];}
    if (dialog.showModal(ws.owner)!=="ok") return;
    if (rows.length===labels.length && rows.every((r,i)=>!r.copy && r.original===i && r.text===original[i])) return i;
    applyRows(ws,c,rows,initial);
    ws.changed();
    return i;
}
