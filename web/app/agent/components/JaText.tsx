import { Fragment } from "react";
import { splitJapanese } from "../lib/markdown";

/** Text with its Japanese runs tagged lang="ja", so screen readers and fonts pick the right language. */
export function JaText({ text }: { text: string }) {
  return (
    <>
      {splitJapanese(text).map((part, i) =>
        part.ja ? (
          <span key={i} lang="ja">
            {part.text}
          </span>
        ) : (
          <Fragment key={i}>{part.text}</Fragment>
        ),
      )}
    </>
  );
}
