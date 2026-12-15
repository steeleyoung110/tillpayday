import { describe, expect, it } from "vitest";
import { parsePollDraft, pollView, type Poll, type PollResult } from "./polls";

const poll = (over: Partial<Poll> = {}): Poll => ({
  id: "p1",
  message_id: "m1",
  org: "innovation-hub",
  question: "Paint the hall?",
  options: ["Blue", "Green", "Leave it"],
  anonymous: false,
  created_by: "u1",
  created_at: "2026-12-15T10:00:00Z",
  closed_at: null,
  changed_at: "2026-12-15T10:00:00Z",
  ...over,
});

describe("parsePollDraft", () => {
  it("trims, drops blank choices and keeps order", () => {
    const r = parsePollDraft({ question: "  Paint   the hall? ", options: [" Blue ", "", "Green", "  "], anonymous: true });
    expect(r).toEqual({ ok: true, value: { question: "Paint the hall?", options: ["Blue", "Green"], anonymous: true } });
  });

  it("needs a question, 2 to 10 choices, and a named/anonymous choice", () => {
    expect(parsePollDraft({ question: " ", options: ["a", "b"], anonymous: false })).toMatchObject({ ok: false, error: "Write a question first." });
    expect(parsePollDraft({ question: "q", options: ["a"], anonymous: false })).toMatchObject({ ok: false });
    expect(parsePollDraft({ question: "q", options: Array.from({ length: 11 }, (_, i) => `o${i}`), anonymous: false })).toMatchObject({ ok: false });
    expect(parsePollDraft({ question: "q", options: ["a", "b"] })).toMatchObject({ ok: false, error: "Choose whether votes show names or stay anonymous." });
    expect(parsePollDraft({ question: "q", options: "a,b", anonymous: false })).toMatchObject({ ok: false });
  });

  it("refuses duplicate choices regardless of case, and over-long text", () => {
    expect(parsePollDraft({ question: "q", options: ["Yes", "yes"], anonymous: false })).toMatchObject({ ok: false, error: '"yes" is listed twice.' });
    expect(parsePollDraft({ question: "x".repeat(301), options: ["a", "b"], anonymous: false })).toMatchObject({ ok: false });
    expect(parsePollDraft({ question: "q", options: ["a", "b".repeat(101)], anonymous: false })).toMatchObject({ ok: false });
  });
});

describe("pollView", () => {
  it("named poll: counts, percentages, names per choice and my vote", () => {
    const r: PollResult = {
      poll_id: "p1",
      counts: [2, 1, 0],
      voters: [
        { name: "Ana", choice: 0 },
        { name: "Ben", choice: 1 },
        { name: "Cy", choice: 0 },
      ],
      total: 3,
      my_choice: 1,
      i_voted: true,
    };
    const v = pollView(poll(), r);
    expect(v.totalLabel).toBe("3 votes");
    expect(v.rows.map((x) => [x.votes, x.pct, x.voters, x.mine, x.leading])).toEqual([
      [2, 67, ["Ana", "Cy"], false, true],
      [1, 33, ["Ben"], true, false],
      [0, 0, [], false, false],
    ]);
    expect(v.iVoted).toBe(true);
  });

  it("anonymous poll never shows names or a choice, even if the data had them", () => {
    const leaky: PollResult = { poll_id: "p1", counts: [1, 1, 0], voters: [{ name: "Ana", choice: 0 }], total: 2, my_choice: 0, i_voted: true };
    const v = pollView(poll({ anonymous: true }), leaky);
    expect(v.rows.every((x) => x.voters.length === 0 && !x.mine)).toBe(true);
    expect(v.myChoice).toBeNull();
    expect(v.iVoted).toBe(true);
    expect(v.anonymous).toBe(true);
  });

  it("no result yet / no votes / closed", () => {
    const v = pollView(poll({ closed_at: "2026-12-15T11:00:00Z" }), null);
    expect(v.totalLabel).toBe("No votes yet");
    expect(v.rows.every((x) => x.pct === 0 && !x.leading)).toBe(true);
    expect(v.closed).toBe(true);
    expect(pollView(poll(), { poll_id: "p1", counts: [1, 0, 0], voters: [], total: 1, my_choice: null, i_voted: false }).totalLabel).toBe("1 vote");
  });
});
