// Prefix and suffix of the installed module on a disposable image. Drive
// the real modal, workspace, save path and native worker-to-child transport.
const fixtureRoot=Rad.home+"/Probe";
const initial=newProject(fixtureRoot);
const badge={type:"Badge",id:id(),name:"badge1",bounds:[8,12,110,32],tabIndex:0,
    anchors:["left","top"],properties:{vendor:{extra:["🐝",42]}},vendorVersion:9};
const formFile="forms/Form1.form.json",entry="main.ts",source="controls/Badge.preview.ts";
const document=JSON.parse(initial.get(formFile));
document.children.push(badge);
document.bindings.push({id:id(),source:badge.id,event:"activated",handler:"badge_activated"});
Rad.save(fixtureRoot,formFile,initial.get(formFile),json(document));
Rad.save(fixtureRoot,entry,initial.get(entry),
    'import {File} from "gultall/services";\nFile.writeText("'+Rad.home+'/EXECUTED","bad");\n'+initial.get(entry));
Rad.directory(fixtureRoot+"/controls",true);
const render='export default model=>({bounds:[0,0,model.width,model.height],commands:[[0,0,20,16,123]]});';
Rad.save(fixtureRoot,source,null,render);
// INSERT STUDIO
function checkTrust(ok,label) {
    if (!ok) throw Error("Trust fixture: "+label);
}
const workspace=active(),component=workspace.design.children[0];
checkTrust(!workspace.trust.trusted,"restricted");
design.select(component);
let blocked=false;
try {workspace.preview.request(workspace,design.refresh);}
catch (e) {blocked=String(e).includes("Restricted");}
checkTrust(blocked,"preview should require trust");
component.bounds[0]=17;
workspace.changed();
workspace.save();
const roundTrip=new Session(fixtureRoot).project.designs.get(formFile);
checkTrust(roundTrip.children[0].bounds[0]===17 && roundTrip.children[0].vendorVersion===9 &&
           roundTrip.children[0].properties.vendor.extra[0]==="🐝" &&
           roundTrip.bindings[0].event==="activated","restricted round trip");
Rad.save(Rad.home,"restricted",null,"yes");
execute("trust");
checkTrust(workspace.trust.trusted,"trusted");
const unsaved=workspace.files.get(entry)+"\n// Keep this edit across preview failures.\n";
workspace.sourceChanged(entry,unsaved,0,0);
function previewTest(code,stale,expect,next) {
    workspace.sourceChanged(source,code,0,0);
    execute("preview");
    if (stale) workspace.sourceChanged(source,code+"\n",0,0);
    function finish() {
        if (workspace.preview.busy) return Application.timer(owner.peer,40,finish);
        let filled=false;
        workspace.preview.paint({fillRect:(x,y,w,h,c)=>{filled=c===123;}},component,workspace.revision);
        checkTrust(filled===expect,"incorrect paint: "+message);
        print(message);
        checkTrust(workspace.session.dirty && workspace.files.get(entry)===unsaved &&
                   workspace.files.get(source)===code+(stale?"\n":""),
                   "lost edits");
        next();
    }
    finish();
}
previewTest("export default ()=>{for (;;) {}}",false,false,()=>{
    checkTrust(message.includes("Retry"),"timeout");
    previewTest("export default ()=>{throw Error('bad')}",false,false,()=>{
        checkTrust(message.includes("Retry"),"throw");
        previewTest(render,true,false,()=>{
            previewTest(render,false,true,()=>{
                workspace.save();
                checkTrust(Rad.record(Rad.home,"EXECUTED")===null,"initialization marker");
                const reopened=new Trust(new Session(fixtureRoot));
                checkTrust(reopened.open(undefined,()=>"cancel") && reopened.trusted,"reopen");
                Rad.save(fixtureRoot,source,render,render+"\n");
                let refused=false;
                try {workspace.authorize();} catch {refused=true;}
                checkTrust(refused && !workspace.trust.trusted,"external source replacement");
                print("Trust PASS");
                owner.close();
            });
        });
    });
});
