# Fix records

The durable record of fixes to the Matchi agent: what was wrong, what was built, and why that approach beat the obvious alternatives. For people and future agents.

- `high-severity.md`: the 35 high-severity findings (branch `feat/high-severity-fixes`).
- `medium-severity.md`: the 50 medium-severity findings (branch `feat/medium-severity-fixes`). Two crucial follow-ups need a person and are deferred: rating the judge (E13) and the pre-launch work for learning across users (R15). See "Crucial follow-ups" at the top of that file.
- `low-severity.md`: the 9 low-severity findings (branch `feat/low-severity-fixes`); `low-severity-report.md` is the round's report.

Entry template, the same in every tier file:

    ### <ID> — <short title>
    **Status:** open | fixed | partly fixed | fixed — needs deploy step | blocked on input — code complete (as of commit <sha>)
    **Problem:** 2–4 concrete sentences.
    **Approach:** bullets, with file paths.
    **Why this approach:** the reasoning, and the alternative rejected.
    **Verification:** how it was checked, with measured numbers.
    **Open items:** only if any.

Rule: every fix adds or updates its entry in the same commit.
