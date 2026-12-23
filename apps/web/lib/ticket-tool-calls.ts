type Dated = { createdAt?: string | null };

const time = ({ createdAt }: Dated) => (createdAt ? Date.parse(createdAt) : 0);

/**
 * Puts each lookup where it happened: `[i]` holds those to show before message
 * `i`, and the last entry those after every message.
 */
export function placeToolCalls<Call extends Dated>(
  messages: Dated[],
  calls: Call[],
): Call[][] {
  const places: Call[][] = Array.from({ length: messages.length + 1 }, () => []);
  for (const call of calls) {
    const next = messages.findIndex((message) => time(message) > time(call));
    places[next === -1 ? messages.length : next].push(call);
  }
  return places;
}
