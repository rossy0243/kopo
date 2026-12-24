// Tests de la salle multijoueur. Lancer : node kopo-salle-tests.js
'use strict';
const assert = require('assert');
const K = require('../moteur/kopo-moteur.js');
const S = require('./kopo-salle.js');

let ok = 0, ko = 0;
function test(nom, fn) {
  try { fn(); ok++; console.log('  ✓ ' + nom); }
  catch (e) { ko++; console.log('  ✗ ' + nom + '\n      ' + e.stack.split('\n').slice(0, 3).join('\n      ')); }
}

function salleAvec(n, graine) {
  const s = S.creerSalle('ABCD', graine === undefined ? undefined : K.hasard(graine));
  s.durees = { depart: 0, finTour: 0, mancheAuto: 0, lancementPublic: 20000 }; // les pauses ont leurs propres tests
  for (let i = 1; i <= n; i++) assert.ok(S.recevoir(s, 'p' + i, { type: 'rejoindre', nom: 'Ami' + i }).ok);
  return s;
}

// Fait jouer tous les téléphones au hasard, uniquement à partir de leur vue.
function jouerPartieParLesVues(s, rng) {
  let coups = 0;
  while (s.etat !== 'finPartie') {
    if (++coups > 50000) throw new Error('Partie bloquée');
    if (s.etat === 'finManche') { S.recevoir(s, s.hote, { type: 'mancheSuivante' }); continue; }
    const ids = s.manche.enJeu.slice().sort(() => rng() - 0.5);
    let fait = false;
    for (const id of ids) {
      const v = S.vue(s, id);
      if (!v.manche.actions.length) continue;
      const kat = v.manche.actions.find((a) => a.type === 'katapss');
      if (kat && rng() < 0.5) { assert.ok(S.recevoir(s, id, { type: 'action', action: kat }).ok); fait = true; break; }
      if (v.manche.joueurCourant === id) {
        const a = v.manche.actions[Math.floor(rng() * v.manche.actions.length)];
        assert.ok(S.recevoir(s, id, { type: 'action', action: a }).ok, JSON.stringify(a));
        fait = true; break;
      }
    }
    assert.ok(fait, 'personne ne pouvait agir');
  }
}

console.log('\nSalon');
test("Le premier arrivé est l'hôte, 9 joueurs maximum", () => {
  const s = salleAvec(9);
  assert.strictEqual(s.hote, 'p1');
  assert.ok(!S.recevoir(s, 'p10', { type: 'rejoindre', nom: 'X' }).ok);
});
test("Seul l'hôte lance, et il faut 2 joueurs", () => {
  const s = salleAvec(1);
  assert.ok(!S.recevoir(s, 'p1', { type: 'lancer' }).ok);
  S.recevoir(s, 'p2', { type: 'rejoindre', nom: 'B' });
  assert.ok(!S.recevoir(s, 'p2', { type: 'lancer' }).ok);
  assert.ok(S.recevoir(s, 'p1', { type: 'lancer' }).ok);
  assert.strictEqual(s.etat, 'manche');
});
test('Personne ne rejoint une partie commencée, mais un joueur déconnecté retrouve sa place', () => {
  const s = salleAvec(3);
  S.recevoir(s, 'p1', { type: 'lancer' });
  assert.ok(!S.recevoir(s, 'intrus', { type: 'rejoindre', nom: 'I' }).ok);
  S.deconnecter(s, 'p2');
  assert.strictEqual(S.vue(s, 'p1').joueurs[1].connecte, false);
  assert.ok(S.recevoir(s, 'p2', { type: 'rejoindre' }).ok);
  assert.strictEqual(S.vue(s, 'p2').manche.main.length, 4);
});
test('Les pseudos sont nettoyés', () => {
  const s = S.creerSalle('X');
  S.recevoir(s, 'a', { type: 'rejoindre', nom: '<b>Un pseudo beaucoup trop long</b>' });
  assert.ok(!/[<>]/.test(s.joueurs[0].nom) && s.joueurs[0].nom.length <= 16);
});

console.log('\nConfidentialité');
test('Chaque téléphone ne reçoit que sa propre main', () => {
  const s = salleAvec(5);
  S.recevoir(s, 'p1', { type: 'lancer' });
  for (const j of s.joueurs) {
    const v = S.vue(s, j.id);
    assert.deepStrictEqual(v.manche.main, s.manche.mains[j.id]);
    const texte = JSON.stringify(v);
    for (const autre of s.joueurs) if (autre.id !== j.id)
      for (const c of s.manche.mains[autre.id]) assert.ok(!texte.includes('"' + c + '"'), j.id + ' voit ' + c);
    assert.strictEqual(v.manche.nbCartes.p1, 4);
  }
});
test("On ne peut pas jouer à la place d'un autre", () => {
  const s = salleAvec(3);
  S.recevoir(s, 'p1', { type: 'lancer' });
  const courant = s.manche.joueurCourant;
  const autre = s.manche.sieges.find((j) => j !== courant);
  const carte = s.manche.mains[courant][0];
  const r = S.recevoir(s, autre, { type: 'action', action: { type: 'jouer', joueur: courant, carte } });
  assert.ok(!r.ok);
  assert.strictEqual(s.manche.mains[courant].length, 4);
});

console.log('\nKatapss');
function salleKatapss() {
  const s = salleAvec(3);
  S.recevoir(s, 'p1', { type: 'lancer' });
  s.manche = K.nouvelleManche(['p1', 'p2', 'p3'], {
    p1: ['2P', '3P', '4P', '5P'], p2: ['2C', '3C', '4C', '5C'], p3: ['6P', '6C', '6K', '6T'],
  }, 'p3');
  return s;
}
test("Seul le joueur concerné voit le bouton Katapss", () => {
  const s = salleKatapss();
  assert.ok(S.vue(s, 'p1').manche.actions.some((a) => a.type === 'katapss'));
  assert.ok(!S.vue(s, 'p3').manche.actions.some((a) => a.type === 'katapss'));
});
test("Katapss simultanés : l'ordre des clics décide, et un clic périmé est ignoré", () => {
  const s = salleKatapss();
  assert.ok(S.recevoir(s, 'p2', { type: 'action', action: { type: 'katapss' } }).ok);
  assert.ok(S.recevoir(s, 'p1', { type: 'action', action: { type: 'katapss' } }).ok);
  assert.deepStrictEqual(s.manche.qualifies.map((q) => q.joueur), ['p2', 'p1']);
  assert.strictEqual(s.manche.elimine, 'p3');
  assert.strictEqual(s.etat, 'finManche');
  assert.deepStrictEqual(s.restants.sort(), ['p1', 'p2']);
  assert.ok(!S.recevoir(s, 'p1', { type: 'action', action: { type: 'katapss' } }).ok);
});

console.log('\nParties complètes');
test('Le journal affiche les pseudos, pas les identifiants', () => {
  const s = salleKatapss();
  S.recevoir(s, 'p2', { type: 'action', action: { type: 'katapss' } });
  const j = S.vue(s, 'p1').manche.journal.join(' ');
  assert.ok(j.includes('Ami2') && !/\bp2\b/.test(j), j);
});
test('200 parties de 2 à 9 joueurs jouées uniquement depuis les vues des téléphones', () => {
  const rng = K.hasard(42);
  for (let k = 0; k < 200; k++) {
    const n = 2 + (k % 8);
    const s = salleAvec(n, k + 1);
    S.recevoir(s, 'p1', { type: 'lancer' });
    jouerPartieParLesVues(s, rng);
    assert.ok(s.vainqueur);
    assert.strictEqual(s.elimines.length, n - 1);
    assert.strictEqual(s.numeroManche, n - 1);
  }
});
test("L'hôte rejoue une partie avec les mêmes joueurs", () => {
  const s = salleAvec(3, 7);
  S.recevoir(s, 'p1', { type: 'lancer' });
  jouerPartieParLesVues(s, K.hasard(3));
  assert.ok(S.recevoir(s, 'p1', { type: 'rejouer' }).ok);
  assert.strictEqual(s.etat, 'salon');
  assert.strictEqual(s.joueurs.length, 3);
});
console.log('\nRevanche');
function finie(n, graine) {
  const s = salleAvec(n, graine);
  let t = 1000; s.horloge = () => t; s.avancer = (ms) => (t += ms);
  s.durees.revanche = 15000;
  S.recevoir(s, 'p1', { type: 'lancer' });
  jouerPartieParLesVues(s, K.hasard(graine || 1));
  return s;
}
test('Tout le monde accepte : la partie repart aussitôt, à la même table', () => {
  const s = finie(3, 11);
  assert.ok(S.recevoir(s, 'p2', { type: 'revanche' }).ok);
  assert.strictEqual(s.etat, 'finPartie');
  assert.deepStrictEqual(S.vue(s, 'p1').revanche.oui, ['p2']);
  S.recevoir(s, 'p1', { type: 'revanche' });
  S.recevoir(s, 'p3', { type: 'revanche' });
  assert.strictEqual(s.etat, 'manche');
  assert.strictEqual(s.numeroManche, 1);
  assert.strictEqual(s.manche.sieges.length, 3);
  assert.deepStrictEqual(s.elimines, []);
  assert.strictEqual(s.vainqueur, null);
});
test('Deux acceptent, un refuse : la revanche part sans lui', () => {
  const s = finie(3, 12);
  S.recevoir(s, 'p1', { type: 'revanche' });
  S.recevoir(s, 'p2', { type: 'revancheNon' });
  assert.strictEqual(s.etat, 'finPartie');
  S.recevoir(s, 'p3', { type: 'revanche' });
  assert.strictEqual(s.etat, 'manche');
  assert.deepStrictEqual(s.joueurs.map((j) => j.id).sort(), ['p1', 'p3']);
  assert.deepStrictEqual(S.vue(s, 'p2').manche.actions, []);
});
test('Fin du temps : on part avec ceux qui ont accepté (au moins 2)', () => {
  const s = finie(4, 13);
  S.recevoir(s, 'p3', { type: 'revanche' });
  S.recevoir(s, 'p4', { type: 'revanche' });
  s.avancer(14000); assert.strictEqual(S.tic(s), false);
  s.avancer(1500); assert.strictEqual(S.tic(s), true);
  assert.strictEqual(s.etat, 'manche');
  assert.deepStrictEqual(s.joueurs.map((j) => j.id).sort(), ['p3', 'p4']);
  assert.strictEqual(s.hote, 'p3', "l'hôte parti, un joueur restant devient hôte");
});
test('Un seul joueur accepte : pas de revanche, on peut relancer l\'appel', () => {
  const s = finie(3, 14);
  S.recevoir(s, 'p1', { type: 'revanche' });
  S.recevoir(s, 'p2', { type: 'revancheNon' });
  S.recevoir(s, 'p3', { type: 'revancheNon' });
  assert.strictEqual(s.etat, 'finPartie');
  assert.strictEqual(S.vue(s, 'p1').revancheRatee, true);
  assert.strictEqual(S.vue(s, 'p1').revanche, null);
  assert.ok(S.recevoir(s, 'p2', { type: 'revanche' }).ok);
  assert.strictEqual(S.vue(s, 'p1').revancheRatee, false);
});
test('Un joueur déconnecté ne bloque pas la revanche', () => {
  const s = finie(3, 15);
  S.deconnecter(s, 'p3');
  S.recevoir(s, 'p1', { type: 'revanche' });
  S.recevoir(s, 'p2', { type: 'revanche' });
  assert.strictEqual(s.etat, 'manche');
  assert.strictEqual(s.joueurs.length, 2);
});
test('Contre les robots : un seul geste suffit, les robots acceptent toujours', () => {
  const s = salleAvec(1, 16);
  let t = 1000; s.horloge = () => t;
  S.recevoir(s, 'p1', { type: 'ajouterRobot' }); S.recevoir(s, 'p1', { type: 'ajouterRobot' });
  S.recevoir(s, 'p1', { type: 'lancer' });
  for (let i = 0; i < 20000 && s.etat !== 'finPartie'; i++) {
    if (s.etat === 'finManche') { S.recevoir(s, 'p1', { type: 'mancheSuivante' }); continue; }
    t += 2000;
    const v = S.vue(s, 'p1');
    const a = v.manche.actions.find((x) => x.type !== 'katapss');
    if (v.manche.joueurCourant === 'p1' && a) S.recevoir(s, 'p1', { type: 'action', action: a }); else S.tic(s);
  }
  assert.strictEqual(s.etat, 'finPartie');
  S.recevoir(s, 'p1', { type: 'revanche' });
  assert.strictEqual(s.etat, 'manche');
  assert.strictEqual(s.joueurs.length, 3);
});
test('Revanche refusée hors fin de partie, et par un inconnu', () => {
  const s = salleAvec(2);
  assert.strictEqual(S.recevoir(s, 'p1', { type: 'revanche' }).ok, false);
  const f = finie(2, 17);
  assert.strictEqual(S.recevoir(f, 'intrus', { type: 'revanche' }).ok, false);
});

console.log('\nPremière partie guidée');
test('Robots gentils : seulement pour une partie privée, choisis par l\'hôte', () => {
  const s = salleAvec(1);
  assert.ok(S.recevoir(s, 'p1', { type: 'reglages', robots: 'gentils', delai: 0 }).ok);
  assert.strictEqual(s.robots, 'gentils');
  assert.strictEqual(s.delai, 0);
  assert.strictEqual(S.recevoir(s, 'p1', { type: 'reglages', robots: 'mechants' }).ok, false);
  const p = S.creerSalle('PUBL'); S.rendrePublique(p, 2); S.recevoir(p, 'a', { type: 'rejoindre', nom: 'A' });
  assert.strictEqual(S.recevoir(p, 'a', { type: 'reglages', robots: 'gentils' }).ok, false);
});
test('Robots gentils : leurs coups sont toujours permis, et le joueur gagne plus souvent', () => {
  const victoires = { normaux: 0, gentils: 0 };
  for (const genre of ['normaux', 'gentils']) {
    for (let k = 0; k < 300; k++) {
      const s = salleAvec(1, 1000 + k);
      let t = 1000; s.horloge = () => t;
      S.recevoir(s, 'p1', { type: 'reglages', robots: genre, delai: 0 });
      S.recevoir(s, 'p1', { type: 'ajouterRobot' }); S.recevoir(s, 'p1', { type: 'ajouterRobot' });
      S.recevoir(s, 'p1', { type: 'lancer' });
      const rng = K.hasard(k);
      for (let i = 0; i < 20000 && s.etat !== 'finPartie'; i++) {
        if (s.etat === 'finManche') { S.recevoir(s, 'p1', { type: 'mancheSuivante' }); continue; }
        t += 2000;
        const v = S.vue(s, 'p1');
        const kat = v.manche.actions.find((x) => x.type === 'katapss');
        if (kat) { S.recevoir(s, 'p1', { type: 'action', action: kat }); continue; }
        const tout = v.manche.actions.find((x) => x.type === 'toutPoser');
        const jouables = v.manche.actions.filter((x) => x.type === 'jouer').sort((a, b) => K.valeur(a.carte) - K.valeur(b.carte));
        const a = tout || jouables[0] || v.manche.actions[0];
        if (v.manche.joueurCourant === 'p1' && a) assert.ok(S.recevoir(s, 'p1', { type: 'action', action: a }).ok); else S.tic(s);
      }
      assert.strictEqual(s.etat, 'finPartie');
      if (s.vainqueur === 'p1') victoires[genre]++;
    }
  }
  console.log("      victoires du joueur sur 300 : " + JSON.stringify(victoires));
  assert.ok(victoires.gentils > victoires.normaux * 1.2, JSON.stringify(victoires));
});

test("Sauvegarde et reprise si l'hôte recharge sa page", () => {
  const s = salleAvec(4, 9);
  S.recevoir(s, 'p1', { type: 'lancer' });
  const r = S.importer(S.exporter(s));
  assert.deepStrictEqual(r.manche.mains, s.manche.mains);
  assert.ok(r.joueurs.every((j) => !j.connecte));
});

console.log('\nChrono (5 secondes par joueur)');
function salleChrono() {
  const s = salleAvec(3);
  let t = 1000; s.horloge = () => t;
  S.recevoir(s, 'p1', { type: 'lancer' });
  s.manche = K.nouvelleManche(['p1', 'p2', 'p3'], {
    p1: ['9P', '2C', '3C', '4C'], p2: ['2K', '3K', '4K', '5T'], p3: ['10P', '6C', '7C', '8C'],
  }, 'p1');
  s.echeance = t + 5000;
  return { s, avancer: (ms) => (t += ms) };
}
test('Le chrono est de 5 secondes par défaut et visible par tous', () => {
  const { s } = salleChrono();
  assert.strictEqual(s.delai, 5);
  assert.deepStrictEqual(S.vue(s, 'p2').chrono, { resteMs: 5000, totalMs: 5000 });
});
test("Rien ne se passe avant la fin des 5 secondes", () => {
  const { s, avancer } = salleChrono();
  avancer(4999);
  assert.ok(!S.tic(s));
  assert.strictEqual(s.manche.joueurCourant, 'p1');
});
test("Ouvreur trop lent : sa plus petite carte autorisée est posée", () => {
  const { s, avancer } = salleChrono();
  avancer(5000);
  assert.ok(S.tic(s));
  assert.deepStrictEqual(s.manche.table[0].cartes, ['2C']);
  assert.strictEqual(s.manche.joueurCourant, 'p2');
});
test("Joueur trop lent (ou hors ligne) en suite : il pioche, et le chrono repart pour le suivant", () => {
  const { s, avancer } = salleChrono();
  S.recevoir(s, 'p1', { type: 'action', action: { type: 'jouer', carte: '9P' } });
  S.deconnecter(s, 'p2');
  avancer(5000);
  assert.ok(S.tic(s));
  assert.ok(s.manche.mains.p2.includes('9P'), 'p2 a ramassé le 9♠');
  assert.strictEqual(s.manche.joueurCourant, 'p1');
  assert.strictEqual(S.vue(s, 'p1').chrono.resteMs, 5000);
  assert.ok(S.vue(s, 'p1').manche.journal.some((t) => t.includes('Temps écoulé pour Ami2')));
});
test("Temps écoulé avec un Katapss en main : le Katapss est annoncé pour lui, il ne ramasse pas", () => {
  const { s, avancer } = salleChrono();
  s.manche.katapss.push('p1'); // p1 ouvre et peut encore annoncer
  avancer(5000);
  assert.ok(S.tic(s));
  assert.ok(s.manche.qualifies.some((q) => q.joueur === 'p1' && q.raison === 'Katapss'));
  assert.ok(S.vue(s, 'p2').manche.journal.some((t) => t.includes('son Katapss est annoncé pour lui')));
});
test("Jouer à temps relance le chrono pour le joueur suivant", () => {
  const { s, avancer } = salleChrono();
  avancer(3000);
  S.recevoir(s, 'p1', { type: 'action', action: { type: 'jouer', carte: '2C' } });
  assert.strictEqual(S.vue(s, 'p2').chrono.resteMs, 5000);
});
test("L'hôte peut régler le chrono dans le salon, ou le couper", () => {
  const s = salleAvec(2);
  assert.ok(!S.recevoir(s, 'p2', { type: 'reglages', delai: 10 }).ok);
  assert.ok(!S.recevoir(s, 'p1', { type: 'reglages', delai: 7 }).ok);
  assert.ok(S.recevoir(s, 'p1', { type: 'reglages', delai: 0 }).ok);
  S.recevoir(s, 'p1', { type: 'lancer' });
  assert.strictEqual(S.vue(s, 'p1').chrono, null);
});
test('Parties complètes jouées uniquement au chrono (tout le monde hors ligne)', () => {
  for (let n = 2; n <= 9; n++) {
    const s = salleAvec(n, n);
    let t = 0; s.horloge = () => t;
    S.recevoir(s, 'p1', { type: 'lancer' });
    let tours = 0;
    while (s.etat !== 'finPartie') {
      if (++tours > 20000) throw new Error('bloqué');
      if (s.etat === 'finManche') { S.recevoir(s, 'p1', { type: 'mancheSuivante' }); continue; }
      t += 5000; assert.ok(S.tic(s));
    }
  }
});

console.log('\nMicro');
test("Chacun indique s'il a activé ou coupé son micro", () => {
  const s = salleAvec(2);
  S.recevoir(s, 'p2', { type: 'rejoindre', peerId: 'abc' });
  S.recevoir(s, 'p2', { type: 'micro', voix: true, muet: false });
  const j = S.vue(s, 'p1').joueurs[1];
  assert.deepStrictEqual([j.peerId, j.voix, j.muet], ['abc', true, false]);
});

console.log('\nRobots');
test("L'hôte ajoute des robots dans le salon (9 places au total)", () => {
  const s = salleAvec(2);
  for (let i = 0; i < 7; i++) assert.ok(S.recevoir(s, 'p1', { type: 'ajouterRobot' }).ok);
  assert.ok(!S.recevoir(s, 'p1', { type: 'ajouterRobot' }).ok);
  assert.ok(!S.recevoir(s, 'p2', { type: 'ajouterRobot' }).ok);
  assert.deepStrictEqual(s.joueurs.filter((j) => j.robot).map((j) => j.nom), ['Robot 1', 'Robot 2', 'Robot 3', 'Robot 4', 'Robot 5', 'Robot 6', 'Robot 7']);
});
test('Un humain peut jouer seul contre des robots, qui jouent sans chrono ni clic', () => {
  for (let n = 1; n <= 8; n++) {
    const s = salleAvec(1, n);
    let t = 0; s.horloge = () => t;
    for (let i = 0; i < n; i++) S.recevoir(s, 'p1', { type: 'ajouterRobot' });
    S.recevoir(s, 'p1', { type: 'reglages', delai: 0 });
    S.recevoir(s, 'p1', { type: 'lancer' });
    let tours = 0;
    while (s.etat !== 'finPartie') {
      if (++tours > 20000) throw new Error('bloqué');
      if (s.etat === 'finManche') { S.recevoir(s, 'p1', { type: 'mancheSuivante' }); continue; }
      const m = s.manche;
      if (m.joueurCourant === 'p1' && !m.katapss.some((j) => j !== 'p1' && s.joueurs.find((x) => x.id === j).robot)) {
        const a = S.vue(s, 'p1').manche.actions.filter((x) => x.type !== 'katapss');
        assert.ok(S.recevoir(s, 'p1', { type: 'action', action: a[0] }).ok);
      } else { t += S.PAUSE_ROBOT; assert.ok(S.tic(s), 'le robot devait jouer'); }
    }
  }
});
test("Un robot attend 1,2 s avant de jouer", () => {
  const s = salleAvec(1, 3);
  let t = 0; s.horloge = () => t;
  S.recevoir(s, 'p1', { type: 'ajouterRobot' });
  S.recevoir(s, 'p1', { type: 'lancer' });
  s.manche = K.nouvelleManche([s.joueurs[1].id, 'p1'], { [s.joueurs[1].id]: ['2P', '3C', '4C', '5K'], p1: ['6P', '7C', '8C', '9K'] }, s.joueurs[1].id);
  S.recevoir(s, 'p1', { type: 'micro', voix: false }); // n'importe quel message ne fait pas jouer le robot
  t = 1100; assert.ok(!S.tic(s));
  t = 1200; assert.ok(S.tic(s));
  assert.strictEqual(s.manche.table.length, 1);
});
test("L'hôte remplace un joueur par un robot en cours de partie, et le joueur reprend sa place en revenant", () => {
  const s = salleAvec(3);
  assert.ok(!S.recevoir(s, 'p1', { type: 'remplacerParRobot', cible: 'p2' }).ok, 'pas dans le salon');
  S.recevoir(s, 'p1', { type: 'lancer' });
  S.deconnecter(s, 'p2');
  assert.ok(!S.recevoir(s, 'p3', { type: 'remplacerParRobot', cible: 'p2' }).ok, "seul l'hôte");
  assert.ok(S.recevoir(s, 'p1', { type: 'remplacerParRobot', cible: 'p2' }).ok);
  assert.ok(!S.recevoir(s, 'p1', { type: 'remplacerParRobot', cible: 'p3' }).ok, 'un joueur connecté ne peut pas être remplacé');
  const j = S.vue(s, 'p1').joueurs.find((x) => x.id === 'p2');
  assert.ok(j.robot && j.remplace && j.connecte);
  S.recevoir(s, 'p2', { type: 'rejoindre' });
  assert.ok(!s.joueurs.find((x) => x.id === 'p2').robot);
});
test('Les mains des robots restent cachées', () => {
  const s = salleAvec(1);
  S.recevoir(s, 'p1', { type: 'ajouterRobot' });
  S.recevoir(s, 'p1', { type: 'lancer' });
  const texte = JSON.stringify(S.vue(s, 'p1'));
  for (const c of s.manche.mains[s.joueurs[1].id]) assert.ok(!texte.includes('"' + c + '"'));
});

console.log('\nPauses (compte à rebours, cartes laissées sur la table)');
function sallePauses() {
  const s = salleAvec(3);
  let t = 0; s.horloge = () => t;
  s.durees = { depart: 5000, finTour: 5000, mancheAuto: 0 };
  S.recevoir(s, 'p1', { type: 'lancer' });
  return { s, avancer: (ms) => (t += ms) };
}
test('Compte à rebours de 5 s avant chaque manche : on voit ses cartes et qui commence, mais personne ne joue', () => {
  const { s, avancer } = sallePauses();
  const v = S.vue(s, 'p2');
  assert.strictEqual(v.manche.pause.type, 'depart');
  assert.strictEqual(v.manche.pause.resteMs, 5000);
  assert.strictEqual(v.manche.main.length, 4);
  assert.ok(v.manche.joueurCourant, 'le premier joueur est connu');
  assert.deepStrictEqual(v.manche.actions, []);
  assert.strictEqual(v.chrono, null, 'le chrono ne tourne pas encore');
  const premier = s.manche.joueurCourant;
  const carte = K.actionsPossibles(s.manche, premier).find((a) => a.type === 'jouer');
  assert.ok(!S.recevoir(s, premier, { type: 'action', action: carte }).ok);
  avancer(4999); assert.ok(!S.tic(s));
  avancer(1); assert.ok(S.tic(s));
  assert.strictEqual(S.vue(s, 'p2').manche.pause, null);
  assert.strictEqual(S.vue(s, 'p2').chrono.resteMs, 5000, 'le chrono démarre après le compte à rebours');
});
function finDeTour() {
  const { s, avancer } = sallePauses();
  avancer(5000); S.tic(s);
  s.manche = K.nouvelleManche(['p1', 'p2', 'p3'], {
    p1: ['2P', '2C', '3C', '4C'], p2: ['9P', '2K', '3K', '4K'], p3: ['5P', '6P', '2T', '3T'],
  }, 'p1');
  return { s, avancer };
}
test('Fin de tour : les cartes restent 5 s sur la table avec celui qui reprend la main', () => {
  const { s, avancer } = finDeTour();
  for (const [j, c] of [['p1', '2P'], ['p2', '9P'], ['p3', '5P']]) assert.ok(S.recevoir(s, j, { type: 'action', action: { type: 'jouer', carte: c } }).ok);
  const v = S.vue(s, 'p1');
  assert.strictEqual(v.manche.pause.type, 'finTour');
  assert.deepStrictEqual(v.manche.table.map((p) => p.cartes[0]), ['2P', '9P', '5P']);
  assert.deepStrictEqual(v.manche.pause.annonce, { type: 'suivi', gagnant: 'p2', carte: '9P', meneur: 'p2' });
  assert.ok(!S.recevoir(s, 'p2', { type: 'action', action: { type: 'jouer', carte: '2K' } }).ok, 'on attend');
  avancer(4999); assert.ok(!S.tic(s));
  avancer(1); assert.ok(S.tic(s));
  assert.strictEqual(S.vue(s, 'p1').manche.table.length, 0);
  assert.ok(S.recevoir(s, 'p2', { type: 'action', action: { type: 'jouer', carte: '2K' } }).ok);
});
test('Fin de tour par ramassage : on montre la carte ramassée et qui relance', () => {
  const { s } = finDeTour();
  S.recevoir(s, 'p1', { type: 'action', action: { type: 'jouer', carte: '2C' } });
  S.recevoir(s, 'p2', { type: 'action', action: { type: 'ramasser' } });
  const v = S.vue(s, 'p3');
  assert.deepStrictEqual(v.manche.pause.annonce, { type: 'ramasse', joueur: 'p2', carte: '2C', meneur: 'p1' });
  assert.deepStrictEqual(v.manche.table.map((p) => p.cartes[0]), ['2C']);
});
test('La dernière séquence de la manche reste visible avant le bilan', () => {
  const { s, avancer } = sallePauses();
  avancer(5000); S.tic(s);
  s.manche = K.nouvelleManche(['p1', 'p2'], { p1: ['2P'], p2: ['3C', '4C'] }, 'p1');
  s.restants = ['p1', 'p2'];
  S.recevoir(s, 'p1', { type: 'action', action: { type: 'toutPoser' } });
  assert.strictEqual(s.etat, 'manche');
  assert.strictEqual(S.vue(s, 'p2').manche.pause.annonce.type, 'sortie');
  avancer(5000); S.tic(s);
  assert.strictEqual(s.etat, 'finPartie');
});
test('Partie complète avec les pauses, robots et chrono', () => {
  const s = salleAvec(1, 5);
  let t = 0; s.horloge = () => t;
  s.durees = { depart: 5000, finTour: 5000, mancheAuto: 0 };
  for (let i = 0; i < 5; i++) S.recevoir(s, 'p1', { type: 'ajouterRobot' });
  S.recevoir(s, 'p1', { type: 'lancer' });
  let n = 0;
  while (s.etat !== 'finPartie') {
    if (++n > 50000) throw new Error('bloqué');
    if (s.etat === 'finManche') { S.recevoir(s, 'p1', { type: 'mancheSuivante' }); continue; }
    t += 250; S.tic(s);
  }
});

console.log('\nJoueur absent et manche suivante automatique');
function salleLente() {
  const s = salleAvec(3);
  let t = 0; s.horloge = () => t;
  S.recevoir(s, 'p1', { type: 'reglages', delai: 15 });
  S.recevoir(s, 'p1', { type: 'lancer' });
  s.manche = K.nouvelleManche(['p1', 'p2', 'p3'], {
    p1: ['2P', '3P', '4C', '5C'], p2: ['6P', '7P', '6C', '7C'], p3: ['8P', '9P', '8C', '9C'],
  }, 'p2');
  s.echeance = t + 15000; s.chronoTotal = 15000;
  return { s, avancer: (ms) => (t += ms) };
}
test("Après 2 temps écoulés d'affilée, le joueur n'a plus que 5 s, jusqu'à ce qu'il rejoue", () => {
  const { s, avancer } = salleLente();
  avancer(15000); assert.ok(S.tic(s)); // 1er temps écoulé (p2 ouvre automatiquement)
  // p3 et p1 jouent, la main revient à p2 au tour suivant
  for (let k = 0; k < 10 && s.manche.joueurCourant !== 'p2'; k++) {
    const j = s.manche.joueurCourant;
    const a = S.vue(s, j).manche.actions.filter((x) => x.type !== 'katapss');
    if (a.length) S.recevoir(s, j, { type: 'action', action: a[0] }); else { avancer(5000); S.tic(s); }
  }
  assert.strictEqual(s.manche.joueurCourant, 'p2');
  assert.strictEqual(S.vue(s, 'p1').chrono.totalMs, 15000, 'un seul temps écoulé : toujours 15 s');
  avancer(15000); assert.ok(S.tic(s)); // 2e temps écoulé
  assert.strictEqual(s.expirations.p2, 2);
  assert.ok(S.vue(s, 'p1').joueurs.find((j) => j.id === 'p2').absent);
  s.manche.joueurCourant = 'p2'; s.manche.phase = s.manche.phase; // on lui redonne la main pour mesurer
  s.echeance = null; S.tic(s);
  assert.strictEqual(S.vue(s, 'p1').chrono.totalMs, 5000);
  S.recevoir(s, 'p2', { type: 'rejoindre' });
  assert.ok(!S.vue(s, 'p1').joueurs.find((j) => j.id === 'p2').absent, 'revenu');
});
test("Un joueur qui se déconnecte pendant son tour n'a plus que 5 s", () => {
  const { s, avancer } = salleLente();
  avancer(2000);
  S.deconnecter(s, 'p2');
  S.tic(s);
  assert.strictEqual(S.vue(s, 'p1').chrono.resteMs, 5000);
  avancer(5000); assert.ok(S.tic(s));
  assert.strictEqual(s.manche.table.length, 1, 'p2 a joué automatiquement');
});
test('Même sans chrono, un joueur déconnecté ne bloque pas la partie', () => {
  const s = salleAvec(3);
  let t = 0; s.horloge = () => t;
  S.recevoir(s, 'p1', { type: 'reglages', delai: 0 });
  S.recevoir(s, 'p1', { type: 'lancer' });
  const j = s.manche.joueurCourant;
  assert.strictEqual(S.vue(s, j).chrono, null);
  S.deconnecter(s, j);
  S.tic(s);
  assert.strictEqual(S.vue(s, 'p1').chrono.resteMs, 5000);
  t += 5000; assert.ok(S.tic(s));
});
test("Reconnexion : le joueur retrouve son temps normal", () => {
  const { s } = salleLente();
  S.deconnecter(s, 'p3');
  assert.ok(S.vue(s, 'p1').joueurs.find((j) => j.id === 'p3').absent);
  S.reconnecter(s, 'p3');
  assert.ok(!S.vue(s, 'p1').joueurs.find((j) => j.id === 'p3').absent);
});
test("La manche suivante se lance seule après 10 s, ou plus tôt par l'hôte", () => {
  const s = salleAvec(3);
  let t = 0; s.horloge = () => t;
  s.durees.mancheAuto = 10000;
  S.recevoir(s, 'p1', { type: 'lancer' });
  s.manche = K.nouvelleManche(['p1', 'p2', 'p3'], { p1: ['2P', '3P', '4P', '5P'], p2: ['2C', '3C', '4C', '5C'], p3: ['6P', '6C', '6K', '6T'] }, 'p3');
  S.recevoir(s, 'p1', { type: 'action', action: { type: 'katapss' } });
  S.recevoir(s, 'p2', { type: 'action', action: { type: 'katapss' } });
  assert.strictEqual(s.etat, 'finManche');
  assert.strictEqual(S.vue(s, 'p2').suite.resteMs, 10000);
  t += 9999; assert.ok(!S.tic(s));
  t += 1; assert.ok(S.tic(s));
  assert.strictEqual(s.etat, 'manche');
  assert.strictEqual(s.numeroManche, 2);
  assert.strictEqual(S.vue(s, 'p2').suite, null);
});

console.log('\nSalles publiques (joueurs inconnus)');
test('Une salle publique de 6 attend 6 joueurs puis démarre seule', () => {
  const s = salleAvec(1);
  S.rendrePublique(s, 6);
  for (let i = 2; i <= 5; i++) { S.recevoir(s, 'p' + i, { type: 'rejoindre', nom: 'Inconnu' + i }); assert.ok(!S.tic(s)); }
  assert.strictEqual(S.vue(s, 'p3').taille, 6);
  S.recevoir(s, 'p6', { type: 'rejoindre', nom: 'Inconnu6' });
  assert.ok(S.tic(s));
  assert.strictEqual(s.etat, 'manche');
  assert.strictEqual(s.manche.sieges.length, 6);
});
test('Une salle publique pleine refuse les suivants', () => {
  const s = salleAvec(3);
  S.rendrePublique(s, 3);
  assert.ok(!S.recevoir(s, 'p4', { type: 'rejoindre', nom: 'X' }).ok);
});
test("Dans une salle publique, l'hôte ne lance pas à la main et n'ajoute pas de robots", () => {
  const s = salleAvec(2);
  S.rendrePublique(s, 9);
  assert.ok(!S.recevoir(s, 'p1', { type: 'lancer' }).ok);
  assert.ok(!S.recevoir(s, 'p1', { type: 'ajouterRobot' }).ok);
});
test('Tailles de salle de 2 à 9 seulement', () => {
  const s = salleAvec(1);
  assert.throws(() => S.rendrePublique(s, 1));
  assert.throws(() => S.rendrePublique(s, 10));
});
test('Une partie entre amis ne démarre jamais seule', () => {
  const s = salleAvec(3);
  let t = 0; s.horloge = () => t;
  t += 60000;
  assert.ok(!S.tic(s));
  assert.strictEqual(s.etat, 'salon');
});

console.log('\nÉmojis rapides');
test('Une réaction est relayée à toute la table, une par seconde au plus', () => {
  const s = salleAvec(2);
  let t = 0; s.horloge = () => t;
  const r = S.recevoir(s, 'p2', { type: 'reaction', emoji: '😂' });
  assert.deepStrictEqual(r, { ok: true, evenement: { type: 'reaction', joueur: 'p2', emoji: '😂' } });
  assert.ok(!S.recevoir(s, 'p2', { type: 'reaction', emoji: '👍' }).ok, 'trop rapide');
  t += 1000; assert.ok(S.recevoir(s, 'p2', { type: 'reaction', emoji: '👍' }).ok);
  assert.ok(!S.recevoir(s, 'p1', { type: 'reaction', emoji: '<b>' }).ok);
  assert.ok(!S.recevoir(s, 'intrus', { type: 'reaction', emoji: '👍' }).ok);
});

console.log('\nNiveaux des robots');
test("Niveau des robots : facile, normal ou fort, avec le niveau du joueur, seulement en partie privée", () => {
  const s = salleAvec(1);
  for (const n of ['faciles', 'normaux', 'forts']) assert.ok(S.recevoir(s, 'p1', { type: 'reglages', robots: n, niveau: 7 }).ok);
  assert.strictEqual(s.robots, 'forts');
  assert.strictEqual(s.niveauJoueur, 7);
  assert.strictEqual(s.delai, 5); // le chrono ne change pas
  assert.strictEqual(S.recevoir(s, 'p1', { type: 'reglages', robots: 'forts', niveau: 0 }).ok, false);
  assert.strictEqual(S.recevoir(s, 'p1', { type: 'reglages', robots: 'forts', niveau: 'x' }).ok, false);
  const p = S.creerSalle('PUBL'); S.rendrePublique(p, 2); S.recevoir(p, 'a', { type: 'rejoindre', nom: 'A' });
  assert.strictEqual(S.recevoir(p, 'a', { type: 'reglages', robots: 'forts' }).ok, false);
});
test('La force des robots monte avec le niveau du joueur, sans que les niveaux se chevauchent', () => {
  const f = (robots, niveauJoueur) => S.forceRobots({ robots, niveauJoueur });
  assert.strictEqual(f('normaux', 1), 1); // comme avant : robot normal
  assert.strictEqual(f('gentils', 30), 0);
  for (const r of ['faciles', 'normaux', 'forts']) {
    assert.ok(f(r, 10) > f(r, 1), r);
    assert.ok(f(r, 20) > f(r, 10), r);
    assert.strictEqual(f(r, 50), f(r, 20), r); // plafond au niveau 20
  }
  assert.ok(f('faciles', 50) < f('normaux', 1));
  assert.ok(f('normaux', 50) < f('forts', 1));
});
test('Le robot fort ne voit pas les mains des autres : même décision quelles que soient leurs cartes', () => {
  for (let k = 0; k < 300; k++) {
    const rng = K.hasard(k);
    const paquet = K.melanger(K.nouveauPaquet(), rng);
    const sieges = ['a', 'b', 'c', 'd'];
    const mains = {}; sieges.forEach((j, i) => (mains[j] = paquet.slice(i * 4, i * 4 + 4)));
    const m = K.nouvelleManche(sieges, mains, 'a');
    // Quelques coups au hasard pour arriver au milieu d'une manche.
    for (let n = Math.floor(rng() * 8); n > 0 && m.phase !== 'terminee'; n--) {
      const acts = K.actionsPossibles(m, m.joueurCourant).filter((x) => x.type !== 'katapss');
      K.jouer(m, acts[Math.floor(rng() * acts.length)]);
    }
    if (m.phase === 'terminee') continue;
    const j = m.joueurCourant;
    const v = K.vuePublique(m, j);
    assert.ok(!('mains' in v));
    const avant = S.robotFort(v, K.actionsPossibles(m, j));
    // On échange les cartes cachées des autres avec celles qui ne sont pas distribuées : rien de public ne change.
    const connues = new Set(v.main.concat(v.sorties, ...Object.values(v.ramassees)));
    const cachees = K.nouveauPaquet().filter((c) => !connues.has(c));
    const melangees = K.melanger(cachees, rng);
    const m2 = JSON.parse(JSON.stringify(m));
    for (const autre of m2.enJeu) if (autre !== j) m2.mains[autre] = m2.mains[autre].map((c) => (cachees.includes(c) ? melangees[cachees.indexOf(c)] : c));
    const apres = S.robotFort(K.vuePublique(m2, j), K.actionsPossibles(m2, j));
    assert.deepStrictEqual(apres, avant);
  }
});
test('Le robot fort gagne nettement plus souvent que le robot normal (3 000 parties à 5)', () => {
  const vict = (cerveau) => {
    const rng = K.hasard(42);
    let v = 0;
    for (let k = 0; k < 3000; k++) {
      const r = K.jouerPartie(['x', 'b', 'c', 'd', 'e'], (m, j, a) => (j === 'x' ? cerveau : S.robotNormal)(K.vuePublique(m, j), a, rng), rng);
      if (r.vainqueur === 'x') v++;
    }
    return v / 3000;
  };
  const normal = vict(S.robotNormal), fort = vict(S.robotFort);
  assert.ok(normal < 0.23, 'normal ' + normal);
  assert.ok(fort > 0.26, 'fort ' + fort);
});
test('Robots faciles et forts : partie complète sans coup interdit', () => {
  for (const genre of ['faciles', 'forts']) for (let k = 0; k < 30; k++) {
    const s = salleAvec(1, 500 + k);
    let t = 1000; s.horloge = () => t;
    S.recevoir(s, 'p1', { type: 'reglages', robots: genre, niveau: 1 + k, delai: 0 });
    for (let i = 0; i < 4; i++) S.recevoir(s, 'p1', { type: 'ajouterRobot' });
    S.recevoir(s, 'p1', { type: 'lancer' });
    for (let i = 0; i < 20000 && s.etat !== 'finPartie'; i++) {
      if (s.etat === 'finManche') { S.recevoir(s, 'p1', { type: 'mancheSuivante' }); continue; }
      t += 2000;
      const v = S.vue(s, 'p1');
      if (v.manche && v.manche.joueurCourant === 'p1' && v.manche.actions.length) {
        const a = v.manche.actions.find((x) => x.type !== 'katapss') || v.manche.actions[0];
        S.recevoir(s, 'p1', { type: 'action', action: a });
      }
      S.tic(s);
    }
    assert.strictEqual(s.etat, 'finPartie', genre + ' ' + k);
  }
});

console.log('\nMélange');
test('Distribution équitable : chaque valeur sort aussi souvent (20 000 donnes)', () => {
  const compte = {};
  for (let k = 0; k < 20000; k++) {
    const s = salleAvec(4);
    S.recevoir(s, 'p1', { type: 'lancer' });
    for (const c of s.manche.mains.p1) compte[K.valeur(c)] = (compte[K.valeur(c)] || 0) + 1;
  }
  for (let v = 2; v <= 10; v++) assert.ok(Math.abs(compte[v] / 80000 - 1 / 9) < 0.01, `valeur ${v} : ${compte[v]}`);
});

// Duel : qui commence alterne d'une partie à l'autre.
test('Duel : la revanche est ouverte par l’autre joueur, à tour de rôle', () => {
  for (let g = 1; g <= 20; g++) {
    const s = finie(2, g);
    const ouvreurs = [s.dernierDuel.ouvreur];
    for (let k = 0; k < 5; k++) {
      S.recevoir(s, 'p1', { type: 'revanche' });
      S.recevoir(s, 'p2', { type: 'revanche' });
      assert.strictEqual(s.etat, 'manche');
      ouvreurs.push(s.manche.joueurCourant);
      jouerPartieParLesVues(s, K.hasard(g * 10 + k));
    }
    for (let k = 1; k < ouvreurs.length; k++) assert.notStrictEqual(ouvreurs[k], ouvreurs[k - 1]);
  }
});
test('Duel : alternance aussi après « Rejouer » et après une reprise de la salle', () => {
  const s = finie(2, 5);
  const avant = s.dernierDuel.ouvreur;
  assert.ok(S.recevoir(s, 'p1', { type: 'rejouer' }).ok);
  const r = S.importer(S.exporter(s), K.hasard(9));
  r.joueurs.forEach((j) => (j.connecte = true));
  assert.ok(S.recevoir(r, 'p1', { type: 'lancer' }).ok);
  assert.notStrictEqual(r.manche.joueurCourant, avant);
});
test('Duel contre un nouvel adversaire : de nouveau au hasard', () => {
  const vus = new Set();
  for (let g = 1; g <= 30; g++) {
    const s = salleAvec(3, g);
    s.dernierDuel = { paire: 'p1|p2', ouvreur: 'p1' };
    S.recevoir(s, 'p2', { type: 'quitter' });
    s.joueurs = s.joueurs.filter((j) => j.id !== 'p2');
    S.recevoir(s, 'p1', { type: 'lancer' });
    vus.add(s.manche.joueurCourant);
  }
  assert.deepStrictEqual([...vus].sort(), ['p1', 'p3']);
});
test('Plus de 2 joueurs : l’ouvreur reste tiré au hasard', () => {
  const vus = new Set();
  for (let g = 1; g <= 40; g++) {
    const s = salleAvec(3, g);
    s.dernierDuel = { paire: 'p1|p2', ouvreur: 'p1' };
    S.recevoir(s, 'p1', { type: 'lancer' });
    vus.add(s.manche.joueurCourant);
  }
  assert.strictEqual(vus.size, 3);
});

test('Salon : chacun se dit prêt ou pas, sans bloquer le lancement par l’hôte', () => {
  const s = salleAvec(3);
  S.recevoir(s, 'p1', { type: 'ajouterRobot' });
  const v = (id) => S.vue(s, id).joueurs;
  assert.deepStrictEqual(v('p1').map((j) => j.pret), [false, false, false, true]); // un robot est toujours prêt
  assert.ok(S.recevoir(s, 'p2', { type: 'pret', pret: true }).ok);
  assert.strictEqual(v('p3').find((j) => j.id === 'p2').pret, true);
  assert.ok(S.recevoir(s, 'p2', { type: 'pret', pret: false }).ok);
  assert.strictEqual(v('p3').find((j) => j.id === 'p2').pret, false);
  assert.ok(!S.recevoir(s, 'inconnu', { type: 'pret', pret: true }).ok);
  assert.ok(S.recevoir(s, 'p3', { type: 'pret', pret: true }).ok);
  assert.ok(S.recevoir(s, 'p1', { type: 'lancer' }).ok); // p2 n'est pas prêt : l'hôte lance quand même
  assert.ok(!S.recevoir(s, 'p3', { type: 'pret', pret: false }).ok); // plus dans le salon
});
test('Salon : le chat marche avant le lancement', () => {
  const s = salleAvec(2);
  const r = S.recevoir(s, 'p2', { type: 'reaction', emoji: 'Salut tout le monde !' });
  assert.ok(r.ok);
  assert.deepStrictEqual(r.evenement, { type: 'reaction', joueur: 'p2', emoji: 'Salut tout le monde !' });
});
test('Retour au salon : personne n’est plus prêt', () => {
  const s = salleAvec(2, 5);
  S.recevoir(s, 'p2', { type: 'pret', pret: true });
  S.recevoir(s, 'p1', { type: 'lancer' });
  s.etat = 'finPartie';
  assert.ok(S.recevoir(s, 'p1', { type: 'rejouer' }).ok);
  assert.ok(S.vue(s, 'p1').joueurs.every((j) => !j.pret));
});

// Match du jour : la même donne pour tous (competition-amis.md §3.1).
function salleDonne(graine, rngRobots) {
  const s = S.creerSalle('JOUR', K.hasard(rngRobots));
  s.durees = { depart: 0, finTour: 0, mancheAuto: 0 };
  const ordre = ['moi'].concat([1, 2, 3, 4, 5, 6, 7, 8].map((n) => 'robot-' + n));
  s.donne = { graine, ordre };
  S.recevoir(s, 'moi', { type: 'rejoindre', nom: 'Moi' });
  for (let n = 1; n <= 8; n++) s.joueurs.push({ id: 'robot-' + n, nom: 'Robot ' + n, connecte: true, robot: true, voix: false, muet: true });
  return s;
}
test('Match du jour : même graine = même main, même ordre, même ouvreur à la 1re manche', () => {
  const a = salleDonne(123456, 1), b = salleDonne(123456, 99);
  S.recevoir(a, 'moi', { type: 'lancer' }); S.recevoir(b, 'moi', { type: 'lancer' });
  assert.deepStrictEqual(a.manche.mains.moi, b.manche.mains.moi);
  assert.deepStrictEqual(a.manche.mains, b.manche.mains);
  assert.deepStrictEqual(a.manche.sieges, b.manche.sieges);
  assert.strictEqual(a.manche.joueurCourant, b.manche.joueurCourant);
  const c = salleDonne(654321, 1); S.recevoir(c, 'moi', { type: 'lancer' });
  assert.notDeepStrictEqual(c.manche.mains.moi, a.manche.mains.moi, 'une autre graine donne une autre main');
});
test('Match du jour : à une manche donnée, ma main ne dépend pas des robots déjà éliminés', () => {
  for (let manche = 2; manche <= 8; manche++) {
    const mains = [];
    for (const elimines of [['robot-1', 'robot-2'], ['robot-7', 'robot-3'], ['robot-8', 'robot-5']]) {
      const s = salleDonne(777, 3);
      const restants = s.donne.ordre.filter((id) => !elimines.includes(id)).slice(0, 10 - manche);
      s.restants = restants; s.numeroManche = manche - 1;
      const d = S.placerDonne(s);
      assert.deepStrictEqual(d.sieges.slice().sort(), restants.slice().sort());
      assert.ok(restants.includes(d.premier));
      mains.push(d.mains.moi);
    }
    assert.deepStrictEqual(mains[0], mains[1]); assert.deepStrictEqual(mains[0], mains[2]);
  }
});
test('Match du jour : une partie entière se joue jusqu\'au bout', () => {
  const s = salleDonne(42, 5);
  s.robots = 'normaux';
  let t = 0;
  s.horloge = () => t;
  S.recevoir(s, 'moi', { type: 'lancer' });
  for (let i = 0; i < 20000 && s.etat !== 'finPartie'; i++) {
    t += 10000;
    if (s.etat === 'finManche') S.recevoir(s, 'moi', { type: 'mancheSuivante' });
    if (s.etat === 'manche' && !s.pause && s.manche.joueurCourant === 'moi') {
      const v = S.vue(s, 'moi');
      if (v.manche.actions.length) S.recevoir(s, 'moi', { type: 'action', action: v.manche.actions[0] });
    }
    S.tic(s);
  }
  assert.strictEqual(s.etat, 'finPartie');
  assert.strictEqual(s.elimines.length, 8);
});

console.log('\nNiveau de chaque robot');
test('Chaque robot ajouté peut avoir son niveau ; sans niveau, il suit la table', () => {
  const s = salleAvec(1);
  assert.ok(S.recevoir(s, 'p1', { type: 'reglages', robots: 'normaux', niveau: 1 }).ok);
  assert.ok(S.recevoir(s, 'p1', { type: 'ajouterRobot', niveau: 'faciles' }).ok);
  assert.ok(S.recevoir(s, 'p1', { type: 'ajouterRobot', niveau: 'forts' }).ok);
  assert.ok(S.recevoir(s, 'p1', { type: 'ajouterRobot' }).ok);
  assert.strictEqual(S.recevoir(s, 'p1', { type: 'ajouterRobot', niveau: 'gentils' }).ok, false);
  const [, r1, r2, r3] = s.joueurs;
  assert.deepStrictEqual(S.vue(s, 'p1').joueurs.map((j) => j.niveau), [null, 'faciles', 'forts', 'normaux']);
  assert.strictEqual(S.forceRobots(s, r1.id), 0);
  assert.strictEqual(S.forceRobots(s, r2.id), 1.6);
  assert.strictEqual(S.forceRobots(s, r3.id), 1);
  // Robots gentils (partie guidée) : tous gentils, quel que soit leur niveau.
  s.robots = 'gentils';
  assert.strictEqual(S.forceRobots(s, r2.id), 0);
});
test("Dans le salon, seul l'hôte change le niveau d'un robot", () => {
  const s = salleAvec(2);
  assert.ok(S.recevoir(s, 'p1', { type: 'ajouterRobot' }).ok);
  const r = s.joueurs[2];
  assert.strictEqual(S.recevoir(s, 'p2', { type: 'niveauRobot', cible: r.id, niveau: 'forts' }).ok, false);
  assert.strictEqual(S.recevoir(s, 'p1', { type: 'niveauRobot', cible: 'p2', niveau: 'forts' }).ok, false);
  assert.strictEqual(S.recevoir(s, 'p1', { type: 'niveauRobot', cible: r.id, niveau: 'super' }).ok, false);
  assert.ok(S.recevoir(s, 'p1', { type: 'niveauRobot', cible: r.id, niveau: 'forts' }).ok);
  assert.strictEqual(S.vue(s, 'p2').joueurs[2].niveau, 'forts');
  assert.ok(S.recevoir(s, 'p1', { type: 'lancer' }).ok);
  assert.strictEqual(S.recevoir(s, 'p1', { type: 'niveauRobot', cible: r.id, niveau: 'faciles' }).ok, false); // plus après le lancement
  // Gardé dans la sauvegarde de l'hôte.
  assert.strictEqual(S.importer(S.exporter(s)).joueurs[2].niveau, 'forts');
});
test("Salle publique : l'hôte ne retire personne", () => {
  const s = S.creerSalle('PUBL');
  S.rendrePublique(s, 3);
  S.recevoir(s, 'p1', { type: 'rejoindre', nom: 'A' });
  S.recevoir(s, 'p2', { type: 'rejoindre', nom: 'B' });
  assert.ok(!S.recevoir(s, 'p1', { type: 'retirer', cible: 'p2' }).ok);
  assert.strictEqual(s.joueurs.length, 2);
});
test('Un robot qui remplace un joueur parti joue au niveau de la table', () => {
  const s = salleAvec(3);
  assert.ok(S.recevoir(s, 'p1', { type: 'reglages', robots: 'faciles', niveau: 1 }).ok);
  assert.ok(S.recevoir(s, 'p1', { type: 'lancer' }).ok);
  S.deconnecter(s, 'p2');
  assert.ok(S.recevoir(s, 'p1', { type: 'remplacerParRobot', cible: 'p2' }).ok);
  assert.strictEqual(S.forceRobots(s, 'p2'), 0);
  assert.strictEqual(S.vue(s, 'p1').joueurs[1].niveau, null);
});
test('Une partie avec des robots de trois niveaux va au bout', () => {
  const s = salleAvec(1, 11);
  for (const n of ['faciles', 'normaux', 'forts', 'forts']) S.recevoir(s, 'p1', { type: 'ajouterRobot', niveau: n });
  assert.ok(S.recevoir(s, 'p1', { type: 'lancer' }).ok);
  s.joueurs[0].robot = true; s.joueurs[0].remplace = true; // l'hôte laisse jouer un robot à sa place
  for (let k = 0; k < 20000 && s.etat !== 'finPartie'; k++) { s.robotPret = 1; if (s.etat === 'finManche') S.recevoir(s, 'p1', { type: 'mancheSuivante' }); S.tic(s); }
  assert.strictEqual(s.etat, 'finPartie');
});

console.log('\nRobots entre eux');
// Un humain (p1) et des robots ; l'humain joue son coup automatique, le temps avance de pas en pas.
function salleRobots(graine, nbRobots) {
  const s = S.creerSalle('ROBO', K.hasard(graine));
  let t = 1000; s.horloge = () => t; s.avancer = (ms) => (t += ms);
  S.recevoir(s, 'p1', { type: 'rejoindre', nom: 'Moi' });
  for (let i = 0; i < nbRobots; i++) S.recevoir(s, 'p1', { type: 'ajouterRobot' });
  assert.ok(S.recevoir(s, 'p1', { type: 'lancer' }).ok);
  return s;
}
function pas(s, ms) {
  s.avancer(ms);
  const m = s.manche;
  if (s.etat === 'manche' && !s.pause && m.joueurCourant === 'p1') {
    const a = S.coupAutomatique(m, 'p1');
    if (a) S.recevoir(s, 'p1', { type: 'action', action: { type: a.type, carte: a.carte } });
  }
  S.tic(s);
}
test('Tant que je joue la manche, rythme normal ; dès que je n\'y suis plus, tout va plus vite', () => {
  const s = salleRobots(5, 4);
  assert.strictEqual(S.entreRobots(s), false);
  assert.strictEqual(S.vue(s, 'p1').entreRobots, false);
  assert.ok(!S.recevoir(s, 'p1', { type: 'passerFin' }).ok, 'pas tant que je joue');
  let k = 0;
  while (s.etat === 'manche' && s.manche.enJeu.includes('p1') && k++ < 20000) pas(s, 100);
  assert.ok(k < 20000);
  if (s.etat === 'manche') {
    assert.strictEqual(S.entreRobots(s), true);
    assert.strictEqual(S.vue(s, 'p1').entreRobots, true);
    while (s.pause) pas(s, 100);
    assert.ok(s.robotPret - s.horloge() <= S.RAPIDE.pauseRobot, 'les robots jouent vite');
  }
});
test('Un robot qui remplace un joueur parti ne compte pas comme un robot', () => {
  const s2 = S.creerSalle('ROB2', K.hasard(6));
  S.recevoir(s2, 'p1', { type: 'rejoindre', nom: 'Moi' });
  S.recevoir(s2, 'p2', { type: 'rejoindre', nom: 'Ami' });
  S.recevoir(s2, 'p1', { type: 'ajouterRobot' });
  S.recevoir(s2, 'p1', { type: 'lancer' });
  S.deconnecter(s2, 'p2');
  assert.ok(S.recevoir(s2, 'p1', { type: 'remplacerParRobot', cible: 'p2' }).ok);
  s2.manche.enJeu = s2.manche.enJeu.filter((j) => j !== 'p1'); // p1 ne joue plus la manche
  assert.strictEqual(S.entreRobots(s2), false);
  assert.ok(!S.recevoir(s2, 'p1', { type: 'passerFin' }).ok);
});
test('« Passer à la fin » donne le même classement qu\'à vitesse normale', () => {
  for (const graine of [1, 2, 3, 4, 7]) {
    const a = salleRobots(graine, 6), b = salleRobots(graine, 6);
    let k = 0;
    // a : on regarde jusqu'au bout, au rythme accéléré
    while (a.etat !== 'finPartie' && k++ < 200000) pas(a, 100);
    // b : dès qu'il ne reste que des robots, on passe
    k = 0;
    while (b.etat !== 'finPartie' && k++ < 200000) {
      if (S.entreRobots(b)) assert.ok(S.recevoir(b, 'p1', { type: 'passerFin' }).ok);
      else pas(b, 100);
    }
    assert.strictEqual(a.etat, 'finPartie');
    assert.strictEqual(b.etat, 'finPartie');
    assert.deepStrictEqual(b.elimines, a.elimines, 'graine ' + graine);
    assert.strictEqual(b.vainqueur, a.vainqueur);
    assert.ok(!S.recevoir(b, 'p1', { type: 'passerFin' }).ok, 'plus rien à passer');
  }
});
test('Entre robots, pauses plus courtes ; juste après mon élimination, rythme normal', () => {
  const s = salleRobots(9, 4);
  let vuFinTourRapide = false, vuSuiteRapide = false, vuSuiteNormale = false;
  for (let k = 0; k < 200000 && s.etat !== 'finPartie'; k++) {
    const avant = s.etat;
    pas(s, 100);
    if (s.pause && s.pause.type === 'finTour' && S.entreRobots(s)) { assert.ok(s.pause.total <= S.RAPIDE.finTour); vuFinTourRapide = true; }
    if (avant === 'manche' && s.etat === 'finManche') {
      const total = S.vue(s, 'p1').suite.totalMs;
      if (s.elimines[s.elimines.length - 1] === 'p1') { assert.strictEqual(total, S.DUREES.mancheAuto); vuSuiteNormale = true; }
      else if (!s.restants.includes('p1')) { assert.strictEqual(total, S.RAPIDE.mancheAuto); vuSuiteRapide = true; }
    }
  }
  assert.ok(vuFinTourRapide);
  assert.ok(vuSuiteNormale || vuSuiteRapide || s.vainqueur === 'p1');
});

test('Pause contre les robots : rien n\'avance, puis tout reprend décalé', () => {
  const SP = require('./kopo-salle.js');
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
test('Entre les manches, personne ne change de place (créateur, 16/11)', () => {
  const vraie = K.nouvelleManche;
  for (let g = 1; g <= 30; g++) {
    const tables = [];
    K.nouvelleManche = (sieges, ...r) => { tables.push(sieges.slice()); return vraie(sieges, ...r); };
    try {
      const s = salleAvec(6, g);
      S.recevoir(s, 'p1', { type: 'lancer' });
      jouerPartieParLesVues(s, K.hasard(g));
    } finally { K.nouvelleManche = vraie; }
    assert.ok(tables.length >= 5);
    // À chaque manche : les mêmes joueurs dans le même ordre, moins les éliminés.
    for (let k = 1; k < tables.length; k++) assert.deepStrictEqual(tables[k], tables[k - 1].filter((id) => tables[k].includes(id)));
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
  S.appliquerRythme(s, { finTour: 3, depart: 3, mancheAuto: 6, revanche: 99, pauseRobot: 0.8, absent: 4, rapide: 0 });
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


test('Toucher la table contre les robots : le pli ou le compte à rebours passe tout de suite, seul contre les robots', () => {
  const SP = require('./kopo-salle.js');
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
  // Pendant la partie : chaque pause se passe d'un toucher, sans attendre.
  let passees = 0;
  for (let i = 0; i < 4000 && s.etat === 'manche'; i++) {
    if (s.pause && s.pause.jusqua > t) { assert.ok(SP.recevoir(s, 'p1', { type: 'passerPause' }).ok); passees++; continue; }
    const v = SP.vue(s, 'p1');
    if (v.manche && v.manche.actions && v.manche.actions.length) { SP.recevoir(s, 'p1', { type: 'action', action: v.manche.actions[0] }); continue; }
    t += 50; SP.tic(s);
  }
  assert.ok(passees > 0, 'au moins une pause passée');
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

console.log(`\n${ok} tests réussis, ${ko} en échec.`);
process.exit(ko ? 1 : 0);
