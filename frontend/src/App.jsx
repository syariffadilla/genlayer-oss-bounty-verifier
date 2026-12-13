import React, { useEffect, useState, useCallback, useMemo } from "react";
import {
  DEFAULT_CONTRACT_ADDRESS,
  EXPLORER_BASE,
  connectBrowserWallet,
  executeWriteWithLifecycle,
  fundStudionetAddress,
  getOrCreateSessionAccount,
  readContractView,
} from "./genlayerClient";

const SHORT = (a) => (a ? `${a.slice(0, 6)}...${a.slice(-4)}` : "—");

export default function App() {
  const [contractAddress, setContractAddress] = useState(DEFAULT_CONTRACT_ADDRESS);
  const [walletMode, setWalletMode] = useState("none");
  const [walletAddress, setWalletAddress] = useState("");
  const [sessionAccount, setSessionAccount] = useState(null);

  const [stats, setStats] = useState({ total_bounties: 0, total_submissions: 0, total_bounties_fulfilled: 0 });
  const [bounties, setBounties] = useState([]);
  const [submissions, setSubmissions] = useState([]);
  const [myPoints, setMyPoints] = useState(0);
  const [filter, setFilter] = useState("ALL");
  const [selectedBountyId, setSelectedBountyId] = useState(1);
  const [rightMode, setRightMode] = useState("detail"); // detail | new-bounty
  const [loading, setLoading] = useState(false);
  const [flash, setFlash] = useState(null);

  // Create Bounty form
  const [repoSlug, setRepoSlug] = useState("genlayerlabs/genlayer-studio");
  const [title, setTitle] = useState("Fix or document Studio contract workflow");
  const [criteria, setCriteria] = useState(
    "A merged, non-spam Pull Request on genlayerlabs/genlayer-studio with a clear description of changes."
  );
  const [rewardPoints, setRewardPoints] = useState(500);
  const [requireMerged, setRequireMerged] = useState(true);
  const [maxSubmissions, setMaxSubmissions] = useState(10);

  // Submit PR form + live GitHub preview
  const [prNumber, setPrNumber] = useState(1);
  const [notes, setNotes] = useState("Submitting PR for on-chain consensus check.");
  const [prPreview, setPrPreview] = useState(null);
  const [previewLoading, setPreviewLoading] = useState(false);

  // Reputation lookup
  const [lookupAddr, setLookupAddr] = useState("");
  const [lookupPts, setLookupPts] = useState(null);

  const activeAddress = walletMode === "browser" ? walletAddress : sessionAccount?.address || "";

  const loadBoard = useCallback(async () => {
    if (!contractAddress || !contractAddress.startsWith("0x")) return;
    setLoading(true);
    try {
      const s = await readContractView(contractAddress, "get_protocol_stats", []);
      const bCount = Number(s?.total_bounties || 0);
      const sCount = Number(s?.total_submissions || 0);
      setStats({
        total_bounties: bCount,
        total_submissions: sCount,
        total_bounties_fulfilled: Number(s?.total_bounties_fulfilled || 0),
      });

      const bList = [];
      for (let i = Math.min(bCount, 20); i >= 1; i--) {
        try {
          bList.push(await readContractView(contractAddress, "get_bounty", [i]));
        } catch {
          // ignore
        }
      }
      setBounties(bList);

      const sList = [];
      for (let i = Math.min(sCount, 25); i >= 1; i--) {
        try {
          sList.push(await readContractView(contractAddress, "get_submission", [i]));
        } catch {
          // ignore
        }
      }
      setSubmissions(sList);

      if (bList.length > 0 && !bList.some((b) => Number(b.id) === Number(selectedBountyId))) {
        setSelectedBountyId(bList[0].id);
      }

      if (activeAddress) {
        try {
          const pts = await readContractView(contractAddress, "get_contributor_points", [activeAddress]);
          setMyPoints(Number(pts || 0));
        } catch {
          setMyPoints(0);
        }
      }
    } catch (err) {
      setFlash({ kind: "err", text: `Contract read failed: ${err.message}` });
    } finally {
      setLoading(false);
    }
  }, [contractAddress, activeAddress, selectedBountyId]);

  useEffect(() => {
    loadBoard();
  }, [loadBoard]);

  const selectedBounty = useMemo(
    () => bounties.find((b) => Number(b.id) === Number(selectedBountyId)) || null,
    [bounties, selectedBountyId]
  );

  const visibleBounties = useMemo(() => {
    if (filter === "ALL") return bounties;
    return bounties.filter((b) => b.status === filter);
  }, [bounties, filter]);

  const bountySubmissions = useMemo(
    () => submissions.filter((s) => Number(s.bounty_id) === Number(selectedBountyId)),
    [submissions, selectedBountyId]
  );

  const fetchGitHubPreview = async () => {
    if (!selectedBounty || !prNumber) return;
    setPreviewLoading(true);
    setPrPreview(null);
    try {
      const res = await fetch(
        `https://api.github.com/repos/${selectedBounty.repo_slug}/pulls/${Number(prNumber)}`
      );
      if (!res.ok) {
        setPrPreview({ error: `GitHub returned HTTP ${res.status} for PR #${prNumber}` });
      } else {
        const data = await res.json();
        setPrPreview({
          title: data.title,
          author: data.user?.login,
          state: data.merged ? "MERGED" : String(data.state || "").toUpperCase(),
          merged: Boolean(data.merged),
          additions: data.additions,
          deletions: data.deletions,
          changed_files: data.changed_files,
          url: data.html_url,
        });
      }
    } catch (err) {
      setPrPreview({ error: err.message });
    } finally {
      setPreviewLoading(false);
    }
  };

  const handleBrowserWallet = async () => {
    try {
      const addr = await connectBrowserWallet();
      setWalletMode("browser");
      setWalletAddress(addr);
      setFlash({ kind: "ok", text: `Connected ${addr} on GenLayer Studio.` });
    } catch (err) {
      setFlash({ kind: "err", text: err.message });
    }
  };

  const handleDemoWallet = async () => {
    const acc = getOrCreateSessionAccount();
    setSessionAccount(acc);
    setWalletMode("session");
    setFlash({ kind: "info", text: `Funding Studionet test key ${SHORT(acc.address)}...` });
    try {
      await fundStudionetAddress(acc.address);
    } catch {
      // already funded
    }
    setFlash({ kind: "ok", text: `Active test key: ${acc.address}` });
  };

  const runWrite = async (fn, args) => {
    try {
      await executeWriteWithLifecycle({
        contractAddress,
        walletMode,
        walletAddress,
        sessionAccount,
        functionName: fn,
        args,
        onStage: (stage, message, txHash) => {
          setFlash({ kind: stage === "finalized" ? "ok" : "info", text: message, txHash });
        },
      });
      await loadBoard();
    } catch (err) {
      setFlash({ kind: "err", text: err?.shortMessage || err?.message || String(err) });
    }
  };

  const badge = (st) => {
    if (st === "OPEN" || st === "APPROVED") return <span className="label open">{st}</span>;
    if (st === "FULFILLED" || st === "MERGED") return <span className="label merged">{st}</span>;
    if (st === "PENDING" || st === "CHANGES_REQUESTED") return <span className="label warn">{st}</span>;
    return <span className="label closed">{st}</span>;
  };

  return (
    <>
      <nav className="gh-nav">
        <div className="gh-nav-inner">
          <div className="gh-brand">
            <img src="./logo.jpg" alt="MergeBounty" />
            <div className="gh-crumb">
              MergeBounty <span>/ genlayer-pr-verifier</span>
            </div>
          </div>
          <div style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
            {activeAddress && (
              <span className="label mono" style={{ color: "var(--fg)" }}>
                {SHORT(activeAddress)} · {myPoints} pts
              </span>
            )}
            <button className="btn btn-green" onClick={handleBrowserWallet}>
              Connect Wallet
            </button>
            <button className="btn" onClick={handleDemoWallet}>
              Studionet Test Key
            </button>
          </div>
        </div>
      </nav>

      <main className="wrap">
        <div className="repo-bar">
          <div style={{ display: "flex", alignItems: "center", gap: 8, flex: 1, minWidth: 260 }}>
            <span style={{ color: "var(--muted)" }}>Contract:</span>
            <input value={contractAddress} onChange={(e) => setContractAddress(e.target.value.trim())} />
          </div>
          <div style={{ display: "flex", gap: 8, alignItems: "center" }}>
            <span className="mono" style={{ color: "var(--muted)" }}>
              {stats.total_bounties} bounties · {stats.total_submissions} PRs · {stats.total_bounties_fulfilled} fulfilled
            </span>
            <button className="btn btn-sm" onClick={loadBoard} disabled={loading}>
              {loading ? "Syncing..." : "Sync"}
            </button>
            <a className="btn btn-sm" href={`${EXPLORER_BASE}/address/${contractAddress}`} target="_blank" rel="noreferrer">
              Explorer ↗
            </a>
          </div>
        </div>

        {flash && (
          <div className={`flash ${flash.kind === "ok" ? "ok" : flash.kind === "err" ? "err" : ""}`}>
            <div style={{ display: "flex", justifyContent: "space-between", gap: 10 }}>
              <span>{flash.text}</span>
              <button className="btn btn-sm" onClick={() => setFlash(null)}>
                Dismiss
              </button>
            </div>
            {flash.txHash && (
              <div className="mono" style={{ fontSize: 12, marginTop: 6 }}>
                tx:{" "}
                <a href={`${EXPLORER_BASE}/tx/${flash.txHash}`} target="_blank" rel="noreferrer">
                  {flash.txHash} ↗
                </a>
              </div>
            )}
          </div>
        )}

        <div className="split">
          {/* Left: GitHub Issue-style Bounty List */}
          <div className="box">
            <div className="box-header">
              <div className="filter-group">
                {["ALL", "OPEN", "FULFILLED"].map((f) => (
                  <button
                    key={f}
                    className={`filter-btn ${filter === f ? "active" : ""}`}
                    onClick={() => setFilter(f)}
                  >
                    {f === "ALL" ? `All (${bounties.length})` : f}
                  </button>
                ))}
              </div>
              <button
                className="btn btn-green btn-sm"
                onClick={() => setRightMode(rightMode === "new-bounty" ? "detail" : "new-bounty")}
              >
                {rightMode === "new-bounty" ? "Back to PRs" : "New bounty"}
              </button>
            </div>

            {visibleBounties.length === 0 ? (
              <div className="box-body" style={{ color: "var(--muted)" }}>
                No bounties match this filter.
              </div>
            ) : (
              visibleBounties.map((b) => (
                <div
                  key={b.id}
                  className={`issue-row ${rightMode === "detail" && Number(selectedBountyId) === Number(b.id) ? "selected" : ""}`}
                  onClick={() => {
                    setSelectedBountyId(b.id);
                    setPrPreview(null);
                    setRightMode("detail");
                  }}
                >
                  <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8 }}>
                    <strong>
                      #{b.id} {b.title}
                    </strong>
                    {badge(b.status)}
                  </div>
                  <div style={{ display: "flex", flexWrap: "wrap", gap: 8, marginTop: 6, fontSize: 12, color: "var(--muted)" }}>
                    <span className="mono">{b.repo_slug}</span>
                    <span>·</span>
                    <span className="mono" style={{ color: "var(--green-fg)" }}>{b.reward_points} pts</span>
                    <span>·</span>
                    <span>{b.require_merged ? "merge required" : "open PR allowed"}</span>
                    <span>·</span>
                    <span>
                      {b.submission_count}/{b.max_submissions} PRs
                    </span>
                  </div>
                </div>
              ))
            )}
          </div>

          {/* Right: Bounty Detail + PR Submission & Live GitHub Preview OR New Bounty */}
          <div className="box">
            {rightMode === "new-bounty" ? (
              <>
                <div className="box-header">
                  <strong>Post a new GitHub PR bounty</strong>
                </div>
                <div className="box-body">
                  <form
                    onSubmit={(e) => {
                      e.preventDefault();
                      runWrite("create_bounty", [
                        repoSlug.trim(),
                        title.trim(),
                        criteria.trim(),
                        Number(rewardPoints),
                        Boolean(requireMerged),
                        Number(maxSubmissions),
                      ]);
                    }}
                  >
                    <div className="field">
                      <label>GitHub repository (owner/repo)</label>
                      <input value={repoSlug} onChange={(e) => setRepoSlug(e.target.value)} required />
                    </div>
                    <div className="field">
                      <label>Bounty title</label>
                      <input value={title} onChange={(e) => setTitle(e.target.value)} required />
                    </div>
                    <div className="field">
                      <label>Acceptance criteria</label>
                      <textarea value={criteria} onChange={(e) => setCriteria(e.target.value)} required />
                    </div>
                    <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 10 }}>
                      <div className="field">
                        <label>Reward points</label>
                        <input type="number" min={1} max={1000000} value={rewardPoints} onChange={(e) => setRewardPoints(e.target.value)} required />
                      </div>
                      <div className="field">
                        <label>Max PR submissions</label>
                        <input type="number" min={1} max={100} value={maxSubmissions} onChange={(e) => setMaxSubmissions(e.target.value)} required />
                      </div>
                    </div>
                    <label style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 14, fontSize: 13 }}>
                      <input type="checkbox" checked={requireMerged} onChange={(e) => setRequireMerged(e.target.checked)} />
                      Require PR to be merged on GitHub before contract approves
                    </label>
                    <button type="submit" className="btn btn-green">
                      Create Bounty On-Chain
                    </button>
                  </form>
                </div>
              </>
            ) : !selectedBounty ? (
              <div className="box-body" style={{ color: "var(--muted)" }}>
                Select a bounty from the left list.
              </div>
            ) : (
              <>
                <div className="box-header">
                  <div>
                    <strong>Bounty #{selectedBounty.id}</strong>{" "}
                    <a
                      className="mono"
                      style={{ fontSize: 12 }}
                      href={`https://github.com/${selectedBounty.repo_slug}`}
                      target="_blank"
                      rel="noreferrer"
                    >
                      {selectedBounty.repo_slug} ↗
                    </a>
                  </div>
                  <div style={{ display: "flex", gap: 6, alignItems: "center" }}>
                    {badge(selectedBounty.status)}
                    {selectedBounty.status === "OPEN" && (
                      <button
                        className="btn btn-sm"
                        onClick={() => runWrite("cancel_bounty", [Number(selectedBounty.id)])}
                      >
                        Cancel
                      </button>
                    )}
                  </div>
                </div>
                <div className="box-body">
                  <div style={{ fontSize: 15, fontWeight: 600, marginBottom: 6 }}>{selectedBounty.title}</div>
                  <div style={{ fontSize: 13, color: "var(--muted)", marginBottom: 10 }}>
                    {selectedBounty.acceptance_criteria}
                  </div>
                  <div className="mono" style={{ fontSize: 12, color: "var(--muted)" }}>
                    Reward: <strong style={{ color: "var(--green-fg)" }}>{selectedBounty.reward_points} pts</strong> ·
                    Maintainer: {SHORT(selectedBounty.maintainer)}
                    {selectedBounty.winner ? ` · Winner: ${SHORT(selectedBounty.winner)}` : ""}
                  </div>

                  <hr className="sep" />

                  <strong style={{ display: "block", marginBottom: 10 }}>
                    Submitted Pull Requests ({bountySubmissions.length})
                  </strong>
                  {bountySubmissions.length === 0 ? (
                    <div style={{ color: "var(--muted)", fontSize: 13, marginBottom: 12 }}>No PRs submitted yet.</div>
                  ) : (
                    bountySubmissions.map((sub) => (
                      <div key={sub.id} className="pr-card">
                        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8 }}>
                          <a className="mono" href={sub.pr_url} target="_blank" rel="noreferrer">
                            PR #{sub.pr_number} ↗
                          </a>
                          {badge(sub.verdict || sub.status)}
                        </div>
                        <div style={{ fontSize: 12, color: "var(--muted)", marginTop: 4 }}>
                          {sub.contributor_notes} · by <span className="mono">{SHORT(sub.contributor)}</span>
                        </div>
                        {sub.status === "EVALUATED" ? (
                          <>
                            <div className="mono" style={{ fontSize: 11, color: "var(--muted)", marginTop: 6 }}>
                              outcome={sub.outcome} · merged={String(sub.pr_merged)} · criteria_ok=
                              {String(sub.criteria_satisfied)}
                            </div>
                            {sub.review_summary && <div className="review-comment">{sub.review_summary}</div>}
                          </>
                        ) : (
                          <div style={{ marginTop: 8 }}>
                            <button
                              className="btn btn-green btn-sm"
                              onClick={() => runWrite("evaluate_submission", [Number(sub.id)])}
                            >
                              Run On-Chain PR Verification
                            </button>
                          </div>
                        )}
                      </div>
                    ))
                  )}

                  {selectedBounty.status === "OPEN" && (
                    <>
                      <hr className="sep" />
                      <strong style={{ display: "block", marginBottom: 10 }}>Submit a PR for Bounty #{selectedBounty.id}</strong>
                      <div className="field">
                        <label>Pull Request number on {selectedBounty.repo_slug}</label>
                        <div style={{ display: "flex", gap: 8 }}>
                          <input
                            type="number"
                            min={1}
                            value={prNumber}
                            onChange={(e) => {
                              setPrNumber(e.target.value);
                              setPrPreview(null);
                            }}
                          />
                          <button type="button" className="btn" onClick={fetchGitHubPreview} disabled={previewLoading}>
                            {previewLoading ? "Checking..." : "Preview GitHub PR"}
                          </button>
                        </div>
                      </div>

                      {prPreview && (
                        <div className="pr-preview">
                          {prPreview.error ? (
                            <span style={{ color: "var(--red-fg)" }}>{prPreview.error}</span>
                          ) : (
                            <>
                              <div style={{ display: "flex", justifyContent: "space-between", gap: 8 }}>
                                <strong>{prPreview.title}</strong>
                                {badge(prPreview.state)}
                              </div>
                              <div className="mono" style={{ color: "var(--muted)", marginTop: 4 }}>
                                @{prPreview.author} · {prPreview.changed_files} files ·{" "}
                                <span style={{ color: "var(--green-fg)" }}>+{prPreview.additions}</span>{" "}
                                <span style={{ color: "var(--red-fg)" }}>-{prPreview.deletions}</span>
                              </div>
                            </>
                          )}
                        </div>
                      )}

                      <form
                        onSubmit={(e) => {
                          e.preventDefault();
                          runWrite("submit_pr", [Number(selectedBounty.id), Number(prNumber), notes.trim()]);
                        }}
                      >
                        <div className="field">
                          <label>Submission notes</label>
                          <textarea value={notes} onChange={(e) => setNotes(e.target.value)} required />
                        </div>
                        <button type="submit" className="btn btn-green">
                          Submit PR #{prNumber} On-Chain
                        </button>
                      </form>
                    </>
                  )}

                  <hr className="sep" />
                  <strong style={{ display: "block", marginBottom: 8 }}>Check Contributor Reputation</strong>
                  <form
                    onSubmit={async (e) => {
                      e.preventDefault();
                      try {
                        const pts = await readContractView(contractAddress, "get_contributor_points", [
                          lookupAddr.trim(),
                        ]);
                        setLookupPts(Number(pts || 0));
                      } catch (err) {
                        setFlash({ kind: "err", text: err.message });
                      }
                    }}
                    style={{ display: "flex", gap: 8 }}
                  >
                    <input
                      style={{
                        flex: 1,
                        background: "var(--inset)",
                        border: "1px solid var(--border)",
                        color: "var(--fg)",
                        borderRadius: 6,
                        padding: "5px 9px",
                        fontSize: 12,
                      }}
                      className="mono"
                      value={lookupAddr}
                      onChange={(e) => setLookupAddr(e.target.value)}
                      placeholder="0x contributor address..."
                      required
                    />
                    <button type="submit" className="btn btn-sm">
                      Lookup
                    </button>
                  </form>
                  {lookupPts !== null && (
                    <div className="mono" style={{ fontSize: 12, marginTop: 8, color: "var(--green-fg)" }}>
                      {lookupAddr}: {lookupPts} reputation points
                    </div>
                  )}
                </div>
              </>
            )}
          </div>
        </div>
      </main>
    </>
  );
}
