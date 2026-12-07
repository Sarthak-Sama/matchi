import { describe, expect, it } from "vitest";

import {
  buildJudgeMessages,
  compactToolResults,
  detectionByDefect,
  judgeReply,
  parseJudgeResponse,
  withJudgeParams,
  type JudgeModel,
} from "./judge.js";

const scripted = (...answers: string[]): JudgeModel => {
  let i = 0;
  return { complete: async () => ({ text: answers[i++] ?? "" }) };
};
const INPUT = { userMessage: "hi", toolResults: [], reply: "ok" };

describe("judge response parsing", () => {
  it("reads scores from plain, fenced and prefaced answers and rejects missing or off-scale ones", async () => {
    const plain = '{"faithful":5,"answers":4,"one_question":5,"no_jargon":3}';
    expect(parseJudgeResponse(plain)).toEqual({
      faithful: 5,
      answers: 4,
      one_question: 5,
      no_jargon: 3,
    });
    expect(parseJudgeResponse("Here you go:\n```json\n" + plain + "\n```")).toMatchObject({
      faithful: 5,
    });
    expect(parseJudgeResponse('{"faithful":5,"answers":4,"one_question":5}')).toBeNull();
    expect(
      parseJudgeResponse('{"faithful":6,"answers":4,"one_question":5,"no_jargon":3}'),
    ).toBeNull();
    expect(
      parseJudgeResponse('{"faithful":4.5,"answers":4,"one_question":5,"no_jargon":3}'),
    ).toBeNull();
    expect(parseJudgeResponse("not json")).toBeNull();
    expect(await judgeReply(scripted(plain), INPUT)).toMatchObject({ no_jargon: 3 });
    expect(await judgeReply(scripted("sorry"), INPUT)).toBeNull();
  });
});

describe("judge input", () => {
  it("drops ids, labels and breakdowns so the shortlist figures fit, and raises max_tokens on the request", async () => {
    const shortlist = {
      names: { untrusted_text: { name_en: "Umezato" } },
      area_id: "x:1",
      rent_yen: 104000,
      rent_label: "modelled",
      commute_minutes: 25,
      breakdown: { rent: -104000 },
      vs_median: { rent: 1 },
    };
    const compact = compactToolResults([{ shortlist: [shortlist] }]);
    expect(compact).toEqual([
      {
        shortlist: [
          {
            names: { untrusted_text: { name_en: "Umezato" } },
            rent_yen: 104000,
            commute_minutes: 25,
          },
        ],
      },
    ]);
    const padded = Array.from({ length: 12 }, () => ({
      ...shortlist,
      breakdown: { text: "x".repeat(2_000) },
    }));
    const sent = buildJudgeMessages({
      userMessage: "hi",
      toolResults: [{ shortlist: padded }],
      reply: "ok",
    })[1]!.content;
    expect(sent).toContain("104000");
    expect(sent).not.toContain("xxxx");

    let body = "";
    const fake = (async (_url: string, init: { body: string }) => (
      (body = init.body),
      new Response("ok")
    )) as unknown as typeof fetch;
    await withJudgeParams(8_000, fake)("http://x", {
      method: "POST",
      body: JSON.stringify({ max_tokens: 1_500, model: "m" }),
    });
    expect(JSON.parse(body)).toMatchObject({ max_tokens: 8_000, temperature: 0, model: "m" });
  });
});

describe("detection by defect", () => {
  it("counts a planted defect as caught when the judge is below good on a criterion the label marks bad, and clean replies marked down", () => {
    const good = { faithful: 5, answers: 5, one_question: 5, no_jargon: 5 };
    const bad = { ...good, faithful: 2 };
    const { kinds, falseAlarms } = detectionByDefect([
      { defect: "wrong_area: x", human: bad, judged: { ...good, faithful: 1 } },
      { defect: "wrong_area: y", human: bad, judged: good },
      { human: good, judged: { ...good, answers: 3 } },
      { human: good, judged: good },
    ]);
    expect(kinds).toEqual({ wrong_area: { caught: 1, total: 2 } });
    expect(falseAlarms).toEqual({ count: 1, total: 2 });
  });
});
