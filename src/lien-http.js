// Parties en ligne quand le réseau coupe les WebSockets (17/12, Airtel RDC) : le site et l'API passent en HTTPS,
// mais la WebSocket d'une table ne s'ouvre jamais. KopoSocket remplace la WebSocket de Colyseus : il essaie
// d'abord une vraie WebSocket, et si elle ne s'ouvre pas (erreur, ou rien après 8 s), il bascule sans rien dire
// sur le « lien HTTP » du serveur (server/src/transport-http.js) : mêmes octets, en requêtes HTTP ordinaires.
// Le choix est gardé 24 h sur l'appareil : les fois suivantes, la table s'ouvre tout de suite par HTTP.
// Utilisé par la page (build.js le colle avant Colyseus) et par les tests du serveur (Node 20+).
(function (racine) {
  'use strict';
  const CLE = 'kopo-lien-http', DUREE = 24 * 3600e3, ATTENTE_WS = 8000;
  const SALLE = /^wss?:\/\/[^/]+\/[\w-]+\/[\w-]+\?.*sessionId=/;

  function enBase64(octets) {
    const o = octets instanceof ArrayBuffer ? new Uint8Array(octets) : new Uint8Array(octets.buffer, octets.byteOffset, octets.byteLength);
    let s = '';
    for (let i = 0; i < o.length; i += 0x8000) s += String.fromCharCode.apply(null, o.subarray(i, i + 0x8000));
    return btoa(s);
  }
  function deBase64(t) {
    const s = atob(t), o = new Uint8Array(s.length);
    for (let i = 0; i < s.length; i++) o[i] = s.charCodeAt(i);
    return o.buffer;
  }
  const pause = (ms) => new Promise((r) => setTimeout(r, ms));

  // Se comporte comme une WebSocket pour Colyseus : readyState, send, close, onopen/onmessage/onclose/onerror.
  class LienHttp {
    constructor(url) {
      const u = new URL(url);
      this.base = (u.protocol === 'wss:' ? 'https://' : 'http://') + u.host + '/lien/';
      this.chemin = u.pathname + u.search;
      this.url = url;
      this.binaryType = 'arraybuffer';
      this.readyState = 0;
      this.onopen = this.onmessage = this.onclose = this.onerror = null;
      this.id = null; this.apres = 0;
      this.aEnvoyer = []; this.premier = 1; this.envoiEnCours = false;
      this.ouvrir();
    }
    async poster(action, corps, delai = 15000) {
      const ctrl = typeof AbortController !== 'undefined' ? new AbortController() : null;
      const t = ctrl && setTimeout(() => ctrl.abort(), delai);
      try {
        // text/plain : pas de requête OPTIONS préalable, une de moins sur un réseau lent.
        const r = await fetch(this.base + action, { method: 'POST', headers: { 'content-type': 'text/plain' }, body: JSON.stringify(corps), signal: ctrl ? ctrl.signal : undefined });
        if (!r.ok) throw new Error('HTTP ' + r.status);
        return await r.json();
      } finally { clearTimeout(t); }
    }
    async ouvrir() {
      for (let essai = 0; ; essai++) {
        try { this.id = (await this.poster('ouvrir', { url: this.chemin })).id; break; } catch (e) {
          if (essai >= 2 || this.readyState > 1) return this.finir(1006);
          await pause(1000 * (essai + 1));
        }
      }
      if (this.readyState !== 0) return;
      this.readyState = 1;
      if (this.onopen) this.onopen({ type: 'open' });
      this.recevoir();
      this.vider();
    }
    async recevoir() {
      let rate = 0;
      while (this.readyState === 1 || this.readyState === 2) {
        let r;
        try { r = await this.poster('recevoir', { id: this.id, apres: this.apres }, 30000); rate = 0; } catch (e) {
          // Réseau mobile qui hoquette : on réessaie ; le serveur garde les messages jusqu'à ce qu'on les confirme.
          if (++rate > 6) return this.finir(1006);
          await pause(Math.min(4000, 500 * rate));
          continue;
        }
        if (this.readyState === 3) return;
        for (const [n, b] of r.messages || []) {
          if (n <= this.apres) continue;
          this.apres = n;
          if (this.onmessage) this.onmessage({ type: 'message', data: deBase64(b) });
          if (this.readyState === 3) return;
        }
        if (r.ferme != null) return this.finir(r.ferme);
      }
    }
    send(data) {
      if (this.readyState > 1) return;
      this.aEnvoyer.push(enBase64(data)); // copie tout de suite : Colyseus réutilise son tampon
      if (this.readyState === 1) this.vider();
    }
    async vider() {
      if (this.envoiEnCours) return;
      this.envoiEnCours = true;
      let rate = 0;
      while (this.aEnvoyer.length && this.readyState === 1) {
        const lot = this.aEnvoyer.slice(0, 50);
        try {
          await this.poster('envoyer', { id: this.id, depuis: this.premier, messages: lot });
          this.aEnvoyer.splice(0, lot.length); this.premier += lot.length; rate = 0;
        } catch (e) {
          if (++rate > 6) break;
          await pause(Math.min(4000, 500 * rate)); // le serveur ignore ce qu'il a déjà reçu (depuis)
        }
      }
      this.envoiEnCours = false;
    }
    close(code = 1000) {
      if (this.readyState > 1) return;
      const id = this.id;
      this.readyState = 2;
      // Les messages déjà donnés (« quitter la table ») partent avant la fermeture.
      const partir = () => (id ? this.poster('fermer', { id, code }).catch(() => {}) : Promise.resolve()).then(() => this.finir(code));
      if (this.aEnvoyer.length && id) {
        this.readyState = 1;
        this.vider().then(() => { this.readyState = 2; partir(); });
      } else partir();
    }
    finir(code) {
      if (this.readyState === 3) return;
      this.readyState = 3;
      if (code === 1006 && this.onerror) this.onerror({ type: 'error' });
      if (this.onclose) this.onclose({ type: 'close', code, reason: '', wasClean: code !== 1006 });
    }
  }

  function retenu() { try { return Date.now() - Number(racine.localStorage.getItem(CLE) || 0) < DUREE; } catch (e) { return false; } }
  function retenir(oui) { try { if (oui) racine.localStorage.setItem(CLE, String(Date.now())); else racine.localStorage.removeItem(CLE); } catch (e) {} }

  // La « WebSocket » donnée à Colyseus : vraie WebSocket si elle s'ouvre, lien HTTP sinon.
  class KopoSocket {
    constructor(url, protocols) {
      const Natif = KopoSocket.Natif || racine.WebSocket;
      if (!SALLE.test(url)) return protocols === undefined ? new Natif(url) : new Natif(url, protocols);
      this.url = url; this.binaryType = 'arraybuffer'; this.readyState = 0;
      this.onopen = this.onmessage = this.onclose = this.onerror = null;
      this.parHttp = false;
      if (KopoSocket.forcerHttp || retenu()) { this.http(); return; }
      let ws;
      try { ws = new Natif(url); } catch (e) { this.http(); return; }
      this.s = ws;
      ws.binaryType = 'arraybuffer';
      const basculer = () => {
        if (this.s !== ws || this.readyState !== 0) return;
        clearTimeout(minuteur);
        ws.onopen = ws.onclose = ws.onerror = ws.onmessage = null;
        try { ws.close(); } catch (e) {}
        retenir(true);
        this.http();
      };
      const minuteur = setTimeout(basculer, ATTENTE_WS);
      ws.onerror = () => {};
      ws.onclose = basculer; // fermée avant de s'ouvrir : le réseau la coupe
      ws.onopen = (e) => { clearTimeout(minuteur); retenir(false); this.brancher(ws); this.readyState = 1; if (this.onopen) this.onopen(e); };
    }
    http() { this.parHttp = true; KopoSocket.dernierParHttp = true; this.brancher(new LienHttp(this.url)); }
    brancher(s) {
      this.s = s;
      s.onopen = (e) => { this.readyState = 1; if (this.onopen) this.onopen(e); };
      s.onmessage = (e) => { if (this.onmessage) this.onmessage(e); };
      s.onerror = (e) => { if (this.onerror) this.onerror(e); };
      s.onclose = (e) => { this.readyState = 3; if (this.onclose) this.onclose(e); };
    }
    send(d) { if (this.s && this.readyState === 1) this.s.send(d); }
    close(code, raison) { if (this.readyState === 3) return; if (this.readyState === 0 && !this.parHttp) { this.readyState = 3; try { this.s.close(); } catch (e) {} if (this.onclose) this.onclose({ type: 'close', code: code || 1000, reason: '' }); return; } this.s.close(code, raison); }
  }
  KopoSocket.forcerHttp = false;
  KopoSocket.Natif = null; // tests : la vraie WebSocket, quand globalThis.WebSocket est remplacée
  KopoSocket.dernierParHttp = false;
  KopoSocket.LienHttp = LienHttp;

  racine.KopoSocket = KopoSocket;
  if (typeof module === 'object' && module.exports) module.exports = { KopoSocket, LienHttp };
})(typeof globalThis !== 'undefined' ? globalThis : this);
