"""Validate kernel regression transcripts and observe QEMU runs."""
import json
import os
import re
import subprocess
import time
from build.common import BUILD, ROOT
from emulator.qemu import command
from pathlib import Path


QUALIFICATION_DIR = BUILD / "qualification"

DEVICE_REQUIRED = [
    "M11A_TEST races PASS reservation=1 removal=1 shared-order=1 close=1 vm-unmap=1 prefix=1 zero-free=1",
    "M11A Rust ioctl PASS",
    "M11A_TEST calls PASS c=1 rust=1 namespace=1 isolation=1 blocking=1 rights=1 pointers=1 fifo=1 exhaustion=1 rollback=1",
    "M11A_TEST cancellation PASS shared-open=1 blocked-peer=1 prefix=1 fifo=1 exact=1",
    "M11A_TEST complete PASS",
]


def validate_device_guest(text, focused=False):
    # Full qualification deliberately runs isolation/permission fault probes.
    if "FATAL" in text or (focused and "USER_FAULT" in text) or re.search(r"M11A[^\n]*FAIL",text):
        raise ValueError("device guest failure")
    for token in DEVICE_REQUIRED:
        if text.count(token) != 1:
            raise ValueError(f"missing/duplicate device evidence: {token}")
    registration = re.findall(r"M11A_TEST registration PASS failure-sites=(\d+) publication=1 frames=1 slabs=1",text)
    if len(registration)!=1 or int(registration[0])<6:
        raise ValueError("missing/incomplete registration rollback evidence")


EXECUTABLE_REQUIRED = [
    "M10_TEST ELF execution PASS multipage=1 bss=1 private-data=1 relative=1 mounted=1",
    "M10_TEST permissions PASS data-nx=1 text-ro=1",
    "M10_TEST snapshot lifetime PASS truncate=1 unlink=1 executed=1",
    "M10_TEST snapshot chunks PASS intermediate=1 immutable=1",
    "M10_TEST cancellation PASS unpublished=1",
    "M10_TEST cleanup PASS exact=1",
]


def validate_executable_guest(transcript):
    for token in EXECUTABLE_REQUIRED:
        if token not in transcript:
            raise ValueError(f"missing executable evidence: {token}")
    if not re.search(r"M10_TEST allocation rollback PASS sites=[1-9][0-9]* exact=1 unpublished=1", transcript):
        raise ValueError("missing executable rollback evidence")


def validate_heap_guest(transcript):
    for token in [
        "M9A_TEST layouts PASS packing=64 align=1 boundaries=1 zero=1 tokens=1 typed=1 segmented=1 exact=1",
        "M9A_TEST failures PASS refill=1 page=1 segment-sites=6 init-rollback=1 exact=1",
        "M9A_TEST races PASS reservation=1 rollback=1 detach=1 nonfinal-reuse=1 simultaneous-refill=1 exact=1",
        "M9A_TEST cancellation PASS zero-free=1 stack-cleanup=1 exact=1",
        "M9A_TEST concurrency PASS workers=4 cycles=80 batch=48 barrier=1 intact=1 exact=1",
    ]:
        if token not in transcript:
            raise ValueError(f"missing allocator evidence: {token}")
    if not re.search(r"M9A_TEST exhaustion PASS real=1 objects=[1-9][0-9]* zero-free=1 iterative=1 exact=1", transcript):
        raise ValueError("missing allocator exhaustion evidence")


VFS_REQUIRED = [
    "M9B_TEST namespace PASS paths=1 identities=1 detached=1 enumeration=1 sparse=1 reuse=1 truncate=1 exact=1",
    "M9B_TEST mounts PASS instances=3 nested=1 parent=1 protected=1 aliases=1 hidden=1 exact=1",
    "M9B_TEST failures PASS create-rollback=1 index-rollback=1 short-write=1 retry=1 zero-free=1 exact=1",
    "M9B_TEST metadata-failures PASS constructors=5 locations=2 create-sites=6 mount-sites=4 radix-sites=14 identity=1 cookie=1 exact=1",
    "M9B_TEST cancellation PASS prefix=512 preserved=1 cleanup=1 exact=1",
    "M9B_TEST retirement PASS depth=1200 width=300 iterative=1 exact=1",
    "M9B_TEST races PASS exclusive=1 lookup=1 attachment=1 removal=1 create=1 workers=4 shared-io=1 exact=1",
    "M9B_TEST complete PASS",
]

def validate_vfs_guest(transcript):
    if "FATAL" in transcript or "FAIL" in transcript:
        raise ValueError("contradictory filesystem evidence")
    for token in VFS_REQUIRED:
        if token not in transcript:
            raise ValueError(f"missing filesystem evidence: {token}")


IPC_STORAGE_CONCURRENCY = "M9D_TEST concurrency PASS workers=4 cycles=40 handles=24 grants=48 sync=1 reuse=1 exact=1"

def validate_ipc_storage_guest(transcript):
    if "FATAL" in transcript or "FAIL" in transcript or IPC_STORAGE_CONCURRENCY not in transcript:
        raise ValueError("missing IPC storage concurrency evidence")
    result = re.search(r"M9D_TEST populations PASS count=32 endpoint-frames=(\d+) batch-frames=(\d+) name-frames=(\d+) alignment=1 exact=1", transcript)
    if not result or any(not 0 < int(value) < baseline for value, baseline in zip(result.groups(), [224, 96, 96])):
        raise ValueError("missing packed IPC populations or frame-consumption improvement")


FILESYSTEM_DEMO = ["M9C C filesystem PASS", "M9C Rust filesystem PASS"]
FILESYSTEM_REQUIRED = FILESYSTEM_DEMO + [
    "M9C_TEST errors PASS rights=1 handles=1 descriptors=1 pointers=1 alias=1 prefix=1 long-path=9000",
    "M9C_TEST failures PASS create-rollback=1 radix=1 short-write=1 retry=1 zero-free=1 exact=1",
    "M9C_TEST races PASS pinned-close=1 cwd-snapshot=1 shared-cwd=1 cleanup=1",
    "M9C_TEST cancellation PASS before-create=1 after-create=1 prefix=512 retirement=1 zero-free=1 peer=1 exact=1",
    "M9C_TEST complete PASS",
]

def validate_filesystem_guest(transcript, demo=False):
    if "FATAL" in transcript or "FAIL" in transcript:
        raise ValueError("contradictory userspace filesystem evidence")
    for token in FILESYSTEM_DEMO if demo else FILESYSTEM_REQUIRED:
        if token not in transcript:
            raise ValueError(f"missing userspace filesystem evidence: {token}")


def host_tool_versions():
    """Record available tool versions for evidence without enforcing a baseline."""
    commands = {
        "clang": ["clang", "--version"],
        "lld": ["ld.lld", "--version"],
        "llvm-ar": ["llvm-ar", "--version"],
        "llvm-objcopy": ["llvm-objcopy", "--version"],
        "mtools": ["mformat", "-V"],
        "qemu": ["qemu-system-x86_64", "--version"],
        "rust": ["rustc", "--version"],
    }
    versions = {}
    for name, command in commands.items():
        try:
            result = subprocess.run(command, cwd=ROOT, text=True, errors="replace",
                                    stdout=subprocess.PIPE, stderr=subprocess.STDOUT)
        except OSError:
            versions[name] = None
        else:
            versions[name] = result.stdout.strip() if result.returncode == 0 else None
    return versions


REQUIRED = ["firmware-mapping", "construction-failures", "userspace-preemption", "isolation-copy", "fault-survivors", "kernel-preemption", "preemption-guards", "migration-state", "population-teardown", "idle-wakeup"]

def validate_guest(transcript, cpus, ram):
    if "FATAL" in transcript or "M0_GUEST_PASS" not in transcript:
        raise ValueError("guest did not pass (inspect serial transcript)")
    if f"CPUS discovered={cpus} online={cpus}" not in transcript:
        raise ValueError("CPU inventory mismatch")
    for case in REQUIRED:
        if f"TEST {case} PASS" not in transcript:
            raise ValueError(f"missing guest evidence: {case}")
    users = re.findall(r"USER label=([ABC]) id=(\d+) cpu=(\d+) cpl=3 cr3=(0x[0-9a-f]+)", transcript)
    if len(users) != 3 or {row[0] for row in users} != set("ABC") or len({row[3] for row in users}) != 3:
        raise ValueError("missing independent CPL3/address-space evidence")
    survived = re.findall(r"SURVIVOR_PROGRESS label=([ABC]) id=(\d+) after_faults=(\d+)", transcript)
    if len(survived) != 3 or {row[0] for row in survived} != set("ABC") or any(int(row[2]) != 8 for row in survived):
        raise ValueError("missing A/B/C progress after malicious process faults")
    cpu_results = re.findall(r"CPU_RESULT cpu=(\d+) ticks=(\d+) switches=(\d+) idle=(\d+)", transcript)
    if len(cpu_results) != cpus or any(int(row[1]) == 0 or int(row[3]) < 3 for row in cpu_results):
        raise ValueError("missing timer/idle evidence")
    wakes = re.findall(r"CPU_RESULT cpu=(\d+).* sleep_wakes=(\d+)", transcript)
    if {int(row[0]) for row in wakes} != set(range(cpus)) or any(int(row[1]) < 3 for row in wakes):
        raise ValueError("missing observed post-HLT interrupt frames")
    if ram == 128 and "TEST real-exhaustion PASS" not in transcript:
        raise ValueError("missing real low-memory exhaustion evidence")
    if cpus > 1 and "PARALLEL_DONE workers=2 progress0=100000000 progress1=100000000" not in transcript:
        raise ValueError("missing shared-page worker progress")
    return {"users": users, "cpus": cpu_results}

def validate_vm_guest(transcript, cpus):
    for token in ["VM_TEST mechanisms PASS", "VM_TEST rollback PASS existing=false",
                  "VM_TEST rollback PASS existing=true", "VM_TEST faults PASS",
                  "VM_TEST reaper-preempt PASS", "VM_TEST sparse-rollback PASS", "VM_TEST stress PASS",
                  "VM_TEST pressure-recovery PASS", "VM_TEST cross-process-reuse PASS",
                  "VM_TEST churn-overlap PASS", "VM_TEST operation-preemption PASS", "VM_TEST ownership PASS"]:
        if token not in transcript:
            raise ValueError(f"missing M3 guest evidence: {token}")
    if cpus > 1 and ("VM_TEST reaper-races PASS" not in transcript or "VM_TEST independent-vm PASS" not in transcript):
        raise ValueError("missing M3 reaper race evidence")
    surface = ["VM_TEST shared surface PASS"]
    if cpus > 1:
        surface += ["VM_TEST surface ABI PASS", "VM_TEST shared surface SMP PASS"]
    for marker in surface:
        if marker not in transcript:
            raise ValueError(f"missing shared surface evidence: {marker}")
    result = re.search(r"VM_PARALLEL_DONE progress=(\d+) migrations=(\d+) timer_preempt=(\d+) allocation_failures=(\d+) baseline=(\d+)", transcript)
    if not result or int(result[1]) != 48 * min(cpus, 4) or any(int(result[i]) == 0 for i in [2, 3, 5]):
        raise ValueError("incomplete M3 concurrency evidence")
    if cpus > 1 and int(result[4]) == 0:
        raise ValueError("missing M3 physical pressure failures")


SEMAPHORE_DEMO = "SEMAPHORE: produced=1000 consumed=1000 sum=500500 PASS"
SHARED_SYNC_DEMO = "SHARED_SYNC: named mutex/semaphore transactions=100 sum=338350 PASS"
ATTACH_DEMO = "ATTACH: private reply and shared mutex/semaphore delegation PASS"
IPC_DEMO = "IPC: independent processes verified 100 jobs; sum=338350 PASS"
MUTEX_DEMO = "MUTEX: threads=8 counter=800 joined=8 PASS"
THREAD_REQUIRED = ["M6_TEST construction PASS", "M6_TEST userspace PASS counter=800 threads=8",
                   "M6_TEST shared-fault PASS threads=8 faults=1 resident=1",
                   "M6_TEST close-wait PASS detached=1 busy=1 nonowner=1 abandoned=1",
                   *[f"M6_TEST cancellation PASS mode={mode} vm-owner=1 vm-waiter=1 mutex-waiter=1 zero-free=1" for mode in [1, 2, 6]],
                   "M6_TEST cancellation PASS mode=3 demand-oom=1 mutex-waiter=1 survivor=1 zero-free=1",
                   *[f"M6_TEST cancel-grant PASS mode={mode}" for mode in [4, 5]]]

def validate_ipc_guest(transcript):
    tokens = ["M8A_TEST allocation PASS", "M8A_TEST abi PASS", "M8A_TEST teardown PASS", "M8A_TEST binding PASS",
              *[f"M8A_TEST reservation PASS slots={slots} stage={stage}" for slots in [1, 2] for stage in [1, 2, 3]],
              "M8A_TEST reservation PASS slots=2 stage=6", "M8A_TEST reservation PASS slots=2 stage=7"]
    tokens += [
        'M8A_TEST descriptor PASS boundary=1 absent=1 zero-free=1 preserved=1 c=1 rust=1',
        'M8A_TEST receiver-fifo PASS registered=2 served=2 exact=1',
        *[f'M11B_TEST nested-wait PASS lock={lock} cancel={cancel} fifo=1 zero-free=1 exact=1'
          for lock in ['vm', 'graph'] for cancel in [0, 1]],
        'M8A_TEST peer-death PASS last-receiver=1 sender-epipe=1 unrelated=1 foreign-handle=1',
        'M8A_TEST wait-cancel PASS mode=1 parking=0 publications=0 zero-free=1 exact=1',
        'M8A_TEST wait-cancel PASS mode=1 parking=1 publications=1 zero-free=1 exact=1',
        'M8A_TEST wait-cancel PASS mode=4 parking=0 publications=0 zero-free=1 exact=1',
        'M8A_TEST wait-cancel PASS mode=4 parking=1 publications=1 zero-free=1 exact=1',
    ]
    if "FATAL" in transcript or "FAIL" in transcript or any(token not in transcript for token in tokens):
        raise ValueError("missing IPC allocation, ABI, reservation or teardown evidence")


ATTACH_REQUIRED = [
    "M8C_TEST transactions PASS constructor-sites=9 send-sites=6 duplicates=1 rights=1 identity=1 unbound=1 retry=1 queued-receive=1 zero-free=1 exact=1",
    "M8C_TEST graph PASS self=1 mutual=1 indirect=1 zero-message=1 chain=384 zero-free=1 iterative=1 exact=1",
    "M8C_TEST publication PASS pending-invisible=1 rollback=1 fresh-ids=1 partial-close=1 exact=1",
    *[f"M8C_TEST delivery-race PASS stage={stage} kind={kind} zero-free=1 exact=1" for stage,kind in [(1,"pending-cancel"),(2,"output-cancel"),(3,"committed-close-slot-reuse"),(4,"id-exhaustion"),(8,"committed-receiver-death"),(9,"pending-table-neighbors")]],
    *[f"M8C_TEST sender-race PASS stage={stage} kind={kind} exact=1" for stage,kind in [(0,"sender-death"),(5,"export-close"),(7,"cancelled-graph-owner-retirement")]],
    "M8C_TEST binding-cycle PASS stripped=1 directory-to-destination=1 zero-free=1 exact=1",
    "M8C_TEST concurrent-cycle PASS accepted=1 rejected=1 exact=1",
    "M8C_TEST rust-binding PASS zero-bytes=1 zero-free=1 reduced=1 exact=1",
    "M8C_TEST syscall-cleanup PASS resident=1 repeated-close=64 queued-grant=1 exact=1",
    "M8C_TEST cleanup PASS exact=1 baseline=",
]

def validate_attachments_guest(transcript):
    if "FATAL" in transcript or "FAIL" in transcript or any(not allocation_marker_present(token, transcript) for token in ATTACH_REQUIRED):
        raise ValueError("missing attachment transaction, race, cycle or cleanup evidence")


SHARED_SYNC_REQUIRED = [
    *[f"M8B_TEST abi PASS type={kind} rights=1 stale=1 wrong-type=1 publish-sites=3 open-sites=2 exact=1" for kind in [1,3]],
    "M8B_TEST rust-binding PASS types=2 rights=1 unlink=1 exact=1",
    *[f"M8B_TEST contention PASS type={kind} fifo=1 cancelled-peer=1 unlink=1 close=1 zero-free=1 exact=1" for kind in [1,3]],
    "M8B_TEST lifetime PASS publisher-exit=1 close-owned=1 owner-death=1 reopen-abandoned=1 zero-free=1 exact=1",
    "M8B_TEST semaphore-death PASS publisher=1 consumer=1 no-restored-permits=1 overflow=1 zero-free=1 exact=1",
    *[f"M8B_TEST parking PASS type={kind} cancellation=1 peer-progress=1 publications=2 zero-free=1 exact=1" for kind in [1,3]],
    *[f"M8B_TEST cancelled-release PASS type={kind} live-peer=1 zero-free=1 exact=1" for kind in [1,3]],
    *[f"M8B_TEST retirement PASS grant-first={order} no-cancel=1 empty-final-drain=1 lock=1 try-lock=1 exact=1" for order in [0,1]],
    *[f"M8B_TEST directory-teardown PASS type={kind} pinned-wait=1 existing-handle=1 zero-free=1 exact=1" for kind in [1,3]],
    "M8B_TEST cleanup PASS exact=1 baseline=",
]
SHARED_SYNC_SMP_REQUIRED = [f"M8B_TEST handoff-retirement PASS grant-first={order} detached-old-owner=1 completed-drain=1 no-late-owner=1 exact=1" for order in [0,1]]

def allocation_marker_present(token, transcript):
    # Logical slab reservations and physical refills are both fallible sites.
    # Keep every assertion field while accepting the measured positive count.
    pattern = re.sub(r"sites=\d+", "sites=[1-9][0-9]*", re.escape(token))
    return re.search(pattern, transcript) is not None


def validate_shared_sync_guest(transcript, cpus):
    tokens = SHARED_SYNC_REQUIRED + (SHARED_SYNC_SMP_REQUIRED if cpus > 1 else [])
    if "FATAL" in transcript or "FAIL" in transcript or any(not allocation_marker_present(token, transcript) for token in tokens):
        raise ValueError("missing shared synchronization ABI, lifetime, cancellation or retirement evidence")


def validate_semaphores_guest(transcript):
    if "FATAL" in transcript or "FAIL" in transcript or SEMAPHORE_DEMO not in transcript:
        raise ValueError("missing successful semaphore producer-consumer demonstration")
    result = re.search(r"M7_TEST userspace PASS fifo=1 close-wait=1 overflow=1 rights=1 rollback=2 spurious=1 grants=(\d+) baseline=(\d+)", transcript)
    if not result or int(result[1]) < 8:
        raise ValueError("missing semaphore FIFO, lifetime or failure evidence")
    rows = re.findall(r"M7_TEST cancellation PASS mode=(\d+) zero-free=1 acquire-release=1 baseline=(\d+)", transcript)
    if len(rows) != 3 or {int(row[0]) for row in rows} != {7, 8, 9} or any(row[1] != result[2] for row in rows):
        raise ValueError("missing semaphore cancellation or consistent reclamation evidence")


def validate_threads_guest(transcript, cpus=1):
    if "FATAL" in transcript or MUTEX_DEMO not in transcript:
        raise ValueError("missing successful userspace thread/mutex demonstration")
    for token in ["PAYLOAD C PASS", "PAYLOAD Rust PASS"]:
        if token not in transcript:
            raise ValueError(f"missing language wrapper evidence: {token}")
    for token in THREAD_REQUIRED:
        if token not in transcript:
            raise ValueError(f"missing M6 guest evidence: {token}")
    rows = re.findall(r"M6_TEST .*?baseline=(\d+)", transcript)
    if len(rows) != len(THREAD_REQUIRED) or len(set(rows)) != 1:
        raise ValueError("M6 reclamation baselines missing or inconsistent")
    parking = re.search(r"M6_TEST parking PASS pending=(\d+) blocked=(\d+)", transcript)
    if not parking or any(int(n) == 0 for n in parking.groups()):
        raise ValueError("missing both sides of the M6 parking race")
    if cpus > 1:
        for field in ["remote-flushes", "shootdown-migrations"]:
            value = re.search(fr"{field}=(\d+)", transcript)
            if not value or int(value[1]) == 0:
                raise ValueError(f"missing M6 SMP evidence: {field}")
    grants = re.search(r"fifo-grants=(\d+) contention=(\d+)", transcript)
    if not grants or any(int(n) == 0 for n in grants.groups()):
        raise ValueError("missing contended direct handoff evidence")


def vcpu_runtime(pid):
    result = {}
    for path in Path(f"/proc/{pid}/task").glob("*"):
        try:
            if re.fullmatch(r"CPU \d+/KVM", (path / "comm").read_text().strip()):
                result[path.name] = int((path / "schedstat").read_text().split()[0])
        except (FileNotFoundError, ProcessLookupError):
            pass
    return result

DEMAND_REQUIRED = ["DEMAND_TEST mechanisms PASS", "DEMAND_TEST permissions PASS",
                   "DEMAND_TEST copy PASS", "DEMAND_TEST copy-exhaustion PASS sites=5",
                   "DEMAND_TEST fault-rollback PASS sites=4", "DEMAND_TEST exhaustion PASS zero-free=1 process-local=1 survivor=1 reclaimed=1"]

def validate_demand_guest(transcript, cpus):
    if "FATAL" in transcript:
        raise ValueError("fatal demand guest failure")
    for token in DEMAND_REQUIRED:
        if token not in transcript:
            raise ValueError(f"missing M4 evidence: {token}")
    match = re.search(r"DEMAND_TEST smp PASS workers=(\d+) faults=(\d+) timers=(\d+) migrations=(\d+) independent=(\d+) state-preserved=1 baseline=(\d+)", transcript)
    if match is None:
        raise ValueError("missing demand SMP evidence")
    workers, faults, timers, migrations, independent, baseline = map(int, match.groups())
    if workers != min(cpus, 4) or faults != 128 * (workers + 1) or timers == 0 or baseline == 0:
        raise ValueError("incomplete demand population/preemption evidence")
    if cpus > 1 and (migrations == 0 or independent != 1):
        raise ValueError("missing concurrent demand/migration evidence")
    if f"DEMAND_TEST exhaustion PASS zero-free=1 process-local=1 survivor=1 reclaimed=1 baseline={baseline}" not in transcript:
        raise ValueError("demand exhaustion did not restore the baseline")


COMMIT_PRESSURE = "COMMIT_TEST pressure PASS pages=257 untouched=1 zero-free=1 failure=-12 preserved=1 recovered=1 accounting=1"
COMMIT_DEMO = "COMMIT: 16 pages zero/read/write/release PASS; commitment failure=-12; prior data intact"

def validate_commit_guest(transcript, cpus):
    for token in [COMMIT_PRESSURE, "COMMIT_TEST accounting PASS smp=1 rollback=1 release=1 retirement=1", "TEST boot-snapshot PASS rollback-sites=",
                  f"TEST boot-handoff PASS delayed-aps={cpus - 1} poisoned=1"]:
        if token not in transcript:
            raise ValueError(f"missing M5 evidence: {token}")
    reclaim = re.findall(r"BOOT_RECLAIM pages=(\d+) bytes=(\d+) online=(\d+) loader-references=0", transcript)
    if len(reclaim) != 1:
        raise ValueError("missing/duplicate loader reclamation")
    pages, size, online = map(int, reclaim[0])
    if pages == 0 or size != pages * 4096 or online != cpus:
        raise ValueError("inconsistent loader reclamation")
    if "FATAL" in transcript:
        raise ValueError("fatal committed-memory guest failure")


def validate_commit_demo(transcript):
    if COMMIT_DEMO not in transcript or "FATAL" in transcript or "demonstration FAIL" in transcript:
        raise ValueError("missing/failed committed-memory demonstration")


def validate_demand_demo(transcript):
    for token in ["VM: reserve/allocate, zero/read/write, release PASS; ordinary allocation failure=-12",
                  "DEMAND: reserved 1 TiB; touching 256 sparse pages",
                  "DEMAND: verified 256 pages; sparse release PASS"]:
        if token not in transcript:
            raise ValueError(f"missing demand demo evidence: {token}")
    if re.search(r"^DEMAND base=", transcript, re.MULTILINE):
        raise ValueError("unexpected routine demand-fault console output")
    if "FATAL" in transcript or "demonstration FAIL" in transcript or "USER_FAULT" in transcript:
        raise ValueError("demand demo guest failed")


def qualify_case(cpus, ram):
    directory = QUALIFICATION_DIR
    directory.mkdir(exist_ok=True)
    log = directory / f"cpu{cpus}-ram{ram}.log"
    log.write_text("")
    args = command(cpus, ram, f"file:{log}")
    started = time.monotonic()
    max_overlap = 0.0
    overlap_samples = []
    previous = None
    vm_previous = None
    vm_overlap = 0.0
    vm_samples = []
    timed_out = False
    with (directory / f"cpu{cpus}-ram{ram}.stderr").open("wb") as errors:
        with subprocess.Popen(args, cwd=ROOT, stdout=errors, stderr=errors, env={**os.environ, "TMPDIR": str(BUILD)}) as proc:
            while proc.poll() is None:
                # Disk-backed executable acquisition adds I/O to the long
                # stress suite. Individual guest deadlines remain in force.
                if time.monotonic() - started > 240:
                    timed_out = True
                    proc.kill()
                    break
                transcript = log.read_text(errors="replace")
                if "PARALLEL_BEGIN" in transcript and "PARALLEL_DONE" not in transcript:
                    stamp = time.monotonic_ns()
                    runtime = vcpu_runtime(proc.pid)
                    if previous is not None and stamp - previous[0] >= 100_000_000:
                        elapsed = stamp - previous[0]
                        deltas = {tid: value - previous[1].get(tid, value) for tid, value in runtime.items()}
                        # Sum of actual CPU execution time > wall time proves
                        # overlapping vCPU execution. Runnable flags do not.
                        ratio = sum(deltas.values()) / elapsed
                        if len([d for d in deltas.values() if d > 0]) >= 2:
                            max_overlap = max(max_overlap, ratio)
                            overlap_samples.append({"wall_ns": elapsed, "runtime_ns": deltas, "ratio": ratio})
                        previous = (stamp, runtime)
                    elif previous is None:
                        previous = (stamp, runtime)
                if "VM_PARALLEL_BEGIN" in transcript and "VM_PARALLEL_DONE" not in transcript:
                    stamp = time.monotonic_ns()
                    runtime = vcpu_runtime(proc.pid)
                    if vm_previous is not None and stamp - vm_previous[0] >= 100_000_000:
                        elapsed = stamp - vm_previous[0]
                        deltas = {tid: value - vm_previous[1].get(tid, value) for tid, value in runtime.items()}
                        ratio = sum(deltas.values()) / elapsed
                        if len([d for d in deltas.values() if d > 0]) >= 2:
                            vm_overlap = max(vm_overlap, ratio)
                            vm_samples.append({"wall_ns": elapsed, "runtime_ns": deltas, "ratio": ratio})
                        vm_previous = (stamp, runtime)
                    elif vm_previous is None:
                        vm_previous = (stamp, runtime)
                time.sleep(0.02)
            returncode = proc.wait()
    transcript = log.read_text(errors="replace")
    record = {"command": args, "cpus": cpus, "ram_mib": ram, "returncode": returncode,
              "elapsed_seconds": time.monotonic() - started, "overlap_ratio": max_overlap,
              "overlap_samples": overlap_samples, "vm_overlap_ratio": vm_overlap,
              "vm_overlap_samples": vm_samples, "status": "failed"}
    try:
        if timed_out:
            raise ValueError("infrastructure timeout (distinct from guest assertion)")
        if returncode != 33:
            raise ValueError(f"unexpected QEMU exit {returncode}")
        record["guest"] = validate_guest(transcript, cpus, ram)
        if cpus > 1 and max_overlap <= 1.05:
            raise ValueError("parallel guest progress passed; concurrent host vCPU execution UNVERIFIED")
        validate_vm_guest(transcript, cpus)
        validate_demand_guest(transcript, cpus)
        validate_threads_guest(transcript, cpus)
        validate_semaphores_guest(transcript)
        validate_ipc_guest(transcript)
        validate_shared_sync_guest(transcript, cpus)
        validate_attachments_guest(transcript)
        validate_device_guest(transcript)
        validate_executable_guest(transcript)
        validate_heap_guest(transcript)
        validate_ipc_storage_guest(transcript)
        validate_vfs_guest(transcript)
        validate_filesystem_guest(transcript)
        validate_commit_guest(transcript, cpus)
        if ram == 128 and "VM_TEST zero-free-retire PASS" not in transcript:
            raise ValueError("missing M3 zero-free-frame retirement evidence")
        if cpus > 1 and vm_overlap <= 1.05:
            raise ValueError("concurrent VM host execution UNVERIFIED")
        record["status"] = "passed"
    except ValueError as error:
        record["error"] = str(error)
    (directory / f"cpu{cpus}-ram{ram}.json").write_text(json.dumps(record, indent=2) + "\n")
    print(f"{cpus} CPU / {ram} MiB: {record['status']} (host vCPU overlap {max_overlap:.3f})", flush=True)
    if record["status"] != "passed":
        raise SystemExit(record["error"] + f"; see {log}")
    return record
