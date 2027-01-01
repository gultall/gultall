class Probe {
    button1_click() {
        let count = 1;
        print(count);
        if (count === 5) throw Error("Immediate changed count");
        print("Finished");
    }
}
import * as std from "std";
std.out.puts("Standard output from the application before the breakpoint\n");
std.out.flush();
std.err.puts("Standard error from the application before the breakpoint\n");
std.err.flush();
new Probe().button1_click();
