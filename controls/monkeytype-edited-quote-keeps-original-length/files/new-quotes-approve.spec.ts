// AppMap probe: a moderator approves a queued quote while editing its text.
// Runs against the integration project's real MongoDB and a real git clone at
// ../monkeytype-new-quotes (upstream + origin point to a local bare repo).
import { describe, it, expect, beforeEach } from "vitest";
import { ObjectId } from "mongodb";
import { readFileSync } from "fs";
import path from "path";
import { simpleGit } from "simple-git";
import * as NewQuotesDal from "../../../src/dal/new-quotes";

const REPO = path.join(__dirname, "../../../../../monkeytype-new-quotes");
const QUOTES = path.join(REPO, "frontend/static/quotes/english.json");

type QuoteFile = {
  groups: [number, number][];
  quotes: { text: string; length: number; id: number }[];
};

function readQuotes(): QuoteFile {
  return JSON.parse(readFileSync(QUOTES, "utf8")) as QuoteFile;
}

function groupFor(file: QuoteFile, length: number): number {
  return file.groups.findIndex(([lo, hi]) => length >= lo && length <= hi);
}

const ORIGINAL =
  "Simplicity is prerequisite for reliability, said Dijkstra.";
const EDITED =
  "Simplicity is prerequisite for reliability, Edsger Dijkstra wrote in 1975, and every layer of accidental complexity a system takes on is a liability that its maintainers pay for long after the person who added it has moved on.";

describe("moderator approves a new quote", () => {
  beforeEach(async () => {
    const git = simpleGit(REPO);
    await git.fetch(["upstream", "--tags", "--force"]);
    await git.reset(["--hard", "seed"]);
    await git.push(["--force", "origin", "master:master"]);
    await NewQuotesDal.getNewQuoteCollection().deleteMany({});
  });

  it("approve without edits keeps the submitted text and its length", async () => {
    const _id = new ObjectId();
    await NewQuotesDal.getNewQuoteCollection().insertOne({
      _id,
      text: ORIGINAL,
      source: "Probe",
      language: "english",
      submittedBy: "uid-1",
      timestamp: Date.now(),
      approved: false,
    });

    const result = await NewQuotesDal.approve(
      _id.toHexString(),
      undefined,
      undefined,
      "moderator",
    );

    expect(result.quote.text).toBe(ORIGINAL);
    expect(result.quote.length).toBe(ORIGINAL.length);
    const file = readQuotes();
    const stored = file.quotes.find((q) => q.id === result.quote.id);
    expect(stored?.length).toBe(stored?.text.length);
    expect(
      await NewQuotesDal.getNewQuoteCollection().findOne({ _id }),
    ).toBeNull();
  });

  it("approve with an edited text stores the edited text's length", async () => {
    const _id = new ObjectId();
    await NewQuotesDal.getNewQuoteCollection().insertOne({
      _id,
      text: ORIGINAL,
      source: "Probe",
      language: "english",
      submittedBy: "uid-1",
      timestamp: Date.now(),
      approved: false,
    });

    const result = await NewQuotesDal.approve(
      _id.toHexString(),
      EDITED,
      "Edsger W. Dijkstra",
      "moderator",
    );

    expect(result.quote.text).toBe(EDITED);
    const file = readQuotes();
    const stored = file.quotes.find((q) => q.id === result.quote.id);
    expect(stored?.text).toBe(EDITED);
    // the persisted length must describe the persisted text ...
    expect(stored?.length).toBe(EDITED.length);
    // ... and place the quote in the length group its text belongs to
    expect(groupFor(file, stored?.length ?? -1)).toBe(
      groupFor(file, EDITED.length),
    );
    expect(
      await NewQuotesDal.getNewQuoteCollection().findOne({ _id }),
    ).toBeNull();
  });
});
