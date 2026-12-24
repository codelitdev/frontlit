import {
  MCP_PLACEHOLDERS,
  mcpPlaceholderOf,
  type McpEventPlaceholder,
  type McpPlaceholder,
  type McpTool,
  type McpToolInput,
} from "@frontlit/api-contract";

export type Placeholder = McpPlaceholder | McpEventPlaceholder;

export const PLACEHOLDER_LABELS: Record<Placeholder, string> = {
  "requester.email": "Customer's email",
  "requester.name": "Customer's name",
  "requester.externalId": "Customer's user ID",
  "requester.accountId": "Customer's account ID",
  "ticket.id": "Conversation ID",
  "ticket.url": "Link to the conversation",
  "ticket.subject": "Conversation subject",
  "ticket.message": "First message",
  "ticket.channel": "Channel, such as web or email",
  "ticket.transcript": "Whole conversation",
  "ticket.reason": "Why it was handed over",
  "ticket.assignee": "Assigned teammate's email",
  "lead.page": "Page they signed up on",
};
export const PLACEHOLDERS: readonly McpPlaceholder[] = MCP_PLACEHOLDERS;

/** What fills an input: the AI, a fixed value, nothing, or a detail of the
 * conversation or event. */
export type InputSource = "ai" | "fixed" | "none" | Placeholder;
/** `text` is the fixed value, or what the AI should write. */
export type InputDraft = { source: InputSource; text: string };

export type ToolField = {
  name: string;
  description: string;
  required: boolean;
  /** Its fixed value is plain text. Anything else is written as JSON. */
  isText: boolean;
  isLong: boolean;
  /** The only values it takes, as text. */
  options: string[] | null;
};

export function toolFields(tool: Pick<McpTool, "inputSchema">): ToolField[] {
  const { properties = {}, required = [] } = tool.inputSchema as {
    properties?: Record<
      string,
      { type?: unknown; description?: unknown; enum?: unknown }
    >;
    required?: string[];
  };
  return Object.entries(properties).map(([name, schema]) => {
    const type = schema?.type;
    return {
      name,
      description: typeof schema?.description === "string" ? schema.description : "",
      required: required.includes(name),
      isText: type === "string",
      isLong: !["string", "number", "integer", "boolean"].includes(String(type)),
      options:
        type === "boolean"
          ? ["true", "false"]
          : type === "string" && Array.isArray(schema.enum)
            ? schema.enum.map(String)
            : null,
    };
  });
}

export function draftOf(field: ToolField, input: McpToolInput | undefined): InputDraft {
  if (!input) return { source: "none", text: "" };
  if (input.by === "ai") return { source: "ai", text: input.instructions ?? "" };
  const name = mcpPlaceholderOf(input.value);
  if (name && name in PLACEHOLDER_LABELS)
    return { source: name as Placeholder, text: "" };
  return {
    source: "fixed",
    text:
      field.isText && typeof input.value === "string"
        ? input.value
        : JSON.stringify(input.value, null, 2),
  };
}

/** A new tool starts with its required inputs left to the AI, if there is one.
 * Optional ones stay out, since they can widen what the tool returns. */
export function newDrafts(
  fields: ToolField[],
  forRequired: InputSource = "ai",
): Record<string, InputDraft> {
  return Object.fromEntries(
    fields.map(({ name, required }) => [
      name,
      { source: required ? forRequired : "none", text: "" },
    ]),
  );
}

/** Reads a typed value. Throws a message for the person if it isn't valid. */
export function parseValue(field: ToolField, text: string): unknown {
  if (field.isText) {
    if (!text) throw new Error(`Enter a value for ${field.name}.`);
    return text;
  }
  try {
    return JSON.parse(text);
  } catch {
    throw new Error(
      field.isLong
        ? `The value for ${field.name} has to be valid JSON.`
        : `The value for ${field.name} has to be a number, true or false.`,
    );
  }
}

export function inputsOf(
  fields: ToolField[],
  drafts: Record<string, InputDraft>,
): Record<string, McpToolInput> {
  const inputs: Record<string, McpToolInput> = {};
  for (const field of fields) {
    const { source, text } = drafts[field.name] ?? { source: "none", text: "" };
    if (source === "none") continue;
    if (source === "ai")
      inputs[field.name] = { by: "ai", ...(text && { instructions: text }) };
    else if (source === "fixed")
      inputs[field.name] = { by: "team", value: parseValue(field, text) };
    else inputs[field.name] = { by: "team", value: `{{${source}}}` };
  }
  return inputs;
}

/** What a teammate can change in a suggested call, as text to edit. */
export function textsOf(
  fields: ToolField[],
  args: Record<string, unknown>,
): Record<string, string> {
  return Object.fromEntries(
    fields.map(({ name, isText }) => {
      const value = args[name];
      if (value === undefined) return [name, ""];
      return [
        name,
        isText && typeof value === "string" ? value : JSON.stringify(value, null, 2),
      ];
    }),
  );
}

/** Reads what someone typed for each input. Empty optional ones stay out. */
export function argsOf(
  fields: ToolField[],
  texts: Record<string, string>,
): Record<string, unknown> {
  return Object.fromEntries(
    fields.flatMap((field) => {
      const text = texts[field.name] ?? "";
      return text || field.required ? [[field.name, parseValue(field, text)]] : [];
    }),
  );
}

/** The conversation details that the inputs use, also inside fixed JSON. */
export function usedPlaceholders(drafts: Record<string, InputDraft>): McpPlaceholder[] {
  const all = Object.values(drafts);
  return PLACEHOLDERS.filter((name) =>
    all.some(
      ({ source, text }) =>
        source === name ||
        (source === "fixed" &&
          [...text.matchAll(/"\{\{\s*([\w.]+)\s*\}\}"/g)].some(
            (match) => match[1] === name,
          )),
    ),
  );
}
