/**
 * Serveur faisant autorité pour le jeu en ligne.
 *  - Parties privées par code (5 lettres) et matchmaking.
 *  - Le serveur tire la graine de chaque lancer, simule la physique (Rapier déterministe)
 *    et diffuse { graine, geste, résultat } : chaque client rejoue exactement le même lancer.
 *  - Les règles sont appliquées par le même moteur pur que le client.
 *  - Les places vides ou abandonnées sont tenues par des bots.
 * Sert aussi le build statique (dist/) en production.
 */
import { createServer } from 'node:http';
import { readFile, stat } from 'node:fs/promises';
import { extname, join, normalize } from 'node:path';
import { WebSocketServer, WebSocket } from 'ws';
import { Room } from './room';
import type { ClientMsg } from '../src/net/protocol';
import type { HouseRules } from '../src/core';
import { initPhysics } from '../src/physics/dice';

const PORT = Number(process.env.PORT || 8787);
const DIST = join(import.meta.dirname, '..', 'dist');
const MIME: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript',
  '.css': 'text/css',
  '.json': 'application/json',
  '.webmanifest': 'application/manifest+json',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
  '.wasm': 'application/wasm',
  '.ogg': 'audio/ogg',
  '.webp': 'image/webp',
  '.hdr': 'application/octet-stream',
  '.md': 'text/markdown; charset=utf-8',
};

const http = createServer(async (req, res) => {
  const url = new URL(req.url || '/', 'http://x');
  if (url.pathname === '/health') {
    res.end('ok');
    return;
  }
  let p = normalize(decodeURIComponent(url.pathname)).replace(/^(\.\.[/\\])+/, '');
  if (p.endsWith('/')) p += 'index.html';
  let file = join(DIST, p);
  try {
    if (!(await stat(file)).isFile()) throw new Error();
  } catch {
    file = join(DIST, 'index.html');
  }
  try {
    const data = await readFile(file);
    res.writeHead(200, {
      'content-type': MIME[extname(file)] || 'application/octet-stream',
      'cache-control': file.includes('/assets/') ? 'public, max-age=31536000, immutable' : 'no-cache',
    });
    res.end(data);
  } catch {
    res.writeHead(404);
    res.end('Build absent : lancez « npm run build ».');
  }
});

const rooms = new Map<string, Room>();
const waiting: Room[] = [];

function newCode(): string {
  const A = 'ABCDEFGHJKLMNPQRSTUVWXYZ';
  for (;;) {
    let c = '';
    for (let i = 0; i < 5; i++) c += A[Math.floor(Math.random() * A.length)];
    if (!rooms.has(c)) return c;
  }
}

function makeRoom(seats: number, pawns: number, rules: Partial<HouseRules>, isPublic: boolean) {
  const r = new Room(newCode(), seats, pawns, rules, isPublic, () => {
    rooms.delete(r.code);
    const i = waiting.indexOf(r);
    if (i >= 0) waiting.splice(i, 1);
  });
  rooms.set(r.code, r);
  return r;
}

const wss = new WebSocketServer({ server: http, path: '/ws', maxPayload: 4096 });
wss.on('connection', (ws: WebSocket) => {
  let room: Room | null = null;
  const send = (m: unknown) => ws.readyState === ws.OPEN && ws.send(JSON.stringify(m));
  let msgs = 0;
  const rate = setInterval(() => (msgs = 0), 1000);
  ws.on('message', (raw) => {
    if (++msgs > 20) return; // anti-flood
    let m: ClientMsg;
    try {
      m = JSON.parse(String(raw));
    } catch {
      return;
    }
    const name = 'name' in m ? String(m.name || 'Joueur').slice(0, 14) : 'Joueur';
    switch (m.t) {
      case 'create': {
        if (room) return;
        room = makeRoom(Math.min(4, Math.max(2, m.seats | 0)), m.pawnsPerPlayer === 2 ? 2 : 4, m.rules || {}, false);
        room.join(ws, name);
        return;
      }
      case 'join': {
        if (room) return;
        const r = rooms.get(String(m.code || '').toUpperCase());
        if (!r) return send({ t: 'error', msg: 'Ce salon n’existe pas ou a été fermé.' });
        if (!r.join(ws, name)) return send({ t: 'error', msg: 'Salon complet ou partie déjà commencée.' });
        room = r;
        return;
      }
      case 'rejoin': {
        if (room) return;
        const r = rooms.get(String(m.code || '').toUpperCase());
        if (!r || !r.rejoin(ws, String(m.token || ''))) return send({ t: 'error', msg: 'Partie introuvable ou terminée.' });
        room = r;
        return;
      }
      case 'quick': {
        if (room) return;
        let r = waiting.find((x) => x.canJoin());
        if (!r) {
          r = makeRoom(4, 4, {}, true);
          waiting.push(r);
          // Démarre automatiquement après 20 s (les places vides deviennent des bots).
          const rr = r;
          setTimeout(() => rr.start(), 20000);
        }
        r.join(ws, name);
        room = r;
        if (!r.canJoin()) r.start();
        return;
      }
      default:
        room?.handle(ws, m);
    }
  });
  ws.on('close', () => {
    clearInterval(rate);
    room?.leave(ws);
  });
});

await initPhysics();
http.listen(PORT, () => console.log(`Ludo : serveur sur http://localhost:${PORT} (WebSocket /ws)`));
