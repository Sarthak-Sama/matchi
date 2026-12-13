import type { ChangeEvent } from "react";
import { useEffect, useState } from "react";

export function useNumberFieldText(value: number, onNumber: (value: number) => void) {
  const [text, setText] = useState(String(value));
  const [editing, setEditing] = useState(false);

  useEffect(() => {
    if (!editing) setText(String(value));
  }, [editing, value]);

  return {
    value: text,
    onFocus: () => setEditing(true),
    onBlur: () => setEditing(false),
    onChange: (event: ChangeEvent<HTMLInputElement>) => {
      const nextText = event.target.value;
      setText(nextText);
      if (nextText !== "") onNumber(Number(nextText));
    },
  };
}
