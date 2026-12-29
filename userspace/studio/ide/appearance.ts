import {dispatchShortcut,editingActions,MessageBox,Appearance,Button,Canvas,CheckBox,ComboBox,Form,Label,TextBox,appearanceDefaults,
        families,nonText,rgb,systemColors,validAppearance,type AppearanceKey,type Color} from "./ui.js";
import type {Control} from "./project.js";
import type {Designer,Workspace} from "./contract.js";
import type {Field} from "./properties.js";
import {parent} from "./geometry.js";
import {formStyle} from "./stock.js";

type Draft=Partial<Record<AppearanceKey,unknown>>;
const hex=(n:number)=>"#"+n.toString(16).padStart(6,"0").toUpperCase();
const color=(k:string)=>k==="foreground" || k==="background";

function parse(key:AppearanceKey,text:string) {
    if (!text.trim()) return undefined;
    const value=color(key) && /^#[a-f0-9]{6}$/i.test(text)?parseInt(text.slice(1),16):
        key==="fontSize" || color(key) && /^(0x[0-9a-f]+|\d+)$/i.test(text)?Number(text):
        typeof appearanceDefaults[key]==="boolean" && ["true","false"].includes(text)?text==="true":text;
    if (!validAppearance(key,value)) throw Error("Invalid "+key);
    return value;
}

function chooser(owner:Form,key:AppearanceKey,base:Appearance,mixed:Set<string>) {
    const isColor=color(key),dialog=new Form(isColor?"Choose "+key:"Choose font",390,344);
    dialog.nativeMenu=false;
    const draft:Draft={};
    const preview=new Canvas(1,14,152,362,94);
    preview.tabStop=false;
    const combo=new ComboBox(2,14,36,232,30);
    const entry=new TextBox(3,256,36,120,30);
    const caption=new Label(4,14,6,232,26,isColor?"System color":"Font family");
    const label=new Label(5,256,6,120,26,isColor?"RGB #RRGGBB":"Pixels (8–64)");
    const reset=new Button(6,14,268,140,32,"Reset "+key);
    const ok=new Button(7,186,268,90,32,"OK"),cancel=new Button(8,286,268,90,32,"Cancel");
    combo.items=isColor?[...Object.keys(systemColors),"Custom RGB"]:families;
    const value=base[key]??appearanceDefaults[key];
    combo.selectedIndex=mixed.has(isColor?key:"fontFamily")?-1:
        combo.items.indexOf(isColor?typeof value==="number"?"Custom RGB":String(value):base.fontFamily);
    entry.text=mixed.has(isColor?key:"fontSize")?"":isColor?hex(rgb(value as Color)):String(base.fontSize);
    entry.accessibleName=label.text;
    combo.accessibleName=caption.text;
    const input=isColor?key:"fontSize";
    if (isColor) combo.onDrawRow=({graphics:g,text})=>{
        if (Object.hasOwn(systemColors,text)) g.fillRect(4,3,20,16,rgb(text as Color));
        g.text(30,16,text,systemColors.text);
    };
    combo.onChange=()=>{
        const name=combo.items[combo.selectedIndex];
        if (!isColor) draft.fontFamily=name;
        else if (name==="Custom RGB") {entry.focus();entry.select(0,entry.text.length);}
        else {
            draft[key]=name;
            entry.text=hex(rgb(name as Color));
            ok.enabled=true;
        }
        preview.invalidate();
    };
    entry.onChange=()=>{
        try {
            draft[input]=parse(input,entry.text);
            if (isColor) combo.selectedIndex=combo.items.length-1;
            ok.enabled=true;
        } catch {ok.enabled=false;}
        preview.invalidate();
    };
    const switches:CheckBox[]=[];
    if (!isColor) (["bold","italic","underline","strikethrough"] as const).forEach((k,i)=>{
        const box=new CheckBox(10+i,14+182*(i%2),76+34*Math.floor(i/2),178,30,k+(mixed.has(k)?" (mixed)":""));
        box.checked=!mixed.has(k) && base[k];
        box.onChange=()=>{box.text=k;draft[k]=box.checked;preview.invalidate();};
        switches.push(box);
    });
    preview.onPaint=({graphics:g,width,height})=>{
        const sample=Object.assign(new Appearance(),draft);
        sample.inherit(base);
        g.fillRect(0,0,width,height,sample.fill??systemColors.window);
        if (isColor) g.fillRect(6,6,24,24,rgb((sample[key]??appearanceDefaults[key]) as Color));
        g.styled(sample).text(10,Math.floor(height/2+sample.fontSize/3),"Aa · Studio 123",sample.ink,sample.fontSize);
        if (!ok.enabled) g.text(8,height-6,"Check "+label.text,0xff8080,13);
    };
    reset.onClick=()=>dialog.close("reset");
    ok.onClick=()=>dialog.close("ok");
    cancel.onClick=()=>dialog.close();
    const edits=Object.values(editingActions(dialog,error=>MessageBox.show(dialog,String(error))));
    dialog.onKeyDown=e=>{
        if (dialog.activeControl===entry && dispatchShortcut(edits,e)) return true;
        if (e.code===1) dialog.close();
        else if (e.code===28 && dialog.activeControl===entry && ok.enabled) dialog.close("ok");
        else return false;
        return true;
    };
    dialog.controls=[combo,entry,...switches,reset,ok,cancel,caption,label,preview];
    const result=dialog.showModal(owner);
    return result==="reset"?{[key]:undefined}:result==="ok"?draft:{};
}

export function appearanceFields(ws:Workspace,designer:Designer,controls:Control[]):Field[] {
    const d=ws.design,form=formStyle(d);
    function style(c:Control):Appearance {
        const result=new Appearance(),p=parent(d,c);
        result.inherit(p?style(p):form);
        for (const [k,v] of Object.entries(c.properties))
            if (validAppearance(k,v)) Object.assign(result,{[k]:v});
        return result;
    }
    const styles=controls.length?controls.map(style):[form];
    const targets=controls.length?controls.map(c=>c.properties):[d.appearance??{}];
    function apply(changes:Draft) {
        for (const target of targets) for (const [k,v] of Object.entries(changes)) {
            if (v===undefined) delete target[k];
            else target[k]=v;
        }
        if (!controls.length) {
            if (Object.keys(targets[0]).length) d.appearance=targets[0];
            else delete d.appearance;
        }
    }
    const mixed=new Set<string>();
    const fields:Field[]=[];
    for (const key of Object.keys(appearanceDefaults) as AppearanceKey[]) {
        if (key!=="background" && controls.some(c=>nonText.has(c.type))) continue;
        const base=styles[0],local=Object.hasOwn(targets[0],key);
        const value=base.resolved(key);
        if (styles.some((s,i)=>s.resolved(key)!==value || Object.hasOwn(targets[i],key)!==local)) mixed.add(key);
        const origin=local?"Local":value===undefined?"System":"Inherited";
        const raw=value??appearanceDefaults[key];
        fields.push({name:key,group:"Appearance",mixed:mixed.has(key),
            value:color(key) && typeof raw==="number"?hex(raw):String(raw),
            origin,swatch:color(key) && !mixed.has(key)?rgb(raw as Color):undefined,
            help:origin+" · Clear to reset, or choose …",
            apply:text=>apply({[key]:parse(key,text)}),
            open(){
                const changes=chooser(ws.owner,key,base,mixed);
                if (!Object.keys(changes).length) return;
                apply(changes);
                ws.changed();
                designer.select(controls[0],true);
            },
        });
    }
    return fields;
}
