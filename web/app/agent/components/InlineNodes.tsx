import { createContext, useContext } from "react";

import type { Inline } from "../lib/markdown";
import { aboutFigures, splitProseFigures } from "../lib/reply";
import { JaText } from "../../components/JaText";

// Area rents are estimates, so replies about them round. A home's costs are exact: rounding them
// would make the chat disagree with the card.
export const ExactFigures = createContext(false);

const JAPANESE = /[\u3040-\u30ff]/;

function ProsePart({
  part,
  exact,
}: {
  part: ReturnType<typeof splitProseFigures>[number];
  exact: boolean;
}) {
  if (!part.figure) return <JaText text={part.text} />;
  return (
    <span className="tnum font-semibold whitespace-nowrap text-ink">
      {exact ? part.text : aboutFigures(part.text)}
    </span>
  );
}

function ProseText({ text, k }: { text: string; k: string }) {
  const isExact = useContext(ExactFigures) || JAPANESE.test(text);
  return (
    <>
      {splitProseFigures(text).map((part, i) => (
        <ProsePart key={`${k}-${i}`} part={part} exact={isExact} />
      ))}
    </>
  );
}

export function InlineNodes({ nodes, k = "i" }: { nodes: readonly Inline[]; k?: string }) {
  return (
    <>
      {nodes.map((node, i) => {
        const key = `${k}.${i}`;
        switch (node.kind) {
          case "text":
            return <ProseText key={key} text={node.text} k={key} />;
          case "strong":
            return (
              <strong key={key} className="font-semibold text-ink">
                <InlineNodes nodes={node.children} k={key} />
              </strong>
            );
          case "em":
            return (
              <em key={key} className="font-serif text-[1.06em] italic">
                <InlineNodes nodes={node.children} k={key} />
              </em>
            );
          case "code":
            return (
              <code key={key} className="bg-sage/60 px-1 font-mono text-[0.86em]">
                {node.text}
              </code>
            );
        }
      })}
    </>
  );
}
