// SasPay (07/12) : l'agrégateur de Masano. Mobile money en RDC (M-Pesa, Orange Money, Airtel Money, Afrimoney), en francs congolais.
// Doc : https://docs.saspay.me/api-reference/introduction
//
//   POST {base}/payments/softpay/   (Authorization: Bearer sk_…, Idempotency-Key)  → { id, status, checkout_url? }
//       la demande part sur le téléphone du joueur ; certains réseaux renvoient plutôt une page de paiement (checkout_url)
//   GET  {base}/payments/{id}/verify/  → { status, amount, currency }   (seule source de vérité)
//   GET  {base}/networks/?page_size=100 → tous les réseaux (paginé, sans filtre par pays) ; ceux de la RDC finissent en _cd
//   Webhook (créé dans le tableau de bord SasPay) : { event: 'transaction.…', data: { id, status, amount, currency } },
//       signé : X-Webhook-Signature = HMAC-SHA256 hex de « {X-Webhook-Timestamp}.{corps brut} », horodatage à 5 min près.
//   Réponses parfois enveloppées : { success: true, data: {…}, code: 200 }.
//
// Variables d'environnement (Render → kopo-serveur → Environment), jamais dans le code ni dans le chat :
//   PAIEMENT_FOURNISSEUR=saspay
//   SASPAY_CLE_API          clé secrète sk_test_… (essais) ou sk_live_… (vrai argent)
//   SASPAY_SECRET_WEBHOOK   secret de signature du webhook (montré une seule fois dans le tableau de bord SasPay)
//   SASPAY_ENVIRONNEMENT    sandbox (par défaut) ou live. C'est l'adresse qui décide : une clé sk_test_ envoyée
//                           à l'adresse live déplace du vrai argent.
//   SASPAY_RESEAUX          (facultatif) codes des réseaux si la détection automatique se trompe :
//                           mpesa=vodacom_cd,orange=orange_cd,airtel=airtel_cd,afrimoney=afrimoney_cd
'use strict';
const crypto = require('crypto');

const BASES = { sandbox: 'https://sandbox-api.saspay.me/api/v1', live: 'https://api.saspay.me/api/v1' };
// Nos opérateurs et les mots qui les reconnaissent dans la liste des réseaux de SasPay.
const RECONNAITRE = { mpesa: /m-?pesa|vodacom/i, orange: /orange/i, airtel: /airtel/i, afrimoney: /afri/i };
const TOLERANCE_S = 300;

// Statut SasPay → le nôtre. Un statut inconnu reste « attente » : il ne livre ni n'échoue jamais.
function statut(s) {
  const v = String(s || '').trim().toLowerCase();
  if (['success', 'successful', 'succeeded', 'complete', 'completed', 'paid'].includes(v)) return 'paye';
  if (['failure', 'failed', 'declined', 'error', 'cancelled', 'canceled', 'expired', 'rejected'].includes(v)) return 'echoue';
  return 'attente';
}
const deballer = (b) => (b && typeof b === 'object' && 'success' in b ? (b.success === true && b.data && typeof b.data === 'object' ? b.data : {}) : b || {});
const liste = (b) => { const d = deballer(b); return Array.isArray(d) ? d : Array.isArray(d.results) ? d.results : []; };
// Premier message lisible d'une erreur SasPay : { error: { message } }, { error: { amount: ['Le montant minimum…'] } }, { message }…
function messageSasPay(j) {
  if (!j || typeof j !== 'object') return null;
  const e = j.error && typeof j.error === 'object' ? j.error : j;
  if (typeof e.message === 'string' && e.message.trim()) return e.message.trim();
  if (typeof j.detail === 'string' && j.detail.trim()) return j.detail.trim();
  const fouiller = (o, n = 0) => {
    if (n > 3 || !o) return null;
    if (typeof o === 'string') return o.trim() || null;
    if (Array.isArray(o)) { for (const x of o) { const t = fouiller(x, n + 1); if (t) return t; } return null; }
    if (typeof o === 'object') { for (const [k, v] of Object.entries(o)) { if (k === 'code' || k === 'success') continue; const t = fouiller(v, n + 1); if (t) return t; } }
    return null;
  };
  return fouiller(e);
}
const nettoyer = (v) => String(v || '').trim().replace(/^["']|["']$/g, '').trim();

function creer(env = process.env, { fetch: fetch_ = globalThis.fetch } = {}) {
  const cle = nettoyer(env.SASPAY_CLE_API);
  const secret = nettoyer(env.SASPAY_SECRET_WEBHOOK);
  const environnement = nettoyer(env.SASPAY_ENVIRONNEMENT || 'sandbox').toLowerCase();
  if (!cle) throw new Error('SASPAY_CLE_API absente');
  if (!BASES[environnement]) throw new Error('SASPAY_ENVIRONNEMENT doit valoir sandbox ou live');
  const base = nettoyer(env.SASPAY_URL) || BASES[environnement];
  if (environnement === 'live' && /^sk_test_/.test(cle)) console.error('SasPay : clé sk_test_ avec l\'adresse live (vrai argent) : vérifie SASPAY_CLE_API.');
  if (environnement === 'sandbox' && /^sk_live_/.test(cle)) console.error('SasPay : clé sk_live_ avec l\'adresse sandbox : vérifie SASPAY_ENVIRONNEMENT.');
  if (!secret) console.error('SasPay : SASPAY_SECRET_WEBHOOK absent, messages de SasPay ignorés (les paiements sont quand même revérifiés chaque minute).');

  async function appel(methode, chemin, corps, idem) {
    const r = await fetch_(base + chemin, {
      method: methode,
      headers: { Accept: 'application/json', Authorization: 'Bearer ' + cle, ...(corps ? { 'Content-Type': 'application/json' } : {}), ...(idem ? { 'Idempotency-Key': idem } : {}) },
      body: corps ? JSON.stringify(corps) : undefined,
      signal: AbortSignal.timeout(20000),
    });
    const j = await r.json().catch(() => null);
    if (!r.ok || (j && j.success === false)) {
      const m = j && ((j.error && (j.error.message || j.error.code)) || j.message || j.detail || JSON.stringify(j).slice(0, 300));
      throw Object.assign(new Error(`SasPay ${methode} ${chemin} : ${r.status} ${m || ''}`.trim()), { statutHttp: r.status, corps: j });
    }
    return j;
  }

  // Codes des réseaux de la RDC : SASPAY_RESEAUX d'abord, sinon la liste de SasPay (gardée 6 h).
  const forces = Object.fromEntries(nettoyer(env.SASPAY_RESEAUX).split(',').map((x) => x.split('=').map((y) => y.trim())).filter((x) => x.length === 2 && x[0] && x[1]));
  let reseaux = null, lusLe = 0;
  // Un réseau est de la RDC si SasPay le dit (pays CD, ou code en _cd) : jamais un Orange d'un autre pays.
  const deLaRdc = (n) => {
    const c = n.country && typeof n.country === 'object' ? n.country : {};
    const pays = [n.country_code, n.country_iso, n.iso_code, c.iso_code, c.code, c.iso, typeof n.country === 'string' ? n.country : null]
      .filter((x) => typeof x === 'string' && x.length === 2).map((x) => x.toUpperCase());
    return pays.includes('CD') || /(^|[_-])cd$/i.test(String(n.code || n.slug || ''));
  };
  async function lireReseaux() {
    // La doc n'offre aucun filtre ?country= (il serait ignoré : 1re page seulement, 20 réseaux de tous pays).
    // On lit donc toute la liste, 100 par page, et on trie ici.
    const l = [];
    let chemin = '/networks/?page_size=100';
    for (let i = 0; i < 10 && chemin; i++) {
      const b = await appel('GET', chemin);
      l.push(...liste(b));
      const suite = deballer(b).next;
      chemin = typeof suite === 'string' && suite.startsWith(base) ? suite.slice(base.length) : null;
    }
    // Plusieurs réseaux possibles pour un opérateur (francs ou dollars, actif ou non, carte…) : on préfère
    // l'actif, en francs congolais, de paiement (pas de retrait).
    const devises = (n) => [n.currency, n.currency_code, ...(Array.isArray(n.currencies) ? n.currencies : []), ...(Array.isArray(n.supported_currencies) ? n.supported_currencies : [])]
      .map((d) => String((d && (d.code || d.iso_code)) || d || '').toUpperCase()).filter(Boolean);
    const note = (n) => {
      const d = devises(n), texte = JSON.stringify([n.code, n.slug, n.name, n.type, n.kind]).toLowerCase();
      return (n.is_active === false || n.active === false || n.enabled === false ? -100 : 0) + (d.includes('CDF') ? 10 : d.length ? -10 : 0)
        + (/usd/.test(texte) ? -5 : 0) + (/payout|retrait|withdraw|card|carte/.test(texte) ? -5 : 0);
    };
    const r = {}, meilleure = {};
    for (const n of l.filter(deLaRdc)) {
      const code = n.code || n.slug || n.id;
      const texte = [n.code, n.slug, n.name, n.display_name, n.operator].filter(Boolean).join(' ');
      for (const [nous, re] of Object.entries(RECONNAITRE)) {
        if (!code || !re.test(texte)) continue;
        const x = note(n);
        if (!(nous in meilleure) || x > meilleure[nous]) { meilleure[nous] = x; r[nous] = String(code); }
      }
    }
    // Toujours écrit dans les journaux : la liste lue et les codes choisis (pour régler SASPAY_RESEAUX au besoin).
    console.log('SasPay, réseaux de la RDC :', JSON.stringify(l.filter(deLaRdc).map((n) => ({ code: n.code || n.slug || n.id, nom: n.name || n.display_name, devises: devises(n), actif: n.is_active ?? n.active ?? n.enabled }))), '→ choisis :', JSON.stringify(r));
    if (Object.keys(r).length < 2) console.error('SasPay, tous les réseaux lus :', JSON.stringify(l.map((n) => ({ code: n.code || n.slug || n.id, nom: n.name || n.display_name, pays: n.country_code || n.country })).slice(0, 60)));
    return r;
  }
  async function codeReseau(op) {
    if (forces[op]) return forces[op];
    if (!reseaux || Date.now() - lusLe > 6 * 3600e3) {
      try { const r = await lireReseaux(); if (Object.keys(r).length || !reseaux) reseaux = r; lusLe = Date.now(); }
      catch (e) { if (!reseaux) throw e; console.error('SasPay, réseaux (liste précédente gardée) :', e.message); lusLe = Date.now() - 5 * 3600e3; } // on réessaie dans une heure
    }
    return reseaux[op] || null;
  }

  return {
    nom: 'saspay',
    environnement,
    async commencer(p, { description, compte }) {
      let reseau;
      try { reseau = await codeReseau(p.operateur); } catch (e) { throw Object.assign(new Error('Réseaux SasPay illisibles : ' + e.message), { pourJoueur: 'Le paiement mobile money ne répond pas. Réessaie dans un instant.' }); }
      if (!reseau) throw Object.assign(new Error(`Réseau SasPay introuvable pour ${p.operateur} en RDC (SASPAY_RESEAUX)`), { pourJoueur: 'Cet opérateur n\'est pas encore disponible. Choisis-en un autre.' });
      const pseudo = String(compte || 'Joueur').split('#')[0].replace(/[^\p{L}\p{N} _-]/gu, '').slice(0, 30) || 'Joueur';
      let r;
      try {
        r = deballer(await appel('POST', '/payments/softpay/', {
          amount: p.francs.toFixed(2), currency: 'CDF', country: 'CD', network: reseau,
          description: String(description || 'Masano').slice(0, 120),
          customer: { email: 'paiements@masano.online', first_name: pseudo, last_name: 'Masano', phone: '+' + p.telephone },
        }, 'masano-' + p.id));
      } catch (e) {
        const refus = e.statutHttp && e.statutHttp < 500 && e.statutHttp !== 401 && e.statutHttp !== 403;
        const raison = refus ? messageSasPay(e.corps) : null; // la raison de SasPay, telle quelle (ex. « Le montant minimum est de 799 CDF. »)
        throw Object.assign(e, { pourJoueur: refus ? (raison ? `Paiement refusé : ${String(raison).slice(0, 160)}` : 'Paiement refusé par le mobile money. Vérifie ton numéro et ton opérateur.') : undefined });
      }
      if (!r.id) throw new Error('SasPay n\'a pas renvoyé de référence de paiement');
      if (statut(r.status) === 'echoue') throw Object.assign(new Error('SasPay : paiement refusé tout de suite (' + r.status + ')'), { pourJoueur: 'Paiement refusé par le mobile money. Vérifie ton numéro et ton opérateur.' });
      return { ref: String(r.id), redirection: r.checkout_url || r.payment_url || null };
    },
    async verifier(p) {
      if (!p.ref_fournisseur) return { statut: 'attente' };
      const d = deballer(await appel('GET', `/payments/${encodeURIComponent(p.ref_fournisseur)}/verify/`));
      const s = statut(d.status);
      const montant = d.amount != null ? d.amount : d.requested_amount;
      return {
        statut: s, ref: d.id ? String(d.id) : p.ref_fournisseur,
        francs: s === 'paye' && montant != null && montant !== '' ? Number(montant) : null,
        devise: d.currency ? String(d.currency).toUpperCase() : null,
        recu: d.operator_reference || d.external_reference || d.reference || null,
        raison: s === 'echoue' ? String(d.failure_reason || d.message || d.status || 'Paiement refusé ou annulé.') : null,
      };
    },
    // Message de SasPay : signature vérifiée sur le corps brut, puis seulement « regarde la transaction data.id ».
    async notification(req) {
      if (!secret) return null;
      const brut = req.corpsBrut ? req.corpsBrut.toString('utf8') : '';
      const sig = String(req.get('x-webhook-signature') || '').trim().toLowerCase();
      const ts = String(req.get('x-webhook-timestamp') || '').trim();
      if (!brut || !sig || !/^\d+$/.test(ts) || Math.abs(Date.now() / 1000 - Number(ts)) > TOLERANCE_S) return null;
      const attendu = crypto.createHmac('sha256', secret).update(ts + '.' + brut).digest('hex');
      if (sig.length !== attendu.length || !crypto.timingSafeEqual(Buffer.from(sig), Buffer.from(attendu))) return null;
      const b = JSON.parse(brut);
      if (!b || !String(b.event || '').startsWith('transaction.')) return null;
      const d = b.data || {};
      const id = d.id || d.payment_id || d.transaction_id;
      return id ? { ref: String(id) } : null;
    },
  };
}

module.exports = { creer, statut, messageSasPay };
