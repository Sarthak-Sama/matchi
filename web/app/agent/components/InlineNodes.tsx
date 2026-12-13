import type { Inline } from "../lib/markdown";
import { aboutFigures, splitProseFigures } from "../lib/reply";
import { JaText } from "../../components/JaText";

function ProsePart({ part }: { part: ReturnType<typeof splitProseFigures>[number] }) {
  if (!part.figure) return <JaText text={part.text} />;
  return (
    <span className="tnum font-semibold whitespace-nowrap text-ink">{aboutFigures(part.text)}</span>
  );
}

function ProseText({ text, k }: { text: string; k: string }) {
  return (
    <>
      {splitProseFigures(text).map((part, i) => (
        <ProsePart key={`${k}-${i}`} part={part} />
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
