export interface GenerateImageInput {
  prompt: string;
  width: number;
  height: number;
  style: string;
}

export interface GenerateImageOutput {
  mime_type: string;
  content_base64: string;
  provider: "builtin";
}

function escapeXml(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

function bytesToBase64(bytes: Uint8Array): string {
  let binary = "";
  for (const byte of bytes) {
    binary += String.fromCharCode(byte);
  }
  return btoa(binary);
}

/** Deterministic SVG visual generator compatible with Cloudflare Workers runtime. */
export async function generateImageAsset(input: GenerateImageInput): Promise<GenerateImageOutput> {
  const encoder = new TextEncoder();
  const hashBuffer = await crypto.subtle.digest("SHA-256", encoder.encode(`${input.prompt}|${input.style}`));
  const digest = new Uint8Array(hashBuffer);

  const h1 = ((digest[0] ?? 180) * 360) / 256;
  const h2 = (h1 + 42 + ((digest[1] ?? 60) % 70)) % 360;
  const h3 = (h2 + 120) % 360;

  const w = input.width;
  const h = input.height;
  const cx1 = Math.round(w * (0.2 + ((digest[2] ?? 100) / 255) * 0.6));
  const cy1 = Math.round(h * (0.2 + ((digest[3] ?? 100) / 255) * 0.5));
  const r1 = Math.round(Math.min(w, h) * 0.34);

  const cx2 = Math.round(w * (0.15 + ((digest[4] ?? 180) / 255) * 0.7));
  const cy2 = Math.round(h * (0.35 + ((digest[5] ?? 140) / 255) * 0.5));
  const r2 = Math.round(Math.min(w, h) * 0.24);

  const shortPrompt = input.prompt.length > 68 ? `${input.prompt.slice(0, 65)}...` : input.prompt;
  const safePrompt = escapeXml(shortPrompt);
  const safeStyle = escapeXml(input.style);

  const svg = [
    `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}">`,
    "  <defs>",
    '    <linearGradient id="bg" x1="0%" y1="0%" x2="100%" y2="100%">',
    `      <stop offset="0%" stop-color="hsl(${h1.toFixed(0)}, 58%, 14%)"/>`,
    `      <stop offset="55%" stop-color="hsl(${h2.toFixed(0)}, 52%, 22%)"/>`,
    `      <stop offset="100%" stop-color="hsl(${h3.toFixed(0)}, 46%, 12%)"/>`,
    "    </linearGradient>",
    '    <radialGradient id="orb1" cx="50%" cy="50%" r="50%">',
    `      <stop offset="0%" stop-color="hsl(${h2.toFixed(0)}, 85%, 68%)" stop-opacity="0.72"/>`,
    `      <stop offset="100%" stop-color="hsl(${h2.toFixed(0)}, 85%, 68%)" stop-opacity="0"/>`,
    "    </radialGradient>",
    '    <radialGradient id="orb2" cx="50%" cy="50%" r="50%">',
    `      <stop offset="0%" stop-color="hsl(${h3.toFixed(0)}, 80%, 62%)" stop-opacity="0.58"/>`,
    `      <stop offset="100%" stop-color="hsl(${h3.toFixed(0)}, 80%, 62%)" stop-opacity="0"/>`,
    "    </radialGradient>",
    "  </defs>",
    `  <rect width="${w}" height="${h}" fill="url(#bg)"/>`,
    `  <circle cx="${cx1}" cy="${cy1}" r="${r1}" fill="url(#orb1)"/>`,
    `  <circle cx="${cx2}" cy="${cy2}" r="${r2}" fill="url(#orb2)"/>`,
    `  <path d="M 0 ${Math.round(h * 0.72)} Q ${Math.round(w * 0.35)} ${Math.round(h * 0.56)} ${Math.round(w * 0.7)} ${Math.round(h * 0.74)} T ${w} ${Math.round(h * 0.68)} L ${w} ${h} L 0 ${h} Z" fill="rgba(10,14,24,0.48)"/>`,
    `  <rect x="${Math.round(w * 0.06)}" y="${Math.round(h * 0.8)}" width="${Math.round(w * 0.88)}" height="${Math.round(h * 0.13)}" rx="14" fill="rgba(8,10,18,0.62)" stroke="rgba(255,255,255,0.14)"/>`,
    `  <text x="${Math.round(w * 0.085)}" y="${Math.round(h * 0.86)}" fill="#f8fafc" font-family="Inter, system-ui, sans-serif" font-size="${Math.max(16, Math.round(w * 0.022))}" font-weight="600">${safePrompt}</text>`,
    `  <text x="${Math.round(w * 0.085)}" y="${Math.round(h * 0.905)}" fill="#94a3b8" font-family="ui-monospace, monospace" font-size="${Math.max(12, Math.round(w * 0.015))}">${w}x${h} · ${safeStyle}</text>`,
    "</svg>",
  ].join("\n");

  return {
    mime_type: "image/svg+xml",
    content_base64: bytesToBase64(encoder.encode(svg)),
    provider: "builtin",
  };
}
