/** Runs inside the page: small measuring tools for the hidden checks. */
window.probe = (() => {
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = 1;
  const pen = canvas.getContext("2d", { willReadFrequently: true });
  /** Any CSS colour as [r, g, b, a]. */
  function rgba(colour) {
    pen.clearRect(0, 0, 1, 1);
    pen.fillStyle = colour;
    pen.fillRect(0, 0, 1, 1);
    const [r, g, b, a] = pen.getImageData(0, 0, 1, 1).data;
    return [r, g, b, a / 255];
  }
  const mix = (under, over, a) => under.map((u, i) => u * (1 - a) + over[i] * a);
  const luminance = (c) => {
    const [r, g, b] = c.map((v) => (v / 255 <= 0.04045 ? v / 255 / 12.92 : ((v / 255 + 0.055) / 1.055) ** 2.4));
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
  };
  /** The colour behind an element's text and the colour of the text, as they end up on the screen. */
  function colours(element) {
    const path = [];
    for (let e = element; e; e = e.parentElement) path.unshift(e);
    const probe = document.createElement("i");
    probe.style.cssText = "background: Canvas; display: none";
    document.documentElement.append(probe);
    let back = rgba(getComputedStyle(probe).backgroundColor).slice(0, 3);
    probe.remove();
    const groups = [];
    for (const e of path) {
      const style = getComputedStyle(e);
      if (Number(style.opacity) < 1) groups.push([back, Number(style.opacity)]);
      const [r, g, b, a] = rgba(style.backgroundColor);
      back = mix(back, [r, g, b], a);
    }
    const [r, g, b, a] = rgba(getComputedStyle(element).color);
    let text = mix(back, [r, g, b], a);
    for (const [under, opacity] of groups.reverse()) {
      text = mix(under, text, opacity);
      back = mix(under, back, opacity);
    }
    return { back, text };
  }
  const shown = (e) => e.checkVisibility({ opacityProperty: true, visibilityProperty: true }) && e.getBoundingClientRect().width > 1 && e.getBoundingClientRect().height > 1;
  /** Every visible piece of text with its boxes. */
  function texts(root = document.body) {
    const found = [];
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    while (walker.nextNode()) {
      const node = walker.currentNode;
      const parent = node.parentElement;
      if (!node.data.trim() || !parent || /^(SCRIPT|STYLE|OPTION|TITLE)$/.test(parent.tagName) || !shown(parent)) continue;
      // Text kept for screen readers only is clipped to nothing.
      if (parent.closest(".sr-only, .visually-hidden")) continue;
      const range = document.createRange();
      range.selectNodeContents(node);
      const boxes = [...range.getClientRects()].filter((b) => b.width > 0);
      if (boxes.length > 0) found.push({ text: node.data.trim(), parent, boxes });
    }
    return found;
  }
  /** Fully on the screen, with nothing on top of it. */
  function inView(e) {
    const box = e.getBoundingClientRect();
    if (!shown(e) || box.top < -1 || box.left < -1 || box.bottom > innerHeight + 1 || box.right > innerWidth + 1) return false;
    const top = document.elementFromPoint((box.left + box.right) / 2, (box.top + box.bottom) / 2);
    return top !== null && (e.contains(top) || top.contains(e) || top.closest("label")?.contains(e) === true);
  }
  function contrast(e) {
    const { back, text } = colours(e);
    const [a, b] = [luminance(back), luminance(text)].sort((x, y) => y - x);
    return (a + 0.05) / (b + 0.05);
  }
  /** Names that are cut off or stick out of their card. */
  function badNames() {
    if (document.querySelectorAll(".card .name").length < 12) return ["there aren't 12 cards with a name"];
    return [...document.querySelectorAll(".card")].flatMap((card) => {
      const name = card.querySelector(".name");
      if (!name || !shown(name)) return ["a name that isn't shown"];
      const frame = card.getBoundingClientRect();
      const range = document.createRange();
      range.selectNodeContents(name);
      const boxes = [...range.getClientRects()];
      const out = boxes.some((b) => b.left < frame.left - 1 || b.right > frame.right + 1 || b.top < frame.top - 1 || b.bottom > frame.bottom + 1);
      const style = getComputedStyle(name);
      const own = name.getBoundingClientRect();
      const cut = style.overflow !== "visible" && boxes.some((b) => b.right > own.right + 1 || b.bottom > own.bottom + 4);
      return out || cut ? [name.textContent.trim().slice(0, 40)] : [];
    });
  }
  const hits = (a, b) => a.left < b.right - 1 && a.right > b.left + 1 && a.top < b.bottom - 1 && a.bottom > b.top + 1;
  const brightness = () => luminance(colours(document.body).back);
  const wide = () => document.documentElement.scrollWidth - innerWidth;
  return { shown, texts, inView, contrast, badNames, hits, brightness, wide };
})();
