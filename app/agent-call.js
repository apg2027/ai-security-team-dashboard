/* Spots the owner calling an agent by name at the start of what they said or typed.

   Most of the crew's names are everyday words (Watch, Trace, Patch, Signal), so a name inside a
   sentence never counts: "watch the logs" stays with whoever is listening. It takes "Hey Gate",
   "Talk to Signal", "Switch to Scout", or the name on its own or followed by punctuation. Scylax's
   name is not an everyday word, so it also works with a request straight after it when listening.

   Returns { key, rest } where rest is whatever followed the name, or null when nobody new was
   called. Calling the agent already listening is null too, so their name stays in the message. */
(function (root) {
  // How speech recognition tends to write a name it has never seen.
  const SCYLAX_HEARD_AS = ["skylax", "sky lax", "sky lacks", "silex", "scylla", "sylax", "cylax", "psylax",
    "skylar", "skyler", "skylark", "sky lark", "silas", "scalax", "skylex", "sky lex", "skylux", "sky lux",
    "cyclax", "sy lax", "sigh lax", "psy lax", "silax", "si lax", "sill ax", "sill axe", "silacks", "sill acts",
    "celex", "selex", "see lax"];
  // Close enough to the name to carry a request, and too unusual to be something said in passing.
  const SCYLAX_WITH_REQUEST = ["scylax", "silax", "si lax", "silex", "silacks", "skylax", "sky lax", "sky lacks", "sylax", "cylax", "psylax"];
  const AFTER_NAME = "(?=$|[\\s,.!?:;])[\\s,.!?:;-]*(.*)$";

  // wake: the mic is open with nobody being talked to, so the name has to be all that was said, and
  // calling the agent already selected still has to wake them.
  function agentCallIn(text, crew, currentKey, { wake = false } = {}) {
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
    ];
    if (!wake) forms.push(`^(${anyName})(?:$|[,:!?.]+\\s*(.*)$)`);
    else {
      forms.push(`^(${anyName})[\\s,.!?:;-]*()$`);
      const request = SCYLAX_WITH_REQUEST.filter((name) => names.has(name)).join("|").replace(/ /g, "\\s+");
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
