import {
  MCP_IDENTITY_PLACEHOLDERS,
  MCP_PLACEHOLDERS,
  mcpPlaceholderOf,
  type McpEventPlaceholder,
  type McpPlaceholder,
  type McpToolInput,
} from "@frontlit/api-contract";
import type { tickets } from "../db/schema";
import { inboxUrl } from "../tickets/notify";

/** What the AI should write for each input left to it. */
export function aiInstructions(inputs: ToolInputs): Record<string, string> {
  return Object.fromEntries(
    Object.entries(inputs).flatMap(([name, input]) =>
      input.by === "ai" ? [[name, input.instructions ?? ""]] : [],
    ),
  );
}

export type ToolInputs = Record<string, McpToolInput>;
/** What a conversation has for each placeholder. */
export type ToolFacts = Partial<
  Record<McpPlaceholder | McpEventPlaceholder, string | null>
>;

export function ticketFacts(ticket: typeof tickets.$inferSelect): ToolFacts {
  return {
    "requester.email": ticket.requesterEmail,
    "requester.name": ticket.requesterName,
    "requester.externalId": ticket.requesterExternalId,
    "requester.accountId": ticket.requesterAccount?.id,
    "ticket.id": ticket.ticketId,
    "ticket.url": inboxUrl(ticket.ticketId),
    "ticket.subject": ticket.subject,
  };
}

/** Every text inside a JSON value. */
function textsIn(value: unknown): string[] {
  if (typeof value === "string") return [value];
  if (value && typeof value === "object") return Object.values(value).flatMap(textsIn);
  return [];
}

const teamTexts = (inputs: ToolInputs) =>
  Object.values(inputs).flatMap((input) =>
    input.by === "team" ? textsIn(input.value) : [],
  );

/** Whether an input says whose data to return. */
export function identifiesRequester(inputs: ToolInputs): boolean {
  return teamTexts(inputs).some((text) =>
    MCP_IDENTITY_PLACEHOLDERS.some((name) => name === mcpPlaceholderOf(text)),
  );
}

type ObjectSchema = {
  properties?: Record<string, unknown>;
  required?: string[];
  $defs?: unknown;
  definitions?: unknown;
};

/** What's wrong with the inputs for this tool, in words for the team. */
export function inputsProblem(
  inputSchema: Record<string, unknown>,
  inputs: ToolInputs,
  placeholders: readonly string[] = MCP_PLACEHOLDERS,
): string | null {
  const { properties = {}, required = [] } = inputSchema as ObjectSchema;
  for (const name of Object.keys(inputs))
    if (!Object.hasOwn(properties, name)) return `This tool has no input "${name}".`;
  for (const name of required)
    if (!Object.hasOwn(inputs, name)) return `The tool needs the input "${name}".`;
  // Inside a longer text, someone's name or email could rewrite the rest of
  // it, such as a search query.
  for (const text of teamTexts(inputs)) {
    if (!text.includes("{{")) continue;
    const name = mcpPlaceholderOf(text);
    if (!name)
      return `"${text}" mixes a placeholder with other text. A placeholder has to be the whole value.`;
    if (!placeholders.includes(name))
      return `"${text}" isn't something FrontLit can fill in.`;
  }
  return null;
}

/** The tool's schema with only the inputs the AI writes. */
export function schemaForAi(
  inputSchema: Record<string, unknown>,
  inputs: ToolInputs,
): Record<string, unknown> {
  const {
    properties = {},
    required = [],
    $defs,
    definitions,
  } = inputSchema as ObjectSchema;
  const byAi = (name: string) => inputs[name]?.by === "ai";
  return {
    type: "object",
    properties: Object.fromEntries(
      Object.entries(properties).filter(([name]) => byAi(name)),
    ),
    required: required.filter(byAi),
    additionalProperties: false,
    ...($defs ? { $defs } : {}),
    ...(definitions ? { definitions } : {}),
  };
}

/** A required input that has no value. The server checks everything else. */
export function missingInput(
  inputSchema: Record<string, unknown>,
  args: Record<string, unknown>,
): string | undefined {
  const { required = [] } = inputSchema as ObjectSchema;
  return required.find((name) => args[name] === undefined || args[name] === null);
}

class MissingFactError extends Error {}

function fill(value: unknown, facts: ToolFacts): unknown {
  const name = mcpPlaceholderOf(value);
  if (name) {
    const fact = facts[name as McpPlaceholder];
    if (!fact) throw new MissingFactError();
    return fact;
  }
  if (Array.isArray(value)) return value.map((item) => fill(item, facts));
  if (value && typeof value === "object")
    return Object.fromEntries(
      Object.entries(value).map(([key, item]) => [key, fill(item, facts)]),
    );
  return value;
}

/** The inputs the team set, or null when the conversation lacks one. */
export function teamArgs(
  inputs: ToolInputs,
  facts: ToolFacts,
): Record<string, unknown> | null {
  try {
    return Object.fromEntries(
      Object.entries(inputs).flatMap(([name, input]) =>
        input.by === "team" ? [[name, fill(input.value, facts)]] : [],
      ),
    );
  } catch (error) {
    if (error instanceof MissingFactError) return null;
    throw error;
  }
}

/** The team's inputs for an event. One whose detail is missing stays out, since not
 * every lead or ticket has them all. */
export function eventArgs(
  inputs: ToolInputs,
  facts: ToolFacts,
): Record<string, unknown> {
  return Object.assign(
    {},
    ...Object.entries(inputs).map(([name, input]) =>
      teamArgs({ [name]: input }, facts),
    ),
  );
}

/** Everything to send. The AI can add only the inputs left to it, so nothing
 * a visitor writes changes the others. */
export function mergeArgs(
  inputs: ToolInputs,
  fromTeam: Record<string, unknown>,
  fromAi: unknown,
): Record<string, unknown> {
  const written = fromAi && typeof fromAi === "object" ? Object.entries(fromAi) : [];
  return {
    ...Object.fromEntries(written.filter(([name]) => inputs[name]?.by === "ai")),
    ...fromTeam,
  };
}
