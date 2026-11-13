# Microsoft Security connection: setup

The **Microsoft Security** integration (`ms_security.py`) lets assigned agents read Defender XDR incidents, alerts and
Advanced Hunting, Entra sign-in and audit logs, and Defender devices, plus Microsoft Sentinel if you add it. It also
lets them request responses: update incidents and alerts, block or unblock an account, isolate or release a device,
and run an antivirus scan.

It signs in **as an application**, not as a person, so it needs its own app registration. Don't reuse the multitenant
one made for Composio's Microsoft 365 app.

## What you need

- A Global Administrator, or a Privileged Role Administrator, to grant admin consent.
- Licences: Defender incidents, alerts, hunting and device actions need **Microsoft 365 Business Premium** (Defender for
  Business) or **Defender for Endpoint P2 / Microsoft 365 E5**. Sign-in logs need **Entra ID P1** (included in Business
  Premium). Sentinel is a separate Azure service.

## 1. Register the app

1. Go to [entra.microsoft.com](https://entra.microsoft.com), then **Entra ID → App registrations → New registration**.
2. Fill it in:
   - **Name:** `Scylax Security Connector`.
   - **Supported account types:** *Accounts in this organizational directory only* (single tenant).
   - **Redirect URI:** leave it empty.
3. Click **Register**. On **Overview**, copy the **Directory (tenant) ID** and the **Application (client) ID**.

## 2. Add permissions (Application permissions, not Delegated)

Go to **API permissions → Add a permission**.

**Microsoft Graph → Application permissions**

| Purpose | Permission |
|---|---|
| Incidents and alerts (read) | `SecurityIncident.Read.All`, `SecurityAlert.Read.All` |
| Advanced Hunting | `ThreatHunting.Read.All` |
| Sign-in and audit logs | `AuditLog.Read.All` |
| Look up users and check admin roles before blocking | `User.Read.All`, `GroupMember.Read.All` |
| Update incidents and alerts | `SecurityIncident.ReadWrite.All`, `SecurityAlert.ReadWrite.All` |
| Block and unblock accounts, end sessions | `User.EnableDisableAccount.All`, `User.RevokeSessions.All` |

**APIs my organization uses → search `WindowsDefenderATP` → Application permissions**

| Purpose | Permission |
|---|---|
| Devices and response history | `Machine.Read.All` |
| Isolate and release devices | `Machine.Isolate` |
| Antivirus scans | `Machine.Scan` |

`WindowsDefenderATP` only appears once Defender for Endpoint or Defender for Business is set up in the tenant.

Then click **Grant admin consent for <organization>**. Every row should show a green tick.

To start read-only, leave out the ReadWrite, EnableDisable, RevokeSessions, Isolate and Scan permissions and add them
later.

## 3. Create the secret and store it in the Keychain

1. Go to **Certificates & secrets → Client secrets → New client secret**, pick an expiry and click **Add**. Copy the
   **Value**, not the Secret ID.
2. In Terminal, run the command below with your client ID. It asks for the value without showing it or saving it in
   history:

   ```bash
   security add-generic-password -U -s scylax-microsoft-security -a <application-client-id> -w
   ```

Never paste the secret into a chat or a file. When the app runs in Azure, the secret goes in Key Vault instead
(`SCYLAX_SECRETS=azure-keyvault`; the panel shows the command). Better still, choose **Azure managed identity** and grant
the same application permissions to the app's managed identity, so no secret is needed.

## 4. Connect it in Scylax

Go to **Settings → Integrations → Microsoft Security** and fill in:

- **Tenant ID** and **Client ID** from step 1.
- **Sign in with:** *App registration (client secret)*.
- **Protected accounts:** emergency-access (break-glass) and any other accounts agents must never block, one per line.
  Accounts with an Entra admin role are refused automatically.
- **Permissions:** *Approval for changes*.
- **Agent access:** for example Gate (identity), Relay (incident response) and Watch (detection).

Then click **Save connection**, and use **Explore → Active incidents** to check it works.

## 5. Optional: Microsoft Sentinel

1. Fill in **Microsoft Sentinel (optional)**: subscription ID, resource group, workspace name and workspace ID (shown
   on the Log Analytics workspace's Overview page).
2. In the Azure portal, on that workspace, open **Access control (IAM)** and give the `Scylax Security Connector` app the
   **Microsoft Sentinel Reader** and **Log Analytics Reader** roles.

Sentinel is read-only in this version: incidents and KQL log queries.

## How changes are controlled

- Reads run straight away. Their results are labelled as untrusted for the agent, because alert text and email
  subjects can come from attackers.
- Changes follow the connection's permission: approval (the Home dashboard popup) or full access.
- **Isolating a device always needs your approval**, even with full access.
- Blocking an account disables sign-in and ends its open sessions. It is refused for admin-role holders, protected
  accounts, or when the roles can't be checked.
- When Microsoft refuses a request, the request is marked failed. When no answer comes back, it is marked uncertain and
  never retried automatically.
