# Biozone

Site public + API + bot Telegram dans un seul serveur Node.js (18+), **sans aucune dépendance à installer**.

## Déployer sur Render (5 minutes)
1. **Décompressez ce zip** et envoyez son *contenu* sur un dépôt GitHub : `package.json`, `server.js` et le dossier `public` doivent être **à la racine du dépôt** (pas dans un sous-dossier).
2. Render > New > Web Service > choisissez le dépôt. Réglages :
   Runtime **Node** · Build Command `npm install` (ou `echo ok`) · Start Command `node server.js` · Health Check Path `/healthz`
3. Variables d'environnement (Environment) :
   - `BOT_TOKEN` : le token donné par @BotFather
   - `ADMIN_IDS` : vos identifiants Telegram, séparés par des virgules (obtenez le vôtre avec @userinfobot)
   - `BASE_URL` : facultatif sur Render (l'adresse du service est détectée automatiquement)
4. Dans @BotFather : `/newapp` > votre bot > nom « Biozone » > URL `https://votre-service.onrender.com/?app=1`.
5. Ouvrez le bot et envoyez `/start`.

Les logs (onglet Logs de Render) indiquent l'état : « Bot connecté : @... » = tout va bien.

## En cas d'erreur
- *Build failed / package.json introuvable* : les fichiers ne sont pas à la racine du dépôt (étape 1), ou réglez « Root Directory ».
- *« BOT_TOKEN invalide »* dans les logs : recopiez le token complet sans espace.
- *Le bot ne répond pas* : une seule instance peut lire le bot. Arrêtez tout autre programme qui utilise le même token.
- *Page « public/index.html introuvable »* : le dossier `public` n'a pas été envoyé sur GitHub.
- *Les données disparaissent après un redéploiement* : offre gratuite = disque temporaire. Ajoutez un disque Render monté sur `/var/data` et la variable `DATA_DIR=/var/data`.
- Service lent au premier chargement : l'offre gratuite s'endort après inactivité.

## Fonctionnement
- `/u/pseudo` : page publique. Celui qui ouvre le lien voit uniquement cette page (publications, live, stories, musique). Les vues et les clics ne sont visibles que par le propriétaire.
- Publier : envoyer une photo ou vidéo au bot, puis choisir Accueil, Live ou Story avec les boutons. Pour vendre, le **lien de paiement est obligatoire** : le bouton « Acheter » ouvre ce lien et chaque clic est compté.
- Pièces : 10 pièces offertes à l'inscription. 1 étoile Telegram = 10 pièces (`PIECES_PAR_ETOILE`). Recharge avec `/recharger` ou dans la boutique du site.
- Abonnement Premium : 200 pièces pour 30 jours (`ABO_PRIX`, `ABO_JOURS`, 0 = à vie) : certification, badges, musique, FAQ, animations et tous les fonds premium.
- Animations de profil seules : 30 pièces (`FX_PRIX`).
- Apparences : 5 fonds gratuits de base. L'admin publie les autres en envoyant une photo ou vidéo au bot puis « 🎨 Apparence », avec un nom et un prix en pièces (0 = gratuit). Les vidéos se jouent en boucle en arrière-plan.
- Musique : `/musique` puis un fichier audio (abonnement ou admin). Une icône audio apparaît à droite en haut de la page.

## Commandes
Publiques : /start /aide /voir /prix /apropos
Privées : /monprofil /app /publier /mes_posts /photo /solde /recharger /musique /badge /faq
Admin : /admin /stats /utilisateurs /fonds /fond_prix /donner /retirer /pieces /abo /bannir /debannir /diffuser

Aperçu sans serveur : ouvrez `public/index.html` (mode démonstration).
