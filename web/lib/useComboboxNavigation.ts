import type { KeyboardEvent } from "react";
import { useState } from "react";

interface ComboboxNavigationInputs<Option> {
  readonly options: readonly Option[];
  readonly optionId: (index: number) => string;
  readonly onChoose: (option: Option) => void;
}

export function useComboboxNavigation<Option>({
  options,
  optionId,
  onChoose,
}: ComboboxNavigationInputs<Option>) {
  const [isOpen, setIsOpen] = useState(false);
  const [activeIndex, setActiveIndex] = useState(-1);

  function close(): void {
    setIsOpen(false);
    setActiveIndex(-1);
  }

  function nextIndex(current: number, delta: 1 | -1): number {
    if (current < 0) return firstIndexToward(delta, options.length);
    return (current + delta + options.length) % options.length;
  }

  function moveActive(delta: 1 | -1): void {
    setActiveIndex((current) => {
      const next = nextIndex(current, delta);
      document.getElementById(optionId(next))?.scrollIntoView({ block: "nearest" });
      return next;
    });
  }

  function handleArrow(event: KeyboardEvent<HTMLInputElement>): void {
    event.preventDefault();
    const delta = event.key === "ArrowDown" ? 1 : -1;
    if (!isOpen) {
      setIsOpen(true);
      setActiveIndex(firstIndexToward(delta, options.length));
      return;
    }
    if (options.length === 0) return;
    moveActive(delta);
  }

  function handleEnter(event: KeyboardEvent<HTMLInputElement>): void {
    const active = options[activeIndex];
    if (isOpen && activeIndex >= 0 && active) {
      event.preventDefault();
      onChoose(active);
    }
  }

  function handleEscape(event: KeyboardEvent<HTMLInputElement>): void {
    if (!isOpen) return;
    event.preventDefault();
    close();
  }

  function handleKeyDown(event: KeyboardEvent<HTMLInputElement>): void {
    if (event.key === "ArrowDown" || event.key === "ArrowUp") handleArrow(event);
    else if (event.key === "Enter") handleEnter(event);
    else if (event.key === "Escape") handleEscape(event);
  }

  return { isOpen, setIsOpen, activeIndex, setActiveIndex, close, handleKeyDown };
}

function firstIndexToward(delta: 1 | -1, optionCount: number): number {
  return delta === 1 ? 0 : optionCount - 1;
}
