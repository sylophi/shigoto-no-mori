let resting: ReturnType<typeof setTimeout> | undefined;

// A pointer passing over on its way elsewhere warms nothing.
export function warmOnRest(warm: (() => void) | undefined) {
  return {
    onPointerEnter: () => {
      clearTimeout(resting);
      if (warm) resting = setTimeout(warm, 80);
    },
    onPointerLeave: () => clearTimeout(resting),
  };
}

// The control the last press opened, so its click doesn't open again.
// Read off the press, not the click: iOS Safari gives a tap's click the
// "mouse" pointerType (WebKit bug 282988).
let pressOpened: EventTarget | undefined;

// Keys, touch (where a press may start a scroll) and a modified click go by the
// click. A key's click (detail 0) opens even after a press whose own click
// never came.
export function opensOnPress(open: () => void) {
  return {
    onPointerDown: (event: PressEvent & { currentTarget: EventTarget }) => {
      pressOpened = plainMousePress(event) ? event.currentTarget : undefined;
      if (pressOpened) open();
    },
    onClick: (event: { detail: number; currentTarget: EventTarget }) => {
      if (pressOpened !== event.currentTarget || event.detail === 0) open();
      pressOpened = undefined;
    },
  };
}

interface PressEvent {
  pointerType: string;
  button: number;
  metaKey: boolean;
  ctrlKey: boolean;
  shiftKey: boolean;
  altKey: boolean;
}

export function plainMousePress(event: PressEvent) {
  return (
    event.pointerType === "mouse" &&
    event.button === 0 &&
    !event.metaKey &&
    !event.ctrlKey &&
    !event.shiftKey &&
    !event.altKey
  );
}
