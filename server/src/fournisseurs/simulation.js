// Agrégateur simulé (07/12) : pour essayer tout le circuit (tests, serveur local) sans argent. Refusé en production.
// Le paiement est accepté au bout de 2 secondes ; un numéro qui finit par 0000 est refusé (« Solde insuffisant »).
// Le message de l'agrégateur : POST /api/paiements/retour/simulation { id }.
'use strict';

function creer(env = process.env) {
  const delai = Number(env.PAIEMENT_SIMULATION_DELAI_MS || 2000);
  return {
    nom: 'simulation',
    async commencer(p) {
      return { ref: 'sim-' + p.id, message: 'Simulation : le paiement sera accepté dans quelques secondes.' };
    },
    async verifier(p) {
      if (String(p.telephone || '').endsWith('0000')) return { statut: 'echoue', raison: 'Solde insuffisant.' };
      if (Date.now() - new Date(p.cree_le) < delai) return { statut: 'attente' };
      return { statut: 'paye', francs: p.francs, devise: 'CDF', ref: 'sim-' + p.id, recu: 'SIM' + p.id.slice(2, 8).toUpperCase() };
    },
    async notification(req) {
      const b = req.body || {};
      return b.id ? { id: String(b.id) } : null;
    },
  };
}

module.exports = { creer };
