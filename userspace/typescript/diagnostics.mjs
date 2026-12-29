// Share the same structured source positions between Ctrl+F7 and the F5
// build process. Offsets are UTF-16. Limit replies like other editor queries.
export function studioDiagnostics(diagnostics) {
    return diagnostics.slice(0,256).map(d=>{
        const path=d.controller ?? d.path;
        // The compiler remaps handler errors to the actual method. For other
        // generated locations open the paired source, never a virtual offset.
        const generated=path!==d.path;
        const where=!generated && d.line!=null ? ":"+(d.line+1)+":"+(d.column+1) : "";
        const severity=d.warning?"Warning ":"";
        const code=d.code?"TS"+d.code+" ":"";
        return {path,component:d.component,offset:generated?0:d.offset,length:generated?0:d.length,warning:d.warning,
                label:(path??"Project")+where+" "+severity+code+d.message.split("\n")[0].slice(0,300)};
    });
}
