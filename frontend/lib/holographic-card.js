// Paths are drawn in a 24 px viewbox and follow the meaning of each event ID.
const symbols = {
  1: "M3 12a9 9 0 1 1 2 6M3 6v6h6M12 8v8m-4-4h8",
  2: "M12 2l3.1 6.4 7 1-5 5 1.2 7-6.3-3.3-6.3 3.3 1.2-7-5-5 7-1z",
  3: "M6 3h10l3 3v15H6z M15 3v4h4 M9 11l6 6m0-6l-6 6",
  4: "M3 9V3h6m6 0h6v6m0 6v6h-6m-6 0H3v-6 M8 12h8m-4-4v8",
  5: "M3 3h18v18H3z M6 12h12m-9-3 3 3-3 3m6-6-3 3 3 3",
  6: "M2 12s4-7 10-7 10 7 10 7-4 7-10 7S2 12 2 12z M12 9a3 3 0 1 0 0 6 3 3 0 1 0 0-6z",
  7: "M12 3v18 M10 6C5 5 2 11 3 17c1 3 6 2 7 0z M14 6c5-1 8 5 7 11-1 3-6 2-7 0z",
  8: "M12 2a10 10 0 1 0 10 10M12 6v6h5M17 4h5m-2.5-2v4",
  9: "M3 5h8v14H3z M14 5h7v14h-7z M5 10h4m7 0h3M5 15h4m7 0h3",
  10: "M4 4h12l4 4v12H4zM8 9h5m-5 4h8m-8 4h5m3-13v4h4",
  11: "M3 3h12v12H3zM8 8h13v13H8z M10 13l2-2 3 3 2-1 2 2",
  12: "M3 4h18v5a3 3 0 0 0 0 6v5H3v-5a3 3 0 0 0 0-6z M12 7v2m0 2v2m0 2v2",
  13: "M3 20h18 M9 20C9 13 7 10 3 7c6 0 8 4 9 9 0-7 2-11 5-14-1 5-1 10-1 15 2-4 4-5 6-6-1 4-2 7-4 9",
  14: "M5 20 11 4h2l6 16M8 14h8 M2 6h3m-1.5-1.5v3M19 8h3",
  15: "M5 21v-7L13 4c2-2 6 0 6 3l3 3h-5l-3 4H9 M11 14v7h7m-2-14h.1",
  16: "M3 4h18v12H9l-5 4v-4H3z M9 8c1-3 7-2 6 1-1 2-3 1-3 3m0 2h.1",
  17: "M5 3h14m-14 18h14M7 3c0 4 2 6 5 9-3 3-5 5-5 9M17 3c0 4-2 6-5 9 3 3 5 5 5 9",
  18: "M3 5h4c6 0 5 14 11 14h3m-3-3 3 3-3 3M3 19h4c6 0 5-14 11-14h3m-3-3 3 3-3 3",
  19: "M2 11h20M5 11l2-6h10l2 6M5 14a3 3 0 1 0 6 0 3 3 0 1 0-6 0zm8 0a3 3 0 1 0 6 0 3 3 0 1 0-6 0zM11 14h2",
  20: "M2 8h20M5 8v12h14V8 M9 3l7 2-2 6-7-2z M9 16h6",
  21: "M4 5h16v16H4z M2 5h20M12 11l2 2-2 2-2-2zM8 18h8M7 2v3m10-3v3",
  22: "M5 6h14v12H5z M8 10h1m6 0h1m-6 4h4M12 3v3M3 21 21 3",
  23: "M5 7V3h14v4 M4 6h14v14H4z M8 13a4 4 0 1 0 1-3 M8 9v4h4 M12 10v3l2 1",
  24: "M4 4a2 2 0 1 0 4 0 2 2 0 1 0-4 0z M16 4a2 2 0 1 0 4 0 2 2 0 1 0-4 0z M2 12v-2l4-2 4 2m4 0 4-2 4 2v2 M7 12l5-2 5 2v4c0 3-2 5-5 6-3-1-5-3-5-6z M10 16l1.5 1.5 2.5-3",
  25: "M3 20h18M6 17v-4m6 4V9m6 8V4m-4 4 4-4 4 4",
  26: "M3 4h9l9 9-8 8-10-10z M7 8h.1 M10 14h7",
  28: "M3 12a9 9 0 0 1 16-6l2 3m0-5v5h-5 M21 12a9 9 0 0 1-16 6l-2-3m0 5v-5h5",
  30: "M2 12s4-6 10-6 10 6 10 6-4 6-10 6-10-6-10-6z M12 9v6m-3-3h6",
  33: "M12 3 3 20h18z M12 9v5m0 3h.1",
  34: "M4 8h16m-4-4 4 4-4 4M20 16H4m4-4-4 4 4 4",
  37: "M9 3v6m6-6v6M7 9h10v5a5 5 0 0 1-5 5v3M3 21 21 3",
};

export function drawHolographicCard(context, id, ring) {
  const ink = ["#59dfff", "#90baff", "#5687ff"][ring];
  const width = 192, height = 256;
  const glass = context.createLinearGradient(0, 0, width, height);
  glass.addColorStop(0, ink + "38");
  glass.addColorStop(0.5, "#16294d52");
  glass.addColorStop(1, ink + "48");
  context.beginPath();
  context.roundRect(12, 12, width - 24, height - 24, 12);
  context.fillStyle = glass;
  context.fill();
  context.strokeStyle = ink;
  context.shadowColor = ink;
  context.shadowBlur = 12;
  context.lineWidth = 2.4;
  context.stroke();

  const glow = context.createRadialGradient(96, 124, 3, 96, 124, 67);
  glow.addColorStop(0, ink + "55");
  glow.addColorStop(1, ink + "00");
  context.fillStyle = glow;
  context.fillRect(26, 55, 140, 140);
  context.shadowBlur = 0;
  context.strokeStyle = ink + "44";
  context.lineWidth = 1.1;
  for (let line = 0; line < 6; line++) {
    const y = 44 + line * 32;
    context.beginPath();
    context.moveTo(19, y);
    context.lineTo(39, y);
    context.lineTo(54, y + 12);
    context.lineTo(69, y + 12);
    context.moveTo(173, y + 21);
    context.lineTo(152, y + 21);
    context.lineTo(136, y + 10);
    context.stroke();
  }
  context.beginPath();
  context.arc(96, 124, 54, 0.15, 2.6);
  context.arc(96, 124, 54, 3.28, 5.72);
  context.stroke();

  context.save();
  context.translate(53, 81);
  context.scale(3.58, 3.58);
  context.strokeStyle = "#def8ff";
  context.lineWidth = 1.15;
  context.lineJoin = "round";
  context.lineCap = "round";
  context.shadowColor = ink;
  context.shadowBlur = 13;
  context.stroke(new Path2D(symbols[id]));
  context.restore();
  context.font = "700 12px monospace";
  context.fillStyle = ink;
  context.fillText(String(id).padStart(2, "0"), 26, 35);
}
