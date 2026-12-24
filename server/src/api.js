// API des joueurs (application web et mobile).
'use strict';
const express = require('express');
const { DEBLOCAGE, MISE_JOUEURS_MIN } = require('./salle-kopo');
const { etatJeuPour, NOMS_JEUX, communautesPubliques, versionPlusRecente, PLATEFORMES, evenementEnCours, totauxCahier, annonceVisible, splashPublic } = require('./reglages');
// Texte de l'annonce d'un événement : « 🎉 Week-end doré : pièces x2 sur les tables gratuites et bonus du jour x2, jusqu'à dimanche 22 h. »
const JOURS = ['dimanche', 'lundi', 'mardi', 'mercredi', 'jeudi', 'vendredi', 'samedi'];
function texteEvenement(ev) {
  const f = new Date(Date.parse(ev.fin) + 36e5); // heure de Kinshasa
  const quoi = [ev.pieces > 1 ? `pièces x${ev.pieces} sur les tables gratuites` : null, ev.bonus > 1 ? `bonus du jour x${ev.bonus}` : null].filter(Boolean).join(' et ');
  const quand = `${JOURS[f.getUTCDay()]} ${f.getUTCHours()} h${f.getUTCMinutes() ? String(f.getUTCMinutes()).padStart(2, '0') : ''}`;
  return `🎉 ${ev.nom}${quoi ? ' : ' + quoi : ''}, jusqu'à ${quand} !`;
}
const { COLONNES_CARTE } = require('./social');
const { permis } = require('./limites');

const MOTIFS = ['pseudo', 'insultes', 'triche', 'abandon', 'autre'];
const enveloppe = (fn) => (req, res) => fn(req, res).catch((e) => res.status(e.statut || 500).json({ erreur: e.statut ? e.message : 'Erreur du serveur.' }) && (e.statut || console.error(e)));
const publicCompte = (c) => c && { id: c.id, pseudo: c.pseudo, numero: c.numero, avatar: c.avatar, solde: c.solde, statut: c.statut, serieBonus: c.serie_bonus, dernierBonus: c.dernier_bonus, pays: c.pays || null, notifs: { rivalite: true, invitation: true, ami: true, bande: true, ...(c.notifs || {}) }, kopoPlus: !!(c.kopo_plus_jusqu && new Date(c.kopo_plus_jusqu) > new Date()), kopoPlusJusqu: c.kopo_plus_jusqu && new Date(c.kopo_plus_jusqu) > new Date() ? c.kopo_plus_jusqu : null, google: !!c.auth_id };

// Pays déduit du réseau (en-tête posé par Cloudflare quand il existe), sinon choisi par le joueur.
const paysReseau = (req) => { const p = String(req.get('cf-ipcountry') || '').toUpperCase(); return /^[A-Z]{2}$/.test(p) && p !== 'XX' ? p : null; };

// Appli mobile : en-tête « X-Masano-Client: android/1.2.0 » (ou ios/…). Renvoie { plateforme, version } ou null (site web).
function clientMobile(req) {
  const m = /^(android|ios)\/(\d{1,3}(?:\.\d{1,3}){0,3})\b/i.exec(String(req.get('x-masano-client') || '').trim());
  return m ? { plateforme: m[1].toLowerCase(), version: m[2] } : null;
}

// Adresse publique du site (liens légaux, liens d'invitation).
const adresseSite = (env) => String(env.SITE_URL || 'https://masano.online/').replace(/\/?$/, '/');

function routesJoueurs({ base, auth, comptes, reglages, ligue, social, parcours, parrainage, matchJour, bande, fleuve, push, stickers, bouquets, abonnement, paiements, legal, env = process.env }) {
  const r = express.Router();
  // Corps brut gardé pour les messages des agrégateurs de paiement : leur signature porte sur le texte exact reçu.
  r.use(express.json({ limit: '64kb', verify: (req, res, buf) => { if (req.url.startsWith('/paiements/retour/')) req.corpsBrut = buf; } })); // la copie du profil (PUT /profil) peut faire quelques dizaines de ko
  // Limite par adresse IP (large : en 4G, beaucoup de joueurs partagent la même adresse).
  r.use((req, res, next) => (permis('apiIp', req.ip) ? next() : res.status(429).json({ erreur: 'Trop de demandes. Réessaie dans une minute.' })));

  // Appli mobile trop ancienne (version minimale du tableau de bord) : 426, avec le lien du store.
  // /config reste ouvert pour que l'appli puisse afficher l'écran « Mets à jour ».
  r.use((req, res, next) => {
    const c = clientMobile(req);
    if (!c || req.path === '/config') return next();
    const m = (reglages.get('mobile') || {})[c.plateforme] || {};
    if (m.versionMin && versionPlusRecente(m.versionMin, c.version)) {
      return res.status(426).json({ erreur: 'Une nouvelle version de Masano est disponible. Mets l\'appli à jour pour continuer.', miseAJour: { plateforme: c.plateforme, versionMin: m.versionMin, store: m.store || null } });
    }
    next();
  });

  // Qui appelle ? (jeton Kopo dans l'en-tête Authorization: Bearer …)
  async function joueur(req, res, next) {
    const jeton = (req.get('authorization') || '').replace(/^Bearer\s+/i, '');
    const id = await auth.verifierJoueur(jeton);
    const c = id && (await comptes.statut(id));
    if (!c || c.statut === 'supprime') return res.status(401).json({ erreur: 'Connexion requise.' });
    if (c.statut === 'banni') return res.status(403).json({ erreur: 'Ce compte est banni.' });
    if (!permis('apiCompte', c.id)) return res.status(429).json({ erreur: 'Trop de demandes. Réessaie dans une minute.' });
    req.compte = c;
    next();
  }

  // Ce que l'application lit au démarrage : annonce, maintenance, version minimale.
  // Seule l'origine compte (https://xxxx.supabase.co) : un chemin collé par erreur
  // (/rest/v1, slash final) casserait l'adresse de connexion.
  function origineSupabase(u) {
    try { return new URL(/^https?:\/\//.test(u.trim()) ? u.trim() : 'https://' + u.trim()).origin; } catch (e) { return null; }
  }
  r.get('/config', enveloppe(async (req, res) => {
    const t = reglages.tout();
    // État des jeux pour ce joueur (s'il envoie son jeton) : un testeur voit les jeux réservés aux testeurs.
    let pseudo = null;
    const jeton = (req.get('authorization') || '').replace(/^Bearer\s+/i, '');
    if (jeton && (t.jeux.inter8 === 'testeurs' || t.jeux.kopo === 'testeurs')) {
      try { const id = await auth.verifierJoueur(jeton); const c = id && (await comptes.statut(id)); pseudo = c && c.pseudo; } catch (e) {}
    }
    const jeux = Object.fromEntries(Object.keys(NOMS_JEUX).map((j) => [j, etatJeuPour(t.jeux, j, pseudo)]));
    const mobile = t.mobile || {};
    const client = clientMobile(req);
    const site = adresseSite(env);
    // Événement en cours (Pilotage) : annoncé tout seul (fenêtre d'annonce du site et de l'appli, une fois par texte)
    // quand aucune annonce de l'admin n'est affichée.
    const ev = evenementEnCours(t.evenement);
    const annonce = annonceVisible(t.annonce) ? t.annonce.texte : ev ? texteEvenement(ev) : null;
    res.json({ jeux, annonce, evenement: ev ? { nom: ev.nom, fin: ev.fin, pieces: ev.pieces, bonus: ev.bonus } : null, maintenance: t.maintenance.active ? t.maintenance.message : null, versionMin: t.versionMin, tables: t.tables, deblocage: DEBLOCAGE, miseJoueursMin: MISE_JOUEURS_MIN, pot: t.pot, remiseAFlot: t.remiseAFlot.seuil, messages: t.messagesRapides,
      cahierTotaux: totauxCahier(t.cahierTotaux), // montants d'élimination du Cahier [petit, grand] (boutons du site et de l'appli)
      rythme: t.rythme, // temps entre les coups (Réglages > Rythme des parties), pour les parties que le site fait tourner lui-même
      cahier: t.cahier, // barème du mode Cahier (Pilotage), pour les parties que le site fait tourner lui-même
      stickers: { actif: !!(t.stickers && t.stickers.actif), vente: !!(t.stickers && t.stickers.actif && t.stickers.vente) }, // stickers animés : grisés tant que l'admin ne les allume pas
      communautes: communautesPubliques(t.communautes), // groupes à rejoindre (bouton Partager)
      fleuve: (t.fleuve && t.fleuve.etat) || 'ferme', // Le Fleuve : ferme, testeurs (GET /fleuve dit si ce joueur y a accès) ou ouvert
      // Fenêtre « Nouveau » : le Fleuve dès son lancement (il remplace la Bande et le Match du jour), sinon la Bande.
      nouveaute: t.fleuve && t.fleuve.lance ? 'fleuve' : t.nouveaute && t.nouveaute.bande ? 'bande' : null,
      fleuveLance: (t.fleuve && t.fleuve.lance) || null, // date du lancement : badge NOUVEAU 7 jours, cartes Match du jour et Bande retirées
      // Connexion Google : active quand CONNEXION_GOOGLE=1 et que Google est activé dans Supabase.
      google: env.CONNEXION_GOOGLE === '1' && env.SUPABASE_URL ? origineSupabase(env.SUPABASE_URL) : null,
      // Applis mobiles : connexion Google native par le SDK Supabase (adresse + clé publique « anon », pas secrète).
      supabase: env.SUPABASE_URL ? { url: origineSupabase(env.SUPABASE_URL), cleAnon: env.SUPABASE_ANON_KEY || null } : null,
      googleObligatoire: env.CONNEXION_GOOGLE === '1' && !!env.SUPABASE_URL, // en ligne et entre amis : compte Google exigé
      // Versions minimales des applis et liens des stores ; miseAJour = true si l'appli qui appelle est trop ancienne.
      mobile: Object.fromEntries(PLATEFORMES.map((p) => [p, { versionMin: (mobile[p] && mobile[p].versionMin) || null, store: (mobile[p] && mobile[p].store) || null }])),
      miseAJour: !!(client && mobile[client.plateforme] && mobile[client.plateforme].versionMin && versionPlusRecente(mobile[client.plateforme].versionMin, client.version)),
      // pages : liens légaux de Paramètres (tableau de bord, « Pages légales »), dans l'ordre : le site et les applis
      // les affichent tels quels, une page ajoutée ou renommée apparaît sans mise à jour.
      liens: { site, conditions: site + 'legal/conditions.html', confidentialite: site + 'legal/confidentialite.html', support: env.SUPPORT_URL || null,
        pages: legal ? legal.liens(site) : [{ cle: 'conditions', titre: "Conditions d'utilisation", lien: site + 'legal/conditions.html' }, { cle: 'confidentialite', titre: 'Politique de confidentialité', lien: site + 'legal/confidentialite.html' }] },
      // Écran de chargement choisi dans le tableau de bord (null = l'écran habituel) : gardé par le site et les applis
      // pour l'ouverture suivante, montré seulement entre debut et fin.
      splash: splashPublic(t.splash),
      push: { web: !!(push && push.cle()), natif: !!(push && push.fcmActif && push.fcmActif()) },
    });
  }));

  // Pages légales (CGU, confidentialité…) : lues par legal/*.html du site, ouvert aussi depuis les applis.
  // Publiques, sans jeton ; le contenu est déjà nettoyé à l'enregistrement (legal.js).
  r.get('/legal', (req, res) => {
    const site = adresseSite(env);
    res.set('Cache-Control', 'public, max-age=60');
    res.json({ pages: legal ? legal.liste().filter((p) => p.visible).map((p) => ({ cle: p.cle, titre: p.titre, version: p.version, versionTexte: p.versionTexte, lien: site + p.lien })) : [] });
  });
  r.get('/legal/:cle', enveloppe(async (req, res) => {
    const p = legal && (await legal.page(req.params.cle));
    if (!p) return res.status(404).json({ erreur: 'Page introuvable.' });
    const site = adresseSite(env);
    res.set('Cache-Control', 'public, max-age=60');
    res.json({ cle: p.cle, titre: p.titre, version: p.version, versionTexte: p.versionTexte, html: p.html, majLe: p.majLe, lien: site + p.lien,
      // Autres pages, pour les liens entre pages légales en bas de page.
      autres: legal.liste().filter((x) => x.visible && x.cle !== p.cle).map((x) => ({ cle: x.cle, titre: x.titre, lien: x.lien })) });
  }));

  // Jouer sans compte (invité). Le compte pourra être rattaché à Google ou au téléphone ensuite.
  // Limite : 20 comptes invités par adresse et par heure (évite les créations en masse).
  const parIp = new Map();
  setInterval(() => parIp.clear(), 3600e3).unref();
  r.post('/invite', enveloppe(async (req, res) => {
    if (!(reglages.get('inscriptions') || {}).invites) return res.status(403).json({ erreur: 'Les nouveaux comptes sans Google sont fermés pour l\'instant. Connecte-toi avec Google pour jouer.' });
    const n = (parIp.get(req.ip) || 0) + 1; parIp.set(req.ip, n);
    if (n > 20 && process.env.KOPO_TESTS !== '1') return res.status(429).json({ erreur: 'Trop de comptes créés depuis ce réseau. Réessaie plus tard.' });
    const c = await comptes.creer({ pseudo: req.body.pseudo, pays: paysReseau(req) });
    await comptes.presence(c.id, clientMobile(req));
    res.json({ jeton: await auth.jetonJoueur(c.id), compte: publicCompte(c) });
  }));

  // Connexion Google ou téléphone (jeton Supabase). Avec un jeton invité : rattache ce compte.
  r.post('/connexion', enveloppe(async (req, res) => {
    const s = await auth.verifierSupabase(req.body.jetonSupabase);
    if (!s || !s.sub) return res.status(401).json({ erreur: 'Connexion refusée.' });
    // Connexion « anonyme » de Supabase (si elle était activée par erreur) : ce n'est pas un compte Google.
    if (s.is_anonymous === true) return res.status(401).json({ erreur: 'Connecte-toi avec Google.' });
    let c = await comptes.parAuth(s.sub);
    const idInvite = req.body.jeton ? await auth.verifierJoueur(req.body.jeton).catch(() => null) : null;
    if (!c && idInvite) c = await comptes.lier(idInvite, s.sub);
    // Le nom Google n'est jamais repris comme pseudo (vie privée) : pseudo de l'appareil ou Joueur1234.
    if (!c) c = await comptes.creer({ pseudo: req.body.pseudo, authId: s.sub }).catch((e) => {
      if (e.statut === 400) return comptes.creer({ authId: s.sub }); // pseudo de l'appareil refusé : pseudo par défaut
      throw e;
    });
    if (c.statut === 'banni') return res.status(403).json({ erreur: 'Ce compte est banni.' });
    // Invité de ce téléphone et compte Google déjà existant : l'invité est réuni au compte Google (un joueur, pas deux).
    if (idInvite && idInvite !== c.id) {
      const f = await comptes.fusionnerInvite(idInvite, c.id).catch((e) => { console.error('fusion invité', e.message); return null; });
      if (f && f.pieces) c = (await comptes.lire(c.id)) || c;
    }
    await comptes.presence(c.id, clientMobile(req));
    await comptes.noterEmail(c.id, s.email);
    // Empreinte du compte Google (anti-abus du parrainage), puis le code du lien d'invitation s'il y en a un.
    let parrain = null;
    if (parrainage) {
      await parrainage.noterConnexion(c.id, s);
      if (req.body.parrain) parrain = await parrainage.lier(c.id, req.body.parrain).catch((e) => ({ ok: false, erreur: e.statut ? e.message : 'Parrainage impossible.' }));
    }
    res.json({ jeton: await auth.jetonJoueur(c.id), compte: publicCompte(c), parrainage: parrain });
  }));

  // Renouveler son jeton (valable 90 jours) sans se reconnecter : l'appli l'appelle au démarrage, par exemple une fois par semaine.
  r.post('/jeton', joueur, enveloppe(async (req, res) => {
    await comptes.presence(req.compte.id, clientMobile(req));
    res.json({ jeton: await auth.jetonJoueur(req.compte.id), expireDans: 90 * 24 * 3600 });
  }));

  r.get('/moi', joueur, enveloppe(async (req, res) => {
    await comptes.presence(req.compte.id, clientMobile(req));
    res.json({ compte: publicCompte(req.compte), lie: !!req.compte.auth_id, quotaPseudo: await comptes.quotaPseudo(req.compte.id) });
  }));
  r.patch('/moi', joueur, enveloppe(async (req, res) => {
    const compte = await comptes.changerProfil(req.compte.id, req.body);
    res.json({ compte: publicCompte(compte), quotaPseudo: await comptes.quotaPseudo(req.compte.id) });
  }));
  r.delete('/moi', joueur, enveloppe(async (req, res) => { await comptes.supprimer(req.compte.id); if (push) await push.oublier(req.compte.id); res.json({ ok: true }); }));

  // --- Notifications push : clé publique, abonnement de ce téléphone, types coupés
  r.get('/push', joueur, enveloppe(async (req, res) => res.json(push ? await push.etat(req.compte.id) : { actif: false })));
  r.post('/push/abonnement', joueur, enveloppe(async (req, res) => res.json(await push.abonner(req.compte.id, req.body.abonnement, req.body.appareil))));
  r.delete('/push/abonnement', joueur, enveloppe(async (req, res) => res.json(await push.desabonner(req.compte.id, req.body.endpoint))));
  // Applis mobiles : jeton FCM de l'appareil (Android, ou iOS par Firebase qui passe par APNs).
  r.post('/push/natif', joueur, enveloppe(async (req, res) => res.json(await push.abonnerNatif(req.compte.id, req.body || {}))));
  r.delete('/push/natif', joueur, enveloppe(async (req, res) => res.json(await push.desabonnerNatif(req.compte.id, req.body && req.body.jeton))));
  r.patch('/push/prefs', joueur, enveloppe(async (req, res) => res.json(await push.changerPrefs(req.compte.id, req.body))));

  // --- Parcours de saison, collection, boutique (apparences seulement)
  r.get('/parcours', joueur, enveloppe(async (req, res) => res.json(await parcours.etat(req.compte))));
  r.post('/parcours/recuperer', joueur, enveloppe(async (req, res) => res.json(await parcours.recuperer(req.compte, req.body.palier, req.body.voie))));
  r.get('/collection', joueur, enveloppe(async (req, res) => res.json(await parcours.collection(req.compte))));
  r.post('/collection/equiper', joueur, enveloppe(async (req, res) => res.json(await parcours.equiper(req.compte, req.body.objet))));
  // Stickers animés : catalogue, offres (pas encore en vente) et utilisations restantes du joueur.
  r.get('/stickers', joueur, enveloppe(async (req, res) => res.json(await stickers.pourJoueur(req.compte.id))));
  r.post('/stickers/acheter', joueur, enveloppe(async (req, res) => res.json(await stickers.acheter(req.compte, req.body || {}))));
  // Bouquets de pièces (argent réel) : prix fixés ici, au taux des stickers ; le paiement mobile money n'est pas encore branché.
  // whatsapp : numéro qui reçoit les commandes tant que le mobile money n'est pas branché (null = « Bientôt »).
  const whatsappAchat = () => ((reglages.get('achat') || {}).whatsapp) || null;
  r.get('/bouquets', joueur, (req, res) => res.json({ solde: req.compte.solde, ...bouquets.pourJoueur(), whatsapp: whatsappAchat() }));
  // Abonnement Kopo+ (micro en salle, couronne dorée) : prix en francs congolais, l'abonnement du joueur, micro prêt ou non.
  r.get('/abonnement', joueur, (req, res) => res.json({ ...abonnement.pourJoueur(req.compte), whatsapp: whatsappAchat(), compte: req.compte.pseudo + '#' + req.compte.numero }));
  // Page « Recharger » (site et APK seulement) : pièces et Kopo+ ensemble, avec le nom du compte à donner en payant.
  r.get('/recharger', joueur, (req, res) => res.json({
    solde: req.compte.solde, compte: req.compte.pseudo + '#' + req.compte.numero, whatsapp: whatsappAchat(),
    pieces: bouquets.pourJoueur(), kopoPlus: abonnement.pourJoueur(req.compte),
  }));
  // Paiement en ligne (agrégateur mobile money, voir paiements.js) : site et APK du site, jamais les applis des stores.
  // operateurs : les choix proposés au joueur ; vide quand aucun agrégateur n'est branché.
  r.get('/paiements', joueur, enveloppe(async (req, res) => res.json({ pret: !!(paiements && paiements.pret()), operateurs: paiements ? paiements.operateurs() : [], historique: paiements ? await paiements.historique(req.compte) : [] })));
  r.post('/paiements', joueur, enveloppe(async (req, res) => {
    if (!paiements) throw Object.assign(new Error('Le paiement mobile money arrive bientôt.'), { statut: 503 });
    if (!permis('paiementCompte', req.compte.id)) return res.status(429).json({ erreur: 'Trop de paiements demandés. Réessaie dans une minute.' });
    res.json(await paiements.commencer(req.compte, req.body || {}, clientMobile(req)));
  }));
  r.get('/paiements/:id', joueur, enveloppe(async (req, res) => res.json(await paiements.etat(req.compte, req.params.id))));
  // Message de l'agrégateur (sans compte joueur) : il dit seulement quelle commande regarder, le serveur vérifie lui-même.
  r.post('/paiements/retour/:fournisseur', express.urlencoded({ extended: false, limit: '64kb' }), enveloppe(async (req, res) => {
    if (paiements) await paiements.notification(req.params.fournisseur, req);
    res.json({ ok: true });
  }));
  // Essai de bienvenue : 7 jours de Kopo+, une seule fois, compte Google.
  r.post('/abonnement/essai', joueur, enveloppe(async (req, res) => res.json(await abonnement.essayer(req.compte))));
  r.get('/boutique', joueur, enveloppe(async (req, res) => res.json({ solde: req.compte.solde, objets: parcours.catalogue(), ...(await parcours.collection(req.compte)) })));
  r.post('/boutique/acheter', joueur, enveloppe(async (req, res) => res.json(await parcours.acheter(req.compte, req.body.objet))));

  // --- Ligue classée et saisons
  r.get('/ligue', joueur, enveloppe(async (req, res) => res.json(await ligue.etat(req.compte))));
  r.post('/ligue/vu', joueur, enveloppe(async (req, res) => { await ligue.marquerVu(req.compte.id); res.json({ ok: true }); }));
  r.get('/classement', joueur, enveloppe(async (req, res) => res.json(await ligue.classement(req.compte, String(req.query.type || 'mondial'), { pays: req.query.pays, limite: req.query.limite }))));

  // --- Match du jour et Bande (competition-amis.md)
  r.get('/match-jour', joueur, enveloppe(async (req, res) => res.json(await matchJour.etat(req.compte))));
  r.get('/match-jour/classement', joueur, enveloppe(async (req, res) => res.json(await matchJour.classement(req.compte, String(req.query.type || 'mondial'), { limite: req.query.limite }))));
  // --- Le Fleuve (fleuve.md) : cartes du Congo et du Niger, pagaies, étoiles. On joue dans la salle « fleuve ».
  if (fleuve) {
    r.get('/fleuve', joueur, enveloppe(async (req, res) => res.json(await fleuve.etat(req.compte))));
    r.post('/fleuve/pagaie', joueur, enveloppe(async (req, res) => res.json(await fleuve.acheterPagaie(req.compte))));
    r.get('/fleuve/:fleuve/:numero', joueur, enveloppe(async (req, res) => res.json(await fleuve.etape(req.compte, req.params.fleuve, req.params.numero))));
  }
  r.get('/bandes', joueur, enveloppe(async (req, res) => res.json(await bande.mesBandes(req.compte))));
  r.post('/bandes', joueur, enveloppe(async (req, res) => res.json(await bande.creer(req.compte, req.body || {}))));
  r.get('/bandes/ouvertes', joueur, enveloppe(async (req, res) => res.json(await bande.ouvertes(req.compte, req.query.pays))));
  r.post('/bandes/rejoindre', joueur, enveloppe(async (req, res) => res.json(await bande.rejoindre(req.compte, req.body.code))));
  r.get('/bandes/:id', joueur, enveloppe(async (req, res) => res.json(await bande.etat(req.compte, req.params.id))));
  r.patch('/bandes/:id', joueur, enveloppe(async (req, res) => res.json(await bande.modifier(req.compte, req.params.id, req.body || {}))));
  r.post('/bandes/:id/miser', joueur, enveloppe(async (req, res) => { await bande.inscrire(req.compte, req.params.id); res.json(await bande.etat(await comptes.lire(req.compte.id), req.params.id)); }));
  r.post('/bandes/:id/auto', joueur, enveloppe(async (req, res) => res.json(await bande.auto(req.compte, req.params.id, !!(req.body && req.body.auto)))));
  r.post('/bandes/:id/demander', joueur, enveloppe(async (req, res) => res.json(await bande.demander(req.compte, req.params.id))));
  r.post('/bandes/:id/demandes/:compte', joueur, enveloppe(async (req, res) => res.json(await bande.repondre(req.compte, req.params.id, req.params.compte, !!(req.body && req.body.accepter)))));
  r.post('/bandes/:id/quitter', joueur, enveloppe(async (req, res) => res.json(await bande.quitter(req.compte, req.params.id))));
  r.delete('/bandes/:id/membres/:compte', joueur, enveloppe(async (req, res) => res.json(await bande.quitter(req.compte, req.params.id, req.params.compte))));

  r.post('/bonus-du-jour', joueur, enveloppe(async (req, res) => res.json(await comptes.bonusDuJour(req.compte.id))));
  r.post('/recompense', joueur, enveloppe(async (req, res) => res.json(await comptes.recompense(req.compte.id, req.body || {}))));
  r.post('/cadeau-fondateur', joueur, enveloppe(async (req, res) => res.json(await comptes.cadeauFondateur(req.compte.id))));
  r.post('/remise-a-flot', joueur, enveloppe(async (req, res) => res.json(await comptes.remiseAFlot(req.compte.id))));
  r.get('/pieces', joueur, enveloppe(async (req, res) => res.json({ solde: req.compte.solde, historique: await comptes.historique(req.compte.id) })));

  // Retrouver un joueur par pseudo#numéro (amis, signalement).
  async function cible(texte) {
    const m = /^(.{3,16})#(\d{4})$/.exec(String(texte || '').trim());
    if (m) return (await base.query("SELECT id, pseudo, numero, avatar FROM comptes WHERE lower(pseudo) = lower($1) AND numero = $2 AND statut <> 'supprime'", [m[1], m[2]])).rows[0];
    const t = String(texte || '').trim();
    return (await base.query("SELECT id, pseudo, numero, avatar FROM comptes WHERE (id = $1 OR lower(pseudo) = lower($1)) AND statut <> 'supprime' LIMIT 1", [t])).rows[0];
  }

  r.post('/signaler', joueur, enveloppe(async (req, res) => {
    const c = await cible(req.body.cible);
    if (!c || c.id === req.compte.id) return res.status(404).json({ erreur: 'Joueur introuvable.' });
    if (!MOTIFS.includes(req.body.motif)) return res.status(400).json({ erreur: 'Motif inconnu.' });
    const recent = await base.query("SELECT count(*)::int AS n FROM signalements WHERE auteur_id = $1 AND cree_le > now() - interval '1 day'", [req.compte.id]);
    if (recent.rows[0].n >= 20) return res.status(429).json({ erreur: 'Trop de signalements aujourd\'hui.' });
    await base.query('INSERT INTO signalements (auteur_id, cible_id, motif, details, partie_id) VALUES ($1,$2,$3,$4,$5)', [req.compte.id, c.id, req.body.motif, String(req.body.details || '').slice(0, 500) || null, req.body.partie || null]);
    res.json({ ok: true });
  }));

  // Partie en ligne impossible à ouvrir (site ou appli) : le jeu envoie l'étape qui a lâché, pour qu'on voie
  // dans le Journal du tableau de bord pourquoi un joueur précis ne peut pas jouer (WebSocket bloquée par son
  // réseau ou un bloqueur, serveur qui refuse…). Un rapport par compte toutes les 10 minutes, 60 par heure en tout.
  const rapportsConnexion = { parCle: new Map(), heure: 0, n: 0 };
  r.post('/connexion-ratee', joueur, enveloppe(async (req, res) => {
    const maintenant = Date.now(), cle = req.compte.id;
    if (maintenant - (rapportsConnexion.parCle.get(cle) || 0) < 10 * 60e3) return res.json({ ok: true });
    if (maintenant - rapportsConnexion.heure > 36e5) { rapportsConnexion.heure = maintenant; rapportsConnexion.n = 0; rapportsConnexion.parCle.clear(); }
    if (++rapportsConnexion.n > 60) return res.json({ ok: true });
    rapportsConnexion.parCle.set(cle, maintenant);
    const b = req.body || {};
    const texte = (v, n) => (v == null ? null : String(v).slice(0, n));
    const c = clientMobile(req);
    const details = {
      etape: texte(b.etape, 20), code: b.code == null ? null : texte(b.code, 12), message: texte(b.message, 120),
      sonde: texte(b.sonde, 20), lien: texte(b.lien, 8), essais: Number(b.essais) || null, duree: Number(b.duree) || null, salle: texte(b.salle, 20),
      client: c ? `${c.plateforme}/${c.version}` : 'site', appareil: texte(req.get('user-agent'), 160), pays: paysReseau(req),
    };
    console.log('Connexion ratée :', req.compte.pseudo, JSON.stringify(details));
    await base.query('INSERT INTO journal_admin (action, cible, details) VALUES ($1,$2,$3)', ['connexion:ratee', req.compte.id, JSON.stringify(details)]);
    res.json({ ok: true });
  }));

  r.get('/bloques', joueur, enveloppe(async (req, res) => res.json((await base.query('SELECT c.id, c.pseudo, c.numero FROM blocages b JOIN comptes c ON c.id = b.bloque_id WHERE b.compte_id = $1', [req.compte.id])).rows)));
  r.post('/bloques', joueur, enveloppe(async (req, res) => {
    const c = await cible(req.body.cible);
    if (!c || c.id === req.compte.id) return res.status(404).json({ erreur: 'Joueur introuvable.' });
    await base.query('INSERT INTO blocages (compte_id, bloque_id) VALUES ($1,$2) ON CONFLICT DO NOTHING', [req.compte.id, c.id]);
    await base.query('DELETE FROM amis WHERE (compte_id = $1 AND ami_id = $2) OR (compte_id = $2 AND ami_id = $1)', [req.compte.id, c.id]);
    await base.query('DELETE FROM demandes_ami WHERE (de_id = $1 AND a_id = $2) OR (de_id = $2 AND a_id = $1)', [req.compte.id, c.id]);
    res.json({ ok: true });
  }));
  r.delete('/bloques/:id', joueur, enveloppe(async (req, res) => { await base.query('DELETE FROM blocages WHERE compte_id = $1 AND bloque_id = $2', [req.compte.id, req.params.id]); res.json({ ok: true }); }));

  r.get('/amis', joueur, enveloppe(async (req, res) => res.json((await base.query(`SELECT c.id, c.pseudo, c.numero, c.avatar, ${COLONNES_CARTE}, c.vu_le, c.vu_le > now() - interval '2 minutes' AS en_ligne FROM amis a JOIN comptes c ON c.id = a.ami_id WHERE a.compte_id = $1 AND c.statut <> 'supprime' ORDER BY c.pseudo`, [req.compte.id])).rows)));
  // Ajouter un ami : envoie une demande, qu'il accepte ou refuse (sauf s'il m'avait déjà demandé).
  r.post('/amis', joueur, enveloppe(async (req, res) => {
    const c = await cible(req.body.cible);
    if (!c || c.id === req.compte.id) return res.status(404).json({ erreur: 'Joueur introuvable. Écris son pseudo#numéro, par exemple Kevin#1290.' });
    res.json(await social.demanderAmi(req.compte, c));
  }));
  r.get('/amis/demandes', joueur, enveloppe(async (req, res) => res.json(await social.demandesAmi(req.compte.id))));
  r.post('/amis/demandes/:id/accepter', joueur, enveloppe(async (req, res) => res.json(await social.accepterAmi(req.compte, req.params.id))));
  r.post('/amis/demandes/:id/refuser', joueur, enveloppe(async (req, res) => res.json(await social.refuserAmi(req.compte, req.params.id))));
  r.delete('/amis/demandes/:id', joueur, enveloppe(async (req, res) => res.json(await social.annulerDemande(req.compte, req.params.id))));
  // Inviter un ami dans ma salle (il reçoit une notification avec le code).
  r.post('/amis/:id/inviter', joueur, enveloppe(async (req, res) => {
    const code = String(req.body.code || '').toUpperCase();
    const salle = require('./salle-kopo').salleParCode(code); // le jeu de la table (Kopo ou Inter (8)), pour l'appli de l'ami
    res.json(await social.inviter(req.compte, req.params.id, code, salle ? salle.jeu : null));
  }));

  // --- Rivalités et notifications
  // --- Parrainage : mon lien, mes filleuls ; saisir le code d'un parrain (compte Google neuf)
  r.get('/parrainage', joueur, enveloppe(async (req, res) => res.json(await parrainage.etat(req.compte))));
  r.post('/parrainage', joueur, enveloppe(async (req, res) => {
    const x = await parrainage.lier(req.compte.id, req.body.code);
    if (!x.ok) return res.status(400).json({ erreur: x.erreur });
    res.json(x);
  }));

  // --- Statistiques et sauvegarde du profil
  // Statistiques tenues par le serveur (toutes les parties finies sur ce compte) : le téléphone les compare
  // aux siennes, pour qu'un profil perdu sur le téléphone ne remette pas tout à zéro.
  r.get('/statistiques', joueur, enveloppe(async (req, res) => {
    const s = (await base.query(`SELECT
        count(*) FILTER (WHERE NOT p.avec_robots)::int AS parties,
        count(*) FILTER (WHERE NOT p.avec_robots AND pa.place = 1)::int AS victoires,
        count(*) FILTER (WHERE NOT p.avec_robots AND pa.place <= 2 AND p.nb_joueurs >= 2)::int AS finales,
        count(*) FILTER (WHERE NOT p.avec_robots AND pa.place = p.nb_joueurs AND p.nb_joueurs >= 2)::int AS elimine_premier,
        coalesce(sum(p.nb_joueurs - pa.place) FILTER (WHERE NOT p.avec_robots AND p.nb_joueurs > pa.place), 0)::int AS battus,
        count(*) FILTER (WHERE p.avec_robots)::int AS entrainement_parties,
        count(*) FILTER (WHERE p.avec_robots AND pa.place = 1)::int AS entrainement_victoires
      FROM participations pa JOIN parties p ON p.id = pa.partie_id
      WHERE pa.compte_id = $1 AND pa.place IS NOT NULL AND NOT pa.abandon`, [req.compte.id])).rows[0];
    res.json({
      stats: { parties: s.parties, victoires: s.victoires, finales: s.finales, eliminePremier: s.elimine_premier, battus: s.battus },
      entrainement: { parties: s.entrainement_parties, victoires: s.entrainement_victoires },
      rivaux: await social.rivaux(req.compte.id, 50),
    });
  }));
  // Copie du profil du téléphone (kopo-profil), envoyée après chaque partie.
  r.get('/profil', joueur, enveloppe(async (req, res) => {
    const c = (await base.query('SELECT profil, profil_maj FROM comptes WHERE id = $1', [req.compte.id])).rows[0];
    res.json({ profil: (c && c.profil) || null, maj: (c && c.profil_maj) || null });
  }));
  r.put('/profil', joueur, enveloppe(async (req, res) => {
    const p = req.body && req.body.profil;
    if (!p || typeof p !== 'object' || Array.isArray(p)) return res.status(400).json({ erreur: 'Profil invalide.' });
    await base.query('UPDATE comptes SET profil = $2, profil_maj = now() WHERE id = $1', [req.compte.id, JSON.stringify(p)]);
    res.json({ ok: true });
  }));

  r.get('/recents', joueur, enveloppe(async (req, res) => res.json(await social.recents(req.compte.id))));
  r.get('/rivaux', joueur, enveloppe(async (req, res) => res.json(await social.rivaux(req.compte.id))));
  r.get('/notifications', joueur, enveloppe(async (req, res) => res.json(await social.liste(req.compte.id))));
  r.post('/notifications/lues', joueur, enveloppe(async (req, res) => { await social.marquerLues(req.compte.id, req.body.ids); res.json({ ok: true }); }));

  // Retirer un ami : l'amitié est des deux côtés, elle disparaît des deux côtés.
  r.delete('/amis/:id', joueur, enveloppe(async (req, res) => { await base.query('DELETE FROM amis WHERE (compte_id = $1 AND ami_id = $2) OR (compte_id = $2 AND ami_id = $1)', [req.compte.id, req.params.id]); res.json({ ok: true }); }));

  return r;
}

module.exports = { routesJoueurs, publicCompte, enveloppe, clientMobile };
