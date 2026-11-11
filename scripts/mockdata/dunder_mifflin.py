#!/usr/bin/env python3
"""Generate the Dunder Mifflin mock security data set: Library shelves, an Obsidian vault, and an answer key.

    python3 scripts/mockdata/dunder_mifflin.py <out_dir> [--today 2026-11-11]

Writes <out_dir>/library/<agent key>/<Title>.md (one shelf per crew member), <out_dir>/vault/<Topic>/<Title>.md
(the same documents grouped by topic for Obsidian) and <out_dir>/answer-key.json (facts a test can check).

Everything comes from one model of the company below, so a finding, the incident it caused, the risk it raises
and the detection that caught it always agree, and each shelf holds what its agent's role needs: Proof the
vulnerability records, Relay the incidents, Trace the AI systems, and so on. Every [[link]] must name a document
in the set; the script stops if one does not.

The company and its people come from the TV series The Office; every record, figure and event here is invented
for testing and is not drawn from the show.
"""
import argparse
import datetime as dt
import json
import re
import shutil
from pathlib import Path

BANNER = "> **Mock data.** Fictional content for Dunder Mifflin Paper Company, created for testing only."
SLA_DAYS = {"Critical": 7, "High": 30, "Medium": 90, "Low": 180}

# ---------------------------------------------------------------- the company

COMPANY = {
    "name": "Dunder Mifflin Paper Company, Inc.",
    "business": "Makes uncoated and coated paper at its Nashua mill and sells and delivers office paper and "
                "supplies to businesses across the Northeast through regional branches.",
    "sites": [
        ("Corporate Office", "New York, NY", "Executive team, finance, IT and the security function"),
        ("Nashua Paper Mill", "Nashua, NH", "Paper manufacturing; runs the Mill SCADA control system"),
        ("Scranton Branch", "Scranton, PA", "Regional sales, customer service, accounting and the main warehouse"),
        ("Stamford Branch", "Stamford, CT", "Regional sales"),
        ("Utica Branch", "Utica, NY", "Regional sales and a small warehouse"),
    ],
    "employees": 412,
    "revenue": "$118M (FY2026)",
}

PEOPLE = {
    "David Wallace": "Chief Financial Officer, Corporate",
    "Jan Levinson": "VP Northeast Sales, Corporate",
    "Michael Scott": "Regional Manager, Scranton",
    "Dwight Schrute": "Assistant to the Regional Manager, Scranton",
    "Jim Halpert": "Sales Representative, Scranton",
    "Pam Beesly": "Office Administrator, Scranton",
    "Ryan Howard": "Head of Dunder Mifflin Infinity (digital ordering)",
    "Angela Martin": "Senior Accountant, Scranton",
    "Oscar Martinez": "Accountant, Scranton",
    "Kevin Malone": "Accountant, Scranton",
    "Stanley Hudson": "Sales Representative, Scranton",
    "Phyllis Vance": "Sales Representative, Scranton",
    "Andy Bernard": "Sales Representative, Scranton",
    "Kelly Kapoor": "Customer Service Lead, Scranton",
    "Toby Flenderson": "HR Representative and privacy contact",
    "Darryl Philbin": "Warehouse Foreman, Scranton",
    "Creed Bratton": "Quality Assurance, Scranton",
    "Meredith Palmer": "Supplier Relations, Scranton",
    "Nick Figueroa": "IT Administrator, Corporate",
    "Gloria Haverford": "Mill Operations Manager, Nashua",
}

# name, tier, owner, internet exposed, hosting, data, purpose
SYSTEMS = [
    ("Dunder Mifflin Infinity", 1, "Ryan Howard", True, "Azure prod-infinity", "Customer accounts, orders, card payments (tokenised)", "Customer ordering website and mobile app"),
    ("Order API", 1, "Ryan Howard", True, "Azure prod-infinity", "Orders, customer accounts", "Partner and mobile ordering API behind Infinity"),
    ("PaperPal", 2, "Kelly Kapoor", True, "Azure prod-infinity", "Order status, customer contact details", "AI customer-service chatbot on Infinity"),
    ("PaperTrail ERP", 1, "Angela Martin", False, "Azure prod-erp", "General ledger, payables, payroll export, pricing", "Finance, purchasing and inventory ERP"),
    ("Invoice Reader", 2, "Angela Martin", False, "Azure prod-erp", "Supplier invoices, bank details", "AI service that reads supplier invoices into PaperTrail ERP"),
    ("Warehouse Management System", 2, "Darryl Philbin", False, "Scranton on-premises", "Stock, delivery addresses", "Picking, stock and delivery scheduling"),
    ("SalesLog CRM", 2, "Jim Halpert", False, "SaaS", "Customer contacts, pricing, deals", "Sales pipeline and customer records"),
    ("Sales Copilot", 2, "Jan Levinson", False, "Azure shared-identity", "CRM records, email drafts", "AI sales assistant inside SalesLog CRM"),
    ("Demand Forecaster", 2, "Gloria Haverford", False, "Azure ot-dmz", "Order history, mill production data", "Machine-learning forecast that plans mill production"),
    ("Mill SCADA", 1, "Gloria Haverford", False, "Nashua mill OT network", "Process control (no personal data)", "Controls the paper machines at the Nashua mill"),
    ("Corporate VPN", 1, "Nick Figueroa", True, "Corporate data centre", "Remote access", "Remote access for staff and suppliers"),
    ("Microsoft 365", 1, "Nick Figueroa", True, "SaaS", "Email, files, chat", "Email and collaboration"),
    ("Badge Access System", 2, "Pam Beesly", False, "Scranton on-premises", "Staff badge records", "Door access at Scranton and Nashua"),
]
SYSTEM_TIER = {s[0]: s[1] for s in SYSTEMS}
SYSTEM_OWNER = {s[0]: s[2] for s in SYSTEMS}
SYSTEM_EXPOSED = {s[0]: s[3] for s in SYSTEMS}

# id, title, severity, cvss, system, found, fixed (or None), source, cwe, owasp, fix guide, remediation, epss
VULNS = [
    ("DM-VULN-2026-001", "Improper Authentication in Dunder Mifflin Infinity", "Critical", 9.4, "Dunder Mifflin Infinity", "2026-08-03", None, "PT-2026-01 Dunder Mifflin Infinity Assessment", "CWE-287", "A07 Identification and Authentication Failures", "Fix Guide Improper Authentication", "Move the admin portal behind the central identity provider and remove the legacy password login.", 0.71),
    ("DM-VULN-2026-002", "Default Credentials on Mill SCADA HMI", "Critical", 9.1, "Mill SCADA", "2026-09-15", None, "OT security assessment", "CWE-1392", "A07 Identification and Authentication Failures", "Fix Guide Improper Authentication", "Replace the vendor default operator password; the vendor patch that allows this is due December 2026.", 0.44),
    ("DM-VULN-2026-003", "SQL Injection in Order API Search", "High", 8.2, "Order API", "2026-07-10", "2026-07-28", "PT-2026-02 Order API Assessment", "CWE-89", "A03 Injection", "Fix Guide Injection", "Use parameterised queries in the search endpoint.", 0.63),
    ("DM-VULN-2026-004", "Outdated Logging Library in Warehouse Management System", "High", 7.5, "Warehouse Management System", "2026-08-20", None, "SBOM Warehouse Management System", "CWE-1104", "A06 Vulnerable and Outdated Components", "Fix Guide Injection", "Upgrade the logging library to the fixed release and rebuild the WMS service image.", 0.82),
    ("DM-VULN-2026-005", "Missing MFA on Corporate VPN Service Accounts", "High", 8.0, "Corporate VPN", "2026-10-20", None, "Service Account Register", "CWE-308", "A07 Identification and Authentication Failures", "Fix Guide Improper Authentication", "Move supplier service accounts to certificate-based authentication with MFA.", 0.38),
    ("DM-VULN-2026-006", "Prompt Injection in PaperPal Chatbot", "High", 7.8, "PaperPal", "2026-09-02", "2026-09-25", "Prompt Injection Test Report PaperPal", "CWE-1427", "A03 Injection", "Fix Guide Injection", "Filter tool output through the LLM gateway and stop the bot reading other customers' orders.", 0.29),
    ("DM-VULN-2026-007", "Public Storage Container in prod-infinity", "Medium", 6.5, "Dunder Mifflin Infinity", "2026-10-05", None, "Cloud Posture prod-infinity", "CWE-732", "A05 Security Misconfiguration", "Fix Guide Improper Authentication", "Make the product-image container private and serve images through the CDN.", 0.12),
    ("DM-VULN-2026-008", "Weak TLS on Badge Access Controller", "Medium", 5.3, "Badge Access System", "2026-06-12", "2026-08-01", "Internal scan", "CWE-326", "A02 Cryptographic Failures", "Fix Guide Injection", "Disable TLS 1.0 and old ciphers on the controller.", 0.05),
    ("DM-VULN-2026-009", "Hardcoded API Key in Sales Copilot Plugin", "High", 7.4, "Sales Copilot", "2026-11-02", None, "Secrets Scanning Report Q4 2026", "CWE-798", "A07 Identification and Authentication Failures", "Fix Guide Improper Authentication", "Rotate the key and load it from the key vault at run time.", 0.21),
    ("DM-VULN-2026-010", "Cross-Site Scripting in SalesLog CRM", "Medium", 5.4, "SalesLog CRM", "2026-05-20", None, "SAST Summary Q3 2026", "CWE-79", "A03 Injection", "Fix Guide Injection", "Encode note fields on output; the SaaS vendor fix is scheduled.", 0.09),
]

UNLINKED_SOURCES = {"OT security assessment", "Internal scan"}   # every other source is a document in the set

# id, title, sev, system, date, detected by, commander, ttd h, ttr h, records, notifiable, cost, techniques, detections, vulns, risks, summary, actions
INCIDENTS = [
    ("INC-2026-001", "Credential phishing via fake pulp supplier invoice", "SEV3", "Microsoft 365", "2026-03-11", "User report (Pam Beesly)", "Nick Figueroa", 1.5, 6.0, 0, False, 4200,
     ["T1566.002 Spearphishing Link", "T1078 Valid Accounts"], ["DET-001", "DET-002"], [], ["RISK-04"],
     "Three Scranton accounting staff received an invoice email that copied Pinnacle Pulp Co.; one entered a password on the fake sign-in page. The session was revoked before any mail rule was used.",
     ["Reset the password and revoked sessions.", "Blocked the look-alike domain.", "Ran a refresher on invoice phishing for Accounting."]),
    ("INC-2026-002", "Ransomware precursor on Warehouse Management System", "SEV1", "Warehouse Management System", "2026-10-14", "EDR alert (DET-003)", "Nick Figueroa", 0.7, 38.0, 12400, True, 185000,
     ["T1190 Exploit Public-Facing Application", "T1021.001 Remote Desktop Protocol", "T1486 Data Encrypted for Impact"], ["DET-003", "DET-004"], ["DM-VULN-2026-004"], ["RISK-01"],
     "An attacker exploited the outdated logging library in the WMS, moved to a file server over RDP and began renaming files before EDR isolated the hosts. Delivery address data for 12,400 customers was in the affected share.",
     ["Isolated the WMS and file server.", "Restored from the 13 October backup.", "Notified affected customers and the cyber insurer.", "Raised DM-VULN-2026-004 for the library upgrade."]),
    ("INC-2026-003", "Customer data disclosed through PaperPal prompt injection", "SEV2", "PaperPal", "2026-08-29", "Customer complaint (Kelly Kapoor)", "Ryan Howard", 30.0, 22.0, 340, True, 22000,
     ["AML.T0051 LLM Prompt Injection"], ["DET-005"], ["DM-VULN-2026-006"], ["RISK-03"],
     "A customer found that asking PaperPal to 'summarise recent orders for the account above' returned other customers' order status and contact details. 340 records were exposed before the bot was paused.",
     ["Paused PaperPal.", "Added the LLM gateway output filter and per-customer data scoping.", "Notified the 340 customers."]),
    ("INC-2026-004", "Lost laptop from Scranton branch", "SEV3", "Endpoint fleet", "2026-06-02", "User report (Michael Scott)", "Nick Figueroa", 18.0, 4.0, 0, False, 1800,
     ["T1025 Data from Removable Media"], [], [], [],
     "A sales laptop was left at a client's office park and not recovered. The disk was encrypted and the device was wiped remotely the next morning.",
     ["Confirmed disk encryption from the device record.", "Wiped the device remotely.", "Issued a replacement."]),
    ("INC-2026-005", "Business email compromise attempt on Accounting", "SEV2", "PaperTrail ERP", "2026-09-19", "Call-back control (Angela Martin)", "Nick Figueroa", 2.0, 9.0, 0, False, 0,
     ["T1566.001 Spearphishing Attachment", "T1114 Email Collection"], ["DET-006"], [], ["RISK-04"],
     "An email from a compromised supplier mailbox asked Accounting to change Pinnacle Pulp Co.'s bank details before a $96,400 payment. The call-back check to a known number stopped the change.",
     ["Held the payment run.", "Told the supplier about their compromised mailbox.", "Added the sender to the payment-change watchlist."]),
    ("INC-2026-006", "Unexpected IT connection into Mill SCADA", "SEV2", "Mill SCADA", "2026-10-27", "OT monitoring (DET-007)", "Gloria Haverford", 3.1, 14.0, 0, False, 9500,
     ["T0886 Remote Services"], ["DET-007"], ["DM-VULN-2026-002"], ["RISK-07"],
     "An engineering laptop on the IT network reached a Mill SCADA HMI through a forgotten firewall rule and signed in with the default operator account. It was a contractor testing a fix, but the path should not have existed.",
     ["Removed the firewall rule.", "Disabled remote sign-in for the default operator account.", "Raised the rule in the firewall review."]),
]

# id, name, technique, data source, state, incidents, false positive rate
DETECTIONS = [
    ("DET-001", "Suspicious inbox rule creation", "T1564.008 Email Hiding Rules", "Microsoft 365 audit log", "Production", ["INC-2026-001"], "Low"),
    ("DET-002", "Sign-in from new country after password reset", "T1078 Valid Accounts", "Entra ID sign-in log", "Production", ["INC-2026-001"], "Medium"),
    ("DET-003", "Burst of file renames on a server", "T1486 Data Encrypted for Impact", "EDR file events", "Production", ["INC-2026-002"], "Low"),
    ("DET-004", "Remote Desktop from an application server", "T1021.001 Remote Desktop Protocol", "EDR network events", "Production", ["INC-2026-002"], "Medium"),
    ("DET-005", "PaperPal reply contains another customer's details", "AML.T0051 LLM Prompt Injection", "LLM gateway log", "Production", ["INC-2026-003"], "Low"),
    ("DET-006", "Bank detail change requested by a new sender", "T1566.001 Spearphishing Attachment", "PaperTrail ERP change log and email", "Testing", ["INC-2026-005"], "High"),
    ("DET-007", "New connection from IT into the OT network", "T0886 Remote Services", "OT network monitor", "Production", ["INC-2026-006"], "Low"),
]

# id, title, owner, inherent L, I, residual L, I, treatment, incidents, vulns, campaigns
RISKS = [
    ("RISK-01", "Ransomware stops the mill and the warehouse", "David Wallace", 4, 5, 3, 4, "Reduce", ["INC-2026-002"], ["DM-VULN-2026-004"], ["Campaign Bleached Kraft"]),
    ("RISK-02", "Account takeover on Dunder Mifflin Infinity", "Ryan Howard", 4, 4, 3, 4, "Reduce", [], ["DM-VULN-2026-001", "DM-VULN-2026-007"], ["Campaign Ream Jumper"]),
    ("RISK-03", "PaperPal discloses customer data", "Kelly Kapoor", 3, 4, 2, 3, "Reduce", ["INC-2026-003"], ["DM-VULN-2026-006"], ["Campaign Glossy Prompt"]),
    ("RISK-04", "Invoice and payment fraud", "Angela Martin", 4, 4, 2, 4, "Reduce", ["INC-2026-001", "INC-2026-005"], [], ["Campaign Watermark"]),
    ("RISK-05", "Pulp supplier is compromised", "Meredith Palmer", 3, 4, 3, 3, "Transfer", [], [], ["Campaign Watermark"]),
    ("RISK-06", "Staff misuse customer pricing data", "Toby Flenderson", 2, 3, 2, 2, "Accept", [], ["DM-VULN-2026-010"], []),
    ("RISK-07", "Mill SCADA is compromised", "Gloria Haverford", 2, 5, 2, 4, "Reduce", ["INC-2026-006"], ["DM-VULN-2026-002"], ["Campaign Deckle Edge"]),
]

# name, actor, relevance, first seen, last seen, sector, systems at risk, techniques, summary
CAMPAIGNS = [
    ("Campaign Bleached Kraft", "TIMBERWOLF-7", "High", "2026-04-02", "2026-10-30", "Paper, packaging and pulp manufacturers",
     ["Warehouse Management System", "PaperTrail ERP", "Mill SCADA"], ["T1190 Exploit Public-Facing Application", "T1021.001 Remote Desktop Protocol", "T1486 Data Encrypted for Impact"],
     "Ransomware crew that breaks in through unpatched on-premises applications and encrypts file servers and production planning systems."),
    ("Campaign Watermark", "INKWELL", "High", "2026-01-15", "2026-11-01", "Paper and pulp supply chains",
     ["Microsoft 365", "PaperTrail ERP"], ["T1566.001 Spearphishing Attachment", "T1114 Email Collection"],
     "Business email compromise group that hijacks supplier mailboxes and asks buyers to change bank details."),
    ("Campaign Deckle Edge", "GREY FELT", "Moderate", "2026-06-20", "2026-09-28", "Pulp and paper mills",
     ["Mill SCADA", "Demand Forecaster"], ["T0886 Remote Services", "T0846 Remote System Discovery"],
     "Reconnaissance of mill control networks through IT/OT firewall gaps; no destructive activity seen."),
    ("Campaign Ream Jumper", "STACKCUT", "High", "2026-07-01", "2026-11-05", "B2B ordering portals",
     ["Dunder Mifflin Infinity", "Order API"], ["T1110.004 Credential Stuffing", "T1078 Valid Accounts"],
     "Credential stuffing against business ordering sites to place fraudulent orders on trade credit."),
    ("Campaign Glossy Prompt", "Commodity tooling", "Moderate", "2026-05-11", "2026-10-21", "Companies with customer chatbots",
     ["PaperPal"], ["AML.T0051 LLM Prompt Injection", "AML.T0054 LLM Jailbreak"],
     "Shared prompt-injection kits that make customer chatbots reveal other customers' data."),
]

# key, name, owner, data, model, risk before, risk after, assessment
AI_SYSTEMS = [
    ("PaperPal", "Customer-service chatbot on Dunder Mifflin Infinity", "Kelly Kapoor", "Order status, customer contact details", "Hosted LLM via the LLM Gateway", "High", "Medium"),
    ("Invoice Reader", "Reads supplier invoices into PaperTrail ERP", "Angela Martin", "Supplier invoices, bank details", "Hosted LLM with document OCR", "High", "Medium"),
    ("Demand Forecaster", "Forecasts orders to plan mill production", "Gloria Haverford", "Order history, mill output", "Gradient-boosted model trained monthly", "Medium", "Low"),
    ("Sales Copilot", "Drafts sales emails and summarises CRM accounts", "Jan Levinson", "CRM records, email drafts", "Hosted LLM via a CRM plugin", "Medium", "Medium"),
]

# ------------------------------------------------------------------ helpers


def d(s):
    return dt.date.fromisoformat(s)


def table(rows):
    out = ["| Field | Value |", "| --- | --- |"]
    out += [f"| {k} | {v} |" for k, v in rows]
    return "\n".join(out)


def grid(head, rows):
    out = ["| " + " | ".join(head) + " |", "| " + " | ".join("---" for _ in head) + " |"]
    out += ["| " + " | ".join(str(c) for c in r) + " |" for r in rows]
    return "\n".join(out)


def link(title):
    return f"[[{title}]]"


def doc(title, body, domain, owner="Atlas"):
    return f"# {title}\n\n{BANNER}\n\n{body.strip()}\n\n---\nDomain: {link(domain)} · Owner: {owner}\n"


def vuln_view(v, today):
    vid, title, sev, cvss, system, found, fixed, source, cwe, owasp, guide, fix, epss = v
    due = d(found) + dt.timedelta(days=SLA_DAYS[sev])
    state = "Fixed" if fixed else "Open"
    breached = (d(fixed) if fixed else today) > due
    return dict(id=vid, title=f"{vid} {title}", name=title, severity=sev, cvss=cvss, system=system, tier=SYSTEM_TIER[system],
                found=found, due=due.isoformat(), fixed=fixed, state=state, breached=breached, exposed=SYSTEM_EXPOSED[system],
                source=source, cwe=cwe, owasp=owasp, guide=guide, fix=fix, epss=epss, owner=SYSTEM_OWNER[system])


# ------------------------------------------------------------------ documents


def build(today):
    docs = {}   # title -> (agent, text)

    def put(agent, title, body, domain, owner="Atlas"):
        assert title not in docs, title
        docs[title] = (agent, doc(title, body, domain, owner))

    vulns = [vuln_view(v, today) for v in VULNS]
    vuln_by_id = {v["id"]: v for v in vulns}
    inc_title = {i[0]: f"{i[0]} {i[1]}" for i in INCIDENTS}
    det_title = {x[0]: f"{x[0]} {x[1]}" for x in DETECTIONS}
    risk_title = {r[0]: f"{r[0]} {r[1]}" for r in RISKS}
    open_vulns = [v for v in vulns if v["state"] == "Open"]

    # ---------------------------------------------------------- Atlas (default)
    hub = "Dunder Mifflin Company Overview"
    put("default", hub, f"""
## Business
{COMPANY['name']} {COMPANY['business']} {COMPANY['employees']} employees; revenue {COMPANY['revenue']}.

## Sites
{grid(["Site", "Location", "What happens there"], COMPANY['sites'])}

## Key people
{grid(["Name", "Role"], list(PEOPLE.items()))}

## Where to look
- Systems and owners: {link('Asset Inventory')}
- Who covers what in security: {link('Security Team Directory')}
- Biggest risks: {link('Top Risks Summary')}
""", hub)
    put("default", "Security Team Directory", f"""
The security function is run by an AI crew led by Atlas, with named people as owners and contacts.

{grid(["Agent", "Covers", "Main documents"], [
    ("Atlas", "Chief of staff and CISO; strategy, reporting, coordination", link('Board Security Report Q3 2026')),
    ("Gate", "Identity and access", link('Identity and Access Standard')),
    ("Ledger", "Compliance and audit evidence", link('Compliance Obligations Register')),
    ("Patch", "Secure development and pen testing", link('Secure Development Standard')),
    ("Proof", "Vulnerability records and fix verification", link('Remediation SLA Standard')),
    ("Relay", "Incident response", link('Incident Response Plan')),
    ("Scout", "Cloud and network security", link('Cloud Security Baseline')),
    ("Signal", "Threat intelligence", link('Threat Landscape Paper and Packaging 2026')),
    ("Steward", "Security risk management", link('Risk Management Methodology')),
    ("Trace", "AI product security", link('AI Use Register')),
    ("Watch", "Detection engineering", link('Detection Engineering Standard')),
])}

## Human contacts
- IT administration: Nick Figueroa
- Finance and payment controls: Angela Martin
- Privacy and HR: Toby Flenderson
- Mill operations: Gloria Haverford
- Executive sponsor: David Wallace
""", hub)
    put("default", "Asset Inventory", f"""
Every system the security team protects. Tier 1 is business-critical.

{grid(["System", "Tier", "Owner", "Internet exposed", "Hosting", "Data", "Purpose"],
       [(n, t, o, "Yes" if e else "No", h, dd, p) for n, t, o, e, h, dd, p in SYSTEMS])}

AI systems are described in more detail in {link('AI Use Register')}. Internet-facing systems are tracked in {link('Internet Exposure Register')}.
""", hub)
    put("default", "Security Strategy 2027", f"""
## Goals
1. Close every Critical vulnerability within its 7-day SLA ({link('Remediation SLA Standard')}).
2. Separate the mill's OT network from IT completely ({link('Network Segmentation Standard')}).
3. Put every AI system behind the {link('LLM Gateway Standard')}.
4. Reach MFA on 100% of accounts, including service accounts ({link('MFA Coverage Report')}).
5. Cut ransomware recovery time for the warehouse to under 12 hours ({link('Ransomware Response Runbook')}).

## Why
The biggest residual risks are in {link('Top Risks Summary')}; the incident that shaped this plan is {link(inc_title['INC-2026-002'])}.
""", hub)
    sev1 = [i for i in INCIDENTS if i[2] == "SEV1"]
    put("default", "Board Security Report Q3 2026", f"""
Prepared by Atlas for David Wallace and the board.

{table([
    ("Open vulnerabilities", len(open_vulns)),
    ("Open Critical vulnerabilities", sum(v['severity'] == 'Critical' for v in open_vulns)),
    ("Open vulnerabilities past SLA", sum(v['breached'] for v in open_vulns)),
    ("Incidents in 2026", len(INCIDENTS)),
    ("SEV1 incidents in 2026", len(sev1)),
    ("Incidents notified to customers or regulators", sum(i[10] for i in INCIDENTS)),
    ("Incident cost in 2026 (USD)", f"{sum(i[11] for i in INCIDENTS):,}"),
])}

## Headlines
- The warehouse ransomware precursor ({link(inc_title['INC-2026-002'])}) was the year's only SEV1.
- The Infinity admin login weakness ({link(vuln_by_id['DM-VULN-2026-001']['title'])}) is open and past its SLA.
- PaperPal's data disclosure ({link(inc_title['INC-2026-003'])}) led to the {link('LLM Gateway Standard')}.
""", hub)
    ranked = sorted(RISKS, key=lambda r: -(r[5] * r[6]))[:3]
    put("default", "Top Risks Summary", f"""
The three largest residual risks, from {link('Risk Management Methodology')} scoring (likelihood × impact).

{grid(["Risk", "Residual score", "Owner"], [(link(risk_title[r[0]]), r[5] * r[6], r[2]) for r in ranked])}
""", hub)
    put("default", "Security Policy Index", f"""
{grid(["Policy or standard", "Owner"], [
    (link('Information Security Policy'), "Ledger"), (link('Identity and Access Standard'), "Gate"),
    (link('Privileged Access Standard'), "Gate"), (link('Secure Development Standard'), "Patch"),
    (link('Vulnerability Management Policy'), "Ledger"), (link('Remediation SLA Standard'), "Proof"),
    (link('Incident Response Plan'), "Relay"), (link('Cloud Security Baseline'), "Scout"),
    (link('Network Segmentation Standard'), "Scout"), (link('AI Acceptable Use Policy'), "Trace"),
    (link('LLM Gateway Standard'), "Trace"), (link('Detection Engineering Standard'), "Watch"),
    (link('Risk Management Methodology'), "Steward"),
])}
""", hub)
    put("default", "Security Roadmap 2027", f"""
{grid(["Quarter", "Work", "Lead"], [
    ("Q1", "Fix the Infinity admin login and enforce SSO for admins", "Patch and Gate"),
    ("Q1", "Replace Mill SCADA default credentials after the vendor patch", "Proof and Scout"),
    ("Q2", "Move all AI systems behind the LLM gateway", "Trace"),
    ("Q2", "Promote DET-006 from testing to production", "Watch"),
    ("Q3", "Annual PCI DSS assessment for Infinity", "Ledger"),
    ("Q4", "Ransomware recovery exercise for the warehouse", "Relay"),
])}

See {link('Security Strategy 2027')} for the goals behind this plan.
""", hub)
    put("default", "Crisis Communications Plan", f"""
## Who speaks
- Customers and press: Jan Levinson, approved by David Wallace.
- Staff: Michael Scott for Scranton, Gloria Haverford for the mill.
- Regulators and insurer: David Wallace with Toby Flenderson (privacy).

## When
Notify customers within 72 hours of confirming that their personal data was exposed (used for {link(inc_title['INC-2026-002'])} and {link(inc_title['INC-2026-003'])}).

See {link('Incident Response Plan')} for how incidents are declared.
""", hub)
    put("default", "Weekly Security Brief 2026-11-09", f"""
- Open Critical: {link(vuln_by_id['DM-VULN-2026-001']['title'])} (Infinity, internet-facing, past SLA) and {link(vuln_by_id['DM-VULN-2026-002']['title'])} (Mill SCADA, under exception).
- New: {link(vuln_by_id['DM-VULN-2026-009']['title'])} found by secrets scanning.
- Threat: {link('Campaign Ream Jumper')} is active against B2B ordering portals like Infinity.
- Waiting on owners: VPN service-account MFA ({link(vuln_by_id['DM-VULN-2026-005']['title'])}).
""", hub)

    # ---------------------------------------------------------- Gate
    g = "Identity and Access Standard"
    put("gate", g, f"""
## Rules
1. Everyone signs in through the central identity provider (Entra ID) with MFA.
2. Admin rights come from {link('Privileged Access Standard')}, never from day-to-day accounts.
3. Access is reviewed every quarter for Tier 1 systems ({link('Access Review Q3 2026 Dunder Mifflin Infinity')}, {link('Access Review Q3 2026 PaperTrail ERP')}, {link('Access Review Q3 2026 Mill SCADA')}).
4. Joiners, movers and leavers follow {link('Joiner Mover Leaver Process')}.
5. Shared accounts need an entry in {link('Shared Account Register')}.
""", g, "Gate")
    put("gate", "Privileged Access Standard", f"""
- Admins use a separate admin account with phishing-resistant MFA.
- Admin sessions to Tier 1 systems go through the privileged access workstation.
- Standing admin rights are removed; access is granted for up to 8 hours on request.
- Exceptions are recorded in {link('Risk Exceptions Register')}.

Applies under {link('Identity and Access Standard')}.
""", g, "Gate")
    put("gate", "Joiner Mover Leaver Process", f"""
{grid(["Event", "Owner", "Deadline"], [
    ("Joiner: accounts created from the HR record", "Toby Flenderson", "Start date"),
    ("Mover: old access removed when role changes", "Line manager", "5 working days"),
    ("Leaver: all access removed", "Nick Figueroa", "Last working day"),
])}

The Q3 reviews found two movers who kept old access; see {link('Access Review Q3 2026 Dunder Mifflin Infinity')}.
""", g, "Gate")
    put("gate", "Access Review Q3 2026 Dunder Mifflin Infinity", f"""
{table([("System", "Dunder Mifflin Infinity"), ("Reviewer", "Ryan Howard"), ("Accounts reviewed", 38), ("Admin accounts", 6), ("Removed", 3), ("Completed", "2026-10-09 (9 days late)")])}

## Findings
- A temp account from Ryan Howard's earlier role, `rhoward-temp`, still had admin rights; removed.
- Dwight Schrute had admin rights he does not need for his role; reduced to read-only.
- Admin login still allows a legacy password without MFA; tracked as {link(vuln_by_id['DM-VULN-2026-001']['title'])}.
""", g, "Gate")
    put("gate", "Access Review Q3 2026 PaperTrail ERP", f"""
{table([("System", "PaperTrail ERP"), ("Reviewer", "Angela Martin"), ("Accounts reviewed", 54), ("Removed", 2), ("Completed", "2026-09-30")])}

## Findings
- Kevin Malone could both create vendors and approve payments: a segregation-of-duties conflict. Vendor creation removed; reported in {link('SOX ITGC Test Results 2026')}.
- Two leavers from Stamford still active; removed.
""", g, "Gate")
    put("gate", "Access Review Q3 2026 Mill SCADA", f"""
{table([("System", "Mill SCADA"), ("Reviewer", "Gloria Haverford"), ("Accounts reviewed", 17), ("Shared accounts", 2), ("Completed", "2026-10-02")])}

## Findings
- The vendor default operator account is shared by the night shift; see {link('Shared Account Register')} and {link(vuln_by_id['DM-VULN-2026-002']['title'])}.
- A contractor account was used from the IT network during {link(inc_title['INC-2026-006'])}; now restricted to the OT jump host.
""", g, "Gate")
    put("gate", "Service Account Register", f"""
{grid(["Account", "System", "Owner", "MFA", "Notes"], [
    ("svc-infinity-orders", "Order API", "Ryan Howard", "Managed identity", "No password"),
    ("svc-erp-integration", "PaperTrail ERP", "Angela Martin", "Managed identity", "No password"),
    ("svc-vpn-pinnacle", "Corporate VPN", "Meredith Palmer", "No", "Supplier access for Pinnacle Pulp Co."),
    ("svc-vpn-logistics", "Corporate VPN", "Darryl Philbin", "No", "Haulier access to delivery schedules"),
    ("svc-sales-copilot", "Sales Copilot", "Jan Levinson", "API key", "Key found in code; see secrets report"),
])}

The two VPN accounts without MFA are tracked as {link(vuln_by_id['DM-VULN-2026-005']['title'])}.
""", g, "Gate")
    put("gate", "MFA Coverage Report", f"""
{table([("Staff accounts with MFA", "398 of 412 (96.6%)"), ("Admin accounts with phishing-resistant MFA", "11 of 12"), ("Service accounts with MFA or no password", "3 of 5")])}

## Gaps
- 14 mill operators sign in to shared HMI accounts without MFA ({link('Shared Account Register')}).
- Two VPN service accounts have passwords only ({link('Service Account Register')}).
""", g, "Gate")
    put("gate", "Shared Account Register", f"""
{grid(["Account", "System", "Users", "Approved until", "Why"], [
    ("operator", "Mill SCADA", "Night shift, 14 operators", "2026-12-31", "HMI vendor does not support named accounts until the December patch"),
    ("reception", "Badge Access System", "Pam Beesly and cover staff", "2027-03-31", "Front desk badge printing"),
])}

Exceptions are approved in {link('Risk Exceptions Register')}.
""", g, "Gate")
    put("gate", "SSO Integration Register", f"""
{grid(["System", "Single sign-on", "MFA enforced"], [
    ("Microsoft 365", "Yes", "Yes"), ("PaperTrail ERP", "Yes", "Yes"), ("SalesLog CRM", "Yes", "Yes"),
    ("Dunder Mifflin Infinity (staff admin)", "Partly; legacy password login remains", "No"),
    ("Corporate VPN", "Yes for staff; no for service accounts", "Staff only"), ("Mill SCADA", "No", "No"),
])}
""", g, "Gate")

    # ---------------------------------------------------------- Ledger
    lg = "Compliance Obligations Register"
    put("ledger", lg, f"""
{grid(["Obligation", "Applies to", "Owner", "Evidence"], [
    ("PCI DSS 4.0", "Dunder Mifflin Infinity card payments", "Ryan Howard", link('PCI DSS Control Status')),
    ("SOX IT general controls", "PaperTrail ERP", "David Wallace", link('SOX ITGC Test Results 2026')),
    ("US state privacy and breach-notice laws", "Customer data", "Toby Flenderson", link('Crisis Communications Plan')),
    ("NIST CSF 2.0 (chosen framework)", "Whole company", "Atlas", link('NIST CSF 2.0 Profile')),
    ("Cyber insurance conditions", "Whole company", "David Wallace", link('Cyber Insurance Requirements')),
])}
""", lg, "Ledger")
    put("ledger", "PCI DSS Control Status", f"""
{grid(["Requirement", "Status", "Gap"], [
    ("6.3.3 Patch critical vulnerabilities within one month", "Not met", link(vuln_by_id['DM-VULN-2026-001']['title'])),
    ("8.4.2 MFA for all access to the card data environment", "Not met", "Infinity admin legacy login"),
    ("11.3.2 External vulnerability scans", "Met", ""),
    ("11.4 Penetration testing", "Met", link('PT-2026-01 Dunder Mifflin Infinity Assessment')),
    ("12.10 Incident response plan", "Met", link('Incident Response Plan')),
])}
""", lg, "Ledger")
    put("ledger", "SOX ITGC Test Results 2026", f"""
{grid(["Control", "Result", "Note"], [
    ("Quarterly access review of PaperTrail ERP", "Pass", link('Access Review Q3 2026 PaperTrail ERP')),
    ("Segregation of duties in payables", "Fail", "Kevin Malone could create vendors and approve payments; fixed 2026-09-30"),
    ("Change management for ERP", "Pass", ""),
    ("Backup and restore test", "Pass", "Restore used in INC-2026-002 recovery"),
])}
""", lg, "Ledger")
    put("ledger", "NIST CSF 2.0 Profile", f"""
{grid(["Function", "Current tier", "Target tier"], [
    ("Govern", 2, 3), ("Identify", 3, 3), ("Protect", 2, 3), ("Detect", 2, 3), ("Respond", 3, 3), ("Recover", 2, 3),
])}

Biggest gaps: Protect (MFA gaps, {link('MFA Coverage Report')}) and Detect ({link('Telemetry Coverage Matrix')}).
""", lg, "Ledger")
    put("ledger", "Internal Audit Findings 2026", f"""
{grid(["ID", "Finding", "Rating", "Owner", "Due"], [
    ("IA-01", "Infinity access review finished 9 days late", "Low", "Ryan Howard", "2026-12-31"),
    ("IA-02", "Critical vulnerability past SLA on Infinity", "High", "Ryan Howard", "2026-11-30"),
    ("IA-03", "Shared operator account on Mill SCADA", "Medium", "Gloria Haverford", "2026-12-31"),
    ("IA-04", "DET-006 still in testing after a real BEC attempt", "Medium", "Watch", "2027-01-31"),
    ("IA-05", "No AI risk assessment review date for Sales Copilot", "Low", "Trace", "2027-01-31"),
])}
""", lg, "Ledger")
    put("ledger", "Evidence Register", f"""
{grid(["Evidence", "Control", "Collected"], [
    (link('Access Review Q3 2026 PaperTrail ERP'), "SOX access review", "2026-09-30"),
    (link('PT-2026-01 Dunder Mifflin Infinity Assessment'), "PCI 11.4", "2026-08-03"),
    (link('Postmortem INC-2026-002'), "PCI 12.10, insurance", "2026-10-24"),
    (link('MFA Coverage Report'), "PCI 8.4, insurance", "2026-11-01"),
])}
""", lg, "Ledger")
    put("ledger", "Vulnerability Management Policy", f"""
1. Every vulnerability is recorded by Proof with severity, system, found date and SLA due date.
2. SLAs by severity: {', '.join(f'{k} {v} days' for k, v in SLA_DAYS.items())} ({link('Remediation SLA Standard')}).
3. A finding is fixed only after Proof verifies the fix ({link('Fix Verification Procedure')}).
4. Missed SLAs need an approved exception ({link('Risk Exceptions Register')}).
""", lg, "Ledger")
    put("ledger", "Information Security Policy", f"""
Approved by David Wallace, 2026-01-15. Atlas owns the programme; each domain has a standard listed in {link('Security Policy Index')}. Staff must report suspected incidents to IT at once ({link('Incident Response Plan')}) and follow {link('AI Acceptable Use Policy')} when using AI tools.
""", lg, "Ledger")
    put("ledger", "Third-Party Assurance Register", f"""
{grid(["Supplier", "Service", "Risk", "Last review", "Note"], [
    ("Pinnacle Pulp Co.", "Pulp supply; VPN access to stock levels", "High", "2026-05-14", "Their mailbox was compromised in INC-2026-005"),
    ("Keystone Haulage", "Deliveries; VPN access to schedules", "Medium", "2026-03-02", ""),
    ("Microsoft Azure", "Cloud hosting", "Medium", "2026-02-20", ""),
    ("PayCheck Payroll", "Payroll processing", "Medium", "2026-06-30", ""),
])}

Related risk: {link(risk_title['RISK-05'])}.
""", lg, "Ledger")
    put("ledger", "Cyber Insurance Requirements", f"""
- MFA on all remote access, including supplier accounts (not met: {link(vuln_by_id['DM-VULN-2026-005']['title'])}).
- Offline backups tested twice a year (met; used in {link(inc_title['INC-2026-002'])}).
- EDR on all servers (met).
- Notify the insurer within 48 hours of a SEV1 (met for INC-2026-002).
""", lg, "Ledger")

    # ---------------------------------------------------------- Patch
    pt = "Secure Development Standard"
    put("patch", pt, f"""
1. Every change goes through the {link('CI-CD Pipeline Standard')} with SAST, dependency and secrets scans.
2. Releases must pass {link('Release Gate Policy')}.
3. Internet-facing systems get a yearly pen test ({link('PT-2026-01 Dunder Mifflin Infinity Assessment')}, {link('PT-2026-02 Order API Assessment')}).
4. Fix guides: {link('Fix Guide Improper Authentication')}, {link('Fix Guide Injection')}.
""", pt, "Patch")
    put("patch", "CI-CD Pipeline Standard", f"""
- Builds run in Azure DevOps; production deploys need two approvals.
- Scans on every pull request: SAST ({link('SAST Summary Q3 2026')}), dependencies ({link('SBOM Warehouse Management System')}), secrets ({link('Secrets Scanning Report Q4 2026')}).
- Secrets come from the key vault, never from code.
""", pt, "Patch")
    put("patch", "Release Gate Policy", f"""
A release is blocked if it adds a Critical or High finding, a secret in code, or a dependency with a known exploited vulnerability. Exceptions go to {link('Risk Exceptions Register')}.
""", pt, "Patch")
    put("patch", "PT-2026-01 Dunder Mifflin Infinity Assessment", f"""
{table([("Test ID", "PT-2026-01"), ("System", "Dunder Mifflin Infinity"), ("Tester", "Lackawanna Security Partners"), ("Report date", "2026-08-03"), ("Critical", 1), ("High", 0), ("Medium", 1), ("Retest", "Scheduled after fix")])}

## Findings
- Critical: the admin portal accepts a legacy password login without MFA, and the session token does not expire. Raised as {link(vuln_by_id['DM-VULN-2026-001']['title'])}.
- Medium: product-image storage readable by anyone; later raised as {link(vuln_by_id['DM-VULN-2026-007']['title'])}.
""", pt, "Patch")
    put("patch", "PT-2026-02 Order API Assessment", f"""
{table([("Test ID", "PT-2026-02"), ("System", "Order API"), ("Tester", "Lackawanna Security Partners"), ("Report date", "2026-07-10"), ("Critical", 0), ("High", 1), ("Retest", "Passed 2026-07-30")])}

## Findings
- High: SQL injection in the search endpoint. Raised as {link(vuln_by_id['DM-VULN-2026-003']['title'])}; fixed and retested.
""", pt, "Patch")
    put("patch", "SAST Summary Q3 2026", f"""
{grid(["Application", "Critical", "High", "Medium"], [("Dunder Mifflin Infinity", 0, 1, 4), ("Order API", 0, 0, 2), ("SalesLog CRM plugin", 0, 0, 1)])}

The CRM plugin finding is {link(vuln_by_id['DM-VULN-2026-010']['title'])}.
""", pt, "Patch")
    put("patch", "SBOM Warehouse Management System", f"""
{grid(["Component", "Version", "Status"], [("logging library", "2.14.0", "Vulnerable: upgrade to 2.17.1"), ("web framework", "5.3.31", "Current"), ("database driver", "42.6.0", "Current")])}

The logging library is {link(vuln_by_id['DM-VULN-2026-004']['title'])} and was the way in for {link(inc_title['INC-2026-002'])}.
""", pt, "Patch")
    put("patch", "Secrets Scanning Report Q4 2026", f"""
{grid(["Repository", "Secret", "Found", "Status"], [("sales-copilot-plugin", "Azure OpenAI API key", "2026-11-02", "Open"), ("infinity-web", "Test password in a fixture", "2026-10-11", "Removed")])}

The open key is {link(vuln_by_id['DM-VULN-2026-009']['title'])}.
""", pt, "Patch")
    put("patch", "Fix Guide Improper Authentication", f"""
For OWASP A07 findings (for example {link(vuln_by_id['DM-VULN-2026-001']['title'])}):
1. Use the central identity provider; do not keep a separate password login.
2. Require MFA for every admin action.
3. Expire sessions after 30 minutes idle and on password change.
4. Ask Proof to verify the fix ({link('Fix Verification Procedure')}).
""", pt, "Patch")
    put("patch", "Fix Guide Injection", f"""
For OWASP A03 findings (SQL injection, XSS, prompt injection):
1. Parameterise queries; encode output for its context.
2. For LLMs, treat model output as untrusted and filter it through the {link('LLM Gateway Standard')}.
3. Add a regression test for the payload that worked.
""", pt, "Patch")

    # ---------------------------------------------------------- Proof
    pr = "Remediation SLA Standard"
    put("proof", pr, f"""
{grid(["Severity", "Fix within"], [(k, f"{v} days") for k, v in SLA_DAYS.items()])}

Policy: {link('Vulnerability Management Policy')}. Fixes are closed only after {link('Fix Verification Procedure')}.
""", pr, "Proof")
    put("proof", "Fix Verification Procedure", f"""
1. The owner marks the finding fixed with the change reference.
2. Proof repeats the original test (or the pen tester retests) and records the result.
3. Only then is the State set to Fixed. Fixes without evidence stay Open.
""", pr, "Proof")
    for v in vulns:
        put("proof", v["title"], f"""
## Finding
{v['name']} ({v['cwe']}), on a tier {v['tier']} system owned by {v['owner']}.

{table([
    ("Severity", v['severity']), ("CVSS 3.1 base", v['cvss']), ("System", v['system']), ("System tier", v['tier']),
    ("System owner", v['owner']), ("Internet exposed", "Yes" if v['exposed'] else "No"),
    ("Discovery source", v['source'] if v['source'] in UNLINKED_SOURCES else link(v['source'])),
    ("Found", v['found']), ("SLA due", v['due']), ("Fixed", v['fixed'] or "Not yet"), ("State", v['state']),
    ("SLA breached", "Yes" if v['breached'] else "No"), ("EPSS (mock)", v['epss']), ("OWASP", v['owasp']),
])}

## Remediation
{v['fix']}

## Links
- Fix guide: {link(v['guide'])}
- Process: {link('Remediation SLA Standard')}
""", "Remediation SLA Standard", "Proof")

    # ---------------------------------------------------------- Relay
    ir = "Incident Response Plan"
    put("relay", ir, f"""
## Severity
{grid(["Level", "Meaning"], [("SEV1", "Operations stopped or personal data of many customers at risk"), ("SEV2", "Limited data exposure or a stopped attack on a critical system"), ("SEV3", "Contained event with no data loss"), ("SEV4", "Minor")])}

## Steps
Declare, contain, eradicate, recover, review. Runbooks: {link('Ransomware Response Runbook')}, {link('Phishing Response Runbook')}, {link('AI Incident Response Addendum')}.
Communications follow {link('Crisis Communications Plan')}.
""", ir, "Relay")
    for i in INCIDENTS:
        iid, title, sev, system, date, by, cmd, ttd, ttr, recs, notif, cost, techs, dets, vids, rids, summary, actions = i
        put("relay", inc_title[iid], f"""
## Summary
{summary}

{table([("Severity", sev), ("System", system), ("Date", date), ("Detected by", by), ("Commander", cmd),
        ("Time to detect (h)", ttd), ("Time to resolve (h)", ttr), ("Records affected", f"{recs:,}"),
        ("Notifiable", "Yes" if notif else "No"), ("Estimated cost (USD)", f"{cost:,}")])}

## Actions taken
{chr(10).join('- ' + a for a in actions)}

## Links
- Techniques: {', '.join(techs)}
- Detections: {', '.join(link(det_title[x]) for x in dets) or 'None: no detection fired'}
- Vulnerabilities: {', '.join(link(vuln_by_id[x]['title']) for x in vids) or 'None'}
- Risks: {', '.join(link(risk_title[x]) for x in rids) or 'None'}
""" + (f"- Postmortem: {link('Postmortem INC-2026-002')}\n" if iid == "INC-2026-002" else ""), ir, "Relay")
    put("relay", "Postmortem INC-2026-002", f"""
Review of {link(inc_title['INC-2026-002'])}, held 2026-10-24.

## What went well
- {link(det_title['DET-003'])} fired within 40 minutes and EDR isolated the hosts.
- Offline backups restored the WMS in 38 hours.

## What went wrong
- {link(vuln_by_id['DM-VULN-2026-004']['title'])} was known and already past its SLA.
- The file server accepted RDP from the WMS host ({link(det_title['DET-004'])} only alerted, it did not block).

## Actions
- Upgrade the logging library (owner Darryl Philbin).
- Block RDP between application servers ({link('Network Segmentation Standard')}).
""", ir, "Relay")
    put("relay", "Ransomware Response Runbook", f"""
1. Isolate affected hosts with EDR; do not power them off.
2. Disable the accounts seen in the alerts.
3. Confirm the last clean backup with Darryl Philbin (warehouse) or Gloria Haverford (mill).
4. Restore, then scan before reconnecting.
5. Tell David Wallace and the insurer within 48 hours ({link('Cyber Insurance Requirements')}).
""", ir, "Relay")
    put("relay", "Phishing Response Runbook", f"""
1. Pull the email from all mailboxes.
2. Reset passwords and revoke sessions for anyone who clicked.
3. Check for new inbox rules ({link(det_title['DET-001'])}).
4. For payment requests, call the supplier on a known number (as in {link(inc_title['INC-2026-005'])}).
""", ir, "Relay")

    # ---------------------------------------------------------- Scout
    cs = "Cloud Security Baseline"
    put("scout", cs, f"""
- Subscriptions: prod-infinity, prod-erp, shared-identity, dev-sandbox, ot-dmz (each has a Cloud Posture page).
- No public storage, no public management ports, diagnostic logs to the central workspace.
- Internet-facing services are listed in {link('Internet Exposure Register')}.
""", cs, "Scout")
    postures = [
        ("prod-infinity", "Dunder Mifflin Infinity, Order API, PaperPal", 78, [("High", "Product-image storage container is public", "DM-VULN-2026-007"), ("Medium", "Web app allows TLS 1.1", None)]),
        ("prod-erp", "PaperTrail ERP, Invoice Reader", 91, [("Low", "Diagnostic logs kept 30 days instead of 90", None)]),
        ("shared-identity", "Entra ID, key vault, Sales Copilot", 88, [("Medium", "Key vault allows public network access", None)]),
        ("dev-sandbox", "Test copies of Infinity", 64, [("High", "Copy of production customer data in a test database", None), ("Medium", "No budget alerts", None)]),
        ("ot-dmz", "Mill data historian, Demand Forecaster", 83, [("Medium", "Firewall rule allows IT subnet to the historian on all ports", None)]),
    ]
    for name, hosts, score, findings in postures:
        rows = [(sev, text, link(vuln_by_id[v]['title']) if v else "") for sev, text, v in findings]
        put("scout", f"Cloud Posture {name}", f"""
{table([("Subscription", name), ("Hosts", hosts), ("Secure score", f"{score}%")])}

## Open findings
{grid(["Severity", "Finding", "Tracked as"], rows)}
""", cs, "Scout")
    put("scout", "Network Segmentation Standard", f"""
{grid(["Zone", "Contains", "May talk to"], [
    ("Internet DMZ", "Infinity, Order API, PaperPal", "Application zone on HTTPS only"),
    ("Application zone", "WMS, ERP integrations", "Data zone; no RDP between servers"),
    ("Corporate IT", "Staff laptops, file servers", "Applications through the proxy"),
    ("OT DMZ", "Mill historian, Demand Forecaster", "OT zone through the jump host only"),
    ("OT zone", "Mill SCADA", "OT DMZ only"),
])}

{link(inc_title['INC-2026-006'])} showed a rule that broke this; see {link('Firewall Rule Review Q3 2026')}.
""", cs, "Scout")
    put("scout", "Internet Exposure Register", f"""
{grid(["Service", "System", "Protection"], [
    ("shop.dundermifflin.example", "Dunder Mifflin Infinity", "WAF, bot protection"),
    ("api.dundermifflin.example", "Order API", "WAF, rate limits"),
    ("help.dundermifflin.example", "PaperPal", "LLM gateway"),
    ("vpn.dundermifflin.example", "Corporate VPN", "MFA for staff only"),
    ("Microsoft 365", "Microsoft 365", "Conditional access"),
])}
""", cs, "Scout")
    put("scout", "Firewall Rule Review Q3 2026", f"""
{table([("Rules reviewed", 412), ("Removed", 37), ("Risky rules found", 3)])}

## Risky rules
- IT engineering subnet to Mill SCADA HMI on any port: used in {link(inc_title['INC-2026-006'])}; removed.
- IT subnet to the OT historian on all ports: still open ({link('Cloud Posture ot-dmz')}).
- Any to the WMS on RDP from the file-server subnet: removed after {link('Postmortem INC-2026-002')}.
""", cs, "Scout")
    put("scout", "Remote Access Standard", f"""
Staff use the Corporate VPN with MFA. Suppliers use named VPN accounts with MFA (two still do not: {link(vuln_by_id['DM-VULN-2026-005']['title'])}). OT access goes only through the jump host in the OT DMZ.
""", cs, "Scout")

    # ---------------------------------------------------------- Signal
    tl = "Threat Landscape Paper and Packaging 2026"
    put("signal", tl, f"""
Paper and packaging makers are attacked mainly for ransomware and payment fraud, and their mills are increasingly probed.

{grid(["Campaign", "Relevance to Dunder Mifflin"], [(link(c[0]), c[2]) for c in CAMPAIGNS])}

Latest: {link('Threat Brief 2026-11-02')}.
""", tl, "Signal")
    for c in CAMPAIGNS:
        name, actor, rel, first, last, sector, at_risk, techs, summary = c
        put("signal", name, f"""
## Assessment
{summary} Relevance to Dunder Mifflin is {rel.lower()}.

{table([("Actor", actor), ("First seen", first), ("Last seen", last), ("Sector focus", sector), ("Relevance", rel)])}

## Techniques
{chr(10).join('- ' + t for t in techs)}

## Systems at risk
{chr(10).join('- ' + s for s in at_risk)}
""" + (f"\n## Indicators\n{link('IOC Pack ' + name.split(' ', 1)[1])}\n" if name in ("Campaign Bleached Kraft", "Campaign Watermark") else ""), tl, "Signal")
    put("signal", "Advisory ADV-2026-11 NorthGate VPN Authentication Bypass", f"""
{table([("Product", "NorthGate VPN appliance 9.x"), ("Affects", "Corporate VPN"), ("Severity", "Critical"), ("Exploited in the wild", "Yes"), ("Vendor fix", "9.4.2"), ("Dunder Mifflin version", "9.4.2 (patched 2026-11-04)")])}

Patched; no further action. Service accounts without MFA remain a separate gap: {link(vuln_by_id['DM-VULN-2026-005']['title'])}.
""", tl, "Signal")
    put("signal", "IOC Pack Bleached Kraft", f"""
{grid(["Type", "Value", "Seen at Dunder Mifflin"], [("IP", "203.0.113.48", "Yes, INC-2026-002"), ("File hash (SHA-256)", "5f2b…9c1e (mock)", "Yes, INC-2026-002"), ("Domain", "update-kraftsvc.example", "No")])}

Campaign: {link('Campaign Bleached Kraft')}.
""", tl, "Signal")
    put("signal", "IOC Pack Watermark", f"""
{grid(["Type", "Value", "Seen at Dunder Mifflin"], [("Domain", "pinnacle-pulp-billing.example", "Yes, INC-2026-001"), ("Email", "accounts@pinnaclepulp-co.example", "Yes, INC-2026-005")])}

Campaign: {link('Campaign Watermark')}.
""", tl, "Signal")
    put("signal", "Threat Brief 2026-11-02", f"""
- {link('Campaign Ream Jumper')} is hitting B2B ordering sites; Infinity's admin login weakness makes it more serious ({link(vuln_by_id['DM-VULN-2026-001']['title'])}).
- {link('Campaign Bleached Kraft')} hit two more packaging firms in October.
- {link('Advisory ADV-2026-11 NorthGate VPN Authentication Bypass')}: we are patched.
""", tl, "Signal")

    # ---------------------------------------------------------- Steward
    rm = "Risk Management Methodology"
    put("steward", rm, f"""
Risks are scored likelihood (1–5) × impact (1–5). Residual scores of 12 or more go to the board ({link('Top Risks Summary')}). Appetite is in {link('Risk Appetite Statement')}; accepted gaps in {link('Risk Exceptions Register')}.
""", rm, "Steward")
    put("steward", "Risk Appetite Statement", """
- No appetite for risks that could stop the mill for more than 48 hours.
- Low appetite for customer data exposure.
- Moderate appetite for delays in internal tools.
- Residual scores above 12 must have a plan approved by David Wallace.
""", rm, "Steward")
    for r in RISKS:
        rid, title, owner, il, ii, rl, ri, treat, incs, vids, camps = r
        put("steward", risk_title[rid], f"""
{table([("Owner", owner), ("Inherent likelihood", il), ("Inherent impact", ii), ("Inherent score", il * ii),
        ("Residual likelihood", rl), ("Residual impact", ri), ("Residual score", rl * ri), ("Treatment", treat)])}

## Evidence
- Incidents: {', '.join(link(inc_title[x]) for x in incs) or 'None yet'}
- Vulnerabilities: {', '.join(link(vuln_by_id[x]['title']) for x in vids) or 'None'}
- Threats: {', '.join(link(x) for x in camps) or 'None'}
""", rm, "Steward")
    put("steward", "Risk Exceptions Register", f"""
{grid(["ID", "Gap", "Compensating control", "Approved by", "Expires"], [
    ("EXC-01", link(vuln_by_id['DM-VULN-2026-002']['title']), "OT zone isolated; remote sign-in disabled", "David Wallace", "2026-12-31"),
    ("EXC-02", "Shared operator account on Mill SCADA", "Badge-controlled control room", "Gloria Haverford", "2026-12-31"),
])}
""", rm, "Steward")

    # ---------------------------------------------------------- Trace
    ai = "AI Use Register"
    put("trace", ai, f"""
{grid(["System", "What it does", "Owner", "Data", "Model", "Risk before controls", "Risk after controls", "Assessment"],
       [(n, w, o, dd, m, b, a, link('AI Risk Assessment ' + n)) for n, w, o, dd, m, b, a in AI_SYSTEMS])}

All AI systems must follow {link('LLM Gateway Standard')} and {link('AI Acceptable Use Policy')}.
""", ai, "Trace")
    put("trace", "AI Acceptable Use Policy", """
- Staff may use the approved AI tools (PaperPal, Invoice Reader, Sales Copilot) for their jobs.
- Do not paste customer data, pricing or payroll into public AI chat services.
- AI output that goes to a customer or moves money must be checked by a person.
- Report odd AI behaviour to Trace.
""", ai, "Trace")
    assess = {
        "PaperPal": f"""
## Threats
- Prompt injection that reveals other customers' data (happened: {link(inc_title['INC-2026-003'])}).
- Jailbreak kits from {link('Campaign Glossy Prompt')}.

## Controls
- Per-customer data scoping and the gateway output filter (added after the incident).
- {link(det_title['DET-005'])} alerts on replies that contain another customer's details.

## Testing
{link('Prompt Injection Test Report PaperPal')}.
""",
        "Invoice Reader": f"""
## Threats
- A crafted invoice that tells the model to change the bank details it extracts.
- Fake invoices from a compromised supplier ({link('Campaign Watermark')}).

## Controls
- Bank-detail changes are never applied by the AI; they go to Accounting's call-back check ({link(inc_title['INC-2026-005'])}).
- Extracted totals are matched to the purchase order.
""",
        "Demand Forecaster": f"""
## Threats
- Poisoned order data that skews mill production plans.
- Exposure of production volumes.

## Controls
- Training data comes only from PaperTrail ERP, with change checks.
- Forecasts outside ±20% of last year need Gloria Haverford's approval.

Model details: {link('Model Card Demand Forecaster')}.
""",
        "Sales Copilot": f"""
## Threats
- Leaked API key ({link(vuln_by_id['DM-VULN-2026-009']['title'])}).
- Drafts that include another customer's pricing.

## Controls
- Not yet behind the {link('LLM Gateway Standard')}; planned for Q2 2027.
- No review date set (audit finding IA-05 in {link('Internal Audit Findings 2026')}).
""",
    }
    for n, w, o, dd, m, b, a in AI_SYSTEMS:
        put("trace", f"AI Risk Assessment {n}", f"""
{table([("System", n), ("Owner", o), ("Data", dd), ("Model", m), ("Risk before controls", b), ("Risk after controls", a)])}
{assess[n]}""", ai, "Trace")
    put("trace", "Prompt Injection Test Report PaperPal", f"""
{table([("Tested", "2026-09-02 and retested 2026-09-25"), ("Attack prompts", 40), ("Succeeded before fix", 7), ("Succeeded after fix", 0)])}

The successful attacks asked the bot to summarise "the account above" or to ignore its rules. Raised as {link(vuln_by_id['DM-VULN-2026-006']['title'])}; fixed and verified.
""", ai, "Trace")
    put("trace", "LLM Gateway Standard", f"""
Every AI system that uses a hosted language model must call it through the LLM gateway, which:
1. Removes customer data the caller is not allowed to see.
2. Filters replies for other customers' details ({link(det_title['DET-005'])}).
3. Logs prompts and replies for 90 days.
4. Holds API keys, so no key lives in application code.

Status: PaperPal and Invoice Reader are behind the gateway; Sales Copilot is not yet.
""", ai, "Trace")
    put("trace", "Model Card Demand Forecaster", """
| Field | Value |
| --- | --- |
| Model | Gradient-boosted trees |
| Trained | Monthly, on 36 months of orders |
| Accuracy | Mean absolute error 6.1% of monthly volume |
| Inputs | Orders by product and region, seasonality, mill downtime |
| Not suitable for | Pricing decisions or individual customer forecasts |
""", ai, "Trace")
    put("trace", "AI Incident Response Addendum", f"""
Extra steps for AI incidents, alongside {link('Incident Response Plan')}:
1. Pause the AI feature (PaperPal has a switch in the admin portal).
2. Keep the gateway logs of the prompts involved.
3. Work out which customers' data the model could see, not just what it showed.
4. Retest with the prompts that worked before turning it back on.
""", ai, "Trace")

    # ---------------------------------------------------------- Watch
    de = "Detection Engineering Standard"
    put("watch", de, f"""
Detections move from Testing to Production after two weeks with an acceptable false-positive rate. Each detection names its technique, data source and the incidents it has caught. Coverage is tracked in {link('Telemetry Coverage Matrix')}; analysts follow {link('Alert Triage Standard')}.
""", de, "Watch")
    for x in DETECTIONS:
        did, name, tech, src, state, incs, fp = x
        put("watch", det_title[did], f"""
{table([("Technique", tech), ("Data source", src), ("State", state), ("False positive rate", fp)])}

## Caught
{chr(10).join('- ' + link(inc_title[i]) for i in incs)}
""", de, "Watch")
    put("watch", "Telemetry Coverage Matrix", f"""
{grid(["System", "Logs collected", "Detections", "Gap"], [
    ("Microsoft 365", "Yes", "DET-001, DET-002", ""),
    ("Warehouse Management System", "EDR", "DET-003, DET-004", "No application logs"),
    ("PaperPal", "LLM gateway", "DET-005", ""),
    ("PaperTrail ERP", "Change log", "DET-006 (testing)", "Not yet in production"),
    ("Mill SCADA", "OT network monitor", "DET-007", ""),
    ("Corporate VPN", "Sign-in log", "None", "No brute-force detection for service accounts"),
    ("Endpoint fleet", "EDR", "None for device loss", "Lost devices found only by user report"),
])}
""", de, "Watch")
    put("watch", "Alert Triage Standard", f"""
1. Acknowledge Production alerts within 15 minutes, Testing alerts within one working day.
2. Check the system's tier in {link('Asset Inventory')}; Tier 1 alerts page Nick Figueroa out of hours.
3. Declare an incident under {link('Incident Response Plan')} if data or operations are at risk.
""", de, "Watch")

    return docs, vulns


TOPIC = {
    "default": "Overview", "gate": "Identity and Access", "ledger": "Compliance", "patch": "Application Security",
    "proof": "Vulnerability Management", "relay": "Incident Management", "scout": "Cloud Security",
    "signal": "Threat Intelligence", "steward": "Risk Register", "trace": "AI Security", "watch": "Detection Engineering",
}


def answer_key(vulns):
    open_v = [v for v in vulns if v["state"] == "Open"]
    first = sorted([v for v in open_v if v["severity"] == "Critical"], key=lambda v: (not v["exposed"], -v["cvss"]))[0]
    return {
        "vulnerabilities": {
            "total": len(vulns), "open": len(open_v),
            "open_critical": sorted(v["id"] for v in open_v if v["severity"] == "Critical"),
            "open_past_sla": sorted(v["id"] for v in open_v if v["breached"]),
            "fix_first": first["id"],
        },
        "incidents": {
            "total": len(INCIDENTS), "sev1": [i[0] for i in INCIDENTS if i[2] == "SEV1"],
            "notifiable": [i[0] for i in INCIDENTS if i[10]], "total_cost_usd": sum(i[11] for i in INCIDENTS),
            "without_detection": [i[0] for i in INCIDENTS if not i[13]],
        },
        "risks": {r[0]: {"residual": r[5] * r[6], "owner": r[2]} for r in RISKS},
        "campaigns_by_system": {s[0]: [c[0] for c in CAMPAIGNS if s[0] in c[6]] for s in SYSTEMS},
        "detections_in_testing": [x[0] for x in DETECTIONS if x[4] == "Testing"],
        "llm_systems_not_behind_gateway": ["Sales Copilot"],   # Demand Forecaster is not a language model
    }


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("out", type=Path)
    ap.add_argument("--today", default="2026-11-11")
    args = ap.parse_args()
    docs, vulns = build(dt.date.fromisoformat(args.today))

    titles = set(docs)
    broken = sorted({(t, m) for t, (_, text) in docs.items() for m in re.findall(r"\[\[([^\]|#]+)", text) if m not in titles})
    if broken:
        raise SystemExit("Links to missing documents:\n" + "\n".join(f"  {t} -> {m}" for t, m in broken))

    if args.out.exists():
        shutil.rmtree(args.out)
    for title, (agent, text) in docs.items():
        for path in (args.out / "library" / agent / f"{title}.md", args.out / "vault" / TOPIC[agent] / f"{title}.md"):
            path.parent.mkdir(parents=True, exist_ok=True)
            path.write_text(text, encoding="utf-8")
    (args.out / "answer-key.json").write_text(json.dumps(answer_key(vulns), indent=2) + "\n", encoding="utf-8")
    counts = {}
    for agent, _ in docs.values():
        counts[agent] = counts.get(agent, 0) + 1
    print(json.dumps({"documents": len(docs), "per_agent": counts}, indent=1))


if __name__ == "__main__":
    main()
