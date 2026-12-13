// The password guard (M2, T42 review): a script that runs in every frame of a bot's page
// before the page's own scripts. It remembers every input that was ever a password field,
// so a "show password" toggle that turns it into a text field does not escape the rule. It
// finds focus inside shadow roots, open or closed, and gives each field a token that stays
// the same while the page lives, so a grant covers one field only.
//
// It holds what it needs from the browser before the page runs, and puts one frozen,
// read-only object on the window. A page can call it, which only marks more fields, but
// cannot replace it or clear what it remembers.

export const PASSWORD_GUARD = `(() => {
  if (Object.prototype.hasOwnProperty.call(window, "__kivoPw")) return;
  const typeOf = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "type").get;
  const attr = Element.prototype.getAttribute;
  const labelsOf = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "labels").get;
  const activeOf = Object.getOwnPropertyDescriptor(Document.prototype, "activeElement").get;
  const rootActive = Object.getOwnPropertyDescriptor(ShadowRoot.prototype, "activeElement").get;
  const attachShadow = Element.prototype.attachShadow;
  const Observer = MutationObserver;
  const seen = new WeakSet();
  const roots = new WeakMap();
  const tokens = new WeakMap();
  let next = 0;
  const isInput = (el) => el instanceof HTMLInputElement;
  const passwordNow = (el) =>
    isInput(el) &&
    (typeOf.call(el) === "password" || /password/i.test(attr.call(el, "autocomplete") || ""));
  const was = (el) => {
    if (!el) return false;
    if (passwordNow(el)) seen.add(el);
    return seen.has(el);
  };
  const watch = (root) =>
    new Observer((list) => {
      for (const m of list) {
        if (m.type === "attributes" && m.oldValue && /password/i.test(m.oldValue)) seen.add(m.target);
      }
    }).observe(root, {
      subtree: true,
      attributes: true,
      attributeOldValue: true,
      attributeFilter: ["type", "autocomplete"],
    });
  Element.prototype.attachShadow = function (init) {
    const root = attachShadow.call(this, init);
    roots.set(this, root);
    try { watch(root); } catch {}
    return root;
  };
  const deep = () => {
    let el = activeOf.call(document);
    for (let i = 0; el && i < 32; i++) {
      const root = el.shadowRoot || roots.get(el);
      const inner = root ? rootActive.call(root) : null;
      if (!inner) break;
      el = inner;
    }
    return el;
  };
  const tokenOf = (el) => {
    let t = tokens.get(el);
    if (!t) {
      next += 1;
      t = "f" + next + "-" + Math.random().toString(36).slice(2, 10);
      tokens.set(el, t);
    }
    return t;
  };
  const labelOf = (el) => {
    const labels = isInput(el) ? labelsOf.call(el) : null;
    return (
      attr.call(el, "aria-label") ||
      (labels && labels[0] && labels[0].textContent) ||
      attr.call(el, "placeholder") ||
      attr.call(el, "name") ||
      ""
    ).trim();
  };
  watch(document);
  document.addEventListener("focusin", () => { was(deep()); }, true);
  const info = (el) => ({ password: was(el), label: labelOf(el), token: tokenOf(el) });
  const api = Object.freeze({
    info,
    focused: () => {
      const el = deep();
      return el && el !== document.body && el !== document.documentElement ? info(el) : null;
    },
  });
  Object.defineProperty(window, "__kivoPw", {
    value: api,
    configurable: false,
    writable: false,
    enumerable: false,
  });
})();`;
