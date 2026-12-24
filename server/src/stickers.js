// Stickers animés (ergonomie/stickers/decisions-stickers.md) : on vend des utilisations d'un sticker.
// Un achat en pièces (quand l'admin ouvre la vente ; l'argent réel viendra avec le paiement mobile) ou un cadeau de l'admin donne par exemple 20 ou 50 envois ; chaque envoi en décompte un,
// vérifié ici ; à 0 le sticker se reverrouille. Tant que l'interrupteur « stickers » est éteint, rien ne s'envoie.
// Lignes rouges (strategie-pieces.md) : pas de tirage au sort, seulement du cosmétique, jamais de pièces changées en argent.
'use strict';

// Les dessins (SVG en morceaux et leurs mouvements) sont dans le jeu ; le serveur ne connaît que les noms.
const STICKERS = {
  ouf: { nom: 'Ouf !', pack: 'emotions' },
  rire: { nom: 'Je t’ai eu !', pack: 'emotions' },
  louche: { nom: 'Bluff ?', pack: 'emotions' },
  encore: { nom: 'Encore moi…', pack: 'emotions' },
  katapss: { nom: 'Katapss !', pack: 'emotions' },
  grrr: { nom: 'Grrr…', pack: 'emotions' },
  danse: { nom: 'On danse !', pack: 'ambiance' },
  dodo: { nom: 'Tu dors ?', pack: 'ambiance' },
  supporter: { nom: 'Allez la RDC !', pack: 'supporters' },
  // Deuxième lot (validé le 14/11) : les autres émotions d'une partie de cartes.
  quoi: { nom: 'Quoi ?!', pack: 'coupsDurs' },
  aie: { nom: 'Aïe aïe aïe', pack: 'coupsDurs' },
  pitie: { nom: 'Pitié !', pack: 'coupsDurs' },
  snif: { nom: 'Snif…', pack: 'coupsDurs' },
  serieux: { nom: 'Sérieux ?', pack: 'coupsDurs' },
  pfff: { nom: 'Pfff…', pack: 'coupsDurs' },
  hmm: { nom: 'Hmm…', pack: 'table' },
  chut: { nom: 'Chut…', pack: 'table' },
  frime: { nom: 'Trop facile', pack: 'table' },
  byebye: { nom: 'Bye bye !', pack: 'table' },
  bravo: { nom: 'Bravo !', pack: 'table' },
  revanche: { nom: 'Revanche !', pack: 'table' },
  // Troisième lot (validé le 24/12) : les danses, dans le pack Ambiance.
  ndombolo: { nom: 'Ndombolo !', pack: 'ambiance' },
  rumba: { nom: 'Rumba', pack: 'ambiance' },
  essuie: { nom: 'Essuie-glace !', pack: 'ambiance' },
};
const PACKS = {
  emotions: { nom: 'Émotions' },
  coupsDurs: { nom: 'Coups durs' },
  table: { nom: 'À la table' },
  ambiance: { nom: 'Ambiance' },
  supporters: { nom: 'Supporters' },
};
const stickersDuPack = (p) => Object.keys(STICKERS).filter((id) => STICKERS[id].pack === p);
const ATTENTE_MS = 5000; // un sticker toutes les 5 secondes au plus par joueur (règle de foule du 11/11)
const UTILISATIONS_MAX = 500; // par cadeau
const MESSAGE_MIN = 5, MESSAGE_MAX = 200;

// Groupes de joueurs pour les cadeaux de l'admin. Chaque critère coché s'ajoute aux autres (ET).
// n : le nombre que l'admin choisit (jours, parties) ; texte : ce que le tableau de bord affiche.
const CRITERES = {
  anciennete: { texte: 'Inscrits depuis au moins N jours', n: [1, 3650], sql: (i) => `c.cree_le <= now() - make_interval(days => $${i})` },
  nouveaux: { texte: 'Inscrits depuis moins de N jours', n: [1, 365], sql: (i) => `c.cree_le > now() - make_interval(days => $${i})` },
  google: { texte: 'Connectés avec Google', sql: () => 'c.auth_id IS NOT NULL' },
  invites: { texte: 'Invités (sans compte Google)', sql: () => 'c.auth_id IS NULL' },
  actifs: { texte: 'Venus jouer ces N derniers jours', n: [1, 365], sql: (i) => `c.vu_le > now() - make_interval(days => $${i})` },
  absents: { texte: 'Pas revenus depuis N jours', n: [1, 3650], sql: (i) => `c.vu_le <= now() - make_interval(days => $${i})` },
  parties: { texte: 'Au moins N parties jouées', n: [1, 100000], sql: (i) => `(SELECT count(*) FROM participations p WHERE p.compte_id = c.id) >= $${i}` },
  kopoPlus: { texte: 'Abonnés Kopo+', sql: () => 'c.kopo_plus_jusqu > now()' },
  createurs: { texte: 'Créateurs vérifiés', sql: () => 'c.parrain_createur' },
  parrains: { texte: 'Ont fait venir au moins N amis (parrainages validés)', n: [1, 1000], sql: (i) => `(SELECT count(*) FROM parrainages f WHERE f.parrain_id = c.id AND f.statut = 'valide') >= $${i}` },
  pays: { texte: 'D\'un pays (code à 2 lettres, ex. CD)', pays: true, sql: (i) => `upper(c.pays) = $${i}` },
};

const erreur = (m, statut = 400) => Object.assign(new Error(m), { statut });

// Réglage « stickers » : deux interrupteurs éteints au départ, `actif` (les stickers s'envoient) et `vente`
// (on peut les acheter en pièces), et les offres. Une offre donne `utilisations` envois d'un sticker, pour un prix
// en pièces ; le prix en francs congolais (mobile money : pas encore branché) en découle, au taux des pièces
// (strategie-pieces §5.3 : 200 pièces ≈ 500 FC), pour que payer en pièces ou en francs revienne au même.
// Un pack (2 stickers ou plus) se vend avec les mêmes offres, pour chacun de ses stickers, avec `remisePack` % de moins
// que les stickers achetés un par un : le prix suit donc la taille du pack.
const FC_PAR_PIECE = 2.5;
const enFrancs = (pieces) => Math.max(100, Math.round(pieces * FC_PAR_PIECE / 100) * 100);
const OFFRES_DEFAUT = {
  sticker: [{ utilisations: 20, pieces: 200, francs: 500 }, { utilisations: 50, pieces: 400, francs: 1000 }],
};
// Premiers prix (14/11), où les francs revenaient moins cher que les pièces : remplacés par les nouveaux.
const ANCIENNES_OFFRES = JSON.stringify([{ utilisations: 20, pieces: 300, francs: 500 }, { utilisations: 50, pieces: 600, francs: 1000 }]);
const REMISE_PACK = 33;
// Stickers de bienvenue (19/11) : offerts une fois à chaque joueur, nouveaux comme anciens, dès que les stickers sont allumés.
// utilisations 0 = pas de cadeau de bienvenue.
const BIENVENUE_DEFAUT = { stickers: ['katapss', 'rire', 'bravo'], utilisations: 10 };
function verifierBienvenue(b) {
  if (!b) return { ...BIENVENUE_DEFAUT, stickers: BIENVENUE_DEFAUT.stickers.slice() };
  const ids = [...new Set((Array.isArray(b.stickers) ? b.stickers : []).map(String))];
  if (ids.some((id) => !STICKERS[id])) throw erreur('Sticker de bienvenue inconnu.');
  if (ids.length > 6) throw erreur('6 stickers de bienvenue au plus.');
  const n = Math.trunc(Number(b.utilisations));
  if (!(n >= 0 && n <= 100)) throw erreur('Utilisations de bienvenue entre 0 et 100.');
  return { stickers: ids, utilisations: ids.length ? n : 0 };
}
function verifierReglage(v) {
  v = v || {};
  const remise = v.remisePack == null ? REMISE_PACK : Math.trunc(Number(v.remisePack));
  if (!(remise >= 0 && remise <= 60)) throw erreur('Remise des packs entre 0 et 60 %.');
  const out = { actif: v.actif === true, vente: v.vente === true, remisePack: remise, offres: {}, bienvenue: verifierBienvenue(v.bienvenue) };
  const l = Array.isArray(v.offres && v.offres.sticker) ? v.offres.sticker : OFFRES_DEFAUT.sticker;
  if (!l.length || l.length > 4) throw erreur('Entre 1 et 4 offres.');
  out.offres.sticker = l.map((o) => {
    const x = { utilisations: Math.trunc(Number(o && o.utilisations)), pieces: Math.trunc(Number(o && o.pieces)) };
    if (!(x.utilisations >= 1 && x.utilisations <= UTILISATIONS_MAX)) throw erreur(`Utilisations entre 1 et ${UTILISATIONS_MAX}.`);
    if (!(x.pieces >= 1 && x.pieces <= 1e6)) throw erreur('Prix invalide.');
    return { ...x, francs: enFrancs(x.pieces) };
  });
  return out;
}
// Prix d'un pack : la somme de ses stickers, moins la remise, arrondie (50 pièces, 100 FC) ; jamais au-dessus des stickers un par un.
const arrondi = (x, pas) => Math.max(pas, Math.round(x / pas) * pas);
function offresPack(r, pack) {
  const n = stickersDuPack(pack).length;
  if (n < 2) return [];
  const k = n * (1 - (r.remisePack == null ? REMISE_PACK : r.remisePack) / 100);
  return r.offres.sticker.map((o) => { const pieces = Math.min(n * o.pieces, arrondi(o.pieces * k, 50)); return { utilisations: o.utilisations, pieces, francs: enFrancs(pieces) }; });
}

// cible : { type: 'joueur', joueur: 'Pseudo#1234' ou identifiant } | { type: 'tous' } | { type: 'groupe', criteres: { anciennete: 30, google: true, … } }
// Rend la condition SQL (sur comptes c) et ses paramètres ; seulement des comptes actifs.
async function conditionCible(base, cible) {
  cible = cible || {};
  if (cible.type === 'tous') return { sql: "c.statut = 'actif'", params: [], resume: { type: 'tous' } };
  if (cible.type === 'joueur') {
    const t = String(cible.joueur || '').trim();
    const m = /^(.*)#(\d{4})$/.exec(t);
    const c = (m ? await base.query('SELECT id, pseudo, numero FROM comptes WHERE lower(pseudo) = lower($1) AND numero = $2', [m[1], m[2]])
      : await base.query('SELECT id, pseudo, numero FROM comptes WHERE id = $1', [t])).rows[0];
    if (!c) throw erreur('Joueur introuvable. Écris Pseudo#1234.', 404);
    return { sql: "c.statut = 'actif' AND c.id = $1", params: [c.id], resume: { type: 'joueur', id: c.id, nom: `${c.pseudo}#${c.numero}` } };
  }
  if (cible.type === 'groupe') {
    const cr = cible.criteres && typeof cible.criteres === 'object' ? cible.criteres : {};
    const conds = ["c.statut = 'actif'"], params = [], resume = {};
    for (const [k, v] of Object.entries(cr)) {
      const d = CRITERES[k];
      if (!d) throw erreur('Critère inconnu : ' + k);
      if (v === false || v == null || v === '') continue;
      if (d.n) {
        const n = Math.trunc(Number(v));
        if (!(n >= d.n[0] && n <= d.n[1])) throw erreur(`${d.texte} : N entre ${d.n[0]} et ${d.n[1]}.`);
        params.push(n); resume[k] = n;
      } else if (d.pays) {
        const p = String(v).trim().toUpperCase();
        if (!/^[A-Z]{2}$/.test(p)) throw erreur('Pays : code à 2 lettres (ex. CD).');
        params.push(p); resume[k] = p;
      } else resume[k] = true;
      conds.push(d.sql(params.length));
    }
    if (!Object.keys(resume).length) throw erreur('Choisis au moins un critère pour le groupe.');
    if (resume.google && resume.invites) throw erreur('Un joueur ne peut pas être à la fois connecté avec Google et invité.');
    return { sql: conds.join(' AND '), params, resume: { type: 'groupe', criteres: resume } };
  }
  throw erreur('Cible : un joueur, tous les joueurs ou un groupe.');
}

function creerStickers(base, reglages, comptes) {
  const reglage = () => { const r = reglages.get('stickers') || {}; return { actif: false, vente: false, remisePack: REMISE_PACK, ...r, bienvenue: r.bienvenue || BIENVENUE_DEFAUT, offres: { sticker: lireOffres(r.offres && r.offres.sticker) } }; };

  // Cadeau de bienvenue, une fois par compte (comptes.stickers_bienvenue) : donné la première fois que le joueur ouvre
  // ses stickers alors qu'ils sont allumés. Les joueurs déjà inscrits le reçoivent aussi. Rend true s'il vient d'être donné.
  async function donnerBienvenue(compteId) {
    const b = reglage().bienvenue;
    if (!b.utilisations || !b.stickers.length) return false;
    return base.transaction(async (q) => {
      const r = await q.query("UPDATE comptes SET stickers_bienvenue = now() WHERE id = $1 AND stickers_bienvenue IS NULL AND statut = 'actif' RETURNING id", [compteId]);
      if (!r.rows.length) return false;
      for (const id of b.stickers) {
        await q.query(`INSERT INTO stickers_soldes (compte_id, sticker, restants) VALUES ($1, $2, $3)
          ON CONFLICT (compte_id, sticker) DO UPDATE SET restants = stickers_soldes.restants + EXCLUDED.restants, maj_le = now()`, [compteId, id, b.utilisations]);
        await q.query("INSERT INTO stickers_mouvements (compte_id, sticker, nombre, motif, ref) VALUES ($1, $2, $3, 'bienvenue', 'bienvenue')", [compteId, id, b.utilisations]);
      }
      const noms = b.stickers.map((id) => `« ${STICKERS[id].nom} »`).join(', ');
      await q.query("INSERT INTO notifications (compte_id, type, texte, donnees) VALUES ($1, 'cadeau', $2, $3)",
        [compteId, `🎁 Cadeau de bienvenue : ${b.utilisations} envois de chacun de ces stickers, ${noms}. Envoie-les pendant une partie !`, JSON.stringify({ stickers: b.stickers, utilisations: b.utilisations, bienvenue: true })]);
      return true;
    });
  }
  const lireOffres = (l) => (!Array.isArray(l) || !l.length || JSON.stringify(l) === ANCIENNES_OFFRES ? OFFRES_DEFAUT.sticker : l.map((o) => ({ ...o, francs: enFrancs(o.pieces) })));
  const offres = (r) => ({ sticker: r.offres.sticker, packs: Object.fromEntries(Object.keys(PACKS).map((p) => [p, offresPack(r, p)])) });
  const catalogue = () => Object.entries(STICKERS).map(([id, s]) => ({ id, nom: s.nom, pack: s.pack }));
  const packs = () => Object.entries(PACKS).map(([id, p]) => ({ id, nom: p.nom, stickers: stickersDuPack(id) }));

  async function soldes(compteId) {
    const r = await base.query('SELECT sticker, restants FROM stickers_soldes WHERE compte_id = $1 AND restants > 0', [compteId]);
    return Object.fromEntries(r.rows.map((l) => [l.sticker, Number(l.restants)]));
  }

  // Ce qu'on offre : un sticker, ou tous les stickers d'un pack, `utilisations` fois chacun.
  function contenu({ sticker, pack, utilisations }) {
    const n = Math.trunc(Number(utilisations));
    if (!(n >= 1 && n <= UTILISATIONS_MAX)) throw erreur(`Utilisations entre 1 et ${UTILISATIONS_MAX}.`);
    if (pack) { if (!PACKS[pack]) throw erreur('Pack inconnu.'); return { ids: stickersDuPack(pack), n, quoi: `du pack « ${PACKS[pack].nom} »` }; }
    if (!STICKERS[sticker]) throw erreur('Sticker inconnu.');
    return { ids: [sticker], n, quoi: `du sticker « ${STICKERS[sticker].nom} »` };
  }

  return {
    STICKERS, PACKS, CRITERES,
    reglage, catalogue, packs, soldes,
    actif: () => reglage().actif === true,

    // Pour le joueur : catalogue, offres (achetables en pièces quand `vente`) et ses utilisations restantes.
    donnerBienvenue,
    async pourJoueur(compteId) {
      const r = reglage();
      if (compteId && r.actif === true) await donnerBienvenue(compteId).catch((e) => console.error('Stickers de bienvenue :', e.message));
      return { actif: r.actif === true, vente: r.actif === true && r.vente === true, stickers: catalogue(), packs: packs(), offres: offres(r), soldes: compteId ? await soldes(compteId) : {} };
    },

    // Achat en pièces : le prix vient d'ici (jamais du téléphone), débit et utilisations dans la même transaction.
    // { sticker } ou { pack }, et `offre` : la position de l'offre (0 = la première).
    async acheter(compte, { sticker, pack, offre }) {
      const r = reglage();
      if (!(r.actif && r.vente)) throw erreur('Les stickers ne sont pas encore en vente.', 403);
      const liste = pack ? (PACKS[pack] ? offresPack(r, pack) : null) : STICKERS[sticker] ? r.offres.sticker : null;
      if (!liste) throw erreur(pack ? 'Pack inconnu.' : 'Sticker inconnu.');
      const o = liste[Math.trunc(Number(offre))];
      if (!o) throw erreur('Offre inconnue.');
      const { ids, n, quoi } = contenu({ sticker, pack, utilisations: o.utilisations });
      const ref = `${pack ? 'pack:' + pack : sticker}:${n}`;
      const solde = await base.transaction(async (q) => {
        const reste = await comptes.mouvement(q, compte.id, -o.pieces, 'stickers', ref)
          .catch((e) => { throw /solde|insuffisant/i.test(e.message) || e.statut === 402 ? erreur(`Il te faut ${o.pieces} pièces.`, 402) : e; });
        for (const id of ids) {
          await q.query(`INSERT INTO stickers_soldes (compte_id, sticker, restants) VALUES ($1, $2, $3)
            ON CONFLICT (compte_id, sticker) DO UPDATE SET restants = stickers_soldes.restants + EXCLUDED.restants, maj_le = now()`, [compte.id, id, n]);
          await q.query("INSERT INTO stickers_mouvements (compte_id, sticker, nombre, motif, ref) VALUES ($1, $2, $3, 'achat', $4)", [compte.id, id, n, `${o.pieces} pièces`]);
        }
        return reste;
      });
      return { ok: true, solde, pieces: o.pieces, utilisations: n, stickers: ids, texte: `${n} utilisations ${quoi}`, soldes: await soldes(compte.id) };
    },

    async compter(cible) {
      const c = await conditionCible(base, cible);
      return { joueurs: (await base.query(`SELECT count(*)::int AS n FROM comptes c WHERE ${c.sql}`, c.params)).rows[0].n, cible: c.resume };
    },

    // Cadeau de l'admin : utilisations ajoutées à chaque joueur de la cible, et une notification avec le message
    // (obligatoire) qui explique pourquoi. Tout ou rien.
    async offrir({ cible, sticker, pack, utilisations, message }) {
      const msg = String(message || '').replace(/[<>]/g, '').replace(/\s+/g, ' ').trim();
      if (msg.length < MESSAGE_MIN || msg.length > MESSAGE_MAX) throw erreur(`Écris aux joueurs pourquoi tu leur offres ces stickers (${MESSAGE_MIN} à ${MESSAGE_MAX} caractères).`);
      const { ids, n, quoi } = contenu({ sticker, pack, utilisations });
      const c = await conditionCible(base, cible);
      return base.transaction(async (q) => {
        const comptes = (await q.query(`SELECT c.id FROM comptes c WHERE ${c.sql}`, c.params)).rows.map((l) => l.id);
        if (!comptes.length) throw erreur('Aucun joueur dans cette cible.');
        const cadeau = (await q.query('INSERT INTO stickers_cadeaux (cible, stickers, utilisations, message, joueurs) VALUES ($1,$2,$3,$4,$5) RETURNING id', [JSON.stringify(c.resume), ids, n, msg, comptes.length])).rows[0].id;
        const ref = 'cadeau-' + cadeau;
        for (const id of ids) {
          await q.query(`INSERT INTO stickers_soldes (compte_id, sticker, restants) SELECT x, $2, $3 FROM unnest($1::text[]) x
            ON CONFLICT (compte_id, sticker) DO UPDATE SET restants = stickers_soldes.restants + EXCLUDED.restants, maj_le = now()`, [comptes, id, n]);
          await q.query("INSERT INTO stickers_mouvements (compte_id, sticker, nombre, motif, ref) SELECT x, $2, $3, 'cadeau', $4 FROM unnest($1::text[]) x", [comptes, id, n, ref]);
        }
        const texte = `🎁 ${msg} Tu reçois ${n} utilisation${n > 1 ? 's' : ''} ${quoi}.`;
        await q.query("INSERT INTO notifications (compte_id, type, texte, donnees) SELECT x, 'cadeau', $2, $3 FROM unnest($1::text[]) x",
          [comptes, texte, JSON.stringify({ stickers: ids, utilisations: n, pack: pack || null, message: msg })]);
        return { id: Number(cadeau), joueurs: comptes.length, stickers: ids, utilisations: n, cible: c.resume };
      });
    },

    // Un envoi à la table : une utilisation de moins, seulement s'il en reste (vérifié en une seule requête).
    // Rend le nombre restant, ou null s'il n'en restait pas.
    async utiliser(compteId, sticker) {
      const r = await base.query('UPDATE stickers_soldes SET restants = restants - 1, utilises = utilises + 1, maj_le = now() WHERE compte_id = $1 AND sticker = $2 AND restants > 0 RETURNING restants', [compteId, sticker]);
      return r.rows.length ? Number(r.rows[0].restants) : null;
    },

    // Tableau de bord : cadeaux récents et utilisations en circulation par sticker.
    async resumeAdmin() {
      const cadeaux = (await base.query('SELECT id::int AS id, cible, stickers, utilisations, message, joueurs, cree_le FROM stickers_cadeaux ORDER BY id DESC LIMIT 30')).rows;
      const parSticker = (await base.query('SELECT sticker, sum(restants)::int AS restants, sum(utilises)::int AS utilises, count(*) FILTER (WHERE restants > 0)::int AS joueurs FROM stickers_soldes GROUP BY sticker')).rows;
      const bienvenueJoueurs = (await base.query("SELECT count(*)::int AS n FROM comptes WHERE stickers_bienvenue IS NOT NULL")).rows[0].n;
      return { bienvenueJoueurs, reglage: reglage(), offres: offres(reglage()), stickers: catalogue(), packs: packs(), criteres: Object.entries(CRITERES).map(([id, d]) => ({ id, texte: d.texte, n: d.n || null, pays: !!d.pays })), cadeaux, parSticker };
    },
  };
}

module.exports = { conditionCible, BIENVENUE_DEFAUT, creerStickers, verifierReglage, offresPack, STICKERS, PACKS, CRITERES, OFFRES_DEFAUT, REMISE_PACK, ATTENTE_MS };
