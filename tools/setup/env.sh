# Source this file from Bash in a Gultall checkout.
if [[ "${BASH_SOURCE[0]}" == "$0" ]]; then
    echo 'Run source tools/setup/env.sh in your current shell.' >&2
    exit 1
fi
if [[ -f "$(dirname "${BASH_SOURCE[0]}")/../../build/venv/bin/activate" ]]; then
    source "$(dirname "${BASH_SOURCE[0]}")/../../build/venv/bin/activate"
fi
export PATH="${CARGO_HOME:-$HOME/.cargo}/bin:/usr/sbin:$PATH"
if [[ -z ${GULTALL_OVMF:-} ]]; then
    if [[ -r /usr/share/edk2/ovmf/OVMF_CODE.fd ]]; then
        export GULTALL_OVMF=/usr/share/edk2/ovmf/OVMF_CODE.fd
    elif [[ -r /usr/share/OVMF/OVMF_CODE_4M.fd ]]; then
        export GULTALL_OVMF=/usr/share/OVMF/OVMF_CODE_4M.fd
    fi
fi
