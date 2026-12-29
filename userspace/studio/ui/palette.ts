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
    Image:display({}),
    Shape:display({kind:"rectangle",color:0x22549b}),
    SpinBox:input(range),
    Slider:input({...range,vertical:false}),
    ScrollBar:input({...range,vertical:false}),
    ProgressBar:input({value:0,maximum:100},false),
    DatePicker:input({value:"2000-01-01"}),
    TimePicker:input({value:"00:00:00"}),
    ColorPicker:input({selectedIndex:0}),
    FontPicker:input({selectedIndex:5}),
    Timer:nonvisual({interval:1000},["tick"]),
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
};
