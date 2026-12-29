// Run with bootstrap qjs and the compiled gultall directory.
const sdk=scriptArgs[1],root="/home/user/Local",copy="/home/user/Copy";
const projects=new Map(),records=new Map(),requests=[];
let next=0,instance="1:2",quarantine=false;
globalThis.Application={request:(peer,data,done)=>requests.push([data,done])};
globalThis.Rad={
    home:"/home/user",location:path=>path,identity:()=>instance,
    randomIdBytes() {
        const bytes=new Uint8Array(16);
        bytes[0]=++next;
        return bytes.buffer;
    },
    directory:()=>true,
    create:(path,files)=>projects.set(path,new Map(files)),
    record:(dir,leaf)=>records.get(dir+"/"+leaf)??null,
    save(dir,leaf,before,after) {
        const db=projects.get(dir)??records;
        const key=db===records?dir+"/"+leaf:leaf;
        check((db.get(key)??null)===before,"checked write");
        if (after===null) db.delete(key);
        else db.set(key,after);
    },
    scan(root,read,execute) {
        if (execute && quarantine) throw Error("quarantine");
        for (const [path,text] of projects.get(root)) if (!path.startsWith(".")) read(path,text);
    }
};
const {Trust}=await import(sdk+"/trust.js");
const {Session,newProject}=await import(sdk+"/session.js");
const {Preview}=await import(sdk+"/preview.js");
const {run}=await import(sdk+"/run.js");
function check(ok,label) {if (!ok) throw Error(label);}
function cancel() {return "cancel";}
const created=newProject(root),db=projects.get(root);
let trust=new Trust(new Session(root));
check(trust.open(created,cancel) && trust.trusted,"IDE-created");
projects.set(copy,new Map(db));
check(!new Trust(new Session(copy)).open(undefined,cancel),"copied ID");
instance="1:3";
check(!new Trust(new Session(root)).open(undefined,cancel),"replacement directory");
instance="1:2";
check(new Trust(new Session(root)).open(undefined,cancel),"same directory and bytes");
quarantine=true;
check(!new Trust(new Session(root)).open(undefined,cancel),"quarantine");
quarantine=false;
const path="forms/Form1.form.json",source="controls/Badge.preview.ts";
let form=JSON.parse(db.get(path));
const extra={future:{numbers:[1,3,4],nested:{ok:true}}};
form.children.push({id:"child",name:"custom",bounds:[5,8,32,25],type:"Badge",vendor:"private",
                    properties:extra,anchors:["top"],tabIndex:0});
form.bindings.push({id:"b",source:"child",event:"vendorClick",handler:"runCustom"});
const original=JSON.stringify(form);
for (const number of ["9007199254740993","-9.007199254740993e15","1e-999","1.0000000000000001"]) {
    const text=original.replace('"private"',number);
    db.set(path,text);
    let diagnostic="";
    try {new Session(root);} catch (e) {diagnostic=e.message;}
    check(diagnostic.startsWith(path+":0:"+text.indexOf(number)+" JSON number loses precision")
        && db.get(path)===text,"unsafe number rejected before editing "+number);
}
extra.future.numbers.push(120,0.1,-0.002,0,9007199254740991);
db.set(path,JSON.stringify(form).replace("120,0.1,-0.002,0,", "1.20e2,0.10,-2E-3,-0.0,"));
db.set(source,"export default c=>({bounds:[0,0,c.width,c.height],commands:[[1,2,3,4,5]]})");
db.set("main.ts",'throw Error("application marker");');
const session=new Session(root);
trust=new Trust(session);
check(!trust.open(undefined,cancel),"external change");
check(trust.open(undefined,()=>"restricted") && !trust.trusted,"restricted");
const design=session.project.designs.get(path),c=design.children[0];
c.bounds[1]=18;
session.files.set(path,JSON.stringify(design));
session.save();
form=JSON.parse(db.get(path));
check(form.children[0].bounds[1]===18 && form.children[0].vendor==="private" &&
    JSON.stringify(form.children[0].properties)===JSON.stringify(extra) &&
    form.bindings[0].event==="vendorClick","opaque round trip");
let message="";
const ws={design,root,path,files:session.files,revision:0,owner:{peer:1},
    authorize:()=>trust.require(),selectedControl:()=>"child",showError:s=>message=s,
    status:s=>message=s,save(){throw Error("unexpected save");}};
run(ws);
check(message.includes("Restricted") && !requests.length,"no restricted run");
const preview=new Preview(),request=()=>preview.request(ws,()=>{});
let refused=false;
try {request();} catch {refused=true;}
check(refused && !requests.length,"no restricted preview");
trust.decide("trust");
const painted=()=>{
    let count=0;
    preview.paint({fillRect:()=>count++},c,ws.revision);
    return count;
};
function reply(json,error=0) {
    const [data,done]=requests.shift();
    check(data.startsWith("\x1d") && JSON.parse(data.slice(1)).model.width===32,"bounded model");
    done(error,JSON.stringify(json));
}
const response={bounds:[0,0,32,25],commands:[[1,2,3,4,5]]};
request();ws.revision++;reply(response);
check(!painted(),"stale result");
request();reply(response,5);
check(!painted() && message.includes("Retry"),"failure");
request();reply({...response,bounds:[0,0,64,32]});
check(!painted(),"bad hit-test bounds");
request();reply({...response,commands:[[5,1,99,4,7]]});
check(!painted(),"unbounded painting");
request();reply(response);
check(painted()===1,"successful retry");
request();db.set(source,"external");reply(response);
check(!painted() && !trust.trusted,"reconsider after external change");
print("Studio trust PASS");
