import {Canvas} from "./ui.js";
import {Preferences} from "./services.js";
import type {Shell} from "./contract.js";

type Side="toolbox"|"project"|"properties"|"output";
const defaults={left:104,right:174,split:48,bottom:90,toolbox:true,project:true,properties:true,output:false};
export type Layout=typeof defaults;
const clamp=(n:number,lo:number,hi:number)=>Math.max(lo,Math.min(hi,n));

export function settings(value:unknown):Layout {
    const copy={...defaults};
    if (value && typeof value==="object") {
        const data=value as Record<string,unknown>;
        for (const k of ["left","right","bottom","split"] as const) {
            const n=data[k];
            if (typeof n==="number" && Number.isInteger(n) && n>0 && n<4096) copy[k]=n;
        }
        for (const k of ["toolbox","project","properties","output"] as const)
            if (typeof data[k]==="boolean") copy[k]=data[k];
    }
    copy.split=clamp(copy.split,15,85);
    return copy;
}

// Clamp a working copy for each frame. A temporary narrow display should
// never overwrite a user's preferred widths on a larger desktop.
export function arrange(p:Layout,w:number,h:number,top:number) {
    const available=Math.max(0,h-top-22);
    // Keep the two header bands even when both right-hand bodies are
    // closed. Clamp the width of the rails before squeezing the document.
    const band=Math.min(24,Math.floor(available/2));
    // An expanded pane must keep its body and agree with its View check.
    // Treat preferred minima as soft limits when shrinking the workspace.
    const left=p.toolbox?Math.min(Math.max(p.left,88),Math.floor(w*.25)):0;
    const rail=Math.min(28,Math.floor(w/4));
    const x=left?left+5:rail;
    const dock=p.project || p.properties;
    const right=dock?Math.min(Math.max(p.right,156),Math.floor(w*.35)):Math.min(108,Math.max(rail,w-x-164));
    const r=w-right;
    const center=Math.max(0,r-x-(dock?5:0));
    // Keep the document tabs and Code/Design controls above Output.
    const bottom=p.output?Math.min(Math.max(p.bottom,56),Math.floor(available*.45),
        Math.max(22,available-112)):0;
    const both=p.project && p.properties;
    const divider=both?5:0;
    // When space is tight, keep a line of Properties visible and let the
    // Project list use the space normally occupied by its command rows.
    const maxUpper=Math.max(band,available-divider-band-22);
    const upper=!p.project?band:!both?available-band:
        Math.min(maxUpper,clamp(Math.floor(available*p.split/100),130,Math.max(130,available-110)));
    const lower=available-upper-divider;
    const rect=(x:number,y:number,width:number,height:number)=>({x,y,width,height:Math.max(0,height)});
    return {
        available,upper,dock,
        headers:[
            rect(0,top,left || rail,left?24:available),
            rect(r,top,right,band),
            rect(r,top+upper+divider,right,band),
            rect(x,h-22-bottom-24,center,24),
        ],
        toolbox:rect(0,top+24,left,available-24),
        project:rect(r,top+band,right,upper-band),
        properties:rect(r,top+upper+divider+band,right,dock && p.properties?lower-band:0),
        center:rect(x,top,center,available-bottom-24-(bottom?5:0)),
        output:rect(x,h-22-bottom,center,bottom),
    };
}

export function panes(shell:Shell) {
    let state={...defaults},dirty=false;
    try { state=settings(Preferences.load({layout:{}}).layout); }
    catch { /* Continue with usable defaults when preferences cannot be read. */ }
    let size=arrange(state,780,516,56);
    const repaint=()=>{ dirty=true; background.invalidate(); };
    const background=new Canvas(1,0,0,1,1);
    background.tabStop=false;
    background.onPaint=({graphics:g,width:w,height:h})=>{
        g.fillRect(0,0,w,h,0x141d29);
        for (const r of [size.toolbox,size.project,size.properties])
            if (r.width && r.height) g.fillRect(r.x,r.y,r.width,r.height,0x202b3b);
    };
    const sides:Side[]=["toolbox","project","properties","output"];
    const names=["Toolbox","Project","Properties","Output"];
    const headers=sides.map((side,i)=>{
        const b=new Canvas(2+i,0,0,1,1);
        const name=names[i];
        b.onPaint=({graphics:g,width:w,height:h,focused})=>{
            g.fillRect(0,0,w,h-1,focused?0x255a91:0x334963);
            const mark=state[side]?"−":"+";
            if (side==="toolbox" && w<=28) {
                g.text(8,16,mark,0xe5edf8);
                const label=h>=135?name:"T";
                for (let j=0;j<label.length;j++)
                    g.text(Math.floor((w-g.measureText(label[j],14))/2),38+j*15,label[j],0xf2f5fa,14);
            } else {
                g.text(7,16,w>=85?name:w>=44?name[0]:"",0xf2f5fa,14);
                g.text(w-18,16,mark,0xe5edf8);
            }
        };
        b.onPointerDown=e=>{if (e.code===272) shell.execute(side);};
        b.onKeyDown=e=>{if ([28,57,96].includes(e.code) && !e.repeat) shell.execute(side);};
        return b;
    });
    const bars=sides.map((side,i)=>{
        const b=new Canvas(6+i,0,0,1,1);
        b.accessibleName="Resize "+side;
        b.onPaint=({graphics:g,width:w,height:h,focused})=>{
            g.fillRect(0,0,w,h,focused?0x75bbfc:0x495d74);
        };
        function adjust(x:number,y:number) {
            if (i===0) state.left=clamp(size.toolbox.width+x,88,640);
            if (i===1) state.right=clamp(size.project.width-x,156,800);
            if (i===2) state.split=clamp(Math.round(100*(size.upper+y)/size.available),15,85);
            if (i===3) state.bottom=clamp(size.output.height-y,56,600);
            repaint();
        }
        let drag:[number,number]|undefined;
        b.onPointerDown=e=>{ if (e.code===272) drag=[e.x,e.y]; };
        b.onPointerMove=e=>{ if (drag) adjust(e.x-drag[0],e.y-drag[1]); };
        b.onPointerUp=e=>{if (drag) adjust(e.x-drag[0],e.y-drag[1]); drag=undefined;};
        b.onPointerCancel=()=>{drag=undefined;};
        b.onKeyDown=e=>adjust(e.code===105?-8:e.code===106?8:0,e.code===103?-8:e.code===108?8:0);
        return b;
    });
    function layout(w:number,h:number,top:number) {
        size=arrange(state,w,h,top);
        const {toolbox,project,properties,output,center,available}=size;
        background.setBounds(0,0,w,h);
        for (const [i,r] of size.headers.entries()) {
            const b=headers[i];
            b.hint=b.accessibleName=(state[sides[i]]?"Collapse ":"Restore ")+names[i];
            b.setBounds(r.x,r.y,r.width,r.height);
        }
        bars[0].setBounds(toolbox.width,top,toolbox.width?5:0,available);
        bars[1].setBounds(project.x-5,top,size.dock?5:0,available);
        bars[2].setBounds(project.x,properties.y-29,properties.width,project.height&&properties.height?5:0);
        bars[3].setBounds(center.x,output.y-29,center.width,output.height?5:0);
        return size;
    }
    function save() {
        if (!dirty) return;
        try {
            Preferences.save({...Preferences.load({}),layout:state});
            dirty=false;
        } catch (e) {shell.status("Layout preferences: "+String(e));}
    }
    return {shown:(side:Side)=>state[side],controls:[background,...headers,...bars],layout,save,
        toggle(side:Side){state[side]=!state[side];repaint();}};
}
