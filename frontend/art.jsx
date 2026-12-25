import React from "react";
export function Hero() {
  return (
    <svg className="heroart" viewBox="0 0 380 210" aria-hidden="true">
      <circle cx="196" cy="125" r="123" fill="#ffdb70" />
      <g fill="none" stroke="#fff" strokeWidth="4" strokeLinecap="round">
        <path d="M40 68h22M51 57v22M330 117h19m-9-10v20M91 16l6 16m-27-3 13 10M315 30l-9 15" />
      </g>
      <ellipse
        cx="198"
        cy="185"
        rx="143"
        ry="12"
        fill="#123d35"
        opacity=".24"
      />
      <g
        stroke="#172e2c"
        strokeWidth="4"
        strokeLinejoin="round"
        strokeLinecap="round"
      >
        <g transform="rotate(10 260 105)">
          <path d="M263 63V20l32-14" strokeWidth="9" fill="none" />
          <path
            d="M263 63V20l32-14"
            strokeWidth="4"
            stroke="#fff"
            fill="none"
          />
          <path d="M208 58h105l-14 114q-38 15-76 0Z" fill="#f6754d" />
          <path d="M214 82h94l-7 58h-80Z" fill="#fff8ea" stroke="none" />
          <path d="M204 63V50h112v13Z" fill="white" />
          <path d="M249 117q12 14 24 0M249 102v5m24-5v5" fill="none" />
        </g>
        <g transform="rotate(-6 137 120)">
          <path d="M54 141h171q0 39-30 39H86q-32 0-32-39" fill="#ffa732" />
          <rect x="50" y="117" width="179" height="35" rx="17" fill="#96432b" />
          <path d="M51 119h183l-63 26-24-18-64 7Z" fill="#ffdd31" />
          <path
            d="M50 94q-25 21 5 29t31-4q16 24 41 0 19 23 42 1 20 20 38-1 41 15 23-22Z"
            fill="#71c75f"
          />
          <path d="M48 98Q52 37 139 37t93 61Z" fill="#ffac38" />
          <path
            d="M69 78q18-30 62-31"
            stroke="#ffd67b"
            strokeWidth="7"
            fill="none"
          />
          <path
            d="M103 59l5-2m27 7 4-3m20-9 5 3m20 14 6-2m-103 17 7-2m105 1 5 1"
            stroke="#fff8dd"
          />
          <path d="M119 79v4m37-4v4m-26 2q7 8 15 0" fill="none" />
        </g>
      </g>
    </svg>
  );
}
const images = [
  "☕",
  "🧋",
  "🥛",
  "🍋",
  "🥭",
  "☕",
  "🧊",
  "🥛",
  "🍫",
  "🍊",
  "🥟",
  "🥪",
  "🌯",
  "🍟",
  "🍚",
  "🍽️",
  "🍝",
  "🥣",
  "🥟",
  "🍜",
  "🍛",
  "🍚",
  "🍱",
  "🍛",
  "🍚",
  "🍽️",
  "🥞",
  "🫓",
  "🍲",
  "🍚",
  "🍮",
  "🍫",
  "🍯",
  "🥗",
  "🍦",
  "🍡",
  "🥨",
  "🥣",
  "🍨",
  "🍰",
  "📓",
  "🖊️",
  "✏️",
  "🧼",
  "🧻",
  "🪥",
  "🧴",
  "🍪",
  "🍟",
  "💧",
];
export function Art({ item }) {
  const i = Math.floor(((item.id || item.product_id) - 1) / 4);
  return (
    <span aria-hidden="true" className={"art c" + (i % 5)}>
      {images[i] || "🍴"}
    </span>
  );
}
