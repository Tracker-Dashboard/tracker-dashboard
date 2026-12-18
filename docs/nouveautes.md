# Historique des nouveautés

[Accueil](../README.md) · [English](changes.md)

## Décembre 2026

- **18 décembre — Sécurité des images Docker** · Mise à jour hebdomadaire des paquets Debian même si la base Node est inchangée. Les lectures HTML utilisent `css-what` 8.1.0. Le service navigateur embarque CloakBrowser 0.6.5 et `tar` 8.1.9 sans imposer de clé de licence.
- **18 décembre — [Cross-seeding](observabilite.md#cross-seeding)** · Suivi commun de cross-seed et qui, stockage Hydranos et file Cross-Seed-Enhanced facultative.
- **18 décembre — [qui et cross-seed](configuration.md#clients-bittorrent)** · Badges par service, avertissement en cas de marqueurs partagés et historique des automatisations RSS et des recherches dans la bibliothèque de qui. [Demande #272](https://github.com/Tracker-Dashboard/tracker-dashboard/issues/272)

- **17 décembre — Observabilité** · Collecteurs multi-instances, historique des recherches et des grabs, comparaison manuelle et suivi des transferts.

- **5 décembre — Draupnirr, YGGReborn et ZXX CLUB :** l’ancien nom intégré "Yggrasil" devient automatiquement "Draupnirr" sur les instances existantes, en conservant les noms personnalisés et l’identifiant technique. Les connexions HTTP YGGReborn et ZXX transmettent les champs cachés du formulaire, dont le jeton CSRF.

## Novembre 2026

- **13 novembre — Proxy facultatif :** les trackers ne sont plus bloqués sans proxy actif et la case "Autoriser explicitement la connexion directe sans proxy" disparaît. Sans proxy, la connexion est directe ; un proxy global ou par tracker reste disponible. Voir [Proxies](configuration.md#proxies). ([#250](https://github.com/Tracker-Dashboard/tracker-dashboard/pull/250))
- **13 novembre — Session expirée :** lorsque la session de la WebUI a expiré ou a été fermée dans un autre onglet, le dashboard renvoie vers la page de connexion au lieu de rester sur des cartes vides, puis ramène sur la vue d’origine après reconnexion. ([#247](https://github.com/Tracker-Dashboard/tracker-dashboard/pull/247))
- **13 novembre — Draupnirr (HTTP 419) :** les instances encore configurées sur `yggrasil.xyz` passent automatiquement sur `draupnirr.xyz`, un domaine personnalisé n’étant jamais modifié. Les cookies reçus après une redirection vers un autre domaine sont rattachés au bon site. ([#246](https://github.com/Tracker-Dashboard/tracker-dashboard/pull/246))
- **12 novembre — Une adresse pour chaque vue :** dashboard, graphiques, fiches, configuration et notifications ont leur propre adresse (`#/fiche/<tracker>`, `#/trackers/<tracker>`…). Le bouton Retour, F5, les favoris et l’ouverture dans un nouvel onglet fonctionnent ; après connexion, on revient sur la page demandée. ([#244](https://github.com/Tracker-Dashboard/tracker-dashboard/pull/244))
- **12 novembre — ZXX CLUB et ABNormal :** ajout de ZXX CLUB (connexion via navigateur, Cloudflare Turnstile pris en charge). Le nombre de torrents en seed est désormais compté sur les listes paginées, ce qui sert notamment à ABNormal. ([#243](https://github.com/Tracker-Dashboard/tracker-dashboard/pull/243), [#245](https://github.com/Tracker-Dashboard/tracker-dashboard/pull/245))
- **8 novembre — Tigers-DL et AstraTorrent :** Tigers-DL est lu sur `mon-compte.php`, `mybonus.php` ayant disparu ; AstraTorrent est aussi lu sur son cockpit mobile. Les notifications globales et par tracker ne sont plus envoyées en double, le nom de l’application reste entier dans la barre latérale et le README est disponible en anglais. ([#240](https://github.com/Tracker-Dashboard/tracker-dashboard/pull/240), [#241](https://github.com/Tracker-Dashboard/tracker-dashboard/pull/241))
- **5 novembre — Version anglaise :** interface, page de connexion, messages d’erreur, notifications et journaux du conteneur sont traduits, avec un sélecteur à drapeaux 🇫🇷 / 🇬🇧. ([#237](https://github.com/Tracker-Dashboard/tracker-dashboard/pull/237))
- **4 novembre — 27 nouveaux trackers :** 52PT, Blutopia, BwTorrents, CarPT, HD-Space, HDVideo, HomieHelpDesk, ItaTorrents, Kufei, LST, MuseBootlegs, NetHD, New-Asgard, Nirvana, OKPT, Panda, PT分享站 (itzmx), PWTorrents, ReelFLiX, SportsCult, Team CT Game, TeamHD, Torrenteros, TribalMixes, UBits, UniOtaku et YUSCENE. ([#235](https://github.com/Tracker-Dashboard/tracker-dashboard/pull/235))
- **1er novembre — cookies `__Host-` :** les cookies `__Host-` et `__Secure-` collés sont de nouveau transmis lors du repli HTTP. L’indication de date d’expiration ajoutée par la #232 est retirée : la date inscrite dans un cookie exporté ne dit pas si le tracker l’accepte encore. ([#233](https://github.com/Tracker-Dashboard/tracker-dashboard/pull/233))
- **1er novembre — Nostradamus, Memphis et Tigers-DL :** Nostradamus lu sur ses nouvelles pages `/user/profile/` ; page de connexion Memphis de nouveau reconnue (thème sombre) ; connexion Tigers-DL adaptée à la plateforme V3. ([#232](https://github.com/Tracker-Dashboard/tracker-dashboard/pull/232))
- **1er novembre — AstraTorrent V4 et SpeedApp :** statistiques AstraTorrent lues sur le nouveau tableau de bord du compte (Upload/Download réels, Karma, seeds actifs), sans perdre la compatibilité V3 ; trafic SpeedApp lu depuis les données du profil, désormais affiché en Vue. ([#231](https://github.com/Tracker-Dashboard/tracker-dashboard/pull/231))

## Octobre 2026

- **26 octobre — MAM :** statistiques lues par l’API JSON du site avec le seul cookie `mam_id`. ([#230](https://github.com/Tracker-Dashboard/tracker-dashboard/pull/230))
- **24 octobre — C411 :** solde Zen affiché dans la case Bonus, en plus du seeding. ([#226](https://github.com/Tracker-Dashboard/tracker-dashboard/pull/226))
- **23–24 octobre — Cartes de hauteur constante :** l’alerte "Login KO" s’affiche dans une bulle et la zone des badges garde la même hauteur d’une carte à l’autre. ([#223](https://github.com/Tracker-Dashboard/tracker-dashboard/pull/223), [#228](https://github.com/Tracker-Dashboard/tracker-dashboard/pull/228))
- **22 octobre — Échecs de connexion plus visibles :** encadré "Login en échec" repliable lorsque l’API fournit encore les statistiques, notifications aux erreurs raccourcies et conservation de l’alerte après redémarrage. ([#221](https://github.com/Tracker-Dashboard/tracker-dashboard/pull/221), [#222](https://github.com/Tracker-Dashboard/tracker-dashboard/pull/222))
- **22 octobre — Images Docker et sécurité :** actualisation de la base Node 22, contrôle hebdomadaire de sa disponibilité et scan des images publiées ; reconstruction hebdomadaire uniquement si la base a changé. ([#219](https://github.com/Tracker-Dashboard/tracker-dashboard/pull/219), [#220](https://github.com/Tracker-Dashboard/tracker-dashboard/pull/220))
- **17 octobre — AstraTorrent V3 :** correction des volumes, du Karma et des seeds sur le nouveau portail, prise en compte de l’absence de ratio et conservation des associations avec les annonces historiques. ([#217](https://github.com/Tracker-Dashboard/tracker-dashboard/pull/217))
- **12 octobre — Nostradamus :** download et seeding lus depuis la page Activity ; taux journalier laissé vide lorsqu’il n’est pas disponible. ([#214](https://github.com/Tracker-Dashboard/tracker-dashboard/pull/214))
- **9 octobre — Statistiques par API :** clés personnelles, choix de la source des statistiques, badges API/API KO, suivi des H&R lorsque disponible et maintien de l’alerte si la connexion au site échoue malgré une API fonctionnelle. Lecture V3X plus précise et corrections des unités sur HD-Forever et TR4KER. ([#213](https://github.com/Tracker-Dashboard/tracker-dashboard/pull/213))
- **6–7 octobre — SceneTime et TorrentBytes :** ajout des deux trackers et lecture de leur classe de membre ; SceneTime utilise un cookie de session. ([#209](https://github.com/Tracker-Dashboard/tracker-dashboard/pull/209), [#210](https://github.com/Tracker-Dashboard/tracker-dashboard/pull/210), [#211](https://github.com/Tracker-Dashboard/tracker-dashboard/pull/211))
- **4 octobre — V3X :** seeding et points bonus lus depuis "Mon activité". ([#206](https://github.com/Tracker-Dashboard/tracker-dashboard/pull/206))

## Septembre 2026

- **26 septembre — TRAWL :** correction du niveau de journalisation fourni dans Compose et les templates Unraid. ([#204](https://github.com/Tracker-Dashboard/tracker-dashboard/pull/204))
- **23 septembre — Runtime navigateur :** dépendances CloakBrowser isolées de l’application principale, publication indépendante et compatibilité contrôlée par version de protocole. ([#201](https://github.com/Tracker-Dashboard/tracker-dashboard/pull/201), [#202](https://github.com/Tracker-Dashboard/tracker-dashboard/pull/202))
- **21–22 septembre — TR4KER :** lecture des points bonus, du seeding et de la classe de membre. ([#199](https://github.com/Tracker-Dashboard/tracker-dashboard/pull/199), [#200](https://github.com/Tracker-Dashboard/tracker-dashboard/pull/200))
- **21 septembre — Planification avec cookie seul :** les trackers sans identifiants mais avec un cookie enregistré participent aux rafraîchissements automatiques. ([#198](https://github.com/Tracker-Dashboard/tracker-dashboard/pull/198))
- **20 septembre — Sessions et nouveaux trackers :** C411 passe au cookie de session uniquement ; ajout de PassThePopcorn avec authentification par cookie. ([#195](https://github.com/Tracker-Dashboard/tracker-dashboard/pull/195), [#192](https://github.com/Tracker-Dashboard/tracker-dashboard/pull/192))
- **17–20 septembre — Interface :** actions des cartes sous forme d’icônes accessibles et corrections de la disposition des cartes étroites et des champs de configuration. ([#187](https://github.com/Tracker-Dashboard/tracker-dashboard/pull/187), [#193](https://github.com/Tracker-Dashboard/tracker-dashboard/pull/193), [#194](https://github.com/Tracker-Dashboard/tracker-dashboard/pull/194))
- **1er septembre — Draupnirr :** nouveau nom et domaine de l’ancien Yggrasil ; l’identifiant technique `yggrasil` est conservé pour préserver la configuration existante.
