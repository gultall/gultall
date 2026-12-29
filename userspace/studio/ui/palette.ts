// Pure data. The compiler and inspector can load this without opening a
// window, creating a component or evaluating a project's code.
export const systemColors={window:0x192332,field:0x202936,text:0xf2f5f9,accent:0x22549b,focus:0x70baff};
export type Color=number|keyof typeof systemColors;
export const families=["Source Sans 3","JetBrains Mono NL"];
export const appearanceDefaults={
    fontSize:15,fontFamily:families[0],bold:false,italic:false,underline:false,strikethrough:false,
    foreground:"text" as Color,background:"window" as Color,
};
export type AppearanceValues=Partial<typeof appearanceDefaults>;
export type AppearanceKey=keyof AppearanceValues;
export function validAppearance(key:string,value:unknown):boolean {
    if (!Object.hasOwn(appearanceDefaults,key)) return false;
    if (key==="foreground" || key==="background")
        return typeof value==="string"?Object.hasOwn(systemColors,value):
            typeof value==="number" && Number.isInteger(value) && value>=0 && value<=0xffffff;
    if (key==="fontSize") return typeof value==="number" && Number.isInteger(value) && value>=8 && value<=64;
    return typeof value===typeof appearanceDefaults[key as AppearanceKey];
}
export function rgb(color:Color) {return typeof color==="number"?color:systemColors[color];}

// Local values stay sparse. Resolve through the current layout tree so a
// parent change also affects inactive pages on their next layout.
export class Appearance {
    #local:AppearanceValues={};
    #parent?:Appearance;
    inherit(parent?:Appearance) { this.#parent=parent; }
    protected appearanceChanged() {}
    private set<K extends AppearanceKey>(key:K,value:AppearanceValues[K]) {
        if (value===this.#local[key]) return;
        if (value===undefined) delete this.#local[key];
        else {
            if (!validAppearance(key,value)) throw RangeError("Invalid "+key);
            this.#local[key]=value;
        }
        this.appearanceChanged();
    }
    resolved<K extends AppearanceKey>(key:K):AppearanceValues[K] {
        return this.#local[key]??this.#parent?.resolved(key);
    }
    get fontSize():number {return this.resolved("fontSize")??appearanceDefaults.fontSize;}
    set fontSize(v:number|undefined) {this.set("fontSize",v);}
    get fontFamily():string {return this.resolved("fontFamily")??appearanceDefaults.fontFamily;}
    set fontFamily(v:string|undefined) {this.set("fontFamily",v);}
    get bold():boolean {return this.resolved("bold")??appearanceDefaults.bold;}
    set bold(v:boolean|undefined) {this.set("bold",v);}
    get italic():boolean {return this.resolved("italic")??appearanceDefaults.italic;}
    set italic(v:boolean|undefined) {this.set("italic",v);}
    get underline():boolean {return this.resolved("underline")??appearanceDefaults.underline;}
    set underline(v:boolean|undefined) {this.set("underline",v);}
    get strikethrough():boolean {return this.resolved("strikethrough")??appearanceDefaults.strikethrough;}
    set strikethrough(v:boolean|undefined) {this.set("strikethrough",v);}
    get foreground() {return this.resolved("foreground");}
    set foreground(v:Color|undefined) {this.set("foreground",v);}
    get background() {return this.resolved("background");}
    set background(v:Color|undefined) {this.set("background",v);}
    get ink() {return rgb(this.foreground??"text");}
    get fill() {return this.background===undefined?undefined:rgb(this.background);}
    get mono() {return this.fontFamily===families[1];}
    get styled() {
        return this.mono || this.bold || this.italic || this.underline || this.strikethrough ||
            this.foreground!==undefined || this.background!==undefined;
    }
}

export interface ComponentInfo {
    group:string;
    container:boolean;
    nonvisual?:boolean;
    properties:Record<string,unknown>;
    events:string[];
}
function component(properties:Record<string,unknown>, events:string[]=[], container=false,
                   tabStop=true):ComponentInfo {
    return {
        group:container ? "Containers" : "Standard", container, events,
        properties:{
            visible:true,enabled:true,tabStop,accessibleName:"",...appearanceDefaults,foreground:undefined,background:undefined,
            align:"none",autoSize:false,minWidth:0,minHeight:0,maxWidth:0,maxHeight:0,
            margin:0,page:0,...properties,
        },
    };
}
function nonvisual(properties:Record<string,unknown>,events:string[]=[]):ComponentInfo {
    return {group:"Nonvisual",container:false,nonvisual:true,properties,events};
}
function display(properties:Record<string,unknown>,selectable=false):ComponentInfo {
    return {...component(properties,selectable?change:[],false,selectable),group:"Display and drawing"};
}
function input(properties:Record<string,unknown>,editable=true):ComponentInfo {
    return {...component(properties,editable?change:[],false,editable),group:"Input and feedback"};
}
const range={minimum:0,maximum:100,step:1,value:0};
const list={items:[],selectedIndex:-1,imageIndices:[]};
const panel = {padding:0};
const change = ["change"];
export const palette:Record<string,ComponentInfo> = {
    Label:component({text:""},[],false,false),
    Button:component({text:""},["click"]),
    TextBox:component({text:"",readOnly:false},change),
    Memo:component({text:"",readOnly:false},change),
    CheckBox:component({text:"",checked:false},change),
    RadioButton:component({text:"",checked:false,group:""},change),
    ComboBox:component({items:[],selectedIndex:-1},change),
    ListBox:component({items:[],selectedIndex:-1},change),
    ListView:display({...list,columns:1},true),
    TreeView:display({nodes:[],selectedIndex:-1},true),
    DataGrid:display({...list,columns:2,selectedColumn:0,readOnly:false},true),
    Image:display({resource:""}),
    Shape:display({kind:"rectangle",color:0x22549b}),
    SpinBox:input(range),
    Slider:input({...range,vertical:false}),
    ScrollBar:input({...range,vertical:false}),
    ProgressBar:input({value:0,maximum:100},false),
    DatePicker:input({value:"2000-01-01"}),
    TimePicker:input({value:"00:00:00"}),
    ColorPicker:input({selectedIndex:0}),
    FontPicker:input({selectedIndex:5}),
    Timer:nonvisual({enabled:true,interval:1000},["tick"]),
    OpenDialog:nonvisual({title:"",fileName:""}),
    SaveDialog:nonvisual({title:"",fileName:""}),
    FolderDialog:nonvisual({title:""}),
    Clipboard:nonvisual({}),
    ImageList:nonvisual({}),
    Panel:component(panel,[],true,false),
    GroupBox:component({...panel,text:""},[],true,false),
    TabControl:component({...panel,items:[],selectedIndex:0},change,true),
    Splitter:component({...panel,position:80,horizontal:false},change,true),
    FlowPanel:component(panel,[],true,false),
    GridPanel:component({...panel,columns:2},[],true,false),
    Canvas:{...component({},["paint","pointerDown","pointerUp","pointerCancel","pointerMove",
                             "wheel","keyDown","keyUp"]),group:"Display and drawing"},
    Action:{...nonvisual({text:"",shortcut:"",icon:"",hint:"",enabled:true,visible:true,
                          checked:false},["execute"]),group:"Commands"},
    MenuBar:{...nonvisual({items:[]}),group:"Commands"},
    PopupMenu:{...nonvisual({items:[]}),group:"Commands"},
    ToolBar:{...nonvisual({items:[]}),group:"Commands"},
    StatusBar:{...nonvisual({text:""}),group:"Commands"},
};

// Keep the legacy fontSize field readable even on graphical controls.
export const nonText=new Set(["Image","Shape","ProgressBar","Slider","ScrollBar"]);
for (const type of nonText) {
    for (const key of Object.keys(appearanceDefaults))
        if (key!=="background" && key!=="fontSize") delete palette[type].properties[key];
}

// Use the same names and input codes in the inspector and compiler.
export function parseShortcut(label:string) {
    const match=/^Ctrl\+(Shift\+)?([A-Z])$/i.exec(label);
    if (!match) throw Error("Expected Ctrl+letter or Ctrl+Shift+letter");
    const letter=match[2].toUpperCase();
    const code=[16,17,18,19,20,21,22,23,24,25,30,31,32,33,34,35,36,37,38,44,45,46,47,48,49,50]
        ["QWERTYUIOPASDFGHJKLZXCVBNM".indexOf(letter)];
    return {code,ctrl:true,shift:!!match[1],label:"Ctrl+"+(match[1]?"Shift+":"")+letter};
}

export function resourceName(path:string) {
    const name=path.slice("assets/".length),ext=name.split(".").pop()!.toLowerCase();
    const group=["png","bmp","gif","jpg","jpeg","webp"].includes(ext)?"images":
        ["otf","ttf","woff","woff2"].includes(ext)?"fonts":ext==="ico"?"icons":"files";
    const key=name.replace(/\.[^./]*$/,"").replace(/[^a-zA-Z0-9_$]/g,"_").replace(/^(?=\d|$)/,"_");
    return {group,key};
}
