# Resolve review findings

Read the [implementation guidance](IMPL_AGENT.md), current issue or design and the review against the relevant revision. Work on the existing change branch. Check for edits since review before modifying anything.

## Required corrections

For each finding, reproduce the failure or trace the reported path independently. When the evidence disagrees with the report, explain the difference with a reproducible example. Identify unresolved questions of scope or behavior for the founder.

Correct the underlying cause and add a regression test where feasible. Preserve existing behavior outside the correction. Keep instrumentation separate from production behavior. Update related interfaces, manuals and tests together. Keep unrelated debt out of the fix.

## Verification and resubmission

Run the original reproduction, affected [suites](tools/TESTING.md) and neighboring failure cases. For guest changes, verify the outcome in the running OS. Identify the tested profile and distinguish emulator coverage from physical hardware. Document anything you could not verify.

Keep corrections reviewable in the [branch history](git_for_gultall.md). For each finding report its disposition, revised code, evidence and remaining gaps. Return the updated revision for independent review.
