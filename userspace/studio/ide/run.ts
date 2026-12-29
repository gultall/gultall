import {Application} from "./ui.js";
import type {Workspace} from "./contract.js";

declare const StudioRun:{
    start(path:string):number;
    poll(pid:number):number|null;
};
const host = (globalThis as unknown as {Application:{
    request(peer:number,root:string,done:(error:number,output:string)=>void):number;
}}).Application;

// The toolbar owns this operation across changes of active form. A later edit
// supersedes the request, even when the user returns to the original project.
let building=false;
export function run(ws:Workspace):void {
    if (building) {
        ws.status("Build in progress");
        return;
    }
    function failed(reason:string):void {
        // QuickJS prints the string thrown by rad as a quoted literal.
        // Keep plain native errors and truncated diagnostics readable too.
        if (reason.startsWith('"')) {
            try { reason=JSON.parse(reason); }
            catch { /* Keep the original diagnostic. */ }
        }
        if (reason.startsWith("{")) {
            try {
                const {items}=JSON.parse(reason);
                if (Array.isArray(items) && items.length) return ws.report(items);
            } catch { /* Plain build errors remain readable. */ }
        }
        ws.showError(reason.split("\n")[0] || "Build failed");
    }
    try {
        ws.authorize();
        ws.save();
        ws.authorize();
        ws.report([]);
        const {revision,root,owner}=ws;
        const {name}=JSON.parse(ws.files.get("project.json")!);
        const path=root+"/build/"+name;
        ws.status("Building "+name+"...");
        building=true;
        host.request(owner.peer,root,(error,output)=>{
            building=false;
            if (ws.revision!==revision || ws.root!==root) {
                ws.status("Project changed during build. Run again.");
                return;
            }
            if (error) return failed("Build failed ("+error+")");
            if (output!=="+"+path+"\n") return failed(output.slice(1));
            try {
                ws.authorize();
                const pid=StudioRun.start(path);
                ws.status("Running "+name);
                function poll():void {
                    try {
                        const code=StudioRun.poll(pid);
                        if (code===null) Application.timer(owner.peer,250,poll);
                        else if (ws.root===root && !building)
                            ws.status(name+" exited with status "+code);
                    } catch (e) {
                        ws.status(String(e));
                    }
                }
                poll();
            } catch (e) {
                failed(String(e));
            }
        });
    } catch (e) {
        building=false;
        failed(String(e));
    }
}
