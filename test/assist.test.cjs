// SPDX-License-Identifier: MPL-2.0
const assert = require("node:assert/strict");
const { createServer } = require("node:http");
const test = require("node:test");
const { LlamaClient, readWeekNotes } = require("../src/assist");

test("Assist uses creation time and reads only written Markdown from the selected week", async () => {
  const first = new Date("2026-12-07T00:00:00+01:00").getTime();
  const after = new Date("2026-12-14T00:00:00+01:00").getTime();
  const files = [
    { path: "Old note.md", stat: { ctime: first - 1, mtime: first + 100 } },
    { path: "EventZoid Scratch/Plan.md", stat: { ctime: first } },
    { path: "EventZoid Notes/Event note.md", stat: { ctime: first + 20 } },
    { path: "EventZoid Days/2026-12-08.md", stat: { ctime: first + 25 } },
    { path: "EventZoid Days/2026-12-09.md", stat: { ctime: first + 30 } },
    { path: "Next week.md", stat: { ctime: after } },
  ];
  const byPath = {
    "EventZoid Scratch/Plan.md": "---\neventzoid-type: Scratch\n---\n\nRead a chapter.",
    "EventZoid Notes/Event note.md": "Checked in on the project.",
    "EventZoid Days/2026-12-08.md": "![[EventZoid Days/Day items.base]]\n",
    "EventZoid Days/2026-12-09.md": "![[EventZoid Days/Day items.base]]\n\nCall the studio.",
  };
  const vault = {
    getMarkdownFiles: () => files,
    async cachedRead(file) {
      assert.ok(Object.hasOwn(byPath, file.path));
      return byPath[file.path];
    },
  };
  const notes = await readWeekNotes(vault, first, after, new AbortController().signal);
  assert.deepEqual(notes.map(({ body }) => body), ["Read a chapter.", "Checked in on the project.", "Call the studio."]);
});

test("Assist removes the managed Base embed and preserves a fenced example containing the same link", async () => {
  const link = "![[EventZoid Days/Day items.base]]";
  const excerpt = "Example syntax\n\n~~~md\n" + link + "\n~~~";
  const file = { path: "EventZoid Days/2026-12-09.md", stat: { ctime: 1 } };
  const vault = { getMarkdownFiles: () => [file], cachedRead: async () => excerpt + "\n\n" + link + "\n" };
  const [note] = await readWeekNotes(vault, 0, 2, AbortSignal.timeout(1000));
  assert.equal(note.body, excerpt);
});

test("Assist lists local models, reads their chat reply and covers every batch", async (t) => {
  const bodies = [];
  const server = createServer(async (req, res) => {
    res.setHeader("Content-Type", "application/json");
    if (req.url === "/v1/models") {
      res.end(JSON.stringify({ data: [{ id: "local/Beta" }, { id: "local/Alpha" }, { id: "local/Beta" }] }));
      return;
    }
    let text = "";
    for await (const part of req) text += part;
    const body = JSON.parse(text);
    bodies.push({ url: req.url, body });
    res.end(JSON.stringify({ choices: [{ message: { content: "Sample reply " + bodies.length } }] }));
  });
  t.after(() => server.close());
  await new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", resolve);
  });
  const llama = new LlamaClient(server.address().port);
  const { signal } = new AbortController();
  assert.deepEqual(await llama.listModels(signal), ["local/Alpha", "local/Beta"]);
  await assert.rejects(llama.summarizeWeek("missing", [], "test week", signal, () => {}), /no longer available/);
  assert.equal(bodies.length, 0);
  const notes = [{ path: "Long note.md", body: "A🌻".repeat(2000) + "the last detail" }];
  const progress = [];
  const reply = await llama.summarizeWeek("local/Beta", notes, "test week", signal, (state) => progress.push(state),
    { temperature: 0.35, maxReplyTokens: 650, reasoning: true });
  const batches = bodies.filter(({ body }) => body.messages[1].content.startsWith("Summarize this batch"));
  assert.equal(batches.length, 4);
  assert.ok(batches.every(({ url, body }) => url === "/v1/chat/completions" && body.model === "local/Beta"));
  const reassembled = batches.map(({ body }) => body.messages[1].content.split("\n\n")[1]).join("");
  assert.equal(reassembled, "Note: Long note.md\n" + notes[0].body);
  assert.equal(progress.at(-1), "Combining the summaries…");
  assert.equal(reply, "Sample reply " + bodies.length);
  assert.ok(bodies.every(({ body }) => body.temperature === 0.35 && body.chat_template_kwargs.enable_thinking));
  assert.equal(batches[0].body.max_tokens, 180);
  assert.equal(bodies.at(-1).body.max_tokens, 650);
});
