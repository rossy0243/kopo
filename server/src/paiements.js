// Paiements par agrégateur (07/12) : pièces (bouquets) et Kopo+ payés en mobile money (M-Pesa, Orange Money, Airtel Money…).
//
// Seulement sur le site (et l'APK du site) : Google Play et l'App Store imposent leur propre facturation pour ce qui
// s'achète dans une appli, et n'ont pas d'exception pour la RDC. Les applis des stores ne montrent ni prix ni bouton
// (Api.sansAchats dans mobile/lib/reseau/api.dart) ; le serveur refuse aussi une commande venue d'un iPhone.
// Ce qui est payé arrive sur le compte : on en profite partout, appli comprise.
//
// Le circuit, le même pour tous les agrégateurs :
//   1. POST /api/paiements { objet: 'pieces' | 'kopoPlus', choix, telephone, operateur } : le serveur fixe le prix (jamais
//      le téléphone), enregistre la commande (« attente ») et la passe à l'agrégateur. Celui-ci renvoie soit une page de
//      paiement (redirection), soit une demande envoyée au téléphone du joueur (« Confirme avec ton code secret »).
//   2. L'agrégateur prévient le serveur (POST /api/paiements/retour/<agrégateur>). On ne croit jamais ce message sur
//      parole : il dit seulement « va voir », et le serveur demande lui-même l'état de la transaction à l'agrégateur.
//   3. Paiement confirmé, montant au moins égal au prix : livraison (pièces ou jours de Kopo+) et notification au joueur,
//      dans la même transaction, une seule fois (statut 'attente' → 'paye'). Montant trop bas : 'ecart', rien n'est livré,
//      l'admin regarde.
//   En plus : le joueur qui attend redemande l'état (GET /api/paiements/:id), et chaque minute le serveur revérifie les
//   commandes en attente (au cas où le message de l'agrégateur se perd). Au bout de 24 h sans réponse : 'expire'.
//
// Agrégateur choisi par PAIEMENT_FOURNISSEUR (variables d'environnement de Render, jamais dans le code ni le chat) :
// voir fournisseurs/. Sans agrégateur, rien ne change : WhatsApp (Réglages > Ventes) ou « Bientôt ».
'use strict';
const crypto = require('crypto');
const { choisirFournisseur, OPERATEURS } = require('./fournisseurs');

const ATTENTE_MAX_H = 24; // sans réponse de l'agrégateur après 24 h : expiré
const COMMANDES_EN_ATTENTE_MAX = 3; // par joueur, pour qu'un clic répété n'envoie pas dix demandes au téléphone
const REVERIFIER_S = 2; // le joueur qui attend (toutes les 3 s) ne fait pas poser plus d'une question toutes les 2 s à l'agrégateur

const erreur = (m, statut = 400) => Object.assign(new Error(m), { statut });

// Numéro de téléphone RDC : 0812345678, +243 81 234 56 78 ou 243812345678 donnent 243812345678.
function numeroRdc(v) {
  let t = String(v || '').replace(/[\s.\-()]/g, '');
  if (t.startsWith('+')) t = t.slice(1);
  if (t.startsWith('00')) t = t.slice(2);
  if (/^0\d{9}$/.test(t)) t = '243' + t.slice(1);
  if (/^\d{9}$/.test(t)) t = '243' + t;
  return /^243[89]\d{8}$/.test(t) ? t : null;
}

// Ce que voit le joueur d'une commande (jamais la référence interne de l'agrégateur ni le numéro complet).
const pourJoueur = (p) => ({
  id: p.id, objet: p.objet, statut: p.statut, francs: p.francs, detail: p.detail,
  telephone: p.telephone ? '•••' + String(p.telephone).slice(-4) : null, erreur: p.statut === 'echoue' ? p.erreur || null : null,
  cree_le: p.cree_le, paye_le: p.paye_le || null,
});

function creerPaiements(base, { bouquets, abonnement, env = process.env, fournisseur } = {}) {
  const f = fournisseur !== undefined ? fournisseur : choisirFournisseur(env);
  const site = String(env.SITE_URL || 'https://masano.online/').replace(/\/?$/, '/');
  // Adresse publique du serveur, pour le message de l'agrégateur (Render la donne dans RENDER_EXTERNAL_URL).
  const serveur = String(env.PAIEMENT_URL_SERVEUR || env.RENDER_EXTERNAL_URL || '').replace(/\/+$/, '');
  const lire = async (id, q = base) => (await q.query('SELECT * FROM paiements WHERE id = $1', [id])).rows[0] || null;

  // Ce qui sera livré, au prix du serveur, figé à la commande (un changement de prix ensuite ne change rien).
  function article(objet, choix) {
    if (objet === 'pieces') {
      const b = bouquets.liste()[Math.trunc(Number(choix))];
      if (!b || String(Math.trunc(Number(choix))) !== String(choix)) throw erreur('Bouquet inconnu.');
      return { choix: String(b.id), francs: b.francs, detail: { nom: b.nom, pieces: b.pieces, bouquet: b.id }, description: `Masano : ${b.pieces} pièces (${b.nom})` };
    }
    if (objet === 'kopoPlus') {
      const x = abonnement.formules().find((y) => y.id === choix);
      if (!x) throw erreur('Formule inconnue.');
      return { choix: x.id, francs: x.francs, detail: { nom: x.nom, jours: x.jours, formule: x.id }, description: `Masano : Kopo+ ${x.nom}` };
    }
    throw erreur('Achat inconnu.');
  }

  // Livraison : une seule fois (statut 'attente' ou 'expire' → 'paye' dans la même transaction que les pièces ou Kopo+).
  async function livrer(id, ref, recu) {
    let jusqu = null;
    const p = await base.transaction(async (q) => {
      const x = (await q.query("UPDATE paiements SET statut = 'paye', paye_le = now(), verifie_le = now(), erreur = NULL, ref_fournisseur = COALESCE(ref_fournisseur, $2) WHERE id = $1 AND statut IN ('attente', 'expire') RETURNING *", [id, ref || null])).rows[0];
      if (!x) return null; // déjà livré (deux messages de l'agrégateur en même temps), ou échoué
      const refTexte = `paiement ${x.id}${recu ? ' · ' + recu : ''}`;
      if (x.objet === 'pieces') await bouquets.crediter(q, x.compte_id, { id: x.detail.bouquet, nom: x.detail.nom, pieces: x.detail.pieces, francs: x.francs }, refTexte);
      else jusqu = await abonnement.prolonger(q, x.compte_id, { id: x.detail.formule, nom: x.detail.nom, jours: x.detail.jours, francs: x.francs }, refTexte);
      return x;
    });
    if (p && jusqu) abonnement.majSalles(p.compte_id, jusqu); // la couronne apparaît tout de suite à la table
    return p;
  }

  // Demande l'état à l'agrégateur, et applique la réponse. Renvoie la commande à jour.
  async function actualiser(p) {
    if (!f || !p || p.statut !== 'attente' && p.statut !== 'expire') return p;
    let v;
    try { v = await f.verifier(p); } catch (e) { console.error(`Paiement ${p.id} (${f.nom}) :`, e.message); await base.query('UPDATE paiements SET verifie_le = now() WHERE id = $1', [p.id]); return p; }
    if (v.statut === 'paye') {
      // Montant reçu (quand l'agrégateur le dit) au moins égal au prix, en francs congolais.
      if (v.francs != null && (Number(v.francs) < p.francs || (v.devise && v.devise !== 'CDF'))) {
        await base.query("UPDATE paiements SET statut = 'ecart', verifie_le = now(), erreur = $2, ref_fournisseur = COALESCE(ref_fournisseur, $3) WHERE id = $1 AND statut IN ('attente', 'expire')",
          [p.id, `Reçu ${v.francs} ${v.devise || 'CDF'} au lieu de ${p.francs} CDF`, v.ref || null]);
        console.error(`Paiement ${p.id} : montant reçu ${v.francs} ${v.devise || ''} pour ${p.francs} CDF, rien livré.`);
      } else await livrer(p.id, v.ref, v.recu);
    } else if (v.statut === 'echoue') {
      await base.query("UPDATE paiements SET statut = 'echoue', verifie_le = now(), erreur = $2 WHERE id = $1 AND statut IN ('attente', 'expire')", [p.id, String(v.raison || 'Paiement refusé ou annulé.').slice(0, 200)]);
    } else {
      await base.query('UPDATE paiements SET verifie_le = now() WHERE id = $1', [p.id]);
    }
    return lire(p.id);
  }

  const api = {
    pret: () => !!f,
    nom: () => (f ? f.nom : null),
    operateurs: () => (f ? (f.operateurs || OPERATEURS) : []),
    numeroRdc,

    // Une commande du joueur. `mobile` : l'en-tête de l'appli (X-Masano-Client), null pour le site.
    async commencer(compte, { objet, choix, telephone, operateur } = {}, mobile = null) {
      if (!f) throw erreur('Le paiement mobile money arrive bientôt.', 503);
      if (mobile && mobile.plateforme === 'ios') throw erreur('Les achats se font sur masano.online.', 403);
      const a = article(objet, choix);
      const ops = api.operateurs();
      const op = ops.find((o) => o.id === operateur);
      if (f.telephone !== false) {
        if (!op) throw erreur('Choisis ton opérateur mobile money.');
        telephone = numeroRdc(telephone);
        if (!telephone) throw erreur('Numéro mobile money invalide. Écris par exemple 0812345678.');
      } else telephone = null;
      const enAttente = (await base.query("SELECT count(*)::int AS n FROM paiements WHERE compte_id = $1 AND statut = 'attente' AND cree_le > now() - interval '15 minutes'", [compte.id])).rows[0].n;
      if (enAttente >= COMMANDES_EN_ATTENTE_MAX) throw erreur('Tu as déjà des paiements en cours. Confirme-les sur ton téléphone ou attends quelques minutes.', 429);
      const id = 'p_' + crypto.randomBytes(9).toString('base64url').replace(/[-_]/g, 'x');
      const p = (await base.query(`INSERT INTO paiements (id, compte_id, objet, choix, francs, detail, telephone, operateur, fournisseur)
        VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING *`, [id, compte.id, objet, a.choix, a.francs, JSON.stringify(a.detail), telephone, op ? op.id : null, f.nom])).rows[0];
      let r;
      try {
        r = await f.commencer(p, {
          description: a.description, compte: `${compte.pseudo}#${compte.numero}`,
          notification: serveur ? `${serveur}/api/paiements/retour/${f.nom}` : null,
          retour: `${site}?ouvrir=recharger&paiement=${id}`,
        });
      } catch (e) {
        console.error(`Paiement ${id} (${f.nom}), démarrage :`, e.message);
        await base.query("UPDATE paiements SET statut = 'echoue', erreur = $2 WHERE id = $1", [id, String(e.message).slice(0, 200)]);
        throw erreur(e.pourJoueur || 'Le paiement n\'a pas pu démarrer. Réessaie dans un instant.', 502);
      }
      await base.query('UPDATE paiements SET ref_fournisseur = $2 WHERE id = $1', [id, r.ref || null]);
      return {
        ...pourJoueur({ ...p, ref_fournisseur: r.ref }),
        redirection: r.redirection || null,
        message: r.message || (r.redirection ? 'Paie sur la page qui s\'ouvre, puis reviens ici.' : 'Confirme le paiement sur ton téléphone avec ton code secret mobile money.'),
      };
    },

    // Le joueur qui attend redemande l'état : on repose la question à l'agrégateur, pas plus d'une fois toutes les 5 s.
    async etat(compte, id) {
      let p = await lire(String(id || ''));
      if (!p || p.compte_id !== compte.id) throw erreur('Paiement introuvable.', 404);
      if (p.statut === 'attente' && (!p.verifie_le || Date.now() - new Date(p.verifie_le) > REVERIFIER_S * 1000)) p = await actualiser(p);
      return pourJoueur(p);
    },

    async historique(compte) {
      return (await base.query('SELECT * FROM paiements WHERE compte_id = $1 ORDER BY cree_le DESC LIMIT 20', [compte.id])).rows.map(pourJoueur);
    },

    // Message de l'agrégateur : il dit seulement quelle commande regarder. L'état vient toujours de f.verifier().
    async notification(nomFournisseur, req) {
      if (!f || nomFournisseur !== f.nom) return { ok: false };
      let quoi;
      try { quoi = await f.notification(req); } catch (e) { console.error(`Paiement, message de ${f.nom} :`, e.message); return { ok: false }; }
      if (!quoi) return { ok: false };
      const p = quoi.id ? await lire(String(quoi.id))
        : quoi.ref ? (await base.query('SELECT * FROM paiements WHERE fournisseur = $1 AND ref_fournisseur = $2', [f.nom, String(quoi.ref)])).rows[0] : null;
      if (!p) return { ok: false };
      await actualiser(p);
      return { ok: true };
    },

    // Chaque minute : les commandes en attente sont revérifiées (message de l'agrégateur perdu), puis expirent après 24 h.
    async tic() {
      if (!f) return;
      const l = (await base.query(`SELECT * FROM paiements WHERE statut = 'attente' AND cree_le > now() - make_interval(hours => $1)
        AND (verifie_le IS NULL OR verifie_le < now() - interval '1 minute') ORDER BY cree_le LIMIT 20`, [ATTENTE_MAX_H])).rows;
      for (const p of l) await actualiser(p);
      await base.query("UPDATE paiements SET statut = 'expire' WHERE statut = 'attente' AND cree_le < now() - make_interval(hours => $1)", [ATTENTE_MAX_H]);
    },

    // Tableau de bord : l'agrégateur branché, les dernières commandes et les problèmes à regarder.
    async resumeAdmin() {
      const commandes = (await base.query(`SELECT p.id, p.objet, p.francs, p.detail, p.telephone, p.operateur, p.fournisseur, p.ref_fournisseur, p.statut, p.erreur, p.cree_le, p.paye_le, c.pseudo, c.numero
        FROM paiements p JOIN comptes c ON c.id = p.compte_id ORDER BY p.cree_le DESC LIMIT 50`)).rows;
      const totaux = (await base.query(`SELECT statut, count(*)::int AS n, coalesce(sum(francs), 0)::int AS francs FROM paiements
        WHERE cree_le > now() - interval '30 days' GROUP BY statut`)).rows;
      return { fournisseur: f ? f.nom : null, pret: !!f, notification: serveur ? `${serveur}/api/paiements/retour/${f ? f.nom : '…'}` : null, commandes, totaux };
    },
    // Tableau de bord : « Revérifier » une commande (en attente, expirée) auprès de l'agrégateur.
    async reverifier(id) {
      const p = await lire(String(id || ''));
      if (!p) throw erreur('Paiement introuvable.', 404);
      return actualiser(p);
    },
    _actualiser: actualiser,
  };
  return api;
}

module.exports = { creerPaiements, numeroRdc };
