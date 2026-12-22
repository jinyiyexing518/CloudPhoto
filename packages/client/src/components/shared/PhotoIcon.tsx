const paths = {
  timeline: "M21 12a9 9 0 1 1-18 0 9 9 0 1 1 18 0ZM12 7v5l3 2",
  folder: "M3 7V5a1 1 0 0 1 1-1h5l2 3h9a1 1 0 0 1 1 1v10a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2ZM3 10h18",
  folderOpen: "M3 18V5h6l2 3h9v2M3 19l3-8h16l-3 8Z",
  moments: "M10 4c0 5-3 8-8 8 5 0 8 3 8 8 0-5 3-8 8-8-5 0-8-3-8-8ZM19 2v6m-3-3h6m-3 12v4m-2-2h4",
  map: "M20 10c0 5-8 12-8 12S4 15 4 10a8 8 0 1 1 16 0ZM15 10a3 3 0 1 1-6 0 3 3 0 1 1 6 0Z",
  capsule: "M3 5h18v14H3ZM3 6l9 7 9-7",
  story: "M3 5h18v14H3ZM10 9l5 3-5 3Z",
  image: "M4 4h16a1 1 0 0 1 1 1v14a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V5a1 1 0 0 1 1-1Zm-1 13 5-5 3 3 5-6 5 6M8 8h.1",
  home: "M3 10l9-7 9 7v10H3ZM10 20v-7h4v7",
  group: "M13 8a4 4 0 1 1-8 0 4 4 0 1 1 8 0ZM2 20c0-7 14-7 14 0M17 5a3 3 0 0 1 0 6m1 4q4 1 4 5",
  filter: "M3 7h3m4 0h11M3 17h11m4 0h3M10 7a2 2 0 1 1-4 0 2 2 0 1 1 4 0Zm8 10a2 2 0 1 1-4 0 2 2 0 1 1 4 0Z",
  edit: "M6 15V5a2 2 0 0 1 2-2h2a2 2 0 0 1 2 2v10l-3 5Zm0-8h6m3 13h5",
  check: "m5 12 4 4L19 6",
  close: "M6 6l12 12M6 18 18 6",
  expand: "M4 9V4h5m6 0h5v5m0 6v5h-5m-6 0H4v-5",
  collapse: "M9 4v5H4m16 0h-5V4m0 16v-5h5M4 15h5v5",
  previous: "m15 5-7 7 7 7",
  next: "m9 5 7 7-7 7",
  download: "M12 3v12m-5-5 5 5 5-5M4 16v4h16v-4",
  copy: "M9 9h12v12H9ZM5 15H3V3h12v2",
  favorite: "m12 3 2.8 5.7 6.2.9-4.5 4.4 1.1 6.2-5.6-3-5.6 3L7.5 14 3 9.6l6.2-.9Z",
  share: "M12 15V3m-5 5 5-5 5 5M5 11H4v9h16v-9h-1",
  move: "M20 10V7h-9L9 4H3v15h7m2-4h9m-4-4 4 4-4 4",
  zoom: "M17 10a7 7 0 1 1-14 0 7 7 0 0 1 14 0Zm-2 5 6 6M7 10h6m-3-3v6",
  mic: "M9 6a3 3 0 0 1 6 0v5a3 3 0 0 1-6 0ZM5 11a7 7 0 0 0 14 0m-7 7v3m-3 0h6",
  trash: "M3 6h18M9 6V3h6v3m-10 0 1 14h12l1-14m-9 4v6m4-6v6",
};

const symbols: Record<keyof typeof paths, string> = {
  timeline: "◷", folder: "▤", folderOpen: "▥", moments: "✧", map: "◎", capsule: "◫",
  story: "▶", image: "▧", home: "⌂", group: "♙", filter: "☰", edit: "✎", check: "✓",
  close: "×", expand: "⛶", collapse: "↙", previous: "‹", next: "›", download: "↓",
  copy: "⧉", favorite: "♡", share: "↑", move: "→", zoom: "⊕", mic: "♪", trash: "×",
};

export const supportsInlineSvg = (() => {
  try {
    return !!document.createElementNS("http://www.w3.org/2000/svg", "svg");
  } catch {
    console.warn("[Icons] Inline SVG unavailable; using text symbols");
    return false;
  }
})();

export default function PhotoIcon({ name, filled = false }: { name: keyof typeof paths; filled?: boolean }) {
  if (!supportsInlineSvg) {
    return <span aria-hidden="true">{filled && name === "favorite" ? "♥" : symbols[name]}</span>;
  }
  return (
    <svg
      width="18"
      height="18"
      viewBox="0 0 24 24"
      fill={filled ? "currentColor" : "none"}
      stroke="currentColor"
      strokeWidth="1.75"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
    >
      <path d={paths[name]} />
    </svg>
  );
}
