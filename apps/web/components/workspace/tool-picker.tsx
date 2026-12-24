"use client";

import { useRef, useState } from "react";
import { CheckIcon, ChevronDownIcon, SearchIcon } from "lucide-react";
import { Popover } from "radix-ui";
import { searchTools, type ServerTools } from "@/lib/mcp-tool-search";
import { cn } from "@/lib/utils";
import { Badge } from "@/components/ui/codelit/badge";
import { Label } from "@/components/ui/codelit/label";

type Choice = { connectionId: string; toolName: string };

/** Chooses one of the tools that servers offer, which can be hundreds. */
export function ToolPicker({
  id,
  label,
  servers,
  value,
  readOnly,
  onChange,
}: {
  id: string;
  label: string;
  servers: ServerTools[];
  value: Choice | null;
  /** Where to list the tools that only read. */
  readOnly: "first" | "last";
  onChange: (choice: Choice) => void;
}) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [active, setActive] = useState(0);
  const list = useRef<HTMLDivElement>(null);

  const found = searchTools(servers, query, readOnly);
  const choices = found.flatMap(({ connection, tools }) =>
    tools.map((tool) => ({
      connectionId: connection.connectionId,
      toolName: tool.name,
      tool,
    })),
  );
  const isChosen = (choice: Choice) =>
    choice.connectionId === value?.connectionId && choice.toolName === value.toolName;
  const chosen = servers
    .find(({ connection }) => connection.connectionId === value?.connectionId)
    ?.tools.find(({ name }) => name === value?.toolName);
  const total = servers.reduce((sum, { tools }) => sum + tools.length, 0);
  const optionId = (index: number) => `${id}-option-${index}`;

  function choose(index: number) {
    const choice = choices[index];
    if (!choice) return;
    onChange({ connectionId: choice.connectionId, toolName: choice.toolName });
    setOpen(false);
  }
  function moveTo(index: number) {
    if (!choices.length) return;
    const next = (index + choices.length) % choices.length;
    setActive(next);
    list.current
      ?.querySelector(`#${CSS.escape(optionId(next))}`)
      ?.scrollIntoView({ block: "nearest" });
  }

  return (
    <div className="space-y-1.5">
      <Label id={`${id}-label`} htmlFor={id}>
        {label}
      </Label>
      <Popover.Root
        open={open}
        onOpenChange={(next) => {
          setOpen(next);
          if (!next) return;
          setQuery("");
          const all = searchTools(servers, "", readOnly).flatMap(
            ({ connection, tools }) =>
              tools.map(({ name }) => ({
                connectionId: connection.connectionId,
                toolName: name,
              })),
          );
          setActive(Math.max(0, all.findIndex(isChosen)));
        }}
      >
        <Popover.Trigger
          id={id}
          type="button"
          aria-labelledby={`${id}-label ${id}`}
          className="flex h-9 w-full items-center justify-between gap-2 rounded-[var(--radius)] border border-input bg-card px-3 text-left text-sm text-foreground outline-none transition-[border-color,box-shadow] focus-visible:border-ring focus-visible:shadow-[0_0_0_3px_var(--primary-soft)]"
        >
          <span className={cn("truncate", !chosen && "text-muted-foreground")}>
            {chosen ? chosen.title || chosen.name : "Choose a tool"}
          </span>
          <ChevronDownIcon
            aria-hidden
            className="size-4 shrink-0 text-muted-foreground"
          />
        </Popover.Trigger>
        <Popover.Portal>
          <Popover.Content
            align="start"
            sideOffset={4}
            collisionPadding={8}
            aria-label={label}
            onOpenAutoFocus={() =>
              // The list exists only once it's open.
              requestAnimationFrame(() =>
                list.current
                  ?.querySelector('[data-active="true"]')
                  ?.scrollIntoView({ block: "center" }),
              )
            }
            className={cn(
              "z-50 flex w-(--radix-popover-trigger-width) flex-col overflow-hidden rounded-[var(--radius)] border bg-popover text-popover-foreground shadow-[var(--shadow-popover)]",
              // A long list keeps its height, so the search box doesn't move
              // while someone types.
              total > 6
                ? "h-[min(24rem,var(--radix-popover-content-available-height))]"
                : "max-h-(--radix-popover-content-available-height)",
            )}
          >
            <div className="flex shrink-0 items-center gap-2 border-b px-3 focus-within:shadow-[inset_0_-2px_0_var(--ring)]">
              <SearchIcon
                aria-hidden
                className="size-4 shrink-0 text-muted-foreground"
              />
              <input
                type="text"
                role="combobox"
                aria-label="Search tools"
                aria-expanded
                aria-autocomplete="list"
                aria-controls={`${id}-list`}
                aria-activedescendant={choices.length ? optionId(active) : undefined}
                autoComplete="off"
                spellCheck={false}
                placeholder="Search by name or what it does"
                value={query}
                onChange={(event) => {
                  setQuery(event.target.value);
                  setActive(0);
                  list.current?.scrollTo({ top: 0 });
                }}
                onKeyDown={(event) => {
                  if (event.nativeEvent.isComposing) return;
                  if (event.key === "ArrowDown") moveTo(active + 1);
                  else if (event.key === "ArrowUp") moveTo(active - 1);
                  else if (event.key === "Enter") choose(active);
                  else return;
                  event.preventDefault();
                }}
                className="h-10 min-w-0 flex-1 bg-transparent text-sm outline-none placeholder:text-muted-foreground"
              />
            </div>
            <div
              ref={list}
              id={`${id}-list`}
              role="listbox"
              aria-label="Tools"
              className="min-h-0 flex-1 scroll-pt-8 overflow-y-auto overscroll-contain p-1"
            >
              {found.map(({ connection, tools }) => {
                const options = tools.map((tool) => {
                  const at = choices.findIndex((choice) => choice.tool === tool);
                  const selected = isChosen({
                    connectionId: connection.connectionId,
                    toolName: tool.name,
                  });
                  return (
                    <div
                      key={tool.name}
                      id={optionId(at)}
                      role="option"
                      aria-selected={selected}
                      data-active={at === active}
                      onMouseMove={() => setActive(at)}
                      onClick={() => choose(at)}
                      className={cn(
                        "flex cursor-default items-start gap-2 rounded-[var(--radius-sm)] px-2.5 py-1.5 text-sm select-none",
                        at === active && "bg-muted",
                      )}
                    >
                      <span className="min-w-0 flex-1">
                        <span className="block truncate">
                          {tool.title || tool.name}
                        </span>
                        {tool.description && (
                          <span className="block truncate text-xs text-muted-foreground">
                            {tool.description}
                          </span>
                        )}
                      </span>
                      {tool.readOnlyHint && <Badge variant="outline">Read-only</Badge>}
                      <CheckIcon
                        aria-hidden
                        className={cn(
                          "mt-0.5 size-4 shrink-0 text-primary",
                          !selected && "invisible",
                        )}
                      />
                    </div>
                  );
                });
                return (
                  <div
                    key={connection.connectionId}
                    role="group"
                    aria-label={connection.name}
                  >
                    <div
                      aria-hidden
                      className="sticky -top-1 z-10 truncate bg-popover px-2.5 py-1.5 text-xs font-semibold text-muted-foreground"
                    >
                      {connection.name}
                    </div>
                    {options}
                  </div>
                );
              })}
            </div>
            <p
              role="status"
              className={cn(
                choices.length ? "sr-only" : "px-3 pb-4 text-sm text-muted-foreground",
              )}
            >
              {choices.length
                ? `${choices.length} ${choices.length === 1 ? "tool" : "tools"}`
                : "No tool matches your search."}
            </p>
          </Popover.Content>
        </Popover.Portal>
      </Popover.Root>
    </div>
  );
}
