# SumAI RC14 — existing private CI repository

Use only the existing private test repository. RC12's branch and results remain intact. The launcher creates a new local root commit and pushes a new branch without force. It verifies the authenticated owner and private visibility. It does not create a repository. Existing branch conflicts are not overwritten.

From this folder, with Git, authenticated GitHub CLI and Node.js:

    node start-private-ci.mjs fatihcayiroglu/SumAI-Agent-CI-rc12-test
    node start-private-ci.mjs fatihcayiroglu/SumAI-Agent-CI-rc12-test --execute

The second command consumes GitHub Actions quota; check available minutes first. It triggers nine exact runtime/platform jobs, each running the 383 regression tests and the 6,000-call synthetic memory gate. The final acceptance job requires all nine job results and exact offline preflight reports. Memory gate success is enforced by each job exit status and all nine memory reports are independently recomputed by the matrix gate. No live model/API calls. No marketplace approval implied. Do not upload to a public repository. A successful push is not evidence of completed tests.
