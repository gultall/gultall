// Pure data. The compiler and inspector can load this without opening a
// window, creating a component or evaluating a project's code.
export interface ComponentInfo {
    group:string;
    container:boolean;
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
    Panel:component(panel,[],true,false),
    GroupBox:component({...panel,text:""},[],true,false),
    TabControl:component({...panel,items:[],selectedIndex:0},change,true),
    Splitter:component({...panel,position:80,horizontal:false},change,true),
    FlowPanel:component(panel,[],true,false),
    GridPanel:component({...panel,columns:2},[],true,false),
    Canvas:{...component({},["paint","pointerDown","pointerUp","pointerCancel","pointerMove",
                             "wheel","keyDown","keyUp"]),group:"Display and drawing"},
};
