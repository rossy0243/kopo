// Tests de la salle d'Inter (8). Lancer : node src/inter8-salle-tests.js
'use strict';
const assert = require('assert');
const I = require('../moteur/inter8-moteur.js');
const S = require('./inter8-salle.js');

let ok = 0, ko = 0;
function test(nom, fn) {
  try { fn(); ok++; console.log('  ✓ ' + nom); }
  catch (e) { ko++; console.log('  ✗ ' + nom + '\n      ' + e.stack.split('\n').slice(0, 3).join('\n      ')); }
}

// Horloge manuelle pour les tests de chrono.
function horloge() { let t = 1000; const h = () => t; h.avancer = (ms) => (t += ms); return h; }

function salleAvec(n, graine) {
  const s = S.creerSalle('ABCD', I.hasard(graine === undefined ? 1 : graine));
  s.durees = { depart: 0, mancheAuto: 0, revanche: 15000 };
  for (let i = 1; i <= n; i++) assert.ok(S.recevoir(s, 'p' + i, { type: 'rejoindre', nom: 'Ami' + i }).ok);
  return s;
}

// Fait jouer tous les téléphones au hasard, uniquement à partir de leur vue.
function jouerPartieParLesVues(s, rng) {
  let coups = 0;
  while (s.etat !== 'finPartie') {
    if (++coups > 100000) throw new Error('Partie bloquée');
    if (s.etat === 'finManche') { assert.ok(S.recevoir(s, s.hote, { type: 'mancheSuivante' }).ok); continue; }
    const ids = s.manche.enJeu.slice().sort(() => rng() - 0.5);
    let fait = false;
    for (const id of ids) {
      const v = S.vue(s, id);
      const actions = v.manche.actions;
      if (!actions.length) continue;
      const horsTour = actions.filter((a) => a.type === 'annoncer' || a.type === 'contester');
      if (horsTour.length && rng() < 0.5) { assert.ok(S.recevoir(s, id, { type: 'action', action: horsTour[0] }).ok); fait = true; break; }
      if (v.manche.joueurCourant === id) {
        const jeu = actions.filter((a) => a.type !== 'annoncer' && a.type !== 'contester');
        const a = jeu[Math.floor(rng() * jeu.length)];
        assert.ok(S.recevoir(s, id, { type: 'action', action: a }).ok, JSON.stringify(a));
        fait = true; break;
      }
    }
    assert.ok(fait, 'personne ne pouvait agir');
  }
}

console.log('\nSalon');

test("Le premier arrivé est l'hôte, 8 joueurs maximum", () => {
  const s = salleAvec(8);
  assert.strictEqual(s.hote, 'p1');
  assert.ok(!S.recevoir(s, 'p9', { type: 'rejoindre', nom: 'X' }).ok);
  assert.ok(!S.recevoir(s, 'p1', { type: 'ajouterRobot' }).ok);
});

test("Seul l'hôte lance, et il faut 2 joueurs", () => {
  const s = salleAvec(1);
  assert.ok(!S.recevoir(s, 'p1', { type: 'lancer' }).ok);
  S.recevoir(s, 'p2', { type: 'rejoindre', nom: 'B' });
  assert.ok(!S.recevoir(s, 'p2', { type: 'lancer' }).ok);
  assert.ok(S.recevoir(s, 'p1', { type: 'lancer' }).ok);
  assert.strictEqual(s.etat, 'manche');
});

test("Style de partie : l'hôte choisit Simple ou Délire dans le salon", () => {
  const s = salleAvec(3);
  assert.ok(!S.recevoir(s, 'p2', { type: 'reglages', mode: 'delire' }).ok, 'pas un invité');
  assert.ok(!S.recevoir(s, 'p1', { type: 'reglages', mode: 'fou' }).ok);
  assert.ok(!S.recevoir(s, 'p1', { type: 'reglages', mode: 'delire', jRetour: 'oui' }).ok);
  assert.ok(S.recevoir(s, 'p1', { type: 'reglages', mode: 'delire', jRetour: false }).ok);
  assert.strictEqual(S.vue(s, 'p2').mode, 'delire');
  assert.strictEqual(S.vue(s, 'p2').jRetour, false);
  assert.ok(S.recevoir(s, 'p1', { type: 'reglages', jRetour: true }).ok);
  assert.strictEqual(S.vue(s, 'p2').jRetour, true);
  S.recevoir(s, 'p1', { type: 'lancer' });
  assert.strictEqual(s.manche.mode, 'delire');
  assert.strictEqual(s.manche.jRetour, true);
  assert.ok(!S.recevoir(s, 'p1', { type: 'reglages', mode: 'simple' }).ok, 'plus pendant la partie');
});

test('J retour : en simple comme en délire, et une ancienne appli qui envoie « délire » seul le garde', () => {
  const s = salleAvec(3);
  assert.ok(S.recevoir(s, 'p1', { type: 'reglages', mode: 'simple', jRetour: true }).ok);
  assert.strictEqual(s.jRetour, true, 'J retour possible en simple (22/11)');
  assert.ok(S.recevoir(s, 'p1', { type: 'reglages', mode: 'simple' }).ok);
  assert.strictEqual(s.jRetour, false, 'une ancienne appli qui envoie « simple » seul joue sans');
  S.recevoir(s, 'p1', { type: 'reglages', mode: 'delire' });
  assert.strictEqual(s.jRetour, true);
  const t = salleAvec(3);
  S.recevoir(t, 'p1', { type: 'reglages', mode: 'delire', jRetour: true });
  S.recevoir(t, 'p1', { type: 'lancer' });
  const ancienne = JSON.parse(S.exporter(t));
  delete ancienne.jRetour; delete ancienne.manche.jRetour;
  const u = S.importer(JSON.stringify(ancienne));
  assert.strictEqual(u.jRetour, true);
  assert.strictEqual(u.manche.jRetour, true);
});

test('Simple : 1 paquet même à 8 joueurs ; délire : 2 paquets même à 2 joueurs', () => {
  const s8 = salleAvec(8); S.recevoir(s8, 'p1', { type: 'lancer' });
  assert.strictEqual(s8.paquets, 1);
  assert.strictEqual(S.vue(s8, 'p1').manche.paquets, 1);
  const s2 = salleAvec(2); S.recevoir(s2, 'p1', { type: 'reglages', mode: 'delire', jRetour: false }); S.recevoir(s2, 'p1', { type: 'lancer' });
  assert.strictEqual(s2.paquets, 2);
  assert.strictEqual(S.vue(s2, 'p1').manche.paquets, 2);
});

console.log('\nCe que voit chaque joueur');

test('Chacun ne voit que sa main, la carte de référence et le nombre de cartes des autres', () => {
  const s = salleAvec(3);
  S.recevoir(s, 'p1', { type: 'lancer' });
  const v = S.vue(s, 'p2');
  assert.strictEqual(v.jeu, 'inter8');
  assert.deepStrictEqual(v.manche.main, s.manche.mains.p2);
  assert.strictEqual(v.manche.reference, s.manche.defausse[s.manche.defausse.length - 1]);
  const autres = s.manche.mains.p1.concat(s.manche.mains.p3).filter((c) => !s.manche.mains.p2.includes(c));
  const texte = JSON.stringify(v);
  for (const c of autres) assert.ok(!texte.includes('"' + c + '"'), 'la carte ' + c + ' des autres est visible');
  assert.strictEqual(v.manche.nbCartes.p1, s.manche.mains.p1.length);
});

test('On ne joue que pour soi : une action au nom d\'un autre est ignorée', () => {
  const s = salleAvec(2);
  S.recevoir(s, 'p1', { type: 'lancer' });
  const courant = s.manche.joueurCourant;
  const autre = courant === 'p1' ? 'p2' : 'p1';
  const a = S.vue(s, courant).manche.actions.find((x) => x.type !== 'annoncer');
  assert.ok(!S.recevoir(s, autre, { type: 'action', action: Object.assign({ joueur: courant }, a) }).ok);
});

test('Une action mal formée est refusée sans casser la salle', () => {
  const s = salleAvec(2);
  S.recevoir(s, 'p1', { type: 'lancer' });
  const id = s.manche.joueurCourant;
  assert.ok(!S.recevoir(s, id, { type: 'action', action: { type: 'jouer', cartes: 'AP' } }).ok);
  assert.ok(!S.recevoir(s, id, { type: 'action', action: { type: 'tricher' } }).ok);
  assert.ok(!S.recevoir(s, id, { type: 'action', action: { type: 'jouer', cartes: ['ZZ'] } }).ok);
  assert.strictEqual(s.etat, 'manche');
});

console.log('\nParties complètes');

test('100 parties jouées par les vues (2 à 8 joueurs, simple et délire) : un vainqueur, les autres éliminés', () => {
  const rng = I.hasard(3);
  for (let n = 0; n < 100; n++) {
    const nb = 2 + (n % 7);
    const s = salleAvec(nb, n + 10);
    S.recevoir(s, 'p1', { type: 'reglages', mode: n % 2 ? 'delire' : 'simple' });
    S.recevoir(s, 'p1', { type: 'lancer' });
    jouerPartieParLesVues(s, rng);
    assert.strictEqual(s.elimines.length, nb - 1);
    assert.ok(!s.elimines.includes(s.vainqueur));
  }
});

test('Partie contre les robots : ils jouent seuls jusqu\'à la fin', () => {
  for (const niveau of S.NIVEAUX_ROBOTS) {
    const s = salleAvec(1, 5);
    const h = horloge(); s.horloge = h;
    S.recevoir(s, 'p1', { type: 'reglages', robots: niveau, niveau: 5 });
    for (let i = 0; i < 3; i++) S.recevoir(s, 'p1', { type: 'ajouterRobot' });
    S.recevoir(s, 'p1', { type: 'remplacerParRobot', cible: 'p1' }); // refusé : c'est l'hôte
    S.recevoir(s, 'p1', { type: 'lancer' });
    // L'hôte joue par son coup automatique (temps écoulé), les robots jouent seuls.
    let tours = 0;
    while (s.etat !== 'finPartie') {
      if (++tours > 200000) throw new Error('Partie bloquée');
      if (s.etat === 'finManche') { S.recevoir(s, 'p1', { type: 'mancheSuivante' }); continue; }
      h.avancer(500);
      S.tic(s);
    }
    assert.strictEqual(s.elimines.length, 3);
  }
});

console.log('\nChrono, annonce et pauses');

test('Temps écoulé : coup automatique (pioche) ; après 2 fois, le joueur est absent', () => {
  const s = salleAvec(2, 8);
  const h = horloge(); s.horloge = h;
  S.recevoir(s, 'p1', { type: 'reglages', delai: 5 });
  S.recevoir(s, 'p1', { type: 'lancer' });
  const j = s.manche.joueurCourant;
  h.avancer(5001);
  assert.ok(S.tic(s));
  assert.strictEqual(s.expirations[j], 1);
  assert.ok(s.manche.journal.some((t) => /Temps écoulé/.test(t)));
});

test("Un robot laisse 3 s à un humain pour annoncer avant de le contester", () => {
  // p1 humain, p2 robot. On prépare une manche où p1 peut finir au prochain coup.
  const s = salleAvec(1, 4);
  const h = horloge(); s.horloge = h; s.pauseRobot = 0;
  S.recevoir(s, 'p1', { type: 'reglages', robots: 'normaux' });
  S.recevoir(s, 'p1', { type: 'ajouterRobot' });
  S.recevoir(s, 'p1', { type: 'lancer' });
  const robot = s.joueurs[1].id;
  s.manche = I.nouvelleManche(['p1', robot], { p1: ['3C', '4C'], [robot]: ['3P', '4P', '5P', '6P'] },
    Array.from({ length: 20 }, (_, i) => '9' + 'PCKT'[i % 4] + '*').concat('5C'), 'p1', { graine: 1 });
  assert.ok(S.recevoir(s, 'p1', { type: 'action', action: { type: 'jouer', cartes: ['3C'] } }).ok);
  assert.deepStrictEqual(s.manche.contestables, ['p1']);
  h.avancer(1000);
  S.tic(s);
  assert.deepStrictEqual(s.manche.contestables, ['p1'], 'le robot attend');
  assert.ok(S.recevoir(s, 'p1', { type: 'action', action: { type: 'annoncer' } }).ok);
  assert.deepStrictEqual(s.manche.contestables, []);
  assert.strictEqual(s.manche.mains.p1.length, 1, 'pas d\'amende');
});

test("Un humain ne peut contester qu'après les 3 s laissées pour annoncer", () => {
  const s = salleAvec(2, 4);
  const h = horloge(); s.horloge = h;
  S.recevoir(s, 'p1', { type: 'lancer' });
  s.manche = I.nouvelleManche(['p1', 'p2'], { p1: ['3C', '4C'], p2: ['3P', '4P', '5P', '6P'] },
    Array.from({ length: 20 }, (_, i) => '9' + 'PCKT'[i % 4] + '*').concat('5C'), 'p1', { graine: 1 });
  assert.ok(S.recevoir(s, 'p1', { type: 'action', action: { type: 'jouer', cartes: ['3C'] } }).ok);
  assert.deepStrictEqual(s.manche.contestables, ['p1']);
  assert.ok(!S.vue(s, 'p2').manche.actions.some((a) => a.type === 'contester'), 'pas encore de bouton');
  assert.deepStrictEqual(S.vue(s, 'p2').manche.enGrace, ['p1']);
  assert.ok(!S.recevoir(s, 'p2', { type: 'action', action: { type: 'contester' } }).ok);
  h.avancer(S.DELAI_ANNONCE + 1);
  assert.ok(S.tic(s), 'la vue change à la fin des 3 s');
  assert.ok(S.vue(s, 'p2').manche.actions.some((a) => a.type === 'contester'));
  assert.ok(S.recevoir(s, 'p2', { type: 'action', action: { type: 'contester' } }).ok);
  assert.strictEqual(s.manche.mains.p1.length, 2, "amende d'1 carte");
});

test("Passé ce délai, le robot conteste : amende d'1 carte", () => {
  const s = salleAvec(1, 4);
  const h = horloge(); s.horloge = h; s.pauseRobot = 0;
  S.recevoir(s, 'p1', { type: 'reglages', robots: 'normaux' });
  S.recevoir(s, 'p1', { type: 'ajouterRobot' });
  S.recevoir(s, 'p1', { type: 'lancer' });
  const robot = s.joueurs[1].id;
  s.manche = I.nouvelleManche(['p1', robot], { p1: ['3C', '4C'], [robot]: ['3P', '4P', '5P', '6P'] },
    Array.from({ length: 20 }, (_, i) => '9' + 'PCKT'[i % 4] + '*').concat('5C'), 'p1', { graine: 1 });
  S.recevoir(s, 'p1', { type: 'action', action: { type: 'jouer', cartes: ['3C'] } });
  h.avancer(S.DELAI_ANNONCE + 1);
  S.tic(s);
  assert.strictEqual(s.manche.mains.p1.length, 2);
});

// p1 humain, un robot qui commence et pose son avant-dernière carte.
function robotPresDeFinir(niveau, graine) {
  const s = salleAvec(1, graine);
  const h = horloge(); s.horloge = h; s.pauseRobot = 0;
  S.recevoir(s, 'p1', { type: 'reglages', robots: niveau });
  S.recevoir(s, 'p1', { type: 'ajouterRobot' });
  S.recevoir(s, 'p1', { type: 'lancer' });
  const robot = s.joueurs[1].id;
  s.manche = I.nouvelleManche(['p1', robot], { p1: ['3P', '4P', '6P', '7P'], [robot]: ['3C', '4P'] },
    Array.from({ length: 20 }, (_, i) => '9' + 'PCKT'[i % 4] + '*').concat('5C'), robot, { graine: 1 });
  S.tic(s);
  assert.deepStrictEqual(s.manche.mains[robot], ['4P'], 'le robot a posé son avant-dernière carte');
  return { s, h, robot };
}

test("Un robot normal annonce dans la foulée : on ne peut jamais le contester", () => {
  for (const niveau of ['normaux', 'forts']) {
    const { s, h, robot } = robotPresDeFinir(niveau, 4);
    assert.ok(s.manche.annonces.includes(robot), 'annonce immédiate (' + niveau + ')');
    assert.deepStrictEqual(s.manche.contestables, []);
    h.avancer(S.DELAI_ANNONCE + 1);
    S.tic(s);
    assert.ok(!S.vue(s, 'p1').manche.actions.some((a) => a.type === 'contester'));
  }
});

test("Un robot qui oublie d'annoncer a lui aussi 3 s avant qu'on puisse le contester", () => {
  // Robots faciles : on cherche une graine où le robot oublie.
  let cas = null;
  for (let g = 1; g < 200 && !cas; g++) {
    const c = robotPresDeFinir('faciles', g);
    if (!c.s.manche.annonces.includes(c.robot)) cas = c;
  }
  assert.ok(cas, 'un robot facile oublie parfois');
  const { s, h, robot } = cas;
  assert.deepStrictEqual(S.vue(s, 'p1').manche.enGrace, [robot]);
  assert.ok(!S.recevoir(s, 'p1', { type: 'action', action: { type: 'contester' } }).ok, 'pas avant 3 s');
  h.avancer(S.DELAI_ANNONCE + 1);
  S.tic(s);
  assert.ok(!s.manche.annonces.includes(robot), "il ne se rattrape pas en douce");
  assert.ok(S.recevoir(s, 'p1', { type: 'action', action: { type: 'contester' } }).ok);
  assert.strictEqual(s.manche.mains[robot].length, 2, "amende d'1 carte");
});

test('Compte à rebours de départ : personne ne joue pendant la pause', () => {
  const s = salleAvec(2);
  const h = horloge(); s.horloge = h;
  s.durees.depart = 5000;
  S.recevoir(s, 'p1', { type: 'lancer' });
  const id = s.manche.joueurCourant;
  assert.deepStrictEqual(S.vue(s, id).manche.actions, []);
  h.avancer(5001);
  S.tic(s);
  assert.ok(S.vue(s, id).manche.actions.length > 0);
});

test('Carte de départ pénalisante : la sanction tombe après la distribution', () => {
  // On cherche une graine dont la carte de départ est un 2, un 10 ou un joker.
  for (let graine = 1; graine < 500; graine++) {
    const s = salleAvec(3, graine);
    const h = horloge(); s.horloge = h;
    s.durees.depart = 5000;
    S.recevoir(s, 'p1', { type: 'lancer' });
    const m = s.manche;
    const depart = m.defausse[m.defausse.length - 1];
    const n = I.PENALITES[I.valeur(depart)];
    if (!n) continue;
    const premier = m.joueurCourant;
    // Pendant la distribution : 4 cartes pour tout le monde, rien d'appliqué.
    m.sieges.forEach((j) => assert.strictEqual(m.mains[j].length, 4));
    assert.strictEqual(S.vue(s, premier).manche.nbCartes[premier], 4);
    h.avancer(5001);
    S.tic(s);
    // Fin du compte à rebours : le premier joueur pioche sa pénalité et passe son tour.
    assert.strictEqual(m.mains[premier].length, 4 + n);
    assert.notStrictEqual(m.joueurCourant, premier);
    assert.strictEqual(m.departEnAttente, undefined);
    return;
  }
  throw new Error('Aucune graine avec une carte de départ pénalisante');
});

console.log('\nFin de partie');

test('Revanche : elle repart quand tous les présents ont accepté', () => {
  const s = salleAvec(2, 6);
  S.recevoir(s, 'p1', { type: 'lancer' });
  jouerPartieParLesVues(s, I.hasard(1));
  S.recevoir(s, 'p1', { type: 'revanche' });
  assert.strictEqual(s.etat, 'finPartie');
  S.recevoir(s, 'p2', { type: 'revanche' });
  assert.strictEqual(s.etat, 'manche');
});

test('Duel : en revanche, c\'est l\'autre joueur qui commence', () => {
  const s = salleAvec(2, 7);
  S.recevoir(s, 'p1', { type: 'lancer' });
  const premier = s.dernierDuel.ouvreur;
  jouerPartieParLesVues(s, I.hasard(2));
  S.recevoir(s, 'p1', { type: 'revanche' });
  S.recevoir(s, 'p2', { type: 'revanche' });
  assert.notStrictEqual(s.dernierDuel.ouvreur, premier);
});

test('Sauvegarde et reprise : la partie continue à l\'identique', () => {
  const s = salleAvec(3, 9);
  S.recevoir(s, 'p1', { type: 'lancer' });
  const t = S.exporter(s);
  const s2 = S.importer(t, I.hasard(1));
  assert.deepStrictEqual(s2.manche.mains, s.manche.mains);
  assert.strictEqual(s2.manche.joueurCourant, s.manche.joueurCourant);
  S.recevoir(s2, 'p1', { type: 'rejoindre' });
  S.recevoir(s2, 'p2', { type: 'rejoindre' });
  S.recevoir(s2, 'p3', { type: 'rejoindre' });
  s2.durees = { depart: 0, mancheAuto: 0 };
  jouerPartieParLesVues(s2, I.hasard(4));
  assert.ok(s2.vainqueur);
});

console.log('\nNiveau de chaque robot');
test('Chaque robot ajouté peut avoir son niveau ; sans niveau, il suit la table', () => {
  const s = salleAvec(1);
  assert.ok(S.recevoir(s, 'p1', { type: 'reglages', robots: 'normaux', niveau: 1 }).ok);
  assert.ok(S.recevoir(s, 'p1', { type: 'ajouterRobot', niveau: 'faciles' }).ok);
  assert.ok(S.recevoir(s, 'p1', { type: 'ajouterRobot', niveau: 'forts' }).ok);
  assert.ok(S.recevoir(s, 'p1', { type: 'ajouterRobot' }).ok);
  assert.ok(!S.recevoir(s, 'p1', { type: 'ajouterRobot', niveau: 'gentils' }).ok);
  assert.deepStrictEqual(S.vue(s, 'p1').joueurs.map((j) => j.niveau), [null, 'faciles', 'forts', 'normaux']);
  assert.deepStrictEqual(s.joueurs.slice(1).map((j) => S.niveauDuRobot(s, j.id)), ['faciles', 'forts', 'normaux']);
  s.robots = 'gentils'; // partie guidée : tous gentils
  assert.strictEqual(S.niveauDuRobot(s, s.joueurs[2].id), 'gentils');
});
test("Dans le salon, seul l'hôte change le niveau d'un robot ; un remplaçant suit la table", () => {
  const s = salleAvec(3);
  assert.ok(S.recevoir(s, 'p1', { type: 'reglages', robots: 'faciles', niveau: 1 }).ok);
  assert.ok(S.recevoir(s, 'p1', { type: 'ajouterRobot' }).ok);
  const r = s.joueurs[3];
  assert.ok(!S.recevoir(s, 'p2', { type: 'niveauRobot', cible: r.id, niveau: 'forts' }).ok);
  assert.ok(!S.recevoir(s, 'p1', { type: 'niveauRobot', cible: 'p2', niveau: 'forts' }).ok);
  assert.ok(S.recevoir(s, 'p1', { type: 'niveauRobot', cible: r.id, niveau: 'forts' }).ok);
  assert.strictEqual(S.vue(s, 'p3').joueurs[3].niveau, 'forts');
  assert.ok(S.recevoir(s, 'p1', { type: 'lancer' }).ok);
  assert.ok(!S.recevoir(s, 'p1', { type: 'niveauRobot', cible: r.id, niveau: 'faciles' }).ok);
  assert.ok(!S.recevoir(s, 'p1', { type: 'remplacerParRobot', cible: 'p2' }).ok, 'p2 est connecté');
  S.deconnecter(s, 'p2');
  assert.ok(S.recevoir(s, 'p1', { type: 'remplacerParRobot', cible: 'p2' }).ok);
  assert.strictEqual(S.niveauDuRobot(s, 'p2'), 'faciles');
  assert.strictEqual(S.importer(S.exporter(s)).joueurs[3].niveau, 'forts');
});
test('Une partie avec des robots de trois niveaux va au bout', () => {
  const s = salleAvec(1, 7);
  const h = horloge(); s.horloge = h;
  for (const n of ['faciles', 'normaux', 'forts']) S.recevoir(s, 'p1', { type: 'ajouterRobot', niveau: n });
  S.recevoir(s, 'p1', { type: 'lancer' });
  let tours = 0;
  while (s.etat !== 'finPartie') {
    if (++tours > 200000) throw new Error('Partie bloquée');
    if (s.etat === 'finManche') { S.recevoir(s, 'p1', { type: 'mancheSuivante' }); continue; }
    h.avancer(500);
    S.tic(s);
  }
  assert.strictEqual(s.elimines.length, 3);
});

console.log('\nRobots entre eux');
function salleRobots(graine, nbRobots, mode) {
  const s = S.creerSalle('ROBO', I.hasard(graine));
  const h = horloge(); s.horloge = h;
  S.recevoir(s, 'p1', { type: 'rejoindre', nom: 'Moi' });
  if (mode) S.recevoir(s, 'p1', { type: 'reglages', mode });
  for (let i = 0; i < nbRobots; i++) S.recevoir(s, 'p1', { type: 'ajouterRobot' });
  assert.ok(S.recevoir(s, 'p1', { type: 'lancer' }).ok);
  return s;
}
function pas(s, ms) {
  s.horloge.avancer(ms);
  const m = s.manche;
  if (s.etat === 'manche' && !s.pause && m.joueurCourant === 'p1') {
    const a = S.coupAutomatique(m, 'p1');
    if (a) S.recevoir(s, 'p1', { type: 'action', action: a });
  }
  S.tic(s);
}
test('Dès que je ne joue plus la manche, les robots jouent vite', () => {
  const s = salleRobots(5, 3);
  assert.strictEqual(S.vue(s, 'p1').entreRobots, false);
  assert.ok(!S.recevoir(s, 'p1', { type: 'passerFin' }).ok, 'pas tant que je joue');
  let k = 0;
  while (s.etat === 'manche' && s.manche.enJeu.includes('p1') && k++ < 50000) pas(s, 100);
  assert.ok(k < 50000);
  if (s.etat === 'manche') {
    assert.strictEqual(S.vue(s, 'p1').entreRobots, true);
    pas(s, 100);
    assert.ok(!s.robotPret || s.robotPret - s.horloge() <= S.RAPIDE.pauseRobot + S.RAPIDE.eventail);
  }
});
test('« Passer à la fin » donne le même classement qu\'à vitesse normale', () => {
  for (const [graine, mode] of [[1, 'simple'], [2, 'simple'], [3, 'delire'], [4, 'delire']]) {
    const a = salleRobots(graine, 5, mode), b = salleRobots(graine, 5, mode);
    let k = 0;
    while (a.etat !== 'finPartie' && k++ < 500000) pas(a, 100);
    k = 0;
    while (b.etat !== 'finPartie' && k++ < 500000) {
      if (S.vue(b, 'p1').entreRobots) assert.ok(S.recevoir(b, 'p1', { type: 'passerFin' }).ok);
      else pas(b, 100);
    }
    assert.strictEqual(a.etat, 'finPartie');
    assert.strictEqual(b.etat, 'finPartie');
    assert.deepStrictEqual(b.elimines, a.elimines, 'graine ' + graine);
    assert.strictEqual(b.vainqueur, a.vainqueur);
  }
});


// ---------------------------------------------------------------- mode Cahier (14/11)
test('Cahier : l\'hôte choisit la formule et le total, pas les autres', () => {
  const s = salleAvec(3);
  assert.ok(!S.recevoir(s, 'p2', { type: 'reglages', formule: 'cahier' }).ok);
  assert.ok(!S.recevoir(s, 'p1', { type: 'reglages', formule: 'points' }).ok);
  assert.ok(!S.recevoir(s, 'p1', { type: 'reglages', total: 200 }).ok);
  assert.ok(S.recevoir(s, 'p1', { type: 'reglages', formule: 'cahier', total: 1000 }).ok);
  const v = S.vue(s, 'p2');
  assert.strictEqual(v.formule, 'cahier');
  assert.strictEqual(v.totalCahier, 1000);
  assert.strictEqual(v.cahier, null);
});
test('Cahier : pas en salle publique', () => {
  const s = S.creerSalle('ABCD', I.hasard(1));
  S.rendrePublique(s, 3);
  S.recevoir(s, 'p1', { type: 'rejoindre', nom: 'A' });
  assert.ok(!S.recevoir(s, 'p1', { type: 'reglages', formule: 'cahier' }).ok);
});
test('Cahier : points écrits à chaque donne, éliminé au total, le dernier gagne', () => {
  for (const graine of [1, 2, 3, 4, 5, 6]) {
    const s = salleAvec(4, graine);
    assert.ok(S.recevoir(s, 'p1', { type: 'reglages', formule: 'cahier', total: 500, mode: graine % 2 ? 'simple' : 'delire' }).ok);
    assert.ok(S.recevoir(s, 'p1', { type: 'lancer' }).ok);
    assert.ok(s.cahier);
    jouerPartieParLesVues(s, I.hasard(graine + 100));
    const c = S.vue(s, 'p2').cahier;
    assert.ok(c.donnes.length >= 2, 'plusieurs donnes');
    // Chaque donne : celui qui sort marque 0 et les autres les points de leurs cartes retournées.
    for (const d of c.donnes) {
      assert.strictEqual(d.points[d.sorti], 0);
      for (const [j, main] of Object.entries(d.mains)) assert.strictEqual(d.points[j], I.pointsMain(main));
    }
    // Totaux = somme des donnes ; les éliminés ont atteint 500, le vainqueur non.
    for (const id of Object.keys(c.scores)) assert.strictEqual(c.scores[id], c.donnes.reduce((t, d) => t + (d.points[id] || 0), 0));
    assert.strictEqual(s.elimines.length, 3);
    for (const e of s.elimines) assert.ok(c.scores[e] >= 500);
    assert.ok(c.scores[s.vainqueur] < 500);
    assert.deepStrictEqual(c.donnes.flatMap((d) => d.elimines), s.elimines);
  }
});
test('Cahier : le barème est figé au lancement de la partie', () => {
  const s = salleAvec(3, 4);
  s.baremeCahier = { X: 100 };
  assert.ok(S.recevoir(s, 'p1', { type: 'reglages', formule: 'cahier', total: 500 }).ok);
  assert.ok(S.recevoir(s, 'p1', { type: 'lancer' }).ok);
  s.baremeCahier = { X: 1 }; // changé dans Pilotage pendant la partie : sans effet sur elle
  assert.strictEqual(S.vue(s, 'p2').cahier.bareme.X, 100);
  assert.strictEqual(s.manche.bareme.X, 100);
  jouerPartieParLesVues(s, I.hasard(77));
  const c = S.vue(s, 'p2').cahier;
  for (const d of c.donnes) for (const [j, main] of Object.entries(d.mains)) assert.strictEqual(d.points[j], I.pointsMain(main, c.bareme));
  assert.strictEqual(c.bareme.X, 100);
  // Partie enregistrée avant le barème réglable : elle continue avec celui de départ.
  const t = S.importer(S.exporter(Object.assign(salleAvec(3, 5), {})));
  assert.strictEqual(t.baremeCahier, undefined);
});
test('Cahier : montants d\'élimination de Pilotage, 500 / 1000 des anciennes applis', () => {
  const s = salleAvec(3, 6);
  s.totauxCahier = [300, 800];
  assert.deepStrictEqual(S.vue(s, 'p1').totauxCahier, [300, 800]);
  assert.strictEqual(S.vue(s, 'p1').totalCahier, 300); // 500 par défaut → petit montant
  assert.ok(S.recevoir(s, 'p1', { type: 'reglages', formule: 'cahier', total: 800 }).ok);
  assert.strictEqual(s.totalCahier, 800);
  assert.ok(S.recevoir(s, 'p1', { type: 'reglages', total: 500 }).ok); // ancien bouton « Cahier 500 »
  assert.strictEqual(s.totalCahier, 300);
  assert.ok(S.recevoir(s, 'p1', { type: 'reglages', total: 1000 }).ok); // ancien bouton « Cahier 1000 »
  assert.strictEqual(s.totalCahier, 800);
  assert.ok(!S.recevoir(s, 'p1', { type: 'reglages', total: 42 }).ok);
  s.totauxCahier = [200, 400]; // changé dans Pilotage avant le lancement : le grand montant reste le grand
  assert.ok(S.recevoir(s, 'p1', { type: 'lancer' }).ok);
  assert.strictEqual(s.cahier.total, 200); // 800 n'est plus proposé et n'est ni 500 ni 1000 : petit montant
  s.totauxCahier = [100, 150]; // pendant la partie : sans effet sur elle
  assert.strictEqual(S.vue(s, 'p2').cahier.total, 200);
  assert.deepStrictEqual(S.totalCahierPour([500, 1000], 1000), 1000);
});
test('Cahier : contre les robots, la partie va jusqu\'au bout', () => {
  const s = salleAvec(1, 9);
  assert.ok(S.recevoir(s, 'p1', { type: 'reglages', formule: 'cahier', total: 500 }).ok);
  for (let i = 0; i < 3; i++) assert.ok(S.recevoir(s, 'p1', { type: 'ajouterRobot' }).ok);
  assert.ok(S.recevoir(s, 'p1', { type: 'lancer' }).ok);
  jouerPartieParLesVues(s, I.hasard(9));
  assert.strictEqual(s.etat, 'finPartie');
  assert.ok(s.cahier.scores[s.vainqueur] < 500);
});
test('Cahier : la revanche repart d\'un cahier vide', () => {
  const s = salleAvec(2, 3);
  assert.ok(S.recevoir(s, 'p1', { type: 'reglages', formule: 'cahier', total: 500 }).ok);
  assert.ok(S.recevoir(s, 'p1', { type: 'lancer' }).ok);
  jouerPartieParLesVues(s, I.hasard(4));
  assert.ok(S.recevoir(s, 'p1', { type: 'revanche' }).ok);
  assert.ok(S.recevoir(s, 'p2', { type: 'revanche' }).ok);
  assert.strictEqual(s.etat, 'manche');
  assert.deepStrictEqual(s.cahier.scores, { p1: 0, p2: 0 });
  assert.strictEqual(s.cahier.donnes.length, 0);
});
test('Cahier : exporter puis importer garde le cahier', () => {
  const s = salleAvec(3, 5);
  assert.ok(S.recevoir(s, 'p1', { type: 'reglages', formule: 'cahier' }).ok);
  assert.ok(S.recevoir(s, 'p1', { type: 'lancer' }).ok);
  const t = S.importer(S.exporter(s), I.hasard(1));
  assert.strictEqual(t.formule, 'cahier');
  assert.strictEqual(t.cahier.total, 500);
});

test('Cahier : commence le plus gros total de la donne, puis du cahier, puis au hasard', () => {
  const s = salleAvec(4, 2);
  assert.ok(S.recevoir(s, 'p1', { type: 'reglages', formule: 'cahier' }).ok);
  assert.ok(S.recevoir(s, 'p1', { type: 'lancer' }).ok);
  const donne = (points, scores) => { s.cahier.donnes.push({ numero: s.cahier.donnes.length + 1, sorti: 'p1', points, mains: {}, elimines: [] }); s.cahier.scores = scores; s.etat = 'finManche'; assert.ok(S.recevoir(s, 'p1', { type: 'mancheSuivante' }).ok); return s.manche.joueurCourant || s.manche.departEnAttente; };
  s.durees.depart = 1; // la carte de départ n'agit pas encore : le premier joueur reste visible
  assert.strictEqual(donne({ p1: 0, p2: 30, p3: 45, p4: 12 }, { p1: 0, p2: 30, p3: 45, p4: 12 }), 'p3');
  assert.strictEqual(donne({ p1: 0, p2: 40, p3: 12, p4: 40 }, { p1: 10, p2: 70, p3: 57, p4: 90 }), 'p4');
  const vus = new Set();
  for (let i = 0; i < 30; i++) vus.add(donne({ p1: 0, p2: 20, p3: 20, p4: 5 }, { p1: 0, p2: 100, p3: 100, p4: 5 }));
  assert.deepStrictEqual([...vus].sort(), ['p2', 'p3']);
});
test('Pause contre les robots : rien n\'avance, puis tout reprend décalé', () => {
  const SP = require('./inter8-salle.js');
  let t = 1000000;
  const s = SP.creerSalle('PAUS');
  s.horloge = () => t;
  assert.ok(SP.recevoir(s, 'p1', { type: 'rejoindre', nom: 'Moi' }).ok);
  assert.ok(SP.recevoir(s, 'p1', { type: 'ajouterRobot' }).ok);
  assert.ok(SP.recevoir(s, 'p1', { type: 'ajouterRobot' }).ok);
  assert.ok(!SP.recevoir(s, 'p1', { type: 'enPause', pause: true }).ok, 'pas dans le salon');
  assert.ok(SP.recevoir(s, 'p1', { type: 'lancer' }).ok);
  assert.ok(SP.vue(s, 'p1').pausePossible);
  const fin = s.pause.jusqua, reste = SP.vue(s, 'p1').manche.pause.resteMs;
  assert.ok(SP.recevoir(s, 'p1', { type: 'enPause', pause: true }).ok);
  assert.ok(SP.vue(s, 'p1').enPause);
  t += 60000;
  assert.strictEqual(SP.tic(s), false, 'rien ne bouge en pause');
  assert.strictEqual(SP.vue(s, 'p1').manche.pause.resteMs, reste, 'le compte à rebours est figé');
  assert.ok(!SP.recevoir(s, 'p1', { type: 'action', action: { type: 'jouer' } }).ok);
  assert.ok(SP.recevoir(s, 'p1', { type: 'enPause', pause: false }).ok);
  assert.strictEqual(s.pause.jusqua, fin + 60000);
  assert.strictEqual(SP.vue(s, 'p1').manche.pause.resteMs, reste);
  // Deux humains : pas de pause.
  const d = SP.creerSalle('DEUX');
  SP.recevoir(d, 'p1', { type: 'rejoindre', nom: 'A' }); SP.recevoir(d, 'p2', { type: 'rejoindre', nom: 'B' });
  SP.recevoir(d, 'p1', { type: 'lancer' });
  assert.ok(!SP.vue(d, 'p1').pausePossible);
  assert.ok(!SP.recevoir(d, 'p1', { type: 'enPause', pause: true }).ok);
});

console.log('\nPlaces autour de la table');
test('Mode Cahier : entre les donnes, personne ne change de place (créateur, 16/11)', () => {
  const vraie = I.nouvelleManche;
  for (let g = 1; g <= 10; g++) {
    const tables = [];
    I.nouvelleManche = (sieges, ...r) => { tables.push(sieges.slice()); return vraie(sieges, ...r); };
    try {
      const s = salleAvec(5, g);
      assert.ok(S.recevoir(s, 'p1', { type: 'reglages', formule: 'cahier', total: 500 }).ok);
      S.recevoir(s, 'p1', { type: 'lancer' });
      jouerPartieParLesVues(s, I.hasard(g));
    } finally { I.nouvelleManche = vraie; }
    assert.ok(tables.length >= 3, 'plusieurs donnes');
    for (let k = 1; k < tables.length; k++) assert.deepStrictEqual(tables[k], tables[k - 1].filter((id) => tables[k].includes(id)));
  }
});


console.log('\nJ retour et Cahier');

test('Salle en Cahier : le J retour choisi est gardé et agit à chaque donne, en simple comme en délire', () => {
  for (const formule of ['normale', 'cahier']) {
    const s = salleAvec(4);
    assert.ok(S.recevoir(s, 'p1', { type: 'reglages', mode: 'delire', jRetour: true, formule, total: 500 }).ok);
    assert.ok(S.recevoir(s, 'p1', { type: 'lancer' }).ok);
    assert.strictEqual(s.manche.jRetour, true, formule);
    assert.strictEqual(!!s.manche.cahier, formule === 'cahier');
    // Un valet posé à 4 joueurs inverse le sens.
    const m = s.manche, j = m.joueurCourant;
    m.libre = true; m.demande = null; delete m.departEnAttente; s.pause = null;
    m.mains[j] = ['VC', '4C', '9K'];
    const avant = m.sens;
    assert.ok(S.recevoir(s, j, { type: 'action', action: { type: 'jouer', joueur: j, cartes: ['VC'] } }).ok);
    assert.strictEqual(m.sens, -avant, formule + ' : le valet change le sens');
    const t = salleAvec(3);
    assert.ok(S.recevoir(t, 'p1', { type: 'reglages', mode: 'simple', jRetour: true, formule, total: 500 }).ok);
    assert.ok(S.recevoir(t, 'p1', { type: 'lancer' }).ok);
    assert.strictEqual(t.manche.jRetour, true, formule + ' : J retour aussi en simple');
    const u = salleAvec(3);
    assert.ok(S.recevoir(u, 'p1', { type: 'reglages', mode: 'simple', jRetour: false, formule, total: 500 }).ok);
    assert.ok(S.recevoir(u, 'p1', { type: 'lancer' }).ok);
    assert.strictEqual(u.manche.jRetour, false, formule + ' : simple sans J retour');
  }
});

console.log('\nHôte éliminé et micro');
test("L'hôte éliminé passe la main à un joueur encore en jeu (humain, présent)", () => {
  const s = salleAvec(4);
  S.recevoir(s, 'p4', { type: 'micro', voix: true, muet: false });
  assert.ok(!S.recevoir(s, 'p1', { type: 'passerHote', cible: 'p2' }).ok, 'pas dans le salon');
  assert.ok(S.recevoir(s, 'p1', { type: 'lancer' }).ok);
  assert.ok(!S.recevoir(s, 'p1', { type: 'passerHote', cible: 'p2' }).ok, "pas tant qu'il joue");
  // p1 (l'hôte) et p4 sont éliminés
  s.elimines = ['p1', 'p4']; s.restants = ['p2', 'p3'];
  assert.ok(!S.recevoir(s, 'p2', { type: 'passerHote', cible: 'p3' }).ok, "seul l'hôte");
  assert.ok(!S.recevoir(s, 'p1', { type: 'passerHote', cible: 'p4' }).ok, 'pas à un éliminé');
  s.joueurs.find((j) => j.id === 'p3').connecte = false;
  assert.ok(!S.recevoir(s, 'p1', { type: 'passerHote', cible: 'p3' }).ok, 'pas à un absent');
  assert.ok(S.recevoir(s, 'p1', { type: 'passerHote', cible: 'p2' }).ok);
  assert.strictEqual(s.hote, 'p2');
  assert.strictEqual(S.vue(s, 'p3').hote, 'p2');
  assert.ok(!S.recevoir(s, 'p1', { type: 'couperMicro', cible: 'p4' }).ok, "l'ancien hôte n'a plus la main");
});
test("L'hôte coupe le micro d'un joueur éliminé pour toute la table, le rend, et une nouvelle partie le rend aussi", () => {
  const s = salleAvec(3);
  S.recevoir(s, 'p3', { type: 'micro', voix: true, muet: false });
  assert.ok(!S.recevoir(s, 'p1', { type: 'couperMicro', cible: 'p3' }).ok, 'pas dans le salon');
  S.recevoir(s, 'p1', { type: 'lancer' });
  assert.ok(!S.recevoir(s, 'p1', { type: 'couperMicro', cible: 'p3' }).ok, 'pas un joueur encore en jeu');
  s.elimines = ['p3']; s.restants = ['p1', 'p2'];
  assert.ok(!S.recevoir(s, 'p2', { type: 'couperMicro', cible: 'p3' }).ok, "seul l'hôte");
  assert.ok(S.recevoir(s, 'p1', { type: 'couperMicro', cible: 'p3' }).ok);
  let j = S.vue(s, 'p2').joueurs.find((x) => x.id === 'p3');
  assert.ok(j.micCoupe && j.muet);
  S.recevoir(s, 'p3', { type: 'micro', voix: true, muet: false });
  assert.ok(S.vue(s, 'p2').joueurs.find((x) => x.id === 'p3').muet, 'il ne peut pas rouvrir son micro');
  assert.ok(S.recevoir(s, 'p1', { type: 'couperMicro', cible: 'p3', coupe: false }).ok);
  assert.ok(!S.vue(s, 'p2').joueurs.find((x) => x.id === 'p3').micCoupe);
  S.recevoir(s, 'p1', { type: 'couperMicro', cible: 'p3' });
  s.etat = 'salon';
  S.recevoir(s, 'p1', { type: 'lancer' });
  assert.ok(!S.vue(s, 'p2').joueurs.find((x) => x.id === 'p3').micCoupe, 'nouvelle partie : micro rendu');
});

test('Rythme du tableau de bord : temps de la salle réglés en secondes, valeurs hors bornes ignorées', () => {
  const s = S.creerSalle('RYTM');
  S.appliquerRythme(s, { annonce: 2, depart: 3, mancheAuto: 6, revanche: 99, pauseRobot: 0.8, absent: 4, rapide: 0 });
  assert.strictEqual(s.durees.depart, 3000);
  assert.strictEqual(s.durees.mancheAuto, 6000);
  assert.strictEqual(s.durees.revanche, S.DUREES.revanche, 'revanche hors bornes : valeur de départ');
  assert.strictEqual(s.rythme.pauseRobot, 800);
  assert.strictEqual(s.rythme.absent, 4);
  assert.strictEqual(s.rythme.rapide, false);
  const h = (() => { let t = 1000; const f = () => t; return f; })();
  s.horloge = h; s.durees.depart = 0;
  S.recevoir(s, 'p1', { type: 'rejoindre', nom: 'A' }); S.recevoir(s, 'p2', { type: 'rejoindre', nom: 'B' });
  assert.ok(S.recevoir(s, 'p1', { type: 'lancer' }).ok);
  assert.strictEqual(s.robotPret - h(), 800, 'un robot réfléchit le temps réglé');
  const t = S.creerSalle('SANS'); S.appliquerRythme(t, null);
  assert.strictEqual(t.rythme, undefined);
  assert.deepStrictEqual(t.durees, S.DUREES);
});


test('Toucher la table contre les robots : le compte à rebours passe tout de suite, seul contre les robots', () => {
  const SP = require('./inter8-salle.js');
  let t = 1000000;
  const s = SP.creerSalle('TOUC');
  s.horloge = () => t;
  SP.recevoir(s, 'p1', { type: 'rejoindre', nom: 'Moi' });
  SP.recevoir(s, 'p1', { type: 'ajouterRobot' }); SP.recevoir(s, 'p1', { type: 'ajouterRobot' });
  assert.ok(!SP.recevoir(s, 'p1', { type: 'passerPause' }).ok, 'pas dans le salon');
  assert.ok(SP.recevoir(s, 'p1', { type: 'lancer' }).ok);
  assert.strictEqual(s.pause && s.pause.type, 'depart');
  assert.ok(SP.recevoir(s, 'p1', { type: 'passerPause' }).ok);
  assert.ok(!s.pause || s.pause.type !== 'depart' || s.pause.jusqua <= t, 'le compte à rebours est passé');
  // Deux humains : refusé.
  const d = SP.creerSalle('DEUX');
  d.horloge = () => t;
  SP.recevoir(d, 'p1', { type: 'rejoindre', nom: 'A' }); SP.recevoir(d, 'p2', { type: 'rejoindre', nom: 'B' });
  SP.recevoir(d, 'p1', { type: 'lancer' });
  assert.ok(d.pause);
  assert.ok(!SP.recevoir(d, 'p1', { type: 'passerPause' }).ok);
});

test("L'hôte déconnecté : la main passe seule à un joueur présent après le délai", () => {
  let t = 1000;
  const s = S.creerSalle('HOTE');
  s.horloge = () => t;
  S.recevoir(s, 'p1', { type: 'rejoindre', nom: 'A' }); S.recevoir(s, 'p2', { type: 'rejoindre', nom: 'B' }); S.recevoir(s, 'p3', { type: 'rejoindre', nom: 'C' });
  assert.strictEqual(s.hote, 'p1');
  // Coupure courte : l'hôte revient à temps, il garde la main.
  S.deconnecter(s, 'p1');
  t += (S.DELAI_HOTE - 1) * 1000; S.tic(s);
  assert.strictEqual(s.hote, 'p1');
  S.reconnecter(s, 'p1');
  t += 60000; S.tic(s);
  assert.strictEqual(s.hote, 'p1');
  // Coupure longue dans le salon : le suivant présent peut lancer.
  S.deconnecter(s, 'p1');
  t += S.DELAI_HOTE * 1000; assert.strictEqual(S.tic(s), true);
  assert.strictEqual(s.hote, 'p2');
  assert.strictEqual(S.vue(s, 'p3').hote, 'p2');
  assert.ok(S.recevoir(s, 'p2', { type: 'lancer' }).ok);
  // Pendant la partie, l'hôte qui quitte la table la laisse tout de suite à un joueur encore en jeu.
  S.reconnecter(s, 'p1');
  S.deconnecter(s, 'p2', true);
  assert.strictEqual(S.tic(s), true);
  assert.ok(['p1', 'p3'].includes(s.hote));
  // Plus aucun humain présent : l'hôte ne change pas.
  const h = s.hote;
  S.deconnecter(s, 'p1', true); S.deconnecter(s, 'p3', true);
  S.tic(s);
  assert.strictEqual(s.hote, h);
});

console.log(`\n${ok} test(s) réussi(s), ${ko} échec(s).`);
if (ko) process.exit(1);
