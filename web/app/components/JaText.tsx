import { Fragment } from "react";
import { splitJapanese } from "../../lib/japanese";

export function JaText({ text }: { text: string }) {
  return (
    <>
      {splitJapanese(text).map((part, index) =>
        part.ja ? (
          <span key={index} lang="ja">
            {part.text}
          </span>
        ) : (
          <Fragment key={index}>{part.text}</Fragment>
        ),
      )}
    </>
  );
}
