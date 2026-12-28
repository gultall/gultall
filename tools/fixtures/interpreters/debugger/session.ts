declare const scriptArgs: string[];
declare function print(...args: unknown[]): void;
declare const Application: {
    peer(receiver: object): number;
    timer(id: number, delay: number, callback: () => void): void;
};
class Counter {
    value = 1;
    click(event: { form: Counter }) {
        let count = 1;
        count = this.double(count);
        this.value = count;
        print("value", this.value);
    }
    double(n: number): number {
        const factor = 2;
        return n * factor;
    }
}
function recurse(n: number): number {
    if (n) {
        const value = recurse(n - 1);
        return value + 1;
    }
    return 0;
}
function fail() {
    let detail = "original";
    try {
        try { throw 7; }
        catch (error) {
            throw error;
        }
    } finally {
        detail = "cleaned";
        print(detail);
    }
}
async function delayed(crash: boolean) {
    let label = "suspended";
    await Promise.resolve();
    label += ":resumed";
    if (crash) throw new Error(label);
    print(label);
}
const form = new Counter();
switch (scriptArgs[1]) {
case "sync":
    form.click({form});
    print(recurse(2));
    try { fail(); } catch { print("caught"); }
    fail();
    break;
case "async":
    delayed(false);
    print("interleaved");
    delayed(true);
    break;
case "native":
    Application.timer(Application.peer(form), 1, function (this: Counter) {
        const local = this.value;
        throw Error("timer");
    });
    break;
case "promise":
    Promise.reject("handled").catch(() => print("caught"));
    Promise.resolve().then(() => {
        const local = 42;
        throw "lost";
    });
    break;
case "runaway":
    print("running");
    while (true) {}
case "pause":
    let ticks = 0;
    print("ticking");
    while (true) {
        ticks++;
    }
}
