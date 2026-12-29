import {appearanceFields} from "./appearance.js";
import {DatePicker,TimePicker,palette,appearanceDefaults} from "./ui.js";
import {validFormTitle,type Component,type Control} from "./project.js";
import type {Workspace,Designer,CodeEditor} from "./contract.js";
import {visual} from "./stock.js";
import {alignControls,arrangements,parent,parents,reparent,setBounds,setFormSize,siblings,tabOrder} from "./geometry.js";

export type Field={
    name:string;
    group:string;
    help:string;
    value:string;
    mixed?:boolean;
    choices?:string[];
    apply?:(value:string)=>void;
    open?:()=>void;
    warning?:boolean;
    origin?:string;
    swatch?:number;
};

const edges=["left","top","right","bottom"];
const options:Record<string,string[]>={
    align:["none",...edges,"client"],kind:["rectangle","ellipse","line"],
};
const help:Record<string,string>={
    name:"Rename the field and update TypeScript references",
    text:"Text displayed by the control",
    grid:"Snap to a pixel interval, or 0 for off. Hold Shift to bypass",
    anchors:"Comma-separated edges held fixed on resize (left, top, right, bottom)",
    tabIndex:"Keyboard traversal position within this parent, starting at 0",
    tabStop:"Include in keyboard traversal",
    parent:"Move into this container at its top left",
    arrange:"Align to the first selected control or distribute three or more",
    align:"Dock to a free edge or fill the remaining client area",
    autoSize:"Use preferred size instead of explicit dimensions",
    page:"Index of the containing tab, starting at 0",
    accessibleName:"Descriptive name for assistive technology",
    fontSize:"Font size in pixels (8 to 64)",
    color:"RGB number, for example 0x22549b",
    interval:"Milliseconds between ticks",
    items:"Edit captions and order",
    nodes:'JSON tree, e.g. [{"text":"Root"}]',
    imageIndices:"JSON list of image numbers",
    visible:"Show at runtime. Hidden items remain in the object list",
    enabled:"Accept input at runtime",
    selectedIndex:"Selected item, starting at 0",
    margin:"Outside spacing in pixels",padding:"Inside spacing in pixels",
};
const category=(k:string)=>["text","name","action","resource","icon"].includes(k)?"Identity":
    ["width","height","align","autoSize","margin","padding","page","position","columns","horizontal","vertical",
        "minWidth","minHeight","maxWidth","maxHeight"].includes(k)?"Layout":
    ["fontSize","color","kind","visible"].includes(k)?"Appearance":"Behavior";

function integer(input:string,min=0,max=4096) {
    const n=Number(input);
    if (!input.trim() || !Number.isSafeInteger(n) || n<min || n>max)
        throw Error("Enter a whole number from "+min+" to "+max);
    return n;
}
function tree(nodes:unknown):boolean {
    return Array.isArray(nodes) && nodes.every(n=>n && typeof n.text==="string" &&
        (n.expanded===undefined || typeof n.expanded==="boolean") && (n.children===undefined || tree(n.children)));
}
function parse(item:Component,key:string,value:string) {
    const defaults=palette[item.type].properties,expected=defaults[key];
    if (Array.isArray(expected)) {
        const list=JSON.parse(value);
        if (!Array.isArray(list) || !(key==="nodes"?tree(list):key==="imageIndices"?
            list.every(n=>Number.isSafeInteger(n) && n>=-1):list.every(s=>typeof s==="string")))
            throw Error("Invalid list for "+key);
        return list;
    }
    if (typeof expected==="boolean") return value==="true";
    if (typeof expected==="number") {
        const range=["minimum","maximum","value","step"].includes(key);
        const min=["interval","step","columns"].includes(key)?1:
            range?-0x7fffffff:key==="selectedIndex"?-1:0;
        const max=key==="color"?0xffffff:range || key==="interval"?0x7fffffff:4096;
        const n=integer(value,min,max);
        const p={...defaults,...item.properties,[key]:n} as Record<string,number>;
        if ((p.maxWidth && p.minWidth>p.maxWidth) || (p.maxHeight && p.minHeight>p.maxHeight)
            || p.minimum>p.maximum) throw Error("Maximum must allow the minimum");
        return n;
    }
    if (key==="value" && item.type==="DatePicker") new DatePicker(1,0,0,1,1).value=value;
    if (key==="value" && item.type==="TimePicker") new TimePicker(1,0,0,1,1).value=value;
    if (key==="text" && item.type==="Memo") {
        const text=JSON.parse(value);
        if (typeof text!=="string") throw Error("Enter quoted text");
        return text;
    }
    return value;
}

export function properties(ws:Workspace,designer:Designer,editor:CodeEditor):Field[] {
    const items=designer.selection(),item=items[0],d=ws.design,rows:Field[]=[];
    function add(name:string,values:unknown[],apply?:Field["apply"],choices?:string[],group=category(name)) {
        const value=String(values[0]);
        const field:Field={name,group,value,choices,apply,mixed:values.some(v=>String(v)!==value),
            help:help[name]??(group==="Layout"?"Parent-relative pixels":name+" ("+typeof values[0]+")")};
        rows.push(field);
        return field;
    }
    if (!item) {
        add("name",[d.name]).help="Form class";
        add("title",[d.title??ws.projectName],value=>{
            if (!value.trim()) delete d.title;
            else if (!validFormTitle(value)) throw Error("Use a single-line title of at most 36 UTF-8 bytes");
            else d.title=value;
        },undefined,"Identity").help="Window title. Clear to use the project name";
        add("width",[d.size[0]],v=>setFormSize(d,integer(v),d.size[1]));
        add("height",[d.size[1]],v=>setFormSize(d,d.size[0],integer(v)));
        rows.push(...appearanceFields(ws,designer,[]));
    } else if (items.some(c=>!Object.hasOwn(palette,c.type))) {
        add("type",[item.type]).help="Unknown control. Its properties are preserved.";
        return rows;
    } else {
        const single=items.length===1;
        if (single) add("name",[item.name],v=>editor.renameControl(item,v));
        const controls=items.filter(visual);
        if (controls.length===items.length) {
            const c=controls[0];
            rows.push(...appearanceFields(ws,designer,controls));
            if (!single) add("arrange",[""],v=>alignControls(d,controls,v),arrangements.slice(0,controls.length===2?6:8),"Layout");
            (["left","top","width","height"] as const).forEach((key,index)=>{
                add(key,controls.map(c=>c.bounds[index]),v=>{
                    const n=integer(v,index<2?-4096:1);
                    for (const control of controls) {
                        const b:Control["bounds"]=[...control.bounds];
                        b[index]=n;
                        setBounds(control,b);
                    }
                },undefined,"Layout");
            });
            add("anchors",controls.map(c=>c.anchors.join(", ")),v=>{
                const list=v.trim()?v.split(",").map(s=>s.trim()):[];
                if (new Set(list).size!==list.length || list.some(x=>!edges.includes(x))) throw Error(help.anchors);
                for (const control of controls) control.anchors=[...list] as Control["anchors"];
            },undefined,"Layout");
            if (single) {
                add("parent",[parent(d,c)?.name??"(Form)"],v=>reparent(d,c,v),["(Form)",...parents(d,c).map(c=>c.name)],"Layout");
                const peers=siblings(d,c);
                add("tabIndex",[c.tabIndex],v=>tabOrder(peers,c,integer(v,0,peers.length-1)),undefined,"Layout");
            }
        }
        const props=palette[item.type].properties;
        for (const [key,expected] of Object.entries(props)) {
            if (key==="action" || Object.hasOwn(appearanceDefaults,key)) continue;
            if (!items.every(c=>Object.hasOwn(palette[c.type].properties,key) &&
                typeof palette[c.type].properties[key]===typeof expected)) continue;
            if (key==="items" && visual(item)) {
                if (single) {
                    const list=item.properties.items;
                    const count=Array.isArray(list)?list.length:0;
                    add(key,[count+(count===1?" item":" items")]).open=()=>designer.collection(item);
                }
                continue;
            }
            if (key==="page" || (key==="selectedIndex" && items.some(c=>c.type==="TabControl"))) {
                if (!single || !visual(item)) continue;
                const host=key==="page"?parent(d,item):item;
                if (host?.type!=="TabControl") continue;
                const labels=host.properties.items;
                if (!Array.isArray(labels) || !labels.length) continue;
                const choices=labels.map((s,i)=>(i+1)+" · "+s);
                add(key,[choices[Number(item.properties[key]??0)]],v=>{
                    const index=choices.indexOf(v);
                    if (index<0) throw Error("Choose a page");
                    item.properties[key]=index;
                    designer.select(item);
                },choices).help=key==="page"?"Containing page":"Startup page";
                continue;
            }
            if (ws.commands && (key==="resource" || key==="icon" || (key==="items" && palette[item.type].group==="Commands"))) {
                if (single) {
                    const value=item.properties[key];
                    // Menu groups are structured records without a toString after reload.
                    const summary=Array.isArray(value)?value.length+(value.length===1?" item":" items"):value;
                    add(key,[summary??"…"]).open=()=>ws.commands!(item);
                }
                continue;
            }
            const memo=key==="text" && items.some(c=>c.type==="Memo");
            const values=items.map(c=>{
                const v=c.properties[key]??palette[c.type].properties[key];
                return Array.isArray(v) || memo?JSON.stringify(v):v;
            });
            const choices=typeof expected==="boolean"?["true","false"]:options[key];
            const row=add(key,values,value=>{
                // Validate every target before touching any of them.
                const parsed=items.map(c=>parse(c,key,memo && c.type!=="Memo"?JSON.parse(value):value));
                items.forEach((c,i)=>c.properties[key]=parsed[i]);
            },choices);
            if (item.type==="Timer" && key==="enabled") row.help="Start ticking when the running form opens";
            if (memo) row.help='Quoted text. Use \\n for a line break';
        }
        if (single && ws.commands && item.type==="Button" && visual(item))
            add("action",[d.components?.find(a=>a.id===item.action)?.name??""]).open=()=>ws.commands!(item);
    }
    add("grid",[designer.grid],v=>designer.grid=integer(v),["0","4","8","16","24","32"],"Designer");
    return rows;
}
