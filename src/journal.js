const DAY_FOLDER = "EventZoid Days";
const DAY_BASE = DAY_FOLDER + "/Day items.base";
const BASE_EMBED = `![[${DAY_BASE}]]`;

function journalProjection(raw) {
  const lines = raw.replace(/\r\n/g, "\n").split("\n");
  let fence = "";
  let embed = -1;
  for (const [index, line] of lines.entries()) {
    const marker = /^ {0,3}(`{3,}|~{3,})(.*)$/.exec(line);
    if (marker) {
      if (!fence) fence = marker[1];
      else if (marker[1][0] === fence[0] && marker[1].length >= fence.length && !marker[2].trim()) fence = "";
    } else if (!fence && line.trimEnd() === BASE_EMBED) {
      embed = index;
    }
  }
  if (embed >= 0) lines.splice(embed, 1);
  return { raw, body: lines.join("\n"), hasEmbed: embed >= 0 };
}

function restoreJournal(body, projection) {
  if (!projection) return body;
  if (body === projection.body) return projection.raw;
  if (!projection.hasEmbed) return body;
  // The actual note retains the Bases embed for readers outside the Day view.
  const spacing = body.endsWith("\n\n") ? "" : body.endsWith("\n") ? "\n" : "\n\n";
  return body + spacing + BASE_EMBED + "\n";
}

module.exports = { DAY_FOLDER, DAY_BASE, BASE_EMBED, journalProjection, restoreJournal };
