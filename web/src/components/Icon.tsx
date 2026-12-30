export type IconName = "activity" | "archive" | "bluetooth" | "chart-combined" | "chart-rows" | "chevron" | "collapse" | "curve" | "download" | "expand" | "frame" | "gauge" | "map" | "mountain" | "percent" | "play" | "route" | "ruler" | "satellite" | "search" | "settings" | "trash" | "edit" | "check" | "x" | "refresh" | "ski-check";

/** Pojedyncza ścieżka ikony albo ikona złożona z kilku (każda z własną grubością). */
type IconGlyph = string | Array<{ d: string; width?: number }>;

const paths: Record<IconName, IconGlyph> = {
  activity: "M3 12h4l2-7 4 14 2-7h6",
  archive: "M4 7h16v13H4z M3 4h18v3H3z M9 11h6",
  bluetooth: "M12 3v18l5-5-10-8 10-8-5-5 M7 8l10 8",
  "chart-combined": "M4 4v16h16M5 16l4-6 4 4 6-9",
  "chart-rows": "M4 4h16v4H4zM4 10h16v4H4zM4 16h16v4H4z",
  chevron: "m9 18 6-6-6-6",
  collapse: "M4 14h6v6M20 10h-6V4M21 3l-7 7M3 21l7-7",
  curve: "M3 18Q12 3 21 18",
  download: "M12 3v12m0 0 4-4m-4 4-4-4M4 21h16",
  expand: "M15 3h6v6M9 21H3v-6M14 10l7-7M10 14l-7 7",
  frame: "M4 9V4h5M15 4h5v5M20 15v5h-5M9 20H4v-5M12 12h.01",
  gauge: "M4.9 19a9 9 0 1 1 14.2 0 M12 12l4-4",
  map: "m9 18-6 3V6l6-3 6 3 6-3v15l-6 3-6-3Zm0-15v15m6-12v15",
  mountain: "m3 20 6-12 3 5 2-3 7 10H3Zm10-5 2-3 3 5",
  percent: "M6 18 18 6M7 7h.01M17 17h.01",
  play: "m8 5 11 7-11 7V5Z",
  route: "M8 18a2 2 0 1 1-4 0 2 2 0 0 1 4 0m12-12a2 2 0 1 1-4 0 2 2 0 0 1 4 0M8 17c3-1 3-7 6-8 1-.3 2-.3 4-1",
  ruler: "M4 17 17 4m-9 0 4 4m-8 9 4 4m6-13 3 3",
  satellite: "M13 7 9 3 5 7l4 4M17 11l4 4-4 4-4-4M8 12l4 4 6-6-4-4ZM16 8l3-3M9 21a6 6 0 0 0-6-6",
  search: "m21 21-4.3-4.3M10.8 18a7.2 7.2 0 1 1 0-14.4 7.2 7.2 0 0 1 0 14.4Z",
  settings: "M12 15.5a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7ZM19.4 15a1.7 1.7 0 0 0 .3 1.9l.1.1-1.8 1.8-.1-.1a1.7 1.7 0 0 0-1.9-.3 1.7 1.7 0 0 0-1 1.6v.2h-2.5V20a1.7 1.7 0 0 0-1-1.6 1.7 1.7 0 0 0-1.9.3l-.1.1-1.8-1.8.1-.1A1.7 1.7 0 0 0 8 15a1.7 1.7 0 0 0-1.6-1H6v-2.5h.4A1.7 1.7 0 0 0 8 10a1.7 1.7 0 0 0-.3-1.9l-.1-.1 1.8-1.8.1.1a1.7 1.7 0 0 0 1.9.3 1.7 1.7 0 0 0 1-1.6v-.2h2.5V5a1.7 1.7 0 0 0 1 1.6 1.7 1.7 0 0 0 1.9-.3l.1-.1 1.8 1.8-.1.1A1.7 1.7 0 0 0 19.4 10a1.7 1.7 0 0 0 1.6 1h.2v2.5H21a1.7 1.7 0 0 0-1.6 1.5Z",
  trash: "M5 7h14m-9 4v6m4-6v6M9 7V4h6v3m-9 0 1 13h10l1-13",
  edit: "M4 20h4L19 9l-4-4L4 16v4ZM13.5 6.5l4 4",
  check: "m5 12 4 4L19 6",
  x: "m6 6 12 12M18 6 6 18",
  refresh: "M20 11a8 8 0 0 0-14.9-3M4 5v4h4m-4 2a8 8 0 0 0 14.9 3M20 19v-4h-4",
  // Dwie równoległe narty z czubkami zawiniętymi do tyłu (w lewo) + mały check
  // (bez kółka) w prawym dolnym rogu, odsunięty od nart.
  "ski-check": [
    { d: "M2.5 20 L10.5 8 Q11.9 5.8 10.9 4.6 M7 21.5 L15 9.5 Q16.4 7.3 15.4 6.1" },
    { d: "M15.5 17.7 L17.9 20.8 L22.6 14", width: 2.2 },
  ],
};

export function Icon({ name, size = 20 }: { name: IconName; size?: number }) {
  const glyph = paths[name];
  const strokes = typeof glyph === "string" ? [{ d: glyph }] : glyph;
  return (
    <svg
      aria-hidden="true"
      fill="none"
      height={size}
      viewBox="0 0 24 24"
      width={size}
      xmlns="http://www.w3.org/2000/svg"
    >
      {strokes.map((stroke, index) => (
        <path
          key={index}
          d={stroke.d}
          stroke="currentColor"
          strokeLinecap="round"
          strokeLinejoin="round"
          strokeWidth={stroke.width ?? 1.8}
        />
      ))}
    </svg>
  );
}
