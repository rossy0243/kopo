// Le cœur de l'appli : compte, config du serveur, salle de jeu en cours, fenêtres, toasts et effets.
// Reprend la logique de la page du site (src/source.html) : afficher(v), entrerServeur(), quitter(), suivrePartie()…
import 'dart:async';
import 'dart:convert';
import 'dart:math' as math;

import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter/foundation.dart' show kIsWeb;

import 'commun/appareil.dart';
import 'commun/cartes.dart';
import 'commun/jauge.dart';
import 'commun/retention.dart';
import 'commun/sons.dart';
import 'commun/stickers.dart';
import 'commun/stock.dart';
import 'commun/vocal.dart';
import 'fenetres/conseils.dart';
import 'reseau/api.dart';
import 'reseau/canal.dart';
import 'reseau/salle.dart';

typedef Vue = Map<String, dynamic>;

/// Niveau d'une notification (toast) : la couleur de la pastille. Comme toast(t, 'succes') sur le site.
enum Niv { info, succes, alerte, echec }

/// Un effet du calque d'animations : bulle au-dessus d'un siège, tampon au milieu de l'écran.
class Effet {
  static int _n = 0;
  final int id = _n++;
  final String type; // bulle, tampon, reaction
  final String? joueur;
  final String texte;
  final String? icone;
  final String? sous;
  final String cls; // '', texte, ko
  final int delai, duree;
  final DateTime cree = DateTime.now();
  Effet(this.type, {this.joueur, this.texte = '', this.icone, this.sous, this.cls = '', this.delai = 0, this.duree = 1700});
}

class MessageChat {
  final String? code, nom, texte;
  final bool moi;
  final String? sticker; // ligne « Joueur + petit sticker », écrite une fois le sticker sorti de l'écran
  final DateTime le = DateTime.now();
  MessageChat(this.code, this.nom, this.texte, this.moi, {this.sticker});
}

class App extends ChangeNotifier {
  App._();
  static final App i = App._();

  static const lettresCode = 'ABCDEFGHJKMNPQRSTUVWXYZ';
  static const reactions = ['👏', '😂', '😮', '🔥', '😡', '👍', '😭', '🙏', 'Bien joué !', 'Bravo !', 'Joli coup !', 'Belle carte !', 'Bien vu !', 'Trop fort !', 'Merci !', 'Désolé !', 'Oups !', 'Aïe !', 'Pas de chance !', 'Je ramasse…', 'Je t’ai eu !', 'Katapss !', 'Vite !', 'Prends ton temps', 'À toi !', 'Encore une !', 'Bonne chance !', 'Bonne partie !', 'GG !', 'Revanche ?', 'On en refait une ?', 'Je reviens', 'Salut tout le monde !', 'À la prochaine !'];
  static const prefsDefaut = {'vibrations': true, 'animations': 'normales', 'tri': 'couleur', 'confirmerToutPoser': false, 'quatreCouleurs': false, 'sonAutresCoupe': false, 'effetsSonores': true, 'musique': true, 'conseils': true};
  static const niveauxRobots = ['faciles', 'normaux', 'forts'];
  static const nomsNiveauxRobots = {'faciles': 'Facile', 'normaux': 'Normal', 'forts': 'Fort'};
  static const delaisKopo = [0, 3, 5, 10, 15], delaisInter = [0, 5, 10, 15, 20];
  static const maxInter = 8, maxKopo = 9;
  static const tailles = [9, 8, 7, 6, 5, 4, 3, 2];
  static const niveauxMise = [('bronze', 'Bronze'), ('argent', 'Argent'), ('or', 'Or'), ('diamant', 'Diamant')];
  static const nomsDivisions = {'bois': 'Bois', 'bronze': 'Bronze', 'argent': 'Argent', 'or': 'Or', 'diamant': 'Diamant', 'legende': 'Légende'};

  final navigateur = GlobalKey<NavigatorState>();
  final messager = GlobalKey<ScaffoldMessengerState>();

  // ---------------------------------------------------------------- état général
  String ecran = 'splash'; // splash, bienvenue, accueil, connexion, salon, partie
  String texteConnexion = '';
  double splash = 0;
  String splashEtat = 'Chargement…';
  bool splashAttente = false;
  Map<String, dynamic>? config;
  String? miseAJourStore; // 426 : l'appli doit être mise à jour
  Map<String, dynamic> prefs = Map.of(prefsDefaut);

  // Fenêtre (une à la fois, comme #voile sur le site) : un constructeur, relu à chaque changement.
  WidgetBuilder? fenetre;
  String fenetreType = '';
  String? toastTexte;
  Niv toastNiveau = Niv.info;
  Timer? _minuteurToast;
  String? bandeau;
  final effets = <Effet>[];
  final clesSieges = <String, GlobalKey>{};
  GlobalKey cleSiege(String id) => clesSieges.putIfAbsent(id, () => GlobalKey());
  // Espace libre où les stickers se rangent en grille (comme sur le site) : sous la liste des joueurs du salon,
  // entre la table et la main en partie (portrait).
  final cleStListe = GlobalKey(), cleStBasSalon = GlobalKey(), cleStTable = GlobalKey(), cleStMain = GlobalKey();
  /// Ce joueur a un sticker à l'écran : son siège (ou sa ligne du salon) s'allume.
  bool envoieSticker(String id) => effets.any((e) => e.type == 'sticker' && e.joueur == id);

  // ---------------------------------------------------------------- partie en cours
  Vue? vue, vueAvant;
  Salle? _salle;
  Object? _client; // jeton de la connexion en cours : une ancienne salle ne touche plus à rien
  bool _depart = false;
  final _abonnements = <StreamSubscription>[];
  DateTime? finChrono;
  int totalChrono = 0;
  String? carteChoisie;
  List<String> choixInter = [];
  final cartesRecues = <String>{};
  bool etaitMonTour = false;
  DateTime retardFenetre = DateTime(2000);
  Timer? _minuteurFenetre;
  ({DateTime fin, Timer t})? suiteAuto;
  final historiqueChat = <MessageChat>[];
  final filChat = <MessageChat>[];
  int nonLus = 0;
  Map<String, dynamic>? suivi;
  ({DateTime recu, Map detail})? derniereLigue, dernierParcours;
  ({DateTime recu, Map x, bool gagne, String? taquinerie})? dernierDuel;
  /// Fin d'une partie entre humains : les adversaires qui ne sont pas encore nos amis (ni demandés), donnés par le serveur.
  /// L'écran de fin propose de les ajouter d'un toucher (comme le site).
  ({DateTime recu, List<Map> liste})? derniersAdversaires;
  final recapsAnimes = <String>{};
  bool robotsAComposer = false;
  List<String>? tableAComposer;
  String? amiAInviter;
  String? amiAInviterPseudo;
  DateTime? amiAInviterQuand;

  // ---------------------------------------------------------------- accueil
  int joueursEnLigne = 0;
  List<Map<String, dynamic>> sallesOuvertes = [];
  Map<String, dynamic>? etatJour, etatBandes;
  /// Le Fleuve : état des deux cartes (GET /fleuve), et l'objectif de l'étape en cours (affiché pendant la partie).
  /// Gardé sur le téléphone : au lancement suivant, l'accueil et la carte du Fleuve s'affichent sans attendre le serveur.
  Map<String, dynamic>? _etatFleuve;
  Map<String, dynamic>? get etatFleuve => _etatFleuve;
  set etatFleuve(Map<String, dynamic>? e) {
    _etatFleuve = e;
    final id = _idCompte;
    if (e == null) { Stock.effacer('kopo-fleuve-etat'); }
    else if (id != null) { Stock.ecrire('kopo-fleuve-etat', {'id': id, 'lu': DateTime.now().millisecondsSinceEpoch, 'etat': e}); }
  }
  static String? get _idCompte { final c = Api.compte?['compte']; return c is Map && c['id'] != null ? '${c['id']}' : null; }
  /// L'état gardé du lancement d'avant (mêmes comptes à rebours, recalés), ou null s'il n'est plus bon.
  Map<String, dynamic>? etatFleuveGarde() {
    final g = Stock.lire('kopo-fleuve-etat'), id = _idCompte;
    if (g is! Map || id == null || g['id'] != id || g['etat'] is! Map || g['lu'] is! num) return null;
    final e = (jsonDecode(jsonEncode(g['etat'])) as Map).cast<String, dynamic>(), p = e['pagaies']; // copie : la valeur gardée ne bouge pas
    final passe = DateTime.now().millisecondsSinceEpoch - (g['lu'] as num).toInt();
    if (p is! Map || p['retourMs'] is! num || passe < 0 || passe >= (p['retourMs'] as num)) return null; // minuit passé : pagaies revenues
    p['retourMs'] = (p['retourMs'] as num) - passe;
    for (final f in ((e['fleuves'] as Map?) ?? const {}).values) {
      final c = f is Map ? f['course'] : null;
      if (c is Map && c['finMs'] is num) c['finMs'] = (c['finMs'] as num) - passe;
    }
    return e;
  }
  /// Une seule lecture de GET /fleuve à la fois : un second appel dans les 2 s reprend la même.
  (DateTime, Future<Map<String, dynamic>>)? _lectureFleuve;
  /// neuf : après un achat ou une étape jouée, on relit toujours.
  Future<Map<String, dynamic>> lireEtatFleuve({bool neuf = false}) {
    final l = _lectureFleuve;
    if (!neuf && l != null && DateTime.now().difference(l.$1).inMilliseconds < 2000) return l.$2;
    final f = Api.get('/fleuve').then((x) => (x as Map).cast<String, dynamic>());
    _lectureFleuve = (DateTime.now(), f);
    return f;
  }
  String? objectifFleuve;
  /// La jauge des étoiles en direct : l'étape en cours, sa dernière avancée et l'effet à jouer (commun/jauge.dart).
  Map? etapeFleuve, directFleuve;
  EffetJauge? effetFleuve;
  int _idEffet = 0;
  DateTime _effetQuand = DateTime(2000);
  int amisEnLigne = 0, demandesAmi = 0;
  String? ligueResume;
  bool pointLigue = false, pointJour = false;
  Set<String> bloques = {};
  final _notifsVues = <String>{};
  Timer? _tNotifs, _tCompet, _tEnLigne, _tConfig, _tSauvegarde;

  // ---------------------------------------------------------------- utilitaires
  void maj() { Sons.surMenu(ecran != 'partie'); notifyListeners(); }

  /// Micro des abonnés Kopo+ (LiveKit), voir commun/vocal.dart.
  late final Vocal vocal = Vocal(envoyer: envoyer, maj: maj, toast: (t, n) => toast(t, Niv.values.firstWhere((x) => x.name == n, orElse: () => Niv.info)))
    ..bloque = ((id) => bloques.contains(id))
    ..garderSonCoupe = (coupe) { prefs['sonAutresCoupe'] = coupe; enregistrerPrefs(); };
  /// Tests et captures d'écran : le micro s'affiche sans salle sur le serveur.
  bool microEssai = false;
  /// Le micro a un sens à cette table : partie sur le serveur, avec au moins un autre humain.
  /// Partie en ligne (salle du serveur), pas contre les robots sur le téléphone.
  bool get enSalle => _salle != null;
  /// Conseils en partie : stickers et micro proposés après un moment fort (fenetres/conseils.dart).
  late final conseils = Conseils();
  bool get microDispo => (_salle != null || microEssai) && vue != null && (vue!['joueurs'] as List).cast<Map>().any((j) => j['id'] != vue!['moi'] && j['robot'] != true);
  /// Abonné Kopo+ (couronne dorée) : d'après la table si on y est, sinon d'après le compte.
  bool get kopoPlus => compte?['kopoPlus'] == true;
  String jourLocal([DateTime? d]) => R.jourDe(d ?? DateTime.now());
  String get pseudo => (Stock.lire('kopo-pseudo') as String?) ?? '';
  Map<String, dynamic>? get compte => Api.compte?['compte'] is Map ? (Api.compte!['compte'] as Map).cast<String, dynamic>() : null;
  bool get enLigne => Api.jeton != null;
  bool get avecGoogle => compte?['google'] == true;
  int get solde => (compte?['solde'] as num?)?.toInt() ?? 0;
  bool get sansAnim => prefs['animations'] == 'reduites';
  static String formatPieces(num n) {
    final s = n.round().abs().toString();
    final b = StringBuffer();
    for (var i = 0; i < s.length; i++) { if (i > 0 && (s.length - i) % 3 == 0) b.write(' '); b.write(s[i]); }
    return (n < 0 ? '-' : '') + b.toString();
  }
  String nomDe(Vue v, Object? id) {
    for (final j in (v['joueurs'] as List? ?? [])) { if (j['id'] == id) return (j['nom'] ?? '?').toString(); }
    return '?';
  }
  static String nettoyerPseudo(String p, [bool enCours = false]) {
    var t = p.replaceFirst(RegExp(r'^\s+'), '');
    if (!enCours) t = t.trim();
    return t.replaceAll(RegExp(r'\s+'), '_').replaceAll(RegExp(r'[^\p{L}\p{N}_.\-]', unicode: true), '');
  }
  String nouveauCode() { final r = math.Random(); return List.generate(4, (_) => lettresCode[r.nextInt(lettresCode.length)]).join(); }

  // Une pastille en bas de l'écran (en haut pendant une partie) : succès = vert, alerte = ambre, échec = rouge, info = neutre.
  /// L'hôte éliminé a laissé la main, ou l'hôte parti (déconnecté) l'a perdue : toute la table le sait (comme sur le site).
  void _toastNouvelHote(Vue? avant, Vue v) {
    if (avant == null || avant['code'] != v['code'] || avant['hote'] == v['hote']) return;
    final joueurs = (v['joueurs'] as List?) ?? const [];
    final parti = avant['hote'] != v['moi'] && !joueurs.any((j) => j is Map && j['id'] == avant['hote'] && j['connecte'] != false);
    if (parti) {
      if (v['hote'] == v['moi']) { toast("${nomDe(avant, avant['hote'])} n'est plus là : tu es l'hôte.", Niv.succes); }
      else { toast("${nomDe(avant, avant['hote'])} n'est plus là : ${nomDe(v, v['hote'])} est maintenant l'hôte."); }
      return;
    }
    if (v['etat'] == 'salon') return;
    if (!((v['elimines'] as List?) ?? const []).contains(avant['hote'])) return;
    if (v['hote'] == v['moi']) { toast("${nomDe(v, avant['hote'])} te passe la main : tu es l'hôte.", Niv.succes); }
    else if (avant['hote'] == v['moi']) { toast("${nomDe(v, v['hote'])} est maintenant l'hôte."); }
    else { toast('${nomDe(v, avant['hote'])} passe la main à ${nomDe(v, v['hote'])}.'); }
  }

  void toast(String t, [Niv niveau = Niv.info]) {
    toastTexte = t;
    toastNiveau = niveau;
    _minuteurToast?.cancel();
    _minuteurToast = Timer(Duration(milliseconds: (t.length * 60).clamp(3500, 6000)), () { toastTexte = null; maj(); });
    maj();
  }
  void vibrer([int ms = 60]) { if (prefs['vibrations'] == true) { ms > 80 ? HapticFeedback.mediumImpact() : HapticFeedback.lightImpact(); } }

  void ouvrirFenetre(WidgetBuilder b, [String type = '']) { fenetre = b; fenetreType = type; maj(); }
  void fermerFenetre() { if (fenetre == null) return; fenetre = null; fenetreType = ''; maj(); }
  bool get chatOuvert => fenetre != null && fenetreType == 'chat';

  /// Annonce du micro aux non-abonnés : en créant ou en rejoignant une table en ligne, 10 fois au plus sur ce téléphone.
  static const annoncesMicro = 10;
  bool _annoncerMicro = false;
  void annoncerMicro() {
    if (vue == null || fenetre != null || Api.sansVitrinePlus) return; // pas par-dessus une autre fenêtre ; jamais dans la version App Store
    final n = (Stock.lire('kopo-annonce-micro') as num?)?.toInt() ?? 0;
    if (n >= annoncesMicro) return;
    Stock.ecrire('kopo-annonce-micro', n + 1);
    vocal.annoncer?.call();
  }

  void bulle(String? joueur, String texte, {String? icone, String cls = '', int delai = 0, int duree = 1700}) {
    if (sansAnim || joueur == null) return;
    _ajouterEffet(Effet('bulle', joueur: joueur, texte: texte, icone: icone, cls: cls, delai: delai, duree: duree));
  }
  void tampon(String texte, [String? sous]) {
    if (sansAnim) return;
    _ajouterEffet(Effet('tampon', texte: texte, sous: sous, duree: 1900));
  }
  /// Les bulles, tampons et stickers ne redessinent que leur calque (CalqueEffets), pas tout l'écran.
  final versionEffets = ValueNotifier(0);
  void _ajouterEffet(Effet e) {
    effets.add(e);
    Timer(Duration(milliseconds: e.delai + e.duree + 100), () { if (effets.remove(e)) versionEffets.value++; });
    versionEffets.value++;
  }

  // ---------------------------------------------------------------- réglages
  void chargerPrefs() {
    final p = Stock.lire('kopo-prefs');
    prefs = Map.of(prefsDefaut);
    if (p is Map) prefs.addAll(p.cast<String, dynamic>());
    // Petit téléphone : on passe une fois en animations réduites (le joueur peut les remettre dans Paramètres).
    if (Appareil.petit && prefs['legerAuto'] == null) { prefs['animations'] = 'reduites'; prefs['legerAuto'] = 1; Stock.ecrire('kopo-prefs', prefs); }
    // La musique des menus était coupée par défaut : on l'allume une fois pour tous (le joueur peut la recouper).
    if (prefs['musiqueMenus'] == null) { prefs['musique'] = true; prefs['musiqueMenus'] = 1; Stock.ecrire('kopo-prefs', prefs); }
    appliquerPrefs();
  }
  void enregistrerPrefs() { Stock.ecrire('kopo-prefs', prefs); appliquerPrefs(); maj(); }
  void appliquerPrefs() {
    Couleurs4.actif = prefs['quatreCouleurs'] == true;
    OmbresCartes.legeres = sansAnim;
    Sons.regler(effets: prefs['effetsSonores'] == true, musique: prefs['musique'] == true);
    // « Couper le micro des autres » (Paramètres ou en-tête de la partie) : tout de suite, pour moi seul.
    if (vocal.sonCoupe != (prefs['sonAutresCoupe'] == true)) { vocal.sonCoupe = prefs['sonAutresCoupe'] == true; vocal.appliquerSon(); }
  }

  // ---------------------------------------------------------------- profil (XP, missions…) sur le téléphone
  Profil lireProfil() {
    final p = Stock.lire('kopo-profil');
    if (p is! Map) return {'version': 1, 'bareme': R.bareme};
    final q = p.cast<String, dynamic>();
    if (R.convertirXp(q)) Stock.ecrire('kopo-profil', q);
    return q;
  }
  void ecrireProfil(Profil p) { Stock.ecrire('kopo-profil', p); appliquerCollection(p); }
  void appliquerCollection([Profil? p]) {
    p ??= lireProfil();
    final c = R.collection(p);
    final eq = (c['equipes'] as Map?) ?? {};
    DosActuel.id = (eq['dos'] as String?) ?? 'dos-laiton';
    maj();
  }
  String get avatarEquipe => ((R.collection(lireProfil())['equipes'] as Map?)?['avatar'] as String?) ?? 'av-laiton';
  bool get pointMissions {
    final p = lireProfil(), j = jourLocal();
    return !(p['missions'] is Map && p['missions']['vuLe'] == j) || R.aEncaisser(p, j) > 0;
  }
  void sauvegarderProfil() {
    if (!enLigne) return;
    _tSauvegarde?.cancel();
    _tSauvegarde = Timer(const Duration(milliseconds: 1500), () {
      final p = lireProfil();
      if ((p['xp'] ?? 0) == 0 && p['premierePartie'] == null) return;
      final copie = Map<String, dynamic>.of(p);
      final rv = p['rivaux'];
      if (rv is Map && rv.length > 150) {
        final ids = rv.keys.toList()..sort((a, b) => ((rv[b]['vuLe'] ?? '') as String).compareTo((rv[a]['vuLe'] ?? '') as String));
        copie['rivaux'] = {for (final id in ids.take(150)) id: rv[id]};
      }
      Api.put('/profil', {'profil': copie}).catchError((_) => null);
    });
  }
  Future<void> restaurerProfil() async {
    if (!enLigne) return;
    try {
      final r = await Api.get('/profil');
      final p = lireProfil();
      if (r is Map && r['profil'] != null && R.fusionnerProfils(p, r['profil'], 'max')) {
        ecrireProfil(p);
        toast('Ton niveau et tes statistiques ont été récupérés.', Niv.succes);
      }
    } catch (_) {}
    sauvegarderProfil();
  }
  void crediterEnLigne(String motif, int montant, String ref) {
    if (!enLigne || montant <= 0) return;
    Api.post('/recompense', {'motif': motif, 'montant': montant, 'ref': ref}).then((r) { if (r is Map && r['ok'] == true) soldeServeur(r['solde']); }).catchError((_) => null);
  }
  void soldeServeur(Object? n) {
    if (n is! num) return;
    final c = Api.compte; if (c == null) return;
    c['compte'] = {...?(c['compte'] as Map?)?.cast<String, dynamic>(), 'solde': n};
    Stock.ecrire('kopo-compte-serveur', c);
    maj();
  }

  // ---------------------------------------------------------------- compte
  Future<Map<String, dynamic>> compteServeur(String nom) async {
    var c = Api.compte;
    if (c == null) {
      final j = await Api.appel('/invite', methode: 'POST', corps: {'pseudo': nom}, sansJeton: true);
      c = {'serveur': Api.serveur, 'jeton': j['jeton'], 'compte': j['compte']};
      Stock.ecrire('kopo-compte-serveur', c);
      adopterPseudo(j['compte']?['pseudo'] as String?, true);
      relireConfig();
    } else {
      adopterPseudo(c['compte']?['pseudo'] as String?, false);
    }
    return c;
  }
  void adopterPseudo(String? p, bool aLaCreation) {
    if (p == null || p == Stock.lire('kopo-pseudo')) return;
    final avant = Stock.lire('kopo-pseudo') as String?;
    Stock.ecrire('kopo-pseudo', p);
    if (avant != null && avant.toLowerCase() != p.toLowerCase()) toast(aLaCreation ? '« $avant » était déjà pris : ton pseudo est $p.' : 'Ton pseudo en ligne est $p.', Niv.alerte);
    maj();
  }
  Future<Map<String, dynamic>?>? _compteEnCours;
  Future<Map<String, dynamic>?> assurerCompte() {
    return _compteEnCours ??= () async {
      try {
        if (!enLigne) { if (pseudo.isEmpty) return null; await compteServeur(pseudo); }
        final j = await Api.get('/moi');
        final c = Api.compte;
        if (c != null) { c['compte'] = j['compte']; Stock.ecrire('kopo-compte-serveur', c); adopterPseudo(j['compte']?['pseudo'] as String?, false); }
        maj();
        return Api.compte;
      } on ErreurApi catch (e) {
        if (e.statut == 401) { Stock.effacer('kopo-compte-serveur'); }
        return Api.compte;
      } catch (_) {
        return Api.compte;
      } finally {
        Timer.run(() => _compteEnCours = null);
      }
    }();
  }
  Future<bool> compteEnLigneOuCreer() async { if (!enLigne) { if (pseudo.isEmpty) return false; await compteServeur(pseudo); } return true; }

  /// Le pseudo choisi, ou null (avec un message) s'il n'y en a pas encore.
  String? lirePseudo() {
    final p = nettoyerPseudo(pseudo);
    if (p.length >= 3) return p;
    toast("Choisis d'abord ton pseudo.", Niv.alerte);
    return null;
  }

  // ---------------------------------------------------------------- config du serveur
  Future<Map<String, dynamic>?> lireConfig() async {
    if (config != null) return config;
    await relireConfig();
    return config;
  }
  Future<void> relireConfig() async {
    try {
      final c = await Api.appel('/config', sansJeton: true, delai: const Duration(seconds: 70));
      if (c is Map) {
        config = c.cast<String, dynamic>();
        if (c.containsKey('fleuveLance')) Stock.ecrire('kopo-fleuve-lance', c['fleuveLance']);
        // Écran de chargement de l'admin, pour l'ouverture suivante (null = l'écran habituel).
        if (c.containsKey('splash')) { if (c['splash'] is Map) { Stock.ecrire('kopo-splash', c['splash']); } else { Stock.effacer('kopo-splash'); } }
        messagesServeur();
        maj();
      }
    } catch (_) {}
    if (config == null) _reessayerConfig();
  }
  /// Configuration pas reçue (serveur qui redémarre) : on réessaie toutes les 10 s jusqu'à l'avoir, puis l'accueil se remet à jour.
  Timer? _tReessaiConfig;
  void _reessayerConfig() {
    _tReessaiConfig ??= Timer(const Duration(seconds: 10), () async {
      _tReessaiConfig = null;
      await relireConfig();
      if (config != null && enLigne) majCartesCompetition();
    });
  }
  bool annonceOuverte = false;
  void messagesServeur() {
    final cfg = config; if (cfg == null) return;
    if (cfg['miseAJour'] == true) {
      final m = cfg['mobile'];
      miseAJourStore = m is Map && m[Api.plateforme] is Map ? m[Api.plateforme]['store'] as String? : null;
      miseAJourStore ??= '';
    }
    final maint = cfg['maintenance'];
    if (maint is String && maint.trim().isNotEmpty) { _tConfig ??= Timer.periodic(const Duration(seconds: 30), (_) => relireConfig()); }
    else { _tConfig?.cancel(); _tConfig = null; }
    final annonce = cfg['annonce'] is String ? (cfg['annonce'] as String).trim() : '';
    if (annonce.isNotEmpty && Stock.lire('kopo-annonce-vue') != annonce) annonceOuverte = true;
    maj();
  }
  String? get maintenance { final m = config?['maintenance']; return m is String && m.trim().isNotEmpty ? m : null; }
  List<String> get messagesChat { final m = config?['messages']; return m is List && m.isNotEmpty ? m.map((e) => e.toString()).toList() : reactions; }

  String etatJeu(String jeu) => ((config?['jeux'] as Map?)?[jeu] as String?) ?? 'ouvert';
  List<String> get jeuxVisibles { final l = ['kopo', 'inter8'].where((j) => etatJeu(j) != 'ferme').toList(); return l.isEmpty ? ['kopo'] : l; }
  String get jeu { final l = jeuxVisibles, j = Stock.lire('kopo-jeu'); return l.contains(j) ? j as String : l.first; }
  set jeu(String j) { Stock.ecrire('kopo-jeu', j); maj(); }

  // Tables à mise
  Map? get tablesMise => config?['tables'] is Map ? config!['tables'] as Map : null;
  int get miseJoueursMin => ((config?['miseJoueursMin'] as num?) ?? 3).toInt();
  int seuilMise(String n) => (((tablesMise?[n] as num?) ?? 0) * ((config?['deblocage'] as num?) ?? 10)).toInt();
  String? get miseActive {
    final t = tablesMise, n = Stock.lire('kopo-mise');
    return t != null && n is String && ((t[n] as num?) ?? 0) > 0 && solde >= seuilMise(n) ? n : null;
  }

  // Robots
  String get niveauRobots { final n = Stock.lire('kopo-niveau-robots'); return niveauxRobots.contains(n) ? n as String : 'normaux'; }
  int get monNiveau => R.niveauDe(lireProfil()['xp'] as num? ?? 0).niveau;
  String get styleInter => Stock.lire('kopo-inter8-style') == 'delire' ? 'delire' : 'simple';
  bool get jRetourInter { final j = Stock.lire('kopo-inter8-jretour'); return j != null ? j == 'oui' : styleInter == 'delire'; }
  void ecrireJRetour(bool oui) => Stock.ecrire('kopo-inter8-jretour', oui ? 'oui' : 'non');
  // Mode Cahier (comptage des points) : formule et total d'élimination, gardés sur le téléphone, comme sur le site.
  // Les deux montants proposés viennent de Pilotage (/api/config, cahierTotaux), sinon 500 et 1000.
  static const totauxCahierDefaut = [500, 1000];
  static List<int> totauxValides(Object? t) {
    if (t is List && t.length == 2 && t.every((x) => x is num && x > 0) && (t[0] as num) < (t[1] as num)) return [for (final x in t) (x as num).toInt()];
    return totauxCahierDefaut;
  }
  List<int> get totauxCahier => totauxValides(config?['cahierTotaux']);
  /// Montant demandé → montant retenu, comme le serveur : un des montants proposés tel quel, sinon 500 ou 1000
  /// deviennent le petit ou le grand montant, sinon null.
  static int? totalCahierPour(List<int> totaux, int? t) {
    if (t == null) return null;
    if (totaux.contains(t)) return t;
    final i = totauxCahierDefaut.indexOf(t);
    return i >= 0 ? totaux[i] : null;
  }
  /// Boutons « Partie normale · Cahier petit · Cahier grand » (montants de Pilotage, ou ceux du salon s'ils sont donnés).
  List<(String, String)> formulesInter([Object? totauxSalon]) {
    final t = totauxSalon == null ? totauxCahier : totauxValides(totauxSalon);
    return [('normale', 'Partie normale'), for (final x in t) ('$x', 'Cahier $x')];
  }
  String get formuleInter => Stock.lire('kopo-inter8-formule') == 'cahier' ? 'cahier' : 'normale';
  int get totalInter => totalCahierPour(totauxCahier, int.tryParse('${Stock.lire('kopo-inter8-total')}')) ?? totauxCahier.first;
  void ecrireFormule(String formule, [int? total]) { Stock.ecrire('kopo-inter8-formule', formule); if (total != null) Stock.ecrire('kopo-inter8-total', total); }
  /// Valeur du bouton choisi : 'normale', ou le montant ('500', '1000'…).
  String get valeurFormule => formuleInter == 'cahier' ? '$totalInter' : 'normale';
  void choisirFormule(String v) => v == 'normale' ? ecrireFormule('normale') : ecrireFormule('cahier', int.parse(v));
  Map<String, dynamic> reglagesStyleInter(String mode) => {'mode': mode, 'jRetour': jRetourInter, 'formule': formuleInter, 'total': totalInter};

  // ---------------------------------------------------------------- démarrage
  Future<void> demarrer() async {
    chargerPrefs();
    bloques = {...((Stock.lire('kopo-bloques') as List?) ?? []).map((e) => e.toString())};
    vocal.coupes..clear()..addAll(((Stock.lire('kopo-micros-coupes') as List?) ?? const []).map((e) => e.toString()));
    suivi = null;
    Api.surMiseAJour = (store) { miseAJourStore = store ?? ''; maj(); };
    splashAttente = false; _splashPret = false;
    _splash(74, 'Préparation de la table…');
    final debut = DateTime.now();
    final pret = Completer<bool>();
    relireConfig().then((_) {
      if (!pret.isCompleted) pret.complete(true);
      // Pendant la fin du splash, l'accueil se prépare déjà (le Fleuve, les amis) : il s'affiche rempli.
      if (enLigne) majCartesCompetition();
    });
    _splash(82, 'Connexion au serveur…');
    var ok = await Future.any([pret.future, Future.delayed(const Duration(milliseconds: 2500), () => false)]);
    if (!ok && ecran == 'splash') {
      _splash(86, 'Réveil du serveur, un instant…');
      splashAttente = true; maj();
      ok = await Future.any([pret.future, Future.delayed(const Duration(milliseconds: 9500), () => false)]);
    }
    if (ecran != 'splash') return;
    _splashPret = ok;
    _splash(100, 'Prêt !');
    // Au moins ~1,3 s, ou la durée réglée dans le tableau de bord pour un écran à thème (un toucher le passe).
    final duree = splashPerso?['duree'];
    final minimum = math.max(1300, (duree is num ? duree.clamp(0, 8) : 0) * 1000).toInt();
    final reste = minimum - DateTime.now().difference(debut).inMilliseconds;
    if (reste > 600) { splashAttente = true; maj(); }
    await Future.delayed(Duration(milliseconds: math.max(400, reste)));
    finirSplash(!ok);
  }
  /// Écran de chargement choisi dans le tableau de bord (gardé par la dernière config), s'il est dans ses dates.
  Map? get splashPerso => splashValide(Stock.lire('kopo-splash'), DateTime.now());
  bool _splashPret = false;
  /// Toucher pendant le splash (serveur qui se réveille, ou écran à thème) : on passe à l'accueil.
  void passerSplash() => finirSplash(!_splashPret);
  void _splash(double p, String t) { splash = p; splashEtat = t; maj(); }
  void finirSplash(bool reveil) {
    if (ecran != 'splash') return;
    if (reveil) toast('Le serveur se réveille encore : les parties en ligne seront prêtes dans un instant.', Niv.alerte);
    _apresSplash();
  }
  void _apresSplash() {
    _tEnLigne ??= Timer.periodic(const Duration(seconds: 8), (_) => lireEnLigneServeur());
    lireEnLigneServeur();
    _tNotifs ??= Timer.periodic(const Duration(seconds: 15), (_) => lireNotifications());
    Timer(const Duration(seconds: 6), lireNotifications);
    _tCompet ??= Timer.periodic(const Duration(seconds: 60), (_) { if (ecran == 'accueil') majCartesCompetition(); });
    Timer(const Duration(milliseconds: 1500), restaurerProfil);
    Timer(const Duration(milliseconds: 1500), majOngletLigue);
    Timer(const Duration(milliseconds: 2500), synchroCollection);
    majBloques();
    final s = Stock.lire('kopo-session');
    if (s is Map && s['role'] == 'serveur' && s['code'] != null) {
      entrerServeur((s['nom'] ?? pseudo).toString(), {'reconnexion': s['jetonReco'], 'code': s['code'], 'taille': s['taille']});
      return;
    }
    Stock.effacer('kopo-session');
    afficherAccueil(premiere: true);
  }

  bool get bienvenueAFaire => Stock.lire('kopo-entree') == null && Stock.lire('kopo-pseudo') == null;

  void afficherAccueil({bool premiere = false}) {
    ecran = 'accueil';
    maj();
    Timer(const Duration(milliseconds: 1500), verifierRemiseAFlot);
    if (Stock.lire('kopo-entree') == null) {
      if (Stock.lire('kopo-pseudo') != null) { Stock.ecrire('kopo-entree', 'invite'); }
      else { ecran = 'bienvenue'; maj(); return; }
    }
    assurerCompte();
    Timer(const Duration(milliseconds: 800), majCartesCompetition);
    if (premiere) Timer(const Duration(milliseconds: 1600), () { if (ecran != 'accueil' || fenetre != null) return; if (!bonusDuJourServeur()) suiteAccueil(); });
  }

  /// Après le bonus : la nouveauté, le tutoriel la toute première fois, sinon le cadeau de bienvenue du jour.
  void Function()? suiteAccueilUi; // branché par l'interface (fenêtres)
  void suiteAccueil() { if (ecran != 'accueil' || fenetre != null) return; suiteAccueilUi?.call(); }
  void Function(Map b)? fenetrePiecesUi;
  Future<void> Function()? cadeauFondateurUi;

  bool bonusDuJourServeur() {
    final auj = DateTime.now().toUtc().toIso8601String().substring(0, 10);
    final info = (Stock.lire('kopo-bonus-serveur') as Map?) ?? {};
    if (info['jour'] == auj || pseudo.isEmpty) return false;
    () async {
      Map? b;
      try {
        if (await assurerCompte() != null) {
          await cadeauFondateurUi?.call();
          b = await Api.post('/bonus-du-jour') as Map?;
          Stock.ecrire('kopo-bonus-serveur', {'jour': auj, 'serie': b?['serie'] ?? 0, 'jokerLibre': b?['dejaPris'] == true ? info['jokerLibre'] != false : b?['jokerLibre'] != false});
        }
      } catch (_) { b = null; }
      if (ecran != 'accueil' || fenetre != null) return;
      if (b != null && b['dejaPris'] != true) { soldeServeur(b['solde']); fenetrePiecesUi?.call(b); }
      else { suiteAccueil(); }
    }();
    return true;
  }

  Future<void> verifierRemiseAFlot() async {
    final cfg = config;
    if (!enLigne || cfg == null || cfg['remiseAFlot'] is! num || solde >= (cfg['remiseAFlot'] as num)) return;
    if (ecran != 'accueil' || Stock.lire('kopo-remise-a-flot') == jourLocal()) return;
    try {
      final r = await Api.post('/remise-a-flot');
      Stock.ecrire('kopo-remise-a-flot', jourLocal());
      if (r is Map && r['ok'] == true) {
        soldeServeur(r['solde']);
        toast('Remise à flot : ton solde remonte à ${formatPieces(r['solde'] as num)} pièces (une fois par jour).', Niv.succes);
      }
    } catch (_) {}
  }

  Future<void> lireEnLigneServeur() async {
    // Pendant une partie, personne ne voit ce compteur : pas d'appel au serveur ni d'écran reconstruit toutes les 8 s.
    if (ecran == 'partie' || ecran == 'connexion') return;
    try {
      // ?moi= : ce joueur regarde l'accueil, il compte « en ligne » (son id de compte, comme à table, pour ne compter qu'une fois).
      final moi = compte?['id'] ?? idAccueil;
      final j = await Api.appel('/en-ligne?moi=${Uri.encodeQueryComponent('$moi')}', sansJeton: true, delai: const Duration(seconds: 20));
      final n = (j['joueurs'] as num?)?.toInt() ?? 0;
      final salles = ((j['sallesOuvertes'] as List?) ?? []).map((e) => (e as Map).cast<String, dynamic>()).where((x) => tailles.contains(x['taille'])).toList();
      final change = n != joueursEnLigne || jsonEncode(salles) != jsonEncode(sallesOuvertes);
      joueursEnLigne = n;
      sallesOuvertes = salles;
      if (change) maj(); // rien de neuf : on ne reconstruit pas l'écran
    } catch (_) {}
  }
  /// Id de cet appareil pour le compteur « en ligne », tant qu'il n'a pas de compte.
  String get idAccueil {
    final v = Stock.lire('kopo-id');
    if (v is String && v.length >= 4) return v;
    final r = math.Random.secure();
    final id = List.generate(16, (_) => 'abcdefghijklmnopqrstuvwxyz0123456789'[r.nextInt(36)]).join();
    Stock.ecrire('kopo-id', id);
    return id;
  }
  int get nbEnLigne => math.max(1, joueursEnLigne);
  List<Map<String, dynamic>> ouvertes(int taille) => sallesOuvertes
      .where((x) => (x['jeu'] ?? 'kopo') == jeu && x['taille'] == taille && (x['joueurs'] as num) < (x['taille'] as num) && (x['mise'] ?? null) == miseActive)
      .toList()
    ..sort((a, b) => (b['joueurs'] as num).compareTo(a['joueurs'] as num));

  /// Le Fleuve est lancé : la Bande et le Match du jour ont disparu, le parcours de saison aussi.
  /// Tant que la configuration n'est pas arrivée (serveur lent ou qui redémarre), on garde ce que le serveur a dit
  /// la dernière fois : sinon les anciennes cartes reviennent et le Fleuve disparaît.
  bool get fleuveLance => (config != null ? config!['fleuveLance'] : Stock.lire('kopo-fleuve-lance')) != null;
  /// Cartes de l'accueil. Les lectures partent en même temps ; un second appel pendant une lecture la reprend.
  Future<void>? _competEnCours;
  Future<void> majCartesCompetition() => _competEnCours ??= _majCartesCompetition().whenComplete(() => _competEnCours = null);
  Future<void> _majCartesCompetition() async {
    if (!enLigne) return;
    if (fleuveLance) { etatJour = null; etatBandes = null; pointJour = false; }
    await Future.wait([
      if (!fleuveLance) () async {
        try {
          final e = etatJour = (await Api.get('/match-jour') as Map).cast<String, dynamic>();
          pointJour = e['actif'] == true && !(e['moi'] is Map && e['moi']['fini'] == true);
        } catch (_) {}
      }(),
      if (!fleuveLance) () async { try { etatBandes = (await Api.get('/bandes') as Map).cast<String, dynamic>(); } catch (_) {} }(),
      majFleuve(),
      () async { try { final a = await Api.get('/amis') as List; amisEnLigne = a.where((x) => x['en_ligne'] == true).length; } catch (_) {} }(),
    ]);
    maj();
  }
  /// Le Fleuve : on ne demande l'état que s'il n'est pas fermé à tous (réglage de l'admin, dans /config).
  Future<void> majFleuve() async {
    final f = config?['fleuve'];
    if (enLigne && config == null) { // configuration pas encore là : on garde la carte d'avant, sans l'effacer
      if (_etatFleuve == null) { final g = etatFleuveGarde(); if (g != null) { _etatFleuve = g; maj(); } }
      return;
    }
    if (!enLigne || f == null || f == 'ferme') { if (_etatFleuve != null) etatFleuve = null; return; }
    if (_etatFleuve == null) { final g = etatFleuveGarde(); if (g != null) { etatFleuve = g; reglerMissionsFleuve(); maj(); } } // tout de suite, avant le serveur
    try { etatFleuve = await lireEtatFleuve(); } catch (_) {}
    reglerMissionsFleuve();
  }
  /// Missions du jour : celles qui visent le Fleuve ne sont tirées que pour un fleuve ouvert et publié.
  void reglerMissionsFleuve() {
    final e = etatFleuve, o = <String, bool>{};
    if (e != null && e['ouvert'] == true && e['google'] == true) {
      for (final k in ((e['fleuves'] as Map?) ?? {}).keys) { o[k.toString()] = ((e['fleuves'][k]['publiees'] as num?) ?? 0) > 0; }
    }
    R.reglerFleuve(o);
  }
  Future<void> majOngletLigue() async {
    if (!enLigne) return;
    try {
      final L = await Api.get('/ligue');
      pointLigue = L['recompense'] != null;
      final m = L['moi'];
      ligueResume = ((m['parties'] ?? 0) > 0 ? '${nomsDivisions[m['division']]} · ${m['points']} pts' : 'Saison classée') + (L['saison'] != null ? ' · ${resteSaison(L['saison']['fin'].toString()).replaceFirst('fin dans ', 'encore ')}' : '');
      maj();
    } catch (_) {}
  }
  static String resteSaison(String fin) {
    final ms = DateTime.parse(fin).difference(DateTime.now()).inMilliseconds;
    if (ms <= 0) return 'se termine maintenant';
    final j = ms ~/ 86400000, h = (ms % 86400000) ~/ 3600000;
    return j >= 1 ? 'fin dans $j j $h h' : 'fin dans $h h ${(ms % 3600000) ~/ 60000} min';
  }
  Future<void> majBloques() async {
    if (!enLigne) return;
    try { bloques = {...(await Api.get('/bloques') as List).map((b) => b['id'].toString())}; Stock.ecrire('kopo-bloques', bloques.toList()); } catch (_) {}
  }
  Future<void> synchroCollection() async {
    if (!enLigne) return;
    try {
      await chargerCatalogue();
      final c = await Api.get('/collection');
      final p = lireProfil(), col = R.collection(p);
      var change = false;
      for (final id in (c['possedes'] as List? ?? [])) {
        final possedes = col['possedes'] as List;
        if (R.objets.containsKey(id) && !possedes.contains(id)) { possedes.add(id); change = true; }
      }
      if (change) ecrireProfil(p);
    } catch (_) {}
  }
  final objetsServeur = <String, Map>{};
  void objetDuServeur(Map o) {
    objetsServeur[o['id']] = o;
    final d = o['prix'] != null ? '${formatPieces(o['prix'] as num)} pièces' : o['collection'] == 'parrainage' ? 'Parrainage' : 'Parcours de saison';
    R.objets[o['id'] as String] = {'d': d, ...?R.objets[o['id']], 'type': o['type'], 'nom': o['nom'], if (o['ville'] == true) 'ville': true};
  }
  Future<void> chargerCatalogue() async {
    if (objetsServeur.isNotEmpty) return;
    try { final b = await Api.get('/boutique'); for (final o in (b['objets'] as List)) { objetDuServeur(o as Map); } } catch (_) {}
  }
  void synchroEquiper(String id) { if (enLigne) Api.post('/collection/equiper', {'objet': id}).catchError((_) => null); }

  // Notifications du jeu, une à la fois. Celles qui demandent une action (invitation, demande d'ami, rappel de la Bande)
  // ouvrent une fenêtre, sur l'accueil seulement. Les autres (rivalité, cadeau, parrainage, résultat de la Bande,
  // ami accepté) sont une pastille, partout, même en partie.
  void Function(Map a)? notificationUi;
  static bool notifEnFenetre(Map a) {
    final d = (a['donnees'] as Map?) ?? const {};
    bool vrai(Object? v) => v != null && v != false;
    return a['type'] == 'invitation' || (a['type'] == 'ami' && !vrai(d['accepte'])) || (a['type'] == 'bande' && d['rappel'] == true);
  }
  void pastilleNotification(Map a) {
    final d = (a['donnees'] as Map?) ?? const {};
    final texte = a['texte'].toString();
    switch (a['type']) {
      case 'cadeau' when d['abonnement'] == 'rappel': // fin de Kopo+ demain : un rappel, pas un cadeau
        toast(texte, Niv.alerte);
      case 'cadeau':
        final n = ((d['stickers'] as List?) ?? const []).map((e) => e.toString()).where(Stickers.connu).length;
        stickers = null; // relu à la prochaine ouverture du chat
        toast("Cadeau de l'équipe Masano${d['message'] != null ? ' : ${d['message']}' : ''}${n > 0 ? ' ($n sticker${n > 1 ? 's' : ''} à envoyer depuis le chat)' : ''}", Niv.succes);
      case 'parrainage':
        Api.get('/moi').then((m) => soldeServeur(m['compte']['solde'])).catchError((_) => null);
        toast('$texte${d['titre'] != null ? ' « ${d['titre']} »' : ''}', Niv.succes);
      case 'bande':
        Api.get('/moi').then((m) => soldeServeur(m['compte']['solde'])).catchError((_) => null);
        toast(texte);
      case 'ami':
        toast(texte, Niv.succes);
      case 'fleuve': // un ami t'a dépassé, gagnant de la course de la semaine
        if (d['course'] == true) Api.get('/moi').then((m) => soldeServeur(m['compte']['solde'])).catchError((_) => null);
        majFleuve().then((_) => maj());
        toast(texte, d['course'] == true ? Niv.succes : Niv.info);
      default:
        toast(texte); // rivalité
    }
  }
  Future<void> lireNotifications() async {
    bool surAccueil() => ecran == 'accueil' && fenetre == null;
    if (!enLigne || (!surAccueil() && toastTexte != null)) return;
    Map n;
    try { n = await Api.get('/notifications') as Map; } catch (_) { return; }
    if (n['demandesAmi'] is num) { demandesAmi = (n['demandesAmi'] as num).toInt(); maj(); }
    final liste = ((n['liste'] as List?) ?? []).cast<Map>();
    final nonLues = liste.where((x) => x['lue'] != true && !_notifsVues.contains(x['id'].toString()) && (surAccueil() || !notifEnFenetre(x))).toList().reversed.toList();
    bool recente(Map x) => DateTime.now().difference(DateTime.parse(x['cree_le'].toString())).inMinutes < 10;
    Map? a;
    for (final x in nonLues) { if (x['type'] == 'invitation' && recente(x)) { a = x; break; } }
    a ??= nonLues.isEmpty ? null : nonLues.first;
    if (a == null || (notifEnFenetre(a) && !surAccueil())) return;
    _notifsVues.add(a['id'].toString());
    Api.post('/notifications/lues', {'ids': [a['id']]}).catchError((_) => null);
    if (!notifEnFenetre(a)) { pastilleNotification(a); Timer(const Duration(milliseconds: 4500), lireNotifications); return; }
    if (a['type'] == 'invitation' && !recente(a)) { lireNotifications(); return; }
    notificationUi?.call(a);
  }

  // ---------------------------------------------------------------- salles de jeu
  // Sur le web, le matchmaking Colyseus refuse les en-têtes personnalisés (CORS) : on ne l'envoie qu'en natif.
  MasanoServeur get _serveur => MasanoServeur(Api.serveur, entetes: kIsWeb ? const {} : Api.entetes);
  void Function()? exigerGoogleUi; // ouvre la fenêtre « Jouer en ligne : connecte-toi avec Google »
  bool exigerGoogle() {
    if (avecGoogle) return false;
    if (config?['google'] == null) return false;
    exigerGoogleUi?.call();
    return true;
  }

  /// facon : {creer, jeu, mode, jRetour} | {code} | {taille, mise, jeu} | {reconnexion, code, taille} | {matchJour} | {fleuve, numero} | {robots...}
  Future<void> entrerServeur(String nom, Map<String, dynamic> facon) async {
    if (facon['reconnexion'] == null && facon['matchJour'] == null && facon['fleuve'] == null && facon['robots'] == null && exigerGoogle()) return;
    final mises = {for (final m in niveauxMise) m.$1: m.$2};
    afficherConnexion(facon['fleuve'] != null
        ? "Mise à l'eau de la pirogue…"
        : facon['matchJour'] != null
        ? 'Préparation du Match du jour…'
        : facon['robots'] != null
            ? 'Préparation de la table…'
            : facon['taille'] != null && facon['code'] == null
                ? "Recherche d'une ${facon['mise'] != null ? 'table ${mises[facon['mise']]}' : 'salle'} de ${facon['taille']}…"
                : facon['code'] != null
                    ? 'Connexion à la partie ${facon['code']}…'
                    : 'Ouverture de la partie…');
    final reveil = Timer(const Duration(seconds: 6), () { if (ecran == 'connexion') afficherConnexion("Réveil du serveur, ça peut prendre jusqu'à une minute…"); });
    final debutEssai = DateTime.now().millisecondsSinceEpoch;
    final jeton = Object();
    _client = jeton;
    try {
      final c = await compteServeur(nom);
      final j = c['jeton'] as String;
      final srv = _serveur;
      Salle room;
      if (facon['reconnexion'] != null) {
        try {
          room = await srv.reconnecter(facon['reconnexion'] as String);
        } catch (_) {
          final r = facon['code'] != null ? await srv.reprendre(j, facon['code'] as String) : null;
          if (r == null) throw ErreurSalle(0, 'reconnexion');
          room = r;
        }
      } else if (facon['matchJour'] != null) {
        room = await srv.creer('kopo-jour', {'jeton': j});
      } else if (facon['fleuve'] != null) {
        room = await srv.creer('fleuve', {'jeton': j, 'fleuve': facon['fleuve'], 'numero': facon['numero']});
      } else if (facon['robots'] != null) {
        room = await srv.creer('entrainement', {'jeton': j, ...(facon['robots'] as Map).cast<String, Object?>()});
      } else if (facon['creer'] != null) {
        final inter = facon['jeu'] == 'inter8';
        room = await srv.creer(inter ? 'inter8' : 'kopo', {'jeton': j, 'code': nouveauCode(), if (inter) 'mode': facon['mode'], if (inter) 'jRetour': facon['jRetour'] == true, if (inter) 'formule': facon['formule'], if (inter) 'total': facon['total']});
      } else if (facon['code'] != null) {
        final code = facon['code'] as String;
        final r = await srv.reprendre(j, code);
        if (r != null) {
          room = r;
        } else {
          try { room = await srv.rejoindre('kopo', {'jeton': j, 'code': code}); }
          catch (e) { try { room = await srv.rejoindre('inter8', {'jeton': j, 'code': code}); } catch (_) { rethrow; } }
        }
      } else if (facon['mise'] != null) {
        room = await srv.rejoindreOuCreer(facon['jeu'] == 'inter8' ? 'inter8-mise' : 'kopo-mise', {'jeton': j, 'publique': true, 'taille': facon['taille'], 'mise': facon['mise']});
      } else {
        room = await srv.rejoindreOuCreer(facon['jeu'] == 'inter8' ? 'inter8' : 'kopo', {'jeton': j, 'publique': true, 'taille': facon['taille']});
      }
      reveil.cancel();
      if (_client != jeton) { room.abandonner(); return; }
      _annoncerMicro = facon['reconnexion'] == null && facon['matchJour'] == null && facon['fleuve'] == null && facon['robots'] == null;
      _brancher(room, nom, facon);
    } catch (e) {
      reveil.cancel();
      if (_client != jeton) return;
      if (facon['reconnexion'] != null && facon['code'] != null) { entrerServeur(nom, {'code': facon['code'], 'taille': facon['taille']}); return; }
      // Connexion coupée en route (réseau mobile lent, serveur qui redémarre) : on réessaie deux fois, sans rien dire,
      // en laissant au réseau un peu plus de temps à chaque fois.
      final coupure = e is ErreurSalle && e.coupure;
      final essai = (facon['essai'] as int?) ?? 0;
      final debut = (facon['debut'] as int?) ?? debutEssai;
      if (coupure && essai < 2) {
        await Future.delayed(Duration(milliseconds: essai == 0 ? 1500 : 4000));
        if (_client != jeton) return;
        entrerServeur(nom, {...facon, 'essai': essai + 1, 'debut': debut});
        return;
      }
      if (coupure) {
        // Trois essais ratés : on cherche où ça lâche, pour dire au joueur quoi faire (et le noter au tableau de bord).
        afficherConnexion('Vérification de ta connexion…');
        final texte = await _diagnosticConnexion(e as ErreurSalle, essais: essai + 1, duree: DateTime.now().millisecondsSinceEpoch - debut,
            salle: facon['fleuve'] != null ? 'fleuve' : facon['matchJour'] != null ? 'kopo-jour' : facon['robots'] != null ? 'entrainement' : (facon['jeu'] ?? 'kopo').toString());
        if (_client != jeton) return;
        quitter();
        toast(texte, Niv.echec);
        return;
      }
      // Seuls nos messages (serveur ou appli) s'affichent tels quels, jamais le texte brut d'une exception.
      final m = e is ErreurSalle || e is ErreurApi ? e.toString() : '';
      final texte = RegExp('no rooms found|not found', caseSensitive: false).hasMatch(m)
          ? 'Partie introuvable, ou elle a déjà commencé.'
          : m.contains('locked') ? 'La partie a déjà commencé.' : (m.isEmpty || m == 'reconnexion') ? 'Connexion impossible. Réessaie.' : m;
      if (m.contains('Connecte-toi avec Google')) { quitter(); exigerGoogleUi?.call(); return; }
      if (RegExp('Compte inconnu|Connexion requise').hasMatch(m)) {
        Stock.effacer('kopo-compte-serveur');
        if (facon['retente'] == null) { entrerServeur(nom, {...facon, 'retente': true}); return; }
      }
      quitter();
      toast(texte, Niv.echec);
    }
  }

  // Une partie en ligne n'a pas pu s'ouvrir après trois essais. Le reste de l'appli passe par HTTP, mais une partie a
  // besoin d'une WebSocket, que certains réseaux, VPN ou proxys coupent. Une WebSocket d'essai dit si c'est le cas ;
  // on le dit clairement au joueur et on l'envoie au Journal du tableau de bord (comme le site).
  Future<String> _diagnosticConnexion(ErreurSalle e, {required int essais, required int duree, required String salle}) async {
    final etape = e.etape ?? 'websocket';
    final sonde = etape == 'http' ? null : await _serveur.sondeWebSocket();
    // Détail après la lettre (chemin, code, début du message du serveur) : une capture d'écran du joueur suffit à comprendre.
    final lien = Canal.dernierParHttp ? 'http' : 'ws';
    final m = e.brut ?? (e.message == messageCoupure ? '' : e.message);
    final brut = m.length > 40 ? m.substring(0, 40) : m;
    final ref = '${etape == 'http' ? 'H' : etape == 'refus' ? 'R' : sonde == 'ok' ? 'W1' : 'W0'} · $lien ${e.code}${brut.isEmpty ? '' : ' · $brut'}';
    Api.post('/connexion-ratee', {'etape': etape, 'sonde': sonde, 'lien': lien, 'code': e.code, 'message': m, 'essais': essais, 'duree': duree, 'salle': salle}).catchError((_) => null);
    if (etape == 'http') return 'Connexion au serveur interrompue. Vérifie ton réseau et réessaie. (réf. $ref)';
    if (sonde == 'bloquee') return 'Ton réseau ou ton téléphone bloque les parties en direct. Essaie en Wi-Fi ou coupe le VPN, puis réessaie. (réf. $ref)';
    return "La table n'a pas répondu à temps (réseau lent). Réessaie dans un instant. (réf. $ref)";
  }

  void afficherConnexion(String t) { ecran = 'connexion'; texteConnexion = t; fenetre = null; maj(); }

  void _brancher(Salle room, String nom, Map<String, dynamic> facon) {
    for (final a in _abonnements) { a.cancel(); }
    _abonnements.clear();
    _salle = room;
    _depart = false;
    final moi = Object();
    _client = moi;
    void memoriser(String code) {
      Stock.ecrire('kopo-session', {'code': code, 'role': 'serveur', 'nom': nom, 'taille': facon['taille'], 'jetonReco': room.jetonReconnexion});
    }
    _abonnements.add(room.messages.listen((m) {
      if (_client != moi) return;
      final d = m.valeur;
      switch (m.type) {
        case 'vue':
          bandeau = null;
          final v = (d as Map).cast<String, dynamic>();
          memoriser(v['code'].toString());
          _toastNouvelHote(vue, v);
          afficher(v);
          if (_annoncerMicro) {
            _annoncerMicro = false;
            final me = (v['joueurs'] as List?)?.cast<Map>().where((j) => j['id'] == v['moi']).firstOrNull;
            if (me != null && me['plus'] != true) Timer(const Duration(milliseconds: 1200), annoncerMicro);
          }
        case 'erreur':
          if (actionEnCours) { _finAction(); maj(); }
          toast(d.toString(), Niv.echec);
        case 'solde':
          if (d is Map) soldeServeur(d['solde']);
        case 'mise':
          if (d is Map) toast('Mise de ${formatPieces(d['mise'] as num)} pièces payée. Pot : ${formatPieces(d['pot'] as num)} pièces.');
        case 'pot':
          if (d is Map) toast((d['gain'] as num) > 0 ? 'Tu gagnes ${formatPieces(d['gain'] as num)} pièces du pot !' : 'Pas de part du pot cette fois (${formatPieces(d['pot'] as num)} pièces en jeu).', (d['gain'] as num) > 0 ? Niv.succes : Niv.info);
        case 'classee':
          if (d is Map && d['classee'] == true) toast('Partie classée : tes points de ligue sont en jeu.');
        case 'ligue':
          if (d is Map) { derniereLigue = (recu: DateTime.now(), detail: d); maj(); }
        case 'parcours':
          if (d is Map) { dernierParcours = (recu: DateTime.now(), detail: d); maj(); }
        case 'faceAFace':
          _faceAFace(d);
        case 'adversaires':
          final l = d is List ? d.whereType<Map>().where((j) => j['id'] != null).toList() : <Map>[];
          derniersAdversaires = l.isEmpty ? null : (recu: DateTime.now(), liste: l);
          maj();
        case 'reaction':
          if (d is Map) _reaction(d);
        case 'sticker':
          if (d is Map) _sticker(d);
        case 'stickers':
          if (d is Map) _resteSticker(d);
        case 'vocal':
          if (d is Map) vocal.recevoir(d);
        case 'exclu':
          quitter();
          toast(d?.toString() ?? 'Tu as été exclu de la partie.', Niv.echec);
        case 'matchJour':
          if (d is Map) {
            if (d['fin'] == true) { _depart = true; quitter(); Timer(const Duration(milliseconds: 250), () => resultatMatchJourUi?.call(d)); }
            else if (d['debut'] == true) { toast(d['officiel'] == true ? 'Match du jour n°${d['numero']} : un seul essai, bonne chance !' : 'Entraînement : ce Match ne compte pas.'); }
          }
        // Le Fleuve : au début, l'objectif de l'étape (rappelé en haut de la table) ; à la fin, les étoiles.
        case 'fleuve':
          if (d is Map) {
            if (d['fin'] == true) {
              // On laisse d'abord la jauge montrer la dernière étoile gagnée (ou l'objectif raté).
              _depart = true;
              final attente = d['parti'] != true && DateTime.now().difference(_effetQuand).inMilliseconds < 1500 ? 1700 : 0;
              Timer(Duration(milliseconds: attente), () {
                quitter();
                Timer(const Duration(milliseconds: 250), () { if (d['erreur'] != null) { toast(d['erreur'].toString(), Niv.echec); } else { resultatFleuveUi?.call(d); } });
              });
            } else if (d['direct'] is Map && !_depart) {
              final n = d['direct'] as Map;
              final type = ((etapeFleuve ?? const {})['objectif'] as Map?)?['type']?.toString();
              final e = effetJauge(directFleuve, n, type, vue, ++_idEffet);
              directFleuve = n;
              if (e != null) { effetFleuve = e; if (e.visible) _effetQuand = DateTime.now(); }
              objectifFleuve ??= n['texte']?.toString(); // retour après une coupure
              maj();
            } else if (d['debut'] == true && d['etape'] is Map) {
              final t = (d['etape'] as Map)['texte']?.toString() ?? '';
              objectifFleuve = t;
              etapeFleuve = d['etape'] as Map;
              directFleuve = {'score': 0, 'prog': '', 'val': 0, 'etat': 'en_cours', 'texte': t, 'seuils': etapeFleuve!['seuils']};
              effetFleuve = null;
              toast(d['adoucir'] == true ? "$t · robots un peu moins forts aujourd'hui" : t);
              maj();
            }
          }
      }
    }));
    room.fermee.then((code) {
      if (_client != moi || _depart) return;
      if (code == 4000 || code == 4001) { quitter(); toast(code == 4000 ? 'Ta partie est ouverte sur un autre appareil.' : 'Tu as été exclu de la partie.', code == 4000 ? Niv.alerte : Niv.echec); return; }
      bandeau = 'Connexion perdue. Reconnexion…';
      maj();
      Future<void> essayer(int n) async {
        try {
          Salle r;
          try { r = await _serveur.reconnecter(room.jetonReconnexion); }
          catch (_) {
            final s = Stock.lire('kopo-session');
            final code = s is Map ? s['code'] as String? : vue?['code'] as String?;
            if (code == null) rethrow;
            final c = await compteServeur(nom);
            final x = await _serveur.reprendre(c['jeton'] as String, code);
            if (x == null) throw ErreurSalle(0, 'reprendre');
            r = x;
          }
          if (_client == moi) { _brancher(r, nom, facon); } else { r.abandonner(); }
        } catch (_) {
          if (_client == moi && n < 40) { Timer(const Duration(seconds: 3), () => essayer(n + 1)); }
          else if (_client == moi) { quitter(); toast('Connexion au serveur perdue.', Niv.echec); }
        }
      }
      essayer(0);
    });
    room.envoyer('sync');
    if (vocal.actif) vocal.signaler();
  }
  void Function(Map r)? resultatMatchJourUi;
  void Function(Map r)? resultatFleuveUi;

  void envoyer(Map<String, dynamic> msg) => _salle?.envoyer(msg['type'] as String, msg);
  /// Coup envoyé, en attente de la vue suivante : les boutons de jeu restent grisés (comme le site, b.disabled = true),
  /// pour qu'un double toucher n'envoie pas deux fois le coup. Levé par la vue suivante, une erreur, ou au bout de 4 s.
  bool actionEnCours = false;
  Timer? _minuteurAction;
  void _finAction() { _minuteurAction?.cancel(); _minuteurAction = null; actionEnCours = false; }
  void action(Map<String, dynamic> a) => envoyerUneFois({'type': 'action', 'action': a});
  /// Envoie un message de jeu (coup, revanche) une seule fois jusqu'à la vue suivante.
  void envoyerUneFois(Map<String, dynamic> msg) {
    if (actionEnCours) return;
    actionEnCours = true;
    _minuteurAction?.cancel();
    _minuteurAction = Timer(const Duration(seconds: 4), () { if (actionEnCours) { _finAction(); maj(); } });
    envoyer(msg);
    maj();
  }

  /// Quitter une étape du Fleuve : le serveur la clôt et renvoie l'écran de fin (étape abandonnée, pagaie perdue).
  /// Sans réponse au bout de 3 secondes, on part quand même.
  void abandonnerEtape() {
    final s = _salle;
    if (s == null) { quitter(); return; }
    envoyer({'type': 'abandonner'});
    Timer(const Duration(seconds: 3), () {
      if (_salle != s || _depart) return;
      quitter();
      toast('Étape abandonnée : une pagaie perdue.', Niv.alerte);
      Timer(const Duration(milliseconds: 800), () => majCartesCompetition());
    });
  }

  void quitter([bool versAccueil = true]) {
    arreterSuiteAuto();
    final s = _salle;
    _depart = true;
    _client = null;
    _salle = null;
    for (final a in _abonnements) { a.cancel(); }
    _abonnements.clear();
    if (s != null) { s.quitter().catchError((_) => 1000); }
    vocal.arreter();
    conseils.quitter();
    objectifFleuve = null;
    etapeFleuve = directFleuve = null;
    effetFleuve = null;
    vue = vueAvant = null;
    _minuteurFenetre?.cancel();
    robotsAComposer = false;
    tableAComposer = null;
    Stock.effacer('kopo-session');
    fenetre = null;
    bandeau = null;
    effets.clear();
    versionEffets.value++;
    if (versAccueil) { afficherAccueil(); } else { maj(); }
  }

  // ---------------------------------------------------------------- partie : nouvelle vue
  void Function(Vue v)? finMancheUi, finPartieUi;

  void afficher(Vue v) {
    _finAction();
    final A = vue;
    vueAvant = A;
    vue = v;
    _demarrerChrono(v);
    if (A == null || A['etat'] != v['etat'] || A['numeroManche'] != v['numeroManche']) { carteChoisie = null; choixInter = []; cartesRecues.clear(); }
    if (v['jeu'] != 'inter8') suivrePartie(v);
    if (v['etat'] != 'finPartie') { arreterSuiteAuto(); derniersAdversaires = null; } // nouvelle partie : la liste de la précédente ne vaut plus
    if (v['etat'] == 'salon') {
      if (robotsAComposer) { _composerRobots(v); }
      try { conseils.apres(A, v); } catch (_) {}
      if (!chatOuvert && fenetreType != 'annonce-micro') fenetre = null; // l'annonce du micro reste quand un joueur arrive
      ecran = 'salon';
      if (amiAInviter != null) _inviterAmiAuSalon(v);
      maj();
      return;
    }
    final m = v['manche'] as Map?;
    if (v['etat'] == 'manche' && !(v['joueurs'] as List).any((j) => j['id'] == v['moi'])) { quitter(); toast('La revanche est partie sans toi.', Niv.alerte); return; }
    ecran = 'partie';
    try { v['jeu'] == 'inter8' ? _animerInter(A, v) : _animer(A, v); } catch (_) {}
    try { v['jeu'] == 'inter8' ? _sonnerInter(A, v) : _sonner(A, v); } catch (_) {}
    try { conseils.apres(A, v); } catch (_) {}
    final monTour = m != null && m['joueurCourant'] == v['moi'] && m['pause'] == null;
    if (monTour && !etaitMonTour) { vibrer(120); Sons.jouer('tour'); }
    etaitMonTour = monTour;
    if (v['etat'] == 'finManche' || v['etat'] == 'finPartie') {
      final attente = retardFenetre.difference(DateTime.now()).inMilliseconds;
      _minuteurFenetre?.cancel();
      if (attente > 0) {
        if (!const ['recap', 'finManche', 'findonne', 'cahier'].contains(fenetreType)) fenetre = null;
        _minuteurFenetre = Timer(Duration(milliseconds: attente), () {
          final w = vue;
          if (w != null && w['etat'] == 'finManche') { finMancheUi?.call(w); }
          else if (w != null && w['etat'] == 'finPartie') { finPartieUi?.call(w); }
        });
      } else if (v['etat'] == 'finManche') { finMancheUi?.call(v); }
      else { finPartieUi?.call(v); }
    } else {
      final aMoi = m != null && m['joueurCourant'] == v['moi'];
      final garder = (fenetreType == 'chat' && !aMoi) || ((fenetreType == 'demande8' || fenetreType == 'couleur8') && aMoi) || fenetreType == 'fiche' || fenetreType == 'parametres' || fenetreType == 'cahier';
      if (!garder) fenetre = null;
    }
    maj();
  }

  void _demarrerChrono(Vue v) {
    final m = v['manche'] as Map?;
    final p = m?['pause'] as Map?;
    final c = p != null ? {'resteMs': p['resteMs'], 'totalMs': p['totalMs']} : v['etat'] == 'finManche' ? v['suite'] as Map? : v['chrono'] as Map?;
    finChrono = c != null && c['resteMs'] is num ? DateTime.now().add(Duration(milliseconds: (c['resteMs'] as num).toInt())) : null;
    totalChrono = c != null && c['totalMs'] is num ? (c['totalMs'] as num).toInt() : 0;
  }
  int get resteChrono => finChrono == null ? 0 : math.max(0, finChrono!.difference(DateTime.now()).inMilliseconds);

  // ---------------------------------------------------------------- animations et sons (comparaison des vues)
  bool _memeManche(Vue? A, Vue N) {
    final a = A?['manche'];
    return a != null && (A!['etat'] == 'manche' || A['etat'] == 'finManche') && A['numeroManche'] == N['numeroManche'];
  }
  static String _cle(Map p) => '${p['joueur']}:${(p['cartes'] as List).join(',')}';

  void _animer(Vue? A, Vue N) {
    final m = N['manche'] as Map?; if (m == null) return;
    final moi = N['moi'];
    final a = A?['manche'] as Map?;
    if (a == null) return;
    for (final j in (N['joueurs'] as List)) {
      final o = (A!['joueurs'] as List).firstWhere((x) => x['id'] == j['id'], orElse: () => null);
      if (o == null || j['robot'] == true) continue;
      if (o['remplace'] != true && j['remplace'] == true) { bulle(j['id'], '', icone: 'robots'); }
      else if (o['connecte'] == true && j['connecte'] != true) { bulle(j['id'], '', icone: 'horsligne'); }
      else if (o['connecte'] != true && j['connecte'] == true) { bulle(j['id'], '', icone: 'rejoindre'); }
    }
    if (!_memeManche(A, N)) return;
    final an = (m['pause'] as Map?)?['annonce'] as Map?;
    final ap = a['pause'] as Map?;
    if (an != null && ap?['annonce'] == null) {
      if (an['type'] == 'ramasse') {
        if (an['joueur'] == moi) cartesRecues.add(an['carte'] as String);
        bulle(an['joueur'], '', icone: 'ramasse', delai: 300);
      } else if (an['type'] == 'suivi') { bulle(an['gagnant'], '', icone: 'couronne', delai: 500, duree: 2200); }
      else if (an['type'] == 'sortie') { bulle(an['joueur'], '', icone: 'drapeau', delai: 400); }
      if (an['meneur'] != null) bulle(an['meneur'], '↻', delai: 1400, duree: 1500);
    }
    if (a['joueurCourant'] != null && a['joueurCourant'] != m['joueurCourant'] && A!['chrono'] != null && resteChrono < 350 && m['pause'] == null) {
      // chrono écoulé : le coup a été joué tout seul
    }
    final qa = (a['qualifies'] as List);
    final qs = (m['qualifies'] as List);
    for (var rang = 0; rang < qs.length; rang++) {
      final q = qs[rang];
      if (qa.any((x) => x['joueur'] == q['joueur'])) continue;
      if (q['raison'] == 'Katapss') {
        tampon('KATAPSS !', q['joueur'] == moi ? 'Toi' : nomDe(N, q['joueur']));
        bulle(q['joueur'], '✓', cls: 'texte', delai: 800);
        retardFenetre = DateTime.now().add(const Duration(milliseconds: 2000));
      } else {
        bulle(q['joueur'], rang == 0 ? '✓ 1er' : '✓ ${rang + 1}e', cls: 'texte', delai: 300);
      }
    }
    if (m['elimine'] != null && a['elimine'] == null) {
      bulle(m['elimine'], '✕', cls: 'ko', delai: 200, duree: 1800);
      final t = DateTime.now().add(const Duration(milliseconds: 1900));
      if (t.isAfter(retardFenetre)) retardFenetre = t;
    }
  }

  void _sonner(Vue? A, Vue N) {
    if (N['etat'] == 'finPartie' && A != null && A['etat'] != 'finPartie') Sons.jouer(N['vainqueur'] == N['moi'] ? 'victoire' : 'defaite', delai: 1300);
    final m = N['manche'] as Map?; if (m == null) return;
    final moi = N['moi'], a = A?['manche'] as Map?;
    final mm = _memeManche(A, N);
    if ((m['pause'] as Map?)?['type'] == 'depart' && !(mm && (a!['pause'] as Map?)?['type'] == 'depart')) Sons.jouer('distribution');
    if (!mm) return;
    final clesA = {for (final p in (a!['table'] as List)) _cle(p as Map)};
    var i = 0;
    for (final p in (m['table'] as List)) { if (!clesA.contains(_cle(p as Map))) Sons.jouer('carte', delai: 110 * i++); }
    final an = (m['pause'] as Map?)?['annonce'] as Map?;
    if (an != null && an['type'] == 'ramasse' && (a['pause'] as Map?)?['annonce'] == null) Sons.jouer('ramasse');
    for (final q in (m['qualifies'] as List)) {
      if ((a['qualifies'] as List).any((x) => x['joueur'] == q['joueur'])) continue;
      q['raison'] == 'Katapss' ? Sons.jouer('katapss') : Sons.jouer('qualifie', moi: q['joueur'] == moi, delai: 250);
    }
    if (m['elimine'] != null && a['elimine'] == null) Sons.jouer('elimine', moi: m['elimine'] == moi, delai: 200);
  }

  void _animerInter(Vue? A, Vue N) {
    final m = N['manche'] as Map?; if (m == null) return;
    final moi = N['moi'], a = A?['manche'] as Map?;
    if (!_memeManche(A, N) || m['pause'] != null) return;
    for (final id in (m['sieges'] as List)) {
      final plus = ((m['nbCartes'][id] ?? 0) as num) - ((a!['nbCartes'][id] ?? 0) as num);
      if (plus <= 0) continue;
      if (id == moi) { for (final c in (m['main'] as List)) { if (!(a['main'] as List).contains(c)) cartesRecues.add(c as String); } }
      if (plus > 1) bulle(id as String, '+$plus', cls: 'ko', delai: 200);
    }
    for (final id in (m['annonces'] as List)) {
      if ((a!['annonces'] as List).contains(id)) continue;
      tampon("J'ANNONCE !", id == moi ? 'Toi' : nomDe(N, id));
      retardFenetre = DateTime.now().add(const Duration(milliseconds: 1500));
    }
    final jn = (m['journal'] as List?) ?? [], ja = (a!['journal'] as List?) ?? [];
    final fil = jn.isEmpty ? '' : jn.last.toString();
    if (fil != (ja.isEmpty ? '' : ja.last.toString()) && fil.contains(' conteste : ')) {
      for (final id in ((a['contestables'] as List?) ?? [])) { if (!((m['contestables'] as List?) ?? []).contains(id)) bulle(id as String, '!', cls: 'ko', delai: 100); }
    }
    final pv = m['piocheVide'] as Map?, pva = a['piocheVide'] as Map?;
    if (pv != null && (pva == null || pva['n'] != pv['n'])) {
      final id = pv['joueur'];
      tampon('PIOCHE VIDE', id == moi ? 'Tu passes ton tour' : '${nomDe(N, id)} passe son tour');
      bulle(id as String?, '⏭', delai: 300);
    }
    if (m['sens'] != a['sens']) {
      tampon('J RETOUR', m['sens'] == 1 ? 'Le jeu tourne ↻' : 'Le jeu tourne ↺');
      if (m['dernier'] != null) bulle(m['dernier'] as String, m['sens'] == 1 ? '↻' : '↺', delai: 300);
    }
    final qa = (a['qualifies'] as List), qs = (m['qualifies'] as List);
    for (var rang = 0; rang < qs.length; rang++) {
      if (qa.any((x) => x['joueur'] == qs[rang]['joueur'])) continue;
      bulle(qs[rang]['joueur'], rang == 0 ? '✓ 1er' : '✓ ${rang + 1}e', cls: 'texte', delai: 300);
    }
    if (m['elimine'] != null && a['elimine'] == null) {
      bulle(m['elimine'], '✕', cls: 'ko', delai: 200, duree: 1800);
      retardFenetre = DateTime.now().add(const Duration(milliseconds: 1900));
    }
    final nouvelles = math.max(0, ((m['nbPosees'] ?? 0) as num).toInt() - ((a['nbPosees'] ?? 0) as num).toInt());
    if (nouvelles > 1) {
      final t = DateTime.now().add(Duration(milliseconds: 600 + nouvelles * 200));
      if (t.isAfter(retardFenetre)) retardFenetre = t;
    }
  }

  void _sonnerInter(Vue? A, Vue N) {
    if (N['etat'] == 'finPartie' && A != null && A['etat'] != 'finPartie') Sons.jouer(N['vainqueur'] == N['moi'] ? 'victoire' : 'defaite', delai: 1300);
    final m = N['manche'] as Map?; if (m == null) return;
    final moi = N['moi'], a = A?['manche'] as Map?;
    final mm = _memeManche(A, N);
    if ((m['pause'] as Map?)?['type'] == 'depart' && !(mm && (a!['pause'] as Map?)?['type'] == 'depart')) Sons.jouer('distribution8');
    if (!mm) return;
    final nouvelles = math.max(0, ((m['nbPosees'] ?? 0) as num).toInt() - ((a!['nbPosees'] ?? 0) as num).toInt());
    for (var i = 0; i < math.min(nouvelles, 4); i++) { Sons.jouer('carte', delai: i * 160); }
    if ((m['sieges'] as List).any((id) => ((m['nbCartes'][id] ?? 0) as num) > ((a['nbCartes'][id] ?? 0) as num))) Sons.jouer('ramasse', delai: nouvelles > 0 ? 350 : 0);
    if ((m['annonces'] as List).any((id) => !(a['annonces'] as List).contains(id))) Sons.jouer('katapss');
    for (final q in (m['qualifies'] as List)) { if (!(a['qualifies'] as List).any((x) => x['joueur'] == q['joueur'])) Sons.jouer('qualifie', moi: q['joueur'] == moi, delai: 250); }
    if (m['elimine'] != null && a['elimine'] == null) Sons.jouer('elimine', moi: m['elimine'] == moi, delai: 200);
  }

  // ---------------------------------------------------------------- chat et réactions
  void reagir(String texte) => envoyer({'type': 'reaction', 'emoji': texte});
  static bool estPhrase(String t) => RegExp(r'\p{L}', unicode: true).hasMatch(t);
  void _reaction(Map d) {
    final j = d['joueur']?.toString();
    if (j == null || bloques.contains(j)) return;
    var texte = (d['emoji'] ?? '').toString();
    if (texte.length > 40) texte = texte.substring(0, 40);
    if (texte.isEmpty) return;
    final v = vue;
    final m = MessageChat(v?['code'] as String?, v != null ? nomDe(v, j) : '?', texte, v != null && j == v['moi']);
    historiqueChat.add(m);
    if (historiqueChat.length > 30) historiqueChat.removeAt(0);
    if (!m.moi) Sons.jouer('chat');
    if (!m.moi && !chatOuvert && v?['etat'] == 'salon') nonLus++;
    filChat.add(m);
    final max = v?['etat'] == 'salon' ? 2 : 4;
    while (filChat.length > max) { filChat.removeAt(0); }
    Timer(const Duration(milliseconds: 6650), () { filChat.remove(m); maj(); });
    if (!estPhrase(texte) && !sansAnim) _ajouterEffet(Effet('reaction', joueur: j, texte: texte, duree: 2400));
    maj();
  }

  // ---------------------------------------------------------------- stickers animés
  // On vend des utilisations : chaque envoi en décompte une (vérifié par le serveur) ; à 0 le sticker se reverrouille.
  // Tant que l'admin ne les a pas allumés, tout est grisé et rien ne s'envoie.
  Map? stickers; // GET /stickers : actif, stickers, packs, offres, soldes
  bool get stickersActifs => stickers?['actif'] == true || (config?['stickers'] as Map?)?['actif'] == true;
  int resteSticker(String id) => (((stickers?['soldes'] as Map?) ?? const {})[id] as num?)?.toInt() ?? 0;
  String nomSticker(String id) {
    for (final x in ((stickers?['stickers'] as List?) ?? const [])) { if (x is Map && x['id'] == id) return x['nom'].toString(); }
    return Stickers.noms[id] ?? id;
  }
  Future<void> chargerStickers() async {
    if (!enLigne) return;
    try { stickers = await Api.get('/stickers') as Map; maj(); } catch (_) {}
  }
  void envoyerSticker(String id) => envoyer({'type': 'sticker', 'sticker': id});
  void _resteSticker(Map d) {
    final id = d['sticker']?.toString(), n = (d['restants'] as num?)?.toInt() ?? 0;
    if (id != null) conseils.stickerEnvoye();
    if (id == null || stickers == null) return;
    final soldes = Map<String, dynamic>.from((stickers!['soldes'] as Map?) ?? const {});
    if (n > 0) { soldes[id] = n; } else { soldes.remove(id); toast('Plus d\'utilisations pour « ${nomSticker(id)} » : il se reverrouille.', Niv.alerte); }
    stickers!['soldes'] = soldes;
    maj();
  }
  // Règle de foule : 6 à l'écran au plus, les suivants attendent qu'une place se libère.
  int stickersEnCours = 0;
  final _stickersEnAttente = <Map>[];
  void _sticker(Map d) {
    final j = d['joueur']?.toString(), id = d['sticker']?.toString();
    if (j == null || !Stickers.connu(id) || bloques.contains(j)) return;
    if (stickersEnCours >= Stickers.max) { _stickersEnAttente.add(d); return; }
    final v = vue, moi = v != null && j == v['moi'];
    final qui = moi ? 'Moi' : (v != null ? nomDe(v, j) : '?');
    if (!moi) Sons.jouer('chat');
    final duree = sansAnim ? 2400 : Stickers.duree(id!);
    stickersEnCours++;
    _ajouterEffet(Effet('sticker', joueur: j, texte: id!, sous: qui, duree: duree));
    Timer(Duration(milliseconds: duree), () {
      stickersEnCours--;
      // Le fil du chat attend que le sticker ait quitté l'écran.
      final m = MessageChat(v?['code'] as String?, qui, null, moi, sticker: id);
      historiqueChat.add(m);
      if (historiqueChat.length > 30) historiqueChat.removeAt(0);
      filChat.add(m);
      final max = vue?['etat'] == 'salon' ? 2 : 4;
      while (filChat.length > max) { filChat.removeAt(0); }
      Timer(const Duration(milliseconds: 6650), () { filChat.remove(m); maj(); });
      if (_stickersEnAttente.isNotEmpty) _sticker(_stickersEnAttente.removeAt(0));
      maj();
    });
  }

  // ---------------------------------------------------------------- face-à-face (serveur)
  void _faceAFace(Object? d) {
    final duels = d is List ? d : const [];
    if (duels.isEmpty) return;
    final p = lireProfil();
    final rv = (p['rivaux'] as Map?)?.cast<String, dynamic>() ?? {};
    p['rivaux'] = rv;
    final w = vue;
    for (final x in duels) {
      final r = (rv[x['id']] as Map?)?.cast<String, dynamic>() ?? {'pseudo': x['pseudo'], 'gagnes': 0, 'perdus': 0};
      rv[x['id']] = r;
      r['pseudo'] = x['pseudo']; r['gagnes'] = x['moi']; r['perdus'] = x['lui']; r['vuLe'] = jourLocal();
      final f = (suivi?['recap'] as Recap?)?.faceAFace;
      final gagne = f != null && f.id == x['id'] ? f.gagne : (w != null && w['vainqueur'] != null && w['vainqueur'] == w['moi']);
      final tq = R.taquinerie(x['pseudo'] as String?, (x['moi'] as num).toInt(), (x['lui'] as num).toInt(), gagne);
      if (f != null && f.id == x['id']) { f.gagnes = (x['moi'] as num).toInt(); f.perdus = (x['lui'] as num).toInt(); f.taquinerie = tq; }
      dernierDuel = (recu: DateTime.now(), x: x as Map, gagne: gagne, taquinerie: tq);
    }
    Stock.ecrire('kopo-profil', p);
    sauvegarderProfil();
    maj();
  }

  // ---------------------------------------------------------------- suivi de la partie (XP, missions)
  void suivrePartie(Vue v) {
    final enJeu = (v['joueurs'] as List).any((j) => j['id'] == v['moi']);
    if (suivi == null && enJeu && v['etat'] != 'salon') {
      final s = Stock.lire('kopo-suivi');
      if (s is Map && s['code'] == v['code'] && s['fini'] != true && DateTime.now().millisecondsSinceEpoch - ((s['le'] as num?) ?? 0) < 3 * 3600e3) suivi = s.cast<String, dynamic>();
    }
    final nouvelle = v['etat'] == 'manche' && v['numeroManche'] == 1 && (suivi == null || suivi!['fini'] == true);
    final reprise = suivi == null && v['etat'] != 'salon' && v['etat'] != 'finPartie';
    if (enJeu && (nouvelle || reprise)) {
      suivi = {
        'code': v['code'], 'le': DateTime.now().millisecondsSinceEpoch,
        'avecRobots': (v['joueurs'] as List).any((j) => j['robot'] == true && j['remplace'] != true),
        'publique': v['publique'] == true, 'guidee': v['robots'] == 'gentils', 'katapss': 0, 'premierSorti': 0, 'manches': <String, dynamic>{},
      };
      Stock.ecrire('kopo-suivi', suivi);
    }
    final s = suivi;
    if (s == null || s['fini'] == true || v['manche'] == null) return;
    final nm = v['numeroManche'].toString();
    if ((v['etat'] == 'finManche' || v['etat'] == 'finPartie') && (s['manches'] as Map)[nm] == null) {
      (s['manches'] as Map)[nm] = true;
      final q = (v['manche']['qualifies'] as List);
      if (q.any((x) => x['joueur'] == v['moi'] && x['raison'] == 'Katapss')) s['katapss'] = (s['katapss'] as int) + 1;
      if (q.isNotEmpty && q[0]['joueur'] == v['moi']) s['premierSorti'] = (s['premierSorti'] as int) + 1;
      Stock.ecrire('kopo-suivi', s);
    }
    if (v['etat'] == 'finPartie') {
      s['fini'] = true;
      Stock.effacer('kopo-suivi');
      try {
        final p = lireProfil();
        final e = R.bilanPartie(v, s);
        final recap = R.enregistrerPartie(p, e, jourLocal());
        s['recap'] = recap;
        if (recap != null) {
          ecrireProfil(p);
          sauvegarderProfil();
          final d = recap.defi;
          if (d != null && d.finie && d.avant < d.cible) {
            crediterEnLigne('defi', d.pieces, '${d.texte.length > 60 ? d.texte.substring(0, 60) : d.texte}:${jourLocal()}');
          }
        }
      } catch (_) {}
    }
  }

  // ---------------------------------------------------------------- partie publique : la suivante dans 5 s
  void arreterSuiteAuto() { suiteAuto?.t.cancel(); suiteAuto = null; }
  void lancerSuiteAuto(Vue v) {
    if (suiteAuto != null) return;
    final fin = DateTime.now().add(Duration(milliseconds: 5000 + (sansAnim ? 0 : 1500)));
    suiteAuto = (fin: fin, t: Timer.periodic(const Duration(milliseconds: 250), (_) {
      if (suiteAuto == null) return;
      if (fenetreType != 'recap') { arreterSuiteAuto(); return; }
      if (DateTime.now().isAfter(fin)) { partieSuivante(v['taille'] as int, v['jeu'] as String?); return; }
      // Pas de maj() ici : le décompte « Prochaine partie dans… » se redessine seul, sans reconstruire tout l'écran 4 fois par seconde.
    }));
    maj(); // une fois, pour afficher le décompte
  }
  void partieSuivante(int taille, String? j) {
    arreterSuiteAuto();
    final nom = pseudo;
    if (nom.isEmpty) { quitter(); return; }
    quitter(false);
    if (j != null) Stock.ecrire('kopo-jeu', j == 'inter8' ? 'inter8' : 'kopo');
    chercherSalle(nom, taille);
  }
  void chercherSalle(String nom, int taille) => entrerServeur(nom, {'taille': taille, 'mise': miseActive, 'jeu': jeu});

  // ---------------------------------------------------------------- créer, robots
  void creerPartie(String p, String j, [String? mode]) {
    entrerServeur(p, {'creer': true, 'jeu': j, if (j == 'inter8') ...reglagesStyleInter(mode ?? styleInter)});
  }
  void partieRobots(int n) {
    final p = lirePseudo(); if (p == null) return;
    final inter = jeu == 'inter8';
    entrerServeur(p, {'robots': {'jeu': inter ? 'inter8' : 'kopo', 'robots': n, 'niveau': niveauRobots, 'niveauJoueur': monNiveau, 'lancer': true, if (inter) ...reglagesStyleInter(styleInter)}});
  }
  void partieComposee(List<String> table) {
    final p = lirePseudo(); if (p == null) return;
    final inter = jeu == 'inter8';
    robotsAComposer = true;
    tableAComposer = List.of(table);
    entrerServeur(p, {'robots': {'jeu': inter ? 'inter8' : 'kopo', 'robots': table.length, 'niveau': niveauRobots, 'niveauJoueur': monNiveau, 'lancer': false, if (inter) ...reglagesStyleInter(styleInter)}});
  }
  void _composerRobots(Vue v) {
    final robots = (v['joueurs'] as List).where((j) => j['robot'] == true).toList();
    final t = tableAComposer ?? [];
    if (robots.length < t.length) return; // les robots arrivent
    robotsAComposer = false;
    for (var i = 0; i < t.length && i < robots.length; i++) {
      if (robots[i]['niveau'] != t[i]) envoyer({'type': 'niveauRobot', 'cible': robots[i]['id'], 'niveau': t[i]});
    }
    envoyer({'type': 'lancer'});
  }
  /// Première partie guidée : 2 robots gentils, sans chrono, avec des bulles d'aide.
  /// Inter (8) : en style simple (1 paquet, sans J retour).
  void partieGuidee({bool inter = false}) {
    final p = lirePseudo(); if (p == null) return;
    fermerFenetre();
    if (inter) Stock.ecrire('kopo-inter8-guidee', 'faite');
    entrerServeur(p, {'robots': {'jeu': inter ? 'inter8' : 'kopo', 'robots': 2, 'niveau': 'gentils', 'delai': 0, 'lancer': true, if (inter) 'mode': 'simple', if (inter) 'jRetour': false}});
  }
  void jouerMatchJour() { final p = lirePseudo(); if (p == null) return; fermerFenetre(); entrerServeur(p, {'matchJour': true}); }
  void jouerEtapeFleuve(String fleuve, int numero) { final p = lirePseudo(); if (p == null) return; fermerFenetre(); entrerServeur(p, {'fleuve': fleuve, 'numero': numero}); }
  void rejoindreCode(String code) { final p = lirePseudo(); if (p == null) return; fermerFenetre(); entrerServeur(p, {'code': code}); }

  void inviterAmi(String id, String pseudoAmi) { amiAInviter = id; amiAInviterPseudo = pseudoAmi; amiAInviterQuand = DateTime.now(); }
  void _inviterAmiAuSalon(Vue v) {
    final id = amiAInviter, quand = amiAInviterQuand;
    if (id == null || v['publique'] == true || v['code'] == null) return;
    amiAInviter = null;
    if (quand == null || DateTime.now().difference(quand).inMinutes >= 3) return;
    final nom = amiAInviterPseudo;
    Api.post('/amis/${Uri.encodeComponent(id)}/inviter', {'code': v['code']}).then((_) => toast('Invitation envoyée à $nom.', Niv.succes), onError: (e) => toast(e.toString(), Niv.echec));
  }

  // ---------------------------------------------------------------- Google (Supabase)
  /// Jeton Supabase reçu au retour de la connexion Google : on le donne au serveur (POST /connexion).
  Future<void> finirConnexionGoogle(String jetonSupabase) async {
    try {
      final invite = Api.compte;
      final parrain = Stock.lire('kopo-parrain');
      final j = await Api.appel('/connexion', methode: 'POST', sansJeton: true, corps: {
        'jetonSupabase': jetonSupabase, if (invite != null) 'jeton': invite['jeton'], if (pseudo.isNotEmpty) 'pseudo': pseudo, if (parrain is Map) 'parrain': parrain['code'],
      });
      Stock.ecrire('kopo-compte-serveur', {'serveur': Api.serveur, 'jeton': j['jeton'], 'compte': j['compte']});
      Stock.ecrire('kopo-entree', 'google');
      if (j['compte']?['pseudo'] != null) Stock.ecrire('kopo-pseudo', j['compte']['pseudo']);
      toast('Connecté avec Google : ${j['compte']['pseudo']}#${j['compte']['numero']}', Niv.succes);
      majBloques();
      Timer(const Duration(seconds: 3), restaurerProfil);
      relireConfig();
      final pr = j['parrainage'];
      if (pr is Map) {
        Stock.effacer('kopo-parrain');
        Timer(const Duration(milliseconds: 3800), () => toast(pr['ok'] == true ? "${pr['parrain']} t'a invité : joue tes premières parties pour gagner ton cadeau !" : pr['erreur'].toString(), pr['ok'] == true ? Niv.succes : Niv.echec));
      }
      if (ecran == 'bienvenue') afficherAccueil(premiere: true);
      maj();
      onConnecte?.call();
    } catch (e) {
      toast(e.toString(), Niv.echec);
    }
  }
  void Function()? onConnecte;

  // Liens reçus : ?parrain=CODE (gardé jusqu'à la connexion Google), ?bande=CODE (entrer dans la Bande d'un ami).
  void noterParrain(String code) {
    if (Stock.lire('kopo-parrain') == null) Stock.ecrire('kopo-parrain', {'code': code, 'le': DateTime.now().millisecondsSinceEpoch});
    Timer(const Duration(milliseconds: 2500), () => toast("Un ami t'invite : connecte-toi avec Google dans Paramètres et joue tes premières parties pour gagner des pièces !"));
  }
  void noterBande(String code) => Stock.ecrire('kopo-bande-lien', {'code': code, 'le': DateTime.now().millisecondsSinceEpoch});
}

final app = App.i;

/// Écran de chargement gardé : montré seulement entre debut et fin (instants ISO, facultatifs).
Map? splashValide(dynamic sp, DateTime maintenant) {
  if (sp is! Map) return null;
  final d = DateTime.tryParse('${sp['debut'] ?? ''}'), f = DateTime.tryParse('${sp['fin'] ?? ''}');
  if (d != null && maintenant.isBefore(d)) return null;
  if (f != null && !maintenant.isBefore(f)) return null;
  return sp;
}
