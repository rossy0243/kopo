// Effets sonores et musique d'ambiance : les sons du site (src/kopo-sons.js), rendus d'avance en WAV
// par outils/sons.js et joués ici. Plusieurs lecteurs pour que les effets se chevauchent.
// La musique joue partout : normale sur les menus (accueil, salon), plus basse pendant la partie pour laisser
// passer les effets (35 % du volume des menus, comme sur le site).
import 'dart:async';

import 'package:audioplayers/audioplayers.dart';

class Sons {
  static bool effets = true;
  static bool _musique = false;
  static final List<AudioPlayer> _lecteurs = [];
  static int _suivant = 0;
  static AudioPlayer? _fond;
  static bool _menu = true;
  static Timer? _fondu;
  static double _vol = 0;
  static const _volMenu = .8, _volPartie = .8 * .35;
  static double get _cible => _menu ? _volMenu : _volPartie;

  static const noms = {
    'carte', 'distribution', 'distribution8', 'ramasse', 'tour', 'tic', 'decompte', 'qualifie', 'katapss',
    'elimine', 'victoire', 'defaite', 'chat', 'clic', 'essai',
  };

  /// Copie les bruitages hors de l'appli une fois pour toutes, au calme après le démarrage : sinon le premier de chaque son
  /// était copié pendant la partie, au moment de le jouer (son en retard, petite saccade).
  static Future<void> precharger() async {
    try {
      await AudioCache.instance.loadAll([for (final n in noms) 'sons/$n.wav', 'sons/qualifie_moi.wav', 'sons/elimine_moi.wav']);
    } catch (_) {}
  }

  static AudioPlayer _lecteur() {
    if (_lecteurs.length < 6) {
      final p = AudioPlayer()..setReleaseMode(ReleaseMode.stop);
      _lecteurs.add(p);
      return p;
    }
    _suivant = (_suivant + 1) % _lecteurs.length;
    return _lecteurs[_suivant];
  }

  /// nom : un effet du site ; moi : variante « c'est moi » (qualifié, éliminé) ; delai en ms.
  static void jouer(String nom, {bool moi = false, int delai = 0}) {
    if (!effets || !noms.contains(nom)) return;
    final fichier = (nom == 'qualifie' || nom == 'elimine') && moi ? '${nom}_moi' : nom;
    void go() {
      // stop() d'abord : en mode « faible latence » (Android), un lecteur qui a déjà joué reste marqué « en lecture »
      // (pas de signal de fin) et ignorait sinon le son suivant.
      try { final p = _lecteur(); p.stop().catchError((_) {}).then((_) => p.play(AssetSource('sons/$fichier.wav'), mode: PlayerMode.lowLatency)).catchError((_) {}); } catch (_) {}
    }
    if (delai > 0) { Timer(Duration(milliseconds: delai), go); } else { go(); }
  }

  static void regler({bool? effets, bool? musique}) {
    if (effets != null) Sons.effets = effets;
    if (musique != null && musique != _musique) {
      _musique = musique;
      _majFond();
    }
  }

  /// Menus (true) ou partie en cours (false).
  static void surMenu(bool oui) {
    if (oui == _menu) return;
    _menu = oui;
    _majFond();
  }

  static void _majFond() {
    _fondu?.cancel();
    if (_musique) {
      if (_fond == null || _fond!.state != PlayerState.playing) {
        _fond ??= AudioPlayer()..setReleaseMode(ReleaseMode.loop);
        _vol = 0;
        _fond!.setVolume(0);
        _fond!.play(AssetSource('sons/musique.wav')).catchError((_) {});
        _fondre(0, _cible, 2000, null);
      } else {
        _fondre(_vol, _cible, 1200, null); // menu ↔ partie : la musique baisse ou remonte sans s'arrêter
      }
    } else if (_fond != null) {
      _fondre(_vol, 0, 800, () => _fond?.stop());
    }
  }

  /// Volume qui monte ou descend en douceur.
  static void _fondre(double de, double a, int ms, void Function()? fin) {
    var k = 0;
    const pas = 20;
    _fondu = Timer.periodic(Duration(milliseconds: ms ~/ pas), (t) {
      k++;
      _vol = de + (a - de) * k / pas;
      _fond?.setVolume(_vol);
      if (k >= pas) { t.cancel(); fin?.call(); }
    });
  }

  /// Appli en arrière-plan : on coupe la musique, on la reprend au retour.
  static void pause(bool enPause) {
    if (!_musique || _fond == null) return;
    if (enPause) { _fond!.pause(); } else { _fond!.resume(); }
  }
}
