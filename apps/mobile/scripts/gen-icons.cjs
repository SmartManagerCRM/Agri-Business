// Renders launcher icons + splash from the brand mark into the Android res folders. Run: node scripts/gen-icons.cjs
const { chromium } = require('playwright'); const fs = require('fs'); const path = require('path');
const res = path.join(__dirname, '../android/app/src/main/res'); const MARK = fs.readFileSync(path.join(__dirname, '../assets/mark.svg.txt'), 'utf8');
const html = (px, body, bg = 'transparent') => `<body style="margin:0;background:${bg}"><div style="width:${px}px;height:${px}px">${body}</div></body>`;
const svg = (px, inner, vb = '0 0 64 64') => `<svg width="${px}" height="${px}" viewBox="${vb}">${inner}</svg>`;
const tile = (px, r) => svg(px, `<rect width="64" height="64" rx="${r}" fill="#164B35"/>${MARK}`);
const dens = { mdpi: 1, hdpi: 1.5, xhdpi: 2, xxhdpi: 3, xxxhdpi: 4 };
(async () => {
  const b = await chromium.launch(); const pg = await b.newPage();
  const shot = async (file, w, h, content, bg = false) => { await pg.setViewportSize({ width: w, height: h }); await pg.setContent(content); await pg.screenshot({ path: file, omitBackground: !bg }); };
  for (const [d, m] of Object.entries(dens)) {
    const dir = path.join(res, `mipmap-${d}`); const s = Math.round(48 * m), f = Math.round(108 * m);
    await shot(path.join(dir, 'ic_launcher.png'), s, s, html(s, tile(s, 14)));
    await shot(path.join(dir, 'ic_launcher_round.png'), s, s, html(s, svg(s, `<clipPath id="c"><circle cx="32" cy="32" r="32"/></clipPath><g clip-path="url(#c)"><rect width="64" height="64" fill="#164B35"/>${MARK}</g>`)));
    // adaptive foreground: 108dp canvas, artwork inside the 66dp safe zone
    await shot(path.join(dir, 'ic_launcher_foreground.png'), f, f, html(f, svg(f, `<g transform="translate(32 32) scale(.74) translate(-32 -32)">${MARK}</g>`)));
  }
  const splash = (w, h) => `<body style="margin:0;background:#164B35;display:grid;place-items:center;width:${w}px;height:${h}px"><div style="display:flex;flex-direction:column;align-items:center;gap:${Math.min(w, h) * .03}px">${svg(Math.min(w, h) * .3, MARK)}<div style="font:600 ${Math.min(w, h) * .05}px sans-serif;color:#fff;letter-spacing:.02em">SmartManager</div><div style="font:500 ${Math.min(w, h) * .024}px sans-serif;color:#EAF5EC;letter-spacing:.16em">AGRI-BUSINESS</div></div></body>`;
  for (const [d, m] of Object.entries(dens)) {
    await shot(path.join(res, `drawable-port-${d}`, 'splash.png'), Math.round(320 * m), Math.round(480 * m), splash(Math.round(320 * m), Math.round(480 * m)), true);
    await shot(path.join(res, `drawable-land-${d}`, 'splash.png'), Math.round(480 * m), Math.round(320 * m), splash(Math.round(480 * m), Math.round(320 * m)), true);
  }
  await shot(path.join(res, 'drawable', 'splash.png'), 320, 480, splash(320, 480), true);
  await b.close(); console.log('icons ok');
})();
