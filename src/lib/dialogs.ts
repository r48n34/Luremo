export type DialogTone = "danger" | "warning" | "default";

export interface ConfirmDialogOptions {
  title: string;
  message: string;
  confirmLabel?: string;
  cancelLabel?: string;
  tone?: DialogTone;
}

export interface PromptDialogOptions {
  title: string;
  message?: string;
  label?: string;
  defaultValue?: string;
  placeholder?: string;
  confirmLabel?: string;
  cancelLabel?: string;
}

export type ActiveDialogRequest =
  | {
      kind: "confirm";
      id: number;
      options: ConfirmDialogOptions;
      resolve: (confirmed: boolean) => void;
    }
  | {
      kind: "prompt";
      id: number;
      options: PromptDialogOptions;
      resolve: (value: string | null) => void;
    };

type Listener = () => void;

let nextDialogId = 1;
const queue: ActiveDialogRequest[] = [];
const listeners = new Set<Listener>();

function emit() {
  for (const listener of listeners) {
    listener();
  }
}

export function subscribeDialogs(listener: Listener): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function getActiveDialog(): ActiveDialogRequest | null {
  return queue[0] ?? null;
}

export function resolveActiveDialog(value: boolean | string | null): void {
  const current = queue.shift();
  if (!current) return;
  if (current.kind === "confirm") {
    current.resolve(Boolean(value));
  } else {
    current.resolve(typeof value === "string" ? value : null);
  }
  emit();
}

export function hasDialogHost(): boolean {
  return listeners.size > 0;
}

export function confirmDialog(options: ConfirmDialogOptions): Promise<boolean> {
  if (!hasDialogHost()) {
    console.warn("confirmDialog called with no mounted DialogHost; failing closed.");
    return Promise.resolve(false);
  }
  return new Promise<boolean>((resolve) => {
    queue.push({
      kind: "confirm",
      id: nextDialogId++,
      options,
      resolve,
    });
    emit();
  });
}

export function promptDialog(options: PromptDialogOptions): Promise<string | null> {
  if (!hasDialogHost()) {
    console.warn("promptDialog called with no mounted DialogHost; failing closed.");
    return Promise.resolve(null);
  }
  return new Promise<string | null>((resolve) => {
    queue.push({
      kind: "prompt",
      id: nextDialogId++,
      options,
      resolve,
    });
    emit();
  });
}
