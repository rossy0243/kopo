-- Kopo : schéma de la base (Postgres / Supabase). Idempotent : peut être relancé.

CREATE TABLE IF NOT EXISTS comptes (
  id            text PRIMARY KEY,                 -- identifiant interne, tiré au hasard
  auth_id       text UNIQUE,                      -- identifiant Supabase Auth (Google / téléphone), NULL pour un invité
  pseudo        text NOT NULL,
  numero        char(4) NOT NULL,                 -- Rossy#4821
  avatar        text NOT NULL DEFAULT 'a1',
  solde         integer NOT NULL DEFAULT 0 CHECK (solde >= 0),
  statut        text NOT NULL DEFAULT 'actif' CHECK (statut IN ('actif', 'suspendu', 'banni', 'supprime')),
  suspendu_jusqu timestamptz,
  micro_coupe   boolean NOT NULL DEFAULT false,   -- sanction : micro désactivé
  pays          text,
  serie_bonus   integer NOT NULL DEFAULT 0,
  dernier_bonus date,
  cree_le       timestamptz NOT NULL DEFAULT now(),
  vu_le         timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS comptes_pseudo ON comptes (lower(pseudo));

-- Changements de pseudo : le pseudo choisi à la création, puis 2 changements au plus sur 12 mois glissants.
CREATE TABLE IF NOT EXISTS changements_pseudo (
  id         bigserial PRIMARY KEY,
  compte_id  text NOT NULL REFERENCES comptes(id),
  ancien     text NOT NULL,
  nouveau    text NOT NULL,
  cree_le    timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS changements_pseudo_compte ON changements_pseudo (compte_id, cree_le);

-- Registre des pièces : chaque mouvement est une ligne, jamais modifiée ni effacée.
-- comptes.solde est la somme de ce registre (mise à jour dans la même transaction).
CREATE TABLE IF NOT EXISTS registre_pieces (
  id         bigserial PRIMARY KEY,
  compte_id  text NOT NULL REFERENCES comptes(id),
  montant    integer NOT NULL,                    -- positif = gain, négatif = dépense
  motif      text NOT NULL,                       -- bienvenue, bonus_jour, manche, katapss, victoire, deuxieme, mise, pot, remise_a_flot, admin, cadeau…
  ref        text,                                -- partie, achat, ou action admin concernée
  par_admin  boolean NOT NULL DEFAULT false,
  cree_le    timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS registre_compte ON registre_pieces (compte_id, cree_le);
CREATE INDEX IF NOT EXISTS registre_date ON registre_pieces (cree_le);

-- Un jour où le joueur a ouvert le jeu (joueurs actifs et rétention).
CREATE TABLE IF NOT EXISTS presences (
  compte_id text NOT NULL REFERENCES comptes(id),
  jour      date NOT NULL,
  PRIMARY KEY (compte_id, jour)
);
CREATE INDEX IF NOT EXISTS presences_jour ON presences (jour);

CREATE TABLE IF NOT EXISTS parties (
  id          text PRIMARY KEY,
  code        text NOT NULL,
  publique    boolean NOT NULL DEFAULT false,
  nb_joueurs  integer NOT NULL,
  avec_robots boolean NOT NULL DEFAULT false,
  vainqueur   text,
  debut       timestamptz NOT NULL DEFAULT now(),
  fin         timestamptz
);
CREATE INDEX IF NOT EXISTS parties_debut ON parties (debut);

CREATE TABLE IF NOT EXISTS participations (
  partie_id text NOT NULL REFERENCES parties(id),
  compte_id text NOT NULL REFERENCES comptes(id),
  place     integer,                              -- 1 = vainqueur
  abandon   boolean NOT NULL DEFAULT false,
  PRIMARY KEY (partie_id, compte_id)
);
CREATE INDEX IF NOT EXISTS participations_compte ON participations (compte_id);

CREATE TABLE IF NOT EXISTS signalements (
  id         bigserial PRIMARY KEY,
  auteur_id  text NOT NULL REFERENCES comptes(id),
  cible_id   text NOT NULL REFERENCES comptes(id),
  motif      text NOT NULL CHECK (motif IN ('pseudo', 'insultes', 'triche', 'abandon', 'autre')),
  details    text,
  partie_id  text,
  statut     text NOT NULL DEFAULT 'ouvert' CHECK (statut IN ('ouvert', 'traite', 'rejete')),
  decision   text,
  cree_le    timestamptz NOT NULL DEFAULT now(),
  traite_le  timestamptz
);
CREATE INDEX IF NOT EXISTS signalements_statut ON signalements (statut, cree_le);

CREATE TABLE IF NOT EXISTS blocages (
  compte_id text NOT NULL REFERENCES comptes(id),
  bloque_id text NOT NULL REFERENCES comptes(id),
  cree_le   timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (compte_id, bloque_id)
);

CREATE TABLE IF NOT EXISTS amis (
  compte_id text NOT NULL REFERENCES comptes(id),
  ami_id    text NOT NULL REFERENCES comptes(id),
  cree_le   timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (compte_id, ami_id)
);

CREATE TABLE IF NOT EXISTS sanctions (
  id        bigserial PRIMARY KEY,
  compte_id text NOT NULL REFERENCES comptes(id),
  type      text NOT NULL CHECK (type IN ('avertissement', 'micro', 'suspension', 'bannissement', 'levee')),
  motif     text NOT NULL,
  jusqu     timestamptz,
  cree_le   timestamptz NOT NULL DEFAULT now()
);

-- Réglages du jeu modifiables depuis le tableau de bord, sans mise à jour.
CREATE TABLE IF NOT EXISTS reglages_jeu (
  cle    text PRIMARY KEY,
  valeur jsonb NOT NULL
);

-- Toutes les actions de l'admin.
CREATE TABLE IF NOT EXISTS journal_admin (
  id      bigserial PRIMARY KEY,
  action  text NOT NULL,
  cible   text,
  details jsonb,
  cree_le timestamptz NOT NULL DEFAULT now()
);

-- ===== Ligue classée et saisons (retention.md §3.4) =====
ALTER TABLE parties ADD COLUMN IF NOT EXISTS classee boolean NOT NULL DEFAULT false;
ALTER TABLE parties ADD COLUMN IF NOT EXISTS jeu text NOT NULL DEFAULT 'kopo'; -- 'kopo' ou 'inter8'
ALTER TABLE parties ADD COLUMN IF NOT EXISTS attente_s integer; -- salle publique : secondes d'attente avant le départ (tableau de bord)
-- Tableau de bord (22/11) : d'où vient le joueur ce jour-là (web, android, ios) et la version de l'appli.
ALTER TABLE presences ADD COLUMN IF NOT EXISTS plateforme text;
ALTER TABLE presences ADD COLUMN IF NOT EXISTS version text;

-- Une saison dure 4 semaines. Une seule est en cours à la fois.
CREATE TABLE IF NOT EXISTS saisons (
  numero      integer PRIMARY KEY,                -- Saison 1, 2, 3…
  nom         text NOT NULL,                      -- « Les Fondateurs », « Kinshasa »…
  theme       text,
  debut       timestamptz NOT NULL,
  fin         timestamptz NOT NULL,
  statut      text NOT NULL DEFAULT 'en_cours' CHECK (statut IN ('en_cours', 'terminee')),
  cloturee_le timestamptz
);
CREATE UNIQUE INDEX IF NOT EXISTS saisons_une_en_cours ON saisons (statut) WHERE statut = 'en_cours';

-- Place de chaque joueur dans la ligue, par saison.
CREATE TABLE IF NOT EXISTS ligue (
  saison     integer NOT NULL REFERENCES saisons(numero),
  compte_id  text NOT NULL REFERENCES comptes(id),
  points     integer NOT NULL DEFAULT 0 CHECK (points >= 0),
  division   text NOT NULL DEFAULT 'bois',
  meilleure  text NOT NULL DEFAULT 'bois',        -- meilleure division atteinte (récompense de fin de saison)
  parties    integer NOT NULL DEFAULT 0,
  victoires  integer NOT NULL DEFAULT 0,
  protection integer NOT NULL DEFAULT 0,          -- parties restantes sans pouvoir descendre de division
  maj_le     timestamptz NOT NULL DEFAULT now(),  -- à points égaux, le premier arrivé passe devant
  PRIMARY KEY (saison, compte_id)
);
CREATE INDEX IF NOT EXISTS ligue_classement ON ligue (saison, points DESC, maj_le);

-- Chaque partie classée, joueur par joueur (une seule fois par partie : pas de double comptage).
CREATE TABLE IF NOT EXISTS ligue_parties (
  partie_id      text NOT NULL,
  compte_id      text NOT NULL REFERENCES comptes(id),
  saison         integer NOT NULL,
  place          integer,
  nb_joueurs     integer NOT NULL,
  delta          integer NOT NULL,
  points_apres   integer NOT NULL,
  division_apres text NOT NULL,
  cree_le        timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (partie_id, compte_id)
);
CREATE INDEX IF NOT EXISTS ligue_parties_compte ON ligue_parties (compte_id, cree_le);
CREATE INDEX IF NOT EXISTS ligue_parties_date ON ligue_parties (cree_le);

-- Récompenses de fin de saison (titre « Diamant S1 », pièces, rang final).
CREATE TABLE IF NOT EXISTS recompenses_saison (
  saison    integer NOT NULL REFERENCES saisons(numero),
  compte_id text NOT NULL REFERENCES comptes(id),
  division  text NOT NULL,                        -- division à la fin
  meilleure text NOT NULL,                        -- division atteinte : c'est elle qui est récompensée
  titre     text NOT NULL,
  pieces    integer NOT NULL DEFAULT 0,
  rang      integer,
  vue       boolean NOT NULL DEFAULT false,       -- le joueur a vu l'écran de fin de saison
  cree_le   timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (saison, compte_id)
);

-- ===== Amis, rivalités et notifications (retention.md §3.7) =====
ALTER TABLE comptes ADD COLUMN IF NOT EXISTS notifs jsonb NOT NULL DEFAULT '{}'; -- types coupés par le joueur : { "rivalite": false }

-- Face-à-face entre deux joueurs (a < b) : qui finit devant l'autre dans les parties jouées ensemble.
CREATE TABLE IF NOT EXISTS face_a_face (
  a          text NOT NULL REFERENCES comptes(id),
  b          text NOT NULL REFERENCES comptes(id),
  victoires_a integer NOT NULL DEFAULT 0,
  victoires_b integer NOT NULL DEFAULT 0,
  maj_le     timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (a, b),
  CHECK (a < b)
);
CREATE INDEX IF NOT EXISTS face_a_face_b ON face_a_face (b);

-- Notifications dans le jeu (rivalité, invitation d'un ami, nouvel ami).
CREATE TABLE IF NOT EXISTS notifications (
  id        bigserial PRIMARY KEY,
  compte_id text NOT NULL REFERENCES comptes(id),
  type      text NOT NULL CHECK (type IN ('rivalite', 'invitation', 'ami')),
  texte     text NOT NULL,
  donnees   jsonb,
  lue       boolean NOT NULL DEFAULT false,
  cree_le   timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS notifications_compte ON notifications (compte_id, lue, cree_le);

-- ===== Collection, parcours de saison, Kopo+ (retention.md §3.5, §3.6) =====
ALTER TABLE comptes ADD COLUMN IF NOT EXISTS equipes jsonb NOT NULL DEFAULT '{}';     -- { avatar, dos, cadre }
ALTER TABLE comptes ADD COLUMN IF NOT EXISTS kopo_plus_jusqu timestamptz;             -- abonnement Kopo+ (cosmétique seulement)

-- Objets possédés (apparences uniquement : rien n'aide à gagner).
CREATE TABLE IF NOT EXISTS inventaire (
  compte_id text NOT NULL REFERENCES comptes(id),
  objet     text NOT NULL,
  source    text NOT NULL,                        -- parcours:1, boutique, admin, saison:1…
  cree_le   timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (compte_id, objet)
);

-- Parcours de saison : XP de saison et paliers récupérés (voie gratuite et voie Kopo+).
CREATE TABLE IF NOT EXISTS parcours (
  saison     integer NOT NULL REFERENCES saisons(numero),
  compte_id  text NOT NULL REFERENCES comptes(id),
  xp         integer NOT NULL DEFAULT 0,
  gratuits   integer[] NOT NULL DEFAULT '{}',     -- paliers récupérés, voie gratuite
  plus       integer[] NOT NULL DEFAULT '{}',     -- paliers récupérés, voie Kopo+
  maj_le     timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (saison, compte_id)
);
CREATE TABLE IF NOT EXISTS parcours_parties (
  partie_id text NOT NULL,
  compte_id text NOT NULL REFERENCES comptes(id),
  xp        integer NOT NULL,
  PRIMARY KEY (partie_id, compte_id)
);

-- ===== Bascule vers les pièces du serveur (décision du 01/11) =====
ALTER TABLE comptes ADD COLUMN IF NOT EXISTS joker_semaine text;               -- semaine où le joker de série a servi (2026-W45)

-- ===== Parrainage (retention.md §3.7) =====
ALTER TABLE comptes ADD COLUMN IF NOT EXISTS code_parrain text;                -- code du lien d'invitation (?parrain=ABC234)
ALTER TABLE comptes ADD COLUMN IF NOT EXISTS identite_connue boolean NOT NULL DEFAULT false; -- une de ses identités Google/e-mail servait déjà à un autre compte
CREATE UNIQUE INDEX IF NOT EXISTS comptes_code_parrain ON comptes (code_parrain) WHERE code_parrain IS NOT NULL;

-- Empreinte de chaque compte Google (ou téléphone) vu par le serveur : HMAC de l'identifiant Google
-- et de l'adresse, jamais l'identifiant lui-même. Gardée après la suppression du compte : un même
-- compte Google ne peut pas se faire parrainer deux fois en supprimant son compte et en revenant.
CREATE TABLE IF NOT EXISTS empreintes (
  empreinte text PRIMARY KEY,
  compte_id text NOT NULL REFERENCES comptes(id), -- le premier compte Kopo de cette identité
  cree_le   timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS empreintes_compte ON empreintes (compte_id);

-- Un filleul n'a qu'un parrain, une seule fois.
CREATE TABLE IF NOT EXISTS parrainages (
  filleul_id     text PRIMARY KEY REFERENCES comptes(id),
  parrain_id     text NOT NULL REFERENCES comptes(id),
  statut         text NOT NULL DEFAULT 'en_cours' CHECK (statut IN ('en_cours', 'valide', 'expire')),
  parties        integer NOT NULL DEFAULT 0,      -- parties qui comptent, jouées par le filleul
  pieces_parrain integer NOT NULL DEFAULT 0,
  pieces_filleul integer NOT NULL DEFAULT 0,
  note           text,                            -- pourquoi le parrain n'a rien reçu (plafond…)
  cree_le        timestamptz NOT NULL DEFAULT now(),
  expire_le      timestamptz NOT NULL,
  valide_le      timestamptz
);
CREATE INDEX IF NOT EXISTS parrainages_parrain ON parrainages (parrain_id, valide_le);

ALTER TABLE comptes ADD COLUMN IF NOT EXISTS parrain_createur boolean NOT NULL DEFAULT false; -- créateur vérifié par l'admin : pas de plafond par mois

-- Paliers du parrainage déjà donnés (une fois chacun) : 3, 10, 25, 50, 100, 250, 500, 1 000 amis.
CREATE TABLE IF NOT EXISTS parrainage_paliers (
  compte_id text NOT NULL REFERENCES comptes(id),
  palier    integer NOT NULL,
  cree_le   timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (compte_id, palier)
);

ALTER TABLE notifications DROP CONSTRAINT IF EXISTS notifications_type_check;
ALTER TABLE notifications ADD CONSTRAINT notifications_type_check CHECK (type IN ('rivalite', 'invitation', 'ami', 'parrainage', 'bande', 'cadeau', 'fleuve')); -- fleuve : un ami t'a dépassé, course de la semaine ; bande : rappel du Match du jour, fin de semaine ; cadeau : stickers offerts par l'admin

-- ===== Sauvegarde du profil du téléphone (niveau, statistiques, face-à-face, collection) =====
-- Le profil est calculé sur le téléphone ; sa copie ici le fait revenir sur un autre téléphone,
-- une autre adresse du site ou après un nettoyage du navigateur.
ALTER TABLE comptes ADD COLUMN IF NOT EXISTS profil jsonb;
ALTER TABLE comptes ADD COLUMN IF NOT EXISTS profil_maj timestamptz;

-- ===== Demandes d'ami =====
-- Ajouter quelqu'un envoie une demande : il l'accepte (amis des deux côtés) ou la refuse.
-- Un refus n'est pas dit à l'autre ; il ne peut pas redemander pendant 7 jours (sa demande reste « envoyée »).
CREATE TABLE IF NOT EXISTS demandes_ami (
  de_id      text NOT NULL REFERENCES comptes(id),
  a_id       text NOT NULL REFERENCES comptes(id),
  cree_le    timestamptz NOT NULL DEFAULT now(),
  refusee_le timestamptz,
  PRIMARY KEY (de_id, a_id)
);
CREATE INDEX IF NOT EXISTS demandes_ami_a ON demandes_ami (a_id, cree_le);

-- ===== Match du jour et Bande (competition-amis.md v1.3, validé le 2/11) =====
-- Match du jour : un seul essai officiel par joueur et par jour (jour de Kinshasa). Score sur 100.
CREATE TABLE IF NOT EXISTS match_jour (
  compte_id text NOT NULL REFERENCES comptes(id),
  jour      date NOT NULL,
  score     integer NOT NULL DEFAULT 0,
  manches   integer NOT NULL DEFAULT 0,               -- manches passées (7 au plus avant la finale)
  victoire  boolean NOT NULL DEFAULT false,
  statut    text NOT NULL DEFAULT 'en_cours' CHECK (statut IN ('en_cours', 'fini')),
  debut     timestamptz NOT NULL DEFAULT now(),
  fin       timestamptz,
  PRIMARY KEY (compte_id, jour)
);
CREATE INDEX IF NOT EXISTS match_jour_jour ON match_jour (jour, score DESC);

-- Bande : un groupe d'amis (2 à 20 inscrits) qui mise chaque semaine sur ses Matchs du jour.
CREATE TABLE IF NOT EXISTS bandes (
  id        text PRIMARY KEY,
  nom       text NOT NULL,
  code      text NOT NULL UNIQUE,                     -- lien d'invitation ?bande=CODE
  createur  text NOT NULL REFERENCES comptes(id),
  mise      integer NOT NULL,                         -- mise des semaines pas encore commencées
  ouverte   boolean NOT NULL DEFAULT false,           -- visible des inconnus (sur demande, acceptée par le créateur)
  pays      text,
  cree_le   timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS bande_membres (
  bande_id  text NOT NULL REFERENCES bandes(id) ON DELETE CASCADE,
  compte_id text NOT NULL REFERENCES comptes(id),
  auto      boolean NOT NULL DEFAULT false,           -- remiser automatiquement chaque lundi
  rejoint_le timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (bande_id, compte_id)
);
CREATE INDEX IF NOT EXISTS bande_membres_compte ON bande_membres (compte_id);
CREATE TABLE IF NOT EXISTS bande_demandes (
  bande_id  text NOT NULL REFERENCES bandes(id) ON DELETE CASCADE,
  compte_id text NOT NULL REFERENCES comptes(id),
  cree_le   timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (bande_id, compte_id)
);
-- Une semaine (du lundi au dimanche) : la mise est figée à la première inscription.
CREATE TABLE IF NOT EXISTS bande_semaines (
  bande_id  text NOT NULL REFERENCES bandes(id) ON DELETE CASCADE,
  semaine   date NOT NULL,                            -- le lundi
  mise      integer NOT NULL,
  statut    text NOT NULL DEFAULT 'ouverte' CHECK (statut IN ('ouverte', 'cloturee', 'annulee')),
  resultat  jsonb,
  cloturee_le timestamptz,
  PRIMARY KEY (bande_id, semaine)
);
CREATE INDEX IF NOT EXISTS bande_semaines_statut ON bande_semaines (statut, semaine);
CREATE TABLE IF NOT EXISTS bande_inscriptions (
  bande_id  text NOT NULL,
  semaine   date NOT NULL,
  compte_id text NOT NULL REFERENCES comptes(id),
  mise      integer NOT NULL,
  inscrit_le timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (bande_id, semaine, compte_id),
  FOREIGN KEY (bande_id, semaine) REFERENCES bande_semaines(bande_id, semaine) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS bande_inscriptions_compte ON bande_inscriptions (compte_id, semaine);

-- ===== Adresse Google visible dans l'admin (onglet Joueurs) =====
-- Notée à chaque connexion Google ; '' = compte lié sans adresse (téléphone). Effacée à la suppression du compte.
ALTER TABLE comptes ADD COLUMN IF NOT EXISTS email text;

-- ===== Notifications push (Web Push) =====
-- Un abonnement par téléphone (navigateur ou appli installée). Effacé quand le navigateur le dit périmé (404, 410).
CREATE TABLE IF NOT EXISTS push_abonnements (
  endpoint  text PRIMARY KEY,
  compte_id text NOT NULL REFERENCES comptes(id),
  p256dh    text NOT NULL,
  auth      text NOT NULL,
  appareil  text,
  cree_le   timestamptz NOT NULL DEFAULT now(),
  vu_le     timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS push_abonnements_compte ON push_abonnements (compte_id);
-- Applis mobiles : jetons Firebase Cloud Messaging (Android ; iOS par Firebase, qui passe par APNs).
CREATE TABLE IF NOT EXISTS push_natifs (
  jeton      text PRIMARY KEY,
  compte_id  text NOT NULL REFERENCES comptes(id),
  plateforme text NOT NULL,
  appareil   text,
  cree_le    timestamptz NOT NULL DEFAULT now(),
  vu_le      timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS push_natifs_compte ON push_natifs (compte_id);
-- Types de notifications push coupés par le joueur : { "invitation": false, "ami": true, "match": true, "annonce": true }.
-- À part de « notifs » : couper la notification push ne cache pas le message dans le jeu.
ALTER TABLE comptes ADD COLUMN IF NOT EXISTS push_prefs jsonb NOT NULL DEFAULT '{}';
-- Rappel du Match du jour : au plus un par joueur et par jour, même si le serveur redémarre.
CREATE TABLE IF NOT EXISTS push_rappels (
  compte_id text NOT NULL REFERENCES comptes(id),
  jour      date NOT NULL,
  PRIMARY KEY (compte_id, jour)
);
-- Autres rappels push (série du bonus du jour, mise de la Bande, fin de saison de la Ligue) : un seul par clé
-- (« serie-2026-11-21 », « bande-2026-11-16 », « saison-3 ») et par joueur, même si le serveur redémarre.
CREATE TABLE IF NOT EXISTS push_rappels_divers (
  compte_id text NOT NULL REFERENCES comptes(id),
  cle       text NOT NULL,
  cree_le   timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (compte_id, cle)
);
-- Annonces envoyées depuis le tableau de bord.
CREATE TABLE IF NOT EXISTS push_annonces (
  id        bigserial PRIMARY KEY,
  titre     text NOT NULL,
  texte     text NOT NULL,
  public    jsonb,
  joueurs   integer NOT NULL DEFAULT 0,
  envoyees  integer NOT NULL DEFAULT 0,
  cree_le   timestamptz NOT NULL DEFAULT now()
);
-- Stickers animés (ergonomie/stickers) : on vend des utilisations, pas le sticker. Chaque envoi décompte une
-- utilisation, vérifiée ici ; à 0 le sticker se reverrouille. En attendant les paiements, l'admin offre des utilisations.
CREATE TABLE IF NOT EXISTS stickers_soldes (
  compte_id  text NOT NULL REFERENCES comptes(id),
  sticker    text NOT NULL,
  restants   integer NOT NULL DEFAULT 0 CHECK (restants >= 0),
  utilises   integer NOT NULL DEFAULT 0,
  maj_le     timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (compte_id, sticker)
);
-- Cadeaux de l'admin : à qui (un joueur, tous, un groupe), quoi, et le message montré aux joueurs.
CREATE TABLE IF NOT EXISTS stickers_cadeaux (
  id            bigserial PRIMARY KEY,
  cible         jsonb NOT NULL,
  stickers      text[] NOT NULL,
  utilisations  integer NOT NULL,
  message       text NOT NULL,
  joueurs       integer NOT NULL DEFAULT 0,
  cree_le       timestamptz NOT NULL DEFAULT now()
);
-- Ce que chaque joueur a reçu (cadeau de l'admin, plus tard achat), pour répondre à « où sont passés mes stickers ? ».
CREATE TABLE IF NOT EXISTS stickers_mouvements (
  id         bigserial PRIMARY KEY,
  compte_id  text NOT NULL REFERENCES comptes(id),
  sticker    text NOT NULL,
  nombre     integer NOT NULL,
  motif      text NOT NULL,
  ref        text,
  cree_le    timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS stickers_mouvements_compte ON stickers_mouvements (compte_id, id DESC);

-- ===== Abonnement Kopo+ (18/11) : micro en salle, couronne dorée, voie Kopo+ =====
-- Chaque abonnement payé (activé à la main par l'admin tant que le mobile money n'est pas branché).
-- comptes.kopo_plus_jusqu garde la date de fin ; cette table garde l'historique des paiements.
CREATE TABLE IF NOT EXISTS abonnements (
  id         bigserial PRIMARY KEY,
  compte_id  text NOT NULL REFERENCES comptes(id),
  formule    text NOT NULL,                       -- mois, an
  francs     integer NOT NULL,                    -- prix payé, en francs congolais
  jours      integer NOT NULL,
  ref        text,                                -- référence du paiement (mobile money)
  jusqu      timestamptz NOT NULL,                -- fin de l'abonnement après cette activation
  cree_le    timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS abonnements_compte ON abonnements (compte_id, id DESC);
ALTER TABLE abonnements ADD COLUMN IF NOT EXISTS annule_le timestamptz; -- activation annulée par l'admin (test, erreur) : jours retirés, francs hors du total
-- Essai Kopo+ de bienvenue (19/11) : 7 jours offerts une seule fois par compte Google, lancé par le joueur.
ALTER TABLE comptes ADD COLUMN IF NOT EXISTS kopo_plus_essai timestamptz;      -- début de l'essai (null = pas encore pris)
ALTER TABLE comptes ADD COLUMN IF NOT EXISTS kopo_plus_rappel timestamptz;     -- fin d'abonnement déjà annoncée la veille
ALTER TABLE comptes ADD COLUMN IF NOT EXISTS stickers_bienvenue timestamptz;   -- stickers de bienvenue reçus (une fois)
ALTER TABLE comptes ADD COLUMN IF NOT EXISTS fusionne_dans text;            -- invité réuni à ce compte Google à la connexion (ne compte plus comme joueur)

-- ===== Le Fleuve (fleuve.md, 22/11) : le Congo (Kopo) et le Niger (Inter (8)), étape par étape =====
-- Les étapes fabriquées par l'admin (recette : table, robots, objectif, pièges, donne, seuils d'étoiles).
CREATE TABLE IF NOT EXISTS fleuve_etapes (
  fleuve     text NOT NULL,                        -- congo, niger
  numero     integer NOT NULL,                     -- 1, 2, 3… (50 par bief, une escale toutes les 10)
  bief       integer NOT NULL,
  recette    jsonb NOT NULL,
  publie     boolean NOT NULL DEFAULT false,       -- visible des joueurs (bief publié)
  version    integer NOT NULL DEFAULT 1,           -- monte à chaque réécriture
  cree_le    timestamptz NOT NULL DEFAULT now(),
  maj_le     timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (fleuve, numero)
);
CREATE INDEX IF NOT EXISTS fleuve_etapes_bief ON fleuve_etapes (fleuve, bief);
-- Meilleur résultat de chaque joueur sur chaque étape réussie.
CREATE TABLE IF NOT EXISTS fleuve_etoiles (
  compte_id   text NOT NULL REFERENCES comptes(id),
  fleuve      text NOT NULL,
  numero      integer NOT NULL,
  etoiles     integer NOT NULL,                    -- 1 à 3
  score       integer NOT NULL DEFAULT 0,
  reussie_le  timestamptz NOT NULL DEFAULT now(),  -- première réussite
  maj_le      timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (compte_id, fleuve, numero)
);
CREATE INDEX IF NOT EXISTS fleuve_etoiles_etape ON fleuve_etoiles (fleuve, numero);
-- Chaque essai (pour les pagaies, les chiffres réels de l'admin et l'aide « bloqué depuis 5 jours »).
CREATE TABLE IF NOT EXISTS fleuve_essais (
  id         bigserial PRIMARY KEY,
  compte_id  text NOT NULL REFERENCES comptes(id),
  fleuve     text NOT NULL,
  numero     integer NOT NULL,
  version    integer NOT NULL,
  adouci     boolean NOT NULL DEFAULT false,       -- robots baissés d'un cran (joueur bloqué)
  debut      timestamptz NOT NULL DEFAULT now(),
  fin        timestamptz,
  statut     text NOT NULL DEFAULT 'en_cours',     -- en_cours, reussi, rate, parti, coupe
  etoiles    integer NOT NULL DEFAULT 0,
  score      integer NOT NULL DEFAULT 0,
  pagaie     boolean NOT NULL DEFAULT false        -- une pagaie perdue
);
CREATE INDEX IF NOT EXISTS fleuve_essais_compte ON fleuve_essais (compte_id, statut);
CREATE INDEX IF NOT EXISTS fleuve_essais_etape ON fleuve_essais (fleuve, numero);
-- Étoiles nouvelles gagnées par l'essai (course de la semaine entre amis).
ALTER TABLE fleuve_essais ADD COLUMN IF NOT EXISTS nouvelles integer NOT NULL DEFAULT 0;
CREATE INDEX IF NOT EXISTS fleuve_essais_debut ON fleuve_essais (fleuve, debut);
-- Marques du profil : « 1er à Kinshasa » (premier de ses amis à passer l'escale, pour toujours) et
-- « Pagayeur de la semaine » (gagnant de la course entre amis, pendant 7 jours).
CREATE TABLE IF NOT EXISTS fleuve_marques (
  compte_id  text NOT NULL REFERENCES comptes(id),
  fleuve     text NOT NULL,
  type       text NOT NULL,                        -- premier, pagayeur
  cle        text NOT NULL,                        -- premier : numéro de l'escale ; pagayeur : lundi de la semaine gagnée
  texte      text NOT NULL,
  jusqu      timestamptz,                          -- null : pour toujours
  cree_le    timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (compte_id, fleuve, type, cle)
);
-- Courses de la semaine déjà réglées (une fois par fleuve et par semaine).
CREATE TABLE IF NOT EXISTS fleuve_courses (
  fleuve     text NOT NULL,
  semaine    date NOT NULL,                        -- lundi
  gagnants   integer NOT NULL DEFAULT 0,
  pieces     integer NOT NULL DEFAULT 0,
  regle_le   timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (fleuve, semaine)
);
-- Pagaies perdues par jour de Kinshasa (5 par jour, communes aux deux fleuves).
CREATE TABLE IF NOT EXISTS fleuve_pagaies (
  compte_id  text NOT NULL REFERENCES comptes(id),
  jour       date NOT NULL,
  perdues    integer NOT NULL DEFAULT 0,
  PRIMARY KEY (compte_id, jour)
);
ALTER TABLE fleuve_pagaies ADD COLUMN IF NOT EXISTS achetees integer NOT NULL DEFAULT 0; -- pagaies achetées ce jour-là (contre des pièces)

-- ===== Pages légales (27/11) : CGU, politique de confidentialité et autres pages, modifiables dans le tableau de bord
-- (rubrique « Pages légales ») sans redéployer le site ni mettre à jour les applis. Remplies au premier démarrage
-- avec le contenu de legal/*.html. Chaque enregistrement garde la version précédente dans pages_legales_versions.
CREATE TABLE IF NOT EXISTS pages_legales (
  cle     text PRIMARY KEY,               -- conditions, confidentialite, ou une page ajoutée (lettres, chiffres, tirets)
  titre   text NOT NULL,
  version date NOT NULL,                  -- « Version du … » en haut de la page
  html    text NOT NULL,                  -- contenu sous le titre (balises autorisées seulement, voir legal.js)
  ordre   integer NOT NULL DEFAULT 0,     -- ordre des liens dans Paramètres
  visible boolean NOT NULL DEFAULT true,  -- lien montré dans Paramètres (site et applis)
  maj_le  timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS pages_legales_versions (
  id      bigserial PRIMARY KEY,
  cle     text NOT NULL,
  titre   text NOT NULL,
  version date NOT NULL,
  html    text NOT NULL,
  cree_le timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS pages_legales_versions_cle ON pages_legales_versions (cle, id DESC);

-- ===== Paiements par agrégateur (07/12) : pièces et Kopo+ payés en mobile money sur le site (et l'APK du site),
-- jamais dans les applis Google Play et App Store. Une ligne par commande ; la livraison (pièces ou jours de Kopo+)
-- se fait une seule fois, quand l'agrégateur confirme le paiement (vérifié auprès de lui, jamais cru sur parole).
CREATE TABLE IF NOT EXISTS paiements (
  id              text PRIMARY KEY,                 -- p_… : notre référence, donnée à l'agrégateur
  compte_id       text NOT NULL REFERENCES comptes(id),
  objet           text NOT NULL,                    -- pieces, kopoPlus
  choix           text NOT NULL,                    -- n° du bouquet, ou formule Kopo+ (mois, an)
  francs          integer NOT NULL,                 -- prix demandé, en francs congolais
  detail          jsonb NOT NULL,                   -- ce qui sera livré, figé à la commande (nom, pièces ou jours)
  telephone       text,                             -- numéro mobile money (243…)
  operateur       text,                             -- mpesa, orange, airtel, afrimoney
  fournisseur     text NOT NULL,                    -- l'agrégateur (PAIEMENT_FOURNISSEUR)
  ref_fournisseur text,                             -- la référence de la transaction chez l'agrégateur
  statut          text NOT NULL DEFAULT 'attente',  -- attente, paye, echoue, expire, ecart (montant reçu trop bas)
  erreur          text,                             -- raison d'un échec, dite par l'agrégateur
  verifie_le      timestamptz,                      -- dernière question posée à l'agrégateur
  paye_le         timestamptz,
  cree_le         timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS paiements_compte ON paiements (compte_id, cree_le DESC);
CREATE INDEX IF NOT EXISTS paiements_attente ON paiements (cree_le) WHERE statut = 'attente';
CREATE INDEX IF NOT EXISTS paiements_ref ON paiements (fournisseur, ref_fournisseur);
