// Le Fleuve, Kopo et Inter (8) : la finale d'une étape doit pouvoir se gagner.
// La donne d'une étape est fixe (graine) : à chaque manche, le joueur reçoit toujours les mêmes 4 cartes, et son
// adversaire de la finale aussi, quel que soit le robot qui a survécu. Une donne peut donc rendre la finale perdue
// d'avance : quoi que joue le joueur, un adversaire qui joue bien sort le premier. Ici, on résout la finale coup par
// coup (deux mains connues, aucune pioche : le calcul est exact) et on dit si le joueur peut la gagner à coup sûr.
'use strict';
const K = require('../../moteur/kopo-moteur.js');
const SK = require('../../src/kopo-salle.js');
const I = require('../../moteur/inter8-moteur.js');
const RI = require('../../moteur/inter8-robots.js');
const SI = require('../../src/inter8-salle.js');

const MOI = 'moi', ADV = 'adv';
const cle = (m) => [m.mains[MOI].slice().sort().join(','), m.mains[ADV].slice().sort().join(','), m.phase, m.joueurCourant,
  m.couleurTour || '', m.couleurInterdite || '', m.table.map((p) => p.joueur + ':' + p.cartes.join('+') + (p.compte ? '' : '!')).join('|')].join('/');
const copie = (m) => ({ ...m, sieges: m.sieges.slice(), enJeu: m.enJeu.slice(), katapss: m.katapss.slice(), attente: m.attente.slice(),
  qualifies: m.qualifies.slice(), journal: [], vu: { sorties: [], ramassees: {} }, mains: { [MOI]: m.mains[MOI].slice(), [ADV]: m.mains[ADV].slice() },
  table: m.table.map((p) => ({ ...p, cartes: p.cartes.slice() })) });

// Le joueur gagne-t-il la finale à coup sûr ? mains : { moi, adv } (4 cartes chacun) ; ouvreur : 'moi' ou 'adv'.
// Katapss (4 cartes d'une couleur) : celui qui l'a sort tout de suite ; si les deux l'ont, le joueur peut l'annoncer
// avant le robot (qui attend son tour de réflexion) : on le compte gagné.
function finaleGagnable(mains, ouvreur) {
  const m0 = K.nouvelleManche([MOI, ADV], { [MOI]: mains.moi, [ADV]: mains.adv }, ouvreur === 'moi' ? MOI : ADV);
  if (m0.katapss.includes(MOI)) return true;
  if (m0.katapss.includes(ADV)) return false;
  const memo = new Map();
  const gagne = (m) => {
    if (m.phase === 'terminee') return m.elimine !== MOI;
    const k = cle(m);
    if (memo.has(k)) return memo.get(k);
    memo.set(k, false); // garde-fou (une manche finit toujours : les cartes ne font que sortir ou changer de main)
    const j = m.joueurCourant;
    const actions = K.actionsPossibles(m, j).filter((a) => a.type !== 'katapss');
    let r = j === MOI ? actions.some((a) => gagne(K.jouer(copie(m), a))) : actions.every((a) => gagne(K.jouer(copie(m), a)));
    if (!actions.length) r = false;
    memo.set(k, r);
    return r;
  };
  return gagne(m0);
}

// La finale d'une étape de Kopo (s'il y en a une : 3 joueurs ou plus, la finale est la manche joueurs - 1).
// Renvoie { mains, ouvreurs } : les deux mains et qui peut ouvrir selon le robot qui a survécu.
function finaleDe(etape) {
  const J = Math.min(SK.MAX, Math.max(2, etape.joueurs));
  const ordre = ['moi'].concat([...Array(J - 1)].map((_, i) => 'robot-' + (i + 1)));
  const ouvreurs = new Set();
  let mains = null;
  for (const r of ordre.slice(1)) {
    const s = { donne: { graine: etape.graine >>> 0, ordre, dernier: (etape.pieges || []).includes('dernier') ? 'moi' : undefined }, restants: ['moi', r], numeroManche: J - 2 };
    const d = SK.placerDonne(s);
    mains = { moi: d.mains.moi, adv: d.mains[r] };
    ouvreurs.add(d.premier === 'moi' ? 'moi' : 'adv');
  }
  return { mains, ouvreurs: [...ouvreurs] };
}

// Inter (8) : la donne est fixe aussi, pioche comprise (mêmes 4 cartes, mêmes cartes piochées dans le même ordre,
// même remélange). Contre des robots forts, le duel final se rejoue donc presque à l'identique : sur certaines
// donnes, une seule façon de jouer le gagne, ou aucune, et le joueur perd la finale à chaque essai (vu au Niger,
// étape 25). La pioche rend le calcul exact trop long : on fait jouer le duel par des joueurs de styles différents
// (robots faciles, normaux, forts, et coups au hasard) contre un robot fort (le pire cas), et la donne convient si
// assez de ces parties sont gagnées, quel que soit celui qui ouvre. Annonces : toujours faites (pas d'amende).
const STYLES_DUEL = [...['faciles', 'normaux', 'forts'].flatMap((n) => [1, 10, 20].map((f) => ({ n, f }))), { hasard: true }];
const PARTIES_PAR_STYLE = 6;
const DUEL_MIN = 0.2; // part des duels gagnés qu'il faut au moins (environ une donne sur deux convient)
const ADV_DUEL = { n: 'forts', f: 20 };

// Les duels possibles d'une étape de l'Inter (8) : un par ouvreur (le joueur ou le robot), selon le robot qui a survécu.
function duelsInter8(etape) {
  const J = Math.min(SI.MAX, Math.max(2, etape.joueurs));
  const ordre = [MOI].concat([...Array(J - 1)].map((_, i) => 'robot-' + (i + 1)));
  const p = etape.pieges || [];
  const mode = p.includes('delire') ? 'delire' : 'simple';
  const vus = new Map();
  for (const r of ordre.slice(1)) {
    const s = { donne: { graine: etape.graine >>> 0, ordre, dernier: p.includes('dernier') ? MOI : undefined }, restants: [MOI, r], numeroManche: J - 2, nulles: 0, paquets: I.nombrePaquets(mode) };
    const d = SI.placerDonne(s);
    const ouvreur = d.premier === MOI ? 'moi' : 'adv';
    if (!vus.has(ouvreur)) vus.set(ouvreur, { ...d, ouvreur, mode, jRetour: p.includes('jretour') });
  }
  return [...vus.values()];
}

// Un duel joué jusqu'au bout. Renvoie true (le joueur sort le premier), false (perdu) ou null (manche nulle).
function jouerDuelInter8(d, style, rng) {
  const m = I.nouvelleManche(d.sieges, d.mains, d.pioche, d.premier, { mode: d.mode, jRetour: d.jRetour, graine: d.graine });
  for (let k = 0; k < 3000 && m.phase === 'jeu'; k++) {
    for (const j of m.enJeu.slice()) if (m.phase === 'jeu' && I.actionsPossibles(m, j).some((a) => a.type === 'annoncer')) I.jouer(m, { type: 'annoncer', joueur: j });
    if (m.phase !== 'jeu') break;
    const j = m.joueurCourant;
    const actions = I.actionsPossibles(m, j).filter((a) => a.type !== 'annoncer' && a.type !== 'contester');
    if (!actions.length) break;
    let a;
    if (j === MOI && style.hasard) a = actions[Math.floor(rng() * actions.length)];
    else {
      const qui = j === MOI ? style : ADV_DUEL;
      a = RI.choixRobot(m, j, qui.n, qui.f, rng);
      if (!a || a.type === 'annoncer' || a.type === 'contester') a = actions.find((x) => x.type !== 'jouer') || actions[0];
    }
    I.jouer(m, a);
  }
  return m.phase === 'terminee' ? m.elimine !== MOI : null;
}

// Part des duels gagnés par les différents styles, pour le pire ouvreur (de 0 à 1). Toujours le même résultat
// pour une même étape (le hasard vient de la graine).
function duelInter8(etape) {
  let pire = 1;
  for (const d of duelsInter8(etape)) {
    const rng = I.hasard(((etape.graine >>> 0) ^ 0x5ad1e7) >>> 0 || 1);
    let gagnes = 0, joues = 0;
    for (const st of STYLES_DUEL) for (let i = 0; i < PARTIES_PAR_STYLE; i++) {
      const r = jouerDuelInter8(d, st, rng);
      if (r === null) continue;
      joues++;
      if (r) gagnes++;
    }
    pire = Math.min(pire, joues ? gagnes / joues : 0);
  }
  return pire;
}

// L'étape laisse-t-elle la finale gagnable, quel que soit le robot qui l'atteint ?
function finaleOk(etape) {
  if (etape.jeu === 'inter8') return duelInter8(etape) >= DUEL_MIN;
  if (etape.jeu !== 'kopo') return true;
  const f = finaleDe(etape);
  return f.ouvreurs.every((o) => finaleGagnable(f.mains, o));
}

module.exports = { finaleGagnable, finaleDe, finaleOk, duelInter8, DUEL_MIN };
