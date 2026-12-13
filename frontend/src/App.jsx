import React, { useEffect, useState, useCallback } from "react";
import {
  DEFAULT_CONTRACT_ADDRESS,
  EXPLORER_BASE,
  connectBrowserWallet,
  executeWriteWithLifecycle,
  fundStudionetAddress,
  getOrCreateSessionAccount,
  readContractView,
} from "./genlayerClient";

const SHORT = (addr) => (addr ? `${addr.slice(0, 6)}...${addr.slice(-4)}` : "—");

export default function App() {
  const [contractAddress, setContractAddress] = useState(DEFAULT_CONTRACT_ADDRESS);
  const [walletMode, setWalletMode] = useState("none"); // none | browser | session
  const [walletAddress, setWalletAddress] = useState("");
  const [sessionAccount, setSessionAccount] = useState(null);

  const [stats, setStats] = useState({ total_bounties: 0, total_submissions: 0, total_bounties_fulfilled: 0 });
  const [bounties, setBounties] = useState([]);
  const [submissions, setSubmissions] = useState([]);
  const [myPoints, setMyPoints] = useState(0);
  const [lookupAddr, setLookupAddr] = useState("");
  const [lookupPoints, setLookupPoints] = useState(null);
  const [loading, setLoading] = useState(false);
  const [tab, setTab] = useState("board");
  const [txState, setTxState] = useState(null);

  // Create Bounty form
  const [repoSlug, setRepoSlug] = useState("genlayerlabs/genlayer-studio");
  const [title, setTitle] = useState("Verify merged community improvement PR");
  const [criteria, setCriteria] = useState(
    "A legitimate, non-spam merged Pull Request improving code, tests, or documentation on genlayerlabs/genlayer-studio."
  );
  const [rewardPoints, setRewardPoints] = useState(500);
  const [requireMerged, setRequireMerged] = useState(true);
  const [maxSubmissions, setMaxSubmissions] = useState(10);

  // Submit PR form
  const [subBountyId, setSubBountyId] = useState(1);
  const [prNumber, setPrNumber] = useState(10);
  const [notes, setNotes] = useState("Submitting Pull Request for decentralized GenLayer AI evaluation.");

  const activeAddress = walletMode === "browser" ? walletAddress : sessionAccount?.address || "";

  const loadOnChainData = useCallback(async () => {
    if (!contractAddress || !contractAddress.startsWith("0x")) return;
    setLoading(true);
    try {
      const s = await readContractView(contractAddress, "get_protocol_stats", []);
      setStats({
        total_bounties: Number(s?.total_bounties || 0),
        total_submissions: Number(s?.total_submissions || 0),
        total_bounties_fulfilled: Number(s?.total_bounties_fulfilled || 0),
      });

      const bTotal = Math.min(Number(s?.total_bounties || 0), 20);
      const loadedBounties = [];
      for (let i = bTotal; i >= 1; i--) {
        try {
          const b = await readContractView(contractAddress, "get_bounty", [i]);
          loadedBounties.push(b);
        } catch {
          // ignore
        }
      }
      setBounties(loadedBounties);

      const sTotal = Math.min(Number(s?.total_submissions || 0), 20);
      const loadedSubs = [];
      for (let i = sTotal; i >= 1; i--) {
        try {
          const sub = await readContractView(contractAddress, "get_submission", [i]);
          loadedSubs.push(sub);
        } catch {
          // ignore
        }
      }
      setSubmissions(loadedSubs);

      if (activeAddress) {
        try {
          const pts = await readContractView(contractAddress, "get_contributor_points", [activeAddress]);
          setMyPoints(Number(pts || 0));
        } catch {
          setMyPoints(0);
        }
      }
    } catch (err) {
      setTxState({ stage: "error", message: `Failed reading contract: ${err.message}`, error: true });
    } finally {
      setLoading(false);
    }
  }, [contractAddress, activeAddress]);

  useEffect(() => {
    loadOnChainData();
  }, [loadOnChainData]);

  const handleConnectBrowser = async () => {
    try {
      const addr = await connectBrowserWallet();
      setWalletMode("browser");
      setWalletAddress(addr);
      setTxState({ stage: "finalized", message: `Connected browser wallet ${SHORT(addr)} on GenLayer Studio.` });
    } catch (err) {
      setTxState({ stage: "error", message: err.message, error: true });
    }
  };

  const handleActivateSession = async () => {
    try {
      const acc = getOrCreateSessionAccount();
      setSessionAccount(acc);
      setWalletMode("session");
      setTxState({
        stage: "waiting",
        message: `Activated Studionet demo wallet (${SHORT(acc.address)}). Requesting test GEN...`,
      });
      try {
        await fundStudionetAddress(acc.address);
      } catch {
        // ignore if already funded
      }
      setTxState({ stage: "finalized", message: `Studionet demo wallet ready: ${acc.address}` });
    } catch (err) {
      setTxState({ stage: "error", message: err.message, error: true });
    }
  };

  const runWrite = async (functionName, args) => {
    try {
      await executeWriteWithLifecycle({
        contractAddress,
        walletMode,
        walletAddress,
        sessionAccount,
        functionName,
        args,
        onStage: (stage, message, txHash) => {
          setTxState({ stage, message, txHash, error: false });
        },
      });
      await loadOnChainData();
    } catch (err) {
      setTxState({
        stage: "error",
        message: err?.shortMessage || err?.message || String(err),
        error: true,
      });
    }
  };

  const handleCreateBounty = async (e) => {
    e.preventDefault();
    await runWrite("create_bounty", [
      repoSlug.trim(),
      title.trim(),
      criteria.trim(),
      Number(rewardPoints),
      Boolean(requireMerged),
      Number(maxSubmissions),
    ]);
  };

  const handleSubmitPr = async (e) => {
    e.preventDefault();
    await runWrite("submit_pr", [Number(subBountyId), Number(prNumber), notes.trim()]);
  };

  const handleLookupPoints = async (e) => {
    e.preventDefault();
    try {
      const pts = await readContractView(contractAddress, "get_contributor_points", [lookupAddr.trim()]);
      setLookupPoints(Number(pts || 0));
    } catch (err) {
      setTxState({ stage: "error", message: err.message, error: true });
    }
  };

  const statusPill = (status) => {
    if (status === "OPEN" || status === "APPROVED" || status === "FULFILLED")
      return <span className="pill">{status}</span>;
    if (status === "PENDING" || status === "CHANGES_REQUESTED") return <span className="pill warn">{status}</span>;
    if (status === "REJECTED" || status === "CANCELLED") return <span className="pill danger">{status}</span>;
    return <span className="pill info">{status}</span>;
  };

  return (
    <div className="container">
      <header className="header">
        <div className="brand">
          <img
            src="./logo.jpg"
            alt="OSS Bounty Verifier"
            className="brand-badge"
            style={{ objectFit: "cover", padding: 0 }}
          />
          <div>
            <h1>OSS Bounty &amp; GitHub PR Verifier</h1>
            <p>
              Trustless open-source PR evaluation &amp; on-chain contributor reputation powered by GenLayer
            </p>
          </div>
        </div>
        <div className="wallet-bar">
          {activeAddress && (
            <span className="pill info mono">
              {SHORT(activeAddress)} · {myPoints} pts
            </span>
          )}
          <button className="btn btn-primary" onClick={handleConnectBrowser}>
            Connect MetaMask / Rabby
          </button>
          <button className="btn" onClick={handleActivateSession}>
            Instant Studionet Demo Wallet
          </button>
        </div>
      </header>

      <div className="contract-bar">
        <span style={{ color: "var(--muted)", fontWeight: 600 }}>Studio Contract (Chain 61999):</span>
        <input
          value={contractAddress}
          onChange={(e) => setContractAddress(e.target.value.trim())}
          aria-label="Contract Address"
        />
        <button className="btn btn-small" onClick={loadOnChainData} disabled={loading}>
          {loading ? "Syncing..." : "Refresh On-Chain"}
        </button>
        <a
          className="btn btn-small"
          href={`${EXPLORER_BASE}/address/${contractAddress}`}
          target="_blank"
          rel="noreferrer"
        >
          Explorer ↗
        </a>
      </div>

      {txState && (
        <div className={`card tx-banner ${txState.error ? "error" : txState.stage === "finalized" ? "success" : ""}`}>
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 10 }}>
            <strong>{txState.error ? "Transaction Error" : "GenLayer Transaction Lifecycle"}</strong>
            <button className="btn btn-small" onClick={() => setTxState(null)}>
              Dismiss
            </button>
          </div>
          <p style={{ margin: "8px 0 4px", fontSize: 13 }}>{txState.message}</p>
          {txState.txHash && (
            <p className="meta-row mono">
              Tx Hash:{" "}
              <a href={`${EXPLORER_BASE}/tx/${txState.txHash}`} target="_blank" rel="noreferrer">
                {txState.txHash} ↗
              </a>
            </p>
          )}
          {!txState.error && (
            <div className="stepper">
              {["preparing", "signing", "waiting", "finalized"].map((step, i) => {
                const order = { preparing: 0, signing: 1, waiting: 2, finalized: 3 };
                const cur = order[txState.stage] ?? 0;
                const cls = i < cur || txState.stage === "finalized" ? "done" : i === cur ? "active" : "";
                return (
                  <span key={step} className={`step-chip ${cls}`}>
                    {i + 1}. {step.toUpperCase()}
                  </span>
                );
              })}
            </div>
          )}
        </div>
      )}

      <section className="stats-grid">
        <div className="card">
          <div className="stat-label">Total Bounties</div>
          <div className="stat-val">{stats.total_bounties}</div>
        </div>
        <div className="card">
          <div className="stat-label">PR Submissions</div>
          <div className="stat-val">{stats.total_submissions}</div>
        </div>
        <div className="card">
          <div className="stat-label">Fulfilled Bounties</div>
          <div className="stat-val" style={{ color: "var(--ok)" }}>
            {stats.total_bounties_fulfilled}
          </div>
        </div>
        <div className="card">
          <div className="stat-label">URL Security</div>
          <div className="stat-val" style={{ fontSize: 16, marginTop: 12, color: "#c7d2fe" }}>
            Deterministic GitHub URL + strict_eq
          </div>
        </div>
      </section>

      <div className="tabs">
        <button className={`tab ${tab === "board" ? "active" : ""}`} onClick={() => setTab("board")}>
          Live Bounty Board ({bounties.length} Bounties · {submissions.length} PRs)
        </button>
        <button className={`tab ${tab === "create" ? "active" : ""}`} onClick={() => setTab("create")}>
          1. Post Bounty
        </button>
        <button className={`tab ${tab === "submit" ? "active" : ""}`} onClick={() => setTab("submit")}>
          2. Submit GitHub PR
        </button>
        <button className={`tab ${tab === "reputation" ? "active" : ""}`} onClick={() => setTab("reputation")}>
          3. Contributor Reputation
        </button>
      </div>

      {tab === "board" && (
        <div className="grid-2">
          <div className="card">
            <h2 style={{ marginTop: 0, fontSize: 17 }}>On-Chain OSS Bounties</h2>
            {bounties.length === 0 ? (
              <p className="meta-row">No bounties posted yet.</p>
            ) : (
              bounties.map((b) => (
                <div key={b.id} className="item-card">
                  <div className="item-head">
                    <strong>
                      #{b.id} · {b.title}
                    </strong>
                    {statusPill(b.status)}
                  </div>
                  <div className="meta-row mono">
                    Repo:{" "}
                    <a href={`https://github.com/${b.repo_slug}`} target="_blank" rel="noreferrer">
                      {b.repo_slug} ↗
                    </a>
                  </div>
                  <div className="meta-row">
                    <strong>Criteria:</strong> {b.acceptance_criteria}
                  </div>
                  <div className="meta-row mono">
                    Reward: <strong>{b.reward_points} pts</strong> · Require Merged:{" "}
                    <strong>{String(b.require_merged)}</strong> · Slots: {b.submission_count}/{b.max_submissions}
                  </div>
                  <div className="meta-row mono">
                    Maintainer: {SHORT(b.maintainer)} {b.winner ? `· Winner: ${SHORT(b.winner)}` : ""}
                  </div>
                  {b.status === "OPEN" && (
                    <div style={{ display: "flex", gap: 8, marginTop: 10 }}>
                      <button
                        className="btn btn-primary btn-small"
                        onClick={() => {
                          setSubBountyId(b.id);
                          setTab("submit");
                        }}
                      >
                        Submit PR for #{b.id}
                      </button>
                    </div>
                  )}
                </div>
              ))
            )}
          </div>

          <div className="card">
            <h2 style={{ marginTop: 0, fontSize: 17 }}>Submitted Pull Requests &amp; Verdicts</h2>
            {submissions.length === 0 ? (
              <p className="meta-row">No PR submissions yet.</p>
            ) : (
              submissions.map((sub) => (
                <div key={sub.id} className="item-card">
                  <div className="item-head">
                    <strong>
                      Submission #{sub.id} (Bounty #{sub.bounty_id} · PR #{sub.pr_number})
                    </strong>
                    {statusPill(sub.verdict || sub.status)}
                  </div>
                  <div className="meta-row mono">
                    Canonical PR:{" "}
                    <a href={sub.pr_url} target="_blank" rel="noreferrer">
                      {sub.pr_url} ↗
                    </a>
                  </div>
                  <div className="meta-row">
                    <strong>Contributor Notes:</strong> {sub.contributor_notes}
                  </div>
                  <div className="meta-row mono">Contributor: {SHORT(sub.contributor)}</div>
                  {sub.status === "EVALUATED" ? (
                    <>
                      <div className="meta-row mono" style={{ marginTop: 8 }}>
                        Outcome: <strong>{sub.outcome}</strong> · Merged: <strong>{String(sub.pr_merged)}</strong> ·
                        Criteria Met: <strong>{String(sub.criteria_satisfied)}</strong>
                      </div>
                      {sub.review_summary && <div className="review-box">{sub.review_summary}</div>}
                    </>
                  ) : (
                    <div style={{ marginTop: 10 }}>
                      <button
                        className="btn btn-primary btn-small"
                        onClick={() => runWrite("evaluate_submission", [Number(sub.id)])}
                      >
                        Run Live Consensus PR Evaluation
                      </button>
                    </div>
                  )}
                </div>
              ))
            )}
          </div>
        </div>
      )}

      {tab === "create" && (
        <div className="card" style={{ maxWidth: 680 }}>
          <h2 style={{ marginTop: 0, fontSize: 18 }}>Post New On-Chain OSS Bounty</h2>
          <p className="meta-row" style={{ marginBottom: 16 }}>
            Pin a GitHub <code>owner/repo</code> slug and acceptance criteria on GenLayer. The contract deterministically
            builds canonical PR URLs so contributors cannot spoof external endpoints.
          </p>
          <form onSubmit={handleCreateBounty}>
            <div className="field">
              <label>GitHub Repository Slug (owner/repo)</label>
              <input value={repoSlug} onChange={(e) => setRepoSlug(e.target.value)} required />
            </div>
            <div className="field">
              <label>Bounty Title</label>
              <input value={title} onChange={(e) => setTitle(e.target.value)} required />
            </div>
            <div className="field">
              <label>Natural-Language Acceptance Criteria</label>
              <textarea value={criteria} onChange={(e) => setCriteria(e.target.value)} required />
            </div>
            <div className="grid-2">
              <div className="field">
                <label>Reward Reputation Points (1–1,000,000)</label>
                <input
                  type="number"
                  min={1}
                  max={1000000}
                  value={rewardPoints}
                  onChange={(e) => setRewardPoints(e.target.value)}
                  required
                />
              </div>
              <div className="field">
                <label>Max Submissions (1–100)</label>
                <input
                  type="number"
                  min={1}
                  max={100}
                  value={maxSubmissions}
                  onChange={(e) => setMaxSubmissions(e.target.value)}
                  required
                />
              </div>
            </div>
            <label className="checkbox-row">
              <input
                type="checkbox"
                checked={requireMerged}
                onChange={(e) => setRequireMerged(e.target.checked)}
              />
              Deterministically require Pull Request to be merged before approving
            </label>
            <button type="submit" className="btn btn-primary">
              Submit create_bounty Transaction
            </button>
          </form>
        </div>
      )}

      {tab === "submit" && (
        <div className="card" style={{ maxWidth: 680 }}>
          <h2 style={{ marginTop: 0, fontSize: 18 }}>Submit Pull Request for Evaluation</h2>
          <p className="meta-row" style={{ marginBottom: 16 }}>
            Provide only the integer PR number. After submission finalizes, trigger{" "}
            <strong>Run Live Consensus PR Evaluation</strong> on the Bounty Board to execute live GitHub page
            verification and credit reputation points.
          </p>
          <form onSubmit={handleSubmitPr}>
            <div className="field">
              <label>Bounty ID</label>
              <input
                type="number"
                min={1}
                value={subBountyId}
                onChange={(e) => setSubBountyId(e.target.value)}
                required
              />
            </div>
            <div className="field">
              <label>GitHub Pull Request Number</label>
              <input
                type="number"
                min={1}
                value={prNumber}
                onChange={(e) => setPrNumber(e.target.value)}
                required
              />
            </div>
            <div className="field">
              <label>Contributor Notes</label>
              <textarea value={notes} onChange={(e) => setNotes(e.target.value)} required />
            </div>
            <button type="submit" className="btn btn-primary">
              Submit submit_pr Transaction
            </button>
          </form>
        </div>
      )}

      {tab === "reputation" && (
        <div className="card" style={{ maxWidth: 620 }}>
          <h2 style={{ marginTop: 0, fontSize: 18 }}>On-Chain Contributor Reputation Lookup</h2>
          <p className="meta-row" style={{ marginBottom: 16 }}>
            Query <code>get_contributor_points(address)</code> directly from the contract&apos;s{" "}
            <code>TreeMap[Address, u256]</code> ledger on GenLayer Studio.
          </p>
          <form onSubmit={handleLookupPoints} style={{ display: "flex", gap: 8 }}>
            <input
              style={{
                flex: 1,
                padding: "10px 12px",
                borderRadius: 9,
                border: "1px solid var(--border)",
                background: "var(--bg)",
                color: "var(--text)",
              }}
              value={lookupAddr}
              onChange={(e) => setLookupAddr(e.target.value)}
              placeholder="0x..."
              required
            />
            <button type="submit" className="btn btn-primary">
              Check Points
            </button>
          </form>
          {lookupPoints !== null && (
            <div className="review-box mono" style={{ marginTop: 14 }}>
              Address {lookupAddr}: <strong>{lookupPoints} reputation points</strong>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
