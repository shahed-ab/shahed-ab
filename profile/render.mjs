import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';
import * as simpleIcons from 'simple-icons';
import subsetFont from 'subset-font';

const __dirname = dirname(fileURLToPath(import.meta.url));
const rootDir = resolve(__dirname, '..');
const configPath = resolve(__dirname, 'config.json');
const githubDataPath = resolve(__dirname, 'data', 'github.json');
const cardsDir = resolve(__dirname, 'cards');

const config = JSON.parse(await readFile(configPath, 'utf8'));
const fontBuffer = await readFile(resolve(rootDir, config.fontPath));

// Load GitHub data if available; otherwise generate clearly labeled sample data.
let data;
if (existsSync(githubDataPath)) {
  data = JSON.parse(await readFile(githubDataPath, 'utf8'));
  data.isSample = false;
  console.log('Loaded live GitHub data from profile/data/github.json');
} else {
  data = buildSampleData(config);
  console.log('No profile/data/github.json found — using sample data (labeled on cards).');
}

// ---------------------------------------------------------------------------
// Helpers: deterministic PRNG, XML escaping, font subsetting, icons
// ---------------------------------------------------------------------------

function mulberry32(seed) {
  let a = seed >>> 0;
  return function () {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function escapeXml(str) {
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function shortHash(text) {
  return createHash('sha1').update(text).digest('hex').slice(0, 7);
}

function wrapText(text, maxChars) {
  const words = String(text).split(/\s+/);
  const lines = [];
  let line = '';
  for (const w of words) {
    if (!line) {
      line = w;
    } else if (line.length + 1 + w.length <= maxChars) {
      line += ' ' + w;
    } else {
      lines.push(line);
      line = w;
    }
  }
  if (line) lines.push(line);
  return lines;
}

function formatNumber(n) {
  return Number(n).toLocaleString('en-US');
}

function formatShortDate(isoDate) {
  if (!isoDate) return '—';
  const d = new Date(isoDate + 'T00:00:00Z');
  const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  return `${months[d.getUTCMonth()]} ${d.getUTCDate()}`;
}

function formatFullDateRange(start, end) {
  if (!start || !end) return 'no streak';
  const s = new Date(start + 'T00:00:00Z');
  const e = new Date(end + 'T00:00:00Z');
  const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  if (s.getUTCFullYear() === e.getUTCFullYear()) {
    if (start === end) return `${months[s.getUTCMonth()]} ${s.getUTCDate()}, ${s.getUTCFullYear()}`;
    return `${months[s.getUTCMonth()]} ${s.getUTCDate()} – ${months[e.getUTCMonth()]} ${e.getUTCDate()}`;
  }
  return `${months[s.getUTCMonth()]} ${s.getUTCDate()} '${String(s.getUTCFullYear()).slice(-2)} – ${months[e.getUTCMonth()]} ${e.getUTCDate()} '${String(e.getUTCFullYear()).slice(-2)}`;
}

const fontCache = new Map();
async function embedFontCss(chars) {
  // Ensure unique sorted string for caching
  const unique = [...new Set([...chars, ' ', '.', ',', '-', ':', '/', '0', '1', '2', '3', '4', '5', '6', '7', '8', '9'])].sort().join('');
  if (fontCache.has(unique)) return fontCache.get(unique);
  const subset = await subsetFont(fontBuffer, unique, { targetFormat: 'woff2' });
  const b64 = Buffer.from(subset).toString('base64');
  const css = `@font-face{font-family:'JetBrains Mono';font-style:normal;font-weight:400 700;font-display:block;src:url(data:font/woff2;base64,${b64}) format('woff2');}`;
  fontCache.set(unique, css);
  return css;
}

const CUSTOM_ICONS = {
  linkedin: {
    type: 'stroke',
    body: `<rect x="3" y="3" width="18" height="18" rx="3"/><line x1="8" y1="11" x2="8" y2="16"/><circle cx="8" cy="8" r="0.9" fill="currentColor" stroke="none"/><path d="M12 16v-5m0 2a2.5 2.5 0 0 1 5 0v3"/>`,
  },
  globe: {
    type: 'stroke',
    body: `<circle cx="12" cy="12" r="9"/><path d="M3.5 9h17M3.5 15h17"/><path d="M12 3a13 13 0 0 1 0 18a13 13 0 0 1 0-18"/>`,
  },
  mail: {
    type: 'stroke',
    body: `<rect x="3" y="5" width="18" height="14" rx="2"/><path d="m3.5 6.5 8.5 6.5 8.5-6.5"/>`,
  },
  link: {
    type: 'stroke',
    body: `<path d="M10 13a5 5 0 0 0 7.07 0l2.12-2.12a5 5 0 0 0-7.07-7.07L11 4.93"/><path d="M14 11a5 5 0 0 0-7.07 0l-2.12 2.12a5 5 0 0 0 7.07 7.07L13 19.07"/>`,
  },
  pin: {
    type: 'stroke',
    body: `<path d="M12 21s-6.5-5.6-6.5-10.5a6.5 6.5 0 1 1 13 0C18.5 15.4 12 21 12 21z"/><circle cx="12" cy="10.5" r="2.3"/>`,
  },
  repo: {
    type: 'stroke',
    body: `<path d="M4 19.5V5a2 2 0 0 1 2-2h14v18H6a2 2 0 0 1-2-2z"/><path d="M4 19a2 2 0 0 1 2-2h14"/><line x1="8.5" y1="8" x2="15.5" y2="8"/>`,
  },
  arrow: {
    type: 'stroke',
    body: `<path d="M7 17 17 7"/><path d="M8 7h9v9"/>`,
  },
  code: {
    type: 'stroke',
    body: `<path d="m8 7-5 5 5 5"/><path d="m16 7 5 5-5 5"/><line x1="14" y1="4" x2="10" y2="20"/>`,
  },
};

// Map slug -> simple-icons export
const iconBySlug = new Map();
for (const val of Object.values(simpleIcons)) {
  if (val && typeof val === 'object' && val.slug && val.path) {
    iconBySlug.set(val.slug, val);
  }
}

function renderIcon(slug, x, y, size, color) {
  const si = iconBySlug.get(slug);
  if (si) {
    const scale = size / 24;
    return `<g transform="translate(${x} ${y}) scale(${scale.toFixed(4)})"><path d="${si.path}" fill="${color}"/></g>`;
  }
  const custom = CUSTOM_ICONS[slug] || CUSTOM_ICONS.code;
  const scale = size / 24;
  return `<g transform="translate(${x} ${y}) scale(${scale.toFixed(4)})" fill="none" stroke="${color}" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${custom.body}</g>`;
}

// ---------------------------------------------------------------------------
// Sample Data Generator (used ONLY when profile/data/github.json is missing)
// ---------------------------------------------------------------------------

function buildSampleData(cfg) {
  const rand = mulberry32(20261220);
  const endDate = new Date('2026-12-20T00:00:00Z');
  const totalDays = 53 * 7;
  const startDate = new Date(endDate);
  startDate.setUTCDate(startDate.getUTCDate() - (totalDays - 1));

  const weeks = [];
  let totalContributions = 0;
  const allDays = [];
  let dayIdx = 0;

  // Create a nice realistic 18-day longest streak around Oct 2026 and 6-day current streak
  for (let w = 0; w < 53; w++) {
    const contributionDays = [];
    for (let d = 0; d < 7; d++) {
      const cur = new Date(startDate);
      cur.setUTCDate(startDate.getUTCDate() + dayIdx);
      const iso = cur.toISOString().slice(0, 10);

      let count = 0;
      const inLongest = dayIdx >= 282 && dayIdx <= 299; // 18 days
      const inCurrent = dayIdx >= totalDays - 6; // 6 days
      if (inLongest) {
        count = 2 + Math.floor(rand() * 7);
      } else if (inCurrent) {
        count = 1 + Math.floor(rand() * 5);
      } else if (rand() > 0.56) {
        count = 1 + Math.floor(Math.pow(rand(), 1.8) * 10);
      }

      let level = 'NONE';
      if (count >= 7) level = 'FOURTH_QUARTILE';
      else if (count >= 5) level = 'THIRD_QUARTILE';
      else if (count >= 3) level = 'SECOND_QUARTILE';
      else if (count >= 1) level = 'FIRST_QUARTILE';

      const day = {
        date: iso,
        contributionCount: count,
        contributionLevel: level,
        weekday: cur.getUTCDay(),
      };
      contributionDays.push(day);
      allDays.push(day);
      totalContributions += count;
      dayIdx += 1;
    }
    weeks.push({ contributionDays });
  }

  // Compute streaks from generated days
  let longest = { length: 0, start: null, end: null };
  let run = 0;
  let runStart = null;
  for (const day of allDays) {
    if (day.contributionCount > 0) {
      if (run === 0) runStart = day.date;
      run += 1;
      if (run > longest.length) longest = { length: run, start: runStart, end: day.date };
    } else {
      run = 0;
      runStart = null;
    }
  }
  let current = { length: 0, start: null, end: null };
  let idx = allDays.length - 1;
  while (idx >= 0 && allDays[idx].contributionCount > 0) {
    current.start = allDays[idx].date;
    current.end = current.end || allDays[idx].date;
    current.length += 1;
    idx -= 1;
  }

  return {
    isSample: true,
    stats: cfg.sampleData.stats,
    languages: cfg.sampleData.languages,
    calendar: {
      totalContributions,
      weeks,
    },
    streaks: { current, longest },
  };
}

// ---------------------------------------------------------------------------
// 5x7 Pixel Font (uppercase A-Z, 0-9, dash, space)
// ---------------------------------------------------------------------------

const PIXEL_FONT = {
  A: ['01110', '10001', '10001', '11111', '10001', '10001', '10001'],
  B: ['11110', '10001', '10001', '11110', '10001', '10001', '11110'],
  C: ['01110', '10001', '10000', '10000', '10000', '10001', '01110'],
  D: ['11100', '10010', '10001', '10001', '10001', '10010', '11100'],
  E: ['11111', '10000', '10000', '11110', '10000', '10000', '11111'],
  F: ['11111', '10000', '10000', '11110', '10000', '10000', '10000'],
  G: ['01110', '10001', '10000', '10111', '10001', '10001', '01110'],
  H: ['10001', '10001', '10001', '11111', '10001', '10001', '10001'],
  I: ['01110', '00100', '00100', '00100', '00100', '00100', '01110'],
  J: ['00111', '00010', '00010', '00010', '10010', '10010', '01100'],
  K: ['10001', '10010', '10100', '11000', '10100', '10010', '10001'],
  L: ['10000', '10000', '10000', '10000', '10000', '10000', '11111'],
  M: ['10001', '11011', '10101', '10101', '10001', '10001', '10001'],
  N: ['10001', '11001', '10101', '10011', '10001', '10001', '10001'],
  O: ['01110', '10001', '10001', '10001', '10001', '10001', '01110'],
  P: ['11110', '10001', '10001', '11110', '10000', '10000', '10000'],
  Q: ['01110', '10001', '10001', '10001', '10101', '10010', '01101'],
  R: ['11110', '10001', '10001', '11110', '10100', '10010', '10001'],
  S: ['01111', '10000', '10000', '01110', '00001', '00001', '11110'],
  T: ['11111', '00100', '00100', '00100', '00100', '00100', '00100'],
  U: ['10001', '10001', '10001', '10001', '10001', '10001', '01110'],
  V: ['10001', '10001', '10001', '10001', '10001', '01010', '00100'],
  W: ['10001', '10001', '10001', '10101', '10101', '11011', '10001'],
  X: ['10001', '10001', '01010', '00100', '01010', '10001', '10001'],
  Y: ['10001', '10001', '01010', '00100', '00100', '00100', '00100'],
  Z: ['11111', '00001', '00010', '00100', '01000', '10000', '11111'],
  '0': ['01110', '10001', '10011', '10101', '11001', '10001', '01110'],
  '1': ['00100', '01100', '00100', '00100', '00100', '00100', '01110'],
  '2': ['01110', '10001', '00001', '00110', '01000', '10000', '11111'],
  '3': ['11110', '00001', '00001', '01110', '00001', '00001', '11110'],
  '4': ['00010', '00110', '01010', '10010', '11111', '00010', '00010'],
  '5': ['11111', '10000', '10000', '11110', '00001', '00001', '11110'],
  '6': ['01110', '10000', '10000', '11110', '10001', '10001', '01110'],
  '7': ['11111', '00001', '00010', '00100', '01000', '01000', '01000'],
  '8': ['01110', '10001', '10001', '01110', '10001', '10001', '01110'],
  '9': ['01110', '10001', '10001', '01111', '00001', '00001', '01110'],
  '-': ['00000', '00000', '00000', '11111', '00000', '00000', '00000'],
  ' ': ['00000', '00000', '00000', '00000', '00000', '00000', '00000'],
};

// ---------------------------------------------------------------------------
// Photo -> 40x40 portrait grid with gradient background detection
// ---------------------------------------------------------------------------

async function loadPortraitGrid(photoPath, cropCfg) {
  const fullPath = resolve(rootDir, photoPath);
  const meta = await sharp(fullPath).metadata();
  const w = meta.width || 400;
  const h = meta.height || 400;

  const cropSize = Math.round(Math.min(w, h) * (cropCfg?.size ?? 0.44));
  const left = Math.max(0, Math.min(w - cropSize, Math.round(w * (cropCfg?.left ?? 0.28))));
  const top = Math.max(0, Math.min(h - cropSize, Math.round(h * (cropCfg?.top ?? 0.24))));

  const { data: raw } = await sharp(fullPath)
    .extract({ left, top, width: cropSize, height: cropSize })
    .resize(40, 40, { fit: 'cover' })
    .ensureAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });

  const G = 40;
  const px = (x, y) => {
    const i = (y * G + x) * 4;
    return [raw[i], raw[i + 1], raw[i + 2], raw[i + 3]];
  };

  // Sample left & right background columns (top half) to model horizontal gradient background
  const avgColor = (pts) => {
    const sum = pts.reduce((a, [r, g, b]) => [a[0] + r, a[1] + g, a[2] + b], [0, 0, 0]);
    return sum.map((v) => v / pts.length);
  };
  const leftSamples = [];
  const rightSamples = [];
  for (let y = 0; y < 14; y++) {
    for (let x = 0; x < 4; x++) leftSamples.push(px(x, y));
    for (let x = G - 4; x < G; x++) rightSamples.push(px(x, y));
  }
  const bgL = avgColor(leftSamples);
  const bgR = avgColor(rightSamples);

  const colorDist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
  const bgAt = (x) => {
    const t = x / (G - 1);
    return [
      bgL[0] * (1 - t) + bgR[0] * t,
      bgL[1] * (1 - t) + bgR[1] * t,
      bgL[2] * (1 - t) + bgR[2] * t,
    ];
  };

  // Initial background classification using gradient distance + chroma check (cool purple/cyan vs warm skin/neutral shirt)
  const isBg = Array.from({ length: G }, () => Array(G).fill(false));
  for (let y = 0; y < G; y++) {
    for (let x = 0; x < G; x++) {
      const c = px(x, y);
      if (c[3] < 32) {
        isBg[y][x] = true;
        continue;
      }
      const expected = bgAt(x);
      const dist = colorDist(c, expected);
      const coolBias = c[2] - c[0]; // purple/cyan bg has much higher blue than red
      if (dist < 48 && coolBias > 25) {
        isBg[y][x] = true;
      } else if (dist < 28) {
        isBg[y][x] = true;
      }
    }
  }

  // Flood-fill from outer border (top, left, right) so interior highlights are never erased
  const visited = Array.from({ length: G }, () => Array(G).fill(false));
  const queue = [];
  for (let x = 0; x < G; x++) {
    if (isBg[0][x]) { queue.push([x, 0]); visited[0][x] = true; }
  }
  for (let y = 0; y < G; y++) {
    if (isBg[y][0] && !visited[y][0]) { queue.push([0, y]); visited[y][0] = true; }
    if (isBg[y][G - 1] && !visited[y][G - 1]) { queue.push([G - 1, y]); visited[y][G - 1] = true; }
  }
  while (queue.length) {
    const [cx, cy] = queue.shift();
    for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      const nx = cx + dx;
      const ny = cy + dy;
      if (nx >= 0 && nx < G && ny >= 0 && ny < G && !visited[ny][nx] && isBg[ny][nx]) {
        visited[ny][nx] = true;
        queue.push([nx, ny]);
      }
    }
  }

  // Collect foreground luminances for percentile contrast stretch
  const lums = [];
  const rawLums = Array.from({ length: G }, () => Array(G).fill(null));
  for (let y = 0; y < G; y++) {
    for (let x = 0; x < G; x++) {
      if (visited[y][x]) continue;
      const [r, g, b] = px(x, y);
      const lum = 0.299 * r + 0.587 * g + 0.114 * b;
      rawLums[y][x] = lum;
      lums.push(lum);
    }
  }

  lums.sort((a, b) => a - b);
  const pLow = lums[Math.floor(lums.length * 0.04)] ?? 20;
  const pHigh = lums[Math.floor(lums.length * 0.96)] ?? 230;
  const span = Math.max(1, pHigh - pLow);

  const grid = [];
  for (let y = 0; y < G; y++) {
    const row = [];
    for (let x = 0; x < G; x++) {
      if (rawLums[y][x] === null) {
        row.push(-1); // empty background square
      } else {
        const norm = Math.max(0, Math.min(1, (rawLums[y][x] - pLow) / span));
        // Slight gamma curve to sharpen eyes, brows, and hair against skin
        row.push(Math.pow(norm, 0.95));
      }
    }
    grid.push(row);
  }
  return grid;
}

// ---------------------------------------------------------------------------
// Shared SVG shell & small badge helpers
// ---------------------------------------------------------------------------

function svgShell({ width, height, title, fontCss, styles, body, palette }) {
  return `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" role="img" aria-label="${escapeXml(title)}">
  <title>${escapeXml(title)}</title>
  <style>
    ${fontCss}
    text { font-family: 'JetBrains Mono', ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace; }
    ${styles}
    @media (prefers-reduced-motion: reduce) {
      *, *::before, *::after {
        animation: none !important;
        transition: none !important;
      }
    }
  </style>
  <rect x="0.5" y="0.5" width="${width - 1}" height="${height - 1}" rx="18" fill="${palette.card}" stroke="${palette.border}" stroke-width="1"/>
  ${body}
</svg>
`;
}

function sampleBadge(x, y, palette) {
  const label = 'Sample data';
  const w = 90;
  const h = 22;
  return `<g transform="translate(${x} ${y})">
    <rect width="${w}" height="${h}" rx="6" fill="${palette.squares[0]}" stroke="${palette.border}" stroke-width="1"/>
    <text x="${w / 2}" y="14.5" text-anchor="middle" font-size="10.5" fill="${palette.muted}">${label}</text>
  </g>`;
}

function sectionHeader(x, y, label, rightText, palette, width) {
  const sq = [0, 1, 2].map(
    (i) =>
      `<rect class="dot" x="${x + i * 11}" y="${y - 9.5}" width="8" height="8" rx="2" fill="${palette.squares[i + 2]}" style="animation-delay:${(i * 0.09).toFixed(2)}s"/>`
  ).join('');
  const right = rightText
    ? `<text x="${width - x}" y="${y}" text-anchor="end" font-size="12" fill="${palette.muted}">${escapeXml(rightText)}</text>`
    : '';
  return `${sq}<text x="${x + 40}" y="${y}" font-size="14" font-weight="700" fill="${palette.text}">${escapeXml(label)}</text>${right}`;
}

// ---------------------------------------------------------------------------
// 1. HEADER CARD (1280 x 420)
// ---------------------------------------------------------------------------

async function renderHeader(mode, palette, portraitGrid) {
  const W = 1280;
  const H = 420;
  const name = config.headerName.toUpperCase().slice(0, 8);
  const role = config.role;
  const location = config.location;
  const tag = `@${config.username} · main`;

  const chars = name + role + location + tag;
  const fontCss = await embedFontCss(chars);

  // Left: 40x40 portrait grid
  const pStep = 8.4;
  const pSq = 7.0;
  const pRx = 1.6;
  const pOx = 46;
  const pOy = Math.round((H - (40 * pStep - (pStep - pSq))) / 2);

  const portraitRects = [];
  for (let y = 0; y < 40; y++) {
    for (let x = 0; x < 40; x++) {
      const val = portraitGrid[y][x];
      const rx = (pOx + x * pStep).toFixed(1);
      const ry = (pOy + y * pStep).toFixed(1);
      if (val < 0) {
        portraitRects.push(
          `<rect class="pb" x="${rx}" y="${ry}" width="${pSq}" height="${pSq}" rx="${pRx}" fill="${palette.squares[0]}"/>`
        );
      } else {
        // Flip mapping between light and dark so portrait always reads as a face!
        // Light mode: dark pixels -> portrait[6] (deepest blue), light skin -> portrait[0] (light blue)
        // Dark mode: dark pixels -> portrait[0] (deep navy), light skin -> portrait[6] (bright ice blue)
        const idx =
          mode === 'light'
            ? Math.min(6, Math.max(0, Math.round((1 - val) * 6)))
            : Math.min(6, Math.max(0, Math.round(val * 6)));
        const delay = ((x + y) * 0.015).toFixed(2);
        portraitRects.push(
          `<rect class="pp" x="${rx}" y="${ry}" width="${pSq}" height="${pSq}" rx="${pRx}" fill="${palette.portrait[idx]}" style="animation-delay:${delay}s"/>`
        );
      }
    }
  }

  // Right: 5x7 pixel font name on a contribution-style square grid
  const cols = name.length * 5 + Math.max(0, name.length - 1) + 4; // 2-col padding each side
  const rows = 11; // 2-row padding top & bottom
  const availW = 796;
  const step = Math.min(22, availW / cols);
  const sq = +(step * 0.84).toFixed(2);
  const rx = +(sq * 0.2).toFixed(2);
  const nOx = 434 + (availW - (cols * step - (step - sq))) / 2;
  const nOy = 82 + (220 - (rows * step - (step - sq))) / 2;

  const isNameCell = Array.from({ length: rows }, () => Array(cols).fill(false));
  for (let i = 0; i < name.length; i++) {
    const ch = name[i];
    const glyph = PIXEL_FONT[ch] || PIXEL_FONT[' '];
    const colStart = 2 + i * 6;
    for (let gy = 0; gy < 7; gy++) {
      for (let gx = 0; gx < 5; gx++) {
        if (glyph[gy][gx] === '1') {
          isNameCell[gy + 2][colStart + gx] = true;
        }
      }
    }
  }

  const rand = mulberry32(1337);
  const gridRects = [];
  const nameRects = [];
  for (let y = 0; y < rows; y++) {
    for (let x = 0; x < cols; x++) {
      const gx = (nOx + x * step).toFixed(1);
      const gy = (nOy + y * step).toFixed(1);
      const r = rand();
      // Background contribution level (0 mostly, occasional 1-2)
      const bgLevel = r > 0.88 ? 2 : r > 0.66 ? 1 : 0;
      const bgFill = palette.squares[bgLevel];
      if (isNameCell[y][x]) {
        // Underlying square starts as random contribution graph
        gridRects.push(
          `<rect x="${gx}" y="${gy}" width="${sq}" height="${sq}" rx="${rx}" fill="${bgFill}"/>`
        );
        // Name square pops in left-to-right over it!
        const delay = (0.35 + x * 0.032 + y * 0.014).toFixed(2);
        const shade = y < 5 ? palette.squares[4] : palette.squares[3];
        nameRects.push(
          `<rect class="nm" x="${gx}" y="${gy}" width="${sq}" height="${sq}" rx="${rx}" fill="${shade}" style="animation-delay:${delay}s"/>`
        );
      } else {
        gridRects.push(
          `<rect class="bg" x="${gx}" y="${gy}" width="${sq}" height="${sq}" rx="${rx}" fill="${bgFill}" style="animation-delay:${(rand() * 0.4).toFixed(2)}s"/>`
        );
      }
    }
  }

  const gridW = Math.ceil(cols * step);
  const gridH = Math.ceil(rows * step);
  const sheenColor = mode === 'light' ? '#FFFFFF' : '#DDEEFF';

  const body = `
    <defs>
      <clipPath id="nameArea">
        <rect x="${nOx.toFixed(1)}" y="${nOy.toFixed(1)}" width="${gridW}" height="${gridH}" rx="4"/>
      </clipPath>
      <linearGradient id="sheenGrad" x1="0" y1="0" x2="1" y2="0">
        <stop offset="0%" stop-color="${sheenColor}" stop-opacity="0"/>
        <stop offset="50%" stop-color="${sheenColor}" stop-opacity="${mode === 'light' ? '0.42' : '0.32'}"/>
        <stop offset="100%" stop-color="${sheenColor}" stop-opacity="0"/>
      </linearGradient>
    </defs>

    <!-- Portrait frame -->
    <g>${portraitRects.join('')}</g>

    <!-- Top-right handle -->
    <text x="${W - 44}" y="52" text-anchor="end" font-size="13" fill="${palette.muted}">${escapeXml(tag)}</text>

    <!-- Vertical subtle divider -->
    <line x1="408" y1="46" x2="408" y2="${H - 46}" stroke="${palette.border}" stroke-width="1"/>

    <!-- Name pixel grid -->
    <g>${gridRects.join('')}</g>
    <g>${nameRects.join('')}</g>
    <g clip-path="url(#nameArea)">
      <rect class="sheen" x="${(nOx - 180).toFixed(1)}" y="${(nOy - 10).toFixed(1)}" width="160" height="${gridH + 20}" fill="url(#sheenGrad)" transform="skewX(-18)"/>
    </g>

    <!-- Role & location -->
    <text class="meta" x="434" y="330" font-size="18.5" font-weight="700" fill="${palette.text}">${escapeXml(role)}</text>
    ${renderIcon('pin', 432, 353, 17, palette.squares[3])}
    <text class="meta" x="456" y="366" font-size="14.5" fill="${palette.muted}" style="animation-delay:0.15s">${escapeXml(location)}</text>
  `;

  const styles = `
    .pb { opacity: 0.55; }
    .pp {
      transform-box: fill-box;
      transform-origin: center;
      animation: ppPop 14s ease-in-out infinite backwards;
    }
    @keyframes ppPop {
      0% { opacity: 0; transform: scale(0.2); }
      5% { opacity: 1; transform: scale(1.06); }
      8%, 84% { opacity: 1; transform: scale(1); }
      92%, 100% { opacity: 0; transform: scale(0.25); }
    }
    .nm {
      transform-box: fill-box;
      transform-origin: center;
      animation: nmLight 14s ease-in-out infinite backwards;
    }
    @keyframes nmLight {
      0%, 4% { opacity: 0; transform: scale(0.35); }
      9% { opacity: 1; transform: scale(1.08); }
      12%, 82% { opacity: 1; transform: scale(1); }
      90%, 100% { opacity: 0; transform: scale(0.35); }
    }
    .bg {
      animation: bgFade 14s ease-in-out infinite backwards;
    }
    @keyframes bgFade {
      0% { opacity: 0.35; }
      6%, 84% { opacity: 1; }
      94%, 100% { opacity: 0.35; }
    }
    .sheen {
      opacity: 0;
      animation: sheenSweep 14s linear infinite;
    }
    @keyframes sheenSweep {
      0%, 24% { transform: translateX(0) skewX(-18deg); opacity: 0; }
      28% { opacity: 1; }
      46% { transform: translateX(${gridW + 320}px) skewX(-18deg); opacity: 1; }
      48%, 100% { transform: translateX(${gridW + 320}px) skewX(-18deg); opacity: 0; }
    }
    .meta {
      animation: metaIn 14s ease-out infinite backwards;
    }
    @keyframes metaIn {
      0%, 8% { opacity: 0; transform: translateY(6px); }
      14%, 84% { opacity: 1; transform: translateY(0); }
      92%, 100% { opacity: 0; transform: translateY(4px); }
    }
  `;

  return svgShell({
    width: W,
    height: H,
    title: `${config.fullName} — ${role}`,
    fontCss,
    styles,
    body,
    palette,
  });
}

// ---------------------------------------------------------------------------
// 2. ABOUT CARD (git log --graph, 1280 x 272)
// ---------------------------------------------------------------------------

async function renderAbout(mode, palette) {
  const W = 1280;
  const rows = config.about;
  const rowH = 44;
  const startY = 88;
  const H = startY + rows.length * rowH + 22;

  const entries = rows.map((r, i) => ({
    hash: shortHash(`${r.message}|${r.date}`),
    message: r.message,
    date: r.date,
    isHead: i === 0,
  }));

  const textBag =
    'git log --graph --oneline (HEAD -> main) ' +
    entries.map((e) => `${e.hash} ${e.message} ${e.date}`).join(' ') +
    `${entries.length} commits`;
  const fontCss = await embedFontCss(textBag);

  const gx = 54;
  const lastY = startY + (entries.length - 1) * rowH;

  const lineLen = Math.max(1, lastY - startY);
  const rowsSvg = entries
    .map((e, i) => {
      const y = startY + i * rowH;
      const delay = (0.15 + i * 0.24).toFixed(2);
      const nodeFill = e.isHead ? palette.squares[3] : palette.card;
      const nodeStroke = e.isHead ? palette.squares[4] : palette.squares[2];
      const headTag = e.isHead
        ? `<tspan fill="${palette.squares[3]}" font-weight="700"> (HEAD -&gt; main)</tspan>`
        : '';
      return `
        <g class="commit" style="animation-delay:${delay}s">
          <rect x="${gx - 6}" y="${y - 6}" width="12" height="12" rx="3" fill="${nodeFill}" stroke="${nodeStroke}" stroke-width="2"/>
          <text x="86" y="${y + 4.5}" font-size="13.5" fill="${palette.squares[3]}" font-weight="700">${escapeXml(e.hash)}</text>
          <text x="164" y="${y + 4.5}" font-size="14" fill="${palette.text}">${headTag}${e.isHead ? '  ' : ''}${escapeXml(e.message)}</text>
          <text x="${W - 44}" y="${y + 4.5}" text-anchor="end" font-size="12.5" fill="${palette.muted}">${escapeXml(e.date)}</text>
        </g>`;
    })
    .join('');

  const body = `
    ${sectionHeader(40, 44, 'git log --graph --oneline', `${entries.length} commits`, palette, W)}
    <line x1="40" y1="60" x2="${W - 40}" y2="60" stroke="${palette.border}" stroke-width="1"/>
    <line class="branch" x1="${gx}" y1="${startY}" x2="${gx}" y2="${lastY}" stroke="${palette.squares[2]}" stroke-width="2.5" stroke-linecap="round" stroke-dasharray="${lineLen}" stroke-dashoffset="0"/>
    ${rowsSvg}
  `;

  const styles = `
    .dot { animation: dotPop 12s ease-in-out infinite backwards; transform-box: fill-box; transform-origin: center; }
    @keyframes dotPop {
      0% { opacity: 0; transform: scale(0.2); }
      6%, 86% { opacity: 1; transform: scale(1); }
      95%, 100% { opacity: 0; transform: scale(0.2); }
    }
    .branch {
      animation: drawBranch 12s ease-in-out infinite;
    }
    @keyframes drawBranch {
      0% { stroke-dashoffset: ${lineLen}; opacity: 0.4; }
      14%, 84% { stroke-dashoffset: 0; opacity: 1; }
      94%, 100% { stroke-dashoffset: ${lineLen}; opacity: 0.4; }
    }
    .commit {
      animation: commitIn 12s ease-out infinite backwards;
    }
    @keyframes commitIn {
      0% { opacity: 0; transform: translateX(-10px); }
      7%, 84% { opacity: 1; transform: translateX(0); }
      93%, 100% { opacity: 0; transform: translateX(-6px); }
    }
  `;

  return svgShell({
    width: W,
    height: H,
    title: 'About me — git log',
    fontCss,
    styles,
    body,
    palette,
  });
}

// ---------------------------------------------------------------------------
// 3. STACK CARD (8 square tiles per row, flipping in, 1280 x 350)
// ---------------------------------------------------------------------------

async function renderStack(mode, palette) {
  const W = 1280;
  const cols = 8;
  const gap = 16;
  const padX = 40;
  const tileW = (W - padX * 2 - gap * (cols - 1)) / cols; // 136px
  const tileH = 114;
  const rowsCount = Math.ceil(config.stack.length / cols);
  const startY = 80;
  const H = startY + rowsCount * tileH + (rowsCount - 1) * gap + 36;

  const textBag = `stack ${config.stack.length} tools ` + config.stack.map((s) => s.name).join(' ');
  const fontCss = await embedFontCss(textBag);

  const tiles = config.stack
    .map((item, i) => {
      const col = i % cols;
      const row = Math.floor(i / cols);
      const x = padX + col * (tileW + gap);
      const y = startY + row * (tileH + gap);
      const delay = (0.08 + col * 0.08 + row * 0.22).toFixed(2);
      const iconFill = palette.squares[4];
      return `
        <g class="tile" style="animation-delay:${delay}s">
          <rect x="${x.toFixed(1)}" y="${y.toFixed(1)}" width="${tileW.toFixed(1)}" height="${tileH}" rx="12" fill="${palette.squares[0]}" stroke="${palette.border}" stroke-width="1"/>
          <rect x="${(x + tileW / 2 - 22).toFixed(1)}" y="${(y + 20).toFixed(1)}" width="44" height="44" rx="10" fill="${palette.card}" stroke="${palette.border}" stroke-width="1"/>
          ${renderIcon(item.icon, +(x + tileW / 2 - 12).toFixed(1), y + 30, 24, iconFill)}
          <text x="${(x + tileW / 2).toFixed(1)}" y="${y + 89}" text-anchor="middle" font-size="12.5" font-weight="600" fill="${palette.text}">${escapeXml(item.name)}</text>
        </g>`;
    })
    .join('');

  const body = `
    ${sectionHeader(40, 44, 'stack', `${config.stack.length} tools`, palette, W)}
    <line x1="40" y1="60" x2="${W - 40}" y2="60" stroke="${palette.border}" stroke-width="1"/>
    ${tiles}
  `;

  const styles = `
    .dot { animation: dotPop 12s ease-in-out infinite backwards; transform-box: fill-box; transform-origin: center; }
    @keyframes dotPop {
      0% { opacity: 0; transform: scale(0.2); }
      6%, 86% { opacity: 1; transform: scale(1); }
      95%, 100% { opacity: 0; transform: scale(0.2); }
    }
    .tile {
      transform-box: fill-box;
      transform-origin: center;
      animation: tileFlip 12s cubic-bezier(0.22, 1, 0.36, 1) infinite backwards;
    }
    @keyframes tileFlip {
      0% { opacity: 0; transform: scaleX(0.05) scaleY(0.92); }
      7% { opacity: 1; transform: scaleX(1.03) scaleY(1); }
      10%, 84% { opacity: 1; transform: scaleX(1) scaleY(1); }
      92%, 100% { opacity: 0; transform: scaleX(0.05) scaleY(0.92); }
    }
  `;

  return svgShell({
    width: W,
    height: H,
    title: 'Tech stack',
    fontCss,
    styles,
    body,
    palette,
  });
}

// ---------------------------------------------------------------------------
// 4. STATS CARD (half width, 630 x 350, stacked dropping blocks, log scale)
// ---------------------------------------------------------------------------

async function renderStats(mode, palette) {
  const W = 630;
  const H = 350;
  const s = data.stats;
  const items = [
    { label: 'Commits', value: s.commits },
    { label: 'PRs', value: s.prs },
    { label: 'Issues', value: s.issues },
    { label: 'Stars', value: s.stars },
    { label: 'Repos', value: s.repos },
  ];

  const textBag =
    'stats log scale Sample data ' +
    items.map((i) => `${i.label} ${formatNumber(i.value)}`).join(' ');
  const fontCss = await embedFontCss(textBag);

  const maxVal = Math.max(10, ...items.map((i) => i.value));
  const maxLog = Math.log10(maxVal + 1);
  const maxBlocks = 11;
  const blockW = 62;
  const blockH = 14;
  const blockGap = 4;
  const baseY = 294;
  const padX = 48;
  const colSpan = (W - padX * 2) / items.length;

  const towers = items
    .map((item, idx) => {
      const cx = padX + colSpan * idx + colSpan / 2;
      const x = cx - blockW / 2;
      const height =
        item.value <= 0
          ? 0
          : Math.max(2, Math.min(maxBlocks, Math.round((Math.log10(item.value + 1) / maxLog) * maxBlocks)));

      const blocks = [];
      for (let b = 0; b < height; b++) {
        const by = baseY - (b + 1) * (blockH + blockGap);
        const shadeIdx = Math.min(4, 1 + Math.floor((b / Math.max(1, height - 1)) * 3));
        const fill = palette.squares[shadeIdx];
        const delay = (0.06 + idx * 0.14 + b * 0.055).toFixed(2);
        blocks.push(
          `<rect class="blk" x="${x.toFixed(1)}" y="${by}" width="${blockW}" height="${blockH}" rx="3.5" fill="${fill}" style="animation-delay:${delay}s"/>`
        );
      }

      // Faint empty slot behind tower baseline
      const ghost = [];
      for (let b = 0; b < maxBlocks; b++) {
        const by = baseY - (b + 1) * (blockH + blockGap);
        ghost.push(
          `<rect x="${x.toFixed(1)}" y="${by}" width="${blockW}" height="${blockH}" rx="3.5" fill="${palette.squares[0]}" opacity="0.48"/>`
        );
      }

      const numY = baseY - height * (blockH + blockGap) - 10;
      const numDelay = (0.14 + idx * 0.14 + height * 0.055).toFixed(2);
      return `
        <g>
          ${ghost.join('')}
          ${blocks.join('')}
          <text class="num" x="${cx.toFixed(1)}" y="${numY}" text-anchor="middle" font-size="16" font-weight="700" fill="${palette.text}" style="animation-delay:${numDelay}s">${formatNumber(item.value)}</text>
          <text x="${cx.toFixed(1)}" y="${baseY + 24}" text-anchor="middle" font-size="12.5" fill="${palette.muted}">${item.label}</text>
        </g>`;
    })
    .join('');

  const body = `
    ${sectionHeader(32, 42, 'stats', data.isSample ? '' : 'log scale', palette, W)}
    ${data.isSample ? sampleBadge(W - 122, 26, palette) : ''}
    <line x1="32" y1="58" x2="${W - 32}" y2="58" stroke="${palette.border}" stroke-width="1"/>
    <line x1="38" y1="${baseY}" x2="${W - 38}" y2="${baseY}" stroke="${palette.border}" stroke-width="1.5"/>
    ${towers}
  `;

  const styles = `
    .dot { animation: dotPop 12s ease-in-out infinite backwards; transform-box: fill-box; transform-origin: center; }
    @keyframes dotPop {
      0% { opacity: 0; transform: scale(0.2); }
      6%, 86% { opacity: 1; transform: scale(1); }
      95%, 100% { opacity: 0; transform: scale(0.2); }
    }
    .blk {
      animation: dropBlock 12s cubic-bezier(0.22, 1, 0.36, 1) infinite backwards;
    }
    @keyframes dropBlock {
      0% { opacity: 0; transform: translateY(-28px); }
      5% { opacity: 1; transform: translateY(2px); }
      7%, 84% { opacity: 1; transform: translateY(0); }
      92%, 100% { opacity: 0; transform: translateY(14px); }
    }
    .num {
      animation: numPop 12s ease-out infinite backwards;
    }
    @keyframes numPop {
      0% { opacity: 0; transform: translateY(-8px); }
      6%, 84% { opacity: 1; transform: translateY(0); }
      92%, 100% { opacity: 0; transform: translateY(-6px); }
    }
  `;

  return svgShell({
    width: W,
    height: H,
    title: `GitHub stats — ${items.map((i) => `${i.label}: ${i.value}`).join(', ')}`,
    fontCss,
    styles,
    body,
    palette,
  });
}

// ---------------------------------------------------------------------------
// 5. LANGUAGES CARD (half width, 630 x 350, 10x10 grid where 1 square = 1%)
// ---------------------------------------------------------------------------

function allocate100(langs) {
  const top = langs.slice(0, 5);
  const totalPct = top.reduce((a, l) => a + l.percent, 0);
  if (totalPct <= 0) return [];
  const normalized = top.map((l) => ({
    name: l.name,
    color: l.color || config.languageColors[l.name] || config.languageColors.Other,
    exact: (l.percent / totalPct) * 100,
  }));
  const floored = normalized.map((l) => ({ ...l, count: Math.floor(l.exact), rem: l.exact - Math.floor(l.exact) }));
  let remaining = 100 - floored.reduce((a, l) => a + l.count, 0);
  floored.sort((a, b) => b.rem - a.rem);
  for (let i = 0; i < remaining; i++) floored[i % floored.length].count += 1;
  return floored.sort((a, b) => b.count - a.count).filter((l) => l.count > 0);
}

async function renderLanguages(mode, palette) {
  const W = 630;
  const H = 350;
  const allocated = allocate100(data.languages);
  const textBag =
    'languages 10x10 grid Sample data ' +
    allocated.map((l) => `${l.name} ${l.count}%`).join(' ');
  const fontCss = await embedFontCss(textBag);

  const cells = [];
  for (const l of allocated) {
    for (let i = 0; i < l.count; i++) cells.push(l.color);
  }
  while (cells.length < 100) cells.push(palette.squares[0]);

  const gOx = 38;
  const gOy = 82;
  const sq = 20;
  const gap = 4;

  const rects = [];
  for (let i = 0; i < 100; i++) {
    const r = Math.floor(i / 10);
    const c = i % 10;
    const x = gOx + c * (sq + gap);
    const y = gOy + r * (sq + gap);
    const delay = (0.04 + i * 0.016).toFixed(2);
    rects.push(
      `<rect x="${x}" y="${y}" width="${sq}" height="${sq}" rx="4" fill="${palette.squares[0]}" opacity="0.5"/>` +
        `<rect class="lsq" x="${x}" y="${y}" width="${sq}" height="${sq}" rx="4" fill="${cells[i]}" style="animation-delay:${delay}s"/>`
    );
  }

  const legX = 312;
  const legY = 104;
  const legend = allocated
    .map((l, i) => {
      const y = legY + i * 44;
      const delay = (0.2 + i * 0.14).toFixed(2);
      const barW = Math.max(8, Math.round((l.count / 100) * 268));
      return `
        <g class="leg" style="animation-delay:${delay}s">
          <rect x="${legX}" y="${y}" width="14" height="14" rx="3.5" fill="${l.color}"/>
          <text x="${legX + 24}" y="${y + 12}" font-size="14" font-weight="600" fill="${palette.text}">${escapeXml(l.name)}</text>
          <text x="${W - 42}" y="${y + 12}" text-anchor="end" font-size="14" font-weight="700" fill="${palette.text}">${l.count}%</text>
          <rect x="${legX}" y="${y + 22}" width="276" height="5" rx="2.5" fill="${palette.squares[0]}"/>
          <rect x="${legX}" y="${y + 22}" width="${barW}" height="5" rx="2.5" fill="${l.color}"/>
        </g>`;
    })
    .join('');

  const body = `
    ${sectionHeader(32, 42, 'languages', data.isSample ? '' : '1 sq = 1%', palette, W)}
    ${data.isSample ? sampleBadge(W - 122, 26, palette) : ''}
    <line x1="32" y1="58" x2="${W - 32}" y2="58" stroke="${palette.border}" stroke-width="1"/>
    ${rects.join('')}
    ${legend}
  `;

  const styles = `
    .dot { animation: dotPop 12s ease-in-out infinite backwards; transform-box: fill-box; transform-origin: center; }
    @keyframes dotPop {
      0% { opacity: 0; transform: scale(0.2); }
      6%, 86% { opacity: 1; transform: scale(1); }
      95%, 100% { opacity: 0; transform: scale(0.2); }
    }
    .lsq {
      transform-box: fill-box;
      transform-origin: center;
      animation: langPop 12s ease-out infinite backwards;
    }
    @keyframes langPop {
      0% { opacity: 0; transform: scale(0.15); }
      4% { opacity: 1; transform: scale(1.08); }
      7%, 84% { opacity: 1; transform: scale(1); }
      92%, 100% { opacity: 0; transform: scale(0.2); }
    }
    .leg {
      animation: legIn 12s ease-out infinite backwards;
    }
    @keyframes legIn {
      0% { opacity: 0; transform: translateX(8px); }
      6%, 84% { opacity: 1; transform: translateX(0); }
      93%, 100% { opacity: 0; transform: translateX(6px); }
    }
  `;

  return svgShell({
    width: W,
    height: H,
    title: `Top languages — ${allocated.map((l) => `${l.name} ${l.count}%`).join(', ')}`,
    fontCss,
    styles,
    body,
    palette,
  });
}

// ---------------------------------------------------------------------------
// 6. STREAK CARD (1280 x 320, full year graph + longest streak animation)
// ---------------------------------------------------------------------------

function levelToIndex(level) {
  switch (level) {
    case 'FOURTH_QUARTILE': return 4;
    case 'THIRD_QUARTILE': return 3;
    case 'SECOND_QUARTILE': return 2;
    case 'FIRST_QUARTILE': return 1;
    default: return 0;
  }
}

async function renderStreak(mode, palette) {
  const W = 1280;
  const H = 330;
  const { calendar, streaks } = data;
  const weeks = calendar.weeks.slice(-53);
  const longest = streaks.longest;
  const current = streaks.current;

  const totalStr = formatNumber(calendar.totalContributions);
  const curStr = formatNumber(current.length);
  const longStr = formatNumber(longest.length);
  const curRange = formatFullDateRange(current.start, current.end);
  const longRange = formatFullDateRange(longest.start, longest.end);
  const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

  const textBag =
    `contributions & streak Sample data Total Current Longest days Less More M W F past 12 months ` +
    `${totalStr} ${curStr} ${longStr} ${curRange} ${longRange} ` +
    months.join(' ');
  const fontCss = await embedFontCss(textBag);

  const gOx = 68;
  const gOy = 114;
  const sq = 12.8;
  const gap = 3.0;
  const step = sq + gap;

  const streakRects = [];
  const baseRects = [];
  const monthLabels = [];
  let lastMonth = -1;

  // Determine ordered list of dates in the longest streak
  const streakDates = [];
  weeks.forEach((week, wi) => {
    const firstDay = week.contributionDays[0];
    if (firstDay) {
      const m = new Date(firstDay.date + 'T00:00:00Z').getUTCMonth();
      if (m !== lastMonth && wi < weeks.length - 1) {
        monthLabels.push(
          `<text x="${(gOx + wi * step).toFixed(1)}" y="${gOy - 10}" font-size="11" fill="${palette.muted}">${months[m]}</text>`
        );
        lastMonth = m;
      }
    }
    week.contributionDays.forEach((day, di) => {
      const x = gOx + wi * step;
      const y = gOy + di * step;
      const lvl = levelToIndex(day.contributionLevel);
      const delay = (0.04 + wi * 0.015 + di * 0.01).toFixed(2);
      baseRects.push(
        `<rect class="gd" x="${x.toFixed(1)}" y="${y.toFixed(1)}" width="${sq}" height="${sq}" rx="2.6" fill="${palette.squares[lvl]}" style="animation-delay:${delay}s"/>`
      );
      if (longest.start && longest.end && day.date >= longest.start && day.date <= longest.end) {
        streakDates.push({ x, y, date: day.date });
      }
    });
  });

  streakDates.sort((a, b) => a.date.localeCompare(b.date));
  streakDates.forEach((cell, i) => {
    const delay = (1.1 + i * 0.09).toFixed(2);
    streakRects.push(
      `<rect class="sk" x="${(cell.x - 0.8).toFixed(1)}" y="${(cell.y - 0.8).toFixed(1)}" width="${(sq + 1.6).toFixed(1)}" height="${(sq + 1.6).toFixed(1)}" rx="3" fill="${palette.squares[4]}" stroke="${mode === 'light' ? '#07225A' : '#EBF4FF'}" stroke-width="1.2" style="animation-delay:${delay}s"/>`
    );
  });

  const dayLabels = [
    { row: 1, label: 'M' },
    { row: 3, label: 'W' },
    { row: 5, label: 'F' },
  ]
    .map(
      (d) =>
        `<text x="${gOx - 12}" y="${(gOy + d.row * step + 10).toFixed(1)}" text-anchor="end" font-size="11" fill="${palette.muted}">${d.label}</text>`
    )
    .join('');

  const legendY = gOy + 7 * step + 14;
  const legendSwatches = palette.squares
    .map(
      (c, i) =>
        `<rect x="${gOx + 38 + i * 16}" y="${legendY}" width="12" height="12" rx="2.5" fill="${c}"/>`
    )
    .join('');

  const rx = 956;
  const statsPanel = `
    <line x1="928" y1="78" x2="928" y2="${H - 30}" stroke="${palette.border}" stroke-width="1"/>

    <g class="st" style="animation-delay:0.25s">
      <text x="${rx}" y="100" font-size="12" fill="${palette.muted}">Total contributions</text>
      <text x="${rx}" y="130" font-size="28" font-weight="700" fill="${palette.text}">${totalStr}</text>
      <text x="${rx}" y="148" font-size="11.5" fill="${palette.muted}">past 12 months</text>
    </g>

    <line x1="${rx}" y1="164" x2="${W - 40}" y2="164" stroke="${palette.border}" stroke-width="1"/>

    <g class="st" style="animation-delay:0.4s">
      <text x="${rx}" y="186" font-size="12" fill="${palette.muted}">Current streak</text>
      <text x="${rx}" y="213" font-size="22" font-weight="700" fill="${palette.text}">${curStr} <tspan font-size="13" font-weight="400" fill="${palette.muted}">days</tspan></text>
      <text x="${rx}" y="230" font-size="11.5" fill="${palette.muted}">${escapeXml(curRange)}</text>
    </g>

    <line x1="${rx}" y1="242" x2="${W - 40}" y2="242" stroke="${palette.border}" stroke-width="1"/>

    <g class="st" style="animation-delay:0.55s">
      <text x="${rx}" y="264" font-size="12" fill="${palette.squares[3]}" font-weight="700">Longest streak</text>
      <text x="${rx}" y="291" font-size="22" font-weight="700" fill="${palette.squares[4]}">${longStr} <tspan font-size="13" font-weight="400" fill="${palette.muted}">days</tspan></text>
      <text x="${rx}" y="308" font-size="11.5" fill="${palette.muted}">${escapeXml(longRange)}</text>
    </g>
  `;

  const body = `
    ${sectionHeader(40, 44, 'contributions & streak', data.isSample ? '' : `${totalStr} total`, palette, W)}
    ${data.isSample ? sampleBadge(W - 130, 26, palette) : ''}
    <line x1="40" y1="60" x2="${W - 40}" y2="60" stroke="${palette.border}" stroke-width="1"/>
    ${monthLabels.join('')}
    ${dayLabels}
    ${baseRects.join('')}
    ${streakRects.join('')}
    <text x="${gOx}" y="${legendY + 10}" font-size="11" fill="${palette.muted}">Less</text>
    ${legendSwatches}
    <text x="${gOx + 38 + 5 * 16 + 4}" y="${legendY + 10}" font-size="11" fill="${palette.muted}">More</text>
    ${longest.length > 0 ? `<rect x="${gOx + 200}" y="${legendY}" width="12" height="12" rx="2.5" fill="${palette.squares[4]}" stroke="${mode === 'light' ? '#07225A' : '#EBF4FF'}" stroke-width="1.2"/><text x="${gOx + 218}" y="${legendY + 10}" font-size="11" fill="${palette.muted}">Longest streak (${longStr} days)</text>` : ''}
    ${statsPanel}
  `;

  const styles = `
    .dot { animation: dotPop 14s ease-in-out infinite backwards; transform-box: fill-box; transform-origin: center; }
    @keyframes dotPop {
      0% { opacity: 0; transform: scale(0.2); }
      5%, 86% { opacity: 1; transform: scale(1); }
      95%, 100% { opacity: 0; transform: scale(0.2); }
    }
    .gd {
      transform-box: fill-box;
      transform-origin: center;
      animation: gdIn 14s ease-out infinite backwards;
    }
    @keyframes gdIn {
      0% { opacity: 0; transform: scale(0.3); }
      4%, 86% { opacity: 1; transform: scale(1); }
      94%, 100% { opacity: 0; transform: scale(0.3); }
    }
    .sk {
      transform-box: fill-box;
      transform-origin: center;
      animation: skLight 14s ease-in-out infinite backwards;
    }
    @keyframes skLight {
      0%, 2% { opacity: 0; transform: scale(0.5); }
      6% { opacity: 1; transform: scale(1.22); }
      10%, 84% { opacity: 1; transform: scale(1); }
      92%, 100% { opacity: 0; transform: scale(0.5); }
    }
    .st {
      animation: stIn 14s ease-out infinite backwards;
    }
    @keyframes stIn {
      0% { opacity: 0; transform: translateY(6px); }
      6%, 86% { opacity: 1; transform: translateY(0); }
      94%, 100% { opacity: 0; transform: translateY(4px); }
    }
  `;

  return svgShell({
    width: W,
    height: H,
    title: `Contributions & streak — ${totalStr} total, current ${curStr} days, longest ${longStr} days`,
    fontCss,
    styles,
    body,
    palette,
  });
}

// ---------------------------------------------------------------------------
// 7a. PROJECTS HEADING CARD (1280 x 76)
// ---------------------------------------------------------------------------

async function renderProjectsHeading(mode, palette) {
  const W = 1280;
  const H = 76;
  const right = `${config.projects.length} featured`;
  const fontCss = await embedFontCss(`projects ${right}`);

  const sqs = [0, 1, 2, 3].map(
    (i) =>
      `<rect class="psq" x="${40 + i * 14}" y="32" width="10" height="10" rx="2.5" fill="${palette.squares[i + 1]}" style="animation-delay:${(i * 0.1).toFixed(2)}s"/>`
  ).join('');

  const body = `
    ${sqs}
    <text x="104" y="42.5" font-size="16" font-weight="700" fill="${palette.text}">projects</text>
    <text x="${W - 40}" y="42.5" text-anchor="end" font-size="12.5" fill="${palette.muted}">${escapeXml(right)}</text>
  `;

  const styles = `
    .psq {
      transform-box: fill-box;
      transform-origin: center;
      animation: psqPop 10s ease-in-out infinite backwards;
    }
    @keyframes psqPop {
      0% { opacity: 0; transform: scale(0.2); }
      8%, 84% { opacity: 1; transform: scale(1); }
      94%, 100% { opacity: 0; transform: scale(0.2); }
    }
  `;

  return svgShell({
    width: W,
    height: H,
    title: 'Featured projects',
    fontCss,
    styles,
    body,
    palette,
  });
}

// ---------------------------------------------------------------------------
// 7b. PROJECT CARD (half width, 630 x 214)
// ---------------------------------------------------------------------------

async function renderProjectCard(project, index, mode, palette) {
  const W = 630;
  const H = 214;
  const descLines = wrapText(project.description, 49).slice(0, 2);
  const langColor = config.languageColors[project.language] || config.languageColors.Other;
  const tags = (project.tags || []).slice(0, 3);

  const textBag = `${project.name} ${descLines.join(' ')} ${project.language} ${tags.join(' ')}`;
  const fontCss = await embedFontCss(textBag);

  // Small top accent bar of squares
  const barSquares = [];
  const barCount = 12;
  for (let i = 0; i < barCount; i++) {
    const shade = palette.squares[i % 4 === 0 ? 4 : i % 2 === 0 ? 3 : 2];
    const delay = (index * 0.14 + i * 0.05).toFixed(2);
    barSquares.push(
      `<rect class="bar" x="${32 + i * 11}" y="22" width="8" height="4" rx="1.5" fill="${shade}" style="animation-delay:${delay}s"/>`
    );
  }

  const descSvg = descLines
    .map(
      (line, i) =>
        `<text x="32" y="${108 + i * 24}" font-size="14" fill="${palette.muted}">${escapeXml(line)}</text>`
    )
    .join('');

  // Right-aligned tags
  let tx = W - 32;
  const tagSvgs = [];
  for (let i = tags.length - 1; i >= 0; i--) {
    const tag = tags[i];
    const tw = Math.max(54, Math.round(tag.length * 7.8 + 20));
    tx -= tw;
    tagSvgs.push(
      `<g class="tg" style="animation-delay:${(0.2 + index * 0.12 + i * 0.08).toFixed(2)}s">
        <rect x="${tx}" y="160" width="${tw}" height="26" rx="7" fill="${palette.squares[0]}" stroke="${palette.border}" stroke-width="1"/>
        <text x="${tx + tw / 2}" y="177" text-anchor="middle" font-size="11.5" fill="${palette.text}">${escapeXml(tag)}</text>
      </g>`
    );
    tx -= 8;
  }

  const body = `
    ${barSquares.join('')}
    <g class="fade" style="animation-delay:${(0.08 + index * 0.1).toFixed(2)}s">
      ${renderIcon('repo', 32, 47, 20, palette.squares[3])}
      <text x="60" y="63" font-size="18.5" font-weight="700" fill="${palette.text}">${escapeXml(project.name)}</text>
      ${renderIcon('arrow', W - 52, 47, 19, palette.muted)}
      ${descSvg}
      <line x1="32" y1="146" x2="${W - 32}" y2="146" stroke="${palette.border}" stroke-width="1"/>
      <rect x="32" y="166" width="12" height="12" rx="3" fill="${langColor}"/>
      <text x="52" y="177" font-size="13" font-weight="600" fill="${palette.text}">${escapeXml(project.language)}</text>
    </g>
    ${tagSvgs.join('')}
  `;

  const styles = `
    .bar {
      transform-box: fill-box;
      transform-origin: center;
      animation: barIn 12s ease-out infinite backwards;
    }
    @keyframes barIn {
      0% { opacity: 0; transform: scaleX(0); }
      6%, 85% { opacity: 1; transform: scaleX(1); }
      94%, 100% { opacity: 0; transform: scaleX(0); }
    }
    .fade, .tg {
      animation: cardFade 12s ease-out infinite backwards;
    }
    @keyframes cardFade {
      0% { opacity: 0; transform: translateY(5px); }
      8%, 85% { opacity: 1; transform: translateY(0); }
      94%, 100% { opacity: 0; transform: translateY(4px); }
    }
  `;

  return svgShell({
    width: W,
    height: H,
    title: `${project.name} — ${project.description}`,
    fontCss,
    styles,
    body,
    palette,
  });
}

// ---------------------------------------------------------------------------
// 8. LINK BUTTON (quarter width, 300 x 88)
// ---------------------------------------------------------------------------

async function renderLinkButton(link, index, mode, palette) {
  const W = 300;
  const H = 88;
  const textBag = `${link.label} ${link.handle}`;
  const fontCss = await embedFontCss(textBag);

  const cornerSquares = [0, 1, 2].map(
    (i) =>
      `<rect class="csq" x="${W - 44 + i * 10}" y="20" width="7" height="7" rx="1.8" fill="${palette.squares[i + 2]}" style="animation-delay:${(index * 0.14 + i * 0.08).toFixed(2)}s"/>`
  ).join('');

  const body = `
    <g class="btn" style="animation-delay:${(index * 0.12).toFixed(2)}s">
      <rect x="20" y="20" width="48" height="48" rx="12" fill="${palette.squares[0]}" stroke="${palette.border}" stroke-width="1"/>
      ${renderIcon(link.icon, 32, 32, 24, palette.squares[4])}
      <text x="84" y="42" font-size="16" font-weight="700" fill="${palette.text}">${escapeXml(link.label)}</text>
      <text x="84" y="61" font-size="12" fill="${palette.muted}">${escapeXml(link.handle)}</text>
    </g>
    ${cornerSquares}
  `;

  const styles = `
    .btn {
      animation: btnIn 10s ease-out infinite backwards;
    }
    @keyframes btnIn {
      0% { opacity: 0; transform: translateY(6px); }
      9%, 84% { opacity: 1; transform: translateY(0); }
      94%, 100% { opacity: 0; transform: translateY(4px); }
    }
    .csq {
      transform-box: fill-box;
      transform-origin: center;
      animation: csqPop 10s ease-in-out infinite backwards;
    }
    @keyframes csqPop {
      0% { opacity: 0; transform: scale(0.2); }
      8%, 84% { opacity: 1; transform: scale(1); }
      94%, 100% { opacity: 0; transform: scale(0.2); }
    }
  `;

  return svgShell({
    width: W,
    height: H,
    title: `${link.label} (${link.handle})`,
    fontCss,
    styles,
    body,
    palette,
  });
}

// ---------------------------------------------------------------------------
// 9. FOOTER CARD (1280 x 92, git push origin main + square bar + done)
// ---------------------------------------------------------------------------

async function renderFooter(mode, palette) {
  const W = 1280;
  const H = 92;
  const cmd = config.footer.command;
  const done = config.footer.done;
  const fontCss = await embedFontCss(`$ ${cmd} ${done}`);

  const totalBlocks = 26;
  const bx = 340;
  const bw = 18;
  const bgap = 5;

  const track = [];
  const fill = [];
  for (let i = 0; i < totalBlocks; i++) {
    const x = bx + i * (bw + bgap);
    track.push(`<rect x="${x}" y="38" width="${bw}" height="16" rx="3.5" fill="${palette.squares[0]}"/>`);
    const shade = palette.squares[i < 8 ? 2 : i < 18 ? 3 : 4];
    const delay = (0.25 + i * 0.06).toFixed(2);
    fill.push(
      `<rect class="fp" x="${x}" y="38" width="${bw}" height="16" rx="3.5" fill="${shade}" style="animation-delay:${delay}s"/>`
    );
  }

  const body = `
    <text x="40" y="51" font-size="14.5" fill="${palette.muted}">$ <tspan fill="${palette.text}" font-weight="700">${escapeXml(cmd)}</tspan></text>
    ${track.join('')}
    ${fill.join('')}
    <text class="done" x="${W - 40}" y="51" text-anchor="end" font-size="14" font-weight="700" fill="${palette.squares[4]}">${escapeXml(done)}</text>
  `;

  const styles = `
    .fp {
      transform-box: fill-box;
      transform-origin: center;
      animation: pushSq 10s ease-out infinite backwards;
    }
    @keyframes pushSq {
      0% { opacity: 0; transform: scale(0.25); }
      4% { opacity: 1; transform: scale(1.08); }
      7%, 84% { opacity: 1; transform: scale(1); }
      92%, 100% { opacity: 0; transform: scale(0.25); }
    }
    .done {
      animation: doneIn 10s ease-out infinite backwards;
    }
    @keyframes doneIn {
      0%, 17% { opacity: 0; transform: translateX(8px); }
      23%, 84% { opacity: 1; transform: translateX(0); }
      92%, 100% { opacity: 0; transform: translateX(6px); }
    }
  `;

  return svgShell({
    width: W,
    height: H,
    title: `${cmd} — ${done}`,
    fontCss,
    styles,
    body,
    palette,
  });
}

// ---------------------------------------------------------------------------
// README.md Generator
// ---------------------------------------------------------------------------

function pictureTag(name, alt, width) {
  return `<picture>
  <source media="(prefers-color-scheme: dark)" srcset="./profile/cards/${name}-dark.svg" />
  <source media="(prefers-color-scheme: light)" srcset="./profile/cards/${name}-light.svg" />
  <img alt="${escapeXml(alt)}" src="./profile/cards/${name}-light.svg" width="${width}" />
</picture>`;
}

function buildReadme() {
  const projectPairs = [];
  for (let i = 0; i < config.projects.length; i += 2) {
    const pair = config.projects.slice(i, i + 2).map((p, j) => {
      const idx = i + j + 1;
      return `<a href="${p.url}">
${pictureTag(`project-${idx}`, `${p.name}: ${p.description}`, '49%')}
</a>`;
    });
    projectPairs.push(pair.join('\n'));
  }

  const linkButtons = config.links.map((l, i) => {
    const idx = i + 1;
    return `<a href="${l.url}">
${pictureTag(`link-${idx}`, `${l.label} — ${l.handle}`, '23%')}
</a>`;
  });

  return `<div align="center">

${pictureTag('header', `${config.fullName} — ${config.role}, ${config.location}`, '100%')}

<br />

${pictureTag('about', `About ${config.fullName} as a git log graph`, '100%')}

<br />

${pictureTag('stack', `Tech stack: ${config.stack.map((s) => s.name).join(', ')}`, '100%')}

<br />

${pictureTag('stats', `GitHub stats for ${config.username}${data.isSample ? ' (Sample data)' : ''}`, '49%')}
${pictureTag('languages', `Top languages for ${config.username}${data.isSample ? ' (Sample data)' : ''}`, '49%')}

<br />

${pictureTag('streak', `Contribution calendar and streak for ${config.username}${data.isSample ? ' (Sample data)' : ''}`, '100%')}

<br />

${pictureTag('projects-heading', 'Featured projects', '100%')}

${projectPairs.join('\n\n')}

<br />

${linkButtons.join('\n')}

<br />

${pictureTag('footer', `${config.footer.command} — ${config.footer.done}`, '100%')}

</div>
`;
}

// ---------------------------------------------------------------------------
// Main Render Loop
// ---------------------------------------------------------------------------

await mkdir(cardsDir, { recursive: true });
const portraitGrid = await loadPortraitGrid(config.photo, config.photoCrop);

const modes = ['light', 'dark'];
const generated = [];

for (const mode of modes) {
  const palette = config.colors[mode];
  const outputs = [
    ['header', await renderHeader(mode, palette, portraitGrid)],
    ['about', await renderAbout(mode, palette)],
    ['stack', await renderStack(mode, palette)],
    ['stats', await renderStats(mode, palette)],
    ['languages', await renderLanguages(mode, palette)],
    ['streak', await renderStreak(mode, palette)],
    ['projects-heading', await renderProjectsHeading(mode, palette)],
    ['footer', await renderFooter(mode, palette)],
  ];

  for (let i = 0; i < config.projects.length; i++) {
    outputs.push([`project-${i + 1}`, await renderProjectCard(config.projects[i], i, mode, palette)]);
  }
  for (let i = 0; i < config.links.length; i++) {
    outputs.push([`link-${i + 1}`, await renderLinkButton(config.links[i], i, mode, palette)]);
  }

  for (const [name, svg] of outputs) {
    const outPath = resolve(cardsDir, `${name}-${mode}.svg`);
    await writeFile(outPath, svg, 'utf8');
    generated.push(`${name}-${mode}.svg (${(Buffer.byteLength(svg) / 1024).toFixed(1)} KB)`);
  }
}

await writeFile(resolve(rootDir, 'README.md'), buildReadme(), 'utf8');

console.log(`Rendered ${generated.length} SVG cards into profile/cards/ and updated README.md:`);
for (const line of generated) {
  console.log('  •', line);
}
