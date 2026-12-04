import { describe, expect, it } from 'vitest';

import { judgeReply, parseJudgeResponse, type JudgeModel } from './judge.js';

const scripted = (...answers: string[]): JudgeModel => {
  let i = 0;
  return { complete: async () => ({ text: answers[i++] ?? '' }) };
};
const INPUT = { userMessage: 'hi', toolResults: [], reply: 'ok' };

describe('judge response parsing', () => {
  it('reads scores from plain, fenced and prefaced answers and rejects missing or off-scale ones', async () => {
    const plain = '{"faithful":5,"answers":4,"one_question":5,"no_jargon":3}';
    expect(parseJudgeResponse(plain)).toEqual({ faithful: 5, answers: 4, one_question: 5, no_jargon: 3 });
    expect(parseJudgeResponse('Here you go:\n```json\n' + plain + '\n```')).toMatchObject({ faithful: 5 });
    expect(parseJudgeResponse('{"faithful":5,"answers":4,"one_question":5}')).toBeNull();
    expect(parseJudgeResponse('{"faithful":6,"answers":4,"one_question":5,"no_jargon":3}')).toBeNull();
    expect(parseJudgeResponse('{"faithful":4.5,"answers":4,"one_question":5,"no_jargon":3}')).toBeNull();
    expect(parseJudgeResponse('not json')).toBeNull();
    expect(await judgeReply(scripted(plain), INPUT)).toMatchObject({ no_jargon: 3 });
    expect(await judgeReply(scripted('sorry'), INPUT)).toBeNull();
  });
});
