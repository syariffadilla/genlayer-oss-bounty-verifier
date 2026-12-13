# OSS Bounty & GitHub PR Verifier — GenLayer Intelligent Contract

A trustless **Open-Source Software Bounty & GitHub Pull Request Verifier** built on **GenLayer**.

## Why Only GenLayer Can Do This

Open-source DAOs, grant councils, and protocol bounties currently depend on centralized committees to review GitHub Pull Requests against natural-language specifications. Traditional deterministic smart contracts cannot:
1. Read live GitHub Pull Request pages directly without centralized webhooks or off-chain bots.
2. Judge whether a PR's description, changes, and status satisfy natural-language acceptance criteria.
3. Combine decentralized AI review with deterministic on-chain bounty fulfillment and contributor reputation accounting.

`OSSBountyVerifier` implements this entire workflow natively on **GenVM**.

## Architecture & State Machine

```mermaid
stateDiagram-v2
    [*] --> OPEN: create_bounty() [Maintainer]
    OPEN --> CANCELLED: cancel_bounty() [Maintainer]
    OPEN --> SUB_PENDING: submit_pr() [Contributor]
    SUB_PENDING --> FULFILLED: evaluate_submission() [APPROVED -> credit points]
    SUB_PENDING --> OPEN: evaluate_submission() [CHANGES_REQUESTED / REJECTED]
```

## Equivalence Principle Design

This contract separates **financial/state consensus** from **human-readable review prose** using two complementary GenLayer Equivalence Principles:

1. **`gl.eq_principle.strict_eq` (Structured PR Verdict)**
   - Validators fetch the live canonical GitHub PR page `https://github.com/{repo_slug}/pull/{pr_number}` via `gl.nondet.web.render(pr_url, mode="text")` and evaluate it using `gl.nondet.exec_prompt(..., response_format="json")`.
   - The classification is normalized by `_parse_pr_outcome` into a single canonical `outcome` enum (`approved_merged`, `approved_open`, `changes_requested_unmerged`, `changes_requested_scope`, `rejected`). Every stored verdict and fulfillment field (`verdict`, `pr_merged`, `criteria_satisfied`, bounty status, winner, and `TreeMap[Address, u256]` reputation points) is derived deterministically solely from that `strict_eq`-verified `outcome` via `OUTCOME_SPEC`—leaving zero unvalidated leader fields.

2. **`gl.eq_principle.prompt_non_comparative` (Review Summary)**
   - Generates a concise 2-sentence review note explaining the verdict.
   - Validators verify the leader's summary against factual consistency criteria without rejecting equivalent wording.

## Security & Robustness Highlights

- **Deterministic Canonical GitHub URLs:** Contributors pass only an integer `pr_number`; the contract builds `https://github.com/{repo_slug}/pull/{pr_number}` deterministically from the maintainer-validated `owner/repo` slug (`^[A-Za-z0-9_.-]{1,64}/[A-Za-z0-9_.-]{1,100}$`), eliminating SSRF and phishing URLs.
- **Deterministic Merge Gate:** When `require_merged=True`, `_parse_pr_outcome` (and post-consensus invariant check) enforces that unmerged PRs (`approved_open`) deterministically downgrade to `changes_requested_unmerged` (`CHANGES_REQUESTED`).
- **Retry-Safe Fetch Handling:** Empty/unreachable GitHub page fetches revert (`UserError`) so transient fetch errors keep the submission `PENDING` rather than permanently rejecting it.
- **Prompt-Injection Isolation:** Live GitHub PR text and contributor notes are JSON-encoded (`json.dumps`) inside explicit untrusted-data boundaries.
- **Duplicate PR & Submission-Cap Protection:** Blocks duplicate `(bounty_id, pr_number)` submissions and enforces `max_submissions` per bounty.
- **Strict GenVM Storage Isolation:** Zero `self.*` storage reads or mutations inside non-deterministic closures; uses `Address`, `u256`, and `TreeMap`.

## Deploying & Testing in GenLayer Studio

1. Open [GenLayer Studio](https://studio.genlayer.com).
2. Create a new contract file and paste [contracts/oss_bounty_verifier.py](contracts/oss_bounty_verifier.py).
3. Click **Deploy** (constructor takes no arguments).
4. Test end-to-end with a real public GitHub repository & PR:
   - **Step 1 (`create_bounty`):**
     - `repo_slug`: `"genlayerlabs/genlayer-studio"`
     - `title`: `"Verify merged community improvement PR"`
     - `acceptance_criteria`: `"The Pull Request must be a legitimate, non-spam merged contribution to genlayerlabs/genlayer-studio with a clear title and description."`
     - `reward_points`: `500`
     - `require_merged`: `true`
     - `max_submissions`: `10`
   - **Step 2 (`submit_pr` — from a Contributor account):**
     - `bounty_id`: `1`
     - `pr_number`: `1` *(or any real merged PR number from `genlayerlabs/genlayer-studio`)*
     - `contributor_notes`: `"Submitting PR for decentralized AI bounty review."`
   - **Step 3 (`evaluate_submission`):**
     - `submission_id`: `1`
   - **Step 4 (Read Views):**
     - Call `get_submission(1)`, `get_bounty(1)`, `get_contributor_points("<contributor_address>")`, and `get_protocol_stats()`.

## Live Web App & GenLayer Studio Deployment

- **Live Web App (GitHub Pages):** https://syariffadilla.github.io/genlayer-oss-bounty-verifier/
- **Live-Tested Contract (Studio):** [`0xdC0e5fAD3362D94E624CC4Acd23E9F1096afbfAf`](https://explorer-studio.genlayer.com/address/0xdC0e5fAD3362D94E624CC4Acd23E9F1096afbfAf)
- **Full-Consensus Deployment (Studio):** [`0x943128eff3D8102575e57a13ce4210F07E7F5028`](https://explorer-studio.genlayer.com/address/0x943128eff3D8102575e57a13ce4210F07E7F5028)
- **End-to-End Finalized Transactions:**
  - `create_bounty`: [`0xafb19adb...34b20ff69`](https://explorer-studio.genlayer.com/tx/0xafb19adb198f50bedd8763a5c55969cf150047ba17708ac38b6186834b20ff69)
  - `submit_pr(1, 1)`: [`0x951ce3af...20b41fe25`](https://explorer-studio.genlayer.com/tx/0x951ce3af2f02cad8321f3c632539a5b2767909096a928fa653a148b20b41fe25)
  - `evaluate_submission(1)` (`EVALUATED`, `REJECTED` on unmerged PR): [`0xe777fa42...b02344a96`](https://explorer-studio.genlayer.com/tx/0xe777fa42f4aec6e136e780f74e42eea83601758e6cd28d47f1ce0f7b02344a96)

## Run the Frontend Locally

```bash
cd frontend
npm install
npm run dev
```

The React + `genlayer-js` frontend interacts directly with GenLayer Studio (`chainId: 61999`), supports MetaMask/Rabby and an instant auto-funded Studionet demo wallet, tracks the full transaction lifecycle (`preparing -> signing -> waiting -> finalized`), and queries on-chain contributor reputation points.

## Running Offline Unit Tests

```bash
python -m unittest discover -s tests -v
```
