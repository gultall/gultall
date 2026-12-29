import {palette, type Graphics} from "./ui.js";
import type {Workspace} from "./contract.js";
import type {Control} from "./project.js";
import {lookup,visual} from "./stock.js";

const host=(globalThis as unknown as {Application:{
    request(peer:number,input:string,done:(error:number,output:string)=>void):number;
}}).Application;

type Draw=[number,number,number,number,number]|[number,number,string,number];
function rendering(text:string,width:number,height:number):Draw[] {
    const invalid=Error("Invalid preview response");
    const {bounds,commands}=JSON.parse(text);
    // The designer owns hit testing. V1 supports one rectangular target
    // within the existing placement, never extra targets over adjacent tools.
    if (!Array.isArray(bounds) || bounds.length!==4 || bounds[0]!==0 || bounds[1]!==0 ||
        bounds[2]!==width || bounds[3]!==height || !Array.isArray(commands) || commands.length>128)
        throw invalid;
    for (const cmd of commands) {
        if (!Array.isArray(cmd)) throw invalid;
        const [x,y,w,h]=cmd,color=cmd.at(-1);
        if (![x,y,color].every(Number.isSafeInteger) || x<0 || x>=width || y<0 || y>=height ||
            color<0 || color>0xffffff) throw invalid;
        if (cmd.length===4 && typeof w==="string" && w.length<=256 && !w.includes("\0")) continue;
        if (cmd.length!==5 || !Number.isSafeInteger(w) || !Number.isSafeInteger(h) ||
            w<1 || h<1 || w>width-x || h>height-y) throw invalid;
    }
    return commands;
}

export class Preview {
    private epoch=0;
    private busy=false;
    private result?:{control:Control;revision:number;commands:Draw[]};

    reset() {
        this.epoch++;
        this.result=undefined;
    }
    paint(g:Graphics,c:Control,revision:number) {
        const r=this.result;
        if (!r || r.control!==c || revision!==r.revision) return;
        for (const cmd of r.commands) {
            if (cmd.length===4) g.text(cmd[0],cmd[1],cmd[2],cmd[3]);
            else g.fillRect(...cmd);
        }
    }

    // Only reached by explicit command. No renderer or project code is
    // loaded in the IDE, even while inspecting a trusted project.
    request(ws:Workspace,refresh:()=>void) {
        if (this.busy) return ws.status("Preview in progress");
        this.reset();
        refresh();
        ws.authorize();
        const control=lookup(ws.design,ws.selectedControl?.());
        if (!control || !visual(control) || Object.hasOwn(palette,control.type))
            throw Error("Select a custom visual control");
        const {type,bounds:[,,width,height],properties}=control;
        const source="controls/"+type+".preview.ts";
        const code=ws.files.get(source);
        if (!code || code.length>24576 || !/^\s*export\s+default\s+/.test(code) ||
            width<1 || height<1 || width>4096 || height>4096)
            throw Error("Check preview function and dimensions: "+source);
        const script="("+code.replace(/^\s*export\s+default\s+/,"").trim().replace(/;$/,"")+"\n)";
        const input=JSON.stringify({script,model:{width,height,properties}});
        if (input.length>=128*1024) throw Error("Preview request too large");
        const {revision,path}=ws,epoch=this.epoch;
        this.busy=true;
        ws.status("Previewing "+control.name);
        try {
            host.request(ws.owner.peer,"\x1d"+input,(error,text)=>{
                this.busy=false;
                if (epoch!==this.epoch || ws.revision!==revision || ws.path!==path ||
                    control.id!==ws.selectedControl?.()) return;
                try {
                    ws.authorize();
                    if (error) throw Error("Design host failed");
                    this.result={control,revision,commands:rendering(text,width,height)};
                    ws.status("Preview ready");
                } catch (e) {
                    ws.status(String(e)+". Retry with Preview Component.");
                }
                refresh();
            });
        } catch (e) {this.busy=false;throw e;}
    }
}
