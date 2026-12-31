function exercise() {
    let count = 1;
    print(count);
    if (count === 5) throw Error("Immediate changed count");
    print("Finished");
}
exercise();
