// Pure data. The compiler and inspector can load this without opening a
// window, creating a component or evaluating a project's code.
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
            visible:true,enabled:true,tabStop,accessibleName:"",fontSize:15,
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
