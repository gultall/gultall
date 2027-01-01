/* Runs as an ordinary foreground command on a disposable network test disk. */
#include "../../commands/common.h"

static int64_t launch(uint64_t flags, const char *path, const char *mode, const char *peer) {
    gultall_arg args[]={{PTR(path),user_strlen(path)},{PTR(mode),user_strlen(mode)},
                        {PTR("1"),1},{PTR(peer),peer ? user_strlen(peer) : 0}};
    gultall_spawn_environment_desc spawn={88,2,flags,PTR(path),user_strlen(path),
        PTR(args),peer ? 4 : 2,0,0,0,0};
    return gultall_process_spawn(PTR(&spawn));
}

static int collect(int64_t handle) {
    if(handle<0)return 99;
    gultall_wait_result result={0};
    gultall_wait_desc wait={64,1,0,PTR(&handle),1,0,PTR(&result),0};
    int64_t rc=gultall_process_wait(PTR(&wait));
    gultall_handle_close(handle);
    return rc==0 && result.kind==GULTALL_PROCESS_EXITED ? (int)result.status : 98;
}

static int child(uint64_t flags, const char *path, const char *mode, const char *peer) {
    return collect(launch(flags,path,mode,peer));
}

static int budget(const char *self) {
    // Each process submits only one request. The peer withholds this sequence.
    int64_t children[16];
    for(unsigned i=0;i<16;++i)
        children[i]=launch(0,self,i%2 ? "hold4":"hold6",0);
    int busy=0,expired=0;
    for(unsigned i=0;i<16;++i) {
        int status=collect(children[i]);
        if(status==20)++busy;
        if(status==21)++expired;
    }
    if(busy!=4 || expired!=12)return 22;
    return child(0,self,"recovered",0);
}

int payload_main(const gultall_startup *s) {
    const char *self="/bin/network-authority";
    const char **argv=(void*)s->argv;
    const char *mode=s->argc>1 ? argv[1] : "parent";
    if(user_equal(mode,"broker")) {
        const char *path="/bin/runas";
        gultall_arg args[]={{PTR(path),user_strlen(path)},{PTR("Administrator"),13},
                            {PTR(self),user_strlen(self)},{PTR("delegated"),9}};
        gultall_spawn_console_desc d={
            {128,3,GULTALL_SPAWN_DROP_NETWORK_ECHO,PTR(path),user_strlen(path),
             PTR(args),4,0,0,0,0},
            (uint64_t)gultall_console_default(),63,UINT64_MAX,0,0
        };
        return collect(gultall_process_spawn(PTR(&d)));
    }
#ifdef NETWORK_OUTSIDE_LOGIN
    mode="delegated";
#endif
    int denied=user_equal(mode,"restricted") || user_equal(mode,"grandchild") ||
               user_equal(mode,"delegated");
    gultall_icmp_echo_desc v4={.version=1,.family=4,.timeout_ms=3000,
        .destination={192,0,2,42}};
    gultall_icmp_echo_desc v6={.version=1,.family=6,.timeout_ms=3000,
        .destination={0x20,1,0x0d,0xb8,0,1,[15]=0x42}};
    if(user_equal(mode,"hold4") || user_equal(mode,"hold6")) {
        gultall_icmp_echo_desc *d=mode[4]=='4' ? &v4 : &v6;
        d->sequence=0xface;
        d->timeout_ms=5000;
        int64_t result=gultall_icmp_echo(d);
        return result==-11 ? 20 : result==-110 ? 21 : 23;
    }
    if(gultall_icmp_echo(&v4)!=(denied ? -13 : 0))return 10;
    if(gultall_icmp_echo(&v6)!=(denied ? -13 : 0))return 11;
    if(user_equal(mode,"recovered"))return 0;
    if(user_equal(mode,"delegated"))return 42;
    if(user_equal(mode,"parent")) {
        int code=child(0,self,"inherited",0);
        if(code)return code;
        code=child(GULTALL_SPAWN_DROP_NETWORK_ECHO,self,"restricted",0);
        if(code)return code;
        return budget(self);
    }
    if(user_equal(mode,"restricted")) {
        int code=child(0,self,"grandchild",0);
        if(code)return code;
    }
    if(child(0,"/bin/ping","-c","192.0.2.42")!=(denied ? 2 : 0))return 12;
    if(child(0,"/bin/ping","-c","2001:db8:1::42")!=(denied ? 2 : 0))return 13;
    return 0;
}
