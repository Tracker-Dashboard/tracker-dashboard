# Observabilité BitTorrent et Usenet

[English](observability.md) · [Accueil](../README.md)

## Mise en route

Ouvrir **Observabilité → Collecteurs** dans la session administrateur. Choisir le service, saisir un nom, son URL de base et ses identifiants. Enregistrer avec la collecte désactivée, puis utiliser **Tester**. Le test lit les API sans écrire d’événement. Modifier la fiche pour activer la collecte, puis utiliser **Collecter** pour obtenir immédiatement un relevé. L’historique se complète progressivement. Aucun service supplémentaire à installer.

**Collecteurs et applications.** Un collecteur interroge un service que vous configurez. Dans **Applications**, les noms viennent de l’historique de Prowlarr. Tracker Dashboard reprend la source déclarée ou, à défaut, le User-Agent sans sa version. Un libellé comme Sonarr ne prouve ni l’installation du logiciel ni l’identité de la machine. La colonne Collecteur indique quelle instance de Prowlarr a enregistré les appels. Jackett fournit uniquement la liste des indexeurs.

| Exemple fictif | Base joignable depuis le conteneur | Authentification | Intervalle conseillé |
|---|---|---|---|
| Prowlarr | `http://prowlarr:9696` | clé API | 5 min |
| Jackett | `http://jackett:9117` | clé API | 60 min |
| qBittorrent | `http://qbittorrent:8080` | compte WebUI ou clé API | 10 min |
| Hydranos | `http://hydranos:8199/api/engines/hoard` | compte Hydranos | 10 min |
| cross-seed | `http://cross-seed:2468` | session v7 facultative | 15 min |
| Cross-Seed-Enhanced | `http://enhanced:2469` | service privé facultatif | 15 min |
| qui | `http://qui:7476` | `crossSeed` · `read` | 15 min |
| [autobrr](#autobrr) | `http://autobrr:7474` | clé API en lecture | 5 min |
| SABnzbd | `http://sabnzbd:8080` | clé complète autorisant l’historique | 5 min |

Si votre version de qBittorrent propose les clés API, sélectionnez **Clé API** et collez la clé seule, sans préfixe `Bearer`. Utilisez l’adresse de la WebUI. Le proxy doit transmettre l’en-tête `Authorization`. Les deux modules chiffrent la clé sur disque. Sauvegardez `config/observe.key` avec la base et protégez ces fichiers. L’import reprend le mode et les identifiants enregistrés. Testez le collecteur avant de l’activer.

**Compte WebUI** — À adresse WebUI et identifiants identiques, Clients BitTorrent et Observabilité réutilisent une session en mémoire. Les moteurs Hydranos gardent chacun leur inventaire. Modifier les identifiants d’un client ne modifie pas sa copie importée.

Si une lecture renvoie HTTP 401 ou 403 après une première lecture réussie, les deux modules coordonnent une seule reconnexion et réessaient la lecture une fois. En cas de refus persistant, les tentatives sont espacées de 30 secondes à 15 minutes. Un 403 à la connexion peut indiquer une restriction WebUI ou un bannissement IP. Vérifiez le journal de qBittorrent avant de réessayer.

**Quelle URL utiliser ?** Indiquez l’adresse HTTP ou HTTPS que Tracker Dashboard peut joindre, avec le port et le préfixe éventuel du service. Tous les collecteurs acceptent les noms Docker, les domaines, les IPv4 et les IPv6 publiques ou privées. Par exemple, `http://prowlarr:9696`, `https://media.example.org/prowlarr` et `http://[::1]:9696` sont des URL valides. Une fiche existante conserve son historique. Cliquez sur **Collecter** pour réessayer immédiatement.

`localhost`, `127.0.0.1` et `[::1]` désignent la boucle locale de Tracker Dashboard. Si le service tourne dans un conteneur distinct avec son propre réseau, utilisez son nom sur un réseau Docker commun ou une adresse accessible depuis Tracker Dashboard.

Utilisez un service de confiance et privilégiez HTTPS à distance. Le collecteur utilise les adresses résolues au début du relevé, conserve le nom TLS et ne suit pas les redirections. Saisissez l’URL finale sans identifiants, paramètres ni fragment. Les requêtes des collecteurs sont directes, indépendantes du proxy de collecte des trackers. Les recherches externes restent déléguées au service sélectionné.

**En cas d’échec**, la fiche indique la cause connue (DNS, connexion refusée, délai, TLS, statut HTTP ou réponse inattendue). **Tester** vérifie l’accès sans modifier le dernier relevé. Activez la collecte puis cliquez sur **Collecter** pour actualiser la fiche.

**Importer** reprend un client qBittorrent existant dans une fiche inactive indépendante. Une modification ultérieure du client initial ne modifie pas cette copie. Laisser les champs d’authentification vides pour conserver les valeurs. L’adresse et le type identifient la source. Pour changer de serveur, désactiver la fiche et en créer une autre. Ne pas enregistrer deux alias du même serveur.

Sauvegarder le volume de configuration, y compris `config/observe.key` et une sauvegarde cohérente de SQLite. Les nouveaux secrets sont chiffrés par AES-256-GCM. La clé locale, créée en mode 0600, protège une copie isolée de la base. Un accès complet au volume permet le déchiffrement. Jackett exige la clé dans la requête Torznab. Désactiver la journalisation des paramètres sur les intermédiaires. Les titres, noms d’indexeurs, catégories et requêtes comparatives restent privés. Contrôler tout export avant diffusion.

### Moteurs Hydranos

Choisir Hydranos et saisir par exemple `http://hydranos:8199/api/engines/hoard`. Reprendre l’identifiant exact, casse comprise, de l’API native `/api/engines`. Renseigner les identifiants Hydranos. Utiliser une fiche par moteur. Ne pas ajouter en parallèle la racine du serveur, qui regroupe tous les moteurs.

La liste native détermine les empreintes à conserver dans les statistiques qBittorrent. Un moteur vide reste vide. Si l’API native échoue ou si des empreintes manquent, le relevé échoue pour éviter de remplacer les données par celles des autres moteurs. L’attribution utilise l’annonce principale. Un déplacement entre moteurs peut être visible à des instants différents selon les horaires de collecte.

## Lire les chiffres

Les indicateurs principaux sont calculés localement. Un tiret indique une valeur indisponible. Les périodes suivent les heures ou jours UTC, intervalle courant inclus. Une période incomplète peut fausser la variation par rapport à la précédente. Les instantanés sont indépendants du filtre historique. Cliquer sur une barre pour zoomer, sur une application pour isoler sa courbe et sur un indexeur pour consulter ses sources et, si associé, sa fiche de compte.

| Mesure | Source et collecte | Calcul et précision | Disponibilité et limites |
|---|---|---|---|
| Appels, réussites, erreurs | Prowlarr `history`, identifiant + date | lignes reconnues, erreurs si `successful=false`, réussites par différence | inclut authentification, informations et tentatives de grab. Un appel logique peut être servi en cache |
| Recherches, RSS, résultats | `indexerQuery`, `indexerRss`, `queryResults` | nombre de lignes par type, somme des résultats renseignés | résultats non dédupliqués. Impossible de qualifier systématiquement manuel ou automatique |
| Grabs, rendement | `releaseGrabbed` réussi | 100 × grabs / recherches | un RSS peut mener à un grab. Ce taux peut dépasser 100 %. Il ne mesure ni la qualité ni les fins de téléchargement |
| Latence, échec | `elapsedTime` des recherches et RSS hors cache, `successful` | moyenne pondérée des durées connues en ms, erreurs / appels | code HTTP si fourni. Aucune déduction d’un quota à partir d’une erreur générique |
| Application, hôte, catégorie | `data.source`, `host`, `categories` | groupement de la source, empreinte d’hôte, valeur brute de catégorie | origine inconnue admise. Une application peut masquer ses clients |
| Contrôle natif | `indexerstats` sur la dernière heure collectée | requêtes, grabs, latence, agents et hôtes renvoyés par Prowlarr | volet Applications, indépendant du filtre. Ne pas additionner aux calculs locaux |
| État et quotas | `indexer`, `indexerstatus`, `disabledTill`, `queryLimit` si présent | instantané et première observation de chaque échéance de suspension | aucun sondage actif. Sans blocage ne garantit pas la disponibilité. Pas de solde fournisseur universel |
| Jackett | `t=indexers&configured=true` | catalogue seul | aucun historique passif standard. Un appel via Prowlarr ne compte qu’une fois. Pour observer les appels directs, une alternative serait un export de journaux filtré en amont, sans URL ni clé. Aucun lecteur de journaux installé |
| Torrents, catégories, tags | qBittorrent `sync/maindata?rid=0` | dernier inventaire, actif si débit positif, erreur si `error` ou `missingFiles` | un état transitoire entre deux relevés peut échapper à la collecte |
| Début, fin, seed | `added_on`, `completion_on` à 100 %, états upload, `seeding_time` | ajout, fin déclarée, première observation en seed et transitions, somme des secondes / 3600 | ajout ≠ premier octet. Seed en attente de pairs inclus. Les torrents retirés avant la première lecture sont invisibles |
| Stockage, ratio, débits | `completed`, `uploaded`, `downloaded`, `upspeed`, `dlspeed` | octets logiques, somme UP / somme DL si DL positif, débits instantanés | les liens physiques, fichiers partagés et blocs réels ne sont pas mesurés |
| Transferts BitTorrent | compteurs par instance, empreinte du hash et date d’ajout | écarts positifs depuis le relevé précédent, rattachés à la fin de l’intervalle | référence au premier passage ou après baisse. Une suppression peut perdre le dernier écart. Même hash sur deux clients = deux activités |
| Origine tracker | annonces de `sync`, associations et alias | une attribution si les domaines convergent, sinon compartiment ambigu | chemins et passkeys exclus. Une annonce ne prouve pas l’origine d’un grab |
| Activité Usenet | SABnzbd `queue`, `history` | premier passage en file, `Completed` ou `Failed`, octets `downloaded`, durée en ms, catégorie, familles PAR2/décompression | tâches courtes parfois absentes de la file. Volume rattaché à la fin. Une erreur peut déjà avoir consommé du trafic |
| Fournisseurs | `server_stats`, `queue.kbpersec` | octets jour/total par serveur pseudonymisé, débit × 1024 | facultatif. Un serveur Usenet ne désigne pas un indexeur NZB |
| Origine d’un téléchargement | événements bruts, identifiant de téléchargement ou infohash commun | ID unique côté indexeur dans les 30 jours précédents, tolérance d’horloge de 5 min. Sinon titre identique entre −60 et +1 min si un ID manque | seconde méthode toujours probable. Les ambiguïtés et absences restent inconnues. Le titre n’établit jamais une preuve |
| Compte | fiche existante du tracker | ratio, volumes, bonus et autres champs déclarés | les règles du tracker et le périmètre des compteurs locaux diffèrent |

## Comparaison active

Choisir 2 à 6 indexeurs distincts, saisir au moins trois caractères et éventuellement une catégorie numérique. Chaque cible reçoit une recherche Torznab/Newznab séquentielle. Annuler interrompt la suite sans rembourser les appels déjà transmis. Les entrées Prowlarr identifiées par `TDCompare` restent dans le journal et sont exclues des agrégats. Vérifier que les intermédiaires conservent le User-Agent.

Le cache dure 6 h. Par défaut, attendre 60 min entre lancements, avec 5 sélections par indexeur sur 24 h, y compris les tentatives annulées ou en erreur. Ces limites locales, les suspensions et les limites déclarées connues se cumulent. Elles ne couvrent pas les appels externes invisibles. Aucun lancement planifié. Les résultats se limitent aux 100 premières entrées de chaque réponse. CSV et JSON exportent les résultats sans liens de téléchargement.

Les infohashes contradictoires excluent le rapprochement. Un hash identique ou un GUID URL identique identifie une correspondance exacte. Sinon, le seuil par défaut est fixé à 85 % de mots en commun parmi les mots distincts des deux titres normalisés, avec taille connue à 1 % près et marqueurs d’édition compatibles. Chaque membre doit correspondre aux autres, une fois par indexeur. Ce regroupement glouton peut dépendre de l’ordre des réponses. L’apport marginal compte les groupes exclusifs. Redondance = résultats partagés / résultats de la cible. Similarité = intersection / union des groupes de la paire. Le diagramme à deux cercles est schématique. Toute conclusion porte sur la requête et la catégorie sélectionnées.

## Conservation et alertes

SQLite crée ses tables `obs_*` au démarrage sans modifier les tables historiques. Deux collectes simultanées au maximum, 15 s par requête, 90 s par collecte, reprise différée après erreur. Prowlarr relit la tête et reprend les pages de 500 lignes. SABnzbd traite jusqu’à quatre pages de 250. Les longues interruptions, les suppressions distantes et les pages qui se décalent peuvent laisser des lacunes. qBittorrent effectue un instantané complet plafonné à 32 Mio. Augmenter son intervalle pour un gros parc.

Purge horaire, 365 jours par défaut pour les deux durées. Si les événements bruts expirent avant les agrégats, une identité compacte empêche le recomptage, sans titre, référence ni détail. L’historique des comparaisons suit la durée brute. Les compteurs de référence et le dernier état des fiches persistent. Raccourcir la durée supprime les anciennes données à la prochaine purge.

Les alertes sont facultatives. Erreurs et latence nécessitent 20 appels sur la journée glissante. Les autres indicateurs couvrent suspension, échecs répétés, données anciennes, pics par application, usage rare, 80 % du budget comparatif et redondance sur trois échantillons d’au moins dix résultats. Les canaux activés dans Notifications peuvent recevoir un nombre d’alertes, au plus une fois par heure et sur changement. Aucun titre ou détail de compte envoyé. Apprise permet de relayer vers d’autres destinations.

## Références

[API Prowlarr](https://prowlarr.com/docs/api/) · [Historique Prowlarr](https://github.com/Prowlarr/Prowlarr/blob/develop/src/NzbDrone.Core/History/HistoryService.cs) · [Jackett](https://github.com/Jackett/Jackett/blob/master/src/Jackett.Server/Controllers/ResultsController.cs) · [WebUI qBittorrent](https://github.com/qbittorrent/qBittorrent/wiki/WebUI-API-%285.0%29) · [SABnzbd](https://sabnzbd.org/wiki/advanced/api).

Le [comparateur de TrackerTools](https://github.com/MrDDream/TrackerTools/blob/main/js/compare.js) a inspiré cette fonctionnalité. Son README indique MIT. Ce module a été écrit indépendamment, sans reprise de code ni de ressources.

## autobrr

En HTTP, la clé `X-API-Token` circule en clair, même sur une adresse privée. Réservez HTTP à un réseau Docker ou local de confiance. Si le trafic en sort, utilisez HTTPS ou un tunnel chiffré. Cette précaution vaut aussi pour les autres collecteurs qui transmettent des identifiants.

1. Dans **Settings > API keys** d’[autobrr](https://github.com/autobrr/autobrr/releases/tag/v1.94.0), créez une clé dédiée. Accordez `irc:read` pour les réseaux et canaux. Ajoutez `releases:read` pour les statistiques et `feeds:read` pour les flux. Laissez les droits d’écriture et d’exécution désactivés.
2. Dans **Observabilité > Collecteurs**, choisissez **autobrr**. Saisissez l’URL de l’interface avec son éventuel préfixe, sans `/api`, puis collez la clé seule. Enregistrez, testez, puis activez la collecte. Un relevé partiel peut indiquer que la clé autorise uniquement l’IRC.
3. Ouvrez **Observabilité > autobrr**. Pour suivre les appels qui passent par Prowlarr, configurez aussi son collecteur. L’ouverture de l’onglet ne déclenche aucune requête auprès des indexeurs.

**Au dernier relevé**, `GET /api/irc` distingue la connexion au réseau et la surveillance de chaque canal. Les compteurs excluent les éléments désactivés. Une dernière annonce absente ou ancienne ne déclenche aucune alerte. Si les alertes locales sont activées, un réseau déconnecté ou dégradé, un canal actif sans surveillance ou une erreur IRC sont signalés. Le nombre d’erreurs d’une ligne inclut celles du réseau et du canal. Les erreurs du réseau figurent donc sur chaque canal.

`GET /api/feeds` indique les derniers et prochains passages des flux RSS, Torznab et Newznab. Un passage peut entraîner plusieurs requêtes HTTP. `GET /api/release/stats` reprend les totaux de l’historique encore présent dans autobrr, toutes sources confondues. Une release peut déclencher plusieurs envois. Une acceptation ne garantit pas la fin du téléchargement.

**Sur la période sélectionnée**, les requêtes proviennent des lignes d’historique que Prowlarr attribue à `autobrr`, toutes instances confondues. Elles sont déjà incluses dans Applications. Les accès directs et les annonces IRC en sont exclus. Sans Prowlarr, les relevés d’autobrr restent disponibles.

Le journal présente les 100 derniers changements détectés entre deux relevés réussis. L’heure UTC indique le moment de la détection. Une interruption entre deux relevés peut passer inaperçue. Une déconnexion du réseau produit une seule entrée pour l’ensemble de ses canaux. La conservation suit celle des événements bruts. La clé passe par l’en-tête `X-API-Token`. Les noms des réseaux, canaux et flux sont conservés. Le collecteur ne lit pas les conversations et écarte les identifiants IRC, commandes d’invitation, URL des flux et textes des erreurs.

## Cross-seeding

Le tableau distingue trois mesures. Prowlarr compte les recherches, les consultations RSS et les grabs attribués à cross-seed ou qui. Les services signalent leurs ajouts. Les clients confirment les torrents actuellement en seed. Les ajouts sont des opérations, pas un nombre de fichiers uniques. Un tiret signifie que la valeur manque. Les noms d’indexeurs sont rapprochés uniquement si le nom correspond à une référence unique. Utilisez les associations pour relier les domaines aux comptes.

Pour qBittorrent et Hydranos, les tags ou catégories `cross-seed`, `cross-seed-link` et leurs suffixes identifient les torrents. Indiquez des marqueurs distincts par service, séparés par des virgules, dans la fiche du collecteur ou dans Clients BitTorrent avec la même URL. Une correspondance ambiguë reste sans attribution. Les octets envoyés et reçus sont les écarts mesurés entre relevés successifs, après activation. Aucun rattrapage des transferts passés. Le volume en seed additionne les tailles logiques. Hydranos fournit les groupes de fichiers partagés, distincts et non mesurés via `GET /api/dedup/stats` pour tout le serveur. Ces compteurs ne permettent pas de chiffrer une économie de disque.

### cross-seed

1. Créez puis activez un collecteur cross-seed. L’URL seule suffit pour `GET /api/ping`. En v7, la valeur du cookie `cross-seed-session` donne accès aux statistiques internes, aux tâches et aux indexeurs via tRPC (`/api/trpc/`). Gardez l’URL de base sans ajouter `/api`. Cette session facultative est privilégiée et peut expirer. Réservez-la à un réseau privé de confiance avec HTTPS. Le nombre de requêtes affiché par v7 est une estimation globale.
2. Dans Collecteurs, créez un jeton pour cette instance. Copiez-le immédiatement. Configurez les notifications JSON de cross-seed vers le chemin affiché `/api/observe/cross-seed/<id>` sur l’adresse privée de Tracker Dashboard. Utilisez l’en-tête `Authorization: Bearer <jeton>`. En v7, utilisez le champ des en-têtes du webhook. En v6 ou si votre version ne permet pas les en-têtes, passez par un relais privé qui ajoute cet en-tête. Ne mettez jamais le jeton dans l’URL. Rotation et révocation sont immédiates.
3. Envoyez une notification de test depuis cross-seed. `TEST` répond 204 sans enregistrer de résultat. Seules les notifications `RESULTS` comptent, à réception. `INJECTED`, `SAVED` et `FAILURE` sont distincts. Un même résultat par empreinte, tracker et source est compté une seule fois pendant la conservation des agrégats. Les titres, chemins et empreintes brutes du webhook sont écartés. Aucun historique antérieur au raccordement.

En option, ajoutez Cross-Seed-Enhanced pour suivre la file, le délai estimé et les pauses d’indexeurs via `/api/queue`, `/api/scan` et `/api/indexers`. L’interface doit être joignable depuis Tracker Dashboard. Aucune commande de file ou de recherche.

Les alertes locales couvrent aussi les transferts entrants sur un torrent marqué, les torrents hors seed plus de 24 h après ajout, au moins trois échecs en 24 h et 100 recherches sans résultat mesuré en 24 h. Vérifiez les pauses volontaires et la couverture des sources avant de conclure à une anomalie.

## qui

Dans **Observabilité → Collecteurs**, choisissez **qui** et indiquez son URL, préfixe éventuel compris. Créez dans qui une clé API dédiée avec la permission **Cross-seed → Read**, sans restriction à une instance. Les historiques exigent cet accès global. Laissez les droits d’écriture et d’exécution désactivés. Testez avant d’activer la collecte.

Sans identifiant, le collecteur lit les automatisations RSS. Pour les recherches en bibliothèque, renseignez aussi les identifiants numériques des instances qBittorrent dans qui, par exemple `1, 2` (8 maximum). Le bouton de test du collecteur vérifie la clé et les routes, celui de la WebUI vérifie seulement `/health`.

Chaque relevé remplace le précédent. Le collecteur lit les 100 dernières exécutions disponibles par liste via `GET /api/cross-seed/runs` et `GET /api/cross-seed/search/runs?instanceId=…`. Le filtre porte sur leur date de début UTC. Une alerte signale un historique tronqué. Les candidats RSS et les torrents ayant des correspondances sont deux mesures distinctes. Les simulations sont exclues des totaux. Aucun appel de recherche ou d’injection n’est envoyé. Testé avec qui v1.39.0.

Les routes `/results` complètent les résumés avec le tracker, le motif, la vérification et les octets manquants si disponibles. Le relevé détaille jusqu’à 12 exécutions hors simulation, en privilégiant la plus récente de chaque liste, avec 200 lignes maximum par exécution. Le détail peut être partiel ou avoir expiré. Les totaux utilisent les résumés, sans additionner les détails.
