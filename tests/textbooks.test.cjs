const assert = require("node:assert/strict");
const { mkdtemp, readFile } = require("node:fs/promises");
const { tmpdir } = require("node:os");
const path = require("node:path");
const { pathToFileURL } = require("node:url");
const { test } = require("node:test");
const ts = require("typescript");
const { createElement } = require("react");
const { renderToStaticMarkup } = require("react-dom/server");

test("textbook jobs, review and publication preserve curriculum scope", async () => {
  process.env.KB_DATA_DIR = await mkdtemp(path.join(tmpdir(), "learnly-textbooks-"));
  const { teacherDatabase } = await import("../lib/teacher-db.ts");
  const store = await import("../lib/textbook-store.ts");
  const scope = { board: "CBSE", grade: "Class 6", subject: "Mathematics" };
  const { lastInsertRowid } = teacherDatabase().prepare("INSERT INTO teachers (username, password_hash) VALUES ('test', 'test')")
    .run();
  const file = new File(["fixture"], "chapter.pdf");
  const id = await store.enqueueTextbook(file, scope, Number(lastInsertRowid), ".pdf");
  assert.equal(store.listTextbooks()[0].status, "queued");
  const job = store.claimTextbook(0);
  assert.equal(job.textbook_id, id);
  assert.equal(await readFile(store.sourcePath(job), "utf8"), "fixture");
  store.reportTextbookProgress(job, "Processing pages 1–8 of 331.");
  assert.equal(store.listTextbooks()[0].message, "Processing pages 1–8 of 331.");
  assert.equal(store.claimTextbook(0), undefined);
  assert.equal(store.publishTextbook(id), false);

  const reclaimed = store.claimTextbook(Date.now() + 1);
  store.reportTextbookProgress(job, "Stale progress");
  assert.equal(store.listTextbooks()[0].message, null);
  const content = [{
    page: 4, heading: "Geometry", kind: "text", text: "Triangles have three sides. ತ್ರಿಭುಜಗಳು",
    figures: [new Uint8Array([1, 2, 3])],
  }];
  assert.equal(store.finishTextbook(job, content, null), false);
  assert.equal(store.finishTextbook(reclaimed, content, null), true);
  assert.equal(store.searchTextbooks(scope, "triangles").status, "no_textbook");
  const preview = store.textbookPreview(id, 0);
  assert.equal(preview.passages[0].page, 4);
  assert.deepEqual([...store.textbookFigure(Number(preview.passages[0].figure_ids))], [1, 2, 3]);
  assert.equal(store.publishTextbook(id), true);
  const search = store.searchTextbooks(scope, "ತ್ರಿಭುಜಗಳು");
  assert.equal(search.passages.length, 1);
  assert.equal(search.passages[0].figure_ids, preview.passages[0].figure_ids);
  assert.equal(store.searchTextbooks(scope, "planets").status, "no_match");
  assert.equal(store.searchTextbooks({ ...scope, grade: "Class 7" }, "triangles").status, "no_textbook");
  assert.equal(store.searchTextbooks({ ...scope, board: "ICSE" }, "triangles").status, "no_textbook");
  assert.equal(store.searchTextbooks({ ...scope, subject: "Science" }, "triangles").status, "no_textbook");
});

test("textbook results render MinerU geometry notation and its diagram", async () => {
  const source = await readFile(path.join(__dirname, "../app/components/textbook-passage.tsx"), "utf8");
  const { outputText } = ts.transpileModule(source, {
    compilerOptions: { target: ts.ScriptTarget.ES2017, module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX, esModuleInterop: true },
  });
  const compiled = { exports: {} };
  new Function("require", "module", "exports", outputText)(require, compiled, compiled.exports);
  const { TextbookPassageContent } = compiled.exports;
  const render = (text, kind = "text") => renderToStaticMarkup(createElement(TextbookPassageContent, {
    passage: { id: 1, text, kind, page: 208, heading: "Alternate angles", figure_ids: "329,330" },
  }));
  const html = render(String.raw`**Example 2:** In Fig. 5.27, $\angle a$ is $1 2 0 ^ { \circ }$ and $\angle f$ is $7 0 ^ { \circ }$.`);
  assert.match(html, /<strong>Example 2:<\/strong>/);
  assert.match(html, /<mn>120<\/mn>/);
  assert.match(html, /<mn>70<\/mn>/);
  assert.match(html, /figure=329/);
  assert.match(html, /figure=330/);
  assert.match(render(String.raw`\angle f = \angle d`, "equation"), /class="katex-display"/);
  assert.match(render(String.raw`$\notarealcommand$`), /notarealcommand/);
  assert.doesNotMatch(render('<img src="untrusted">'), /<img src="untrusted"/);
});

test("hosted textbook extraction commits before source cleanup and stays private until publication", async t => {
  const directory = await mkdtemp(path.join(tmpdir(), "learnly-hosted-textbooks-"));
  const oldUrl = process.env.TURSO_DATABASE_URL;
  const oldToken = process.env.TURSO_AUTH_TOKEN;
  process.env.TURSO_DATABASE_URL = pathToFileURL(path.join(directory, "learnly.sqlite")).href;
  process.env.TURSO_AUTH_TOKEN = "test-token";
  t.after(() => {
    if (oldUrl === undefined) delete process.env.TURSO_DATABASE_URL;
    else process.env.TURSO_DATABASE_URL = oldUrl;
    if (oldToken === undefined) delete process.env.TURSO_AUTH_TOKEN;
    else process.env.TURSO_AUTH_TOKEN = oldToken;
  });
  const { Sandbox } = await import("@vercel/sandbox");
  const { cloudDatabase } = await import("../lib/cloud-db.ts");
  const jobs = await import("../lib/textbook-cloud-jobs.ts");
  const ranges = await import("../lib/textbook-ranges.ts");
  const library = await import("../lib/textbook-library.ts");
  const db = await cloudDatabase();
  const teacher = await db.execute("INSERT INTO teachers (username, password_hash) VALUES ('hosted-test', 'test')");
  const scope = { board: "CBSE", grade: "Class 7", subject: "Mathematics" };
  const source = "textbook-originals/1/test.pdf";
  const selection = { ...scope, filename: "Geometry.pdf", size: 20 };
  const id = await jobs.enqueueCloudTextbook(selection, Number(teacher.lastInsertRowid), source, ".pdf");
  assert.equal(await jobs.enqueueCloudTextbook(selection, Number(teacher.lastInsertRowid), source, ".pdf"), id);
  const deleted = [];
  const remove = async key => { deleted.push(key); };
  await jobs.deleteCompletedSources(remove);
  assert.deepEqual(deleted, []);

  await db.execute({
    sql: "UPDATE textbook_parse_ranges SET status = 'processing', sandbox_id = 'sandbox', command_id = 'parser', attempt = 1 WHERE textbook_id = ?",
    args: [id],
  });
  const manifest = Buffer.from(JSON.stringify({
    passages: [{ page: 4, heading: "Geometry", kind: "text", text: "Triangles have three sides.", figures: ["figure-1.webp"] }],
    message: null,
  }));
  t.mock.method(Sandbox, "get", async () => ({
    getCommand: async () => ({ exitCode: null, wait: async () => ({ exitCode: 0 }) }),
    readFileToBuffer: async ({ path }) => path.endsWith("learnly-plan.json") ? Buffer.from('{"total_pages":4}')
      : path.endsWith(".json") ? manifest : Buffer.from([1, 2, 3]),
    stop: async () => {},
  }));
  assert.notEqual(await jobs.nextCloudTextbookCheck(id), null);
  assert.deepEqual(await jobs.dueCloudTextbooks(), [id]);
  await jobs.processCloudTextbook(id);
  assert.equal(await jobs.nextCloudTextbookCheck(id), null);
  const preview = await library.textbookPreview(id, 0);
  assert.equal(preview.book.status, "review");
  assert.equal(preview.passages[0].page, 4);
  assert.deepEqual([...await library.textbookFigure(Number(preview.passages[0].figure_ids))], [1, 2, 3]);
  assert.equal((await library.searchTextbooks(scope, "triangles")).status, "no_textbook");
  await assert.rejects(jobs.deleteCompletedSources(async () => { throw new Error("Blob temporarily unavailable"); }));
  await jobs.deleteCompletedSources(remove);
  await jobs.deleteCompletedSources(remove);
  assert.deepEqual(deleted, [source]);
  assert.equal(await library.publishTextbook(id), true);
  assert.equal((await library.searchTextbooks(scope, "triangles")).passages[0].title, "Geometry");
  assert.equal((await library.searchTextbooks({ ...scope, board: "ICSE" }, "triangles")).status, "no_textbook");

  const largeScope = { ...scope, grade: "Class 8" };
  const largeId = await jobs.enqueueCloudTextbook({ ...largeScope, filename: "Large.pdf", size: 70_000_000 },
    Number(teacher.lastInsertRowid), "large.pdf", ".pdf");
  const otherId = await jobs.enqueueCloudTextbook(selection, Number(teacher.lastInsertRowid), "other.pdf", ".pdf");
  const [first] = await ranges.claimRanges(largeId);
  assert.equal(first.first_page, 1);
  const pageCount = first.last_page * 2 + 2;
  await ranges.savePagePlan(first, pageCount);
  const [second] = await ranges.claimRanges(largeId);
  assert.equal(second.first_page, first.last_page + 1);
  assert.deepEqual(await ranges.claimRanges(otherId), [], "The limit applies across textbooks");
  assert.deepEqual(await ranges.claimRanges(largeId), [], "The third range waits for a slot");

  const passage = (page, text) => ({ page, text, heading: "Geometry", kind: "text", figures: [] });
  await ranges.finishRange(second, [passage(second.first_page, "Triangles in the second range.")], null, false);
  await ranges.failRange(first, "A temporary timeout.", true);
  const [last] = await ranges.claimRanges(largeId);
  assert.equal(last.last_page, pageCount);
  await ranges.finishRange(last, [passage(last.first_page, "Triangles in the last range.")], null, false);
  assert.equal((await library.textbookPreview(largeId, 0)).book.status, "processing");
  assert.equal(await library.publishTextbook(largeId), false);
  assert.equal((await library.searchTextbooks(largeScope, "triangles")).status, "no_textbook");
  await jobs.deleteCompletedSources(remove);
  assert.deepEqual(deleted, [source]);

  await db.execute({ sql: "UPDATE textbook_parse_ranges SET next_check = 0 WHERE textbook_id = ? AND first_page = 1", args: [largeId] });
  const [retried] = await ranges.claimRanges(largeId);
  assert.equal(retried.attempt, 2);
  await ranges.finishRange(retried, Array.from({ length: 30 }, () => passage(1, "Triangles in the first range.")), null, false);
  await ranges.finishRange(first, [passage(1, "Stale retry data.")], null, false);
  const firstPage = await library.textbookPreview(largeId, 0);
  assert.equal(firstPage.book.status, "review");
  assert.equal(firstPage.hasMore, true);
  assert.equal(firstPage.passages.length, 30);
  assert.ok(firstPage.passages.every(item => item.page === 1));
  const nextPage = await library.textbookPreview(largeId, firstPage.passages.at(-1).id);
  assert.deepEqual(nextPage.passages.map(item => item.page), [second.first_page, last.first_page]);
  assert.equal(nextPage.hasMore, false);
  assert.equal(await library.publishTextbook(largeId), true);
  assert.equal((await library.searchTextbooks(largeScope, "triangles")).status, "match");
  await jobs.deleteCompletedSources(remove);
  assert.deepEqual(deleted, [source, "large.pdf"]);
});
