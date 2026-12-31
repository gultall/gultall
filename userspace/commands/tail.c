#include "lines.h"
#include "stdin.h"

// Streams cannot seek. Count lines when their first byte arrives so a
// final newline never evicts a real line. Compact amortized over discarded
// bytes, and grow only with the retained suffix, even for a huge -n.
static int stream_tail(uint64_t n,unsigned char *chunk,uint64_t size) {
    user_buffer kept={0};
    uint64_t start=0,lines=0;
    bool beginning=true;
    int status=0;
    while(n) {
        int64_t read=command_stdin(chunk,size);
        if(read<0) {
            status=error("tail","-",read);
            break;
        }
        if(!read) {
            if(kept.length && !put(kept.data+start,kept.length-start))status=1;
            break;
        }
        for(uint64_t i=0;i<(uint64_t)read;) {
            if(beginning) {
                if(lines<n)lines++;
                else {
                    while(kept.data[start++]!='\n') {}
                    if(start>=kept.length-start) {
                        kept.length-=start;
                        for(uint64_t j=0;j<kept.length;j++)kept.data[j]=kept.data[start+j];
                        start=0;
                    }
                }
            }
            uint64_t first=i;
            while(i<(uint64_t)read && chunk[i++]!='\n') {}
            beginning=chunk[i-1]=='\n';
            if(!user_append(&kept,chunk+first,i-first)) {
                status=error("tail","-",-12);
                goto done;
            }
        }
    }
    done:user_free(&kept);
    return status;
}
int payload_main(const gultall_startup *s) {
    const char **v=(void*)s->argv;
    uint64_t c=s->argc,i,n;
    if(!line_options(c,v,&i,&n))return usage("tail [-n N | -N] [--] [FILE...]");
    int status=0;
    uint64_t first=i;
    static unsigned char b[4096];
    do {
        const char *name=i<c?v[i]:"-";
        bool stream=user_equal(name,"-");
        int64_t h=0,r;
        gultall_fs_metadata m;
        if(!stream) {
            h=open_path(name,0,GULTALL_FS_READ|GULTALL_FS_METADATA);
            if(h<0) {
                status=error("tail",name,h);
                continue;
            }
            r=metadata(h,&m);
            if(r<0||m.kind!=GULTALL_FS_FILE_KIND) {
                status=error("tail",name,r<0?r:-22);
                gultall_handle_close(h);
                continue;
            }
        }
        if(c-first>1) {
            if(i>first)text("\n");
            text("==> ");
            text(name);
            text(" <==\n");
        }
        if(stream) {
            if(stream_tail(n,b,sizeof b))status=1;
            continue;
        }
        uint64_t end=m.bytes,start=end,lines=0,scan=end;
        if(n) {
            start=0;
            while(scan) {
                uint64_t at=scan>sizeof b?scan-sizeof b:0,len=scan-at;
                r=io(29,h,b,len,at);
                if(r<0||(uint64_t)r!=len) {
                    status=error("tail",v[i],r<0?r:-5);
                    goto next;
                }
                for(uint64_t j=len;j>0;j--) {
                    uint64_t pos=at+j-1;
                    if(b[j-1]=='\n'&&pos!=end-1&&++lines==n) {
                        start=pos+1;
                        goto found;
                    }
                }
                scan=at;
            }
        }
        found:while(start<end) {
            uint64_t len=end-start;
            if(len>sizeof b)len=sizeof b;
            r=io(29,h,b,len,start);
            if(r<0||(uint64_t)r!=len) {
                status=error("tail",v[i],r<0?r:-5);
                break;
            }
            if(!put(b,r)) {
                status=1;
                break;
            }
            start+=r;
        }
        next:gultall_handle_close(h);
    } while(++i<c);
    command_stdin_close();
    return finish(status);
}
