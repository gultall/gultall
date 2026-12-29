import type {Component,Control,Design} from "./project.js";
import {sources,visual} from "./stock.js";
import {palette} from "./ui.js";

export function parent(d:Design,c:Control):Control|undefined {
    return sources(d).find(p=>"type" in p && visual(p) && p.children?.includes(c)) as Control|undefined;
}
export function siblings(d:Design,c:Control) { return parent(d,c)?.children??d.children; }
export function parents(d:Design,c:Control) {
    return sources(d).filter((p):p is Control=>{
        if (!("type" in p) || !visual(p) || !palette[p.type]?.container) return false;
        for (let at:Control|undefined=p; at; at=parent(d,at)) if (at===c) return false;
        return true;
    });
}
function order(items:Control[]) {
    return items.slice().sort((a,b)=>a.tabIndex-b.tabIndex);
}
export function tabOrder(items:Control[],c:Control,index:number) {
    const list=order(items).filter(x=>x!==c);
    list.splice(index,0,c);
    list.forEach((item,i)=>item.tabIndex=i);
}
export function reparent(d:Design,c:Control,name:string) {
    const host=parents(d,c).find(p=>p.name===name);
    if (!host && name!=="(Form)") throw Error("Select a parent container");
    if (parent(d,c)===host) return;
    if (host?.type==="Splitter" && host.children?.length===2) throw Error("Splitter is full");
    const old=siblings(d,c);
    old.splice(old.indexOf(c),1);
    order(old).forEach((item,i)=>item.tabIndex=i);
    const next=host?(host.children??=[]):d.children;
    next.push(c);
    tabOrder(next,c,next.length-1);
    c.bounds[0]=c.bounds[1]=0;
    c.properties.page=host?.type==="TabControl"?host.properties.selectedIndex??0:0;
}

// Resizing in the designer establishes a new baseline for runtime layout.
// Only change explicit anchored coordinates in free-positioning containers.
export function resized(children:Control[],dx:number,dy:number) {
    for (const c of children) {
        if (c.properties.align && c.properties.align!=="none") continue;
        const stretchX=c.anchors.includes("left"),stretchY=c.anchors.includes("top");
        const w=c.anchors.includes("right")?dx:0,h=c.anchors.includes("bottom")?dy:0;
        const before=c.bounds;
        const width=Math.max(1,before[2]+(stretchX?w:0)),height=Math.max(1,before[3]+(stretchY?h:0));
        const bounds:[number,number,number,number]=[before[0]+(stretchX?0:w),before[1]+(stretchY?0:h),width,height];
        if (c.children && free(c)) resized(c.children,width-before[2],height-before[3]);
        c.bounds=bounds;
    }
}
function free(c:Control) {return !["Splitter","GridPanel","FlowPanel"].includes(c.type);}
export function setBounds(c:Control,b:Control["bounds"]) {
    if (c.children && free(c)) resized(c.children,b[2]-c.bounds[2],b[3]-c.bounds[3]);
    c.bounds=b;
}
export function setFormSize(d:Design,w:number,h:number) {
    if (w<100 || h<80 || w>4096 || h>4096 || w*h>4194304) throw Error("Form size outside window limits");
    resized(d.children,w-d.size[0],h-d.size[1]);
    d.size=[w,h];
}

export const arrangements=["Left","Right","Top","Bottom","Same width","Same height","Space across","Space down"];
export function alignControls(d:Design,items:Component[],action:string) {
    const list=items.filter(visual);
    const at=arrangements.indexOf(action);
    if (at<0 || list.length!==items.length || list.length<(at>=6?3:2)) throw Error("Select sibling controls");
    const p=parent(d,list[0]);
    if ((p && !free(p)) || list.some(c=>parent(d,c)!==p || (c.properties.align && c.properties.align!=="none")))
        throw Error("Select free-positioned siblings");
    const axis=at<4?(at<2?0:1):at%2;
    const size=axis===0?2:3;
    if (at>=6) list.sort((a,b)=>a.bounds[axis]-b.bounds[axis]);
    const base=list[0].bounds;
    const space=at<6?0:(list.at(-1)!.bounds[axis]+list.at(-1)!.bounds[size]-base[axis]
        -list.reduce((n,c)=>n+c.bounds[size],0))/(list.length-1);
    let pos=base[axis];
    for (const c of list) {
        const b:Control["bounds"]=[...c.bounds];
        if (at>=6) { b[axis]=Math.round(pos); pos+=b[size]+space; }
        else if (at>=4) b[size]=base[size];
        else b[axis]=base[axis]+(at%2?base[size]-b[size]:0);
        setBounds(c,b);
    }
}
