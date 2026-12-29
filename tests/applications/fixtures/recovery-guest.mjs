// Installed in place of studio.js only on the disposable guest test disk.
// std.exit stops this IDE process without running the JS rollback path.
import * as std from "std";
import {Session,newProject} from "./session.js";

function check(condition) { if (!condition) throw Error("unexpected recovery state"); }

const root=Rad.home+"/Resume";
const mode=scriptArgs.at(-1);
if (mode==="start") newProject(root);
let queried=false;
const session=Session.open(root,summary=>{
    print(summary);
    queried=true;
    return "restore";
});
if (mode==="start") {
    session.add(true);
    session.files.set("main.ts",session.files.get("main.ts")+"\n// user edits\n");
    session.changed("main.ts");
    session.snapshot();
    std.exit(43);
} else if (mode==="cut") {
    check(queried && session.forms.length===2 && session.dirty);
    const save=Rad.save;
    Rad.save=(dir,path,...args)=>{
        save(dir,path,...args);
        if (path==="forms/Form2.form.json") std.exit(44);
    };
    session.save();
    throw Error("missed interruption point");
} else if (mode==="repair") {
    check(queried && session.forms.length===2 && session.dirty);
    check(session.files.get("main.ts").includes("user edits"));
    session.save();
    check(!session.dirty);
} else {
    check(!queried && session.forms.length===2 && !session.dirty);
    check(session.files.get("main.ts").includes("user edits"));
    print("Recovery PASS");
}
