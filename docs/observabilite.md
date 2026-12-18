# Observabilité BitTorrent et Usenet

[English](observability.md) · [Accueil](../README.md)

## Mise en route

Ouvrir **Observabilité → Collecteurs** dans la session administrateur. Choisir le service, saisir un nom, son URL de base et ses identifiants. Enregistrer avec la collecte désactivée, puis utiliser **Tester**. Le test lit les API sans écrire d’événement. Modifier la fiche pour activer la collecte, puis utiliser **Collecter** pour obtenir immédiatement un relevé. L’historique se complète progressivement. Aucun service supplémentaire à installer.

| Exemple fictif | Base joignable depuis le conteneur | Authentification | Intervalle conseillé |
|---|---|---|---|
| Prowlarr | `http://prowlarr:9696` | clé API | 5 min |
| Jackett | `http://jackett:9117` | clé API | 60 min |
| qBittorrent | `http://qbittorrent:8080` | compte WebUI | 10 min |
| qui | `http://qui:7476` | `crossSeed` · `read` | 15 min |
| SABnzbd | `http://sabnzbd:8080` | clé complète autorisant l’historique | 5 min |

Les noms doivent résoudre vers une IPv4 privée RFC 1918. Les réseaux Docker doivent déjà communiquer. Les URL publiques, la boucle locale, le lien local, les redirections, les identifiants en URL et les paramètres de requête sont refusés à la connexion. Le client utilise l’adresse résolue pour la connexion et conserve le nom TLS. Utiliser uniquement des services internes de confiance et préférer HTTPS. Aucun changement de routage, de VPN ou de proxy. Les appels LAN ne passent pas par le proxy de scraping des trackers. Les recherches externes restent déléguées au service sélectionné.

**Importer** reprend un client qBittorrent existant dans une fiche inactive indépendante. Une modification ultérieure du client initial ne modifie pas cette copie. Laisser les champs d’authentification vides pour conserver les valeurs. L’adresse et le type identifient la source. Pour changer de serveur, désactiver la fiche et en créer une autre. Ne pas enregistrer deux alias du même serveur.

Sauvegarder le volume de configuration, y compris `config/observe.key` et une sauvegarde cohérente de SQLite. Les nouveaux secrets sont chiffrés par AES-256-GCM. La clé locale, créée en mode 0600, protège une copie isolée de la base. Un accès complet au volume permet le déchiffrement. Jackett exige la clé dans la requête Torznab. Désactiver la journalisation des paramètres sur les intermédiaires. Les titres, noms d’indexeurs, catégories et requêtes comparatives restent privés. Contrôler tout export avant diffusion.

### Moteurs Hydranos

Choisir qBittorrent et saisir par exemple `http://hydranos:8199/api/engines/hoard`. Reprendre l’identifiant exact, casse comprise, de l’API native `/api/engines`. Renseigner les identifiants Hydranos. Utiliser une fiche par moteur. Ne pas ajouter en parallèle la racine du serveur, qui regroupe tous les moteurs.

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

## qui

Dans **Observabilité → Collecteurs**, choisissez **qui** et indiquez son URL interne, préfixe éventuel compris. Créez dans qui une clé API dédiée avec la permission **Cross-seed → Read**, sans restriction à une instance. Les historiques exigent cet accès global. Laissez les droits d’écriture et d’exécution désactivés. Testez avant d’activer la collecte.

Sans identifiant, le collecteur lit les automatisations RSS. Pour les recherches en bibliothèque, renseignez aussi les identifiants numériques des instances qBittorrent dans qui, par exemple `1, 2` (8 maximum). Le bouton de test du collecteur vérifie la clé et les routes, celui de la WebUI vérifie seulement `/health`.

Chaque relevé remplace le précédent. Le collecteur lit les 100 dernières exécutions disponibles par liste via `GET /api/cross-seed/runs` et `GET /api/cross-seed/search/runs?instanceId=…`. Le filtre porte sur leur date de début UTC. Une alerte signale un historique tronqué. Seuls les dates, états et compteurs sont conservés. Les candidats RSS et les torrents ayant des correspondances sont deux mesures distinctes. Les simulations sont exclues des totaux. Aucun appel de recherche ou d’injection n’est envoyé. Testé avec qui v1.39.0.
