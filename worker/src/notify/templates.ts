export interface Message {
  title: string;
  body: string;
  // A second message with the same tag takes the first one's place on the screen.
  tag: string;
}

export interface Opened {
  id: string;
  name: string | null;
  monthlyYen: number | null;
}

// These words show on a locked screen, so they hold the home's name and price and nothing about the
// person or what they asked for.
export function openedMessage({ id, name, monthlyYen }: Opened): Message {
  const price = monthlyYen === null ? "" : `¥${monthlyYen.toLocaleString("en-US")} a month. `;
  return {
    title: name === null ? "A home has come up" : `A room has come up at ${name}`,
    body: `${price}Open Matchi to see it.`,
    tag: `matchi-${id}`,
  };
}
