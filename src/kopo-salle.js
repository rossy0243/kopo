// Kopo — salle de jeu multijoueur (tourne sur le téléphone de l'hôte).
// L'hôte est la seule autorité : il applique le moteur de règles, puis envoie
// à chaque joueur une vue où seule SA main est visible.
// Indépendant du transport réseau : on lui passe des messages, il renvoie des vues.
(function (root) {
  'use strict';
  const K = typeof require !== 'undefined' ? require('../moteur/kopo-moteur.js') : root.Kopo;

  const MIN = 2, MAX = 9;
  const DELAIS = [0, 3, 5, 10, 15]; // secondes par tour (0 = sans chrono)
  const PAUSE_ROBOT = 1200; // un robot réfléchit 1,2 s avant de jouer
  const DUREES = { depart: 5000, finTour: 5000, mancheAuto: 10000, revanche: 15000 }; // compte à rebours de départ, cartes laissées sur la table, manche suivante automatique, temps pour accepter la revanche
  const DELAI_ABSENT = 5; // secondes accordées à un joueur déconnecté ou absent (2 temps écoulés d'affilée)
  // Robots entre eux (plus aucun humain dans la manche) : tout va plus vite, on voit encore les coups.
  const RAPIDE = { pauseRobot: 300, finTour: 1500, depart: 1500, mancheAuto: 3000 };
  // Rythme réglé dans le tableau de bord (onglet Réglages > Rythme des parties), en secondes :
  // { finTour, depart, mancheAuto, revanche, pauseRobot, absent, rapide (1 = oui, 0 = non) }. Lu à l'ouverture de la salle.
  const BORNES_RYTHME = { finTour: [0, 10], depart: [0, 10], mancheAuto: [2, 30], revanche: [5, 60], pauseRobot: [0.2, 5], absent: [2, 15] };
  function appliquerRythme(s, r) {
    if (!r || typeof r !== 'object') return s;
    const sec = (k) => { const n = Number(r[k]), b = BORNES_RYTHME[k]; return Number.isFinite(n) && n >= b[0] && n <= b[1] ? n : null; };
    for (const k of ['finTour', 'depart', 'mancheAuto', 'revanche']) if (sec(k) !== null) s.durees[k] = Math.round(sec(k) * 1000);
    s.rythme = { pauseRobot: sec('pauseRobot') !== null ? Math.round(sec('pauseRobot') * 1000) : PAUSE_ROBOT, absent: sec('absent') !== null ? sec('absent') : DELAI_ABSENT, rapide: !(r.rapide === 0 || r.rapide === false || r.rapide === '0') };
    return s;
  }
  const pauseRobotDe = (s) => (s.rythme && s.rythme.pauseRobot >= 0 ? s.rythme.pauseRobot : PAUSE_ROBOT);
  const absentDe = (s) => (s.rythme && s.rythme.absent > 0 ? s.rythme.absent : DELAI_ABSENT);

  // Hasard de qualité cryptographique quand le navigateur le permet.
  function hasardFort() {
    const c = typeof crypto !== 'undefined' && crypto.getRandomValues ? crypto : null;
    if (!c) return Math.random;
    const t = new Uint32Array(1);
    return () => (c.getRandomValues(t), t[0] / 4294967296);
  }

  function creerSalle(code, rng) {
    return {
      code,
      etat: 'salon', // 'salon' | 'manche' | 'finManche' | 'finPartie'
      joueurs: [], // { id, nom, connecte }
      hote: null,
      restants: [], // ids encore dans la partie
      elimines: [], // ids, dans l'ordre d'élimination
      numeroManche: 0,
      manche: null,
      vainqueur: null,
      delai: 5, // secondes pour jouer, réglables par l'hôte dans le salon
      echeance: null, // instant (ms) où le joueur courant aura épuisé son temps
      robotPret: null, // instant (ms) où un robot peut agir
      pause: null, // { type: 'depart' | 'finTour', jusqua, total, table?, annonce? } : personne ne joue
      durees: Object.assign({}, DUREES),
      expirations: {}, // id -> nombre de temps écoulés d'affilée
      chronoTotal: 0,
      suiteA: null, // instant (ms) où la manche suivante se lance seule
      publique: false, // partie ouverte aux inconnus (recherche de joueurs)
      taille: null, // partie publique : nombre de joueurs attendus (2 à 9), elle démarre quand la table est pleine
      robots: 'normaux', // 'faciles' | 'normaux' | 'forts', ou 'gentils' pour la première partie guidée
      niveauJoueur: 1, // niveau (XP) de l'hôte : les robots se renforcent avec lui
      revanche: null, // fin de partie : { oui: [ids], non: [ids], jusqua } ; la partie repart si au moins 2 joueurs acceptent
      revancheRatee: false,
      dernierDuel: null, // duel : { paire, ouvreur } de la dernière partie à 2, pour alterner qui commence
      horloge: Date.now,
      rng: rng || hasardFort(),
    };
  }

  const estRobot = (s, id) => !!(s.joueurs.find((j) => j.id === id) || {}).robot;
  // Un robot qui remplace un joueur parti compte comme un humain : le joueur peut revenir.
  const vraiRobot = (s, id) => { const j = s.joueurs.find((x) => x.id === id); return !!j && j.robot && !j.remplace; };
  // Robots entre eux : les humains sont éliminés, qualifiés pour la manche ou spectateurs.
  // En fin de manche, il faut aussi qu'aucun humain ne joue la manche suivante.
  function entreRobots(s) {
    if (s.etat === 'manche' && s.manche) return s.manche.enJeu.every((id) => vraiRobot(s, id));
    if (s.etat === 'finManche') return s.restants.every((id) => vraiRobot(s, id));
    return false;
  }
  // Robots entre eux et « mode rapide » laissé actif dans le tableau de bord : tout va plus vite.
  const rapide = (s) => entreRobots(s) && !(s.rythme && s.rythme.rapide === false);

  // Niveaux des robots. Chaque robot ne voit que ce qu'un joueur voit (K.vuePublique) :
  // sa main, la table, le nombre de cartes de chacun et les cartes déjà montrées.
  // 'gentils' : première partie guidée. 'faciles', 'normaux', 'forts' : choisis par le joueur.
  const NIVEAUX_ROBOTS = ['faciles', 'normaux', 'forts'];
  // Force de 0 (gentil) à 2 (fort). Dans chaque niveau, elle monte avec le niveau du joueur
  // (niveau 1 : bas de la plage, niveau 20 et plus : haut de la plage).
  const PLAGES_FORCE = { faciles: [0, 0.7], normaux: [1, 1.5], forts: [1.6, 2] };
  // Chaque robot ajouté peut avoir son propre niveau (j.niveau) ; sinon, celui de la table
  // (s.robots), par exemple pour un robot qui remplace un joueur parti.
  function niveauDuRobot(s, j) {
    const r = j && s.joueurs ? s.joueurs.find((x) => x.id === j) : null;
    return r && !r.remplace && NIVEAUX_ROBOTS.includes(r.niveau) ? r.niveau : s.robots;
  }
  function forceRobots(s, j) {
    if (s.robots === 'gentils') return 0;
    const plage = PLAGES_FORCE[niveauDuRobot(s, j)] || PLAGES_FORCE.normaux;
    // Le Fleuve (serveur) : un robot peut avoir sa propre force (j.force, 1 à 20), sinon celle de la table.
    const r = j && s.joueurs ? s.joueurs.find((x) => x.id === j) : null;
    const f = r && !r.remplace && r.force > 0 ? r.force : s.niveauJoueur;
    const n = f > 1 ? f : 1;
    const t = Math.min(1, (n - 1) / 19);
    return plage[0] + (plage[1] - plage[0]) * t;
  }

  // À chaque coup, le robot joue comme le niveau du dessous ou du dessus de sa force :
  // force 1,3 = coup normal 7 fois sur 10, coup fort 3 fois sur 10.
  function choixRobot(s, j) {
    const v = K.vuePublique(s.manche, j);
    const actions = K.actionsPossibles(s.manche, j);
    const f = forceRobots(s, j);
    const cerveau = f < 1 ? (s.rng() < f ? robotNormal : robotGentil) : (s.rng() < f - 1 ? robotFort : robotNormal);
    return cerveau(v, actions, s.rng);
  }

  // Robot normal : annonce Katapss, pose tout dès qu'il peut, ouvre dans sa couleur la plus longue
  // avec sa plus petite carte, suit avec sa plus petite carte, bluffe rarement.
  function robotNormal(v, actions, rng) {
    const k = actions.find((a) => a.type === 'katapss');
    if (k) return k;
    if (v.moi !== v.joueurCourant) return null;
    const tout = actions.find((a) => a.type === 'toutPoser');
    if (tout) return tout;
    const cartes = actions.filter((a) => a.type === 'jouer');
    if (!cartes.length) return actions.find((a) => a.type === 'ramasser') || null;
    if (v.phase === 'ouverture') {
      const nb = (c) => v.main.filter((x) => K.couleur(x) === c).length;
      cartes.sort((a, b) => nb(K.couleur(b.carte)) - nb(K.couleur(a.carte)) || K.valeur(a.carte) - K.valeur(b.carte));
      return cartes[0];
    }
    if (rng() < 0.05) return actions.find((a) => a.type === 'ramasser');
    cartes.sort((a, b) => K.valeur(a.carte) - K.valeur(b.carte));
    return cartes[0];
  }

  // Robot fort : il compte les cartes déjà sorties (comme un bon joueur), sans jamais voir les mains des autres.
  // En ouverture, il cherche à garder la main (carte que personne ne peut battre), à se retrouver
  // avec une seule couleur pour sortir d'un coup, et à se débarrasser de ses petites cartes.
  // En suite, s'il est le dernier à jouer, il prend la main avec la plus petite carte qui suffit.
  // Il ne ramasse jamais exprès.
  function robotFort(v, actions) {
    const k = actions.find((a) => a.type === 'katapss');
    if (k) return k;
    if (v.moi !== v.joueurCourant) return null;
    const tout = actions.find((a) => a.type === 'toutPoser');
    if (tout) return tout;
    const cartes = actions.filter((a) => a.type === 'jouer');
    if (!cartes.length) return actions.find((a) => a.type === 'ramasser') || null;
    const V = K.valeur, C = K.couleur;
    const vues = new Set(v.main.concat(v.sorties));
    const inconnues = K.nouveauPaquet().filter((c) => !vues.has(c)); // chez les autres, ou pas distribuées
    const plusHautes = (c) => inconnues.filter((x) => C(x) === C(c) && V(x) > V(c)).length;
    const uneCouleur = (l) => l.length > 0 && l.every((x) => C(x) === C(l[0]));
    if (v.phase === 'ouverture') {
      let choix = null, meilleur = -Infinity;
      for (const a of cartes) {
        const c = a.carte, reste = v.main.filter((x) => x !== c), h = plusHautes(c);
        const restantes = inconnues.filter((x) => C(x) === C(c)).length;
        let score = 2 * (10 - V(c)) - h + 20 * (9 - restantes) / 9;
        if (h === 0) score += 50; // personne ne peut la battre : il garde la main
        if (uneCouleur(reste)) score += h === 0 ? 120 : 20; // une seule couleur ensuite : il pourra tout poser
        if (score > meilleur) { meilleur = score; choix = a; }
      }
      return choix;
    }
    let forte = null;
    for (const p of v.table) if (p.compte) for (const c of p.cartes) if (!forte || V(c) > V(forte)) forte = c;
    cartes.sort((a, b) => V(a.carte) - V(b.carte));
    if (v.attente.length <= 1) {
      const gagnante = cartes.find((a) => V(a.carte) > V(forte));
      if (gagnante) return gagnante;
    }
    return cartes[0];
  }

  // Robot gentil (première partie guidée, et robots faciles) : il oublie souvent le Katapss, ne sort pas toujours
  // quand il pourrait, gaspille ses fortes cartes et ramasse plus souvent. Il respecte les règles.
  function robotGentil(v, actions, rng) {
    const k = actions.find((a) => a.type === 'katapss');
    if (k && (v.moi !== v.joueurCourant || rng() < 0.3)) return rng() < 0.3 ? k : null;
    if (v.moi !== v.joueurCourant) return null;
    const cartes = actions.filter((a) => a.type === 'jouer').sort((a, b) => K.valeur(b.carte) - K.valeur(a.carte));
    const tout = actions.find((a) => a.type === 'toutPoser');
    if (tout && (!cartes.length || rng() < 0.35)) return tout;
    const ramasser = actions.find((a) => a.type === 'ramasser');
    if (ramasser && (!cartes.length || rng() < 0.3)) return ramasser;
    return cartes[0] || tout || ramasser || null;
  }

  // Relance le chrono du joueur courant.
  function armerChrono(s) {
    const m = s.manche;
    const enCours = s.etat === 'manche' && m && m.phase !== 'terminee' && !s.pause;
    const d = enCours ? delaiPour(s, m.joueurCourant) : 0;
    s.echeance = d ? s.horloge() + d * 1000 : null;
    s.chronoTotal = d * 1000;
    const pause = s.pauseRobot >= 0 ? s.pauseRobot : rapide(s) ? Math.min(RAPIDE.pauseRobot, pauseRobotDe(s)) : pauseRobotDe(s); // pauseRobot : tests du serveur seulement
    s.robotPret = enCours ? s.horloge() + pause : null;
  }

  // Un joueur déconnecté, ou dont le temps s'est écoulé deux fois d'affilée, n'a plus
  // que 5 s par tour (même sans chrono) jusqu'à ce qu'il revienne ou joue lui-même.
  function estAbsent(s, id) {
    const j = s.joueurs.find((x) => x.id === id);
    return !!j && !j.robot && (!j.connecte || (s.expirations[id] || 0) >= 2);
  }
  function delaiPour(s, id) {
    if (!estAbsent(s, id)) return s.delai;
    return s.delai ? Math.min(s.delai, absentDe(s)) : absentDe(s);
  }
  function revenu(s, id) { s.expirations[id] = 0; }

  // Coup joué automatiquement quand le temps est écoulé (ou le joueur hors ligne) :
  // en suite il ramasse (pioche) ; en ouverture, où il n'y a rien à ramasser,
  // il pose sa plus petite carte autorisée, ou tout s'il n'a pas d'autre choix.
  function coupAutomatique(m, joueur) {
    const actions = K.actionsPossibles(m, joueur).filter((a) => a.type !== 'katapss');
    const ramasser = actions.find((a) => a.type === 'ramasser');
    if (ramasser) return ramasser;
    const cartes = actions.filter((a) => a.type === 'jouer').sort((a, b) => K.valeur(a.carte) - K.valeur(b.carte));
    if (cartes.length) return cartes[0];
    return actions.find((a) => a.type === 'toutPoser') || null;
  }

  function plusForte(table) {
    let f = null;
    for (const p of table) if (p.compte) for (const c of p.cartes) if (!f || K.valeur(c) > K.valeur(f.carte)) f = { carte: c, joueur: p.joueur };
    return f;
  }

  // Applique une action. Si elle termine le tour, les cartes restent visibles
  // quelques secondes avec l'annonce de qui reprend la main.
  function appliquer(s, action) {
    const m = s.manche;
    const avant = m.table.map((p) => ({ joueur: p.joueur, cartes: p.cartes.slice(), compte: p.compte }));
    const phaseAvant = m.phase;
    const mainAvant = (m.mains[action.joueur] || []).slice();
    // Le Fleuve (serveur) : suivi des coups pour les objectifs et les étoiles. Absent ailleurs.
    const tailles = s.surAction ? Object.fromEntries(Object.entries(m.mains).map(([k, v]) => [k, v.length])) : null;
    const courant = m.joueurCourant;
    K.jouer(m, action);
    if (s.surAction) s.surAction(s, m, action, tailles, courant);
    const j = action.joueur;
    let fin = null;
    if (action.type === 'katapss') {
      // Un Katapss du joueur qui devait suivre peut clore le tour.
      if (phaseAvant === 'suite' && m.phase !== 'suite' && avant.length) {
        const f = plusForte(avant);
        fin = { table: avant, annonce: { type: 'suivi', gagnant: f.joueur, carte: f.carte, meneur: m.meneur } };
      }
    } else if (phaseAvant === 'suite' && action.type === 'ramasser') {
      const f = plusForte(avant);
      fin = { table: avant, annonce: { type: 'ramasse', joueur: j, carte: f.carte, meneur: m.meneur } };
    } else if (phaseAvant === 'suite' && m.phase !== 'suite') {
      const table = avant.concat([action.type === 'jouer'
        ? { joueur: j, cartes: [action.carte], compte: true }
        : { joueur: j, cartes: mainAvant, compte: false }]);
      const f = plusForte(table);
      fin = { table, annonce: { type: 'suivi', gagnant: f.joueur, carte: f.carte, meneur: m.phase === 'terminee' ? null : m.meneur } };
    } else if (phaseAvant === 'ouverture' && action.type === 'toutPoser') {
      fin = { table: [{ joueur: j, cartes: mainAvant, compte: false }], annonce: { type: 'sortie', joueur: j, meneur: m.phase === 'terminee' ? null : m.meneur } };
    }
    // Un humain qui vient de jouer (ou de se qualifier) voit la fin du tour au rythme normal.
    const finTour = rapide(s) && vraiRobot(s, j) ? Math.min(s.durees.finTour, RAPIDE.finTour) : s.durees.finTour;
    if (fin && finTour > 0) {
      s.pause = { type: 'finTour', jusqua: s.horloge() + finTour, total: finTour, table: fin.table, annonce: fin.annonce };
    } else finirMancheSiBesoin(s);
    armerChrono(s);
  }

  // À appeler régulièrement par l'hôte. Renvoie true si un coup automatique a été joué.
  // Les places autour de la table sont tirées une fois au début de la partie : entre les manches,
  // personne ne change de place (créateur, 16/11). s.restants garde cet ordre.
  function lancer(s) {
    s.restants = K.melanger(s.joueurs.map((j) => j.id), s.rng);
    s.joueurs.forEach((j) => { delete j.micCoupe; }); // micro coupé par l'hôte : seulement le temps d'une partie
    demarrerManche(s);
  }
  // Partie publique : une salle de N joueurs démarre seule dès qu'elle est pleine.
  function rendrePublique(s, taille) {
    if (!(taille >= MIN && taille <= MAX)) throw new Error('Taille de salle invalide');
    s.publique = true;
    s.taille = taille;
  }


  // Pause (partie contre les robots) : seul humain de la table, il peut tout arrêter.
  // Pendant la pause rien n'avance ; à la reprise, toutes les échéances sont décalées du temps passé.
  const seulHumain = (s, id) => { const h = s.joueurs.filter((j) => !j.robot || j.remplace); return h.length === 1 && h[0].id === id && !s.publique && !s.sansPause; }; // sansPause : Match du jour (même temps pour tous)
  const maintenant = (s) => (s.enPause ? s.enPause.depuis : s.horloge());
  function reprendre(s) {
    const d = s.horloge() - s.enPause.depuis;
    s.enPause = null;
    if (d <= 0) return;
    for (const k of ['echeance', 'robotPret', 'suiteA']) if (s[k]) s[k] += d;
    if (s.pause && s.pause.jusqua) s.pause.jusqua += d;
    if (s.revanche && s.revanche.jusqua) s.revanche.jusqua += d;
    if (s.graces) for (const j of Object.keys(s.graces)) s.graces[j] += d;
  }

  // Hôte parti (connexion perdue ou table quittée) : au bout de DELAI_HOTE secondes sans revenir, la main
  // passe seule à un joueur présent, de préférence encore en jeu, pour que personne ne reste bloqué (lancer,
  // manche suivante, remplacer un absent…). L'ancien hôte ne la reprend pas en revenant.
  const DELAI_HOTE = 15;
  function passerHoteSiAbsent(s) {
    const h = s.joueurs.find((j) => j.id === s.hote);
    if (h && h.connecte !== false) return false;
    if (h && h.deconnecteA != null && s.horloge() - h.deconnecteA < DELAI_HOTE * 1000) return false;
    const presents = s.joueurs.filter((j) => !j.robot && j.connecte !== false);
    if (!presents.length) return false;
    s.hote = (presents.find((j) => s.restants.includes(j.id)) || presents[0]).id;
    return true;
  }

  function tic(s) {
    if (s.enPause) return false;
    if (passerHoteSiAbsent(s)) return true;
    if (s.etat === 'salon' && s.publique) {
      if (s.joueurs.length >= s.taille) { lancer(s); return true; }
      return false;
    }
    if (s.etat === 'finManche' && s.suiteA && s.horloge() >= s.suiteA) { demarrerManche(s); return true; }
    if (s.etat === 'finPartie') return verifierRevanche(s);
    if (s.etat !== 'manche') return false;
    const m = s.manche;
    if (s.pause) {
      if (s.horloge() < s.pause.jusqua) return false;
      s.pause = null;
      finirMancheSiBesoin(s);
      armerChrono(s);
      return true;
    }
    // Les robots d'abord : un Katapss éventuel, sinon le robot dont c'est le tour.
    if (s.robotPret && s.horloge() >= s.robotPret) {
      const candidats = m.katapss.filter((j) => estRobot(s, j));
      if (estRobot(s, m.joueurCourant)) candidats.push(m.joueurCourant);
      for (const j of candidats) {
        const a = choixRobot(s, j);
        if (a) { appliquer(s, a); return true; }
      }
    }
    // Le joueur courant vient de se déconnecter : son temps est ramené à 5 s.
    if (m.joueurCourant && estAbsent(s, m.joueurCourant)) {
      const limite = s.horloge() + delaiPour(s, m.joueurCourant) * 1000;
      if (!s.echeance || s.echeance > limite) { s.echeance = limite; s.chronoTotal = delaiPour(s, m.joueurCourant) * 1000; }
    }
    if (!s.echeance || s.horloge() < s.echeance) return false;
    const j = m.joueurCourant;
    s.expirations[j] = (s.expirations[j] || 0) + 1;
    // Un joueur qui a encore son Katapss ne le perd pas parce que son temps est écoulé (coupure réseau…) :
    // le coup automatique l'annonce pour lui (décision du 24/12).
    const katapss = m.katapss.includes(j);
    const action = katapss ? { type: 'katapss', joueur: j } : coupAutomatique(m, j);
    if (!action) { armerChrono(s); return false; }
    m.journal.push(katapss ? `Temps écoulé pour ${j} : son Katapss est annoncé pour lui.` : `Temps écoulé pour ${j} : coup automatique.`);
    appliquer(s, action);
    return true;
  }

  const nomDe = (s, id) => (s.joueurs.find((j) => j.id === id) || {}).nom || '?';

  function nettoyerNom(nom) {
    return String(nom || '').replace(/[<>]/g, '').trim().slice(0, 16) || 'Joueur';
  }

  // Qui ouvre la manche : au hasard (règlement 4), sauf en duel (partie à 2 joueurs) :
  // quand les deux mêmes joueurs rejouent, c'est à tour de rôle (règlement 4).
  function choisirOuvreur(s, sieges) {
    const auHasard = sieges[Math.floor(s.rng() * sieges.length)];
    if (sieges.length !== 2 || s.numeroManche !== 0) return auHasard;
    const paire = sieges.slice().sort().join('|');
    const d = s.dernierDuel;
    const premier = d && d.paire === paire && sieges.includes(d.ouvreur) ? sieges.find((j) => j !== d.ouvreur) : auHasard;
    s.dernierDuel = { paire, ouvreur: premier }; // gardé d'une partie à l'autre (revanche, rejouer)
    return premier;
  }

  // Match du jour : la même donne pour tous les joueurs (competition-amis.md §3.1).
  // s.donne = { graine, ordre } : graine entière, ordre = les 9 places fixes (le joueur d'abord, puis les robots).
  // À chaque manche, un hasard tiré de la graine et du numéro de manche fixe l'ordre autour de la table,
  // le paquet et qui ouvre. Le joueur reçoit toujours les 4 premières cartes du paquet : à la manche 3,
  // tout le monde a la même main, quels que soient les robots déjà éliminés.
  function hasardManche(graine, manche) { return K.hasard((graine + Math.imul(manche, 0x9e3779b1)) >>> 0); }
  function placerDonne(s) {
    const rng = hasardManche(s.donne.graine, s.numeroManche + 1);
    const presents = (l) => l.filter((id) => s.restants.includes(id));
    const tour = K.melanger(s.donne.ordre, hasardManche(s.donne.graine, 0)); // ordre autour de la table, places vides comprises : le même à chaque manche
    const { mains, redistributions } = K.distribuer(presents(s.donne.ordre), rng);
    let depart = Math.floor(rng() * tour.length);
    // Le Fleuve, piège « tu joues en dernier » (1re manche) : on ouvre juste après le joueur.
    if (s.donne.dernier && s.numeroManche === 0 && tour.includes(s.donne.dernier)) depart = (tour.indexOf(s.donne.dernier) + 1) % tour.length;
    const ouvreur = presents(tour.slice(depart).concat(tour.slice(0, depart)))[0];
    return { sieges: presents(tour), mains, redistributions, premier: ouvreur };
  }

  function demarrerManche(s) {
    let sieges, mains, redistributions, premier;
    if (s.donne) ({ sieges, mains, redistributions, premier } = placerDonne(s));
    else {
      sieges = s.restants.slice(); // mêmes places qu'à la manche précédente
      ({ mains, redistributions } = K.distribuer(sieges, s.rng));
      premier = choisirOuvreur(s, sieges);
    }
    s.numeroManche++;
    s.suiteA = null;
    s.manche = K.nouvelleManche(sieges, mains, premier, redistributions);
    s.etat = 'manche';
    // Compte à rebours : chacun découvre ses cartes et qui commence.
    const depart = rapide(s) ? Math.min(s.durees.depart, RAPIDE.depart) : s.durees.depart;
    s.pause = depart > 0 ? { type: 'depart', jusqua: s.horloge() + depart, total: depart } : null;
    armerChrono(s);
  }

  // « Passer à la fin » : les robots finissent entre eux tout de suite, exactement comme ils l'auraient
  // fait à l'écran (même salle, mêmes coups). On avance une horloge fictive jusqu'à ce qu'un humain
  // doive rejouer (manche suivante) ou que la partie soit finie.
  function passerEntreRobots(s) {
    const vraie = s.horloge;
    let t = vraie();
    s.horloge = () => (t += 10000);
    try { for (let i = 0; i < 50000 && entreRobots(s); i++) tic(s); }
    finally { s.horloge = vraie; }
    // Les échéances posées pendant l'avance sont dans le temps fictif : on les recale.
    if (s.etat === 'finManche') { s.suiteA = s.durees.mancheAuto > 0 ? vraie() + s.durees.mancheAuto : null; s.suiteTotal = s.durees.mancheAuto; }
    if (s.etat === 'manche') { if (s.pause) s.pause.jusqua = vraie() + s.pause.total; armerChrono(s); }
  }

  // Remet la salle à zéro pour une nouvelle partie (mêmes joueurs).
  function reinitialiser(s) {
    s.enPause = null;
    s.restants = [];
    s.elimines = [];
    s.numeroManche = 0;
    s.manche = null;
    s.vainqueur = null;
    s.echeance = null;
    s.pause = null;
    s.suiteA = null;
    s.revanche = null;
    s.revancheRatee = false;
    s.expirations = {};
    s.joueurs.forEach((j) => delete j.pret); // chacun se redit prêt pour la partie suivante
  }

  // Revanche : ceux qui acceptent (et les robots) rejouent tout de suite, à la même table.
  // Elle part dès que tous les joueurs présents ont répondu, ou à la fin du temps.
  const humainsPresents = (s) => s.joueurs.filter((j) => !j.robot && j.connecte);
  function verifierRevanche(s) {
    const r = s.revanche;
    if (!r) return false;
    const presents = humainsPresents(s);
    const tousOntRepondu = presents.every((j) => r.oui.includes(j.id) || r.non.includes(j.id));
    const finTemps = r.jusqua && s.horloge() >= r.jusqua;
    if (!tousOntRepondu && !finTemps) return false;
    const partants = s.joueurs.filter((j) => (j.robot && !j.remplace) || (r.oui.includes(j.id) && j.connecte && !j.robot));
    if (partants.length < MIN || !partants.some((j) => !j.robot)) {
      s.revanche = null;
      s.revancheRatee = true;
      return true;
    }
    s.joueurs = partants;
    if (!partants.some((j) => j.id === s.hote)) s.hote = partants.find((j) => !j.robot).id;
    reinitialiser(s);
    lancer(s);
    return true;
  }

  function finirMancheSiBesoin(s) {
    const m = s.manche;
    if (!m || m.phase !== 'terminee' || s.etat !== 'manche') return;
    s.elimines.push(m.elimine);
    s.restants = s.restants.filter((j) => j !== m.elimine);
    if (s.restants.length === 1) {
      s.vainqueur = s.restants[0];
      s.etat = 'finPartie';
      s.revanche = null;
      s.revancheRatee = false;
    } else {
      s.etat = 'finManche';
      // Robots entre eux : la manche suivante part vite (sauf juste après l'élimination d'un humain).
      const auto = rapide(s) && vraiRobot(s, m.elimine) ? Math.min(s.durees.mancheAuto, RAPIDE.mancheAuto) : s.durees.mancheAuto;
      s.suiteA = auto > 0 ? s.horloge() + auto : null; // l'hôte peut lancer plus tôt
      s.suiteTotal = auto;
    }
  }

  // Traite un message d'un joueur. Renvoie { ok, erreur? }.
  // msg : { type: 'rejoindre', nom } | { type: 'lancer' } | { type: 'action', action }
  //       | { type: 'mancheSuivante' } | { type: 'rejouer' } | { type: 'retirer', cible }
  function recevoir(s, id, msg) {
    const joueur = s.joueurs.find((j) => j.id === id);
    switch (msg && msg.type) {
      case 'rejoindre': {
        if (joueur) {
          revenu(s, id);
          if (joueur.robot && joueur.remplace) { joueur.robot = false; joueur.remplace = false; } // le joueur reprend sa place
          joueur.connecte = true;
          delete joueur.deconnecteA;
          if (typeof msg.peerId === 'string') joueur.peerId = msg.peerId.slice(0, 64);
          if (msg.nom && s.etat === 'salon') joueur.nom = nettoyerNom(msg.nom);
          return { ok: true };
        }
        if (s.etat !== 'salon') return { ok: false, erreur: 'La partie a déjà commencé.' };
        if (s.joueurs.length >= (s.publique ? s.taille : MAX)) return { ok: false, erreur: 'La table est pleine.' };
        s.joueurs.push({ id, nom: nettoyerNom(msg.nom), connecte: true, peerId: typeof msg.peerId === 'string' ? msg.peerId.slice(0, 64) : null, voix: false, muet: true });
        if (!s.hote) s.hote = id;
        return { ok: true };
      }
      case 'retirer': {
        // Salle publique : l'hôte (le premier arrivé) ne choisit pas qui joue (sécurité : pas d'exclusion d'inconnus).
        if (id !== s.hote || s.etat !== 'salon' || s.publique || msg.cible === s.hote) return { ok: false, erreur: 'Impossible.' };
        s.joueurs = s.joueurs.filter((j) => j.id !== msg.cible);
        return { ok: true };
      }
      case 'ajouterRobot': {
        if (id !== s.hote || s.etat !== 'salon' || s.publique) return { ok: false, erreur: 'Impossible.' };
        if (s.joueurs.length >= MAX) return { ok: false, erreur: 'La table est pleine (9 joueurs).' };
        let n = 1;
        while (s.joueurs.some((j) => j.nom === 'Robot ' + n)) n++;
        if (msg.niveau !== undefined && !NIVEAUX_ROBOTS.includes(msg.niveau)) return { ok: false, erreur: 'Impossible.' };
        const robot = { id: 'robot-' + n + '-' + Math.floor(s.rng() * 1e6), nom: 'Robot ' + n, connecte: true, robot: true, voix: false, muet: true };
        if (msg.niveau) robot.niveau = msg.niveau; // sinon, le niveau de la table
        s.joueurs.push(robot);
        return { ok: true };
      }
      case 'niveauRobot': { // l'hôte change le niveau d'un robot ajouté, dans le salon
        const cible = s.joueurs.find((j) => j.id === msg.cible);
        if (id !== s.hote || s.etat !== 'salon' || s.publique || !cible || !cible.robot || cible.remplace || !NIVEAUX_ROBOTS.includes(msg.niveau)) return { ok: false, erreur: 'Impossible.' };
        cible.niveau = msg.niveau;
        return { ok: true };
      }
      case 'remplacerParRobot': {
        const cible = s.joueurs.find((j) => j.id === msg.cible);
        if (id !== s.hote || !cible || cible.id === s.hote || cible.robot) return { ok: false, erreur: 'Impossible.' };
        // Seulement un joueur déconnecté (sécurité : sinon l'hôte d'une table à mise pourrait faire jouer ses adversaires par des robots).
        if (cible.connecte !== false) return { ok: false, erreur: 'Seul un joueur déconnecté peut être remplacé.' };
        if (s.etat === 'salon') return { ok: false, erreur: 'Retire-le plutôt, puis ajoute un robot.' };
        cible.robot = true;
        cible.remplace = true; // il pourra reprendre sa place en revenant
        cible.connecte = true;
        armerChrono(s);
        return { ok: true };
      }
      case 'reaction': {
        // Émoji rapide : rien ne change dans la partie, l'hôte (ou le serveur) le relaie à toute la table.
        if (!joueur) return { ok: false, erreur: 'Inconnu.' };
        const emoji = typeof msg.emoji === 'string' ? msg.emoji.trim() : '';
        if (!emoji || emoji.length > 40 || /[<>]/.test(emoji)) return { ok: false, erreur: 'Réaction invalide.' };
        s.reactions = s.reactions || {};
        const t = s.horloge();
        if (id in s.reactions && t - s.reactions[id] < 1000) return { ok: false, erreur: 'Doucement !' }; // une par seconde
        s.reactions[id] = t;
        return { ok: true, evenement: { type: 'reaction', joueur: id, emoji } };
      }
      case 'pret': {
        // « Prêt / pas prêt » dans le salon : seulement indicatif, l'hôte peut lancer quand il veut.
        if (!joueur || joueur.robot || s.etat !== 'salon') return { ok: false, erreur: 'Impossible.' };
        joueur.pret = !!msg.pret;
        return { ok: true };
      }
      case 'reglages': {
        if (id !== s.hote || s.etat !== 'salon') return { ok: false, erreur: 'Impossible.' };
        if (msg.robots !== undefined) { // niveau des robots, ou robots gentils pour la première partie guidée
          if (s.publique || !NIVEAUX_ROBOTS.concat('gentils').includes(msg.robots)) return { ok: false, erreur: 'Impossible.' };
          s.robots = msg.robots;
          if (msg.niveau !== undefined) {
            if (!Number.isInteger(msg.niveau) || msg.niveau < 1 || msg.niveau > 1000) return { ok: false, erreur: 'Impossible.' };
            s.niveauJoueur = msg.niveau;
          }
        }
        if (msg.delai !== undefined || msg.robots === undefined) {
          if (!DELAIS.includes(msg.delai)) return { ok: false, erreur: 'Impossible.' };
          s.delai = msg.delai;
        }
        return { ok: true };
      }
      case 'micro': {
        if (!joueur) return { ok: false, erreur: 'Inconnu.' };
        joueur.voix = !!msg.voix;
        if (typeof msg.peerId === 'string') joueur.peerId = msg.peerId.slice(0, 64);
        joueur.muet = !!msg.muet || !!joueur.micCoupe; // micro coupé par l'hôte : il reste muet
        return { ok: true };
      }
      case 'passerHote': {
        // L'hôte éliminé laisse la main à un joueur encore en jeu (humain, présent), le temps qui lui reste à regarder.
        const cible = s.joueurs.find((j) => j.id === msg.cible);
        if (id !== s.hote || !['manche', 'finManche'].includes(s.etat) || !s.elimines.includes(id)) return { ok: false, erreur: 'Impossible.' };
        if (!cible || cible.robot || !cible.connecte || !s.restants.includes(cible.id)) return { ok: false, erreur: 'Choisis un joueur encore en jeu.' };
        s.hote = cible.id;
        return { ok: true };
      }
      case 'couperMicro': { // { cible, coupe } : l'hôte coupe (ou rend) le micro d'un joueur éliminé, pour toute la table
        const cible = s.joueurs.find((j) => j.id === msg.cible);
        if (id !== s.hote || s.etat === 'salon' || !cible || cible.robot || cible.id === id || !s.elimines.includes(cible.id)) return { ok: false, erreur: 'Impossible.' };
        if (msg.coupe === false) delete cible.micCoupe;
        else { cible.micCoupe = true; cible.muet = true; }
        return { ok: true };
      }
      case 'lancer': {
        if (id !== s.hote) return { ok: false, erreur: "Seul l'hôte peut lancer." };
        if (s.publique) return { ok: false, erreur: 'La salle démarre seule quand elle est pleine.' };
        if (s.etat !== 'salon') return { ok: false, erreur: 'Déjà lancée.' };
        if (s.joueurs.length < MIN) return { ok: false, erreur: 'Il faut au moins 2 joueurs.' };
        lancer(s);
        return { ok: true };
      }
      case 'mancheSuivante': {
        if (id !== s.hote || s.etat !== 'finManche') return { ok: false, erreur: 'Impossible.' };
        demarrerManche(s);
        return { ok: true };
      }
      case 'rejouer': { // retour au salon avec les mêmes joueurs (l'hôte peut en changer)
        if (id !== s.hote || s.etat !== 'finPartie') return { ok: false, erreur: 'Impossible.' };
        s.etat = 'salon';
        reinitialiser(s);
        return { ok: true };
      }
      case 'revanche':
      case 'revancheNon': {
        if (s.etat !== 'finPartie' || !joueur || joueur.robot) return { ok: false, erreur: 'Impossible.' };
        if (s.revancheRatee && msg.type === 'revanche') s.revancheRatee = false; // on peut relancer l'appel
        const duree = s.durees.revanche === undefined ? DUREES.revanche : s.durees.revanche;
        if (!s.revanche) s.revanche = { oui: [], non: [], jusqua: duree > 0 ? s.horloge() + duree : null };
        const r = s.revanche;
        r.oui = r.oui.filter((x) => x !== id); r.non = r.non.filter((x) => x !== id);
        (msg.type === 'revanche' ? r.oui : r.non).push(id);
        verifierRevanche(s);
        return { ok: true };
      }
      case 'enPause': { // { pause: true | false } : contre les robots seulement
        if (!joueur || !seulHumain(s, id) || s.etat === 'salon') return { ok: false, erreur: 'La pause, c\'est seulement contre les robots.' };
        if (msg.pause && !s.enPause) s.enPause = { depuis: s.horloge() };
        else if (!msg.pause && s.enPause) reprendre(s);
        return { ok: true };
      }
      case 'passerPause': { // contre les robots : toucher la table ramasse le pli (ou saute le compte à rebours) tout de suite
        if (!joueur || !seulHumain(s, id) || s.etat !== 'manche' || !s.pause || s.enPause) return { ok: false, erreur: 'Impossible.' };
        s.pause.jusqua = s.horloge();
        tic(s);
        return { ok: true };
      }
      case 'passerFin': { // un humain qui ne joue plus : les robots finissent tout de suite
        if (!joueur || joueur.robot || !entreRobots(s)) return { ok: false, erreur: 'Impossible.' };
        passerEntreRobots(s);
        return { ok: true };
      }
      case 'action': {
        if (s.etat !== 'manche' || !joueur) return { ok: false, erreur: 'Pas de manche en cours.' };
        if (s.enPause) return { ok: false, erreur: 'La partie est en pause.' };
        if (s.pause) return { ok: false, erreur: s.pause.type === 'depart' ? 'Attends la fin du compte à rebours.' : 'Attends le tour suivant.' };
        const a = msg.action || {};
        // Le joueur ne peut agir que pour lui-même : on impose son id.
        const action = { type: a.type, joueur: id };
        if (a.carte) action.carte = a.carte;
        try {
          appliquer(s, action);
          revenu(s, id);
        } catch (e) {
          // Clic devenu périmé (ex. Katapss déjà annoncé par un autre) : on ignore.
          return { ok: false, erreur: 'Action impossible maintenant.' };
        }
        return { ok: true };
      }
      default:
        return { ok: false, erreur: 'Message inconnu.' };
    }
  }

  // volontaire : le joueur a quitté la table (pas une coupure) ; s'il était l'hôte, la main passe tout de suite.
  function deconnecter(s, id, volontaire) {
    const j = s.joueurs.find((x) => x.id === id);
    if (j && !j.robot) { j.connecte = false; j.deconnecteA = volontaire ? null : s.horloge(); }
  }
  function reconnecter(s, id) {
    const j = s.joueurs.find((x) => x.id === id);
    if (j && !j.robot) { j.connecte = true; delete j.deconnecteA; revenu(s, id); }
  }

  // Remplace les identifiants par les pseudos dans le journal.
  function journalLisible(s, m) {
    const ids = s.joueurs.map((j) => j.id).sort((a, b) => b.length - a.length);
    return m.journal.slice(-8).map((t) => {
      for (const id of ids) t = t.split(id).join(nomDe(s, id));
      return t;
    });
  }

  // Vue envoyée à un joueur : uniquement ce qu'il a le droit de voir.
  function vue(s, id) {
    const v = {
      code: s.code,
      etat: s.etat,
      moi: id,
      hote: s.hote,
      joueurs: s.joueurs.map((j) => ({ id: j.id, nom: j.nom, connecte: j.connecte, peerId: j.peerId || null, voix: !!j.voix, muet: j.muet !== false, micCoupe: !!j.micCoupe, robot: !!j.robot, niveau: j.robot && !j.remplace ? niveauDuRobot(s, j.id) : null, pret: !!j.pret || !!j.robot, remplace: !!j.remplace, absent: estAbsent(s, j.id) })),
      delai: s.delai,
      publique: !!s.publique,
      taille: s.taille,
      chrono: s.echeance && s.etat === 'manche' ? { resteMs: Math.max(0, s.echeance - maintenant(s)), totalMs: s.chronoTotal || s.delai * 1000 } : null,
      suite: s.etat === 'finManche' && s.suiteA ? { resteMs: Math.max(0, s.suiteA - maintenant(s)), totalMs: s.suiteTotal || s.durees.mancheAuto } : null,
      revanche: s.etat === 'finPartie' && s.revanche ? { oui: s.revanche.oui.slice(), non: s.revanche.non.slice(), resteMs: s.revanche.jusqua ? Math.max(0, s.revanche.jusqua - maintenant(s)) : null, totalMs: s.durees.revanche === undefined ? DUREES.revanche : s.durees.revanche } : null,
      revancheRatee: s.etat === 'finPartie' && !!s.revancheRatee,
      robots: s.robots || 'normaux',
      entreRobots: entreRobots(s), // les robots jouent vite ; un humain peut passer à la fin
      restants: s.restants.slice(),
      elimines: s.elimines.slice(),
      numeroManche: s.numeroManche,
      vainqueur: s.vainqueur,
      enPause: !!s.enPause,
      pausePossible: seulHumain(s, id) && s.etat !== 'salon',
    };
    const m = s.manche;
    if (m && s.etat !== 'salon') {
      v.manche = {
        sieges: m.sieges.slice(),
        enJeu: m.enJeu.slice(),
        nbCartes: Object.fromEntries(m.sieges.map((j) => [j, m.mains[j].length])),
        table: (s.pause && s.pause.table ? s.pause.table : m.table).map((p) => ({ joueur: p.joueur, cartes: p.cartes.slice(), compte: p.compte })),
        pause: s.pause ? { type: s.pause.type, resteMs: Math.max(0, s.pause.jusqua - maintenant(s)), totalMs: s.pause.total, annonce: s.pause.annonce || null } : null,
        couleurTour: m.couleurTour,
        couleurInterdite: m.couleurInterdite,
        phase: m.phase,
        joueurCourant: m.joueurCourant,
        qualifies: m.qualifies.map((q) => ({ joueur: q.joueur, raison: q.raison })),
        elimine: m.elimine,
        journal: journalLisible(s, m),
        redistributions: (m.redistributions || []).map((r) => ({ joueur: r.joueur, main: r.main.slice() })),
        main: m.mains[id] ? m.mains[id].slice() : [],
        actions: s.pause ? [] : K.actionsPossibles(m, id).map((a) => ({ type: a.type, carte: a.carte })),
      };
    }
    return v;
  }

  // Sauvegarde / reprise (si l'hôte recharge sa page).
  function exporter(s) {
    const { rng, horloge, ...reste } = s;
    return JSON.stringify(reste);
  }
  function importer(texte, rng) {
    const s = JSON.parse(texte);
    s.rng = rng || hasardFort();
    s.horloge = Date.now;
    s.joueurs.forEach((j) => { j.connecte = !!j.robot; if (!j.robot) j.deconnecteA = s.horloge(); });
    return s;
  }

  const KopoSalle = { MIN, MAX, hasardManche, placerDonne, DELAIS, PAUSE_ROBOT, DUREES, creerSalle, rendrePublique, choixRobot, NIVEAUX_ROBOTS, PLAGES_FORCE, forceRobots, niveauDuRobot, robotGentil, robotNormal, robotFort, reconnecter, DELAI_ABSENT, DELAI_HOTE, RAPIDE, BORNES_RYTHME, appliquerRythme, entreRobots, tic, coupAutomatique, recevoir, deconnecter, vue, exporter, importer };
  if (typeof module !== 'undefined' && module.exports) module.exports = KopoSalle;
  else root.KopoSalle = KopoSalle;
})(typeof window !== 'undefined' ? window : globalThis);
