/** Runs real components and hooks without a DOM, which this workspace has no
 * renderer for. Mock React with the real module plus these hooks, then
 * `mount`. Child components are not rendered, only returned. */
type Deps = readonly unknown[] | undefined;
type Slot = { value?: unknown; deps?: Deps; cleanup?: () => void };

let current: ReturnType<typeof createRoot>;

function createRoot(render: () => unknown) {
  const slots: Slot[] = [];
  let index = 0;
  let effects: (() => void)[] = [];
  let busy = false;
  let dirty = false;
  const root = {
    output: undefined as unknown,
    slot: () => (slots[index++] ??= {}),
    queueEffect: (effect: () => void) => effects.push(effect),
    update() {
      dirty = true;
      if (busy) return;
      busy = true;
      for (let renders = 0; dirty; renders++) {
        if (renders > 50) throw new Error("Too many renders");
        dirty = false;
        index = 0;
        effects = [];
        current = root;
        root.output = render();
        for (const effect of effects) effect();
      }
      busy = false;
    },
    unmount() {
      for (const slot of slots) slot.cleanup?.();
    },
  };
  return root;
}

export function mount(render: () => unknown) {
  const root = createRoot(render);
  root.update();
  return root;
}

function changed(slot: Slot, deps: Deps) {
  const same =
    slot.deps && deps && deps.every((dep, i) => Object.is(dep, slot.deps![i]));
  slot.deps = deps;
  return !same;
}

export function useState(initial: unknown) {
  const root = current;
  const slot = root.slot();
  if (!("value" in slot))
    slot.value = typeof initial === "function" ? initial() : initial;
  const set = (next: unknown) => {
    const value = typeof next === "function" ? next(slot.value) : next;
    if (Object.is(value, slot.value)) return;
    slot.value = value;
    root.update();
  };
  return [slot.value, set];
}

export function useRef(initial: unknown) {
  const slot = current.slot();
  return (slot.value ??= { current: initial });
}

export function useMemo(create: () => unknown, deps: Deps) {
  const slot = current.slot();
  if (changed(slot, deps)) slot.value = create();
  return slot.value;
}

export const useCallback = (callback: unknown, deps: Deps) =>
  // eslint-disable-next-line react-hooks/exhaustive-deps -- this is the hook itself
  useMemo(() => callback, deps);

export function useEffect(effect: () => void | (() => void), deps?: Deps) {
  const slot = current.slot();
  if (!changed(slot, deps)) return;
  current.queueEffect(() => {
    slot.cleanup?.();
    slot.cleanup = effect() || undefined;
  });
}
export const useLayoutEffect = useEffect;

/** A socket the test can push inbox events through. */
export class FakeSocket {
  static all: FakeSocket[] = [];
  onmessage?: (event: { data: string }) => void;
  open = true;
  constructor() {
    FakeSocket.all.push(this);
  }
  close() {
    this.open = false;
  }
  static event(ticketId: string, requesterMessage?: unknown) {
    const data = JSON.stringify({ type: "inbox.updated", ticketId, requesterMessage });
    for (const socket of FakeSocket.all) if (socket.open) socket.onmessage?.({ data });
  }
}
