import * as Option from "effect/Option";

type Following = {
  readonly detail: () => Promise<string | null>;
  readonly again: () => Promise<Option.Option<string | null>>;
  readonly show: (detail: string, signal: AbortSignal) => Promise<boolean>;
  readonly every: number;
};

export async function followBusy(options: Following): Promise<boolean> {
  const detail = await options.detail();
  return detail === null ? true : ask(options, detail);
}

// Require two consecutive idle reads so a shell loop between commands does not
// dismiss the prompt.
async function ask(options: Following, shown: string): Promise<boolean> {
  const changed = new AbortController();
  let next: string | null = shown;
  let answered = false;
  let idleOnce = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const poll = () => {
    timer = setTimeout(() => {
      void options
        .again()
        .catch(() => Option.none<string | null>())
        .then((now) => {
          if (answered) return;
          if (Option.isNone(now)) return poll();
          if (now.value === null && !idleOnce) {
            idleOnce = true;
            return poll();
          }
          idleOnce = false;
          if (now.value === shown) return poll();
          next = now.value;
          changed.abort();
        });
    }, options.every);
  };
  poll();
  let proceed: boolean;
  try {
    proceed = await options.show(shown, changed.signal);
  } finally {
    answered = true;
    clearTimeout(timer);
  }
  if (!changed.signal.aborted) return proceed;
  return next === null ? true : ask(options, next);
}
