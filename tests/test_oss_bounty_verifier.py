import importlib.util
import json
import sys
import types
import unittest
from pathlib import Path


def _install_genlayer_mock():
    """Minimal GenVM SDK mock for deterministic offline unit testing."""

    class UserError(Exception):
        pass

    class Address:
        def __init__(self, hex_str: str):
            cleaned = hex_str.strip().lower()
            if not cleaned.startswith("0x"):
                cleaned = "0x" + cleaned
            self._hex = cleaned

        @property
        def as_hex(self) -> str:
            return self._hex

        def __eq__(self, other) -> bool:
            return isinstance(other, Address) and self._hex == other._hex

        def __hash__(self) -> int:
            return hash(self._hex)

    class u256(int):
        def __new__(cls, value=0):
            iv = int(value)
            if iv < 0:
                raise ValueError("u256 cannot be negative")
            return super().__new__(cls, iv)

    class TreeMap(dict):
        @classmethod
        def __class_getitem__(cls, _item):
            return cls

    class Contract:
        def __new__(cls, *args, **kwargs):
            obj = super().__new__(cls)
            for name, ann in getattr(cls, "__annotations__", {}).items():
                if ann is TreeMap:
                    setattr(obj, name, TreeMap())
            return obj

    mock_state = {
        "sender": Address("0xaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"),
        "rendered_pages": {},
        "llm_response": "",
        "non_comparative_response": "PR reviewed and verified.",
        "strict_eq_values": [],
    }

    def _web_render(url: str, mode: str = "text"):
        return mock_state["rendered_pages"].get(url, "404 Not Found")

    def _strict_eq(fn):
        val = fn()
        mock_state["strict_eq_values"].append(val)
        return val

    gl_ns = types.SimpleNamespace()
    gl_ns.Contract = Contract
    gl_ns.public = types.SimpleNamespace(write=lambda fn: fn, view=lambda fn: fn)
    gl_ns.vm = types.SimpleNamespace(UserError=UserError)

    class _MessageProxy:
        @property
        def sender_address(self):
            return mock_state["sender"]

    gl_ns.message = _MessageProxy()
    gl_ns.nondet = types.SimpleNamespace(
        web=types.SimpleNamespace(render=_web_render),
        exec_prompt=lambda prompt, response_format=None: mock_state["llm_response"],
    )
    gl_ns.eq_principle = types.SimpleNamespace(
        strict_eq=_strict_eq,
        prompt_non_comparative=lambda input_fn, task, criteria: (
            input_fn(),
            mock_state["non_comparative_response"],
        )[1],
    )

    mod = types.ModuleType("genlayer")
    mod.gl = gl_ns
    mod.Address = Address
    mod.u256 = u256
    mod.TreeMap = TreeMap
    sys.modules["genlayer"] = mod
    return mod, mock_state


class TestOSSBountyVerifier(unittest.TestCase):
    MAINTAINER = "0xaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"
    CONTRIBUTOR = "0xbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb"
    OTHER = "0xcccccccccccccccccccccccccccccccccccccccc"

    def setUp(self):
        self.gl_mod, self.state = _install_genlayer_mock()
        contract_path = Path(__file__).resolve().parent.parent / "contracts" / "oss_bounty_verifier.py"
        spec = importlib.util.spec_from_file_location("oss_bounty_verifier", contract_path)
        self.module = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(self.module)
        self.set_sender(self.MAINTAINER)
        self.contract = self.module.OSSBountyVerifier()

    def set_sender(self, hex_addr: str):
        self.state["sender"] = self.gl_mod.Address(hex_addr)

    def test_approved_merged_pr_awards_points_and_strictly_binds_outcome(self):
        self.set_sender(self.MAINTAINER)
        bid = self.contract.create_bounty(
            repo_slug="genlayerlabs/genlayer-studio",
            title="Fix CLI wallet timeout bug",
            acceptance_criteria="Add retry handling on RPC timeouts and include unit tests.",
            reward_points=500,
            require_merged=True,
            max_submissions=5,
        )

        self.set_sender(self.CONTRIBUTOR)
        sid = self.contract.submit_pr(bid, 42, "Implemented exponential backoff + tests.")
        self.assertEqual(self.contract.list_bounty_submissions(bid), [sid])

        pr_url = "https://github.com/genlayerlabs/genlayer-studio/pull/42"
        self.state["rendered_pages"][pr_url] = (
            "Merged: Fix CLI wallet timeout with exponential backoff (#42)."
        )
        self.state["llm_response"] = json.dumps({"outcome": "approved_merged"})
        self.state["non_comparative_response"] = (
            "Consensus outcome approved_merged: PR #42 satisfies criteria and is merged."
        )

        res = self.contract.evaluate_submission(sid)
        self.assertEqual(self.state["strict_eq_values"], ["approved_merged"])
        self.assertEqual(res["outcome"], "approved_merged")
        self.assertEqual(res["verdict"], "APPROVED")
        self.assertTrue(res["pr_merged"])
        self.assertTrue(res["criteria_satisfied"])
        self.assertEqual(self.contract.get_contributor_points(self.CONTRIBUTOR), 500)

        bounty = self.contract.get_bounty(bid)
        self.assertEqual(bounty["status"], "FULFILLED")
        self.assertEqual(bounty["winner"], self.CONTRIBUTOR)
        self.assertEqual(self.contract.get_protocol_stats()["total_bounties_fulfilled"], 1)

    def test_unmerged_pr_downgraded_when_require_merged_true(self):
        self.set_sender(self.MAINTAINER)
        bid = self.contract.create_bounty(
            repo_slug="ethereum/EIPs",
            title="Update ERC specification",
            acceptance_criteria="Clarify revert behavior in final spec.",
            reward_points=300,
            require_merged=True,
            max_submissions=3,
        )
        self.set_sender(self.CONTRIBUTOR)
        sid = self.contract.submit_pr(bid, 101, "Open PR awaiting merge.")

        pr_url = "https://github.com/ethereum/EIPs/pull/101"
        self.state["rendered_pages"][pr_url] = "Open Pull Request #101: Clarify revert behavior."
        # Even if LLM outputs approved_open, deterministic rule downgrades to changes_requested_unmerged.
        self.state["llm_response"] = json.dumps({"outcome": "approved_open"})
        res = self.contract.evaluate_submission(sid)
        self.assertEqual(res["outcome"], "changes_requested_unmerged")
        self.assertEqual(res["verdict"], "CHANGES_REQUESTED")
        self.assertEqual(self.contract.get_contributor_points(self.CONTRIBUTOR), 0)
        self.assertEqual(self.contract.get_bounty(bid)["status"], "OPEN")

    def test_empty_fetch_keeps_submission_pending_for_retry(self):
        self.set_sender(self.MAINTAINER)
        bid = self.contract.create_bounty("org/repo", "Docs", "Add docs", 100, False, 3)
        self.set_sender(self.CONTRIBUTOR)
        sid = self.contract.submit_pr(bid, 12, "PR notes")
        self.state["rendered_pages"]["https://github.com/org/repo/pull/12"] = ""
        with self.assertRaises(self.gl_mod.gl.vm.UserError):
            self.contract.evaluate_submission(sid)
        self.assertEqual(self.contract.get_submission(sid)["status"], "PENDING")

    def test_malformed_llm_output_fails_closed(self):
        self.set_sender(self.MAINTAINER)
        bid = self.contract.create_bounty(
            "org/repo", "Add docs", "Document deployment steps.", 100, False, 3
        )
        self.set_sender(self.CONTRIBUTOR)
        sid = self.contract.submit_pr(bid, 99999, "Non-existent PR.")
        self.state["llm_response"] = "NOT VALID JSON"
        res = self.contract.evaluate_submission(sid)
        self.assertEqual(res["outcome"], "rejected")
        self.assertEqual(res["verdict"], "REJECTED")
        self.assertFalse(res["criteria_satisfied"])

    def test_validation_duplicate_and_max_submissions_guards(self):
        self.set_sender(self.MAINTAINER)
        with self.assertRaises(self.gl_mod.gl.vm.UserError):
            self.contract.create_bounty("https://evil.com/x", "Bad slug", "Criteria", 100, False, 2)
        with self.assertRaises(self.gl_mod.gl.vm.UserError):
            self.contract.create_bounty("org/../evil", "Path traversal", "Criteria", 100, False, 2)

        bid = self.contract.create_bounty("org/repo", "Valid", "Criteria", 100, False, 1)
        self.set_sender(self.CONTRIBUTOR)
        self.contract.submit_pr(bid, 7, "First submit")

        with self.assertRaises(self.gl_mod.gl.vm.UserError):
            self.contract.submit_pr(bid, 8, "Exceeds max submissions")

        self.set_sender(self.OTHER)
        with self.assertRaises(self.gl_mod.gl.vm.UserError):
            self.contract.cancel_bounty(bid)

        self.set_sender(self.MAINTAINER)
        self.contract.cancel_bounty(bid)
        self.assertEqual(self.contract.get_bounty(bid)["status"], "CANCELLED")


if __name__ == "__main__":
    unittest.main()
