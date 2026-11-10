/* Spots the owner calling an agent by name at the start of what they said or typed.

   Most of the crew's names are everyday words (Watch, Trace, Patch, Signal), so a name inside a
   sentence never counts: "watch the logs" stays with whoever is listening. It takes "Hey Gate",
   "Talk to Signal", "Switch to Scout", or the name on its own or followed by punctuation.

   Returns { key, rest } where rest is whatever followed the name, or null when nobody new was
   called. Calling the agent already listening is null too, so their name stays in the message. */
(function (root) {
  // How speech recognition tends to write a name it has never seen.
  const SCYLAX_HEARD_AS = ["skylax", "sky lax", "sky lacks", "silex", "scylla", "sylax", "cylax", "psylax"];
  const AFTER_NAME = "(?=$|[\\s,.!?:;])[\\s,.!?:;-]*(.*)$";

  function agentCallIn(text, crew, currentKey) {
    const said = String(text || "").trim();
    const names = new Map();
    (crew || []).forEach((agent) => {
      if (agent.name) names.set(String(agent.name).toLowerCase().replace(/\s+/g, " "), agent.key);
      if (agent.key === "default") SCYLAX_HEARD_AS.forEach((heard) => names.set(heard, agent.key));
    });
    if (!said || !names.size) return null;
    const anyName = [...names.keys()].sort((a, b) => b.length - a.length)
      .map((name) => name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&").replace(/ /g, "\\s+")).join("|");
    const forms = [
      `^(?:hey|hi|hello)[\\s,]+(${anyName})${AFTER_NAME}`,
      `^(?:(?:please|can i|could i|let me|i want to|i'd like to|i need to)\\s+)*(?:talk|speak)\\s+(?:to|with)\\s+(${anyName})${AFTER_NAME}`,
      `^(?:please\\s+)?switch\\s+to\\s+(${anyName})[\\s.!?]*()$`,
      `^(${anyName})(?:$|[,:!?.]+\\s*(.*)$)`,
    ];
    for (const form of forms) {
      const match = new RegExp(form, "is").exec(said);
      if (!match) continue;
      const key = names.get(match[1].toLowerCase().replace(/\s+/g, " "));
      if (key === currentKey) return null;
      const rest = (match[2] || "").trim();
      return { key, rest: /[\p{L}\p{N}]/u.test(rest) ? rest : "" };
    }
    return null;
  }

  root.agentCallIn = agentCallIn;
  if (typeof module !== "undefined") module.exports = agentCallIn;
})(typeof window !== "undefined" ? window : globalThis);
