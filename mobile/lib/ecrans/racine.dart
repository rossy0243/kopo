// La page : l'écran du moment, puis par-dessus la fenêtre ouverte, le fil du chat, le bandeau,
// les toasts et le calque des animations (bulles, tampons). Comme #voile, #toast, #calque sur le site.
import 'dart:async';
import 'dart:math' as math;

import 'package:flutter/material.dart';
import 'package:flutter/scheduler.dart';
import 'package:flutter_svg/flutter_svg.dart';
import 'package:url_launcher/url_launcher.dart';

import '../commun/stickers.dart';
import '../commun/stock.dart';
import '../commun/theme.dart';
import '../etat.dart';
import '../reseau/api.dart';
import '../fenetres/communes.dart';
import 'accueil.dart';
import 'partie.dart';
import 'salon.dart';

class Racine extends StatefulWidget {
  const Racine({super.key});
  @override
  State<Racine> createState() => _RacineState();
}

// Les écrans lisent directement « app » (comme le site lit son état global) et beaucoup sont « const » :
// à chaque changement, on redemande donc la construction de tout l'arbre (les états internes sont gardés).
class _RacineState extends State<Racine> {
  @override
  void initState() {
    super.initState();
    app.addListener(_maj);
  }

  @override
  void dispose() {
    app.removeListener(_maj);
    super.dispose();
  }

  // Plusieurs changements d'affilée (une vue du serveur en déclenche souvent plusieurs) : un seul parcours de l'arbre.
  bool _prevu = false;
  void _maj() {
    if (!mounted || _prevu) return;
    _prevu = true;
    scheduleMicrotask(() { _prevu = false; _reconstruire(); });
  }

  void _reconstruire() {
    if (!mounted) return;
    if (SchedulerBinding.instance.schedulerPhase == SchedulerPhase.persistentCallbacks) {
      SchedulerBinding.instance.addPostFrameCallback((_) => _reconstruire());
      return;
    }
    void tout(Element e) {
      e.markNeedsBuild();
      e.visitChildren(tout);
    }
    (context as Element).markNeedsBuild();
    context.visitChildElements(tout);
  }

  @override
  Widget build(BuildContext context) {
    return Builder(
      builder: (context) {
        final enJeu = app.ecran == 'partie' || app.ecran == 'salon';
        // Retour Android : ferme la fenêtre ouverte, demande « Quitter ? » en partie ; sur l'accueil, quitte l'appli.
        final quitteAppli = app.fenetre == null && !app.annonceOuverte && const ['accueil', 'bienvenue', 'splash'].contains(app.ecran);
        return PopScope(
          canPop: quitteAppli,
          onPopInvokedWithResult: (pop, _) { if (!pop) _retour(); },
          child: Scaffold(
            backgroundColor: K.table,
            resizeToAvoidBottomInset: true,
            body: Container(
              decoration: K.fond,
              child: Stack(children: [
                Positioned.fill(child: _ecran()),
                if (enJeu && app.filChat.isNotEmpty) const FilChat(),
                if (app.fenetre != null) ...[
                  const Positioned.fill(child: ColoredBox(color: Color(0x9E060E18))),
                  Positioned.fill(child: SafeArea(child: Builder(builder: app.fenetre!))),
                ],
                const Positioned.fill(child: IgnorePointer(child: CalqueEffets())),
                if (app.bandeau != null)
                  Positioned(top: MediaQuery.of(context).padding.top + 8, left: 0, right: 0, child: Center(child: _Bandeau(app.bandeau!))),
                // Pastille : en bas, sauf pendant une partie où elle passe en haut pour ne pas cacher la main.
                if (app.toastTexte != null)
                  app.ecran == 'partie'
                      ? Positioned(top: MediaQuery.of(context).padding.top + 48, left: 16, right: 16, child: Center(child: PastilleToast(app.toastTexte!, app.toastNiveau)))
                      : Positioned(bottom: MediaQuery.of(context).padding.bottom + 24, left: 16, right: 16, child: Center(child: PastilleToast(app.toastTexte!, app.toastNiveau))),
                if (app.annonceOuverte && app.maintenance == null) const Positioned.fill(child: _Annonce()),
                if (app.maintenance != null) const Positioned.fill(child: _Maintenance()),
                if (app.miseAJourStore != null) const Positioned.fill(child: _MiseAJour()),
              ]),
            ),
          ),
        );
      },
    );
  }

  void _retour() {
    if (app.fenetre != null) {
      if (app.fenetreType == 'recap') return;
      app.fermerFenetre();
      return;
    }
    if (app.ecran == 'partie' || app.ecran == 'salon' || app.ecran == 'connexion') demanderQuitter();
  }

  Widget _ecran() {
    switch (app.ecran) {
      case 'splash':
        return const Splash();
      case 'bienvenue':
        return const Bienvenue();
      case 'connexion':
        return const Connexion();
      case 'salon':
        return app.vue == null ? const Connexion() : const Salon();
      case 'partie':
        return app.vue == null ? const Connexion() : const Partie();
      default:
        return const Accueil();
    }
  }
}

class _Bandeau extends StatelessWidget {
  final String t;
  const _Bandeau(this.t);
  @override
  Widget build(BuildContext context) => Container(
        padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 8),
        decoration: BoxDecoration(color: const Color(0xEB2E2410), borderRadius: BorderRadius.circular(10), border: Border.all(color: K.warn)),
        child: Text(t, style: K.texte(14, couleur: const Color(0xFFFFE7B0), poids: FontWeight.w600)),
      );
}

/// Pastille de notification. Mêmes couleurs que .toast.succes / .alerte / .echec sur le site.
class PastilleToast extends StatelessWidget {
  final String t;
  final Niv niveau;
  const PastilleToast(this.t, this.niveau, {super.key});
  // (fond, bord, texte, icône)
  static const _styles = {
    Niv.info: (Color(0xF20B1828), K.line, K.ink, null),
    Niv.succes: (Color(0xF20D2A1E), K.good, Color(0xFFC9F2DC), Icons.check_rounded),
    Niv.alerte: (Color(0xF22E2410), K.warn, Color(0xFFFFE7B0), Icons.priority_high_rounded),
    Niv.echec: (Color(0xF22A1716), K.bad, Color(0xFFFFD7D3), Icons.close_rounded),
  };
  @override
  Widget build(BuildContext context) {
    final (fond, bord, texte, icone) = _styles[niveau]!;
    return Semantics(
      liveRegion: true,
      child: Material(
        color: Colors.transparent,
        child: Container(
          constraints: const BoxConstraints(maxWidth: 480),
          padding: EdgeInsets.fromLTRB(icone == null ? 16 : 9, 9, 16, 9),
          decoration: BoxDecoration(color: fond, borderRadius: BorderRadius.circular(999), border: Border.all(color: bord), boxShadow: const [BoxShadow(color: Colors.black54, blurRadius: 18, offset: Offset(0, 6))]),
          child: Row(mainAxisSize: MainAxisSize.min, children: [
            if (icone != null) ...[
              Container(width: 22, height: 22, decoration: BoxDecoration(color: bord, shape: BoxShape.circle), child: Icon(icone, size: 15, color: fond.withAlpha(255))),
              const SizedBox(width: 9),
            ],
            Flexible(child: Text(t, textAlign: TextAlign.center, style: K.texte(14.5, couleur: texte))),
          ]),
        ),
      ),
    );
  }
}

// ------------------------------------------------------------------ écran de démarrage
class Splash extends StatefulWidget {
  const Splash({super.key});
  @override
  State<Splash> createState() => _SplashState();
}

class _SplashState extends State<Splash> with SingleTickerProviderStateMixin {
  late final AnimationController _a = AnimationController(vsync: this, duration: const Duration(milliseconds: 1000))..repeat();
  double _affiche = 0;
  @override
  void dispose() { _a.dispose(); super.dispose(); }
  // Écran choisi dans le tableau de bord (lu une fois : il ne change pas pendant le chargement), sinon l'habituel.
  late final Map? _perso = app.splashPerso;
  static Color? _couleur(dynamic x) {
    final m = RegExp(r'^#([0-9a-fA-F]{6})$').firstMatch('${x ?? ''}');
    return m == null ? null : Color(0xFF000000 | int.parse(m.group(1)!, radix: 16));
  }
  List<Color> get _fond {
    final f = _perso?['fond'];
    final a = f is List && f.length == 2 ? _couleur(f[0]) : null, b = f is List && f.length == 2 ? _couleur(f[1]) : null;
    return a != null && b != null ? [a, b] : const [K.table2, Color(0xFF08131F)];
  }
  String get _titre { final t = _perso?['titre']; return t is String && t.trim().isNotEmpty ? t : 'MASANO'; }
  String get _sous { final t = _perso?['sousTitre']; return t is String && t.trim().isNotEmpty ? t.toUpperCase() : 'KOPO · INTER (8) · ENTRE AMIS'; }
  List<String> get _symboles {
    final l = _perso?['symboles'];
    return l is List && l.isNotEmpty ? l.take(6).map((e) => '$e').toList() : const ['♠', '♥', '♦', '♣'];
  }
  @override
  Widget build(BuildContext context) {
    final symboles = _symboles;
    return GestureDetector(
      behavior: HitTestBehavior.opaque,
      onTap: () { if (app.splashAttente) app.finirSplash(true); },
      child: Container(
        decoration: BoxDecoration(gradient: RadialGradient(center: const Alignment(0, -0.1), radius: 1.1, colors: _fond)),
        child: Center(
          child: AnimatedBuilder(
            animation: _a,
            builder: (context, _) {
              final vise = app.splash;
              if (_affiche < vise) _affiche = math.min(vise, _affiche + math.max((vise - _affiche) * .16, .4));
              final h = MediaQuery.of(context).size.height, w = MediaQuery.of(context).size.width;
              return Column(mainAxisSize: MainAxisSize.min, children: [
                ClipRRect(borderRadius: BorderRadius.circular(28), child: SvgPicture.asset('assets/img/masano-logo.svg', width: math.min(140, math.min(w * .26, h * .24)))),
                const SizedBox(height: 14),
                Text(_titre, style: K.titre(math.min(170, math.min(w * .28, h * .3)) * .75).copyWith(letterSpacing: 12, shadows: const [Shadow(color: Color(0x59E2B04A), blurRadius: 30, offset: Offset(0, 6))])),
                const SizedBox(height: 6),
                Row(mainAxisSize: MainAxisSize.min, children: [
                  for (var i = 0; i < symboles.length; i++)
                    Padding(
                      padding: EdgeInsets.symmetric(horizontal: symboles.length > 4 ? 8 : 11),
                      child: Transform.translate(
                        offset: Offset(0, -8 * math.max(0, math.sin((_a.value - i * .12) * 2 * math.pi))),
                        child: Text(symboles[i], style: TextStyle(fontSize: 34, color: symboles[i] == '♥' || symboles[i] == '♦' ? K.bad : K.ink)),
                      ),
                    ),
                ]),
                const SizedBox(height: 8),
                Text(_sous, textAlign: TextAlign.center, style: K.texte(13, couleur: K.muted).copyWith(letterSpacing: 4)),
                const SizedBox(height: 30),
                SizedBox(
                  width: math.min(w * .62, 260),
                  child: Column(children: [
                    ClipRRect(
                      borderRadius: BorderRadius.circular(99),
                      child: Container(
                        height: 6,
                        color: const Color(0x14FFFFFF),
                        alignment: Alignment.centerLeft,
                        child: FractionallySizedBox(
                          widthFactor: (_affiche / 100).clamp(0, 1),
                          child: Container(decoration: const BoxDecoration(gradient: LinearGradient(colors: [Color(0xFFB9862C), K.brass, Color(0xFFF6D68C)], stops: [0, .7, 1]))),
                        ),
                      ),
                    ),
                    const SizedBox(height: 9),
                    Text(app.splashEtat, style: K.texte(12, couleur: K.muted)),
                    const SizedBox(height: 4),
                    Opacity(opacity: app.splashAttente ? 1 : 0, child: Text("Touche l'écran pour passer", style: K.texte(11, couleur: const Color(0x999FB2C8)))),
                  ]),
                ),
              ]);
            },
          ),
        ),
      ),
    );
  }
}

// ------------------------------------------------------------------ première ouverture
class Bienvenue extends StatefulWidget {
  const Bienvenue({super.key});
  @override
  State<Bienvenue> createState() => _BienvenueState();
}

class _BienvenueState extends State<Bienvenue> {
  final _pseudo = TextEditingController();
  // Le bouton Google n'apparaît qu'avec la réponse du serveur (/config). Si elle manque (réseau lent,
  // serveur qui redémarre), on réessaie quelques fois au lieu de ne montrer que « Jouer en invité ».
  bool _chargeConfig = false;
  @override
  void initState() { super.initState(); _attendreConfig(); }
  Future<void> _attendreConfig() async {
    if (app.config != null) return;
    _chargeConfig = true;
    for (var essai = 1; essai <= 6 && mounted && app.config == null; essai++) {
      await app.relireConfig();
      if (app.config == null && mounted) await Future.delayed(Duration(seconds: math.min(3 * essai, 10)));
    }
    if (mounted) setState(() => _chargeConfig = false);
  }
  @override
  void dispose() { _pseudo.dispose(); super.dispose(); }

  void _invite() {
    final p = App.nettoyerPseudo(_pseudo.text);
    if (p.isEmpty) { app.toast('Choisis ton pseudo pour jouer.', Niv.alerte); return; }
    if (p.length < 3) { app.toast('Le pseudo fait au moins 3 caractères, en un seul mot.', Niv.alerte); return; }
    Stock.ecrire('kopo-pseudo', p);
    Stock.ecrire('kopo-entree', 'invite');
    app.afficherAccueil(premiere: true);
  }

  @override
  Widget build(BuildContext context) {
    final cfg = app.config;
    final google = cfg?['google'] as String?;
    final paysage = MediaQuery.of(context).orientation == Orientation.landscape;
    final h = MediaQuery.of(context).size.height, w = MediaQuery.of(context).size.width;
    final haut = Column(mainAxisSize: MainAxisSize.min, children: [
      ClipRRect(borderRadius: BorderRadius.circular(26), child: SvgPicture.asset('assets/img/masano-logo.svg', width: math.min(120, math.min(w * .3, h * .22)))),
      const SizedBox(height: 6),
      Text('MASANO', style: K.titre(math.min(92, math.min(w * .18, h * .14))).copyWith(letterSpacing: 10)),
      Text('KOPO · INTER (8) · ENTRE AMIS', style: K.texte(12, couleur: K.muted).copyWith(letterSpacing: 3)),
    ]);
    final choix = ConstrainedBox(
      constraints: const BoxConstraints(maxWidth: 340),
      child: Column(mainAxisSize: MainAxisSize.min, crossAxisAlignment: CrossAxisAlignment.stretch, children: [
        if (google != null) ...[
          BoutonGoogle(onTap: () => connecterGoogle(google)),
          const Ecart(6),
          const Muet('Tes pièces et ton compte te suivent sur tous tes téléphones.', taille: 12, align: TextAlign.center),
          const Ecart(10),
          Row(children: [const Expanded(child: Divider(color: K.line)), Padding(padding: const EdgeInsets.symmetric(horizontal: 10), child: Text('OU', style: K.texte(12, couleur: K.muted).copyWith(letterSpacing: 2))), const Expanded(child: Divider(color: K.line))]),
          const Ecart(10),
        ] else if (_chargeConfig) ...[
          const Muet('Chargement de la connexion Google…', taille: 12, align: TextAlign.center),
          const Ecart(10),
        ],
        Container(
          padding: const EdgeInsets.fromLTRB(14, 8, 14, 4),
          decoration: BoxDecoration(color: const Color(0x4D000000), borderRadius: BorderRadius.circular(12), border: Border.all(color: K.line)),
          child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
            Text('Ton pseudo', style: K.texte(11, couleur: K.muted)),
            TextField(
              controller: _pseudo,
              maxLength: 16,
              style: K.texte(17, poids: FontWeight.w700),
              onChanged: (t) { final v = App.nettoyerPseudo(t, true); if (v != t) _pseudo.value = TextEditingValue(text: v, selection: TextSelection.collapsed(offset: v.length)); },
              onSubmitted: (_) => _invite(),
              // Clavier ouvert : on fait défiler jusqu'à « Jouer en invité », pas seulement jusqu'au champ.
              scrollPadding: const EdgeInsets.fromLTRB(20, 20, 20, 110),
              decoration: InputDecoration(isDense: true, border: InputBorder.none, counterText: '', hintText: 'Ex. As_de_Pique', hintStyle: K.texte(16, couleur: K.muted)),
            ),
          ]),
        ),
        const Ecart(10),
        Btn.principal('Jouer en invité', large: true, onTap: _invite),
        const Ecart(8),
        Muet(google != null ? 'En invité, tu joues contre les robots. Pour jouer en ligne ou entre amis, connecte-toi avec Google (ici ou plus tard).' : 'Tu pourras te connecter avec Google plus tard, dans les Paramètres.', taille: 12, align: TextAlign.center),
      ]),
    );
    return SafeArea(
      child: Center(
        child: SingleChildScrollView(
          padding: const EdgeInsets.all(20),
          child: paysage
              // Couché : le titre rétrécit et le formulaire prend la place qui reste (petit téléphone, texte agrandi).
              ? Row(mainAxisAlignment: MainAxisAlignment.center, children: [Flexible(flex: 4, child: FittedBox(fit: BoxFit.scaleDown, child: haut)), SizedBox(width: math.min(72, w * .06)), Flexible(flex: 5, child: choix)])
              : Column(mainAxisSize: MainAxisSize.min, children: [haut, const Ecart(28), choix]),
        ),
      ),
    );
  }
}

// ------------------------------------------------------------------ connexion à une salle
class Connexion extends StatelessWidget {
  const Connexion({super.key});
  @override
  Widget build(BuildContext context) => SafeArea(
        child: Center(
          child: Padding(
            padding: const EdgeInsets.all(24),
            child: Column(mainAxisSize: MainAxisSize.min, children: [
              Text('Connexion…', style: K.titre(36)),
              const Ecart(10),
              Text(app.texteConnexion.isEmpty ? 'Connexion à la partie en cours.' : app.texteConnexion, textAlign: TextAlign.center, style: K.texte(16)),
              const Ecart(18),
              const SizedBox(width: 28, height: 28, child: CircularProgressIndicator(color: K.brass, strokeWidth: 3)),
              const Ecart(18),
              Btn('Annuler', onTap: () => app.quitter()),
            ]),
          ),
        ),
      );
}

// ------------------------------------------------------------------ annonce, maintenance, mise à jour
class _Annonce extends StatelessWidget {
  const _Annonce();
  @override
  Widget build(BuildContext context) {
    final t = (app.config?['annonce'] ?? '').toString().trim();
    return ColoredBox(
      color: const Color(0x9E060E18),
      child: Fenetre(titre: 'Annonce', enfants: [
        Text(t, style: K.texte(16)),
        const Ecart(14),
        Btn.principal('OK', onTap: () { Stock.ecrire('kopo-annonce-vue', t); app.annonceOuverte = false; app.maj(); }),
      ]),
    );
  }
}

class _Maintenance extends StatelessWidget {
  const _Maintenance();
  @override
  Widget build(BuildContext context) => ColoredBox(
        color: const Color(0xE6060E18),
        child: Fenetre(titre: 'Maintenance', enfants: [
          Text(app.maintenance ?? '', style: K.texte(16)),
          const Ecart(14),
          Btn('Réessayer', onTap: app.relireConfig),
          const Ecart(8),
          const Muet('Le jeu se rouvrira tout seul dès la fin de la maintenance.', taille: 12),
        ]),
      );
}

class _MiseAJour extends StatelessWidget {
  const _MiseAJour();
  static const _googlePlay = 'https://play.google.com/store/apps/details?id=com.masano.masano';
  String get _lien {
    final s = app.miseAJourStore ?? '';
    if (s.isNotEmpty || Api.plateforme != 'android') return s;
    return Api.store == 'play' ? _googlePlay : 'https://app.masano.online/'; // APK du site : la page de téléchargement
  }
  @override
  Widget build(BuildContext context) => ColoredBox(
        color: const Color(0xE6060E18),
        child: Fenetre(titre: 'Mise à jour', enfants: [
          Text('Une nouvelle version de Masano est obligatoire pour continuer à jouer.', style: K.texte(16)),
          const Ecart(14),
          // Sans lien du store dans le tableau de bord : la fiche Google Play sur Android ; sur iPhone, on dit où aller
          // (sinon le bouton ne ferait rien).
          if (_lien.isNotEmpty)
            Btn.principal('Mettre à jour', onTap: () => launchUrl(Uri.parse(_lien), mode: LaunchMode.externalApplication))
          else
            Text("Ouvre l'App Store, cherche Masano et touche « Mettre à jour ».", style: K.texte(15, couleur: K.brass)),
        ]),
      );
}

// ------------------------------------------------------------------ fil du chat (en bas à gauche)
class FilChat extends StatelessWidget {
  const FilChat({super.key});
  @override
  Widget build(BuildContext context) {
    final bas = app.ecran == 'salon' ? 86.0 : MediaQuery.of(context).size.height * .38;
    return Positioned(
      left: 10,
      bottom: bas,
      child: IgnorePointer(
        child: ConstrainedBox(
          constraints: const BoxConstraints(maxWidth: 260),
          child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
            for (final m in app.filChat)
              TweenAnimationBuilder<double>(
                key: ValueKey(m),
                tween: Tween(begin: 0, end: 1),
                duration: const Duration(milliseconds: 250),
                builder: (context, t, child) {
                  final age = DateTime.now().difference(m.le).inMilliseconds;
                  return Opacity(opacity: age > 6000 ? .0 : t, child: Transform.translate(offset: Offset(-20 * (1 - t), 0), child: child));
                },
                child: Container(
                  margin: const EdgeInsets.only(top: 4),
                  padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 5),
                  decoration: BoxDecoration(color: m.moi ? const Color(0xD9473513) : const Color(0xD90B1828), borderRadius: BorderRadius.circular(12), border: Border.all(color: K.line)),
                  child: Text.rich(TextSpan(children: [
                    TextSpan(text: '${m.moi ? 'Moi' : m.nom} ', style: K.texte(13, couleur: K.brass, poids: FontWeight.w700)),
                    if (m.sticker != null) WidgetSpan(alignment: PlaceholderAlignment.middle, child: StickerImage(m.sticker!, taille: 30))
                    else TextSpan(text: m.texte, style: App.estPhrase(m.texte ?? '') ? K.texte(13) : const TextStyle(fontSize: 20)),
                  ])),
                ),
              ),
          ]),
        ),
      ),
    );
  }
}

// ------------------------------------------------------------------ calque des animations
class CalqueEffets extends StatelessWidget {
  const CalqueEffets({super.key});
  @override
  Widget build(BuildContext context) => ValueListenableBuilder<int>(valueListenable: app.versionEffets, builder: (context, _, _) => _calque(context));

  Widget _calque(BuildContext context) {
    final racine = context.findRenderObject() as RenderBox?;
    return LayoutBuilder(builder: (context, c) {
      final enfants = <Widget>[];
      final places = <Offset>[];
      final ref = (context.findRenderObject() as RenderBox?) ?? racine;
      Rect? rectDe(GlobalKey k) {
        try {
          final b = k.currentContext?.findRenderObject() as RenderBox?;
          if (b == null || !b.attached || !b.hasSize || ref == null) return null;
          return b.localToGlobal(Offset.zero, ancestor: ref) & b.size;
        } catch (_) { return null; } // en train de quitter l'écran
      }
      // Règle de foule (11/11) et emplacement revu le 08/12, comme sur le site :
      // - salon : en grille dans l'espace vide sous la liste des joueurs, la ligne de l'envoyeur s'allume ;
      // - partie en portrait : entre la table et la main (grille de 3), plus petits s'il manque de place ;
      // - partie en paysage : sous le siège (joueurs du haut) ou au-dessus (joueurs du bas), écartés s'ils se chevauchent.
      final stickers = app.effets.where((x) => x.type == 'sticker').toList();
      final n = stickers.length, portrait = c.maxHeight > c.maxWidth;
      var taille = n >= 4 ? (portrait ? 92.0 : 70.0) : (portrait ? 104.0 : 92.0);
      const etiquette = 18.0, marge = 8.0;
      ({Rect r, int colsMax, bool suitSiege})? zone;
      if (app.ecran == 'salon') {
        final l = rectDe(app.cleStListe), b = rectDe(app.cleStBasSalon);
        if (l != null) zone = (r: Rect.fromLTRB(l.left, l.bottom, l.right, b?.top ?? c.maxHeight), colsMax: 6, suitSiege: false);
      } else if (app.ecran == 'partie' && portrait) {
        final t = rectDe(app.cleStTable), m = rectDe(app.cleStMain);
        if (t != null) zone = (r: Rect.fromLTRB(0, t.bottom, c.maxWidth, m?.top ?? c.maxHeight - MediaQuery.of(context).padding.bottom), colsMax: 3, suitSiege: true);
      }
      if (zone != null && zone.r.height < 60) zone = null; // pas la place : on revient aux sièges
      var cols = 1;
      if (zone != null && n > 0) {
        final larg = zone.r.width;
        cols = math.max(1, math.min(math.min(n > 2 ? zone.colsMax : 2, n), (larg / (taille * .95)).floor()));
        final lignes = (n / cols).ceil();
        taille = math.max(48.0, math.min(taille, (zone.r.height - marge * 2) / lignes - etiquette));
      }
      final centresX = <double>[];
      for (final e in app.effets) {
        if (e.type == 'tampon') {
          enfants.add(Positioned.fill(child: _Tampon(key: ValueKey(e.id), e: e)));
          continue;
        }
        if (e.type == 'sticker' && zone != null) {
          final i = stickers.indexOf(e), t = taille, z = zone.r;
          final pas = z.width / cols, debut = z.left + (z.width - pas * math.min(cols, n)) / 2;
          final lignes = (n / cols).ceil();
          final haut = z.top + marge + (zone.suitSiege ? math.max(0.0, (z.height - marge * 2 - lignes * (t + etiquette)) / 2) : 0.0);
          double cx;
          int ligne;
          final siege = e.joueur == null ? null : rectDe(app.cleSiege(e.joueur!));
          if (zone.suitSiege && cols <= 2 && siege != null) {
            cx = siege.center.dx;
            ligne = centresX.where((x) => (x - cx).abs() < 10).length;
          } else {
            cx = debut + pas * (i % cols) + pas / 2;
            ligne = i ~/ cols;
          }
          centresX.add(cx);
          final x = (cx - t / 2).clamp(6.0, math.max(6.0, c.maxWidth - t - 6)).toDouble();
          enfants.add(Positioned(left: x, top: haut + ligne * (t + etiquette), width: t, child: StickerAnime(key: ValueKey(e.id), id: e.texte, qui: e.sous ?? '', duree: e.duree, taille: t)));
          continue;
        }
        final k = app.clesSieges[e.joueur];
        RenderBox? box;
        try { box = k?.currentContext?.findRenderObject() as RenderBox?; } catch (_) {} // siège en train de quitter l'écran
        if (box == null || !box.attached) continue;
        final moiBox = context.findRenderObject() as RenderBox?;
        final ref = moiBox ?? racine;
        if (ref == null) continue;
        final centre = box.localToGlobal(box.size.center(Offset.zero), ancestor: ref);
        if (e.type == 'sticker') {
          // Paysage : sous le siège (joueurs du haut) ou au-dessus (joueurs du bas), écartés vers le centre s'ils se chevauchent.
          final t = taille, h = t + etiquette;
          final enHaut = centre.dy < c.maxHeight / 2;
          var x = (centre.dx - t / 2).clamp(6.0, math.max(6.0, c.maxWidth - t - 6)).toDouble();
          final y = enHaut ? box.localToGlobal(Offset(0, box.size.height), ancestor: ref).dy + 4 : box.localToGlobal(Offset.zero, ancestor: ref).dy - h - 8;
          for (var k = 0; k < 6; k++) {
            final gene = places.where((q) => (q.dx - x).abs() < t * .95 && (q.dy - y).abs() < h).toList();
            if (gene.isEmpty) break;
            x = (gene.first.dx + (x + t / 2 <= c.maxWidth / 2 ? 1 : -1) * t * 1.02).clamp(6.0, math.max(6.0, c.maxWidth - t - 6)).toDouble();
          }
          places.add(Offset(x, y));
          enfants.add(Positioned(left: x, top: y, width: t, child: StickerAnime(key: ValueKey(e.id), id: e.texte, qui: e.sous ?? '', duree: e.duree, taille: t)));
          continue;
        }
        enfants.add(Positioned(left: centre.dx - 100, top: centre.dy - 100, width: 200, height: 200, child: _Bulle(key: ValueKey(e.id), e: e)));
      }
      return Stack(clipBehavior: Clip.none, children: enfants);
    });
  }
}

class _Bulle extends StatefulWidget {
  final Effet e;
  const _Bulle({super.key, required this.e});
  @override
  State<_Bulle> createState() => _BulleState();
}

class _BulleState extends State<_Bulle> with SingleTickerProviderStateMixin {
  late final AnimationController _a = AnimationController(vsync: this, duration: Duration(milliseconds: widget.e.duree));
  @override
  void initState() {
    super.initState();
    Future.delayed(Duration(milliseconds: widget.e.delai), () { if (mounted) _a.forward(); });
  }
  @override
  void dispose() { _a.dispose(); super.dispose(); }
  @override
  Widget build(BuildContext context) {
    final e = widget.e;
    Widget contenu;
    if (e.icone != null) {
      contenu = Container(
        padding: const EdgeInsets.all(6),
        decoration: BoxDecoration(color: K.table, shape: BoxShape.circle, border: Border.all(color: K.brass, width: 2)),
        child: Ico(e.icone!, taille: 26),
      );
    } else if (e.cls == 'texte') {
      contenu = Container(padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 5), decoration: BoxDecoration(color: K.good, borderRadius: BorderRadius.circular(99)), child: Text(e.texte, style: K.texte(16, couleur: const Color(0xFF062014), poids: FontWeight.w700)));
    } else {
      contenu = Text(e.texte, style: TextStyle(fontSize: e.type == 'reaction' ? 30 : e.cls == 'ko' ? 46 : 30, fontWeight: FontWeight.w700, color: e.cls == 'ko' ? K.bad : K.ink, shadows: const [Shadow(color: Colors.black87, blurRadius: 6, offset: Offset(0, 3))]));
    }
    return AnimatedBuilder(
      animation: _a,
      builder: (context, child) {
        final t = _a.value;
        if (_a.status == AnimationStatus.dismissed) return const SizedBox();
        double op, s, dy;
        if (t < .2) { final k = t / .2; op = k; s = .2 + 1.1 * k; dy = -45 * k; }
        else if (t < .8) { final k = (t - .2) / .6; op = 1; s = 1.3 - .3 * k; dy = -45 - 15 * k; }
        else { final k = (t - .8) / .2; op = 1 - k; s = 1 - .1 * k; dy = -60 - 40 * k; }
        return Opacity(opacity: op.clamp(0, 1), child: Transform.translate(offset: Offset(0, dy), child: Transform.scale(scale: s, child: Center(child: child))));
      },
      child: contenu,
    );
  }
}

class _Tampon extends StatefulWidget {
  final Effet e;
  const _Tampon({super.key, required this.e});
  @override
  State<_Tampon> createState() => _TamponState();
}

class _TamponState extends State<_Tampon> with SingleTickerProviderStateMixin {
  late final AnimationController _a = AnimationController(vsync: this, duration: const Duration(milliseconds: 1900))..forward();
  @override
  void dispose() { _a.dispose(); super.dispose(); }
  @override
  Widget build(BuildContext context) {
    final size = MediaQuery.of(context).size;
    final taille = math.min(120.0, math.min(size.width * .17, size.height * .26));
    return AnimatedBuilder(
      animation: _a,
      builder: (context, child) {
        final t = _a.value;
        double s, op;
        if (t < .15) { final k = t / .15; s = 3 - 2.08 * k; op = k; }
        else if (t < .25) { s = .92 + .08 * ((t - .15) / .1); op = 1; }
        else if (t < .85) { s = 1; op = 1; }
        else { final k = (t - .85) / .15; s = 1 + .1 * k; op = 1 - k; }
        return Align(alignment: const Alignment(0, -.1), child: Opacity(opacity: op.clamp(0, 1), child: Transform.rotate(angle: -8 * math.pi / 180, child: Transform.scale(scale: s, child: child))));
      },
      child: Container(
        padding: EdgeInsets.symmetric(horizontal: taille * .3, vertical: taille * .05),
        decoration: BoxDecoration(color: K.red, borderRadius: BorderRadius.circular(18), border: Border.all(color: Colors.white, width: 6), boxShadow: const [BoxShadow(color: Color(0x99000000), blurRadius: 34, offset: Offset(0, 12))]),
        child: Column(mainAxisSize: MainAxisSize.min, children: [
          Text(widget.e.texte, style: TextStyle(fontFamily: K.display, fontSize: taille, height: 1, color: Colors.white, letterSpacing: 3)),
          if (widget.e.sous != null) Padding(padding: EdgeInsets.only(bottom: taille * .05), child: Text(widget.e.sous!, style: K.texte(taille * .2, couleur: Colors.white, poids: FontWeight.w700))),
        ]),
      ),
    );
  }
}
