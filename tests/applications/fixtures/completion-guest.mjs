// Appended on the test disk only. Enter through the actual focused form's
// key route and stop the clock when all stock paint callbacks have returned.
import {eventHandler as openClick} from "./handler.js";
const count=scriptArgs[1]==="Hello"?1:12;
const ws=active();
for (let i=1;i<count;i++) ws.session.add(true);
const control=(type,name,x)=>({type,name,id:id(),bounds:[x,12,100,30],
    anchors:["top","left"],tabIndex:0,properties:{}});
const send=control("Button","button1",120);
ws.design.children.push(control("TextBox","textBox1",10),send);
ws.changed();
const metrics={busy:[],cold:[],warm:[],filter:[],repeat:[]};
let start,category,expect,stage=0;
const now=()=>performance.now();
const route=owner.route.bind(owner);
owner.route=e=>{
    route(e);
    if (e.type==="paint" && category && (!expect || owner.activeControl.accessibleName.endsWith(expect))) {
        metrics[category].push(now()-start);
        category=undefined;
    }
};
function key(code,character=0) {
    owner.route({type:"keyDown",code,character,ctrl:false,shift:false,repeat:false});
}
function measure(kind,ch,suffix) {
    category=kind;
    expect=suffix;
    start=now();
    key(52,ch.charCodeAt(0));
}
let entered;
function step() {
    if (!category) {
        if (!stage) {
            entered=now();
            openClick(ws,send,"click",true);
        } else if (stage<=5) {
            measure("busy","event"[stage-1]);
        } else if (stage===6) {
            measure("cold",".","property form Form & Form1");
        } else if (stage===7) {
            metrics.enterToList=now()-entered;
            key(1);key(14);
        } else if (stage<158) {
            switch ((stage-8)%3) {
                case 0:
                    // Change real source before the receiver for every warm
                    // request. This prevents exact-context cache hits.
                    if (stage>8) {key(1);key(14);}
                    for (let i=0;i<5;i++) key(14);
                    owner.activeControl.replaceSelection("/*"+stage+"*/event");
                    measure("warm",".","property form Form & Form1");
                    break;
                case 1:
                    measure("filter","s","property source Canvas");
                    break;
                case 2:
                    key(14);key(1);key(14);
                    measure("repeat",".","property form Form & Form1");
                    break;
            }
        } else {
            print(JSON.stringify({forms:count,files:ws.files.size,metrics}));
            owner.onClosing=undefined;
            owner.close();
            return;
        }
        stage++;
    }
    Application.timer(owner.peer,10,step);
}
Application.timer(owner.peer,50,step);
