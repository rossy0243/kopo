// Parties en ligne sans WebSocket (17/12) : certains réseaux mobiles (Airtel RDC) laissent passer le site et l'API
// en HTTPS mais coupent les WebSockets. Ce « lien HTTP » fait passer les mêmes octets Colyseus par des requêtes
// HTTP ordinaires : le joueur envoie ses messages en POST et attend ceux du serveur par une requête longue
// (« long polling »). Pour la salle, rien ne change : elle voit un client comme un autre.
//
//   POST /lien/ouvrir    { url: "/<processId>/<roomId>?sessionId=…[&reconnectionToken=…]" } -> { id }
//   POST /lien/recevoir  { id, apres }  -> { messages: [[n, base64]…], ferme: code|null }  (attend jusqu'à 20 s)
//   POST /lien/envoyer   { id, depuis, messages: [base64…] } -> { ok }  (depuis : n° du premier, pour ignorer un renvoi)
//   POST /lien/fermer    { id, code }
//
// Un message reçu n'est effacé qu'une fois confirmé (apres = dernier n° lu) : une réponse perdue en 4G est relue.
// Sans nouvelle du joueur pendant 30 s, le lien se ferme (code 1006) : la salle le traite comme une coupure.
'use strict';
const crypto = require('crypto');
const { EventEmitter } = require('events');
const express = require('express');
const { matchMaker, Protocol, ClientState, getBearerToken, getMessageBytes } = require('@colyseus/core');
const { WebSocketClient } = require('@colyseus/ws-transport');

const ATTENTE_MS = 20000; // durée max d'une requête « recevoir » (Render coupe vers 100 s, les proxys mobiles plus tôt)
const SILENCE_MS = 30000; // sans requête du joueur pendant ce temps : lien fermé
const GARDE_FERME_MS = 60000; // un lien fermé reste lisible un moment (le joueur lit le code de fermeture)
const MAX_FILE = 2000; // messages en attente au plus par lien (un joueur parti depuis longtemps)
const MAX_LIENS = 5000;

const liens = new Map(); // id -> LienHttp

// Se comporte comme le socket « ws » que Colyseus attend dans client.ref (readyState, send, close, événements).
class LienHttp extends EventEmitter {
  constructor(id) {
    super();
    this.id = id;
    this.readyState = 1; // OPEN
    this.file = []; // [n, Buffer]
    this.suivant = 1;
    this.recuJusqua = 0; // dernier n° de message du joueur déjà traité
    this.fermeCode = null;
    this.attente = null; // requête « recevoir » en cours
    this.vu = Date.now();
    this.minuteur = setInterval(() => this.verifier(), 5000);
    this.minuteur.unref();
  }
  send(data, opts, cb) {
    if (typeof opts === 'function') { cb = opts; }
    if (this.readyState !== 1) { if (cb) cb(new Error('fermé')); return; }
    if (this.file.length >= MAX_FILE) { this.close(1006); if (cb) cb(new Error('file pleine')); return; }
    this.file.push([this.suivant++, Buffer.from(data)]);
    this.reveiller();
    if (cb) cb();
  }
  close(code = 1000) {
    if (this.readyState === 3) return;
    this.readyState = 3;
    this.fermeCode = code;
    this.reveiller();
    clearInterval(this.minuteur);
    setTimeout(() => { if (liens.get(this.id) === this) liens.delete(this.id); }, GARDE_FERME_MS).unref();
    this.emit('close', code);
  }
  terminate() { this.close(1006); }
  ping() {}
  verifier() {
    if (this.readyState === 1 && !this.attente && Date.now() - this.vu > SILENCE_MS) this.close(1006);
  }
  reveiller() {
    if (!this.attente) return;
    const a = this.attente;
    this.attente = null;
    clearTimeout(a.minuteur);
    a.repondre();
  }
  // Ce qu'on rend au joueur : tout ce qui suit son dernier message lu.
  lot(apres) {
    while (this.file.length && this.file[0][0] <= apres) this.file.shift();
    return { messages: this.file.slice(0, 200).map(([n, b]) => [n, b.toString('base64')]), ferme: this.file.length ? null : this.fermeCode };
  }
}

function nouvelId() { return crypto.randomBytes(18).toString('base64url'); }

// Même entrée dans la salle que le transport WebSocket de Colyseus (WebSocketTransport.onConnection).
async function entrer(lien, url, req) {
  const u = new URL('http://serveur' + url);
  const sessionId = u.searchParams.get('sessionId');
  const m = u.pathname.match(/\/[a-zA-Z0-9_-]+\/([a-zA-Z0-9_-]+)$/);
  const room = m && matchMaker.getLocalRoomById(m[1]);
  const client = new WebSocketClient(sessionId, lien);
  if (room && sessionId && await reprendrePlace(room, sessionId, lien)) return;
  try {
    if (!room || !room.hasReservedSeat(sessionId, u.searchParams.get('reconnectionToken'))) throw new Error('seat reservation expired.');
    await room._onJoin(client, {
      headers: req.headers,
      token: u.searchParams.get('_authToken') ?? getBearerToken(req.headers.authorization),
      ip: req.ip,
    });
  } catch (e) {
    noterRefus(e, room, sessionId, req);
    client.error(e.code, e.message, () => lien.close(Protocol.WS_CLOSE_WITH_ERROR));
  }
}

// Entrée refusée par le lien HTTP : notée au Journal (« Connexions ratées »), sans compter sur le téléphone pour
// l'envoyer. On y voit la raison exacte et l'état de la place. 30 par heure au plus.
const refus = { heure: 0, n: 0 };
let journal = null;
function etatPlace(room, sessionId) {
  return !room ? 'salle introuvable' : !room.reservedSeats[sessionId] ? 'aucune place'
    : room.reservedSeats[sessionId][3] ? 'attend une reconnexion' : room.reservedSeats[sessionId][2] ? 'place déjà prise' : 'place libre';
}
function noterRefus(e, room, sessionId, req, { lien = 'http', place = etatPlace(room, sessionId) } = {}) {
  const assis = room && room.clients.find((c) => c.sessionId === sessionId);
  const details = {
    etape: 'lien', lien, code: e.code == null ? null : String(e.code).slice(0, 12), message: String(e.message || '').slice(0, 120),
    place, assis: assis ? ['JOINING', 'JOINED', 'RECONNECTED', 'LEAVING'][assis.state] || String(assis.state) : null,
    salle: room ? room.roomName : null, appareil: String((req.headers && req.headers['user-agent']) || '').slice(0, 160),
  };
  console.log('Entrée refusée :', JSON.stringify(details));
  const maintenant = Date.now();
  if (maintenant - refus.heure > 36e5) { refus.heure = maintenant; refus.n = 0; }
  if (!journal || ++refus.n > 30) return;
  journal(details).catch((x) => console.error('Lien HTTP, journal :', x.message));
}

// La WebSocket a parfois le temps d'arriver au serveur avant que le réseau ne la coupe (Airtel RDC, 22/12) : la
// salle assied le joueur avec cette WebSocket « fantôme » (sa place est consommée), mais rien ne revient au
// téléphone, qui bascule sur le lien HTTP avec la même place… refusée (« seat reservation expired », réf. R).
// Si ce sessionId est déjà assis sans avoir jamais confirmé son entrée (état JOINING : il n'a rien reçu), le lien
// reprend ce client : même place, même jeton de reconnexion, et la salle renvoie JOIN_ROOM par le lien.
// Un joueur vraiment connecté (JOINED) n'est jamais repris : on ne peut pas voler la place de quelqu'un.
async function reprendrePlace(room, sessionId, lien) {
  // Entrée en cours avec la WebSocket (onAuth, onJoin) : on attend qu'elle finisse, 10 s au plus.
  for (let i = 0; i < 100 && room.reservedSeats[sessionId] && room.reservedSeats[sessionId][2] === true; i++) await new Promise((r) => setTimeout(r, 100));
  if (room.reservedSeats[sessionId]) return false; // place libre (cas normal) ou toujours en cours
  const ancien = room.clients.find((c) => c.sessionId === sessionId && c.state === ClientState.JOINING);
  if (!ancien || !ancien.ref || ancien.ref === lien) return false;
  const vieux = ancien.ref;
  const partir = vieux.onleave; // _onLeave de la salle, lié à ce client
  vieux.removeAllListeners('message');
  if (partir) vieux.removeListener('close', partir);
  ancien.ref = lien;
  lien.onleave = partir;
  if (partir) lien.once('close', partir);
  lien.on('message', room._onMessage.bind(room, ancien));
  try { if (vieux.terminate) vieux.terminate(); else vieux.close(1000); } catch (e) {}
  ancien.raw(getMessageBytes[Protocol.JOIN_ROOM](ancien.reconnectionToken, room._serializer.id, room._serializer.handshake && room._serializer.handshake()));
  return true;
}

// Même chose pour la WebSocket : une entrée refusée (fermeture 4002 juste après l'ouverture) est notée au Journal,
// avec l'état de la place au moment où la WebSocket est arrivée.
function surveillerWebSocket(transport) {
  const wss = transport.wss;
  const ecouteurs = wss.listeners('connection');
  wss.removeAllListeners('connection');
  wss.on('connection', (raw, req) => {
    try {
      const u = new URL('http://serveur' + req.url);
      const sessionId = u.searchParams.get('sessionId');
      const m = u.pathname.match(/\/[a-zA-Z0-9_-]+\/([a-zA-Z0-9_-]+)$/);
      const room = m && matchMaker.getLocalRoomById(m[1]);
      if (sessionId && sessionId !== 'sonde') {
        const place = etatPlace(room, sessionId), debut = Date.now();
        raw.once('close', (code) => {
          if (code === Protocol.WS_CLOSE_WITH_ERROR && Date.now() - debut < 15000) try { noterRefus({ message: 'refus à l\'ouverture de la WebSocket' }, room, sessionId, req, { lien: 'ws', place }); } catch (e) { console.error('Journal des refus :', e.message); }
        });
      }
    } catch (e) {}
    for (const f of ecouteurs) f.call(wss, raw, req);
  });
}

function routesLien({ base } = {}) {
  if (base) journal = (details) => base.query('INSERT INTO journal_admin (action, cible, details) VALUES ($1,$2,$3)', ['connexion:refus', null, JSON.stringify(details)]);
  const r = express.Router();
  // text/plain accepté aussi : le navigateur n'envoie alors pas de requête préalable OPTIONS (une de moins en 4G).
  r.use(express.json({ limit: '256kb', type: ['application/json', 'text/plain'] }));
  const lienDe = (req, res) => {
    const l = typeof req.body?.id === 'string' && liens.get(req.body.id);
    if (!l) { res.json({ messages: [], ferme: 1006 }); return null; }
    l.vu = Date.now();
    return l;
  };

  r.post('/ouvrir', (req, res) => {
    const url = String(req.body?.url || '');
    if (!/^\/[\w-]+\/[\w-]+\?/.test(url) || url.length > 600) return res.status(400).json({ erreur: 'Adresse invalide.' });
    if (liens.size >= MAX_LIENS) return res.status(503).json({ erreur: 'Serveur occupé. Réessaie.' });
    const lien = new LienHttp(nouvelId());
    liens.set(lien.id, lien);
    res.json({ id: lien.id });
    entrer(lien, url, req).catch(() => lien.close(1011));
  });

  r.post('/recevoir', (req, res) => {
    const l = lienDe(req, res);
    if (!l) return;
    const apres = Number(req.body.apres) || 0;
    const repondre = () => { l.vu = Date.now(); if (!res.headersSent) res.json(l.lot(apres)); };
    const lot = l.lot(apres);
    if (lot.messages.length || lot.ferme != null) return res.json(lot);
    if (l.attente) l.reveiller(); // une ancienne requête encore ouverte (réseau) : on la libère
    l.attente = { repondre, minuteur: setTimeout(() => { if (l.attente && l.attente.repondre === repondre) l.attente = null; repondre(); }, ATTENTE_MS) };
    // res et non req : en Node récent, req « close » arrive dès que le corps est lu, pas à la coupure.
    res.on('close', () => { if (l.attente && l.attente.repondre === repondre) { clearTimeout(l.attente.minuteur); l.attente = null; } });
  });

  r.post('/envoyer', (req, res) => {
    const l = lienDe(req, res);
    if (!l) return;
    const messages = Array.isArray(req.body.messages) ? req.body.messages : [];
    let n = Number(req.body.depuis) || 0;
    for (const m of messages) {
      if (n > l.recuJusqua && typeof m === 'string' && l.readyState === 1) {
        l.recuJusqua = n;
        try { l.emit('message', Buffer.from(m, 'base64')); } catch (e) { console.error('Lien HTTP :', e.message); }
      }
      n++;
    }
    res.json({ ok: l.readyState === 1 });
  });

  r.post('/fermer', (req, res) => {
    const l = lienDe(req, res);
    if (l) l.close(Number(req.body.code) || 1000);
    res.json({ ok: true });
  });
  return r;
}

module.exports = { routesLien, liens, surveillerWebSocket };
