import { Extension } from "@tiptap/core";
import { GapCursor } from "@tiptap/pm/gapcursor";
import type { Node as ProseMirrorNode } from "@tiptap/pm/model";
import {
  Plugin,
  PluginKey,
  TextSelection,
  type EditorState,
  type Transaction,
} from "@tiptap/pm/state";
import { Decoration, DecorationSet } from "@tiptap/pm/view";

/** Whether the document starts with a block the cursor can't go into above. */
export function needsLeadingGap(state: EditorState): boolean {
  const first = state.doc.firstChild;
  return Boolean(first && !first.isTextblock);
}

/**
 * Whether ProseMirror's gap cursor can stand right above `node` at the top of
 * the document: the same test as its (internal) `GapCursor.valid`, which looks
 * down the first children for a closed block before any text.
 */
export function gapCursorFitsAbove(node: ProseMirrorNode): boolean {
  for (let next: ProseMirrorNode | null = node; next; next = next.firstChild) {
    if ((next.childCount === 0 && !next.inlineContent) || next.isAtom) return true;
    if (next.type.spec.isolating) return true;
    if (next.inlineContent) return false;
  }
  return false;
}

/**
 * Puts the cursor above a leading block: the gap cursor when it can stand
 * there (above an image or a custom block), so typing creates the paragraph
 * and nothing changes until then. Above a block that holds text deeper down
 * (a list, a blockquote, a table) the gap cursor can't stand, so an empty
 * paragraph goes in with the cursor in it.
 */
export function leadingGapTransaction(state: EditorState): Transaction | null {
  if (!needsLeadingGap(state)) return null;
  if (gapCursorFitsAbove(state.doc.firstChild!))
    return state.tr.setSelection(new GapCursor(state.doc.resolve(0)));
  const paragraph = state.schema.nodes.paragraph;
  if (!paragraph) return null;
  const tr = state.tr.insert(0, paragraph.create());
  return tr.setSelection(TextSelection.create(tr.doc, 1));
}

/**
 * A click target above a leading block that can't hold the cursor. Tiptap's
 * gap cursor already lets the keyboard get there (↑ from the block); this
 * gives the mouse a way too. It's a decoration, so the content doesn't change.
 */
export const LeadingGap = Extension.create({
  name: "leadingGap",
  addProseMirrorPlugins() {
    return [
      new Plugin({
        key: new PluginKey(this.name),
        props: {
          decorations: (state) => {
            if (!this.editor.isEditable || !needsLeadingGap(state)) return null;
            return DecorationSet.create(state.doc, [
              Decoration.widget(
                0,
                (view) => {
                  const gap = document.createElement("div");
                  gap.className = "tiptap-leading-gap";
                  gap.contentEditable = "false";
                  gap.setAttribute("aria-hidden", "true");
                  gap.addEventListener("mousedown", (event) => {
                    event.preventDefault();
                    const tr = leadingGapTransaction(view.state);
                    if (!tr) return;
                    view.dispatch(tr.scrollIntoView());
                    view.focus();
                  });
                  return gap;
                },
                {
                  side: -1,
                  key: "leading-gap",
                  ignoreSelection: true,
                  stopEvent: () => true,
                },
              ),
            ]);
          },
        },
      }),
    ];
  },
});
