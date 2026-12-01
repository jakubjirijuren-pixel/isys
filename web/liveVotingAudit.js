const actionLabels = {
  create: "Založení schůze",
  attendance: "Změna účasti",
  add_motion: "Přidání bodu programu",
  open_motion: "Zahájení hlasování",
  close_motion: "Ukončení hlasování",
  close_meeting: "Uzavření schůze",
  issue_token: "Vydání mobilního přístupu",
  board_link_issued: "Vytvoření odkazu na tabuli",
  board_disabled: "Vypnutí informační tabule",
  mobile_vote: "Mobilní hlas",
  operator_vote: "Ruční zápis hlasu",
  paper_vote: "Načtení hlasovacího lístku",
  paper_code_updated: "Změna kódu lístku",
};

const dateFormat = new Intl.DateTimeFormat("cs-CZ", {
  dateStyle: "medium", timeStyle: "medium", timeZone: "Europe/Prague",
});

export function formatVotingAudit(entry, voters, motions, actors) {
  const details = entry.details ?? {};
  const voter = voters.get(entry.voter_id);
  const motion = motions.get(details.motion);
  const description = [];

  if (typeof details.present === "boolean") {
    description.push(details.present ? "Přítomen" : "Nepřítomen");
    description.push(details.proxy ? "Zástupce: " + details.proxy : "Bez zástupce");
  }
  if (typeof details.voters === "number") description.push("Počet hlasujících: " + details.voters);
  if (motion) description.push("Bod: " + motion.title);
  if (details.choice) description.push("Hlas: " + details.choice);
  if (typeof details.accepted === "boolean") {
    description.push(details.accepted ? "Hlas přijat" : "Hlas nepřijat");
  }

  return {
    time: dateFormat.format(new Date(entry.at)),
    action: Object.hasOwn(actionLabels, entry.action) ? actionLabels[entry.action] : "Jiná akce",
    actor: entry.actor_id ? actors.get(entry.actor_id) || "Neznámý uživatel" :
      entry.action === "mobile_vote" ? "Mobilní hlasování" : "—",
    voter: voter ? [voter.unit && "Jednotka " + voter.unit, voter.owner_name].filter(Boolean).join(" · ") : "",
    description,
  };
}
