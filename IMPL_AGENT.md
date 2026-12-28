# Implement an agreed outcome

Use the issue, approved design, pull request or explicit founder request as the assignment. Read [CONTRIBUTING.md](CONTRIBUTING.md), the relevant [vision](VISION.md) sections, code, tests and subsystem contracts. Check the branch and current changes. Identify the observable outcome, prerequisites and regressions to guard against. A roadmap entry alone does not authorize a change of direction.

## Sound foundations

Resolve ordinary implementation details independently. Raise consequential choices about behavior, public contracts, irreversible formats, safety or architecture with the founder. Make it clear what alternative you recommend and why.

- Define ownership, lifetime, synchronization and memory ordering under SMP. Avoid global serialization of unrelated kernel work.
- Account for resource exhaustion, invalid input, partial initialization, rollback and cleanup. Justify fixed capacities.
- Preserve kernel and userspace isolation. Validate boundaries and document unsafe code. Use the same production interfaces that ordinary applications use.
- For a syscall change, update the [ABI](docs/architecture/syscalls.md) and both [C](userspace/libraries/gultall.h) and [Rust](userspace/libraries/gultall.rs) bindings. Cover the register layout, validation, lifetime, errors and partial results.
- Update command definitions, manuals and user or architecture guides with the behavior. Keep version changes separate unless the assignment changes the release identity.

## Vertical integration

Reproduce the problem or establish the baseline. Implement a complete path through the relevant OS layers. Add focused tests for normal and failure cases. A host tool can drive the guest and inspect the result. The guest must perform the claimed operation.

Use [the source map](docs/development/source-tree.md) and [test guide](tools/TESTING.md). Run `just test`, focused suites and applicable `just test fmt` and `just test lint` checks. Exercise changed behavior on a normal image when possible. Identify instrumentation, fixture differences, KVM or software emulation and the exact hardware used. State unavailable coverage explicitly.

## Return for review

Follow the [Git workflow](git_for_gultall.md). Report the change, revision, reproduction commands, results, limitations and any open decisions. Keep disposable artifacts under `build/`. Describe substantive remaining debt as a linked issue or a proposed issue when posting is outside the assignment. Leave acceptance to the founder.
