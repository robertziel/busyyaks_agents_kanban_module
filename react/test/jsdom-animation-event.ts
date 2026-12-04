// jsdom 31 has no AnimationEvent. React (18 and 19 alike) reads `"AnimationEvent" in window` ONCE, when react-dom loads, to choose the
// event name it listens to for an animation's end: without it, it listens for the vendor-prefixed "webkitAnimationEnd"
// and never hears "animationend" — a component's onAnimationEnd would be dead. This shim must therefore be the FIRST
// import of test/setup.ts (before testing-library loads react-dom). A real browser has the class.
if (!("AnimationEvent" in globalThis)) {
  class AE extends Event {
    animationName: string;
    elapsedTime: number;
    pseudoElement: string;
    constructor(
      type: string,
      init: EventInit & { animationName?: string; elapsedTime?: number; pseudoElement?: string } = {},
    ) {
      super(type, init);
      this.animationName = init.animationName ?? "";
      this.elapsedTime = init.elapsedTime ?? 0;
      this.pseudoElement = init.pseudoElement ?? "";
    }
  }
  (globalThis as unknown as { AnimationEvent: typeof AE }).AnimationEvent = AE;
}
