// SPDX-License-Identifier: MPL-2.0
const DAY_FOLDER = "EventZoid Days";
const LEGACY_BASE_EMBED = `![[${DAY_FOLDER}/Day items.base]]`;

function stripDayBaseEmbed(raw) {
  if (!raw.includes(LEGACY_BASE_EMBED)) return raw;
  let fence = "";
  return raw.split("\n").filter((line) => {
    const text = line.trimEnd();
    const marker = /^ {0,3}(`{3,}|~{3,})(.*)$/.exec(text);
    if (marker) {
      if (!fence) fence = marker[1];
      else if (marker[1][0] === fence[0] && marker[1].length >= fence.length && !marker[2].trim()) fence = "";
      return true;
    }
    return Boolean(fence) || text !== LEGACY_BASE_EMBED;
  }).join("\n");
}

module.exports = { DAY_FOLDER, stripDayBaseEmbed };
