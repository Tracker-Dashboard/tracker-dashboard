<p align="center">
  <img src="public/logo.png" alt="Tracker Dashboard" width="260">
</p>

# Tracker Dashboard

**Français** | [English](README.en.md)

Tracker Dashboard réunit les statistiques de vos trackers BitTorrent dans une interface web : upload, download, ratio, buffer, points bonus, torrents en seed et messages privés non lus, selon les données disponibles sur chaque site. Il planifie les visites, conserve un historique SQLite et compare les statistiques des trackers aux torrents présents dans vos clients BitTorrent.

Le projet est porté par l’organisation [Tracker-Dashboard](https://github.com/Tracker-Dashboard), en collaboration avec [Zup](https://github.com/Gusdezup) ([Autovisit-Web](https://github.com/Gusdezup/Autovisit-Web)). **Toute aide est la bienvenue** : corrections, nouveaux trackers, documentation et nouvelles fonctionnalités.

<p align="center">
  <strong>Vous l’utilisez ? Vous l’appréciez ?</strong>
  <a href="https://github.com/Tracker-Dashboard/tracker-dashboard/stargazers"><strong>⭐ Ajoutez une étoile !</strong></a>
</p>

## Sommaire

- [Fonctionnalités](#fonctionnalités)
- [Dernières nouveautés](#dernières-nouveautés)
- [Trackers intégrés](#trackers-intégrés)
- [Installation et premier démarrage](#installation-et-premier-démarrage)
- [Interface](#interface) · [Langues](#langues)
- [Cookies de session](#cookies-de-session-sites-à-captcha--cloudflare)
- [Statistiques via les API des trackers](#statistiques-via-les-api-des-trackers)
- [Double authentification des trackers](#double-authentification-2fa--totp)
- [Plusieurs comptes par tracker](#plusieurs-comptes-par-tracker)
- [Captures d’écran](#captures-décran)
- [Connexions automatiques](#connexions-automatiques)
- [Clients BitTorrent et cross-seed](#clients-bittorrent)
- [Notifications](#notifications)
- [Prometheus et Grafana](#prometheus-et-grafana)
- [Proxies](#proxies)
- [Runtime navigateur, FlareSolverr et TRAWL](#runtime-navigateur)
- [Lecture rapide](#lecture-rapide-curl-impersonate)
- [User-Agent aléatoire](#user-agent-aléatoire)
- [Sites intégrés et ajout d’un site](#sites-intégrés--ajout-dun-site)
- [Remerciements](#remerciements)

## Fonctionnalités

| Domaine | Ce que propose Tracker Dashboard |
| --- | --- |
| **[Observabilité](docs/observabilite.md)** | Prowlarr, Jackett, qBittorrent, Hydranos, SABnzbd, cross-seed, qui et Cross-Seed-Enhanced, historique SQLite, matrice des applications, transferts et comparateur manuel avec limite par indexeur |
| **Statistiques** | Cartes ou lignes, ratio, buffer, volumes UP/DL, bonus, classe de membre et MP non lus selon le tracker ; lecture des pages et API compatibles |
| **Historique** | Stockage SQLite, courbes d’évolution, comparaisons multi-trackers et calendrier des lectures réussies ou en échec |
| **Visites automatiques** | Planification globale ou individuelle, rafraîchissement manuel, cache et nouvelles tentatives après certains échecs |
| **Comptes multiples** | Duplication d’un tracker, identifiants et historique indépendants, noms personnalisables et attribution des torrents par passkey |
| **Clients BitTorrent** | qBittorrent et ruTorrent/rTorrent, rapprochement des annonces, comparaison du seeding et liens vers cross-seed et qui |
| **Authentification des trackers** | Identifiants, cookies de session, TOTP et clés API selon les méthodes prises en charge par chaque site |
| **Réseau et navigateurs** | Proxies HTTP/HTTPS/SOCKS/SSH, curl-impersonate, runtime Chromium séparé, CloakBrowser facultatif et replis FlareSolverr/TRAWL |
| **Notifications** | Discord, Apprise, e-mail et ntfy ; réglages globaux ou par tracker, erreurs, rétablissements, statistiques et seuils |
| **Supervision** | Export Prometheus protégé par jeton et tableau de bord Grafana fourni |
| **Personnalisation** | Thèmes clair/sombre/système, taille des cartes, notes, incidents connus et assistant d’ajout de trackers |

### Observabilité BitTorrent et Usenet

Dans **Observabilité → Collecteurs**, ajouter et tester une source, puis activer sa collecte. Le comparateur lance des recherches uniquement sur demande. Un grab ne confirme pas un téléchargement. [Configuration, métriques, limites et rétention](docs/observabilite.md).

Pour Hydranos, créer une fiche qBittorrent par moteur avec le suffixe `/api/engines/<id>` dans l’URL. Les clients BitTorrent et les collecteurs utilisent le même format.

Dans **Applications**, distinguez les recherches, les flux RSS et les grabs réussis. "Application non identifiée" regroupe les appels classés "Other" par Prowlarr. "Source absente" indique qu’aucun nom n’est disponible. Un addon peut récupérer les fichiers .torrent de ses résultats avant toute sélection.

**Cross-seeding** rassemble les appels de Prowlarr, les injections de [cross-seed](https://github.com/cross-seed/cross-seed), les résultats de [qui](https://github.com/autobrr/qui) et le seed constaté dans qBittorrent ou [Hydranos](https://github.com/Kheopsian/Hydranos). Comparez les trackers et les moteurs, suivez le trafic et consultez les groupes de fichiers partagés. [Cross-Seed-Enhanced](https://github.com/Gusdezup/Cross-Seed-Enhanced) ajoute en option sa file d’attente. [Configurer le suivi](docs/observabilite.md#cross-seeding).

![Cross-seeding sur données fictives](screens/qui/qui-fr.png)

![Observabilité BitTorrent et Usenet](screens/observability/overview-fr.png)

[Performances par indexeur](screens/observability/indexers-fr.png) · [Applications](screens/observability/apps-fr.png) · [Transferts](screens/observability/transfers-fr.png) · [Comparateur](screens/observability/compare-fr.png)

<details>
<summary>Voir les résultats communs et exclusifs de deux trackers</summary>

![Recherche fictive avec 23 résultats communs, 10 propres au premier tracker et 5 au second](screens/observability/compare-fr.png)

</details>

### Fusion automatique des contributions

Les contrôles de PR s’exécutent en lecture seule, y compris au passage d’un brouillon à une PR prête pour revue. Après leur réussite, `PR Branch Preparation` s’exécute depuis `main` via `workflow_run`. Il vérifie l’identité du workflow, la PR interne, les identifiants GitHub autorisés (Aerya et Dependabot), la base et la révision testée. Les trois tâches Node, Docker avec scan et runtime navigateur doivent réussir lors de la même tentative. Le scan signale les vulnérabilités sans bloquer la tâche.

Si GitHub indique un état instable ou indéterminé, le workflow réévalue la PR en lecture seule toutes les 30 secondes, jusqu’à 60 fois. La fusion exige toujours un état `clean` et la même révision. Après expiration, vérifier les builds puis relancer tous les contrôles.

Les forks, brouillons et changements de fichiers dans `.github/workflows/`, renommages inclus, sont exclus de la fusion automatique. En cas de tentative partielle, relancer tous les contrôles. Une branche en retard doit d’abord être mise à jour. La fusion squash reste soumise aux protections de `main`. Après confirmation de la fusion, le workflow déclenche la publication de l’application et, si nécessaire, du runtime navigateur. Aucun jeton personnel requis.

## Dernières nouveautés

<details>
<summary>Afficher les dernières nouveautés</summary>

Évolutions intégrées à la branche principale, des plus récentes aux plus anciennes. La disponibilité sur votre instance dépend de l’image installée.

### Décembre 2026

- **18 décembre — Cross-seeding** · Suivi commun de cross-seed et qui, stockage Hydranos et file Cross-Seed-Enhanced facultative.
- **18 décembre — [qui et cross-seed](#clients-bittorrent)** · Badges par service, avertissement en cas de marqueurs partagés et historique des automatisations RSS et des recherches dans la bibliothèque de qui. [Demande #272](https://github.com/Tracker-Dashboard/tracker-dashboard/issues/272)

- **17 décembre — Observabilité** · Collecteurs multi-instances, historique des recherches et des grabs, comparaison manuelle et suivi des transferts.

- **5 décembre — Draupnirr, YGGReborn et ZXX CLUB :** l’ancien nom intégré « Yggrasil » devient automatiquement « Draupnirr » sur les instances existantes, en conservant les noms personnalisés et l’identifiant technique. Les connexions HTTP YGGReborn et ZXX transmettent les champs cachés du formulaire, dont le jeton CSRF.

### Novembre 2026

- **13 novembre — Proxy facultatif :** les trackers ne sont plus bloqués sans proxy actif et la case « Autoriser explicitement la connexion directe sans proxy » disparaît. Sans proxy, la connexion est directe ; un proxy global ou par tracker reste disponible. Voir [Proxies](#proxies). ([#250](https://github.com/Tracker-Dashboard/tracker-dashboard/pull/250))
- **13 novembre — Session expirée :** lorsque la session de la WebUI a expiré ou a été fermée dans un autre onglet, le dashboard renvoie vers la page de connexion au lieu de rester sur des cartes vides, puis ramène sur la vue d’origine après reconnexion. ([#247](https://github.com/Tracker-Dashboard/tracker-dashboard/pull/247))
- **13 novembre — Draupnirr (HTTP 419) :** les instances encore configurées sur `yggrasil.xyz` passent automatiquement sur `draupnirr.xyz`, un domaine personnalisé n’étant jamais modifié. Les cookies reçus après une redirection vers un autre domaine sont rattachés au bon site. ([#246](https://github.com/Tracker-Dashboard/tracker-dashboard/pull/246))
- **12 novembre — Une adresse pour chaque vue :** dashboard, graphiques, fiches, configuration et notifications ont leur propre adresse (`#/fiche/<tracker>`, `#/trackers/<tracker>`…). Le bouton Retour, F5, les favoris et l’ouverture dans un nouvel onglet fonctionnent ; après connexion, on revient sur la page demandée. ([#244](https://github.com/Tracker-Dashboard/tracker-dashboard/pull/244))
- **12 novembre — ZXX CLUB et ABNormal :** ajout de ZXX CLUB (connexion via navigateur, Cloudflare Turnstile pris en charge). Le nombre de torrents en seed est désormais compté sur les listes paginées, ce qui sert notamment à ABNormal. ([#243](https://github.com/Tracker-Dashboard/tracker-dashboard/pull/243), [#245](https://github.com/Tracker-Dashboard/tracker-dashboard/pull/245))
- **8 novembre — Tigers-DL et AstraTorrent :** Tigers-DL est lu sur `mon-compte.php`, `mybonus.php` ayant disparu ; AstraTorrent est aussi lu sur son cockpit mobile. Les notifications globales et par tracker ne sont plus envoyées en double, le nom de l’application reste entier dans la barre latérale et le README est disponible en anglais. ([#240](https://github.com/Tracker-Dashboard/tracker-dashboard/pull/240), [#241](https://github.com/Tracker-Dashboard/tracker-dashboard/pull/241))
- **5 novembre — Version anglaise :** interface, page de connexion, messages d’erreur, notifications et journaux du conteneur sont traduits, avec un sélecteur à drapeaux 🇫🇷 / 🇬🇧. Voir [Langues](#langues). ([#237](https://github.com/Tracker-Dashboard/tracker-dashboard/pull/237))
- **4 novembre — 27 nouveaux trackers :** 52PT, Blutopia, BwTorrents, CarPT, HD-Space, HDVideo, HomieHelpDesk, ItaTorrents, Kufei, LST, MuseBootlegs, NetHD, New-Asgard, Nirvana, OKPT, Panda, PT分享站 (itzmx), PWTorrents, ReelFLiX, SportsCult, Team CT Game, TeamHD, Torrenteros, TribalMixes, UBits, UniOtaku et YUSCENE. ([#235](https://github.com/Tracker-Dashboard/tracker-dashboard/pull/235))
- **1er novembre — cookies `__Host-` :** les cookies `__Host-` et `__Secure-` collés sont de nouveau transmis lors du repli HTTP. L’indication de date d’expiration ajoutée par la #232 est retirée : la date inscrite dans un cookie exporté ne dit pas si le tracker l’accepte encore. ([#233](https://github.com/Tracker-Dashboard/tracker-dashboard/pull/233))
- **1er novembre — Nostradamus, Memphis et Tigers-DL :** Nostradamus lu sur ses nouvelles pages `/user/profile/` ; page de connexion Memphis de nouveau reconnue (thème sombre) ; connexion Tigers-DL adaptée à la plateforme V3. ([#232](https://github.com/Tracker-Dashboard/tracker-dashboard/pull/232))
- **1er novembre — AstraTorrent V4 et SpeedApp :** statistiques AstraTorrent lues sur le nouveau tableau de bord du compte (Upload/Download réels, Karma, seeds actifs), sans perdre la compatibilité V3 ; trafic SpeedApp lu depuis les données du profil, désormais affiché en Vue. ([#231](https://github.com/Tracker-Dashboard/tracker-dashboard/pull/231))

### Octobre 2026

- **26 octobre — MAM :** statistiques lues par l’API JSON du site avec le seul cookie `mam_id`. ([#230](https://github.com/Tracker-Dashboard/tracker-dashboard/pull/230))
- **24 octobre — C411 :** solde Zen affiché dans la case Bonus, en plus du seeding. ([#226](https://github.com/Tracker-Dashboard/tracker-dashboard/pull/226))
- **23–24 octobre — Cartes de hauteur constante :** l’alerte « Login KO » s’affiche dans une bulle et la zone des badges garde la même hauteur d’une carte à l’autre. ([#223](https://github.com/Tracker-Dashboard/tracker-dashboard/pull/223), [#228](https://github.com/Tracker-Dashboard/tracker-dashboard/pull/228))
- **22 octobre — Échecs de connexion plus visibles :** encadré « Login en échec » repliable lorsque l’API fournit encore les statistiques, notifications aux erreurs raccourcies et conservation de l’alerte après redémarrage. ([#221](https://github.com/Tracker-Dashboard/tracker-dashboard/pull/221), [#222](https://github.com/Tracker-Dashboard/tracker-dashboard/pull/222))
- **22 octobre — Images Docker et sécurité :** actualisation de la base Node 22, contrôle hebdomadaire de sa disponibilité et scan des images publiées ; reconstruction hebdomadaire uniquement si la base a changé. ([#219](https://github.com/Tracker-Dashboard/tracker-dashboard/pull/219), [#220](https://github.com/Tracker-Dashboard/tracker-dashboard/pull/220))
- **17 octobre — AstraTorrent V3 :** correction des volumes, du Karma et des seeds sur le nouveau portail, prise en compte de l’absence de ratio et conservation des associations avec les annonces historiques. ([#217](https://github.com/Tracker-Dashboard/tracker-dashboard/pull/217))
- **12 octobre — Nostradamus :** download et seeding lus depuis la page Activity ; taux journalier laissé vide lorsqu’il n’est pas disponible. ([#214](https://github.com/Tracker-Dashboard/tracker-dashboard/pull/214))
- **9 octobre — Statistiques par API :** clés personnelles, choix de la source des statistiques, badges API/API KO, suivi des H&R lorsque disponible et maintien de l’alerte si la connexion au site échoue malgré une API fonctionnelle. Lecture V3X plus précise et corrections des unités sur HD-Forever et TR4KER. ([#213](https://github.com/Tracker-Dashboard/tracker-dashboard/pull/213))
- **6–7 octobre — SceneTime et TorrentBytes :** ajout des deux trackers et lecture de leur classe de membre ; SceneTime utilise un cookie de session. ([#209](https://github.com/Tracker-Dashboard/tracker-dashboard/pull/209), [#210](https://github.com/Tracker-Dashboard/tracker-dashboard/pull/210), [#211](https://github.com/Tracker-Dashboard/tracker-dashboard/pull/211))
- **4 octobre — V3X :** seeding et points bonus lus depuis « Mon activité ». ([#206](https://github.com/Tracker-Dashboard/tracker-dashboard/pull/206))

### Septembre 2026

- **26 septembre — TRAWL :** correction du niveau de journalisation fourni dans Compose et les templates Unraid. ([#204](https://github.com/Tracker-Dashboard/tracker-dashboard/pull/204))
- **23 septembre — Runtime navigateur :** dépendances CloakBrowser isolées de l’application principale, publication indépendante et compatibilité contrôlée par version de protocole. ([#201](https://github.com/Tracker-Dashboard/tracker-dashboard/pull/201), [#202](https://github.com/Tracker-Dashboard/tracker-dashboard/pull/202))
- **21–22 septembre — TR4KER :** lecture des points bonus, du seeding et de la classe de membre. ([#199](https://github.com/Tracker-Dashboard/tracker-dashboard/pull/199), [#200](https://github.com/Tracker-Dashboard/tracker-dashboard/pull/200))
- **21 septembre — Planification avec cookie seul :** les trackers sans identifiants mais avec un cookie enregistré participent aux rafraîchissements automatiques. ([#198](https://github.com/Tracker-Dashboard/tracker-dashboard/pull/198))
- **20 septembre — Sessions et nouveaux trackers :** C411 passe au cookie de session uniquement ; ajout de PassThePopcorn avec authentification par cookie. ([#195](https://github.com/Tracker-Dashboard/tracker-dashboard/pull/195), [#192](https://github.com/Tracker-Dashboard/tracker-dashboard/pull/192))
- **17–20 septembre — Interface :** actions des cartes sous forme d’icônes accessibles et corrections de la disposition des cartes étroites et des champs de configuration. ([#187](https://github.com/Tracker-Dashboard/tracker-dashboard/pull/187), [#193](https://github.com/Tracker-Dashboard/tracker-dashboard/pull/193), [#194](https://github.com/Tracker-Dashboard/tracker-dashboard/pull/194))
- **1er septembre — Draupnirr :** nouveau nom et domaine de l’ancien Yggrasil ; l’identifiant technique `yggrasil` est conservé pour préserver la configuration existante.

Les fonctionnalités plus anciennes sont présentées dans les sections ci-dessous. L’[historique des modifications](https://github.com/Tracker-Dashboard/tracker-dashboard/commits/main/) permet de retrouver les autres corrections et mises à jour de dépendances.

</details>

## Trackers intégrés

Tracker Dashboard reconnaît d’emblée les trackers ci-dessous. Pour un autre site, consultez [Sites intégrés et ajout d’un site](#sites-intégrés--ajout-dun-site).

<details>
<summary>Afficher les 78 trackers intégrés</summary>

La colonne **API** signale les définitions qui proposent une lecture par clé API personnelle ; le preset UNIT3D la permet aussi pour les sites compatibles.

| Tracker | Moteur | API |
|---|---|:---:|
| [52PT](https://52pt.site) | Définition dédiée |  |
| [ABNormal](https://abn.lol) | Définition dédiée |  |
| [Anthelion](https://anthelion.me) | Gazelle |  |
| [AstraTorrent](https://astratorrent.la) | Définition dédiée |  |
| [AvistaZ](https://avistaz.to) | AvistaZ Network |  |
| [BitPorn](https://bitporn.eu) | UNIT3D |  |
| [Blutopia](https://blutopia.cc) | UNIT3D |  |
| [BroadcasTheNet](https://broadcasthe.net) | Définition dédiée |  |
| [BrokenStones](https://brokenstones.is) | Gazelle |  |
| [BwTorrents](https://bwtorrents.tv) | Définition dédiée |  |
| [C411](https://c411.org) | Définition dédiée |  |
| [CarPT](https://carpt.net) | Définition dédiée |  |
| [CinemaZ](https://cinemaz.to) | AvistaZ Network |  |
| [CrazySpirits](https://crazyspirits.com) | Définition dédiée |  |
| [DarkPeers](https://darkpeers.org) | UNIT3D |  |
| [DigitalCore](https://digitalcore.club) | Définition dédiée |  |
| [Draupnirr](https://draupnirr.xyz) | Définition dédiée |  |
| [Empornium](https://www.empornium.sx) | Gazelle |  |
| [ExoticaZ](https://exoticaz.to) | AvistaZ Network |  |
| [G3MINI](https://gemini-tracker.org) | UNIT3D |  |
| [Generation-Free](https://generation-free.org) | UNIT3D |  |
| [HappyFappy](https://www.happyfappy.net) | Gazelle |  |
| [HD-Forever](https://hdf.world) | Gazelle | ✓ |
| [HD-Only](https://hd-only.org) | Gazelle |  |
| [HD-Space](https://hd-space.org) | Définition dédiée |  |
| [HDBits](https://hdbits.org) | Définition dédiée |  |
| [HDVideo](https://hdvideo.top) | Définition dédiée |  |
| [HomieHelpDesk (HHD)](https://homiehelpdesk.net) | UNIT3D |  |
| [IPTorrents](https://www.iptorrents.com) | Définition dédiée |  |
| [ItaTorrents](https://itatorrents.xyz) | UNIT3D |  |
| [KaraGarga](https://karagarga.in) | Définition dédiée |  |
| [Kufei (库非)](https://kufei.org) | Définition dédiée |  |
| [KuFirc](https://kufirc.com) | Gazelle |  |
| [Les Rescapés de Ygg](https://lesrescapesdeygg.org) | Définition dédiée |  |
| [LeSaloon v2](https://lesaloonv2-0.net) | Définition dédiée |  |
| [LST](https://lst.gg) | UNIT3D |  |
| [MAM](https://www.myanonamouse.net) | Définition dédiée |  |
| [Memphis](https://memphis.fit) | Définition dédiée |  |
| [Milkie](https://milkie.cc) | Définition dédiée |  |
| [MuseBootlegs](https://musebootlegs.com) | Définition dédiée |  |
| [NetHD](https://nethd.org) | Définition dédiée |  |
| [New-Asgard](https://new-asgard.xyz) | Définition dédiée |  |
| [Nirvana](https://nirvana.li) | UNIT3D |  |
| [Nostradamus](https://nostradamus.foo) | Définition dédiée |  |
| [OKPT](https://www.okpt.net) | Définition dédiée |  |
| [Oldtoons](https://oldtoons.world) | UNIT3D |  |
| [Orpheus](https://orpheus.network) | Gazelle | ✓ |
| [Panda](https://pandapt.net) | Définition dédiée |  |
| [PassThePopcorn](https://passthepopcorn.me) | Gazelle | ✓ |
| [Phoenix Project](https://phoenixproject.app) | Gazelle | ✓ |
| [PrivateHD](https://privatehd.to) | AvistaZ Network |  |
| [PT分享站 (itzmx)](https://pt.itzmx.com) | Définition dédiée |  |
| [PussyTorrents](https://pussytorrents.org) | Définition dédiée |  |
| [PWTorrents](https://pwtorrents.net) | Définition dédiée |  |
| [Redacted](https://redacted.sh) | Gazelle | ✓ |
| [ReelFLiX](https://reelflix.cc) | UNIT3D |  |
| [SceneTime](https://www.scenetime.com) | Définition dédiée |  |
| [Seedpool](https://seedpool.org) | UNIT3D |  |
| [SexTorrent](https://sextorrent.myds.me) | UNIT3D |  |
| [SpeedApp](https://speedapp.io) | Définition dédiée |  |
| [SportsCult](https://sportscult.org) | Définition dédiée |  |
| [Team CT Game](https://tctg.pm) | Définition dédiée |  |
| [TeamFlix](https://tracker.teamflix.cc) | UNIT3D |  |
| [TeamHD](https://teamhd.org) | Définition dédiée |  |
| [The Old School](https://theoldschool.cc) | UNIT3D |  |
| [Tigers-DL](https://www.tigers-dl.net) | Définition dédiée |  |
| [TorrentBytes](https://www.torrentbytes.net) | Définition dédiée |  |
| [Torrenteros](https://torrenteros.org) | UNIT3D |  |
| [TorrentLeech](https://www.torrentleech.org) | Définition dédiée |  |
| [TR4KER](https://tr4ker.net) | Définition dédiée | ✓ |
| [TribalMixes](https://www.tribalmixes.com) | Définition dédiée |  |
| [UBits](https://ubits.club) | Définition dédiée |  |
| [UniOtaku](https://tracker.uniotaku.com) | Définition dédiée |  |
| [V3X](https://v3x.club) | Définition dédiée | ✓ |
| [World-in-HD](https://world-in-hd.org) | Définition dédiée |  |
| [YGGReborn](https://www.yggreborn.org) | Définition dédiée |  |
| [YUSCENE](https://yu-scene.net) | UNIT3D |  |
| [ZXX CLUB](https://zxxclub.com) | Définition dédiée |  |

</details>

## Installation et premier démarrage

Les images Docker sont publiées sur GHCR après un push sur `main`. Les PR issues de forks sont construites pour validation, sans publication ; après leur fusion, le push sur `main` assure la publication. Le déclenchement à la fermeture d’une PR fusionnée est réservé aux branches du dépôt pour conserver le repli utilisé par les fusions automatisées.

1. Créez une stack dans Dockge-Enhanced ou votre gestionnaire Docker Compose à partir du fichier [docker-compose.yml](docker-compose.yml) fourni. Il contient l’application principale, le runtime navigateur, FlareSolverr et TRAWL.
2. Choisissez le port publié sur l’hôte (`3000` par défaut) et un dossier persistant pour le montage `./config:/app/config`. Conservez et sauvegardez ce dossier : il contient votre configuration et l’historique.
3. Démarrez la stack, ouvrez `http://adresse-du-serveur:3000` (ou le port choisi), puis créez le compte administrateur de la WebUI.
4. Facultatif : dans **Configuration → Proxies**, configurez un proxy global ou des proxies par tracker. Sans proxy, les trackers sont contactés en connexion directe.
5. Ajoutez vos trackers, renseignez leurs identifiants ou leur cookie selon le site, puis configurez la fréquence des visites. Vous pouvez ensuite associer vos clients BitTorrent et vos notifications.

**Unraid :** des templates bêta permettent d’installer les services séparément. Consultez le [guide Unraid](unraid/README.md).

> [!NOTE]
> Le premier rafraîchissement peut prendre du temps, notamment pour les trackers lus via navigateur. Les dernières données valides sont conservées en cache. En cas d’échec ponctuel, relancez la lecture du tracker concerné et consultez sa fiche pour voir l’erreur.

## Interface

La navigation se fait depuis la barre latérale gauche. Le nom complet reste visible en haut ; les chevrons **<** et **>** permettent de fermer et de rouvrir le menu, sur ordinateur comme sur mobile.

La barre latérale donne accès aux vues suivantes :

- **Dashboard** : vue d'ensemble des trackers (cartes ou lignes, bascule sous le menu). Chaque carte peut porter un « incident connu » et une note libre.
- **Graphiques** : Global (UP/DL/seedtime agrégés), Évolution (par tracker ou « Tous »), comparaison multi-trackers (sélection libre des trackers), Totaux par tracker. Chaque graphe a un sélecteur de période et une plage de dates Du/Au.
- **Calendrier** : calendrier des refreshs (OK/KO par jour) ; un tracker en KO renvoie vers sa configuration.
- **Trackers activés** : accordéon listant les trackers actifs ; un clic ouvre la **fiche** du tracker.
- **Configuration** : *Ajouter un tracker* (sites non activés), *Configurer les actifs*, *Clients BitTorrent*, *Notifications* (Canaux, Notifications globales, Par tracker), *Proxies*, *Fréquence d'auto visite*.
- En bas : *Synchroniser les sites*, horodatage de dernière mise à jour, bascule de thème **Clair / Sombre / Système** et sélecteur de langue à drapeaux, déconnexion.

### Langues

Tracker Dashboard est disponible en **français** et en **anglais**. Le choix se fait par le sélecteur à drapeaux, en bas de la barre latérale ou en haut de la page de connexion. Il est mémorisé dans le navigateur ; à défaut, la langue du navigateur est utilisée, sinon le français.

La langue s'applique à toute l'application : interface, messages d'erreur des trackers et des tests, dates et nombres, notifications (Discord, Telegram, Apprise…) et journaux du conteneur. Le serveur suit la dernière langue choisie dans l'interface et la conserve au redémarrage.

Le français reste la langue source du code : chaque texte affiché est cherché dans un dictionnaire par langue, `public/i18n/<code>.js`. Pour ajouter une langue :

1. copier `public/i18n/en.js` en `public/i18n/<code>.js` (code à deux lettres), remplacer `.en =` par `.<code> =` et traduire les valeurs, jamais les clés françaises ;
2. ajouter une ligne dans `LANGUAGES` en tête de `public/i18n.js` (code, drapeau, nom, locale).

Le serveur réutilise ce moteur et ces dictionnaires (`src/i18n.ts`) : il n'y a qu'une source de traductions. `node scripts/check-i18n.mjs`, lancé par `check:integration`, échoue si un texte français des pages, des scripts ou du serveur n'a pas de traduction anglaise.

### Fiche d'un tracker

- En-tête : logo, nom, lien vers le site, badge de statut (OK / cassé / données anciennes).
- Stats actuelles : ratio, buffer, UP, DL, seed, torrents client.
- **Courbes d'évolution** : Volumes (UP / DL, buffer en option) et Ratio, sur 7 jours / 30 jours / Tout ou une plage Du/Au.
- **Comment ce tracker est lu** : mode de lecture (login auto / cookie collé / captcha), dernière lecture réussie, cookie et 2FA définis ou non.
- **Erreurs** : erreur en cours, erreurs récentes (7 jours), historique complet.
- **Notifications configurées** : reprend les notifications du menu Notifications applicables au tracker (sinon « Aucune »).
- **Torrents liés** : torrents détectés dans vos clients BitTorrent pour ce tracker (état, taille, UP/DL/ratio), avec import des associations non reconnues.

## Cookies de session (sites à CAPTCHA / Cloudflare)

Certains trackers protègent leur login par un CAPTCHA ou un challenge anti-bot (Cloudflare Turnstile…). Le navigateur headless ne peut pas les résoudre. Pour ces sites, fournissez directement un **cookie de session** : connectez-vous dans votre navigateur, exportez tous les cookies du site, puis collez-les dans **Configuration → Configurer les actifs → (le tracker) → Options avancées → Cookie de session**. Le dashboard les injecte avant chaque lecture et saute la page de login. **Les cookies doivent être créés avec la même IP de sortie que celle utilisée par ce tracker dans Tracker Dashboard** : activez donc dans votre navigateur le même proxy que celui configuré pour le tracker, ou utilisez la même connexion directe si aucun proxy ne lui est affecté. Vérifiez notamment que `cf_clearance` est présent pour les sites protégés par Cloudflare ; sinon, les sessions liées à l'IP et les cookies anti-bot seront refusés.

Trois formats auto-détectés :
- fichier **Netscape `cookies.txt`** ;
- export **JSON** d'une extension type *Cookie-Editor* ;
- chaîne brute `nom=valeur; nom2=valeur2` copiée depuis les DevTools.

Extensions pratiques : [cookies-txt](https://github.com/hrdl-github/cookies-txt), [Cookie-Editor](https://cookie-editor.com/), [Get cookies.txt LOCALLY](https://github.com/kairi003/Get-cookies.txt-LOCALLY).

Le cookie est optionnel et propre à chaque tracker ; il finit par expirer, il suffit alors d'en recoller un frais.

## Statistiques via les API des trackers

Lorsqu’une définition le permet, Tracker Dashboard peut compléter les données lues sur le site avec son API. Dans **Configuration → Configurer les actifs → (le tracker) → Options avancées**, renseignez votre **clé API personnelle**, et l’identifiant API si le site le demande, puis choisissez la source des statistiques : **Par défaut**, **API** ou **Scraping**. Une préférence globale permet de privilégier l’API quand elle est disponible.

Cette lecture est notamment prévue pour HD-Forever, Redacted, Orpheus, Phoenix Project, PassThePopcorn et TR4KER, ainsi que dans le preset UNIT3D pour les sites compatibles. Les champs disponibles dépendent du tracker. Les clés restent côté serveur et ne sont pas renvoyées en clair à l’interface.

**La clé API ne remplace pas la visite du site.** La connexion et la lecture habituelles restent tentées à chaque rafraîchissement. Si la connexion échoue mais que l’API répond, les statistiques restent visibles avec un avertissement **Login en échec**, car le compte peut ne plus être considéré comme actif par le site. Cet avertissement reste affiché après un redémarrage. Les badges **API** et **API KO** indiquent le résultat de la lecture complémentaire.

## Double authentification (2FA / TOTP)

Pour les trackers en 2FA basée sur le temps (TOTP), le dashboard génère lui-même le code à 6 chiffres. Renseignez le **secret 2FA** (clé base32 affichée à l'activation, ex. `JBSWY3DPEHPK3PXP`) dans **Options avancées → Secret 2FA (TOTP)** du tracker.

- Secret stocké côté serveur, jamais renvoyé en clair par l'API.
- Code calculé en local (RFC 6238, HMAC-SHA1, 6 chiffres, fenêtre 30 s).
- **Flux en deux étapes** (Laravel Fortify / UNIT3D) : le code est soumis automatiquement sur la page de challenge. Pris en charge en HTTP, curl-impersonate et navigateur.
- **Flux en une étape** : `login.otpField` ou placeholder `{{otp}}` dans le corps de login.

Laissez le champ vide pour les trackers sans 2FA.

## Plusieurs comptes par tracker

Pour suivre **plusieurs comptes sur un même site**, dupliquez un tracker : dans **Configuration → Configurer les actifs → (le tracker)**, cliquez sur **Dupliquer**. Un nouveau compte « (2) » est créé, prêt à recevoir ses identifiants.

- Le duplicata reprend la **même mécanique de login** que le tracker d'origine et **hérite automatiquement** des corrections de login publiées par la suite.
- **Identifiants, cookie, 2FA, profil navigateur, statistiques, planning et notifications sont indépendants** entre comptes.
- **Nom d'affichage modifiable** : sur la fiche de configuration de chaque compte, champ **Nom d'affichage** + **Renommer** (ex. « C411 », « C411 Alex », « C411 Ishem »).
- Dans la barre latérale (« Configurer les actifs » et « Trackers activés »), les comptes d'un même site sont **regroupés sous le nom du site**, dépliable.
- Un compte dupliqué est **supprimable** (bouton **Supprimer** sur sa fiche) ; le tracker intégré d'origine, lui, ne peut être que désactivé.

### Attribution des torrents par passkey

Quand un site a plusieurs comptes, les torrents de vos clients BitTorrent sont ventilés par **passkey** (celle présente dans l'URL d'annonce). Sur la **fiche** d'un compte, la section **Attribution des annonces** liste les passkeys détectées (affichées masquées) ; attribuez chacune au bon compte. Les torrents correspondants — et leurs statistiques — suivent alors le compte choisi. Avec un seul compte, rien ne change : l'attribution automatique par hôte reste utilisée.

## Captures d'écran

Captures de l’interface actuelle avec un jeu de démonstration entièrement fictif : statistiques, historique et compte d’exemple. Aucune donnée d’une installation personnelle n’est utilisée.

### Dashboard

Vue d’ensemble des trackers, badges API, messages non lus et comparaison du seeding entre site et client BitTorrent.

![Dashboard avec des statistiques fictives](screens/dashboard-fr.png)

<details>
<summary>Voir la fiche tracker, les graphiques et la configuration</summary>

### Fiche d’un tracker

Statistiques, évolution des volumes et du ratio, erreurs et torrents liés.

![Fiche tracker avec un historique fictif](screens/fiche-tracker-fr.png)

### Graphiques

Suivi global et évolution des statistiques à partir d’un historique de démonstration.

![Graphiques avec des données fictives](screens/graphiques-fr.png)

### Configuration

Compte fictif avec les options avancées de connexion par cookie et de double authentification (TOTP).

![Configuration avec un compte de démonstration](screens/configuration-fr.png)

</details>

## Connexions automatiques

La planification se règle dans **Configuration → Fréquence d'auto visite** :

- **Planification globale** : trois modes — toutes les *X* heures, tous les *X* jours à heure fixe, ou certains jours de la semaine. Chaque cycle visite les trackers actifs disposant d’identifiants ou d’un cookie de session enregistré.
- **Fréquences individuelles** : par tracker, on peut suivre la planification globale, la désactiver, ou fixer un intervalle propre (en heures).
- **Synchroniser les sites** (bas de la barre latérale) lance un rafraîchissement manuel immédiat.

En cas de timeout ponctuel non marqué comme incident, les dernières données valides restent affichées avec un indicateur, puis le dashboard retente automatiquement 3 fois toutes les 10 minutes, puis 3 fois toutes les heures, avant la prochaine connexion planifiée.

## Clients BitTorrent

Dans **Configuration → Clients BitTorrent**, ajoutez un ou plusieurs clients **qBittorrent** ou **ruTorrent/rTorrent** (URL d'API, identifiants). Le dashboard agrège les torrents par hôte d'annonce et les rapproche de vos trackers, ce qui alimente la fiche de chaque tracker.

- Un lien **Ouvrir** mène à l'interface du client.
- Chaque client a un champ **Auto (j / h)** : intervalle de rafraîchissement automatique (0 = désactivé). Les données sont aussi exposées à Prometheus (`tracker_qbit_*`).

### Instances cross-seed et qui

Dans **Clients BitTorrent → Instances cross-seed**, choisissez [cross-seed](https://github.com/cross-seed/cross-seed) ou [qui](https://github.com/autobrr/qui), donnez un nom au service et cochez les clients qu’il alimente. Les configurations existantes restent associées à cross-seed.

1. Indiquez la racine de la WebUI accessible depuis votre navigateur, par exemple `http://serveur:2468` ou `http://serveur:7476`. Le bouton **Tester** vérifie que le service répond depuis le conteneur.
2. Saisissez les marqueurs réellement appliqués aux torrents. Le tableau de bord reconnaît les tags, les catégories et les suffixes tels que `Films.cross-seed`. Si les deux services alimentent le même client, configurez des marqueurs distincts dans chaque outil, par exemple `cross-seed-link` et `qui-added`. Un torrent reconnu par plusieurs instances reste sans attribution.
3. Enregistrez puis synchronisez les clients. Le logo ouvre la WebUI du service, directement sur `/cross-seed` pour qui. Les badges fonctionnent sans clé API.

![Configuration de cross-seed et qui sur un client de démonstration](screens/qui/settings-fr.png)

Pour suivre les ajouts, les correspondances et les échecs, ajoutez séparément le [collecteur qui en lecture seule](docs/observabilite.md#qui). Les résultats apparaissent dans **Observabilité → Cross-seeding**.

<details>
<summary>Voir les résultats détaillés de cross-seed et qui</summary>

![Suivi des injections, des moteurs et du stockage sur données fictives](screens/qui/cross-seeding-fr.png)

</details>

## Notifications

Configurables dans **Configuration → Notifications**, en trois volets :

- **Canaux** : destinations **Discord**, **Apprise**, **e-mail** ou **ntfy** (URL du serveur + sujet, identifiant/mot de passe ou jeton d’accès).
- **Notifications globales** : échecs, succès, rétablissement après échec, statistiques, MP non lus.
- **Par tracker** : réglages spécifiques (échecs, succès, stats, MP, seuils de ratio / buffer / ancienneté de session) qui complètent les réglages globaux.

Lors d’un même rafraîchissement, un échec, un succès ou une alerte de seuil déjà couvert par la notification globale n’est pas renvoyé à l’identique par les réglages par tracker. Les détails supplémentaires (statistiques, MP non lus) et les alertes portant sur un seuil différent restent envoyés séparément. Cette règle s’applique aux visites automatiques comme aux rafraîchissements manuels, selon leurs options respectives, et conserve l’envoi sur chaque canal actif. Elle ne bloque pas les notifications des rafraîchissements suivants.

Un tracker dont la lecture échoue et dont la page d’accueil affiche une page de maintenance (mots-clés « maintenance », « temporairement indisponible », « we'll be back »… dans le texte visible) porte le badge **Maintenance** au lieu de « Site injoignable ». La maintenance ne déclenche jamais de notification à elle seule et n’est pas comptée parmi les échecs : la ligne « En maintenance : … » s’ajoute seulement à une notification déjà envoyée par ce rafraîchissement. Les pages de connexion, les textes masqués et les mentions génériques d’indisponibilité partielle ne suffisent pas à déclarer une maintenance. Les alertes d’ancienneté de session sont également suspendues pendant la maintenance.

## Prometheus et Grafana

Les métriques `tracker_seed_bonus` et `tracker_points` suivent la convention d’affichage des points : `12,345` ou `12.345` en texte représentent 12345, tandis que `12,5` représente 12.5. Les valeurs déjà numériques conservent leur précision ; les ratios ne sont pas concernés.

L’endpoint `/metrics` expose les statistiques des trackers activés (`tracker_*`) et des clients BitTorrent (`tracker_qbit_*`). La métrique `tracker_api_up` indique le résultat des lectures API lorsqu’elles sont configurées.

Définissez **`METRICS_TOKEN`** sur le service principal et utilisez ce jeton comme Bearer token dans Prometheus. Sans jeton, l’export est désactivé par défaut et renvoie HTTP 503. Le fichier [grafana/dashboard.json](grafana/dashboard.json) fournit un tableau de bord à importer ; le [guide Prometheus et Grafana](grafana/README.md) détaille la configuration.

## Proxies

L'utilisation d'un proxy est **facultative**. Sans proxy actif, les trackers sont contactés en connexion directe, avec l'IP de sortie du conteneur (celle du serveur, ou d'un VPN si le conteneur passe déjà par un réseau Docker de type Gluetun). Activez un proxy global dans **Configuration → Proxies** pour faire sortir toutes les connexions par celui-ci, et ajoutez des overrides pour qu'un tracker donné passe par un autre proxy ou sorte en connexion directe.

Types pris en charge : **HTTP**, **HTTPS**, **SOCKS4**, **SOCKS5** et **SSH** — en proxy global comme en override par tracker.

### Proxy SSH

Avec le type **SSH**, le dashboard ouvre un tunnel SSH (SOCKS5 local adossé au forwarding dynamique) pour sortir via l'IP d'un serveur auquel vous avez un accès SSH.

- Renseignez **hôte / port / utilisateur**, puis **un mot de passe OU une clé privée** (PEM OpenSSH, passphrase acceptée).
- Les secrets sont stockés côté serveur, jamais renvoyés en clair (masqués).
- Le bouton **Tester** établit le tunnel et vérifie l'IP de sortie.

## Runtime navigateur

### Unraid — templates bêta

Des templates Unraid sont disponibles pour installer séparément l'application, le runtime navigateur, FlareSolverr et TRAWL sans Docker Compose. Consultez le [guide Unraid](unraid/README.md). Nous recherchons activement des retours avant une éventuelle publication dans Community Applications.

Le navigateur (Playwright/Chromium/CloakBrowser) est externalisé dans l'image `ghcr.io/tracker-dashboard/tracker-dashboard-browser:latest`. L'image principale reste allégée.

Le fichier `docker-compose.yml` fourni inclut déjà ce runtime. Au démarrage, l'application attend sa disponibilité pendant 30 secondes maximum avant de rafraîchir les trackers en `mode: browser`. Ce délai peut être ajusté avec `BROWSER_RUNTIME_BOOT_WAIT_MS` sur le service principal.

Pour une stack Compose existante qui ne contient pas encore le runtime, ajoutez ce service :

```yaml
services:
  tracker-dashboard-browser:
    image: ghcr.io/tracker-dashboard/tracker-dashboard-browser:latest
    container_name: tracker-dashboard-browser
    restart: unless-stopped
    network_mode: "container:tracker-dashboard"
    volumes_from:
      - tracker-dashboard
```

La clé est bien `volumes_from` au pluriel. `volume_from` est invalide.

Équivalent en commande Docker :

```bash
docker run -d \
  --name tracker-dashboard-browser \
  --restart unless-stopped \
  --network container:tracker-dashboard \
  --volumes-from tracker-dashboard \
  ghcr.io/tracker-dashboard/tracker-dashboard-browser:latest
```

Avec `--network container:tracker-dashboard`, Tracker Dashboard joint automatiquement le runtime sur `http://127.0.0.1:3001`. Avec `--volumes-from tracker-dashboard`, les profils navigateur et cookies restent sur le même volume `./config`. Le service navigateur ne touche pas la base : l'app principale reste la source de vérité et lui transmet ce qu'il faut par appel interne.

Si le runtime navigateur est absent, les trackers en `mode: browser` affichent une erreur claire et la WebUI donne la commande d'installation. L'état et les versions (Playwright/Chromium/CloakBrowser) sont visibles dans **Proxies → Moteur navigateur → Runtime navigateur**. La WebUI signale aussi si le protocole du runtime navigateur n'est pas compatible avec l'application ; les révisions restent affichées comme information de traçabilité.

### Moteur navigateur (CloakBrowser)

Les lectures en mode navigateur utilisent **Chromium** (Playwright) par défaut. Une option (panneau Proxies → Moteur navigateur) bascule sur **[CloakBrowser](https://github.com/CloakHQ/CloakBrowser)**, un Chromium modifié pour présenter une empreinte de vrai navigateur (TLS, fingerprint) et franchir davantage de protections anti-bot. S'il est indisponible, l'app repart automatiquement sur Chromium.

### Repli Cloudflare (FlareSolverr puis TRAWL)

Tracker Dashboard peut utiliser **[FlareSolverr](https://github.com/FlareSolverr/FlareSolverr)** en dernier recours lorsqu'un tracker renvoie explicitement un challenge Cloudflare ou anti-bot. Si FlareSolverr échoue ou reste injoignable, l'application tente ensuite **[TRAWL](https://github.com/germondai/trawl)** via son API compatible FlareSolverr. Les sidecars reçoivent uniquement l'URL, les cookies et le proxy du tracker concerné, résolvent le challenge dans une session temporaire, renvoient le HTML puis détruisent cette session. Les erreurs de credentials, de réseau ou d'extraction ne déclenchent pas ces navigateurs supplémentaires. Un tracker connu pour nécessiter ce repli, comme YGGReborn, peut le déclarer en priorité après les lectures HTTP légères.

Le fichier `docker-compose.yml` fourni inclut déjà FlareSolverr et TRAWL. Pour une stack existante, ajoutez d'abord FlareSolverr :

```yaml
services:
  tracker-dashboard-flaresolverr:
    image: ghcr.io/flaresolverr/flaresolverr:latest
    container_name: tracker-dashboard-flaresolverr
    restart: unless-stopped
    network_mode: "container:tracker-dashboard"
    environment:
      HOST: 127.0.0.1
      # Évite de journaliser les corps de requête, qui contiennent les cookies de session.
      LOG_LEVEL: warning
      TZ: Europe/Paris
```

Ajoutez ensuite TRAWL comme secours. L'image `baseline` est retenue pour sa compatibilité avec les vieux CPU, les anciens kernels et les NAS Synology ; ce n'est pas une promesse de consommation CPU/RAM plus basse que FlareSolverr.

```yaml
services:
  tracker-dashboard-trawl:
    image: ghcr.io/germondai/trawl:baseline
    container_name: tracker-dashboard-trawl
    restart: unless-stopped
    network_mode: "container:tracker-dashboard"
    environment:
      PORT: 8192
      LOG_LEVEL: warn
      TZ: Europe/Paris
```

Le partage du réseau du conteneur principal est important : FlareSolverr est alors joignable en interne sur `http://127.0.0.1:8191`, TRAWL sur `http://127.0.0.1:8192`, et les deux réutilisent aussi les tunnels SOCKS locaux des proxies SSH. Aucun port anti-bot n'est exposé sur l'hôte. Une URL différente peut être fournie avec `FLARESOLVERR_URL` ou `TRAWL_URL`.

## Lecture rapide (curl-impersonate)

**[curl-impersonate](https://github.com/lexiforest/curl-impersonate)** usurpe l'empreinte TLS/HTTP2 d'un vrai Chrome et franchit le filtrage anti-bot passif sans navigateur. Le dashboard l'utilise automatiquement pour le login HTTP complet et pour les trackers navigateur disposant d'un cookie. Le repli est automatique (aucune lecture cassée). Réglage : panneau Proxies → Moteur navigateur → *Lecture rapide* (activé par défaut).

## User-Agent aléatoire

Rotation automatique de User-Agents (paquet `top-user-agents`) pour les nouvelles sessions HTTP et contextes navigateur.

## Sites intégrés & ajout d'un site

Les définitions de sites intégrées sont fournies dans `config/trackers/*.json` (un fichier JSON par site : connexion, page à lire, champs à extraire). Les nouvelles définitions sont détectées au démarrage et proposées à l'activation.

La liste complète figure dans [Trackers intégrés](#trackers-intégrés).

Pour préparer l'ajout d'un site, fournissez idéalement : nom, URL de base, URL de login (et méthode particulière éventuelle), URL de la page de stats, son HTML une fois connecté, les valeurs à récupérer, et le CMS éventuel (UNIT3D, Gazelle, Luminance…).

Champs habituels :

| Champ | Usage |
|---|---|
| `uploadedBytes` | Upload |
| `downloadedBytes` | Download |
| `ratio` | Ratio |
| `bufferBytes` | Buffer |
| `seeding` | Torrents en seed |
| `seedBonus` | Points bonus |
| `tokens` | Jetons / tokens |
| `unreadMessages` | MP non lus |

Le ratio peut être calculé depuis upload/download s'il n'est pas exposé ; idem pour le buffer.

### Format simplifié d'une définition

```json
{
  "id": "example",
  "name": "Example Tracker",
  "baseUrl": "https://example.org",
  "enabled": false,
  "login": {
    "url": "login",
    "method": "POST",
    "contentType": "form",
    "body": { "username": "{{username}}", "password": "{{password}}" },
    "failurePatterns": ["login"]
  },
  "fetch": {
    "url": "account",
    "mode": "http",
    "responseType": "html",
    "fields": {
      "uploadedBytes": {
        "regex": "Upload[^0-9]*(?<value>[0-9.,]+\\s*(?:GB|GiB|TB|TiB))",
        "transform": "bytes"
      }
    }
  }
}
```

### Transformations disponibles

| Transformation | Effet |
|---|---|
| `bytes` | Convertit `1.5 GB`, `800 MiB`, `2 To`, `276 Gio`… en octets |
| `number` | Nombre décimal |
| `integer` | Entier |
| `string` | Conserve le texte |

## Remerciements

- [Autovisit](https://github.com/Gusdezup/Autovisit) — idée de la prise en charge du 2FA (TOTP).
- [CloakBrowser](https://github.com/CloakHQ/CloakBrowser) — moteur Chromium furtif proposé en option.
- [FlareSolverr](https://github.com/FlareSolverr/FlareSolverr) — résolution de challenges Cloudflare via un sidecar interne optionnel.
- [TRAWL](https://github.com/germondai/trawl) — secours anti-bot compatible FlareSolverr lorsque le premier repli échoue.
- [qui](https://github.com/autobrr/qui) · [Logo officiel](https://github.com/autobrr/qui/blob/v1.39.0/web/public/favicon.png) © 2025–2026 s0up & autobrr contributors, [GPL-2.0-or-later](https://github.com/autobrr/qui/blob/v1.39.0/LICENSE).
- [cross-seed](https://github.com/cross-seed/cross-seed) — détection des torrents injectés et logo officiel (licence Apache-2.0).
- Et tous les contributeurs qui partagent des définitions de trackers.
