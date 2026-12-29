import {Application,Button,Canvas,ComboBox,TextBox,palette,type Rect} from "./ui.js";
import type {CodeEditor,Designer,EventChoice,Shell,Workspace} from "./contract.js";
import type {Component,Design} from "./project.js";
import {sources} from "./stock.js";
import {properties,type Field} from "./properties.js";
import {eventHandler,eventSource} from "./handler.js";

function events(ws:Workspace,item:Component|Design,choices?:EventChoice[]):Field[] {
    const {design:d}=ws;
    const info="type" in item?(Object.hasOwn(palette,item.type)?palette[item.type]:undefined):{events:["closing"]};
    const names=new Set(sources(d).map(c=>c.name));
    return (info?.events??[]).map(event=>{
        const binding=d.bindings.find(b=>b.source===item.id && b.event===event);
        const method=choices?.find(m=>m.name===binding?.handler);
        const warning=!!binding && !!choices && !method?.events.includes(event);
        const value=binding?.handler??"";
        const matches=(choices??[]).filter(m=>m.events.includes(event) && !names.has(m.name));
        return {name:event,value,group:"",warning,
            help:warning?(method?"Incompatible":"Missing")+" handler":
                binding?"Open handler or choose another":"Double-click to create, or select a handler below",
            choices:["(Unbound)",...matches.map(m=>m.name)],
            apply(name) {
                if (name==="(Unbound)") d.bindings=d.bindings.filter(b=>b!==binding);
                else if (binding) binding.handler=name;
                else d.bindings.push({source:item.id,id:ws.id(),event,handler:name});
            },
            open() {
                if (method) ws.edit(ws.path.slice(0,ws.path.lastIndexOf("/")+1)+d.module,method.offset);
                else eventHandler(ws,item,event,true);
            },
        };
    });
}

function categorize(fields:Field[],alphabetical:boolean):Field[] {
    if (alphabetical) return fields.sort((a,b)=>a.name<b.name?-1:a.name>b.name?1:0);
    const rows:Field[]=[];
    for (const group of ["Identity","Layout","Appearance","Behavior","Designer"]) {
        const list=fields.filter(f=>f.group===group);
        if (list.length) rows.push({name:group,group:"",help:"",value:""},...list);
    }
    return rows;
}

export function inspector(shell:Shell,designer:Designer,editor:CodeEditor) {
    const objects=new ComboBox(500,0,0,1,1);
    const props=new Button(501,0,0,1,1,"Props"),bindings=new Button(502,0,0,1,1,"Events");
    const mode=new Button(503,0,0,1,1);
    const grid=new Canvas(13,0,0,1,1);
    const entry=new TextBox(505,0,0,1,1),picker=new ComboBox(506,0,0,1,1);
    const apply=new Button(507,0,0,1,1,"Set"),open=new Button(508,0,0,1,1);
    const back=new Button(509,0,0,1,1,"Inspect in Design");
    const controls=[objects,props,bindings,mode,grid,entry,picker,apply,open,back];
    const row=20;
    let listing:(Component|Design)[]=[],rows:Field[]=[];
    let alphabetical=false,showEvents=false,boundOnly=false;
    let index=0,top=0,sequence=0,previous:Field|undefined;
    let active:Workspace|undefined,selection="";
    objects.accessibleName="Select component";
    entry.accessibleName="Property value";
    picker.accessibleName="Choose a value";
    for (const c of controls) {c.fontSize=13;c.visible=false;}
    grid.accessibleName="Properties and events";
    back.onClick=()=>shell.execute("design");
    objects.onChange=()=>{
        const obj=listing[objects.selectedIndex];
        if (obj) designer.select("type" in obj?obj:undefined);
    };
    props.onClick=()=>{showEvents=false;sync();};
    bindings.onClick=()=>{showEvents=true;sync();};
    mode.onClick=()=>{
        if (showEvents) boundOnly=!boundOnly;
        else alphabetical=!alphabetical;
        sync();
    };
    function page() {return Math.max(1,Math.floor(grid.height/row));}
    function invalidate() {if (shell.owner.visible) grid.invalidate();}
    function reveal() {
        top=Math.max(0,Math.min(top,Math.max(0,rows.length-page())));
        if (index<top) top=index;
        if (index>=top+page()) top=index-page()+1;
        if (top && rows[top-1]?.help==="" && index===top && page()>1) top--;
    }
    function select(i:number,focus=false) {
        index=Math.max(0,i);
        const field=rows[index];
        reveal();
        const choices=field?.choices;
        picker.items=choices??[];
        picker.selectedIndex=choices && !field.mixed?choices.indexOf(field.value):-1;
        if (showEvents && field && !field.value) picker.selectedIndex=0;
        picker.topIndex=0;
        entry.text=field && !field.mixed && !choices?field.value:"";
        entry.select(0,Array.from(entry.text).length);
        entry.hint=picker.hint=field?.help??"";
        open.text=showEvents?(field?.value?"Go":"+"):"…";
        open.hint=showEvents?(field?.value?"Open handler":"Create handler"):"Edit "+field?.name;
        invalidate();
        if (!field || !focus) return;
        shell.status(field.name+" • "+field.help);
        if (field.apply && !choices) entry.focus();
        else if (!field.apply && field.open) shell.attempt(field.open);
    }
    function sync() {
        const token=++sequence;
        previous=undefined;
        active=shell.checked("design")?shell.workspace():undefined;
        if (!active) {listing=[];rows=[];return;}
        const ws=active,items=designer.selection();
        const item=items[0]??ws.design;
        listing=sources(ws.design);
        objects.items=listing.map(c=>c.name+"  ·  "+("type" in c?c.type:"Form"));
        if (items.length>1) objects.items.push(items.length+" selected");
        objects.selectedIndex=items.length>1?listing.length:listing.indexOf(item);
        objects.topIndex=0;
        bindings.enabled=items.length<=1;
        if (!bindings.enabled) showEvents=false;
        props.enabled=showEvents;
        if (showEvents) bindings.enabled=false;
        mode.text=showEvents?(boundOnly?"All":"Bound"):(alphabetical?"Group":"A-Z");
        mode.hint=showEvents?"Toggle bound events only":"Toggle grouped and alphabetical order";
        const key=JSON.stringify([ws.path,item.id,items.length,showEvents,alphabetical]);
        const before=key===selection?rows[index]?.name:undefined;
        selection=key;
        function display(fields:Field[]) {
            rows=fields;
            const at=rows.findIndex(f=>f.name===before);
            select(at>=0?at:rows.findIndex(f=>f.help));
        }
        if (!showEvents) return display(categorize(properties(ws,designer,editor),alphabetical));
        const source=eventSource(ws.design,item);
        if (!source) return display([]);
        const list=(choices?:EventChoice[])=>events(ws,source,choices).filter(f=>!boundOnly || f.value).map(f=>{
            if (source!==item) f.help="Shared Action "+source.name+" • "+f.help;
            return f;
        });
        display(list());
        if (rows.length) editor.inspectHandlers(source,choices=>{
            if (token!==sequence) return;
            const name=rows[index]?.name;
            rows=list(choices);
            select(rows.findIndex(f=>f.name===name));
            ws.status("Choose a compatible handler, or double-click an event");
        });
    }
    function commit() {
        const field=rows[index],ws=active;
        if (!ws || !field?.apply) return;
        const value=field.choices?picker.items[picker.selectedIndex]:entry.text;
        if (value===undefined) {shell.status("Select a value first");return;}
        shell.attempt(()=>{
            field.apply!(value);
            if (!showEvents && field.name==="name") return;
            if (showEvents || field.name!=="grid") ws.changed();
            designer.refresh();
            sync();
            grid.focus();
        });
    }
    const key=entry.onKeyDown;
    entry.onKeyDown=e=>{
        if (e.code===28 || e.code===96) commit();
        else if (e.code===1) {select(index);grid.focus();}
        else key(e);
    };
    apply.onClick=commit;
    open.onClick=()=>{const f=rows[index];if (f?.open) shell.attempt(f.open);};
    grid.onPaint=({graphics:g,width:w,height:h,focused})=>{
        g.fillRect(0,0,w,h,0x182433);
        const split=Math.floor(w*(showEvents?.41:.5));
        if (!rows.length) g.text(6,15,boundOnly?"No bound events":"No events",0xa2b4c6,13);
        for (let j=0;j<page();j++) {
            const i=top+j,field=rows[i],y=j*row;
            if (!field) break;
            const {name,value,mixed,warning}=field;
            if (!field.help) {
                g.fillRect(0,y,w,row-1,0x354960);
                g.text(5,y+15,name,0xaad9fc,13);
                continue;
            }
            if (index===i) g.fillRect(0,y,w,row-1,focused?0x235da1:0x204571);
            g.clip(0,y,split,row).text(4,y+15,name,0xf3f7ff,13);
            const label=mixed?"(mixed)":showEvents && !value?"(unbound)":(warning?"! ":"")+value;
            if (field.swatch!==undefined) g.fillRect(split+3,y+4,12,12,field.swatch);
            const prefix=field.origin && !mixed?field.origin==="Local"?"• ":field.origin==="Inherited"?"↑ ":"":"";
            g.text(split+(field.swatch===undefined?4:18),y+15,prefix+label,mixed || (showEvents && !value)?0xaac4de:warning?0xff9786:0xffeaab,13);
            g.line(split,y,split,y+row-1,0x3a4b62);
        }
        if (rows.length>page()) {
            const start=Math.floor(top*h/rows.length);
            g.fillRect(w-3,start,3,Math.max(2,Math.floor(page()*h/rows.length)),0x81afdd);
        }
    };
    grid.hintAt=(_,y)=>{
        const f=rows[top+Math.floor(y/row)];
        return f?.help?f.name+(f.value?" = "+(f.mixed?"(mixed)":f.value):"")+" • "+f.help:"";
    };
    grid.onPointerDown=e=>{
        const i=top+Math.floor(e.y/row),f=rows[i];
        if (e.code!==272 || !f?.help) return;
        if (showEvents && previous===f) {
            previous=undefined;
            shell.attempt(f.open!);
        } else {
            select(i,true);
            if (showEvents) {
                previous=f;
                Application.timer(shell.owner.peer,500,()=>{if (previous===f) previous=undefined;});
            }
        }
    };
    grid.onWheel=e=>{top=Math.max(0,Math.min(rows.length-page(),top-e.code));invalidate();};
    grid.onKeyDown=e=>{
        if ([28,96].includes(e.code)) {
            const f=rows[index];
            if (f?.open) shell.attempt(f.open);
            else if (f?.choices) picker.focus();
            else select(index,true);
        } else if ([103,108,104,109,102,107].includes(e.code)) {
            const step=[103,104,107].includes(e.code)?-1:1;
            const distance=e.code===104 || e.code===109?page():1;
            let i=e.code===102?0:e.code===107?rows.length-1:Math.max(0,Math.min(rows.length-1,index+step*distance));
            while (rows[i] && !rows[i].help) i+=step;
            if (rows[i]) {select(i);shell.status(rows[i].help);}
        }
    };
    function layout({x,y,width:w,height:h}:Rect) {
        for (const c of controls) c.visible=false;
        if (!w || !h) return;
        const place=(c:Canvas,left:number,down:number,width:number,height=24)=>{
            c.visible=true;
            c.setBounds(x+left,y+down,width,height);
        };
        if (!active) {
            if (shell.enabled("design")) place(back,0,0,w,Math.min(h,25));
            return;
        }
        if (w<80) { place(grid,0,0,w,h);return; }
        const first=h>=94?24:0;
        if (first) place(objects,0,0,w);
        const second=h>=70?24:0;
        const third=Math.floor(w/3);
        if (second) {
            place(props,0,first,third);
            place(bindings,third,first,third);
            place(mode,2*third,first,w-2*third);
        }
        const base=h>=46?h-25:h;
        place(grid,0,first+second,w,base-first-second);
        top=Math.max(0,Math.min(rows.length-page(),top));
        const f=rows[index];
        if (!f || base===h) return;
        const edge=f.open?w-34:w;
        if (f.open) place(open,edge,base,34);
        if (f.apply) {
            place(f.choices?picker:entry,0,base,edge-36);
            place(apply,edge-36,base,36);
        }
    }
    return {controls,sync,layout};
}
