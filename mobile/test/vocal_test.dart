// Micro des abonnés Kopo+ : invitation avec les prix, qui parle (pseudo ou initiale), couronne.
import 'package:flutter/foundation.dart';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:masano/commun/theme.dart';
import 'package:masano/commun/vocal.dart';
import 'package:masano/etat.dart';
import 'package:masano/fenetres/progres.dart' show fenetreRecharger, texteCommande;
import 'package:masano/fenetres/vocal_ui.dart';
import 'package:masano/reseau/api.dart';

Map<String, dynamic> vue() => {
      'moi': 'a', 'hote': 'a', 'code': 'VOIX', 'etat': 'salon',
      'joueurs': [
        {'id': 'a', 'nom': 'Rossy', 'plus': true, 'voix': true, 'muet': false},
        {'id': 'b', 'nom': 'Mamie_Kinshasa', 'plus': true, 'voix': true, 'muet': false},
        {'id': 'c', 'nom': 'Papa_Wemba_Fan', 'plus': true, 'voix': true, 'muet': false},
        {'id': 'd', 'nom': 'Kiki', 'voix': false},
      ],
    };

Widget cadre(Widget w, double largeur) => MaterialApp(theme: K.theme(), home: Scaffold(body: Center(child: SizedBox(width: largeur, child: w))));

void main() {
  test('quota LiveKit épuisé : reconnu, pour un message clair au joueur', () {
    expect(Vocal.estQuota('ConnectException: 429 connection minutes limit exceeded. please contact the project owner'), isTrue);
    expect(Vocal.estQuota(Exception('Connection minutes limit exceeded')), isTrue);
    expect(Vocal.estQuota('Timeout'), isFalse);
    app.vocal.arrierePlan(true); // pas de salon vocal ouvert : rien à couper, aucun minuteur
    app.vocal.arrierePlan(false);
  });

  test('initiale : première lettre en majuscule, émoji compris', () {
    expect(initiale('mamie'), 'M');
    expect(initiale('  kiki '), 'K');
    expect(initiale(''), '?');
  });

  testWidgets('qui parle : le pseudo quand il tient, sinon les initiales', (t) async {
    app.vue = vue();
    app.vocal.parleurs = {'b', 'c'};
    await t.pumpWidget(cadre(BandeauParleurs(app.vue!), 780));
    expect(find.text('Mamie_Kinshasa  ·  Papa_Wemba_Fan'), findsOneWidget);
    await t.pumpWidget(cadre(BandeauParleurs(app.vue!), 160));
    expect(find.text('M'), findsOneWidget);
    expect(find.text('P'), findsOneWidget);
    app.vocal.parleurs = {'zz'}; // quelqu'un qui n'est plus à la table : rien
    await t.pumpWidget(cadre(BandeauParleurs(app.vue!), 420));
    expect(find.byType(Container), findsNothing);
    app.vocal.parleurs = {};
  });

  test('qui parle : rien ne se redessine tant que ce sont les mêmes personnes', () {
    var appels = 0, ecran = 0;
    void compter() => appels++;
    void compterEcran() => ecran++;
    app.vocal.quiParle.addListener(compter);
    app.addListener(compterEcran);
    app.vocal.parleurs = {'b', 'c'};
    app.vocal.parleurs = {'c', 'b'}; // LiveKit redit la même liste (le volume a changé) : rien
    expect(appels, 1);
    app.vocal.parleurs = {'b'};
    expect(appels, 2);
    expect(ecran, 0); // l'écran entier n'est jamais redessiné pour « qui parle »
    app.vocal.quiParle.removeListener(compter);
    app.removeListener(compterEcran);
    app.vocal.parleurs = {};
  });

  testWidgets('siège étroit : le pseudo reste entier, sur une ligne, sans « … »', (t) async {
    final style = K.texte(13, poids: FontWeight.w700);
    double taille() => t.widget<Text>(find.text('Mamie_Kinshasa')).style!.fontSize!;
    await t.pumpWidget(cadre(Row(children: [Flexible(child: NomAjuste('Mamie_Kinshasa', style: style))]), 260));
    expect(taille(), 13); // il tient : taille normale
    await t.pumpWidget(cadre(Row(children: [Flexible(child: NomAjuste('Mamie_Kinshasa', style: style))]), 150));
    expect(taille(), lessThan(13)); // un peu trop long : la police rétrécit
    expect(taille(), greaterThanOrEqualTo(13 * NomAjuste.plancherTable));
    expect(find.byType(ShaderMask), findsNothing);
    expect(t.widget<Text>(find.text('Mamie_Kinshasa')).overflow, isNot(TextOverflow.ellipsis));
    await t.pumpWidget(cadre(Row(children: [Flexible(child: NomAjuste('Mamie_Kinshasa', style: style))]), 24));
    expect(find.text('Mamie_Kinshasa'), findsOneWidget); // jamais l'initiale seule
    expect(find.byType(ShaderMask), findsOneWidget); // cas extrême : la fin en fondu
    expect(t.takeException(), isNull);
  });

  testWidgets('non-abonné : la fenêtre montre les deux prix en francs congolais', (t) async {
    final offre = {
      'refuse': 'abonnement', 'paiement': false,
      'formules': [{'id': 'mois', 'nom': '1 mois', 'francs': 2500, 'jours': 30, 'note': null}, {'id': 'an', 'nom': '1 an', 'francs': 25000, 'jours': 365, 'note': '2 mois offerts'}],
      'avantages': ['Parle et entends les autres abonnés de ta table', 'Couronne dorée à côté de ton pseudo'],
    };
    Map? recu;
    app.vocal.inviterAbonnement = (o) => recu = o;
    await app.vocal.recevoir(offre);
    expect(recu, same(offre));
    await t.pumpWidget(MaterialApp(theme: K.theme(), home: Scaffold(body: fenetreAbonnement(offre))));
    expect(find.text('Le micro en partie'), findsOneWidget);
    expect(find.text('${App.formatPieces(2500)} FC'), findsOneWidget);
    expect(find.text('${App.formatPieces(25000)} FC'), findsOneWidget);
    expect(find.text('2 MOIS OFFERTS'), findsOneWidget);
    expect(find.textContaining('\$'), findsNothing);
    // Essai de bienvenue proposé (compte Google), ou connexion Google demandée (compte invité).
    await t.pumpWidget(MaterialApp(theme: K.theme(), home: Scaffold(body: SingleChildScrollView(child: fenetreAbonnement({...offre, 'actif': false, 'essai': {'jours': 7, 'possible': true, 'raison': null}}, annonce: true)))));
    expect(find.text('Nouveau : le micro en partie'), findsOneWidget);
    expect(find.text('Essayer 7 jours gratuits'), findsOneWidget);
    await t.pumpWidget(MaterialApp(theme: K.theme(), home: Scaffold(body: SingleChildScrollView(child: fenetreAbonnement({...offre, 'actif': false, 'essai': {'jours': 7, 'possible': false, 'raison': 'google'}})))));
    expect(find.text('Essayer 7 jours gratuits'), findsNothing);
    expect(find.text('Se connecter avec Google'), findsOneWidget);
  });

  testWidgets('micro : bouton « + » pour un non-abonné, rien sans autre humain', (t) async {
    app.microEssai = true;
    final v = vue();
    v['moi'] = 'd';
    app.vue = v;
    await t.pumpWidget(cadre(BoutonsMicro(v), 300));
    expect(find.text('+'), findsOneWidget);
    app.vue = {'moi': 'a', 'joueurs': [{'id': 'a', 'nom': 'Rossy'}, {'id': 'r', 'nom': 'Robot 1', 'robot': true}]};
    await t.pumpWidget(cadre(BoutonsMicro(app.vue!), 300));
    expect(find.byType(IconButton), findsNothing);
    app.microEssai = false;
  });

  // Version App Store (iPhone) : aucun prix, aucun lien, et Kopo+ jamais montré à un non-membre (règles 3.1.1, 3.1.3(b)).
  testWidgets('App Store : pas de prix, pas de micro verrouillé pour un non-membre', (t) async {
    debugDefaultTargetPlatformOverride = TargetPlatform.iOS;
    expect(Api.sansAchats, isTrue);
    expect(Api.sansVitrinePlus, isTrue);
    final offre = {
      'actif': false, 'paiement': false, 'whatsapp': '243812345678',
      'formules': [{'id': 'mois', 'nom': '1 mois', 'francs': 2500, 'jours': 30, 'note': null}],
      'avantages': ['Parle et entends les autres abonnés de ta table'],
    };
    await t.pumpWidget(MaterialApp(theme: K.theme(), home: Scaffold(body: SingleChildScrollView(child: fenetreAbonnement(offre)))));
    expect(find.textContaining('FC'), findsNothing);
    expect(find.textContaining('mobile money'), findsNothing);
    expect(find.textContaining('WhatsApp'), findsNothing);
    expect(find.textContaining('Réservé aux membres Kopo+'), findsOneWidget);
    app.microEssai = true;
    final v = vue();
    v['moi'] = 'd';
    app.vue = v;
    await t.pumpWidget(cadre(BoutonsMicro(v), 300));
    expect(find.byType(IconButton), findsNothing);
    v['moi'] = 'a'; // un membre garde son micro
    await t.pumpWidget(cadre(BoutonsMicro(v), 300));
    expect(find.byType(IconButton), findsOneWidget);
    app.microEssai = false;
    debugDefaultTargetPlatformOverride = null;
  });

  // Google Play : comme une appli « de consommation », le micro reste visible avec un cadenas, sans prix ni lien.
  testWidgets('version Android : page Recharger (pièces et Kopo+) avec la commande WhatsApp', (t) async {
    expect(Api.sansAchats, isFalse); // APK du site (sans --dart-define=STORE=play)
    final R = {
      'solde': 120, 'compte': 'Rossy#0042', 'whatsapp': '243812345678',
      'pieces': {'paiement': false, 'bouquets': [{'nom': 'Poignée', 'francs': 500, 'pieces': 200, 'bonus': 0, 'bonusPct': 0}, {'nom': 'Sac', 'francs': 5000, 'pieces': 2250, 'bonus': 250, 'bonusPct': 12}]},
      'kopoPlus': {'actif': false, 'formules': [{'id': 'mois', 'nom': '1 mois', 'francs': 2500, 'note': null}, {'id': 'an', 'nom': '1 an', 'francs': 25000, 'note': '2 mois offerts'}], 'avantages': ['Parle et entends les autres abonnés de ta table']},
    };
    await t.pumpWidget(MaterialApp(theme: K.theme(), home: Scaffold(body: SingleChildScrollView(child: fenetreRecharger(R)))));
    expect(find.text('Recharger'), findsOneWidget);
    expect(find.text('${App.formatPieces(5000)} FC'), findsOneWidget);
    expect(find.text('${App.formatPieces(25000)} FC'), findsOneWidget);
    expect(find.textContaining('WhatsApp s\'ouvre'), findsOneWidget);
    expect(texteCommande('Rossy#0042', 'Kopo+ 1 mois (2 500 FC)'), contains('Rossy#0042'));
  });
}
