import * as std from "std";
import { File, Preferences as P, windowSettings } from "gultall/services";
import { Form, Application } from "gultall/ui";
const id = "8e7b4778-807d-4086-9a8c-d122ae364356";
const template = "1a013bfe-055d-4c18-8070-963058b1c173";
const text = "Ω\0🌲漢字\n";
function check(ok, label) {
    if (!ok) throw Error(label);
}
P.useDevelopment(id,true);
if (scriptArgs[0].endsWith("services.mjs")) {
    File.writeText("unicode",text);
    check(await File.readTextAsync("unicode") === text,"async read");
    await File.writeTextAsync("unicode",text + "!");
    check(File.readText("unicode") === text + "!","sync read");
    for (const fail of [()=>File.readText("missing"),()=>File.writeTextAsync("missing/sub",text),
                        ()=>File.readTextAsync("missing"),()=>File.writeText("bad\0name",text)]) {
        let thrown = false;
        try { await fail(); } catch { thrown = true; }
        check(thrown,"expected I/O failure");
    }
    print("files");
    check(P.load({flag:true}).flag,"default");
    P.save({nested:{items:[null,"雪",false,7]}});
    const home = std.getenv("HOME");
    const firstHome = P.loadAsync({});
    std.setenv("HOME",home+"/other");
    check((await firstHome).nested.items[1] === "雪","submitted home");
    check(!P.load({}).nested,"other home");
    P.save({other:true});
    check(P.load({}).other,"second home");
    std.setenv("HOME",home);
    check(!P.load({}).other,"original home");
    P.useDevelopment(template,true);
    check(!P.load({}).nested,"fresh template");
    P.useDevelopment(id);
    check(!P.load({}).nested,"development");
    await P.saveAsync({dev:1});
    check(P.load({}).dev === 1,"dev round trip");
    P.useDevelopment(id,true);
    P.resetDevelopment();
    P.useDevelopment(id);
    check(!P.load({}).dev,"reset");
    print("saved");
} else {
    const defaults = {nested:{flag:true}};
    const loaded = await P.loadAsync(defaults);
    check(loaded.nested.flag && loaded.nested.items[1] === "雪" &&
          loaded.nested.items[3] === 7 && !defaults.nested.items,"persisted");
    Object.defineProperty(globalThis,"Package",{value:Object.freeze({projectId:id})});
    let blocked = false;
    try { P.resetDevelopment(); } catch { blocked = true; }
    check(blocked && P.load({}).nested.items[1] === "雪","production reset");
    print("moved");
    const hold = new Form("Keep alive");
    hold.show();
    windowSettings("main").save([10000,20000,320,200]);
    const form = new Form("Restore");
    form.geometryKey = "main";
    form.show();
    Application.updateDisplay();
    form.close();
    const [x,y,w,h] = windowSettings("main").bounds;
    check(w === 320 && h === 200 && x+w <= 800 && y+h <= 600,"fit");
    check(P.load({}).nested.items[1] === "雪","settings after close");
    print("restored");
    hold.close();
}
