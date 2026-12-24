# Kopo

Jeu de cartes multijoueur, de 2 à 9 joueurs, chacun sur son téléphone.

**Jouer :** https://rossy0243.github.io/kopo/

## Comment ça marche
- Une personne crée la partie et devient l'hôte. Les autres scannent le QR code ou tapent le code à 4 lettres.
- Le téléphone de l'hôte fait tourner le moteur de règles et envoie à chaque joueur uniquement sa propre main.
- Les messages du jeu passent par des relais publics MQTT (EMQX, HiveMQ, Mosquitto), ce qui marche sur tous les réseaux, 4G comprise. L'hôte écoute sur tous les relais à la fois. Chaque joueur a une clé secrète : personne ne peut lire sa main ni jouer à sa place.
- L'hôte peut ajouter des robots dans le salon, et remplacer par un robot un joueur déconnecté (le joueur reprend sa place en revenant).
- Hôte éliminé (avec le serveur) : il peut passer la main à un joueur encore en jeu, depuis la fin de manche (« Passer la main ») ou la fiche du joueur (toucher son siège). Toute la table est prévenue. Site et appli.
- « Contre les robots » : niveau Facile, Normal ou Fort (gardé sur le téléphone). Dans chaque niveau, les robots se renforcent peu à peu avec le niveau XP du joueur (plafond au niveau 20). Le robot fort compte les cartes déjà sorties mais ne voit jamais les mains des autres (`K.vuePublique`).
- Contre les robots (seul humain à la table) : bouton pause dans l'en-tête. Tout s'arrête (robots, chrono, comptes à rebours) et reprend là où on en était. L'appli passée en arrière-plan met aussi la partie en pause.
- L'hôte doit garder la page ouverte pendant la partie. S'il recharge la page, la partie reprend avec le même code.
- Compte à rebours de 5 s avant chaque manche, avec le joueur qui commence. En fin de tour, les cartes restent 5 s sur la table avec celui qui reprend la main. La manche suivante se lance seule après 10 s (l'hôte peut la lancer plus tôt).
- En ligne : salles publiques de 2 à 9 joueurs, qui démarrent seules quand elles sont pleines, et compteur des joueurs en ligne (canal commun sur les relais).
- Salles publiques gratuites (Kopo et Inter (8), avec le serveur) : si la table n'est pas pleine après 45 s, des robots aux prénoms africains (« Robot Amani », « Robot Kofi »…) prennent les places libres et la partie démarre. Ils restent affichés comme robots (nom et icône), la partie ne rapporte ni pièces, ni Ligue, ni XP de parcours. Jamais aux tables à mise. Réglable dans le tableau de bord (Pilotage, « Robots dans les salles en ligne »). Côté serveur seulement : site et appli en profitent sans mise à jour.
- Robots entre eux : dès qu'aucun humain ne joue plus la manche (éliminé, qualifié ou spectateur), les robots jouent environ 4 fois plus vite (coups en 0,3 s, cartes 1,5 s sur la table, manche suivante en 3 s). Un bouton « Passer à la fin » fait finir les robots tout de suite, avec exactement le même résultat (« Passer à la fin de la manche » quand on est qualifié pour la suivante). Un robot qui remplace un joueur parti compte comme un humain. Kopo et Inter (8), sur le téléphone et sur le serveur.
- Un joueur déconnecté, ou dont le temps s'est écoulé 2 fois d'affilée, n'a plus que 5 s par tour (même sans chrono) jusqu'à son retour.
- Chrono réglable (5 s par défaut) : un joueur trop lent ou hors ligne ramasse (Kopo) ou pioche (Inter (8)). En ouverture, sa plus petite carte autorisée est posée. Au Kopo, s'il a encore son Katapss, le Katapss est annoncé pour lui (24/12).
- Sons générés par le téléphone (Web Audio, aucun fichier) : cartes posées, distribution, ramassage, à toi de jouer, dernières secondes du chrono, qualifié, Katapss, éliminé, victoire, chat. Musique d'ambiance douce sur les menus (accueil, salon), qui continue pendant les parties à un volume plus bas que les effets. Bouton 🔊 à côté du choix du jeu sur l'accueil pour la couper d'un toucher. Deux interrupteurs dans Paramètres > Son et vibrations (effets et musique activés par défaut), gardés sur le téléphone.
- Micro (abonnés **Kopo+**, 2 500 FC le mois ou 25 000 FC l'an) : seuls les abonnés d'une table parlent et s'entendent. La voix passe par un serveur LiveKit ; le serveur du jeu ne donne l'accès qu'aux abonnés (message `vocal`). Un non-abonné qui touche le micro voit l'invitation avec les prix (site et APK ; voir plus bas pour les versions des stores). Qui parle s'affiche sous l'en-tête (pseudo, ou initiale quand la place manque) et son siège s'éclaire en vert. Couronne dorée à côté du pseudo des abonnés (salon, table, profil). Paiement par mobile money (SasPay, depuis le 07/12) : Kopo+ s'active tout seul ; sans agrégateur, commande par WhatsApp (voir « Recharger »), puis l'admin active l'abonnement (Ventes et paiements). Avantages : micro et couronne (la voie Kopo+ du parcours de saison a disparu avec le Fleuve, le 23/11). La veille de la fin, un rappel sans prix (il arrive aussi dans les applis des stores). L'hôte peut couper le micro d'un joueur éliminé pour toute la table (fiche du joueur), et le lui rendre : le serveur lui retire le droit de parler dans LiveKit jusqu'à la fin de la partie (il entend toujours la table). Site et appli. Réglages : `LIVEKIT_URL`, `LIVEKIT_API_KEY`, `LIVEKIT_API_SECRET` sur Render ; sans eux, « Bientôt ».
- **Réseaux qui coupent les WebSockets** (Airtel RDC, 17/12) : le site, l'API et la connexion Google passaient, mais aucune table ne s'ouvrait (réf. R ou W0). Si la WebSocket d'une table ne s'ouvre pas en 8 s, le site et l'appli passent seuls par le **lien HTTP** du serveur (`/lien/…`, requêtes longues, voir [docs/api/temps-reel.md](docs/api/temps-reel.md)), et gardent ce choix 24 h sur l'appareil. Le rapport « Connexions ratées » du Journal dit par quel chemin (`lien`).
- **Recharger** (pièces et Kopo+, 23/11) : une seule fenêtre sur le site et dans l'APK (bourse « + » de l'accueil, « Tes pièces », boutique), et un lien à partager sur WhatsApp et Facebook : `masano.online/recharger/` (aperçu propre, ouvre la fenêtre). Avec SasPay (07/12), le joueur paie par mobile money et la commande se livre seule. Sans agrégateur, le numéro WhatsApp du tableau de bord (Réglages > Ventes, « Commandes par WhatsApp ») reçoit la commande toute prête avec le Pseudo#1234 ; l'admin encaisse puis livre (Ventes et paiements). Sans numéro : « Bientôt ». Plus assez de pièces : une fenêtre montre d'abord les moyens gratuits (bonus du jour, Fleuve, missions et défi, tables gratuites), puis « Recharger mes pièces ».
- Versions Google Play et App Store (`Api.sansAchats`) : rien à vendre, aucun prix, aucun lien ni texte vers un autre moyen de payer ; ce qui est acheté sur le site arrive sur le compte. Google Play : micro visible avec un cadenas et « Réservé aux membres Kopo+ » (plus l'essai gratuit). App Store (`Api.sansVitrinePlus`) : Kopo+ jamais montré à un non-membre (règles 3.1.1 et 3.1.3(b) d'Apple). Pages légales ouvertes avec `?appli=1` : sans lien vers le reste du site.
- **Pages légales** (CGU, confidentialité, et pages ajoutées) : gardées sur le serveur et modifiées dans le tableau de bord (Administration > Pages légales), avec l'historique des versions. `legal/conditions.html` et `legal/confidentialite.html` chargent le texte à jour (`legal/_page.js`, le texte du fichier reste en secours et sert de contenu de départ) ; une page ajoutée est sur `legal/page.html?p=<adresse>`. Les liens de Paramètres (site et appli) viennent de `/api/config` (`liens.pages`) : rien à redéployer ni à mettre à jour.
- Fin de partie : récap animé (XP et niveau, missions, face-à-face), **revanche** votée à la table, en duel c'est l'autre joueur qui commence (elle part dès que tout le monde a répondu, ou après 15 s avec au moins 2 joueurs ; les robots acceptent toujours). En salle publique, la partie suivante se cherche seule après 5 s (« Arrêter là » pour rester). Partage de la victoire en image (WhatsApp).
- Inter (8), mode **Cahier** (salons privés et contre les robots, site et appli) : on compte les points de chaque donne (celui qui sort marque 0), éliminé à 500 ou 1000 points. Pour Inter (8), la carte Cahier remplace la Ligue ; le Match du jour et la Bande (Kopo seulement) n'apparaissent pas.
- Tables à mise (Bronze, Argent, Or, Diamant) en ligne, pour Kopo (salle `kopo-mise`) et Inter (8) (salle `inter8-mise`), mêmes mises et même partage du pot.
- Amis (avec le serveur) : bouton sur l'accueil, entre les pièces et le pseudo, avec le nombre de demandes reçues. La fenêtre a trois onglets, Amis, Demandes et Récents (les adversaires humains des 5 dernières parties, avec « Ajouter » pour qui on a oublié d'ajouter), et montre pour chaque ami son niveau, son avatar, s'il est en ligne (sinon sa dernière visite) et votre face-à-face. « Inviter » sur un ami en ligne crée la table et lui envoie l'invitation dès que le salon est ouvert. Sans Google, le bouton propose de se connecter.
- Fin de partie entre humains (salon ou salle en ligne, avec le serveur) : un cadre « Ajoute tes adversaires en amis » sous les boutons propose « Ajouter » (ou « Accepter » s'il t'a déjà demandé) pour chaque adversaire qui n'est pas encore ton ami ni demandé. Robots jamais montrés. 3 en portrait, 4 en paysage, puis « Voir les N autres » (onglet Récents). Toucher « Ajouter » arrête le décompte de la partie suivante en salle publique. Liste envoyée par le serveur (message `adversaires`). Site et appli.
- Notifications : des pastilles de couleur, sur le site comme dans l'appli (`toast(texte, niveau)`) : succès en vert, avertissement en ambre, échec en rouge, info en neutre. Elles s'affichent aussi en partie (en haut, pour ne pas cacher la main). Seules les notifications qui demandent une réponse (invitation à une table, demande d'ami, rappel de la Bande) ouvrent une fenêtre, sur l'accueil.
- **Se déconnecter** (Paramètres > Compte, quand le compte est lié à Google) : le compte reste sur le serveur, seul le téléphone l'oublie (jeton, pseudo, profil, bloqués ; les réglages de l'appareil restent). L'accueil propose ensuite « Continuer avec Google », avec le choix du compte Google (`prompt=select_account`), ou « Jouer en invité ». Site et appli.
- **Invité puis Google** (serveur) : un invité qui se connecte avec un compte Google déjà lié à un autre compte Kopo est réuni à ce compte (présences et parties reprises, pièces achetées ou données par l'admin transférées, invité fermé avec `fusionne_dans`). Il ne compte plus comme un joueur de plus dans le tableau de bord. Un invité dont le compte Google est neuf était déjà converti tel quel.
- Mon profil : avatar et niveau, drapeau du pays, titre, « Joue depuis » et nombre d'amis, XP restante pour le niveau suivant (et l'avatar à la clé), 4 chiffres clés (victoires, réussite, Katapss, joueurs battus), Ligue sur une ligne, statistiques en tableau et rivaux. Deux colonnes en paysage.
- Rétention (sur le téléphone, avec les pièces d'essai) : 3 missions du jour gardées 2 jours avec un « Changer » par jour, défi de la semaine (pièces et XP ; les cadres d'avatar sont retirés depuis le 18/11), parcours de bienvenue sur 7 jours de jeu, joker de série (un jour raté par semaine ne casse pas la série du bonus du jour), première partie guidée contre 2 robots gentils avec des bulles d'aide, table rapide à 5 joueurs en ligne.

## Serveur
Le dossier `server/` contient le serveur de la V1 (comptes, parties sur le serveur, registre des pièces, tableau de bord admin), prêt pour Render + Supabase. Voir [server/README.md](server/README.md).
Documentation de l'API pour l'appli mobile (Flutter) : [docs/api/](docs/api/) (OpenAPI, temps réel, guide mobile, client Dart de référence).

## Fichiers
- `index.html` : la page complète, générée par `node build.js`.
- `moteur/` : moteur de règles de Kopo (règlement v1.2) et ses tests.
- `moteur/inter8-moteur.js` : moteur de règles d'Inter (8) (règlement v1.4), le second jeu de Masano, et ses tests (`moteur/inter8-tests.js`). Robots Facile, Normal et Fort dans `moteur/inter8-robots.js` (tests : `moteur/inter8-robots-tests.js`). Branché sur le site, le serveur et l'appli.
- `src/inter8-salle.js` : salle de jeu d'Inter (8), même interface que celle de Kopo (style Simple ou Délire, J retour, formule normale ou Cahier, 2 à 8 joueurs), et ses tests. Utilisée par le site et par le serveur (donc par l'appli).
- `src/kopo-salle.js` : salle de jeu (salon, manches, chrono, revanche, vues par joueur) et ses tests.
- `src/kopo-retention.js` : XP, niveau, stats, face-à-face, missions, défi, bienvenue, joker, collection (calculés sur le téléphone, dans `kopo-profil`) et ses tests.
- `src/kopo-sons.js` : effets sonores et musique d'ambiance, synthétisés en Web Audio.
- `src/source.html` : écrans et réseau.
- `vendor/` : MQTT.js (servi par le serveur sur `/vendor/mqtt.js` et chargé seulement en mode relais, sans serveur de jeu), colyseus.js et qrcode-generator (licences MIT), et LiveKit (`livekit-client.umd.js`, Apache 2.0, servi par le serveur sur `/vendor/livekit-client.js` et chargé seulement quand un abonné ouvre le micro).

## Serveur
Quand une adresse de serveur est renseignée (`SERVEUR_PAR_DEFAUT` dans `src/source.html`, ou `?serveur=http://localhost:2567` dans l'adresse de la page, pour les essais : seuls `localhost` et `127.0.0.1` sont acceptés), les parties, la mise en relation et le compteur en ligne passent par le serveur (`server/`). Sans adresse, le jeu garde le mode relais MQTT.

## Tests
```
node moteur/kopo-tests.js
node moteur/inter8-tests.js
node moteur/inter8-robots-tests.js
node src/kopo-salle-tests.js
node src/inter8-salle-tests.js
node src/kopo-retention-tests.js
```
Pour tester à plusieurs onglets sur un seul appareil, sans réseau : ouvrir `index.html?local=1` dans plusieurs onglets.

## Passer la page du jeu chez Render (pour un dépôt privé)
`render.yaml` décrit aussi un site statique `kopo` (gratuit) : Render lance `node build.js` et ne publie que la page, le manifeste, les icônes et les pages légales.
1. Render → le Blueprint du dépôt → *Sync* (ou *New → Blueprint*) : le site `kopo` est créé. Noter son adresse (le nom `kopo` étant pris, Render a donné `https://kopo-d655.onrender.com`). Si l'adresse est différente, la mettre dans `SITE_URL` (site) et `ORIGINES` (serveur).
2. Supabase → *Authentication → URL Configuration* : mettre l'adresse dans *Site URL* et ajouter `https://kopo-d655.onrender.com/**` aux *Redirect URLs* (connexion Google).
3. Vérifier sur le téléphone : partie, connexion Google, boutique.
4. Fait : `NOUVELLE_ADRESSE` = `https://kopo-d655.onrender.com/` (seule l’adresse `*.github.io` redirige). Pour refaire : remplir `NOUVELLE_ADRESSE` dans `src/source.html`, `node build.js`, fusionner. Les joueurs qui ouvrent l'ancienne adresse partent sur la nouvelle avec leurs données du téléphone (compte invité, profil, réglages), envoyées dans le `#` de l'adresse.
5. Laisser l'ancienne adresse quelques semaines, puis passer le dépôt en privé (GitHub Pages s'arrête).

## Domaine masano.online
Depuis novembre 2026 le jeu est sur `https://masano.online/` (domaine personnalisé du site `kopo` sur Render ; `www` redirige vers la racine).
- DNS chez le registrar : `@` en A vers `216.24.57.1` (ou ALIAS vers `kopo-d655.onrender.com`), `www` en CNAME vers `kopo-d655.onrender.com`. Render crée le certificat HTTPS tout seul.
- `NOUVELLE_ADRESSE` = `https://masano.online/` ; `ANCIENNES_ADRESSES` (onrender et github.io) redirigent vers elle avec les données du téléphone, comme ci-dessus. L'ancienne adresse onrender reste donc utilisable (elle renvoie au bon endroit).
- Render : `SITE_URL` = `https://masano.online/` sur le site **et** le serveur, `ORIGINES` du serveur contient `https://masano.online` et `https://www.masano.online`.
- Supabase : `https://masano.online/**` dans les *Redirect URLs*, *Site URL* = `https://masano.online/`.
- **Serveur sur `https://serveur.masano.online`** (23/12) : Airtel RDC bloque toutes les adresses `*.onrender.com` (page `legal/test-reseau.html` : aucune requête vers `kopo-serveur.onrender.com` ne passe, le site masano.online oui). Domaine personnalisé du service `kopo-serveur` sur Render (Settings → Custom Domains), DNS : `serveur` en CNAME vers `kopo-serveur.onrender.com` (si Airtel ne le résout pas, `serveur` en A vers `216.24.57.1`). Le site, les pages légales et l'appli (1.0.5) l'utilisent ; le compte gardé sur le téléphone suit (`ANCIENS_SERVEURS`). L'ancienne adresse reste en service pour les anciennes versions de l'appli et pour SasPay (`PAIEMENT_URL_SERVEUR`).

## Licence
Tous droits réservés. Voir [LICENSE](LICENSE) : le dépôt est public pour la mise en ligne, mais sa réutilisation n'est pas autorisée.
