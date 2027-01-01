# Configuration avancée

[Accueil](../README.md) · [English](configuration.en.md)

- [Cookies de session (sites à CAPTCHA / Cloudflare)](#cookies-de-session-sites-à-captcha--cloudflare)
- [Statistiques via les API des trackers](#statistiques-via-les-api-des-trackers)
- [Double authentification (2FA / TOTP)](#double-authentification-2fa--totp)
- [Plusieurs comptes par tracker](#plusieurs-comptes-par-tracker)
- [Connexions automatiques](#connexions-automatiques)
- [Clients BitTorrent](#clients-bittorrent)
- [Notifications](#notifications)
- [Prometheus et Grafana](#prometheus-et-grafana)
- [Proxies](#proxies)
- [Runtime navigateur](#runtime-navigateur)
- [Moteur de collecte web](#moteur-de-collecte-web)
- [Lecture rapide (curl-impersonate)](#lecture-rapide-curl-impersonate)
- [User-Agent aléatoire](#user-agent-aléatoire)
- [Ajouter un tracker](#ajouter-un-tracker)

## Cookies de session (sites à CAPTCHA / Cloudflare)

Certains trackers protègent leur login par un CAPTCHA ou un challenge anti-bot (Cloudflare Turnstile…). Le navigateur headless ne peut pas les résoudre. Pour ces sites, fournissez directement un **cookie de session** : connectez-vous dans votre navigateur, exportez tous les cookies du site, puis collez-les dans **BitTorrent → Configurer les actifs → (le tracker) → Options avancées → Cookie de session**. Le dashboard les injecte avant chaque lecture et saute la page de login. **Les cookies doivent être créés avec la même IP de sortie que celle utilisée par ce tracker dans Tracker Dashboard** : activez donc dans votre navigateur le même proxy que celui configuré pour le tracker, ou utilisez la même connexion directe si aucun proxy ne lui est affecté. Vérifiez notamment que `cf_clearance` est présent pour les sites protégés par Cloudflare ; sinon, les sessions liées à l'IP et les cookies anti-bot seront refusés.

Trois formats auto-détectés :
- fichier **Netscape `cookies.txt`** ;
- export **JSON** d'une extension type *Cookie-Editor* ;
- chaîne brute `nom=valeur; nom2=valeur2` copiée depuis les DevTools.

Extensions pratiques : [cookies-txt](https://github.com/hrdl-github/cookies-txt), [Cookie-Editor](https://cookie-editor.com/), [Get cookies.txt LOCALLY](https://github.com/kairi003/Get-cookies.txt-LOCALLY).

Le cookie est optionnel et propre à chaque tracker ; il finit par expirer, il suffit alors d'en recoller un frais.

## Statistiques via les API des trackers

Lorsqu’une définition le permet, Tracker Dashboard peut compléter les données lues sur le site avec son API. Dans **BitTorrent → Configurer les actifs → (le tracker) → Options avancées**, renseignez votre **clé API personnelle**, et l’identifiant API si le site le demande, puis choisissez la source des statistiques : **Par défaut**, **API** ou **Scraping**. Une préférence globale permet de privilégier l’API quand elle est disponible.

Consultez la [liste des trackers compatibles](trackers.md). Les champs disponibles dépendent du tracker. Les clés restent côté serveur et ne sont pas renvoyées en clair à l’interface.

**La visite du site reste distincte de la lecture API.** Avec des accès web configurés, Tracker Dashboard tente toujours de visiter le site. Si la connexion échoue et que l’API répond, les statistiques restent visibles avec un avertissement **Login KO**, y compris après un redémarrage. Les badges **API** et **API KO** indiquent le résultat de la lecture complémentaire.

### FYQ Tracker

Dans **Ajouter un tracker > Tracker intégré**, choisissez **FYQ Tracker**. Copiez votre clé depuis [Automatisation > Torznab](https://fyq-tracker.net/rss?tab=torznab), cliquez sur **Enregistrer la clé** puis sur **Ajouter**. Si vous avez désactivé l’API globalement, choisissez **API** comme source dans **Options avancées**.

La fiche utilise `GET /api/user` avec un en-tête Bearer pour les volumes, le ratio, les points, le rang, les torrents en partage ou en téléchargement et les hit-and-runs. L’adresse `https://fyq-tracker.net/api/torznab` reste destinée aux indexeurs comme Prowlarr. La collecte des statistiques ne lance aucune recherche de torrents.

La clé seule ne déclenche aucune visite web. Pour visiter le site et lire le nombre de messages non lus, enregistrez aussi un cookie de session dans **Options avancées**. Le cookie seul permet de lire les volumes, le ratio, les points, le rang et les messages non lus.

## Double authentification (2FA / TOTP)

Pour les trackers en 2FA basée sur le temps (TOTP), le dashboard génère lui-même le code à 6 chiffres. Renseignez le **secret 2FA** (clé base32 affichée à l'activation, ex. `JBSWY3DPEHPK3PXP`) dans **Options avancées → Secret 2FA (TOTP)** du tracker.

- Secret stocké côté serveur, jamais renvoyé en clair par l'API.
- Code calculé en local (RFC 6238, HMAC-SHA1, 6 chiffres, fenêtre 30 s).
- **Flux en deux étapes** (Laravel Fortify / UNIT3D) : le code est soumis automatiquement sur la page de challenge. Pris en charge en HTTP, curl-impersonate et navigateur.
- **Flux en une étape** : `login.otpField` ou placeholder `{{otp}}` dans le corps de login.

Laissez le champ vide pour les trackers sans 2FA.

## Plusieurs comptes par tracker

Pour suivre **plusieurs comptes sur un même site**, dupliquez un tracker : dans **BitTorrent → Configurer les actifs → (le tracker)**, cliquez sur **Dupliquer**. Un nouveau compte "(2)" est créé, prêt à recevoir ses identifiants.

- Le duplicata reprend la **même mécanique de login** que le tracker d'origine et **hérite automatiquement** des corrections de login publiées par la suite.
- **Identifiants, cookie, 2FA, profil navigateur, statistiques, planning et notifications sont indépendants** entre comptes.
- **Nom d'affichage modifiable** : sur la fiche de configuration de chaque compte, champ **Nom d'affichage** + **Renommer** (ex. "C411", "C411 Alex", "C411 Ishem").
- Dans la barre latérale ("Configurer les actifs" et "Mes trackers"), les comptes d'un même site sont **regroupés sous le nom du site**, dépliable.
- Un compte dupliqué est **supprimable** (bouton **Supprimer** sur sa fiche) ; le tracker intégré d'origine, lui, ne peut être que désactivé.

### Attribution des torrents par passkey

Quand un site a plusieurs comptes, les torrents de vos clients BitTorrent sont ventilés par **passkey** (celle présente dans l'URL d'annonce). Sur la **fiche** d'un compte, la section **Attribution des annonces** liste les passkeys détectées (affichées masquées) ; attribuez chacune au bon compte. Les torrents correspondants — et leurs statistiques — suivent alors le compte choisi. Avec un seul compte, rien ne change : l'attribution automatique par hôte reste utilisée.

## Connexions automatiques

La planification se règle dans **Paramètres → Fréquence d'auto visite** :

- **Planification globale** : trois modes — toutes les *X* heures, tous les *X* jours à heure fixe, ou certains jours de la semaine. Chaque cycle visite les trackers actifs disposant d’identifiants ou d’un cookie de session enregistré.
- **Fréquences individuelles** : par tracker, on peut suivre la planification globale, la désactiver, ou fixer un intervalle propre (en heures).
- **Synchroniser les trackers** (bas de la barre latérale) lance un rafraîchissement manuel immédiat.

En cas de timeout ponctuel non marqué comme incident, les dernières données valides restent affichées avec un indicateur, puis le dashboard retente automatiquement 3 fois toutes les 10 minutes, puis 3 fois toutes les heures, avant la prochaine connexion planifiée.

## Clients BitTorrent

Dans **BitTorrent → Clients BitTorrent**, ajoutez un ou plusieurs clients **qBittorrent** ou **ruTorrent/rTorrent** (URL d'API, identifiants). Le dashboard agrège les torrents par hôte d'annonce et les rapproche de vos trackers, ce qui alimente la fiche de chaque tracker.

- Un lien **Ouvrir** mène à l'interface du client.
- Chaque client a un champ **Auto (j / h)** : intervalle de rafraîchissement automatique (0 = désactivé). Les données sont aussi exposées à Prometheus (`tracker_qbit_*`).

### Instances cross-seed et qui

Dans **Clients BitTorrent → Instances cross-seed**, choisissez [cross-seed](https://github.com/cross-seed/cross-seed) ou [qui](https://github.com/autobrr/qui), donnez un nom au service et cochez les clients qu’il alimente. Les configurations existantes restent associées à cross-seed.

1. Indiquez la racine de la WebUI accessible depuis votre navigateur, par exemple `http://serveur:2468` ou `http://serveur:7476`. Le bouton **Tester** vérifie que le service répond depuis le conteneur.
2. Saisissez les marqueurs réellement appliqués aux torrents. Le tableau de bord reconnaît les tags, les catégories et les suffixes tels que `Films.cross-seed`. Si les deux services alimentent le même client, configurez des marqueurs distincts dans chaque outil, par exemple `cross-seed-link` et `qui-added`. Un torrent reconnu par plusieurs instances reste sans attribution.
3. Enregistrez puis synchronisez les clients. Le logo ouvre la WebUI du service, directement sur `/cross-seed` pour qui. Les badges fonctionnent sans clé API.

![Configuration de cross-seed et qui sur un client de démonstration](../screens/qui/settings-fr.png)

Pour suivre les ajouts, les correspondances et les échecs, ajoutez séparément le [collecteur qui en lecture seule](observabilite.md#qui). Les résultats apparaissent dans **Observabilité → Cross-seeding**.

<details>
<summary>Voir les résultats détaillés de cross-seed et qui</summary>

![Suivi des injections, des moteurs et du stockage sur données fictives](../screens/qui/cross-seeding-fr.png)

</details>

## Notifications

Configurables dans **Paramètres → Notifications**, en trois volets :

- **Canaux** : destinations **Discord**, **Apprise**, **e-mail** ou **ntfy** (URL du serveur + sujet, identifiant/mot de passe ou jeton d’accès).
- **Notifications globales** : échecs, succès, rétablissement après échec, statistiques, MP non lus.
- **Par tracker** : réglages spécifiques (échecs, succès, stats, MP, seuils de ratio / buffer / ancienneté de session) qui complètent les réglages globaux.

Lors d’un même rafraîchissement, un échec, un succès ou une alerte de seuil déjà couvert par la notification globale n’est pas renvoyé à l’identique par les réglages par tracker. Les détails supplémentaires (statistiques, MP non lus) et les alertes portant sur un seuil différent restent envoyés séparément. Cette règle s’applique aux visites automatiques comme aux rafraîchissements manuels, selon leurs options respectives, et conserve l’envoi sur chaque canal actif. Elle ne bloque pas les notifications des rafraîchissements suivants.

Un tracker dont la lecture échoue et dont la page d’accueil affiche une page de maintenance (mots-clés "maintenance", "temporairement indisponible", "we'll be back"… dans le texte visible) porte le badge **Maintenance** au lieu de "Site injoignable". La maintenance ne déclenche jamais de notification à elle seule et n’est pas comptée parmi les échecs : la ligne "En maintenance : …" s’ajoute seulement à une notification déjà envoyée par ce rafraîchissement. Les pages de connexion, les textes masqués et les mentions génériques d’indisponibilité partielle ne suffisent pas à déclarer une maintenance. Les alertes d’ancienneté de session sont également suspendues pendant la maintenance.

## Prometheus et Grafana

Les métriques `tracker_seed_bonus` et `tracker_points` suivent la convention d’affichage des points : `12,345` ou `12.345` en texte représentent 12345, tandis que `12,5` représente 12.5. Les valeurs déjà numériques conservent leur précision ; les ratios ne sont pas concernés.

L’endpoint `/metrics` expose les statistiques des trackers activés (`tracker_*`) et des clients BitTorrent (`tracker_qbit_*`). La métrique `tracker_api_up` indique le résultat des lectures API lorsqu’elles sont configurées.

Définissez **`METRICS_TOKEN`** sur le service principal et utilisez ce jeton comme Bearer token dans Prometheus. Sans jeton, l’export est désactivé par défaut et renvoie HTTP 503. Le fichier [grafana/dashboard.json](../grafana/dashboard.json) fournit un tableau de bord à importer ; le [guide Prometheus et Grafana](../grafana/README.md) détaille la configuration.

## Proxies

L'utilisation d'un proxy est **facultative**. Sans proxy actif, les trackers sont contactés en connexion directe, avec l'IP de sortie du conteneur (celle du serveur, ou d'un VPN si le conteneur passe déjà par un réseau Docker de type Gluetun). Activez un proxy global dans **Paramètres → Proxies** pour y faire passer les connexions aux trackers, et ajoutez des overrides pour qu'un tracker donné passe par un autre proxy ou sorte en connexion directe.

Types pris en charge : **HTTP**, **HTTPS**, **SOCKS4**, **SOCKS5**, **SSH** et **WireGuard (Wireproxy)** en proxy global comme en override par tracker.

### WireGuard (Wireproxy) sous Linux

Ce client facultatif fonctionne avec les droits du compte qui lance le dashboard, sans conteneur, sudo, interface TUN, module noyau, modification des routes système ni service VPN séparé. Réservez un pair à cet usage. **Deux clients utilisant la même clé privée peuvent se disputer la session VPN.**

1. Sur la page de [windtf/wireproxy v1.1.3](https://github.com/windtf/wireproxy/releases/tag/v1.1.3) (version testée), choisissez l’archive Linux adaptée au processeur (`uname -m`). Comparez `sha256sum wireproxy_linux_amd64.tar.gz` à la somme publiée avant extraction. Adaptez le nom du fichier si nécessaire.
2. Installez l’exécutable vérifié dans votre compte et lancez l’application à la racine du dépôt avec Node 22.

```sh
umask 077
mkdir -p "$HOME/.local/bin"
tar -xzf wireproxy_linux_amd64.tar.gz wireproxy
install -m 700 wireproxy "$HOME/.local/bin/wireproxy"
export WIREPROXY_BIN="$HOME/.local/bin/wireproxy"
"$WIREPROXY_BIN" -v
test -x /usr/bin/setpriv && test -r /proc/net/tcp
npm ci
npm run build
npm start
```

Définissez `WIREPROXY_BIN` dans l’environnement du service ou utilisez un PATH de confiance avec des répertoires absolus. L’exécutable doit appartenir à votre compte ou à root, sans écriture pour le groupe ni les autres utilisateurs. L’application ne le télécharge jamais. Linux doit autoriser les sorties UDP, la lecture de `/proc/<pid>/fd` du fils et `/usr/bin/setpriv` (util-linux) pour arrêter le fils si le parent disparaît. Sur un hébergement partagé, protégez le répertoire du projet, configurez le compte administrateur et utilisez HTTPS ou une redirection de port SSH de confiance.

3. Dans **Paramètres → Proxies**, choisissez **WireGuard (Wireproxy)** comme proxy global ou dans un override et cochez les trackers concernés. Importez ou collez le fichier client `.conf`. **Tester** utilise le nouveau profil, sinon le profil enregistré, et lit l’IP de sortie via HTTPS sur `api.ipify.org` (`api6.ipify.org` pour un profil IPv6 seul). Comparez-la à l’IP attribuée par le fournisseur. Activez la route et enregistrez. Un override **Direct sans proxy** conserve la priorité sur la route globale.
4. Laisser le champ vide conserve le profil. Un nouvel import le remplace à l’enregistrement. Un test en échec laisse les réglages intacts. Les profils identiques partagent un processus. Pour tester une modification avec la même clé privée, suspendez d’abord les visites concernées et désactivez toutes les routes utilisant cette clé. Ne démarrez pas un second client.

Pour détecter le moteur, l’assistant utilise le proxy global pour une nouvelle adresse et la connexion des comptes existants pour une adresse connue. Si les comptes utilisent des sorties différentes dont au moins une via WireGuard, l’assistant vous laisse choisir le moteur sans contacter le site. Vérifiez le proxy global avant de tester le nouveau compte.

**Exemple anonymisé**

```ini
[Interface]
Address = 10.64.0.2/32, fd00::2/128
PrivateKey = <PRIVATE_KEY>
DNS = 10.64.0.1
MTU = 1380

[Peer]
PublicKey = <PUBLIC_KEY>
PresharedKey = <OPTIONAL_PRESHARED_KEY>
Endpoint = vpn.example.org:51820
AllowedIPs = 0.0.0.0/0, ::/0
PersistentKeepalive = 25
```

Une section `[Interface]` et un seul `[Peer]`, 16 Kio maximum. Utilisez une adresse par famille et des IP de DNS joignables dans le VPN. Les trois clés font 32 octets encodés en base64. Omettez les champs facultatifs `PresharedKey`, `MTU` ou `PersistentKeepalive` si nécessaire. Indiquez un nom de domaine public, une IPv4 ou une IPv6 entre crochets avec un port UDP. Seules les routes par défaut IPv4 et/ou IPv6 sont prises en charge. Chaque famille configurée doit avoir sa route. Les routes partielles, champs répétés, scripts, références à des fichiers et sections supplémentaires sont refusés. Seul le serveur VPN utilise le DNS du système et l’adresse validée est fixée au démarrage. Les noms des trackers transitent par CONNECT pour être résolus par Wireproxy dans le tunnel. Un profil sans DNS est refusé.

Le dashboard chiffre le profil normalisé en SQLite avec `config/observe.key`. Protégez cette clé séparément des sauvegardes de la base. Si vous la perdez, réimportez les profils un par un, dans l’ordre de votre choix. Les requêtes utilisant un profil illisible restent bloquées. Les deux ports locaux sur `127.0.0.1` exigent une authentification. L’application vérifie que le socket appartient au fils avant chaque CONNECT. Un tunnel indisponible bloque la requête. La visite suivante peut relancer le processus après un délai maximal de 30 secondes.

**Périmètre.** Sont couverts la connexion aux trackers, les visites manuelles et planifiées, les API, les tests, les logos, la détection guidée et les opérations Usenet utilisant le proxy global. Node utilise CONNECT même pour HTTP. Chromium prend en charge HTTPS via le runtime local uniquement. Installez Chromium avec Playwright ou indiquez un navigateur installé via `CHROMIUM_PATH`. Lancez `npm run start:browser` avec `BROWSER_RUNTIME_HOST=127.0.0.1` et le même `BROWSER_RUNTIME_TOKEN` aléatoire robuste (32 caractères minimum) que l’application. Gardez `http://127.0.0.1:3001` ou précisez un autre port local avec `BROWSER_RUNTIME_URL` et `BROWSER_RUNTIME_PORT`. Les deux processus doivent être à jour et partager le même espace réseau. Si le contrôle du relais échoue, si le runtime est ancien ou si le moteur est incompatible, la navigation est bloquée. Chromium utilise un profil vierge à chaque visite. Enregistrez un cookie de session si nécessaire. HTTP en clair dans le navigateur, CloakBrowser, FlareSolverr et TRAWL sont incompatibles. Le raccourci curl-impersonate est ignoré. Les intégrations locales, les notifications, les liens ouverts sur votre poste et les autres applications gardent leurs routes habituelles. La protection se limite aux requêtes de l’application.

**Vérification manuelle sur Whatbox.** Utilisez un site HTTPS sous votre contrôle sans identifiants de tracker. Relevez `curl -fsS https://api.ipify.org` dans un autre terminal, comparez **Tester** à l’IP dédiée et contrôlez l’IP source dans les journaux du site. Essayez une visite manuelle, une visite planifiée et un override Direct. Pendant une visite lente via le tunnel, identifiez le fils du dashboard avec `ps -o pid,ppid,comm -u "$USER"` et envoyez `kill -TERM <pid-du-fils>` uniquement à ce fils. Vérifiez l’erreur et l’absence de tentative directe dans les journaux du site. Réessayez après le délai, contrôlez de nouveau l’IP dédiée puis désactivez la dernière route et vérifiez l’arrêt du fils. Répétez le test du terminal pendant que le tunnel est actif. Si le démarrage fonctionne mais que le test échoue, vérifiez l’accès UDP, le pair, le DNS, le MTU et les routes avec le fournisseur.

### Proxy SSH

Avec le type **SSH**, le dashboard ouvre un tunnel SSH (SOCKS5 local adossé au forwarding dynamique) pour sortir via l'IP d'un serveur auquel vous avez un accès SSH.

- Renseignez **hôte / port / utilisateur**, puis **un mot de passe OU une clé privée** (PEM OpenSSH, passphrase acceptée).
- Les secrets sont stockés côté serveur, jamais renvoyés en clair (masqués).
- Le bouton **Tester** établit le tunnel et vérifie l'IP de sortie.

## Runtime navigateur

### Unraid — templates bêta

Des templates Unraid sont disponibles pour installer séparément l'application, le runtime navigateur, FlareSolverr et TRAWL sans Docker Compose. Consultez le [guide Unraid](../unraid/README.md). Nous recherchons activement des retours avant une éventuelle publication dans Community Applications.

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

### Moteur de collecte web

Dans **Mes trackers**, ouvrez la fiche de configuration du compte, puis **Options avancées > Moteur de collecte web**. Le choix est enregistré pour la prochaine collecte, indépendamment de la source des statistiques API. Chaque copie de compte a son propre réglage.

- **Automatique** est le choix initial, y compris après une mise à jour. Il conserve les lectures HTTP rapides, le mode de la définition et les replis décrits ci-dessous. Les mesures ne changent pas cet ordre.
- **Navigateur intégré** utilise le service `tracker-dashboard-browser` avec le réglage global Chromium ou CloakBrowser. Il peut remplir le formulaire de connexion.
- **FlareSolverr** ou **TRAWL** utilise uniquement le service choisi pour lire les pages avec le cookie enregistré et le proxy du tracker. Ces services ne remplissent pas le formulaire. Un cookie valide est généralement nécessaire et certaines définitions HTTP exigent une connexion spécifique. En cas de doute, gardez **Automatique**.

Un choix manuel désactive les lectures rapides et le passage à un autre moteur web. Les appels API configurés restent actifs. Un succès API peut donc fournir des statistiques alors que la connexion web a échoué.

**Résultats des moteurs** affiche les cumuls du compte dans ses options avancées et ceux de tous les comptes dans **Proxies > Moteur navigateur**. Chaque tentative des trois moteurs compte séparément, y compris les replis et les nouvelles tentatives. Une page de connexion ou une page sans statistique exploitable compte comme un échec, même en HTTP 200. La durée moyenne inclut les échecs. Les accès HTTP directs, l’API, les tests de définition et les contrôles de disponibilité sont exclus. Les compteurs et les durées par catégorie sont conservés dans SQLite, sans messages bruts. Supprimer un compte supprime aussi ses mesures.

**Vérifier** contrôle le nom et la version du protocole du navigateur. Pour les deux autres services, le contrôle valide la réponse initiale puis la commande en lecture seule `sessions.list` sur `/v1`. Une redirection ou une page HTML ne suffit plus. Ce contrôle ne crée aucune session et ne valide ni le cookie ni l’accès au tracker.

### Repli Cloudflare (FlareSolverr puis TRAWL)

Tracker Dashboard peut utiliser **[FlareSolverr](https://github.com/FlareSolverr/FlareSolverr)** en dernier recours lorsqu'un tracker renvoie explicitement un challenge Cloudflare ou anti-bot. Si FlareSolverr échoue ou reste injoignable, l'application tente ensuite **[TRAWL](https://github.com/germondai/trawl)** via son API compatible FlareSolverr. Les sidecars reçoivent uniquement l'URL, les cookies et le proxy du tracker concerné, résolvent le challenge dans une session temporaire, renvoient le HTML puis détruisent cette session. En mode automatique, si le navigateur revient deux fois sur la page de connexion malgré le renouvellement de sa session, le dashboard tente aussi ce repli. Une erreur explicite d’identifiants, de réseau ou d’extraction ne le déclenche pas. Un tracker connu pour nécessiter ce repli, comme YGGReborn, peut le déclarer en priorité après les lectures HTTP légères.

L’image par défaut provient de [smeinecke/FlareSolverr](https://github.com/smeinecke/FlareSolverr). Sa reconstruction hebdomadaire intègre les mises à jour de sécurité disponibles. L’[image officielle](https://github.com/FlareSolverr/FlareSolverr) reste compatible.

**Le changement est facultatif.** La mise à jour du tableau de bord laisse votre Compose intact. Mettez d’abord Tracker Dashboard à jour, puis remplacez la valeur de `image` du service `tracker-dashboard-flaresolverr` par `ghcr.io/smeinecke/flaresolverr:latest`. Pour revenir à l’image officielle, utilisez `ghcr.io/flaresolverr/flaresolverr:latest`. Recréez uniquement ce service dans Dockge-Enhanced ou lancez les commandes ci-dessous. Conservez vos réglages réseau et proxy.

```sh
docker compose pull tracker-dashboard-flaresolverr
docker compose up -d --no-deps tracker-dashboard-flaresolverr
```

Le fichier `docker-compose.yml` fourni inclut déjà FlareSolverr et TRAWL. Pour une stack existante, ajoutez d'abord FlareSolverr :

```yaml
services:
  tracker-dashboard-flaresolverr:
    image: ghcr.io/smeinecke/flaresolverr:latest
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

## Ajouter un tracker

Les définitions de sites intégrées sont fournies dans `config/trackers/*.json` (un fichier JSON par site : connexion, page à lire, champs à extraire). Les nouvelles définitions sont détectées au démarrage et proposées à l'activation.

La liste complète figure dans [Trackers intégrés](trackers.md).

Pour préparer l'ajout d'un site, fournissez idéalement : nom, URL de base, URL de login (et méthode particulière éventuelle), URL de la page de stats, un extrait HTML anonymisé de la page, les valeurs à récupérer, et le CMS éventuel (UNIT3D, Gazelle, Luminance…).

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
