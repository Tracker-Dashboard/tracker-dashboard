<p align="center">
  <img src="public/logo.png" alt="Tracker Dashboard" width="260">
</p>

# Tracker Dashboard

**Français** | [English](README.en.md)

Suivez le ratio, le buffer, les points bonus et les torrents en seed de vos trackers BitTorrent depuis une seule page. Tracker Dashboard planifie les visites, conserve l’historique et peut vous prévenir si une connexion échoue.

[Installation](#installation) · [Trackers intégrés](#trackers-intégrés) · [Captures](#captures) · [Guides](#guides)

## Dernières nouveautés

- **2 janvier 2027 · IPTorrents** La collecte avec ou sans navigateur lit le nombre exact de points bonus. Si seule une valeur arrondie comme "1.2K" est disponible, le champ reste vide. Les deux présentations de la barre de compte restent prises en charge pour les volumes et le ratio.
- **1er janvier 2027 · [Collecteurs](docs/observabilite.md#mise-en-route)** Connectez vos services locaux ou distants par nom Docker, domaine, IPv4, IPv6 ou `localhost`. Les fiches précisent les erreurs de connexion. Sur une fiche existante, cliquez sur **Collecter** pour relancer le relevé.
- **1er janvier 2027 · [FYQ Tracker](docs/configuration.md#fyq-tracker)** Choisissez **FYQ Tracker** dans les trackers intégrés, enregistrez votre clé depuis **Automatisation > Torznab** puis cliquez sur **Ajouter**. Le cookie de session est facultatif. Changer la source conserve la saisie. Si vous rouvrez la fiche pendant l’enregistrement, elle affiche la source confirmée par le serveur dès sa réponse.
- **30 décembre 2026 · [WireGuard](docs/configuration.md#wireguard-wireproxy-sous-linux)** Dans **Paramètres > Proxies**, importez un profil `.conf` pour tous les trackers ou pour une sélection et testez l’IP de sortie. Si le tunnel est indisponible, les requêtes concernées sont bloquées. Installez Wireproxy séparément sous Linux. L’image Docker ne contient pas ce binaire.
- **30 décembre 2026 · [LeSaloon v3](docs/trackers.md)** Dans **Ajouter un tracker > Tracker intégré**, choisissez **LeSaloon v3**, enregistrez votre cookie de session de lsv3.net puis cliquez sur **Ajouter**. Le navigateur lit les statistiques et les points d’or sur la page d’accueil, sans clé API. La V2 reste disponible. Si votre fiche personnelle V3 fonctionne déjà, conservez-la pour éviter les doubles collectes.
- **30 décembre 2026 · [autobrr](docs/observabilite.md#autobrr)** Dans Observabilité, suivez les canaux IRC, les dernières annonces, les changements d’état, les flux et les envois. Si vous utilisez Prowlarr, retrouvez aussi les requêtes attribuées à autobrr par indexeur.
- **29 décembre 2026 · [Moteur de collecte par tracker](docs/configuration.md#moteur-de-collecte-web)** Le mode automatique reste actif par défaut. Choisissez un moteur dans les options avancées du tracker et comparez les taux de réussite, les durées et les causes d’échec. La page Proxies vérifie aussi la compatibilité des services. En mode automatique, si le navigateur ne parvient pas à extraire les statistiques de la page, cette erreur ne déclenche pas d’appel à FlareSolverr ou TRAWL.
- **27 décembre 2026 · [Connexion Usenet](#usenet)** Testez les identifiants web sans ressaisir la clé API. La fiche change uniquement quand vous cliquez sur **Enregistrer**.
- **27 décembre 2026 · [Import de profils Usenet](#profils-json-locaux)** Dans "Mes indexeurs", sélectionnez un ou plusieurs fichiers JSON depuis votre appareil.
- **27 décembre 2026 · [Catalogue Usenet](#usenet)** Dépliez **Ajouter un indexeur** pour voir les modes de connexion disponibles ou créer un indexeur personnel en mode Guidé ou Expert.
- **27 décembre 2026 · [Menu BitTorrent et Usenet](#captures)** Dans "Mes sites", changez de réseau pour accéder à vos trackers ou à vos indexeurs. Les raccourcis et le bouton d’ajout changent, la disposition du tableau de bord reste la même.
- **27 décembre 2026 · Assistant guidé** Le moteur choisi est conservé. Pour les trackers UNIT3D, dans "BitTorrent", cliquez sur la roue dentée à côté de "Mes trackers", sélectionnez le tracker puis dépliez "Options avancées" pour enregistrer une clé API personnelle si le site propose `/api/user`. Les anciennes fiches reconnues sont prises en charge à la lecture, sans recréation ni migration de la base. Les configurations personnalisées non reconnues restent inchangées.
- **26 décembre 2026 · Diagnostic Turnstile** Si un formulaire de connexion reste sans jeton, le navigateur indique le code Cloudflare reconnu ou une erreur de chargement du script ou du cadre, avec une piste de vérification. Sans indice, la cause reste inconnue. Cet échec ne produit plus de copie HTML du formulaire.
- **26 décembre 2026 · HD-Space et V3X** HD-Space lit les statistiques dans la nouvelle barre de compte et dans l’ancien tableau. Sur V3X, le navigateur attend la page d’activité ou le formulaire de connexion avant de décider si la session est valide.
- **26 décembre 2026 · [Usenet sur le dashboard](#usenet)** Cliquez sur **+ Usenet** pour mélanger vos indexeurs et vos trackers dans une grille commune ou les afficher dans deux sections. Les vues Cartes, Lignes et Compactes indiquent les abonnements, les échéances et les quotas consommés. Activez la synchronisation quotidienne via le proxy pour les comptes compatibles. Cliquez sur le nom d’un indexeur pour ouvrir son site. [PR #309](https://github.com/Tracker-Dashboard/tracker-dashboard/pull/309)
- **26 décembre 2026 · Couleur dominante** En bas du menu, cliquez sur la pastille entre le thème et la langue. Choisissez une des huit couleurs ou créez la vôtre. Le navigateur conserve ce choix et adapte le contraste au thème clair, sombre ou automatique. "Restaurer le vert" rétablit la couleur initiale.
- **26 décembre 2026 · Vue Compactes et filtre Priorités** Dans le menu latéral, sous "Vue d’ensemble", choisissez "Cartes", "Lignes" ou "Compactes". En vue compacte, sélectionnez une carte pour afficher le ratio sur 30 jours et les statistiques dans un panneau latéral. Sur mobile, la fiche se superpose à la grille. Fermez-la avec la croix ou Échap. Le navigateur mémorise la vue. Dans Cartes, Lignes et Compactes, "Priorités" limite les résultats de la recherche aux comptes en erreur, en maintenance, avec des données anciennes ou un seuil atteint (ratio, buffer ou âge de session, selon les seuils activés globalement ou par tracker). Le compteur indique le nombre de comptes concernés. Désactivez ce filtre pour réorganiser les cartes.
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

Sous "Vue d’ensemble", sélectionnez Cartes, Lignes ou Compactes puis cliquez sur l’icône "Pleine largeur" pour utiliser tout l’espace disponible. Cliquez de nouveau dessus pour retrouver une largeur limitée et centrée. Le navigateur mémorise ce choix séparément pour chaque vue. Par défaut, seule la vue Compactes est en pleine largeur. Si le navigateur refuse l’enregistrement, le choix reste actif dans l’onglet jusqu’au rechargement.

![Vue Compactes avec le panneau latéral ouvert et des données de démonstration](screens/compact-fr.png)

## Installation

1. Importez le [fichier Docker Compose](docker-compose.yml) dans Dockge-Enhanced ou lancez `docker compose up -d` depuis le dossier du fichier.
2. Ouvrez `http://adresse-du-serveur:3000` et créez votre compte administrateur.
3. Ajoutez vos trackers et choisissez la fréquence des visites. Par défaut, les connexions sont directes. Si vous utilisez un proxy, [configurez-le](docs/configuration.md#proxies) avant la première visite.

Sauvegardez le dossier `./config`. Il contient vos accès, vos réglages et votre historique. [Installation sur Unraid](unraid/README.md)

## Trackers intégrés

[81 trackers sont intégrés](docs/trackers.md), dont 28 avec une option de lecture par API. [Ajouter un tracker manquant](docs/configuration.md#ajouter-un-tracker)

## Captures

[Menu BitTorrent](screens/menu-bittorrent-fr.png) · [Menu Usenet](screens/menu-usenet-fr.png)

Dans **BitTorrent**, ouvrez **Mes trackers** pour consulter les fiches ou cliquez sur la roue dentée à côté pour configurer les trackers actifs. Cliquez sur **Ajouter un tracker** pour déplier le catalogue intégré et les modes Guidé et Expert. Le chevron pointe vers le bas quand le menu est ouvert. **Synchroniser les trackers** actualise uniquement les comptes BitTorrent. Dans **Usenet**, ouvrez **Activité et quotas** ou **Mes indexeurs**. **Ajouter un indexeur** déplie le catalogue et les deux modes de création. Retrouvez l’affichage, les notifications, les proxies et la fréquence des visites dans **Paramètres**.

Pour masquer Usenet sur tous les appareils, décochez **Afficher le menu Usenet** dans **Paramètres > Affichage**, puis cliquez sur **Enregistrer**. Le menu reste sur BitTorrent et le bouton **+ Usenet** disparaît du tableau de bord. Les collectes continuent et vos données sont conservées. Recochez la case pour retrouver vos vues Usenet.

[Fiche tracker](screens/fiche-tracker-fr.png) · [Graphiques](screens/graphiques-fr.png) · [Configuration](screens/configuration-fr.png)

[Vue d’ensemble](screens/observability/overview-fr.png) · [Indexeurs](screens/observability/indexers-fr.png) · [Applications](screens/observability/apps-fr.png) · [Transferts](screens/observability/transfers-fr.png) · [Comparateur](screens/observability/compare-fr.png) · [Cross-seeding](screens/qui/cross-seeding-fr.png)

## Usenet

Sur le dashboard, activez **+ Usenet** puis choisissez **Sections séparées** (par défaut) ou **Grille commune**. Le navigateur mémorise ce choix pour les vues **Cartes**, **Lignes** et **Compactes**. L’activité Usenet couvre les 30 derniers jours. L’onglet **Usenet** conserve sa propre période et son propre affichage.

Dans la grille commune, la recherche et le tri par **Nom** s’appliquent aux deux types de sites. Avec les autres tris, les indexeurs se répartissent entre les trackers sans changer leur ordre relatif. En vue Lignes, les libellés verts correspondent aux indexeurs. Pour réorganiser les trackers par glisser-déposer, revenez aux sections séparées en vue Cartes.

Les trois vues indiquent la formule, l’échéance ou la mention "À vie" quand le compte les fournit. Les jauges affichent la consommation API et NZB sur la période du quota. Le vert passe au jaune à 75 % et au rouge à 90 %. Le signe ≈ identifie les estimations Prowlarr, utilisées en l’absence de relevé du site. Elles excluent les recherches en cache. Une consommation sans plafond connu reste en chiffres seuls. Le symbole ∞ indique un accès illimité. Les recherches et téléchargements suivent la période choisie dans l’onglet, ou les 30 derniers jours sur le dashboard mixte.

Dans **Usenet > Ajouter un indexeur**, ouvrez **Indexeur intégré** pour voir les sites disponibles, y compris les profils JSON locaux. Le serveur bleu indique l’API Newznab, la clé verte la connexion automatique, le cookie jaune une session manuelle et le navigateur une page qui nécessite le service de rendu. Cliquez sur un site puis confirmez avec **Ajouter** dans **Mes indexeurs**.

Pour un site absent du catalogue, ouvrez **Indexeur personnel**.

- **Guidé** vous demande le nom et le domaine HTTPS, puis le mode de connexion. Vérifiez le récapitulatif avant de créer la fiche.
- **Expert** permet aussi de combiner une session web et une API sur le même domaine et de préciser le texte exact du bouton de déconnexion. Indiquez des chemins comme `/login` ou `/api`, sans clé ni paramètres.

Dans **Mes indexeurs > Configurer > Connexion et synchronisation**, saisissez uniquement les accès à ajouter ou à remplacer.

1. Cliquez sur **Tester la connexion**. Pour vérifier la connexion automatique, renseignez l’identifiant et le mot de passe ensemble et laissez le cookie vide. Si une clé API est déjà enregistrée, laissez son champ vide pour la conserver. Le test web ne consomme alors aucune recherche API.
2. Après un test réussi, vérifiez l’option de synchronisation quotidienne et cliquez sur **Enregistrer** dans les cinq minutes. L’enregistrement réutilise le résultat du test sans contacter à nouveau l’indexeur. Une modification des accès nécessite un nouveau test.

La fiche reste inchangée en cas d’échec ou si vous quittez le formulaire sans enregistrer. Pour remplacer uniquement la clé API, saisissez la nouvelle clé et laissez les champs web vides. **Effacer les accès** supprime tous les accès de cette fiche après confirmation.

Avec des identifiants, Tracker Dashboard tente de se reconnecter si la session expire. Le formulaire doit accepter une requête POST simple avec `username` ou `email` en mode e-mail et `password`. En présence d’un CAPTCHA ou d’une double authentification, utilisez une session obtenue manuellement. Pour les quotas API, le site doit renvoyer `apilimits`. Chaque relevé API consomme une recherche.

Dans **Mes indexeurs**, gérez les comptes autonomes sans historique de recherches Prowlarr. Retirer un compte efface ses accès, son abonnement enregistré et, le cas échéant, la définition personnelle créée dans l’interface. Les fichiers JSON restent en place. Gérez les indexeurs importés dans Prowlarr.

Les logos des indexeurs intégrés sont mis en cache via le proxy global sans transmettre les identifiants du compte. Cliquez sur **Rafraîchir les logos** pour réessayer. Les PNG locaux sont prioritaires. Pour les profils avec alias, seul le monogramme local s’affiche et aucune icône distante n’est demandée.

[Cartes Usenet](screens/usenet-cards.png) · [Sections séparées](screens/usenet-mixed-cards.png) · [Grille commune](screens/usenet-joined-cards.png)

Choisissez **Cartes** pour le détail, **Lignes** pour trier les colonnes ou **Compactes** pour comparer les tendances. Cliquez sur le nom d’un indexeur pour ouvrir son site dans un nouvel onglet. Un alias masque le lien. Utilisez le bouton **Fiche** ou cliquez ailleurs sur la carte compacte pour consulter le compte et modifier l’abonnement. Échap la referme. La recherche filtre les indexeurs sans changer les totaux de la période. La taille des cartes et la pleine largeur sont mémorisées dans le navigateur, séparément des vues des trackers.

Dans **Observabilité > Collecteurs**, activez Prowlarr et lancez une collecte. L’onglet **Usenet** affiche ensuite les indexeurs sur 7, 30, 90 ou 365 jours UTC. Ouvrir la page ne lance aucune recherche. Le taux de recherches avec résultats exclut les erreurs, les résultats inconnus, les flux RSS et les recherches du comparateur. Les exclusivités et les doublons concernent uniquement les indexeurs Usenet comparés dans les 50 dernières comparaisons réussies de la période. Lancer une comparaison consomme potentiellement du quota.

Dans **Modifier mon abonnement**, renseignez la formule, l’échéance, le prix annuel en euros et les plafonds manquants. Les valeurs personnelles priment sur le profil local, puis sur Prowlarr. Les quotas restants sont des estimations sur 1 ou 24 heures glissantes (recherches et RSS, ou récupérations NZB). Les usages hors Prowlarr ne sont pas comptés. Les cartes signalent une échéance dans les 14 jours, un solde inférieur ou égal à 10 % et une suspension observée depuis au moins une heure.

Activez aussi SABnzbd pour suivre les téléchargements terminés. Le coût estimé divise le prix annuel au prorata de la période par le nombre de téléchargements terminés associés par identifiant unique. Les correspondances par titre ou domaine restent indicatives. Sans identifiant commun, le coût reste inconnu. La rétention des détails limite les rapprochements et les comparaisons. Un historique incomplet peut fausser les estimations.

### Connexion et synchronisation

Les connexions web et les appels API directs aux indexeurs Usenet exigent le proxy global de Tracker Dashboard. Configurez par exemple le proxy HTTP de Gluetun. Si le proxy est désactivé ou indisponible, la synchronisation échoue sans connexion directe.

Dans chaque fiche compatible, vérifiez le domaine indiqué avant de saisir les accès. Les secrets sont chiffrés avec la clé locale `config/observe.key`. Sauvegardez-la avec la base et protégez l’accès à l’interface. La synchronisation quotidienne facultative s’arrête au premier échec. Si la collecte échoue entièrement, la fiche conserve le dernier relevé et sa date. Ouvrir l’onglet ne lance aucune synchronisation de compte. Les logos manquants peuvent être récupérés via le proxy. Le mode présentation masque les comptes dans les vues Usenet et mixtes.

- **Quotas**. Tabula Rasa, NZBFinder et Usenet Crawler peuvent renvoyer les limites et la consommation API et NZB dans [Newznab](https://newznab.readthedocs.io/en/latest/misc/api.html). Saisissez séparément la clé du site pour activer cette lecture. Chaque synchronisation consomme une recherche. Pour NZBFinder et Usenet Crawler, le profil web est lu après cette recherche et peut donc déjà la compter. Les jauges, les soldes et les alertes privilégient le profil pour chaque quota complet et utilisent l’API à défaut. Les valeurs du site datent du dernier relevé et restent séparées des estimations Prowlarr. Tracker Dashboard ne lit pas la base de Prowlarr.
- **Session web**. Les fiches affichent les données reconnues dans le HTML d’une session valide. Prowlarr peut aussi fournir une échéance VIP configurée. La saisie manuelle reste prioritaire. NZBPlanet et Usenet Crawler proposent une reconnexion par formulaire simple. Usenet Crawler demande l’adresse e-mail du compte. NZBPlanet conserve les compteurs et le badge de la barre latérale si le profil est indisponible. Pour ces deux sites, le collecteur espace les requêtes. En cas de 503 temporaire, il peut relire le profil une fois, sans renvoyer le formulaire. La fiche signale les erreurs HTTP et les éventuelles vérifications manuelles. Les autres sites intégrés fonctionnent par cookie. Une vérification interactive exige une intervention manuelle. Tabula Rasa utilise uniquement la clé API Newznab. Aucun cookie à saisir.
- **Détails du profil**. Selon le site, la fiche indique la formule, les dates du compte, les compteurs quotidiens et les téléchargements cumulés. NZBPlanet ajoute la rétention, les invitations et les badges. NZBFinder affiche les dates et montants des paiements sans identifiants. altHUB fournit un historique sur 30 jours. Une ancienne expiration Premium reste distincte de l’échéance actuelle. Tabula Rasa utilise les quotas Newznab et ignore les offres commerciales. Triboo ajoute le statut et les statistiques sur 90 jours sans conserver les titres.
- **NZBKing**. Dans **Usenet > Mes indexeurs**, choisissez **NZBKing** et configurez le proxy global. Testez votre identifiant et votre mot de passe, puis enregistrez avec la synchronisation automatique pour renouveler la session à son expiration. Un cookie `__Host-nzbking` peut remplacer les identifiants, mais il faudra alors le renouveler manuellement. La fiche distingue les unités pondérées du jour et celles à court terme. Les jetons RSS sont indépendants. Le suivi fonctionne sans Prowlarr.
- **Passerelle Newznab facultative**. Dans la fiche NZBKing synchronisée, ouvrez "Passerelle Newznab". Indiquez l’origine de Tracker Dashboard accessible aux clients, puis votre clé RSS personnelle. Cliquez sur "Activer". Copiez l’URL de base dans Prowlarr (Generic Newznab, chemin `/api`) et directement dans Remix (Newznab). Chaque client a sa propre clé locale. Sélectionnez la catégorie 8000 (Autres). Le flux permet les recherches par texte et ne fournit pas la taille. Évitez les filtres de taille minimale et privilégiez la recherche manuelle.
  - La passerelle utilise le proxy global et la session du compte pour récupérer les NZB. Une seule fiche par site peut l’activer. Utilisez un réseau de confiance ou HTTPS, protégez les journaux contenant des URL et gardez les clés privées. Les liens signés expirent après 24 h. Le renouvellement des clés invalide les anciens liens. La modification des identifiants du compte désactive la passerelle.
  - Le cache des recherches et des NZB est partagé pendant 24 h. Une recherche distante par heure au maximum, même après redémarrage. Le premier test sans cache recherche "ubuntu". Une requête d’entretien après 25 jours d’inactivité préserve la clé RSS. La fiche indique la prochaine recherche possible. Le solde exact des jetons RSS est inconnu. Les téléchargements consomment les unités du compte. Actualisez la fiche pour consulter le dernier solde.
- **Triboo**. Choisissez **Triboo** dans **Usenet > Mes indexeurs**, même sans Prowlarr. Configurez un proxy dans Tracker Dashboard et validez manuellement la connexion sur [triboo.top](https://triboo.top/) avec la même sortie réseau. Renseignez uniquement `PHPSESSID=…` dans le champ de session. La fiche lit le quota NZB du menu membre sans télécharger de fichier. Aucun accès direct de secours. Renouvelez la session après expiration.

Les profils locaux acceptent deux chemins HTTPS relatifs facultatifs sur le domaine déclaré. Le champ facultatif `marker` indique le texte exact du bouton de déconnexion. Utilisez `"quotas": false` pour masquer les quotas. `login` désigne un formulaire POST simple avec les champs `username` et `password`. `account` désigne la page du compte. Sans `login`, fournissez une session. Contrôlez les fichiers avant installation. Ne renseignez jamais de secrets dans ces fichiers.

Un profil peut inclure un relevé local horodaté, par exemple `"snapshot": {"at":"2026-01-15T12:00:00Z","fields":[{"label":"Points","value":"42"}]}`. Ces champs sont visibles dans la fiche. Ils restent inchangés jusqu’au remplacement du fichier. Omettez ce bloc avant de partager un profil.

### Profils JSON locaux

Dans **Usenet**, ouvrez **Ajouter un indexeur** ou **Mes indexeurs**. Cliquez sur **Importer des profils JSON** et choisissez un ou plusieurs fichiers de confiance (32 Kio maximum par fichier). Chaque fichier reçoit un résultat. Le premier nouveau profil disponible est sélectionné. Cliquez sur **Ajouter** ou sur **Configurer** si Prowlarr a déjà importé le site. Vérifiez le domaine avant de saisir les accès.

L’application conserve les profils dans `config/usenet/` sans redémarrage. L’import ne contacte aucun indexeur et refuse les domaines déjà présents, les profils intégrés et les relevés personnels (`snapshot`). Gardez vos identifiants dans la fiche du compte. Un import en cours continue si la liste des indexeurs est actualisée.

Chaque import crée un nouvel identifiant local. Si vous supprimez un fichier du serveur puis le réimportez, ouvrez **Configurer** et validez de nouveau les accès avant de réactiver la synchronisation. Les profils existants continuent de fonctionner.

Le dossier doit accepter les liens physiques afin de publier uniquement des fichiers complets. Un fichier de destination déjà présent, même illisible, reste intact. Si le volume ne prend pas en charge les liens physiques, utilisez le dépôt manuel décrit ci-dessous.

Le champ `alias` masque le nom et le domaine affichés dans Usenet et les rapports d’Observabilité. Les clés des comptes et des comparaisons restent inchangées. Choisissez un monogramme neutre. Ce masquage dépend du fichier local et ne rend pas anonyme la base source.

Un profil local peut associer les libellés de ses relevés aux jauges avec un objet facultatif `summary`. Par exemple, `"summary": {"grabUsed":"Used","grabs":"Limit","periodDays":"Window"}` reprend trois valeurs numériques. Les autres clés possibles sont `queryUsed`, `queries`, `credits` et `expiry`. Pour `expiry`, indiquez le libellé des lots datés, sans le suffixe ` · AAAA-MM-JJ`. La carte indique le solde de crédits et la prochaine expiration à partir de la date UTC du jour.

**Vérifier un accès Newznab sans compteurs**

Pour un indexeur qui accepte les recherches par clé sans communiquer de quotas, importez un profil avec `newznab` et `"quotas": false`. Exemple fictif

```json
{ "version": 1, "name": "Example", "host": "search.example.org", "monogram": "EX", "newznab": "/api", "quotas": false }
```

Le chemin relatif doit se terminer par `/api`. Vérifiez le domaine, puis saisissez votre clé API dans la fiche. Cliquez sur **Tester la connexion**, puis **Enregistrer**. Chaque test ou synchronisation effectue une recherche limitée à un résultat via le proxy global en HTTPS. La fiche signale si l’API a accepté la recherche, même sans résultat. La réponse ne prouve la validité de la clé que si le site exige une clé pour rechercher. Aucun cookie, formulaire ni navigateur n’intervient. La synchronisation quotidienne reste facultative.

Avant de revenir à une version qui ne reconnaît pas `newznab`, cliquez sur **Effacer les accès** pour supprimer la clé enregistrée et arrêter la synchronisation. Si vous masquez un domaine Prowlarr, conservez une copie du profil avec son `alias` et sans le champ `newznab`. Remplacez le fichier par cette copie avant le retour de version. Une ancienne version ignore le profil incompatible, ce qui peut afficher le vrai nom du site. Si vous avez déjà changé de version, rétablissez une version compatible pour gérer les accès.

**API JSON avec cookie de session**

Si le site autorise la consultation automatisée du compte, utilisez un bloc `json` seul, sans `layout`, `login`, `account`, `marker` ni `snapshot`. Vérifiez le domaine et le chemin avant l’import. Le profil contient uniquement le nom du cookie. Dans la fiche, saisissez sa valeur, cliquez sur **Tester la connexion** puis **Enregistrer**.

Collez la valeur complète du cookie, sans ajouter son nom ni le signe `=`. Si vous modifiez le fichier sur le serveur, la session reste liée à la définition JSON d’origine. Restaurer cette définition avec le même identifiant peut réactiver la session. Pour la supprimer définitivement, cliquez sur **Effacer les accès** avant de modifier le fichier.

Chaque test ou synchronisation envoie un seul GET HTTPS au domaine du profil via le proxy global. Le collecteur refuse les redirections et le HTML. Il ne lance aucun navigateur. Si la session expire ou si un compteur manque, la synchronisation automatique s’arrête et le dernier relevé reste visible.

Dans cet exemple fictif, `quota.count` lit un entier dans un objet imbriqué. Les 1 à 20 champs sont obligatoires et acceptent des entiers JSON de 0 à 1 000 000 000. Le chemin facultatif `minus` désigne le compteur à soustraire, avec un résultat minimum de zéro.

```json
{
  "version": 1, "name": "Example", "host": "stats.example.org", "monogram": "EX",
  "json": {
    "route": "/v2/stats", "cookie": "sid",
    "fields": [
      { "label": "Used", "path": "quota.count" },
      { "label": "Limit", "path": "quota.max" },
      { "label": "Remaining", "path": "quota.max", "minus": "quota.count" }
    ]
  },
  "summary": { "grabUsed": "Used", "grabs": "Limit" }
}
```

Pour un profil dynamique, remplacez `login`, `account` et `snapshot` par un objet `layout`. Indiquez un chemin relatif dans `route`, le nom du cookie dans `cookie`, un sélecteur CSS dans `ready` et une liste d’objets avec `label` et `selector` dans `fields`. Chaque champ lit le premier entier par défaut. Utilisez `index` pour en choisir un autre à partir de zéro. Saisissez la valeur du cookie uniquement dans la fiche. Le service navigateur de même version exécute la page dans une session isolée via le proxy global HTTP ou HTTPS. Un échec suspend la collecte quotidienne.

Les champs facultatifs absents sont omis. Si l’écart entre la première et la dernière date dépasse la durée annoncée, la fiche signale cette durée une seule fois et conserve chaque date fournie par le site.

Vous pouvez aussi déposer un fichier par indexeur dans `config/usenet/` sur le serveur et actualiser l’onglet. Exemple fictif pour un indexeur configuré dans Prowlarr

```json
{
  "version": 1,
  "name": "Example",
  "host": "api.example.invalid",
  "monogram": "EX",
  "defaults": { "plan": "Free", "queries": 100, "grabs": 10, "hours": 24 }
}
```

Le domaine de l’API identifie l’indexeur. Le nom départage les profils du même domaine. `defaults` est facultatif, tout comme `logo` (PNG en base64, sans préfixe). Limites de 100 fichiers et 32 Kio par fichier. La lecture des profils ne fait aucun appel réseau. Ne partagez que des valeurs génériques autorisées, sans clé, URL personnelle ni donnée de compte. Les fichiers sont exclus de Git et du contexte Docker. Les données saisies dans l’interface restent dans la base locale.

## Guides

- [Configuration avancée](docs/configuration.md) : Cookies, double authentification, comptes multiples, clients BitTorrent, notifications et proxies.
- [Observabilité](docs/observabilite.md) : Configurer les collecteurs, comprendre les noms remontés par Prowlarr et suivre les transferts.
- [Prometheus et Grafana](grafana/README.md) : Export des métriques et tableau de bord.

---

Un projet de [Tracker-Dashboard](https://github.com/Tracker-Dashboard) avec [Zup](https://github.com/Gusdezup) ([Autovisit-Web](https://github.com/Gusdezup/Autovisit-Web)). [Signaler un problème](https://github.com/Tracker-Dashboard/tracker-dashboard/issues) · [Remerciements](docs/configuration.md#remerciements) · [⭐ Soutenir le projet](https://github.com/Tracker-Dashboard/tracker-dashboard/stargazers)
