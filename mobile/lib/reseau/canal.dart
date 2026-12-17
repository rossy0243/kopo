// Canal d'une table : une WebSocket si le réseau la laisse passer, sinon le « lien HTTP » du serveur (17/12).
// Certains réseaux mobiles (Airtel RDC) laissent passer l'appli et l'API en HTTPS mais coupent les WebSockets :
// la table ne s'ouvrait jamais. Le lien HTTP (server/src/transport-http.js, même chose que src/lien-http.js du
// site) fait passer les mêmes octets Colyseus en requêtes HTTP ordinaires : POST pour envoyer, requête longue
// pour recevoir. Si la WebSocket ne s'ouvre pas en 8 s, on bascule sans rien dire, et le choix est gardé 24 h.
import 'dart:async';
import 'dart:convert';
import 'dart:typed_data';

import 'package:http/http.dart' as http;
import 'package:web_socket_channel/web_socket_channel.dart';

import '../commun/stock.dart';
import 'api.dart';

abstract class Canal {
  /// Messages du serveur (octets). Se termine à la fermeture, avec closeCode.
  Stream<Uint8List> get stream;
  int? get closeCode;
  bool get parHttp;
  void envoyer(Uint8List octets);
  Future<void> fermer([int code = 1000]);

  static const _cle = 'kopo-lien-http';
  static const _duree = Duration(hours: 24);
  static const attenteWebSocket = Duration(seconds: 8);
  /// Tests : passer tout de suite par HTTP.
  static bool forcerHttp = false;
  /// Le dernier canal ouvert est passé par HTTP (diagnostic).
  static bool dernierParHttp = false;

  static bool get _retenu {
    final t = Stock.lire(_cle);
    return t is num && DateTime.now().millisecondsSinceEpoch - t < _duree.inMilliseconds;
  }

  /// url : `ws(s)://<hôte>/<processId>/<roomId>?sessionId=…`
  static Future<Canal> ouvrir(Uri url, {http.Client? client}) async {
    if (forcerHttp || _retenu) return dernier(CanalHttp(url, client: client));
    WebSocketChannel? ws;
    try {
      ws = WebSocketChannel.connect(url);
      await ws.ready.timeout(attenteWebSocket);
      Stock.effacer(_cle);
      return dernier(CanalWebSocket(ws));
    } catch (_) {
      // Ne s'ouvre pas (erreur, ou rien après 8 s) : le réseau coupe les WebSockets.
      try { ws?.sink.close(); } catch (_) {}
      Stock.ecrire(_cle, DateTime.now().millisecondsSinceEpoch);
      return dernier(CanalHttp(url, client: client));
    }
  }

  static Canal dernier(Canal c) { dernierParHttp = c.parHttp; return c; }
}

class CanalWebSocket implements Canal {
  final WebSocketChannel _ws;
  CanalWebSocket(this._ws);
  @override
  bool get parHttp => false;
  @override
  late final Stream<Uint8List> stream = _ws.stream.map<Uint8List?>((d) {
    if (d is Uint8List) return d;
    if (d is List<int>) return Uint8List.fromList(d);
    if (d is ByteBuffer) return d.asUint8List();
    return null;
  }).where((o) => o != null).cast<Uint8List>();
  @override
  int? get closeCode => _ws.closeCode;
  @override
  void envoyer(Uint8List octets) => _ws.sink.add(octets);
  @override
  Future<void> fermer([int code = 1000]) async { await _ws.sink.close(code); }
}

class CanalHttp implements Canal {
  final String _base;
  final String _chemin;
  final http.Client _client;
  final _sortie = StreamController<Uint8List>();
  String? _id;
  int _apres = 0;
  int _premier = 1;
  final List<String> _aEnvoyer = [];
  bool _envoiEnCours = false;
  /// 0 : ouverture, 1 : ouvert, 2 : fermeture, 3 : fermé.
  int _etat = 0;
  int? _code;

  CanalHttp(Uri url, {http.Client? client})
      : _base = '${url.scheme == 'wss' ? 'https' : 'http'}://${url.host}${url.hasPort ? ':${url.port}' : ''}/lien/',
        _chemin = '${url.path}${url.hasQuery ? '?${url.query}' : ''}',
        _client = client ?? Api.client {
    _ouvrir();
  }

  @override
  bool get parHttp => true;
  @override
  Stream<Uint8List> get stream => _sortie.stream;
  @override
  int? get closeCode => _code;

  Future<Map<String, dynamic>> _poster(String action, Map<String, Object?> corps, {Duration delai = const Duration(seconds: 15)}) async {
    final r = await _client
        .post(Uri.parse('$_base$action'), headers: {'content-type': 'application/json', ...Api.entetes}, body: jsonEncode(corps))
        .timeout(delai);
    if (r.statusCode != 200) throw Exception('HTTP ${r.statusCode}');
    return (jsonDecode(utf8.decode(r.bodyBytes)) as Map).cast<String, dynamic>();
  }

  Future<void> _ouvrir() async {
    for (var essai = 0;; essai++) {
      try {
        _id = (await _poster('ouvrir', {'url': _chemin}))['id'] as String;
        break;
      } catch (_) {
        if (essai >= 2 || _etat > 1) return _finir(1006);
        await Future.delayed(Duration(seconds: essai + 1));
      }
    }
    if (_etat != 0) return;
    _etat = 1;
    unawaited(_recevoir());
    unawaited(_vider());
  }

  Future<void> _recevoir() async {
    var rate = 0;
    while (_etat == 1 || _etat == 2) {
      Map<String, dynamic> r;
      try {
        r = await _poster('recevoir', {'id': _id, 'apres': _apres}, delai: const Duration(seconds: 30));
        rate = 0;
      } catch (_) {
        // Réseau qui hoquette : on réessaie ; le serveur garde les messages jusqu'à ce qu'on les confirme.
        if (++rate > 6) return _finir(1006);
        await Future.delayed(Duration(milliseconds: (500 * rate).clamp(0, 4000)));
        continue;
      }
      if (_etat == 3) return;
      for (final m in (r['messages'] as List? ?? const [])) {
        final n = (m[0] as num).toInt();
        if (n <= _apres) continue;
        _apres = n;
        if (!_sortie.isClosed) _sortie.add(base64Decode(m[1] as String));
      }
      final ferme = r['ferme'];
      if (ferme is num) return _finir(ferme.toInt());
    }
  }

  @override
  void envoyer(Uint8List octets) {
    if (_etat > 1) return;
    _aEnvoyer.add(base64Encode(octets));
    if (_etat == 1) _vider();
  }

  Future<void> _vider() async {
    if (_envoiEnCours) return;
    _envoiEnCours = true;
    var rate = 0;
    while (_aEnvoyer.isNotEmpty && (_etat == 1 || _etat == 2)) {
      final lot = _aEnvoyer.take(50).toList();
      try {
        await _poster('envoyer', {'id': _id, 'depuis': _premier, 'messages': lot});
        _aEnvoyer.removeRange(0, lot.length);
        _premier += lot.length;
        rate = 0;
      } catch (_) {
        if (++rate > 6) break;
        await Future.delayed(Duration(milliseconds: (500 * rate).clamp(0, 4000))); // le serveur ignore un renvoi
      }
    }
    _envoiEnCours = false;
  }

  @override
  Future<void> fermer([int code = 1000]) async {
    if (_etat > 1) return;
    final ouvert = _etat == 1;
    _etat = 2;
    if (ouvert) {
      // Ce qui a déjà été donné (« quitter la table ») part avant la fermeture.
      await _vider();
      try { await _poster('fermer', {'id': _id, 'code': code}); } catch (_) {}
    }
    _finir(code);
  }

  void _finir(int code) {
    if (_etat == 3) return;
    _etat = 3;
    _code = code;
    _sortie.close();
  }
}
