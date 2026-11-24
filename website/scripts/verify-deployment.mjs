const {CLOUDFLARE_ACCOUNT_ID: account, CLOUDFLARE_API_TOKEN: token, GITHUB_SHA: sha} = process.env;
if (!account || !token || !sha) throw new Error('Deployment verification configuration is missing.');
const response = await fetch(`https://api.cloudflare.com/client/v4/accounts/${account}/pages/projects/scylax-team`, {
  headers: {Authorization: `Bearer ${token}`},
});
const result = await response.json();
if (!response.ok || !result.success) throw new Error(`Cannot read Pages deployment metadata (HTTP ${response.status}).`);
const project = result.result;
const deployment = project.canonical_deployment;
if (deployment?.latest_stage?.status !== 'success' || deployment.deployment_trigger?.metadata?.commit_hash !== sha) {
  throw new Error('The successful production deployment does not match this commit.');
}
if (!project.domains.includes('team.scylax.ai')) throw new Error('team.scylax.ai is not bound to this project.');
console.log(`Verified production deployment ${deployment.id} for commit ${sha} at https://team.scylax.ai/.`);
