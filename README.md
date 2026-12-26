<p align="center">
  <img src="public/logo.png" alt="Tracker Dashboard" width="260">
</p>

# Tracker Dashboard

**Français** | [English](README.en.md)

Suivez le ratio, le buffer, les points bonus et les torrents en seed de vos trackers BitTorrent depuis une seule page. Tracker Dashboard planifie les visites, conserve l’historique et peut vous prévenir si une connexion échoue.

[Installation](#installation) · [Trackers intégrés](#trackers-intégrés) · [Captures](#captures) · [Guides](#guides)

## Dernières nouveautés

- **26 décembre 2026 · HD-Space et V3X** HD-Space lit les statistiques dans la nouvelle barre de compte et dans l’ancien tableau. Sur V3X, le navigateur attend la page d’activité ou le formulaire de connexion avant de décider si la session est valide.
- **26 décembre 2026 · Couleur dominante** En bas du menu, cliquez sur la pastille entre le thème et la langue. Choisissez une des huit couleurs ou créez la vôtre. Le navigateur conserve ce choix et adapte le contraste au thème clair, sombre ou automatique. "Restaurer le vert" rétablit la couleur initiale.
- **26 décembre 2026 · Vue Compactes et filtre Priorités** Dans le menu latéral, sous "Dashboard", choisissez "Cartes", "Lignes" ou "Compactes". En vue compacte, sélectionnez une carte pour afficher le ratio sur 30 jours et les statistiques dans un panneau latéral. Sur mobile, la fiche se superpose à la grille. Fermez-la avec la croix ou Échap. Le navigateur mémorise la vue. Dans Cartes, Lignes et Compactes, "Priorités" limite les résultats de la recherche aux comptes en erreur, en maintenance, avec des données anciennes ou un seuil atteint (ratio, buffer ou âge de session, selon les seuils activés globalement ou par tracker). Le compteur indique le nombre de comptes concernés. Désactivez ce filtre pour réorganiser les cartes.
- **26 décembre 2026 · Tri du dashboard** Sur mobile et ordinateur, utilisez "Trier par" à côté de la recherche pour afficher les ratios les plus faibles ou les plus gros volumes envoyés en premier. La flèche inverse le tri. Le navigateur mémorise votre choix pour les cartes et les lignes. Sélectionnez "Ordre manuel" et videz la recherche pour déplacer à nouveau les cartes.
- **25 décembre 2026 · YGGReborn** Le compteur de torrents en partage utilise la nouvelle adresse de la page des torrents actifs. La prochaine collecte le met à jour sans modifier votre compte.
- **25 décembre 2026 · FlareSolverr** Les nouvelles installations utilisent [smeinecke/FlareSolverr](https://github.com/smeinecke/FlareSolverr), dont l’image est reconstruite chaque semaine. Vous pouvez conserver l’image officielle ou [changer d’image](docs/configuration.md#repli-cloudflare-flaresolverr-puis-trawl).
- **23 décembre 2026 · PepeTorrent** Le portail de récupération affiche les points et le classement après connexion automatique par pseudo ou e-mail et mot de passe. Ajoutez votre clé personnelle et activez la lecture par API pour suivre les quotas de requêtes et de téléchargements restants.
- **23 décembre 2026 · SpeedApp, ZXX CLUB et Seedpool** SpeedApp lit les statistiques avec les permissions `profile.basic` et `profile.full`. ZXX CLUB accepte une clé API pour les volumes et le ratio. Seedpool se reconnecte avec les identifiants enregistrés. La collecte Web reste active avec les statistiques API.
- **19 décembre 2026 · Dernier DL** Les cartes et la vue Lignes indiquent le dernier ajout par tracker parmi les torrents encore présents dans vos clients, hors cross-seed détecté même si plusieurs services partagent le même marqueur. Avec ruTorrent, seuls les torrents pour lesquels le plugin `seedingtime` a enregistré `addtime` sont pris en compte.
- **19 décembre 2026 · qBittorrent** : Utilisez une clé API ou un compte WebUI dans Clients BitTorrent et Observabilité. L’import reprend le mode et les identifiants enregistrés.
- **18 décembre 2026 · Sécurité** : Les deux images Docker intègrent les correctifs Debian chaque semaine. Mettez à jour aussi le service navigateur si vous l’utilisez.
- **18 décembre 2026 · qBittorrent** : Clients BitTorrent et Observabilité partagent la session WebUI et précisent à quelle étape un accès est refusé.
- **18 décembre 2026 · Observabilité** : Connexion à qBittorrent 5.3.1 corrigée. Vous pouvez supprimer un collecteur et choisir de conserver ou d’effacer son historique.
- **18 décembre 2026 · [Cross-seeding](docs/observabilite.md#cross-seeding)** : Par tracker, comparez les recherches de Prowlarr, les ajouts signalés par cross-seed ou qui et les torrents en seed dans qBittorrent ou Hydranos.
- **17 décembre 2026 · [Observabilité BitTorrent et Usenet](docs/observabilite.md)** : Voyez quelles applications interrogent vos indexeurs, comparez leurs résultats et suivez les transferts.

[Historique des nouveautés](docs/nouveautes.md)

![Tableau de bord avec des données de démonstration](screens/dashboard-fr.png)

Sous "Dashboard", sélectionnez Cartes, Lignes ou Compactes puis cochez "Pleine largeur" pour utiliser tout l’espace disponible. Décochez cette option pour retrouver une largeur limitée et centrée. Le navigateur mémorise ce choix séparément pour chaque vue. Par défaut, seule la vue Compactes est en pleine largeur. Si le navigateur refuse l’enregistrement, le choix reste actif dans l’onglet jusqu’au rechargement.

![Vue Compactes avec le panneau latéral ouvert et des données de démonstration](screens/compact-fr.png)

## Installation

1. Importez le [fichier Docker Compose](docker-compose.yml) dans Dockge-Enhanced ou lancez `docker compose up -d` depuis le dossier du fichier.
2. Ouvrez `http://adresse-du-serveur:3000` et créez votre compte administrateur.
3. Ajoutez vos trackers et choisissez la fréquence des visites. Par défaut, les connexions sont directes. Si vous utilisez un proxy, [configurez-le](docs/configuration.md#proxies) avant la première visite.

Sauvegardez le dossier `./config`. Il contient vos accès, vos réglages et votre historique. [Installation sur Unraid](unraid/README.md)

## Trackers intégrés

[79 trackers sont intégrés](docs/trackers.md), dont 27 avec une option de lecture par API. [Ajouter un tracker manquant](docs/configuration.md#ajouter-un-tracker)

## Captures

[Fiche tracker](screens/fiche-tracker-fr.png) · [Graphiques](screens/graphiques-fr.png) · [Configuration](screens/configuration-fr.png)

[Vue d’ensemble](screens/observability/overview-fr.png) · [Indexeurs](screens/observability/indexers-fr.png) · [Applications](screens/observability/apps-fr.png) · [Transferts](screens/observability/transfers-fr.png) · [Comparateur](screens/observability/compare-fr.png) · [Cross-seeding](screens/qui/cross-seeding-fr.png)

## Guides

- [Configuration avancée](docs/configuration.md) : Cookies, double authentification, comptes multiples, clients BitTorrent, notifications et proxies.
- [Observabilité](docs/observabilite.md) : Configurer les collecteurs, comprendre les noms remontés par Prowlarr et suivre les transferts.
- [Prometheus et Grafana](grafana/README.md) : Export des métriques et tableau de bord.

---

Un projet de [Tracker-Dashboard](https://github.com/Tracker-Dashboard) avec [Zup](https://github.com/Gusdezup) ([Autovisit-Web](https://github.com/Gusdezup/Autovisit-Web)). [Signaler un problème](https://github.com/Tracker-Dashboard/tracker-dashboard/issues) · [Remerciements](docs/configuration.md#remerciements) · [⭐ Soutenir le projet](https://github.com/Tracker-Dashboard/tracker-dashboard/stargazers)
