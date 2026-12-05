"use client";

import { useMemo } from "react";

import type { Block, Inline } from "../lib/markdown";
import { presentReply, type QuickChoice } from "../lib/reply";
import { ChoiceCards } from "./ChoiceCards";
import { InlineNodes } from "./InlineNodes";
import { ReplyTable } from "./ReplyTable";
import { TradeoffPlot } from "./TradeoffPlot";

const HEADLINE =
  "font-serif text-[20px] leading-[1.25] font-medium tracking-[-0.01em] text-balance text-ink";

function Headline({ nodes, k, softStrong = false }: { nodes: Inline[]; k: string; softStrong?: boolean }) {
  return (
    <p className={softStrong ? `${HEADLINE} [&_strong]:font-medium` : HEADLINE}>
      <InlineNodes nodes={nodes} k={k} />
    </p>
  );
}

function ListBlock({ items, ordered, k }: { items: Inline[][]; ordered: boolean; k: string }) {
  if (ordered) {
    return (
      <ol className="space-y-1.5 text-[14px] leading-[1.55] text-ink/90">
        {items.map((item, i) => (
          <li key={i} className="grid grid-cols-[1.5rem_1fr]">
            <span className="tnum font-serif text-[15px] text-vermilion-deep">{i + 1}</span>
            <span>
              <InlineNodes nodes={item} k={`${k}.${i}`} />
            </span>
          </li>
        ))}
      </ol>
    );
  }
  return (
    <ul className="space-y-1.5 text-[14px] leading-[1.55] text-ink/90">
      {items.map((item, i) => (
        <li key={i} className="grid grid-cols-[1rem_1fr]">
          <span aria-hidden className="mt-[0.62em] block h-[5px] w-[5px] rotate-45 bg-moss" />
          <span>
            <InlineNodes nodes={item} k={`${k}.${i}`} />
          </span>
        </li>
      ))}
    </ul>
  );
}

function BlockView({ block, index, headline }: { block: Block; index: number; headline: boolean }) {
  const k = `b${index}`;
  switch (block.kind) {
    case "heading":
      if (headline || block.level === 1) return <Headline nodes={block.children} k={k} />;
      return (
        <h3 className="label-utility mt-1 flex items-center gap-2 text-[10px] text-vermilion-deep">
          <InlineNodes nodes={block.children} k={k} />
          <span aria-hidden className="h-px flex-1 bg-line" />
        </h3>
      );
    case "paragraph":
      if (headline) return <Headline nodes={block.children} k={k} softStrong />;
      return (
        <p className="text-[14.5px] leading-[1.6] text-ink/90">
          <InlineNodes nodes={block.children} k={k} />
        </p>
      );
    case "list":
      return <ListBlock items={block.items} ordered={block.ordered} k={k} />;
    case "quote":
      return (
        <blockquote className="border-l-2 border-stone pl-3 text-[13.5px] leading-[1.55] text-ink-muted italic">
          <InlineNodes nodes={block.children} k={k} />
        </blockquote>
      );
    case "rule":
      return <hr className="border-line" />;
    case "table":
      return (
        <div className="space-y-3">
          <ReplyTable table={block} />
          <TradeoffPlot table={block} />
        </div>
      );
  }
}

/** A headline is a leading heading, or a leading paragraph that is entirely bold. */
function isHeadline(block: Block | undefined): boolean {
  if (!block) return false;
  if (block.kind === "heading") return true;
  return (
    block.kind === "paragraph" &&
    block.children.length === 1 &&
    block.children[0]!.kind === "strong"
  );
}

export function GuideReply({
  text,
  choices,
  onChoose,
  disabled,
  inactive,
  selected,
  hasInlineQuestion,
}: {
  text: string;
  choices?: QuickChoice[];
  onChoose?: (message: string) => void;
  disabled?: boolean;
  inactive?: boolean;
  selected?: string;
  /** QuestionTurn already asks the next question, so the reply's own is dropped. */
  hasInlineQuestion?: boolean;
}) {
  const {
    body,
    question,
    choices: cards,
  } = useMemo(() => presentReply(text, choices, hasInlineQuestion), [text, choices, hasInlineQuestion]);
  const headline = isHeadline(body[0]);

  return (
    <div className="@container space-y-3">
      {body.map((block, i) => (
        <BlockView key={i} block={block} index={i} headline={headline && i === 0} />
      ))}
      {cards.length > 0 && (
        <ChoiceCards
          cards={cards}
          selected={selected}
          inactive={inactive}
          disabled={disabled}
          onChoose={onChoose}
        />
      )}
      {question && (
        <div className="border-t border-line pt-3">
          <p className="font-serif text-[18px] leading-[1.4] text-ink">
            <InlineNodes nodes={question} k="q" />
          </p>
        </div>
      )}
    </div>
  );
}
