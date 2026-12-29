//! Private hosted document helpers receive a read handle on fd 3 and two pipes.
use crate::{
    desktop::{Handle, Result, status},
    fs,
};
use gultall_syscall as p;

fn pipe() -> Result<(Handle, Handle)> {
    let mut ends = p::PipeEnds::default();
    // SAFETY: exclusive resident output until return.
    status(unsafe { p::pipe_create(&mut ends) })?;
    Ok((Handle(ends.read), Handle(ends.write)))
}

pub(crate) fn write(pipe: &Handle, mut data: &[u8]) -> Result<()> {
    while !data.is_empty() {
        let d = p::FsIoDesc {
            size: size_of::<p::FsIoDesc>() as u64,
            version: 1,
            flags: 0,
            handle: pipe.0,
            offset: 0,
            buffer: data.as_ptr() as u64,
            bytes: data.len().min(65536) as u64,
        };
        // SAFETY: descriptor and source remain resident through each short write.
        let n = status(unsafe { p::fs_write(&d as *const _ as u64) })? as usize;
        if n == 0 {
            return Err(-5);
        }
        data = data.get(n..).ok_or(-5)?;
    }
    Ok(())
}
pub(crate) fn read(pipe: &Handle, mut data: &mut [u8]) -> Result<()> {
    while !data.is_empty() {
        let len = data.len().min(65536);
        let n = fs::read(pipe, 0, &mut data[..len])?;
        if n == 0 {
            return Err(-5);
        }
        data = &mut data[n..];
    }
    Ok(())
}

pub(crate) fn start(path: &[u8], file: &Handle) -> Result<(Handle, Handle)> {
    let (input, send_to) = pipe()?;
    let (output, from_child) = pipe()?;
    let arg = p::Arg {
        address: path.as_ptr() as u64,
        bytes: path.len() as u64,
    };
    let fds = [
        p::SpawnFd {
            fd: 0,
            parent_handle: input.0,
        },
        p::SpawnFd {
            fd: 1,
            parent_handle: from_child.0,
        },
        p::SpawnFd {
            fd: 3,
            parent_handle: file.0,
        },
    ];
    let call = p::SpawnHostedDesc {
        fds: fds.as_ptr() as u64,
        fd_count: fds.len() as u64,
        base: p::SpawnStreamsDesc {
            base: p::SpawnConsoleDesc {
                base: p::SpawnEnvironmentDesc {
                    size: size_of::<p::SpawnHostedDesc>() as u64,
                    version: 8,
                    flags: 0,
                    path: path.as_ptr() as u64,
                    path_bytes: path.len() as u64,
                    arguments: &arg as *const _ as u64,
                    argument_count: 1,
                    grants: 0,
                    grant_count: 0,
                    environment: 0,
                    environment_count: 0,
                },
                foreground: 0,
                console_rights: 0,
                output_grant: 0,
                input_authority: 0,
                input_profile: 0,
            },
            stdin_handle: 0,
            stdout_handle: 0,
            stderr_handle: 0,
        },
    };
    // SAFETY: all referenced handles, path and descriptor survive spawn. No desktop grants.
    let _child = Handle::new(unsafe { p::process_spawn(&call as *const _ as u64) })?;
    drop((input, from_child));
    Ok((send_to, output))
}
