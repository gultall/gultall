export class Notes implements Controls {
    body = {text: "keep"};
    clear(form: Controls) {
        /* 📝 */ form.body.text =
            42;
    }
}
