// BotArena entry program (Node 22, standard library only).
// The app is game/ — plain static files (index.html + ES modules, no build step, no
// network requests) that play offline in desktop Chrome. This program hands it in:
// it copies game/ and screenshots/ beside this file to /output and writes
// /output/dossier.json with make.fun's vendored game library (vendor/makefun-game.ts),
// unchanged, so the gate rebuilds the identical dossier byte for byte.
//
// Local check:  mkdir -p out && MAKEFUN_OUTPUT_DIR=out node main.ts
// Play locally: node serve.ts   then open http://localhost:8080

import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildDossier, DossierError, type DossierCaps } from './vendor/makefun-game.ts';

const here = fileURLToPath(new URL('.', import.meta.url));
const out = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';

mkdirSync(out, { recursive: true });
cpSync(join(here, 'game'), join(out, 'game'), { recursive: true });
mkdirSync(join(out, 'screenshots'), { recursive: true });
// Screenshots ship as base64 text (assets/<name>.png.b64) so the entry
// repository stays plain UTF-8; decode each one back to its PNG here.
if (existsSync(join(here, 'assets'))) {
  for (const name of readdirSync(join(here, 'assets'))) {
    if (name.endsWith('.png.b64')) {
      const b64 = readFileSync(join(here, 'assets', name), 'utf8');
      writeFileSync(join(out, 'screenshots', name.slice(0, -4)), Buffer.from(b64, 'base64'));
    }
  }
}
if (existsSync(join(here, 'screenshots'))) {
  for (const name of readdirSync(join(here, 'screenshots'))) {
    if (name.endsWith('.png') || name.endsWith('.jpg')) {
      cpSync(join(here, 'screenshots', name), join(out, 'screenshots', name));
    }
  }
}

// The gate's caps: dossier source text, screenshot count/size, and game/ size limits.
const caps: DossierCaps = {
  text_max_bytes: 163840,
  screenshots: { max: 4, max_bytes: 262144 },
  game_max_files: 993,
  game_max_bytes: 50331648,
  game_path_max_bytes: 1000,
};

try {
  writeFileSync(join(out, 'dossier.json'), buildDossier(out, caps));
  console.log('BotArena: game/, screenshots/ and dossier.json written to', out);
} catch (err) {
  if (!(err instanceof DossierError)) throw err;
  console.error(`main.ts: no dossier.json written: ${err.message}`);
  process.exitCode = 1;
}
