// Masano : Kopo et Inter (8), entre amis, en ligne ou contre les robots.
import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_localizations/flutter_localizations.dart';
import 'package:package_info_plus/package_info_plus.dart';

import 'commun/appareil.dart';
import 'commun/sons.dart';
import 'commun/stock.dart';
import 'commun/theme.dart';
import 'ecrans/racine.dart';
import 'etat.dart';
import 'fenetres/branchement.dart';
import 'reseau/api.dart';
import 'reseau/google.dart';
import 'reseau/push.dart';

Future<void> main() async {
  WidgetsFlutterBinding.ensureInitialized();
  await Stock.init();
  await Appareil.lire();
  try {
    final p = await PackageInfo.fromPlatform();
    if (p.version.isNotEmpty) Api.version = p.version;
    Api.build = p.buildNumber;
  } catch (_) {}
  // Bord à bord sur toutes les versions d'Android (imposé à partir d'Android 15) : le fond de la table passe sous les
  // barres système, et chaque écran garde son contenu hors des barres avec SafeArea / MediaQuery.padding.
  // Barres transparentes : Android 15 ignore de toute façon leur couleur (setStatusBarColor est déprécié).
  SystemChrome.setEnabledSystemUIMode(SystemUiMode.edgeToEdge);
  SystemChrome.setSystemUIOverlayStyle(const SystemUiOverlayStyle(
    statusBarColor: Colors.transparent,
    statusBarIconBrightness: Brightness.light,
    statusBarBrightness: Brightness.dark,
    systemNavigationBarColor: Colors.transparent,
    systemNavigationBarIconBrightness: Brightness.light,
    systemNavigationBarContrastEnforced: false,
  ));
  brancherFenetres();
  runApp(const Masano());
  Google.brancher();
  Push.initialiser().then((_) => Push.demanderAuDemarrage());
  app.demarrer();
  Future.delayed(const Duration(seconds: 4), Sons.precharger);
}

class Masano extends StatefulWidget {
  const Masano({super.key});
  @override
  State<Masano> createState() => _MasanoState();
}

class _MasanoState extends State<Masano> with WidgetsBindingObserver {
  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addObserver(this);
  }

  @override
  void dispose() {
    WidgetsBinding.instance.removeObserver(this);
    super.dispose();
  }

  @override
  void didChangeAppLifecycleState(AppLifecycleState s) {
    Sons.pause(s != AppLifecycleState.resumed);
    // Micro Kopo+ : coupé après 1 minute en arrière-plan (les minutes LiveKit comptent même téléphone en poche).
    if (s == AppLifecycleState.paused) app.vocal.arrierePlan(true);
    if (s == AppLifecycleState.resumed) app.vocal.arrierePlan(false);
    // Contre les robots : l'appli passée en arrière-plan met la partie en pause.
    final v = app.vue;
    if (s == AppLifecycleState.paused && v != null && v['pausePossible'] == true && v['enPause'] != true && (v['etat'] == 'manche' || v['etat'] == 'finManche')) app.envoyer({'type': 'enPause', 'pause': true});
    if (s == AppLifecycleState.resumed) app.relireConfig();
  }

  @override
  Widget build(BuildContext context) => MaterialApp(
        title: 'Masano',
        debugShowCheckedModeBanner: false,
        theme: K.theme(),
        navigatorKey: app.navigateur,
        scaffoldMessengerKey: app.messager,
        locale: const Locale('fr'),
        supportedLocales: const [Locale('fr')],
        localizationsDelegates: const [GlobalMaterialLocalizations.delegate, GlobalWidgetsLocalizations.delegate, GlobalCupertinoLocalizations.delegate],
        // Texte du téléphone agrandi : suivi jusqu'à 130 %. Au-delà (200 % possible depuis Android 14), le salon, la main
        // et l'accueil couché ne tiennent plus sur un téléphone.
        builder: (context, child) => MediaQuery.withClampedTextScaling(maxScaleFactor: 1.3, child: child!),
        home: const Racine(),
      );
}
