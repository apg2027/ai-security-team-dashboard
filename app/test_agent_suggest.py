"""agent_suggest: picking lead agents for a mission goal from roles and Library shelves."""
import tempfile
import unittest
from pathlib import Path

import agent_suggest

CREW = [
    {"key": "default", "name": "Atlas", "role": "Chief of staff"},
    {"key": "proof", "name": "Proof", "role": "Independent Fix Verifier"},
    {"key": "trace", "name": "Trace", "role": "AI Product Security Specialist"},
    {"key": "gate", "name": "Gate", "role": "Identity and Access Security Specialist"},
]


class SuggestTests(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.content = Path(temp.name)
        self.write("proof", "DM-VULN-001 Improper Authentication", "Severity Critical. Vulnerability with CVSS 9.4 and an SLA.")
        self.write("proof", "Remediation SLA Standard", "Fix vulnerabilities within the SLA.")
        self.write("trace", "AI Risk Assessment PaperPal", "Customer chatbot using an LLM; prompt injection tested.")
        self.write("gate", "Access Review Q3 2026", "Admin accounts and MFA for the ERP.")
        self.write("default", "Board Security Report", "Vulnerability and AI chatbot summary for the board.")

    def write(self, shelf, title, body):
        folder = self.content / shelf
        folder.mkdir(exist_ok=True)
        (folder / f"{title}.md").write_text(f"# {title}\n\n{body}\n")

    def names(self, goal):
        return [a["name"] for a in agent_suggest.suggest(goal, CREW, self.content)]

    def test_the_shelf_decides_and_atlas_is_left_out(self):
        self.assertEqual(self.names("vulnerability backlog past SLA")[0], "Proof")
        self.assertEqual(self.names("is the chatbot safe from prompt injection")[0], "Trace")
        self.assertEqual(self.names("who has admin access to the ERP")[0], "Gate")
        self.assertNotIn("Atlas", self.names("vulnerability and AI chatbot"))

    def test_related_words_count(self):
        # "llm" is not in Trace's role and "vuln" is in no document, but both belong to a group that is.
        self.assertEqual(self.names("llm misuse")[0], "Trace")
        self.assertEqual(self.names("vuln triage")[0], "Proof")

    def test_reasons_name_matching_documents(self):
        top = agent_suggest.suggest("vulnerability SLA", CREW, self.content)[0]
        self.assertTrue(any("matching document" in r for r in top["reasons"]))
        self.assertIn("Remediation SLA Standard", top["documents"])

    def test_noise_words_alone_suggest_nobody(self):
        self.assertEqual(self.names("please review the security management report"), [])
        self.assertEqual(self.names(""), [])


if __name__ == "__main__":
    unittest.main()
