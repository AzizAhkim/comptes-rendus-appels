# Comptes rendus d'appels : guide d'installation

Durée : environ 20 minutes, une seule fois. Coût : 0 €.

Fonctionnement : l'appel arrive sur votre Samsung → le téléphone l'enregistre (seulement les numéros que vous n'avez pas en contact) → vous partagez l'enregistrement vers l'app « Comptes rendus » → l'IA transcrit et résume → vous validez → la ligne arrive dans le Google Sheet de l'académie. L'audio n'est jamais conservé.

---

## 1. Créer la clé IA gratuite (Groq), 3 minutes

1. Sur un ordinateur, allez sur **console.groq.com** et connectez-vous avec le **Gmail de l'académie**.
2. Menu **API Keys** > **Create API Key**, nom : `comptes-rendus`.
3. Copiez la clé (elle commence par `gsk_`) et gardez-la pour l'étape 2. Ne la partagez avec personne.

## 2. Créer le Sheet et le « moteur », 10 minutes

1. Toujours avec le Gmail de l'académie, ouvrez **sheets.new** et nommez le fichier **CRM Appels**.
2. Menu **Extensions** > **Apps Script**.
3. Effacez le contenu de `Code.gs`, puis collez tout le fichier [`apps-script/Code.gs`](apps-script/Code.gs). Cliquez sur l'icône 💾.
4. À gauche, ⚙ **Paramètres du projet** :
   - **Fuseau horaire** : `(GMT+01:00) Brussels`.
   - En bas, **Propriétés du script** > **Ajouter une propriété**, deux fois :
     - `GROQ_API_KEY` = la clé `gsk_…` de l'étape 1
     - `APP_TOKEN` = un code d'accès que vous inventez (au moins 12 caractères, par exemple `Champion-2026-xK7p`)
5. Revenez dans l'éditeur (`< >`), choisissez la fonction **setup** dans la liste en haut, puis cliquez sur **Exécuter**. Google demande l'autorisation : choisissez le compte de l'académie > **Paramètres avancés** > **Accéder à … (non sécurisé)** > **Autoriser**. C'est normal pour un script que vous avez créé vous-même. Un onglet **Appels** apparaît dans le Sheet.
6. En haut à droite : **Déployer** > **Nouveau déploiement** > ⚙ **Application Web**.
   - Exécuter en tant que : **Moi**
   - Qui a accès : **Tout le monde** (le code d'accès protège le moteur)
   - **Déployer**, puis copiez l'**URL de l'application Web** (elle finit par `/exec`).

## 3. Installer l'app sur le téléphone, 3 minutes

À faire sur votre S26 Ultra et sur le téléphone du réceptionniste (s'il est sous Android).

1. Ouvrez l'adresse de l'app dans **Chrome** : **https://azizahkim.github.io/comptes-rendus-appels/**.
2. Menu ⋮ > **Ajouter à l'écran d'accueil** > **Installer**.
3. Ouvrez l'app « Comptes rendus » et remplissez les **Réglages** : l'URL `/exec`, le code d'accès et votre prénom. Touchez **Enregistrer et tester** : vous devez voir « ✅ Connexion OK ».

## 4. Régler l'enregistrement des appels Samsung, 1 minute

App **Téléphone** > ⋮ > **Paramètres** > **Enregistrer les appels** > **Enregistrer automatiquement les appels** : activé, puis choisissez **Numéros non enregistrés**.

## 5. Au quotidien

1. En décrochant : « Champion's Academy, bonjour. Pour bien suivre votre demande, cet appel est enregistré. »
2. Après l'appel : **Téléphone** > **Récents** > touchez l'appel > l'enregistrement > **Partager** > **Comptes rendus**. Ou bien depuis **Mes fichiers** > **Enregistrements d'appels**.
3. Vérifiez la fiche proposée, puis **Ajouter au CRM** ou **Jeter**.
4. Dans le Sheet, la colonne **Statut** (À traiter, En cours, Fait) sert à suivre les rappels.

Appel privé ou sans rapport avec l'académie : ne le partagez pas et supprimez l'enregistrement du téléphone.

## RGPD, en bref

- Prévenez toujours l'appelant au début (phrase ci-dessus).
- L'audio n'est pas stocké par l'app. Il passe par Groq pour la transcription et le résumé. Mentionnez-le dans votre politique de confidentialité.
- Supprimez régulièrement les enregistrements restés sur les téléphones.
- Si vous avez du personnel, mentionnez le système dans le règlement de travail.
- Ce n'est pas un avis juridique : faites relire si possible.

## Limites gratuites

Groq gratuit : environ 8 h d'audio par jour pour la transcription. Pour une dizaine d'appels par jour, la marge est très large. Fichier maximum : 20 Mo, soit plus de 30 minutes d'appel.

## En cas de problème

| Message | Que faire |
|---|---|
| Code d'accès invalide | Vérifiez le code dans les Réglages de l'app et dans `APP_TOKEN`. |
| GROQ_API_KEY n'est pas configurée | Ajoutez la propriété du script (étape 2.4). |
| Transcription impossible (401) | La clé Groq est fausse ou supprimée : créez-en une nouvelle. |
| Transcription impossible (429) | Limite gratuite atteinte pour le moment : réessayez plus tard. |
| « Comptes rendus » n'apparaît pas dans Partager | Réinstallez l'app depuis Chrome (étape 3.2). |
