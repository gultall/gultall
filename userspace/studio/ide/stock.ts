import {decodeAsset} from "./assets.js";
import {palette,Canvas,Panel,layout,intersect,type Rect,type Measure,type Placement} from "./ui.js";
import * as stock from "./ui.js";
import type {Workspace} from "./contract.js";
import type {Design,Control,Component} from "./project.js";

export function sources(design:Design):(Design|Component)[] {
    const all:(Design|Component)[]=[design];
    function visit(children:Control[]) {
        for (const c of children) {all.push(c);visit(c.children??[]);}
    }
    visit(design.children);
    all.push(...design.components??[]);
    return all;
}
export function visual(c:Component):c is Control {return "bounds" in c;}
export function lookup(design:Design,id?:string):Component|undefined {
    if (!id) return;
    const source=sources(design).find(c=>c.id===id);
    return source && "type" in source?source:undefined;
}

export function create(ws:Workspace,type:string):Component {
    const names=new Set(sources(ws.design).map(c=>c.name));
    for (const b of ws.design.bindings) names.add(b.handler);
    const base=type[0].toLowerCase()+type.slice(1);
    let n=1;
    while (names.has(base+n)) n++;
    const name=base+n;
    const properties:Record<string,unknown>={};
    if (Object.hasOwn(palette[type].properties,"text")) {
        properties.text=type==="TextBox" || type==="Memo"?"":type+" "+n;
    }
    if (palette[type].container) properties.padding=6;
    switch(type) {
    case "ComboBox":case "ListBox":case "ListView":
        properties.items=["First","Second"]; properties.selectedIndex=0;break;
    case "DataGrid":properties.items=["Name\tValue","Item\t1"];break;
    case "TreeView":properties.nodes=[{text:"Root",expanded:true,children:[{text:"Item"}]}];break;
    case "TabControl":properties.items=["Page 1","Page 2"];break;
    case "Slider":case "ScrollBar":case "ProgressBar":properties.value=50;break;
    }
    return {type,name,id:ws.id(),properties};
}
export function size(type:string):[number,number] {
    if (palette[type].container) return [240,140];
    switch(type) {
    case "TextBox":return [200,32];
    case "TreeView":case "ListView":case "DataGrid":case "Memo":case "ListBox":return [180,96];
    case "Canvas":case "Image":case "Shape":return [100,76];
    case "Button":return [112,32];
    default:return [146,32];
    }
}
export function remove(design:Design,target:Component) {
    const ids=new Set<string>();
    function collect(c:Component) {
        ids.add(c.id);
        if (visual(c)) c.children?.forEach(collect);
    }
    function erase(items:Component[]):boolean {
        const at=items.indexOf(target);
        if (at>=0) {items.splice(at,1);return true;}
        return items.some(c=>visual(c) && c.children && erase(c.children));
    }
    if (!erase(design.children) && !erase(design.components??[])) return false;
    collect(target);
    if (target.type==="Action") {
        for (const item of sources(design)) {
            if (!("type" in item)) continue;
            if (visual(item) && item.action===target.id) delete item.action;
            const {items}=item.properties;
            if (!Array.isArray(items)) continue;
            if (item.type==="ToolBar" || item.type==="PopupMenu")
                item.properties.items=items.filter(id=>id!==target.id);
            if (item.type==="MenuBar") for (const group of items)
                if (Array.isArray(group?.items)) group.items=group.items.filter((id:unknown)=>id!==target.id);
        }
    }
    design.bindings=design.bindings.filter(b=>!ids.has(b.source));
    return true;
}

export interface Item extends Placement {
    model:Control;
    parent?:Panel;
    inner?:Rect;
}
export const contains=(r:Rect,x:number,y:number)=>x>=r.x && y>=r.y && x<r.x+r.width && y<r.y+r.height;

// Never run a user-supplied decoder. Bound the preview cache across tabs.
const cache=new Map<string,{input:string;image?:stock.Bitmap}>();
export function assetPreview(files:Map<string,string>,path:string):stock.Bitmap|undefined {
    const input=files.get(path);
    if (input===undefined || !path.startsWith("assets/")) return;
    const previous=cache.get(path);
    if (previous && previous.input===input) return previous.image;
    if (cache.size>=4) cache.clear();
    let image:stock.Bitmap|undefined;
    try {image=stock.decodeImage(new Uint8Array(decodeAsset(input)));} catch { /* no preview */ }
    cache.set(path,{input,image});
    return image;
}

// Only a visual constructor named in the installed metadata is eligible.
// Never pass unknown keys, handlers or project modules through to the painter.
export function arrange(design:Design,width:number,height:number,measure:Measure,
                        selected?:Component,preview?:Control["bounds"],files?:Map<string,string>,pages?:WeakMap<Control,number>):Item[] {
    const entries=new Map<Canvas,{model:Control;parent?:Panel}>();
    function wrap(c:Control,parent?:Panel):Canvas {
        const info=Object.hasOwn(palette,c.type)?palette[c.type]:undefined;
        const Widget=info && !info.nonvisual?
            stock[c.type as keyof typeof stock] as typeof Canvas : Canvas;
        const [x,y,w,h]=selected===c && preview?preview:c.bounds;
        const control=new Widget(entries.size+1,x,y,w,h);
        entries.set(control,{model:c,parent});
        control.anchors=c.anchors;
        if (info) {
            for (const [key,value] of Object.entries(c.properties)) {
                if (c.type==="Image" && key==="resource") continue; // Never read Studio's package.
                if (!Object.hasOwn(info.properties,key)) continue;
                const expected=info.properties[key];
                if (Object.hasOwn(stock.appearanceDefaults,key)) {
                    if (stock.validAppearance(key,value)) Object.assign(control,{[key]:value});
                    continue;
                }
                if (Array.isArray(expected)?Array.isArray(value):typeof value===typeof expected)
                    Object.assign(control,{[key]:value});
            }
            if (control instanceof stock.Image && files && typeof c.properties.resource==="string")
                control.picture=assetPreview(files,c.properties.resource);
            if (c.action && control instanceof stock.Button) {
                const label=lookup(design,c.action)?.properties.text;
                if (typeof label==="string") control.text=label;
            }
            // Empty editable fields retain their design-time placeholder.
            if (control instanceof stock.TextBox && !control.text) control.text=c.name;
            if (control instanceof stock.TabControl && Array.isArray(control.items)) {
                const page=pages?.get(c)??control.selectedIndex;
                control.selectedIndex=page>=0 && page<control.items.length?page:0;
            }
            if (control instanceof Panel) control.children=(c.children??[]).map(child=>wrap(child,control));
        }
        return control;
    }
    const roots=design.children.map(c=>wrap(c));
    return layout(roots,width,height,width,height,measure,formStyle(design)).map(p=>{
        const c=p.control,b=p.bounds;
        const inner=c instanceof Panel?{x:b.x+c.padding,y:b.y+c.padding+c.header,
            width:Math.max(0,b.width-2*c.padding),height:Math.max(0,b.height-2*c.padding-c.header)}:undefined;
        return {...p,...entries.get(c)!,inner};
    });
}
export function formStyle(design:Design) {
    const style=new stock.Appearance();
    for (const [key,value] of Object.entries(design.appearance??{}))
        if (stock.validAppearance(key,value)) Object.assign(style,{[key]:value});
    return style;
}
export function container(items:Item[],x:number,y:number) {
    for (let i=items.length-1;i>=0;i--) {
        const p=items[i];
        if (p.inner && contains(intersect(p.inner,p.clip),x,y)) return p;
    }
}
