// API du serveur Masano (/api/v1), comme apiJoueur() du site : jeton Bearer, en-tête X-Masano-Client,
// messages d'erreur en français à montrer tels quels.
import 'dart:convert';

import 'package:flutter/foundation.dart';
import 'package:http/http.dart' as http;

import '../commun/stock.dart';

class Api {
  /// Adresse à nous (23/12) : Airtel RDC bloque toutes les adresses *.onrender.com. Même serveur Render, autre nom.
  static const serveurParDefaut = 'https://serveur.masano.online';
  /// Pour essayer un autre serveur : flutter run --dart-define=SERVEUR=http://10.0.2.2:2567
  static const serveur = String.fromEnvironment('SERVEUR', defaultValue: serveurParDefaut);
  /// Version de l'appli (pubspec.yaml), lue au démarrage (main.dart) : c'est elle qu'envoie X-Masano-Client et que le
  /// serveur compare à versionMin pour demander une mise à jour. À augmenter dans pubspec.yaml à chaque version publiée.
  static String version = '1.0.0';
  /// Numéro de construction (--build-number des workflows), montré dans Paramètres pour savoir quelle version a le joueur.
  static String build = '';
  /// Version du Google Play Store : flutter build appbundle --dart-define=STORE=play (workflow apk.yml).
  /// Google exige sa propre facturation pour les pièces et Kopo+ (le paiement externe n'ouvre pas en RDC avant 2027) :
  /// cette version n'affiche ni prix en francs ni mobile money, les pièces se gagnent en jouant. L'APK du site n'est pas concerné.
  /// Version App Store (iPhone) : même règle, Apple impose aussi sa propre facturation (règle 3.1.1). Toute appli iPhone
  /// est donc sans achats, même construite sans --dart-define=STORE=appstore (workflow ios.yml).
  static const store = String.fromEnvironment('STORE');
  static bool get sansAchats => store == 'play' || store == 'appstore' || (!kIsWeb && defaultTargetPlatform == TargetPlatform.iOS);
  /// Version App Store : Kopo+ n'est jamais montré à un non-membre (ni micro verrouillé, ni invitation, ni voie Kopo+ du
  /// parcours). Apple veut que ce qui se débloque dans une appli iPhone soit aussi en vente par l'App Store (règles 3.1.1
  /// et 3.1.3(b)) : sans vitrine, l'appli ne fait que reconnaître ce que le compte a déjà (couronne, micro des membres).
  /// Google Play accepte une appli « de consommation » : le micro reste visible avec un cadenas, sans prix ni lien.
  static bool get sansVitrinePlus => store == 'appstore' || (!kIsWeb && defaultTargetPlatform == TargetPlatform.iOS);
  static String get plateforme => kIsWeb ? 'web' : (defaultTargetPlatform == TargetPlatform.iOS ? 'ios' : 'android');
  static Map<String, String> get entetes => {'X-Masano-Client': '$plateforme/$version'};

  /// Une seule connexion gardée ouverte pour tous les appels (comme le navigateur pour le site) : sans elle, chaque appel
  /// refaisait la poignée de main TCP + TLS avec le serveur, soit plusieurs allers-retours (souvent 0,5 à 1 s sur un
  /// réseau mobile) avant même d'envoyer la demande. Le client ferme seul une connexion restée inutilisée 15 s.
  static final http.Client client = http.Client();

  /// Lecture (GET) : refaite une fois si la connexion gardée ouverte avait été coupée entre-temps par le réseau.
  static Future<http.Response> _lire(Uri url, Map<String, String> h) async {
    try { return await client.get(url, headers: h); }
    on http.ClientException { return client.get(url, headers: h); }
  }

  /// Appelé quand le serveur répond 426 (appli trop ancienne) avec le lien du store.
  static void Function(String? store)? surMiseAJour;

  static Map<String, dynamic>? get compte {
    final c = Stock.lire('kopo-compte-serveur');
    return c is Map && c['jeton'] != null ? c.cast<String, dynamic>() : null;
  }
  static String? get jeton => compte?['jeton'] as String?;

  static String erreurServeur(int statut) {
    if (statut == 0) return 'Pas de connexion au serveur. Vérifie ton réseau et réessaie.';
    if (statut == 404) return "Le serveur n'est pas encore à jour. Réessaie dans quelques minutes.";
    if (statut >= 502) return 'Le serveur redémarre. Réessaie dans une minute.';
    return 'Le serveur ne répond pas ($statut).';
  }

  /// Appel avec le jeton du compte. Lève ErreurApi (message à montrer) si ça échoue.
  static Future<dynamic> appel(String chemin, {String methode = 'GET', Object? corps, bool sansJeton = false, Duration delai = const Duration(seconds: 70)}) async {
    final j = jeton;
    if (!sansJeton && j == null) throw ErreurApi(401, 'Il faut un compte en ligne.');
    final url = Uri.parse('$serveur/api/v1$chemin');
    final h = {
      ...entetes,
      'accept': 'application/json',
      if (corps != null) 'content-type': 'application/json',
      if (j != null) 'authorization': 'Bearer $j',
    };
    http.Response r;
    try {
      final b = corps == null ? null : jsonEncode(corps);
      r = await switch (methode) {
        'POST' => client.post(url, headers: h, body: b ?? '{}'),
        'PUT' => client.put(url, headers: h, body: b),
        'PATCH' => client.patch(url, headers: h, body: b),
        'DELETE' => client.delete(url, headers: h, body: b),
        _ => _lire(url, h),
      }.timeout(delai);
    } catch (_) {
      throw ErreurApi(0, erreurServeur(0));
    }
    dynamic json;
    try { json = r.bodyBytes.isEmpty ? null : jsonDecode(utf8.decode(r.bodyBytes)); } catch (_) {}
    if (r.statusCode == 426) {
      surMiseAJour?.call(json is Map && json['miseAJour'] is Map ? json['miseAJour']['store'] as String? : null);
    }
    if (r.statusCode < 200 || r.statusCode >= 300) {
      final m = json is Map && json['erreur'] != null ? json['erreur'].toString() : erreurServeur(r.statusCode);
      throw ErreurApi(r.statusCode, m);
    }
    return json ?? {};
  }

  static Future<dynamic> get(String c) => appel(c);
  static Future<dynamic> post(String c, [Object? corps]) => appel(c, methode: 'POST', corps: corps ?? {});
  static Future<dynamic> patch(String c, Object corps) => appel(c, methode: 'PATCH', corps: corps);
  static Future<dynamic> put(String c, Object corps) => appel(c, methode: 'PUT', corps: corps);
  static Future<dynamic> delete(String c, [Object? corps]) => appel(c, methode: 'DELETE', corps: corps);
}

class ErreurApi implements Exception {
  final int statut;
  final String message;
  ErreurApi(this.statut, this.message);
  @override
  String toString() => message;
}
