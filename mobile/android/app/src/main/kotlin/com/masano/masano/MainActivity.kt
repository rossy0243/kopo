package com.masano.masano

import android.app.ActivityManager
import android.app.NotificationChannel
import android.app.NotificationManager
import android.os.Build
import android.os.Bundle
import io.flutter.embedding.android.FlutterActivity
import io.flutter.embedding.engine.FlutterEngine
import io.flutter.plugin.common.MethodChannel

class MainActivity : FlutterActivity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        // Bord à bord dès la première image, aussi avant Android 15 (équivalent de enableEdgeToEdge(),
        // que FlutterActivity n'offre pas) : les encarts sont gérés côté Flutter par SafeArea.
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) window.setDecorFitsSystemWindows(false)
        super.onCreate(savedInstanceState)
        creerCanaux()
    }

    // Mémoire du téléphone, lue au démarrage (commun/appareil.dart) : sur un petit téléphone, l'appli passe d'elle-même
    // en animations réduites.
    override fun configureFlutterEngine(flutterEngine: FlutterEngine) {
        super.configureFlutterEngine(flutterEngine)
        MethodChannel(flutterEngine.dartExecutor.binaryMessenger, "masano/appareil").setMethodCallHandler { appel, reponse ->
            if (appel.method != "memoire") { reponse.notImplemented(); return@setMethodCallHandler }
            val gestion = getSystemService(ACTIVITY_SERVICE) as? ActivityManager
            val infos = ActivityManager.MemoryInfo()
            gestion?.getMemoryInfo(infos)
            reponse.success(mapOf("totalMo" to (infos.totalMem / (1024 * 1024)).toInt(), "petit" to (gestion?.isLowRamDevice ?: false)))
        }
    }

    // Canaux de notification (Android 8+) : le serveur envoie channel_id = type du message.
    // Sans eux, Android range tout dans un canal « Divers » sans son ni bandeau.
    private fun creerCanaux() {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return
        val gestion = getSystemService(NotificationManager::class.java) ?: return
        val canaux = listOf(
            NotificationChannel("invitation", "Invitations à jouer", NotificationManager.IMPORTANCE_HIGH).apply { description = "Un ami t'invite à sa table" },
            NotificationChannel("ami", "Amis", NotificationManager.IMPORTANCE_DEFAULT).apply { description = "Demandes d'ami reçues et acceptées" },
            NotificationChannel("match", "Match du jour", NotificationManager.IMPORTANCE_DEFAULT).apply { description = "Rappel du Match du jour à 19 h" },
            NotificationChannel("annonce", "Annonces", NotificationManager.IMPORTANCE_DEFAULT).apply { description = "Nouveautés et messages de Masano" },
            NotificationChannel("fleuve", "Le Fleuve", NotificationManager.IMPORTANCE_DEFAULT).apply { description = "Un ami t'a dépassé, course de la semaine" },
        )
        gestion.createNotificationChannels(canaux)
    }
}
