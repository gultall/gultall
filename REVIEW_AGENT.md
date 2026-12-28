# Independent review

## Authoritative inputs

Review the requested issue, proposal or pull request independently of the implementation. Establish the actual base and head revisions, agreed outcome, relevant [vision](VISION.md), [design](docs/design/README.md) and current contracts. Check the entire change including corrections. Identify the revision you evaluated and any intervening edits.

## Architectural soundness

Trace the changed path through its callers. Check resource accounting, ownership, concurrency, isolation, failure propagation, cleanup and compatibility. Compare interfaces with their documented guarantees, language bindings and consumers. Verify that test-only mechanisms stay confined to their intended builds.

## Independent validation

Use the author’s results as context. Select your own checks from [the test guide](tools/TESTING.md) and run representative cases yourself. Include a realistic interaction outside the scripted happy path and an error or recovery case. Exercise the normal image when evaluating user-facing behavior. For changes affecting persistence, verify after a clean shutdown and restart. Evaluate [performance](METRICS.md) when relevant.

Report the exact configuration and commands, including unavailable dependencies or hardware. Distinguish confirmed results from observations supplied by others. Record incomplete validation if a required outcome cannot be established. Never infer a physical result from an emulator.

## Reporting findings

Lead with the highest-impact findings. For each, state the affected source location, conditions, expected behavior, observed behavior, user impact and a reproduction or test. Treat regressions, missing agreed functionality and unsound contracts as blocking. Separate optional improvements and unrelated debt. Flag product decisions for the founder.

When no blocking findings remain, say so and identify residual risk. On resubmission, verify the original failure and inspect the correction for new regressions. Return the review to the requester. Follow the [Git workflow](git_for_gultall.md) for publication authority.
