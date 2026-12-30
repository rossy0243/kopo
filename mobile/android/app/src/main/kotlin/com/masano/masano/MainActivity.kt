package com.masano.masano

import android.app.ActivityManager
import android.app.NotificationChannel
import android.app.NotificationManager
import android.content.Intent
import android.content.pm.verify.domain.DomainVerificationManager
import android.content.pm.verify.domain.DomainVerificationUserState
import android.net.Uri
import android.os.Build
import android.provider.Settings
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
        // Liens masano.online (commun/liens_appli.dart) : Android 12+ dit si l'appli les ouvre d'elle-même. Sinon (vérification
        // ratée à l'installation, ou « Ouvrir les liens compatibles » coupé), chaque lien passe par le navigateur et y laisse
        // un onglet : l'appli propose alors d'ouvrir le réglage « Ouvrir par défaut » de Masano.
        MethodChannel(flutterEngine.dartExecutor.binaryMessenger, "masano/liens").setMethodCallHandler { appel, reponse ->
            when (appel.method) {
                "etat" -> reponse.success(etatLiens())
                "reglages" -> reponse.success(ouvrirReglagesLiens())
                else -> reponse.notImplemented()
            }
        }
    }

    // null : impossible à savoir (Android 11 et moins). Sinon : vrai si masano.online s'ouvre directement dans l'appli.
    private fun etatLiens(): Boolean? {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.S) return null
        return try {
            val gestion = getSystemService(DomainVerificationManager::class.java) ?: return null
            val etat = gestion.getDomainVerificationUserState(packageName) ?: return null
            val hote = etat.hostToStateMap["masano.online"]
            etat.isLinkHandlingAllowed && (hote == DomainVerificationUserState.DOMAIN_STATE_VERIFIED || hote == DomainVerificationUserState.DOMAIN_STATE_SELECTED)
        } catch (e: Exception) { null }
    }

    // Réglage « Ouvrir par défaut » de Masano (Android 12+), sinon la fiche de l'appli dans les réglages.
    private fun ouvrirReglagesLiens(): Boolean {
        val paquet = Uri.parse("package:$packageName")
        val essais = buildList {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) add(Intent(Settings.ACTION_APP_OPEN_BY_DEFAULT_SETTINGS, paquet))
            add(Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, paquet))
        }
        for (i in essais) {
            try { startActivity(i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)); return true } catch (e: Exception) {}
        }
        return false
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
