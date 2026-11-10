/* Spots the owner calling an agent by name at the start of what they said or typed.

   Most of the crew's names are everyday words (Watch, Trace, Patch, Signal), so a name inside a
   sentence never counts: "watch the logs" stays with whoever is listening. It takes "Hey Gate",
   "Talk to Signal", "Switch to Scout", or the name on its own or followed by punctuation. Atlas's
   name is not an everyday word, so it also works with a request straight after it when listening.

   Returns { key, rest } where rest is whatever followed the name, or null when nobody new was
   called. Calling the agent already listening is null too, so their name stays in the message. */
(function (root) {
  // How speech recognition sometimes writes the name.
  const ATLAS_HEARD_AS = ["atlus", "atlass", "at las", "at lass"];
  // Close enough to the name to carry a request, and too unusual to be something said in passing.
  const ATLAS_WITH_REQUEST = ["atlas", "atlus", "atlass"];
  const AFTER_NAME = "(?=$|[\\s,.!?:;])[\\s,.!?:;-]*(.*)$";

  // wake: the mic is open with nobody being talked to, so the name has to be all that was said, and
  // calling the agent already selected still has to wake them.
  function agentCallIn(text, crew, currentKey, { wake = false } = {}) {
    const said = String(text || "").trim();
    const names = new Map();
    (crew || []).forEach((agent) => {
      if (agent.name) names.set(String(agent.name).toLowerCase().replace(/\s+/g, " "), agent.key);
      if (agent.key === "default") ATLAS_HEARD_AS.forEach((heard) => names.set(heard, agent.key));
    });
    if (!said || !names.size) return null;
    const anyName = [...names.keys()].sort((a, b) => b.length - a.length)
      .map((name) => name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&").replace(/ /g, "\\s+")).join("|");
    const forms = [
      `^(?:hey|hi|hello)[\\s,]+(${anyName})${AFTER_NAME}`,
      `^(?:(?:please|can i|could i|let me|i want to|i'd like to|i need to)\\s+)*(?:talk|speak)\\s+(?:to|with)\\s+(${anyName})${AFTER_NAME}`,
      `^(?:please\\s+)?switch\\s+to\\s+(${anyName})[\\s.!?]*()$`,
    ];
    if (!wake) forms.push(`^(${anyName})(?:$|[,:!?.]+\\s*(.*)$)`);
    else {
      forms.push(`^(${anyName})[\\s,.!?:;-]*()$`);
      const request = ATLAS_WITH_REQUEST.filter((name) => names.has(name)).join("|").replace(/ /g, "\\s+");
      if (request) forms.push(`^(${request})[\\s,.!?:;-]+(.+)$`);
    }
    for (const form of forms) {
      const match = new RegExp(form, "is").exec(said);
      if (!match) continue;
      const key = names.get(match[1].toLowerCase().replace(/\s+/g, " "));
      if (key === currentKey && !wake) return null;
      const rest = (match[2] || "").trim();
      return { key, rest: /[\p{L}\p{N}]/u.test(rest) ? rest : "" };
    }
    return null;
  }

  root.agentCallIn = agentCallIn;
  if (typeof module !== "undefined") module.exports = agentCallIn;
})(typeof window !== "undefined" ? window : globalThis);
