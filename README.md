# VENDORA
### Votre commerce. Votre univers. Votre réussite.

VENDORA est un projet de plateforme e-commerce multi-vendeurs. L'objectif est de permettre aux commerçants de présenter leurs produits, gérer leurs boutiques et leurs commandes, et d'améliorer leur relation client grâce à un assistant IA vendeur.

## Contenu de ce dépôt
- Interface web responsive (accueil, catalogue, présentation vendeur).
- Documentation du projet et consignes de déploiement.
- Contrat d'intégration prévu pour le backend et l'assistant IA.

## Architecture cible
- Frontend : site web statique publié avec GitHub Pages.
- Backend : API Node.js/Express à héberger séparément (Render ou autre hébergeur).
- Base de données : PostgreSQL en production ou SQLite pour un environnement local adapté.
- Assistant IA vendeur : service serveur connecté à un fournisseur de modèle via variable d'environnement. Ne jamais exposer une clé IA dans le navigateur.

## Publication GitHub Pages
1. Ouvrir Settings → Pages.
2. Dans Build and deployment, choisir Deploy from a branch.
3. Choisir la branche main et le dossier / (root).
4. Enregistrer. Adresse attendue : https://desalo.github.io/SAAS-VENDORA.GitHub.IO/

## Développement local
Le frontend est statique : ouvrir index.html dans un navigateur ou lancer :
    python -m http.server 8080
Puis ouvrir http://localhost:8080.

## Sécurité et limites
Cette publication frontend n'active pas à elle seule les comptes, les commandes, les paiements ni les réponses IA réelles. Ces opérations doivent passer par un backend sécurisé. Les secrets, mots de passe, clés FedaPay/Stripe et clés IA doivent rester dans les variables d'environnement du serveur.

## Assistant IA vendeur — comportement attendu
- Activation/désactivation par boutique.
- Ton, langue, plages horaires et consignes configurables.
- Base de connaissances alimentée par les produits, prix, tailles, stocks, livraison et FAQ du vendeur.
- Mode suggestion avec validation humaine par défaut.
- Envoi automatique uniquement après activation explicite, dans les horaires et limites configurés.
- Transfert vers le vendeur si la réponse est incertaine.
- Historique et journal de consommation.
- Isolation stricte des données par identifiant vendeur côté serveur.

## Statut
Dépôt initial de l'interface et de la documentation. Les intégrations backend et IA doivent être configurées et testées avant toute mise en production.
