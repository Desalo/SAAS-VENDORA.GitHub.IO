# Déploiement

## Frontend — GitHub Pages
Activer Settings → Pages → Deploy from a branch → main → /(root).

## Backend — Render
Le backend doit être un service Web Node.js séparé, avec commande d'installation et de démarrage adaptées à ses fichiers réels. Ajouter les variables d'environnement depuis le tableau de bord Render. Ne jamais committer le fichier .env.

## Base de données
Configurer une base persistante. Ne pas supposer qu'un fichier SQLite local est persistant sur un hébergement éphémère. Vérifier les migrations et sauvegardes avant production.

## Contrôles avant mise en ligne
- HTTPS et CORS limité aux domaines autorisés.
- Secrets forts et uniques.
- Authentification, autorisations et isolation vendeur testées.
- Paiements en mode test avant activation réelle.
- Webhooks vérifiés côté serveur auprès du prestataire.
- Assistant IA testé en mode suggestion avant l'automatisation.
